'use strict'
const fs=require('fs')
const path=require('path')
const crypto=require('crypto')
const cloud=require('wx-server-sdk')
const tcb=require('@cloudbase/node-sdk')
const {storeFor}=require('./store')
const {service}=require('./shop')
const {ShopError,check}=require('./domain')
const {env,appid}=require('./project.json')
const {cloudPay,notificationId}=require('./cloud-pay')
const {isExpiryTimer}=require('./trigger')
const keyFile=path.join(__dirname,'desk-public.pem')
const deskKey=fs.existsSync(keyFile)?fs.readFileSync(keyFile,'utf8'):null

cloud.init({env:cloud.DYNAMIC_CURRENT_ENV})
const store=storeFor(tcb.init({env:tcb.SYMBOL_CURRENT_ENV}))
const gateway=cloudPay(cloud.cloudPay)
const shop=service(store,gateway,require('./wechat-shipping').shippingAPI(cloud.openapi))
async function desktop(event,ctx) {
  check(deskKey,'电脑端尚未配对',403)
  const {payload,signature}=event
  check(typeof payload==='string' && typeof signature==='string' &&
    crypto.verify(null,Buffer.from(payload),deskKey,Buffer.from(signature,'base64')),'电脑签名无效',403)
  const {at,nonce,env:target,appid:app,method,input}=JSON.parse(payload)
  const now=Date.now()
  check(target===env && app===appid && Number.isSafeInteger(at) && Math.abs(at-now)<90000,'请核对电脑时间及云环境',403)
  await store.atomic(async tx=>{
    const used=await tx.get('deskNonces')||{kind:'nonces',list:[]}
    used.list=used.list.filter(v=>v.at>now-90000)
    check(!used.list.some(v=>v.nonce===nonce),'请勿重复提交',409)
    used.list.push({at,nonce})
    await tx.put('deskNonces',used)
  })
  if (method==='checkDatabase') return require('./check-database').checkDatabase(store)
  if (method==='verifyPayment') return shop.verifyPayment(ctx.OPENID,ctx.CLIENTIP||ctx.CLIENTIPV6)
  return shop.desk(method,input)
}
exports.main=async event=>{
  const orderId=notificationId(event)
  try {
    const ctx=cloud.getWXContext()
    check(env && (ctx.ENV||process.env.TCB_ENV||process.env.SCF_NAMESPACE)===env,'商城环境不一致',403)
    if (orderId) {
      check(ctx.SOURCE==='wx_paycallback' && await shop.paymentNotification(orderId),'支付通知待核实',409)
      return {errcode:0,errmsg:'OK'}
    }
    if (isExpiryTimer(event,ctx,deskKey)) {
      const data=await shop.sweep()
      await store.put('timerDiag',{kind:'timerDiag',at:Date.now(),failed:data.payments.failed,
        shippingIssues:data.deliveries.failed,refundIssues:data.refundChecks.failed,receiptIssues:data.receipts.failed})
      return {status:200,data}
    }
    check(ctx.APPID===appid && ctx.OPENID,'微信登录状态无效，请重新编译或登录',401)
    // 仅回传校验结果。即使文档服务不可用，也能单独核对微信身份链路。
    if (event.method==='health' && !event.signature && !event.payload) {
      const report={wechat:true,env,database:false,paymentConfigured:!!gateway,paymentReady:false}
      try {
        await shop.ready()
        report.database=true
        const [ready,last]=await Promise.all([shop.paymentReady(),store.get('timerDiag')])
        report.paymentReady=ready
        report.timerRecent=!!last && Date.now()-last.at<3*60000
        report.paymentRetryPending=!!last?.failed
      } catch(e) {report.error=String(e.code||'UNAVAILABLE').slice(0,55)}
      return {status:200,data:report}
    }
    let data
    if (event.signature || event.payload) {
      await shop.ready()
      data=await desktop(event,ctx)
    } else data=await shop.wechat(ctx,event)
    return {status:200,data}
  } catch(e) {
    if (orderId) {
      console.warn('支付通知待重试',e.status||503)
      return {errcode:1,errmsg:'RETRY'}
    }
    if (e instanceof ShopError) return {status:e.status,message:e.message}
    if (/RESOURCE_NOT_FOUND|DOCUMENT_NOT_ENABLED/.test(e.code||'')) {
      return {status:503,message:'商城云数据库尚未就绪，请联系商家检查 Document 服务'}
    }
    const stage=(String(e.stack).match(/\/(store|shop|orders|index)\.js:(\d+)/)||[]).slice(1).join('-')
    const code=String(e.code||e.errCode||e.name||'ERROR').replace(/[^a-zA-Z0-9_-]/g,'').slice(0,60)+(stage?'-'+stage:'')
    console.error('springShop',code, String(e.stack||'').split('\n').slice(1,4).join('\n'))
    return {status:503,message:'云端请求失败，请稍后重试（'+code+'）'}
  }
}

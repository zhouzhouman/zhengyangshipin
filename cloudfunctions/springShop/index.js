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
const deskKey=fs.readFileSync(path.join(__dirname,'desk-public.pem'),'utf8')

cloud.init({env:cloud.DYNAMIC_CURRENT_ENV})
const store=storeFor(tcb.init({env:tcb.SYMBOL_CURRENT_ENV}))
const shop=service(store)
async function desktop(event) {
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
  return shop.desk(method,input)
}
exports.main=async event=>{
  try {
    const ctx=cloud.getWXContext()
    check((ctx.ENV||process.env.TCB_ENV||process.env.SCF_NAMESPACE)===env,'商城环境不一致',403)
    if (!ctx.OPENID && event.Type==='Timer' && event.TriggerName==='springGiftExpiry') {
      return {status:200,data:{expired:await shop.sweep()}}
    }
    check(ctx.APPID===appid && ctx.OPENID,'微信登录状态无效，请重新编译或登录',401)
    // 仅回传校验结果。即使文档服务不可用，也能单独核对微信身份链路。
    if (event.method==='health' && !event.signature && !event.payload) {
      const report={wechat:true,env,database:false}
      try {
        await shop.ready()
        report.database=true
      } catch(e) {report.error=String(e.code||'UNAVAILABLE').slice(0,55)}
      return {status:200,data:report}
    }
    let data
    if (event.signature || event.payload) {
      await shop.ready()
      data=await desktop(event)
    } else data=await shop.wechat(ctx,event)
    return {status:200,data}
  } catch(e) {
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

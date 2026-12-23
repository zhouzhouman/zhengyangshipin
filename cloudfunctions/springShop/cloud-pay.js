'use strict'
const {check,digest,ShopError,localTime}=require('./domain')
const {env,appid}=require('./project.json')

const ok=r=>r?.returnCode==='SUCCESS' && r.resultCode==='SUCCESS'
const value=(r,key)=>r[key]??r[key.replace(/[A-Z]/g,c=>'_'+c.toLowerCase())]
const invalid='微信交易信息与订单不一致，请联系商家核对'
function paidTime(time) {
  if (!time) return Date.now()
  check(/^\d{14}$/.test(time),invalid,409)
  const stamp=Date.parse(time.replace(/^(....)(..)(..)(..)(..)(..)$/, '$1-$2-$3T$4:$5:$6+08:00'))
  check(Number.isFinite(stamp) && localTime(stamp).replace(/\D/g,'')===time,invalid,409)
  return stamp
}

// 仅信任云调用的查单结果。通知中除商户订单号以外的字段均不参与入账。
function verifyTrade(r,row,merchant) {
  check(ok(r),'微信查单未完成，请稍后刷新',503)
  const app=r.subAppid||r.appid
  check(app===appid && String(r.subMchId)===merchant && r.outTradeNo===row.order.id,invalid,409)
  if (r.tradeState==='CLOSED' || r.tradeState==='NOTPAY') return {state:r.tradeState}
  check(r.tradeState==='SUCCESS','微信交易状态待核实，请勿重复支付',409)
  const payer=r.subAppid?r.subOpenid:r.openid
  check(typeof payer==='string' && payer && 'u'+digest(appid+'/'+payer).slice(0,30)===row.owner &&
    r.tradeType==='JSAPI' && (!r.feeType||r.feeType==='CNY') &&
    String(r.totalFee)===String(row.order.total) && typeof r.transactionId==='string' &&
    /^\d{8,32}$/.test(r.transactionId),invalid,409)
  return {state:'SUCCESS',reference:r.transactionId,paidAt:paidTime(r.timeEnd)}
}

function cloudPay(api,merchant=process.env.WX_PAY_SUB_MCH_ID?.trim()) {
  if (!merchant || !/^\d{8,15}$/.test(merchant)) return null
  async function call(method,params) {
    try {
      return await api[method]({...params,subMchId:merchant})
    } catch(e) {
      console.error('cloudPay',method,Number(e.errCode)||'UNAVAILABLE')
      throw new ShopError('暂时无法连接微信支付，请稍后核对订单',503)
    }
  }
  return {
    merchant,
    async start(order,openid) {
      const r=await call('unifiedOrder',{
        body:'新春礼集-年货礼盒',outTradeNo:order.id,totalFee:order.total,tradeType:'JSAPI',
        spbillCreateIp:'127.0.0.1',subOpenid:openid,envId:env,functionName:'springShop',
        timeExpire:localTime(order.expiresAt).replace(/\D/g,'')
      })
      check(ok(r) && r.payment,'微信预下单未成功，请联系商家核对支付配置',503)
      const {timeStamp,nonceStr,package:pkg,paySign,signType}=r.payment
      check(/^\d+$/.test(String(timeStamp)) && nonceStr && paySign && /^prepay_id=\S+$/.test(pkg) &&
        ['MD5','HMAC-SHA256','RSA'].includes(signType),'微信收银台参数异常',503)
      return {timeStamp:String(timeStamp),nonceStr,package:pkg,paySign,signType}
    },
    async query(row) {
      const r=await call('queryOrder',{outTradeNo:row.order.id})
      return verifyTrade(r,row,merchant)
    },
    async close(id) {
      return ok(await call('closeOrder',{outTradeNo:id}))
    }
  }
}
function notificationId(event) {
  if (event.method || event.payload || event.signature) return
  const id=value(event,'outTradeNo')
  if (typeof id==='string' && /^L[0-9A-F]{23}$/.test(id) &&
      value(event,'returnCode')==='SUCCESS' && value(event,'resultCode')==='SUCCESS') return id
}
module.exports={cloudPay,notificationId}

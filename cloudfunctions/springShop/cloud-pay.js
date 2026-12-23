'use strict'
const {isIP}=require('net')
const {check,digest,ShopError,localTime,token}=require('./domain')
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
  // 错误描述可能含有商户数据，只映射已知状态，不透传微信原文或支付参数。
  function issue(result) {
    const message=[result.errCodeDes,result.errCode,result.returnMsg].join(' ')
    if (/受理关系不存在|未建立受理关系/.test(message)) return 'MERCHANT_RELATION_MISSING'
    if (/NOAUTH|无权限|未授权|未开通|没有权限/.test(message)) return 'PAYMENT_NOT_AUTHORIZED'
    if (/APPID_MCHID_NOT_MATCH|不匹配/.test(message)) return 'APP_MERCHANT_MISMATCH'
    if (/ORDERNOTEXIST|订单.*不存在|交易不存在/.test(message)) return 'ORDER_NOT_FOUND'
    return 'UNCONFIRMED'
  }
  async function prepay(order,openid,ip) {
    check(isIP(ip) && ip!=='127.0.0.1' && ip!=='::1','未获取到微信客户端 IP，请重新进入小程序',503)
    const r=await call('unifiedOrder',{
      body:'新春礼集-年货礼盒',outTradeNo:order.id,totalFee:order.total,tradeType:'JSAPI',
      spbillCreateIp:ip,subOpenid:openid,envId:env,functionName:'springShop',
      timeExpire:localTime(order.expiresAt).replace(/\D/g,'')
    })
    if (!ok(r) || !r.payment) {
      const err=new ShopError('微信预下单未成功，请联系商家核对支付配置',503)
      err.issue=issue(r)
      throw err
    }
    const {timeStamp,nonceStr,package:pkg,paySign,signType}=r.payment
    check(/^\d+$/.test(String(timeStamp)) && nonceStr && paySign && /^prepay_id=\S+$/.test(pkg) &&
      ['MD5','HMAC-SHA256','RSA'].includes(signType),'微信收银台参数异常',503)
    return {params:{timeStamp:String(timeStamp),nonceStr,package:pkg,paySign,signType},type:r.tradeType}
  }
  function checkRefund(r,row) {
    check(String(value(r,'subMchId'))===merchant && value(r,'subAppid')===appid &&
      value(r,'transactionId')===row.reference && value(r,'outTradeNo')===row.order.id &&
      Number(value(r,'totalFee'))===row.order.total && (!value(r,'feeType')||value(r,'feeType')==='CNY'),
      '微信退款与原付款不符，请核账',409)
  }
  return {
    merchant,
    async refundHistory(row) {
      const r=await call('queryRefund',{nonceStr:token(16),transactionId:row.reference})
      if (ok(r)) {
        checkRefund(r,row)
        return Number(value(r,'refundCount'))>0?'found':'none'
      }
      if (issue(r)==='PAYMENT_NOT_AUTHORIZED') return 'denied'
      const message=[r.errCode,r.errCodeDes].join(' ')
      if (r.returnCode==='SUCCESS' && r.resultCode==='FAIL' &&
        /REFUNDNOTEXIST|退款单不存在|不存在该退款单|退款订单查询失败|未查询到退款/.test(message)) return 'none'
      return 'unknown'
    },
    async refund(row) {
      const r=await call('refund',{nonceStr:token(16),transactionId:row.reference,outRefundNo:row.refundRequest.id,
        refundFee:row.order.total,totalFee:row.order.total,refundFeeType:'CNY',refundDesc:row.refundRequest.reason})
      if (!ok(r)) return {state:issue(r)==='PAYMENT_NOT_AUTHORIZED'?'denied':'unknown'}
      checkRefund(r,row)
      check(value(r,'outRefundNo')===row.refundRequest.id && Number(value(r,'refundFee'))===row.order.total,
        '微信退款申请信息不一致',409)
      return {state:'processing'}
    },
    async queryRefund(row) {
      const r=await call('queryRefund',{nonceStr:token(16),outRefundNo:row.refundRequest.id})
      if (!ok(r)) {
        if (issue(r)==='PAYMENT_NOT_AUTHORIZED') return {state:'denied'}
        if (r.returnCode==='SUCCESS' && r.resultCode==='FAIL' &&
          /REFUNDNOTEXIST|退款单不存在|不存在该退款单/.test([r.errCode,r.errCodeDes].join(' '))) return {state:'missing'}
        return {state:'unknown'}
      }
      checkRefund(r,row)
      const first=key=>value(r,key+'_0')??r[key+'0']??r[key]?.[0]
      const reference=first('refundId')
      check(Number(value(r,'refundCount'))===1 && first('outRefundNo')===row.refundRequest.id &&
        Number(first('refundFee'))===row.order.total && typeof reference==='string' && /^\d{8,32}$/.test(reference),
        '退款金额、单号或笔数不一致，请核账',409)
      const state=first('refundStatus')
      if (state==='SUCCESS') return {state:'success',reference}
      return {state:state==='PROCESSING'?'processing':'review'}
    },
    async start(order,openid,ip) { return (await prepay(order,openid,ip)).params },
    // 只允许签名管理端执行。使用独立单号，绝不返回收银台参数，不生成商城订单或占库存。
    async verify(openid,ip) {
      const id='ZYCHECK'+token(10)
      const before=await call('queryOrder',{outTradeNo:id})
      const reason=issue(before)
      if (before.returnCode!=='SUCCESS' || before.resultCode!=='FAIL' || reason!=='ORDER_NOT_FOUND')
        return {ready:false,stage:'query',reason}
      const order={id,total:1,expiresAt:Date.now()+6*60000}
      let prepayType
      try { prepayType=(await prepay(order,openid,ip)).type }
      catch (e) {
        if (!e.issue) throw e
        return {ready:false,stage:'prepay',reason:e.issue}
      }
      const after=await call('queryOrder',{outTradeNo:id})
      if (!ok(after)) return {ready:false,stage:'confirm',reason:issue(after)}
      const trade=verifyTrade(after,{order},merchant)
      // 实测 cloudPay 的 NOTPAY 查单可能省略 tradeType，此时只接受同一次预下单明确返回的 JSAPI。
      // 任一接口返回冲突值都拒绝。实付入账仍由 verifyTrade 单独校验完整查单结果。
      const match=(v,expected)=>v===undefined||v===null||v===''?'missing':String(v)===expected?'ok':'mismatch'
      const fields={state:match(trade.state,'NOTPAY'),amount:match(after.totalFee,'1'),
        prepayType:match(prepayType,'JSAPI'),queryType:match(after.tradeType,'JSAPI'),currency:match(after.feeType,'CNY')}
      const jsapi=fields.prepayType==='ok'||fields.queryType==='ok'
      if (fields.state!=='ok'||fields.amount!=='ok'||!jsapi||Object.values(fields).includes('mismatch'))
        return {ready:false,stage:'confirm',reason:'PREPAY_FIELDS',fields}
      return {ready:true,stage:'confirm'}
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

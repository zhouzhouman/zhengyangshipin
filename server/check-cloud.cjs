'use strict'
const {evaluate,connectDesk}=require('./cloud.cjs')
const project=require('../cloudfunctions/springShop/project.json')
const fs=require('node:fs')
const path=require('node:path')
const local=path.join(__dirname,'.env')
if (fs.existsSync(local)) process.loadEnvFile(local)

async function checkCloud() {
  if (!project.env) throw Error('请先运行 npm run cloud:configure -- 环境ID')
  if (project.appid!==require('../project.config.json').appid) throw Error('AppID 不匹配')
  const port=Number(process.env.WX_AUTOMATION_PORT||19583)
  const result=await evaluate(async ({appid,env})=>{
    if (wx.getAccountInfoSync().miniProgram.appId!==appid) return {message:'当前开发工具项目不匹配'}
    try {
      const res=await wx.cloud.callFunction({name:'springShop',config:{env},data:{method:'health'}})
      return res.result
    } catch(e) {return {message:'微信调用失败 '+(e.errCode||'未知错误')}}
  },project,port)
  if (result?.status!==200 || result.data?.env!==project.env)
    throw Error(result?.message||'云函数或环境未就绪')
  const {wechat,database,paymentConfigured,paymentReady,timerRecent,paymentRetryPending,error}=result.data
  console.log({wechat,database,paymentConfigured,paymentReady,timerRecent,paymentRetryPending,error})
  if (timerRecent===false) console.warn('最近 3 分钟内未检测到定时任务完成，请检查 springGiftExpiry')
  if (paymentRetryPending) console.warn('最近一轮有交易查单失败，请核对云端日志和商户账单')
  if (!wechat) throw Error('请核对微信登录和 AppID')
  if (!database) throw Error(/RESOURCE_NOT_FOUND|DOCUMENT_NOT_ENABLED/.test(error||'') ?
    '请核对当前环境 PostgreSQL 的 Document 插件状态，刚启用时稍候重试。遇到清空旧库的提示请暂停。' :
    '云数据库检查失败，请核对集合与云函数日志')
  if (process.argv.includes('--check-database')) {
    const report=await connectDesk(port)('checkDatabase')
    console.log(report)
    if (!report?.rollback) throw Error('未确认数据库事务回滚')
    return
  }
  if (!paymentConfigured) throw Error('请在 springShop 的环境变量中填写 WX_PAY_SUB_MCH_ID')
  if (process.argv.includes('--verify-payment')) {
    const result=await connectDesk(port)('verifyPayment')
    console.log(result)
    if (!result.ready) {
      const messages={
        MERCHANT_RELATION_MISSING:'微信返回「受理关系不存在」。请在云开发设置中添加商户，由超级管理员确认服务商 1800008281 小程序云开发和 JSAPI 支付授权。',
        PAYMENT_NOT_AUTHORIZED:'请在微信支付商户平台确认云开发服务商的 JSAPI 支付权限。',
        PREPAY_FIELDS:'微信预订单的状态、金额、币种或交易类型未通过校验，请查看上面的字段检查结果。',
        APP_MERCHANT_MISMATCH:'请核对小程序与商户号的关联关系。'
      }
      throw Error(messages[result.reason]||'微信支付核验未完成，请检查商户后台并稍后重试')
    }
  } else if (!paymentReady) throw Error('商户号已配置，收银台未启用。完成云支付授权后运行 npm run payment:verify')
  if (!timerRecent||paymentRetryPending) throw Error('请核对定时查单后再进行真机交易')
  console.log('微信预下单与查单核验已通过。单笔实际收款请在订单详情核对微信流水。')
}
checkCloud().catch(e=>{console.error(e.message);process.exitCode=1})

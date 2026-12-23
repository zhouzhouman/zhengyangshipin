'use strict'
const {evaluate}=require('./cloud.cjs')
const project=require('../cloudfunctions/springShop/project.json')
const fs=require('node:fs')
const path=require('node:path')
const local=path.join(__dirname,'.env')
if (fs.existsSync(local)) process.loadEnvFile(local)

async function checkCloud() {
  if (!project.env) throw Error('请先运行 npm run cloud:configure -- 环境ID')
  if (project.appid!==require('../project.config.json').appid) throw Error('AppID 不匹配')
  const result=await evaluate(async ({appid,env})=>{
    if (wx.getAccountInfoSync().miniProgram.appId!==appid) return {message:'当前开发工具项目不匹配'}
    try {
      const res=await wx.cloud.callFunction({name:'springShop',config:{env},data:{method:'health'}})
      return res.result
    } catch(e) {return {message:'微信调用失败 '+(e.errCode||'未知错误')}}
  },project,Number(process.env.WX_AUTOMATION_PORT||19583))
  if (result?.status!==200 || result.data?.env!==project.env)
    throw Error(result?.message||'云函数或环境未就绪')
  const {wechat,database,paymentConfigured,error}=result.data
  console.log({wechat,database,paymentConfigured,error})
  if (!wechat||!database||!paymentConfigured) throw Error('存在未就绪项目，请核对微信身份、数据库和商户配置')
  console.log('配置检查通过。仍需真机支付并核对商户账单。')
}
checkCloud().catch(e=>{console.error(e.message);process.exitCode=1})

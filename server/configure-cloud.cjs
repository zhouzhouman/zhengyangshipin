'use strict'
// 只同步公开项目标识。商户配置留在云函数环境变量中。
const fs=require('node:fs')
const path=require('node:path')
const projectFile=path.join(__dirname,'../cloudfunctions/springShop/project.json')
const clientFile=path.join(__dirname,'../miniprogram/config/cloud.ts')
const project=require(projectFile)
const {appid}=require('../project.config.json')
const env=process.argv[2]?.trim()

if (!/^wx[\da-f]{16}$/.test(appid) || appid!==project.appid)
  throw Error('请先核对开发者工具与 springShop 的 AppID')
if (!env || !/^[a-z][a-z0-9-]{4,62}[a-z0-9]$/.test(env))
  throw Error('用法：npm run cloud:configure -- 完整云环境ID')
if (project.env && project.env!==env)
  throw Error('已有其他环境配置，请先核对数据和管理端配对，未改写配置')
const client=fs.readFileSync(clientFile,'utf8')
const line=/^export const cloudEnv: string = '[^']*'/m
if (!line.test(client)) throw Error('未找到小程序云环境配置')
project.env=env
require('./desk-key.cjs').pair()
fs.writeFileSync(projectFile,JSON.stringify(project,null,2)+'\n')
fs.writeFileSync(clientFile,client.replace(line,"export const cloudEnv: string = '"+env+"'"))
console.log('已同步 AppID 和环境，完成电脑端本地配对。请核对后部署 springShop。',appid,env)

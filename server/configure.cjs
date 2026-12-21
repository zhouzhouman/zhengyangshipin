'use strict'
// 只把公开的 AppID 和 HTTPS 来源同步到小程序，禁止复制整个环境配置。
const fs = require('node:fs')
const path = require('node:path')
const {parseEnv} = require('node:util')
const local = path.join(__dirname,'.env')
const projectFile = path.join(__dirname,'../project.config.json')
const serviceFile = path.join(__dirname,'../miniprogram/config/service.ts')

function sync() {
  if (!fs.existsSync(local)) fs.copyFileSync(local+'.example',local,fs.constants.COPYFILE_EXCL)
  const config = parseEnv(fs.readFileSync(local,'utf8'))
  const appid=String(config.WX_APP_ID || '').trim()
  if (!/^wx[a-fA-F0-9]{16}$/.test(appid)) throw new Error('请先在 server/.env 中填写有效的正式小程序 WX_APP_ID。')
  const origin=String(config.PUBLIC_ORIGIN || '').trim()
  if (origin && !/^https:\/\/[a-zA-Z0-9.-]+$/.test(origin)) {
    throw new Error('PUBLIC_ORIGIN 需填写 HTTPS 域名，不带路径、端口或结尾斜杠。本机开发可留空。')
  }
  const json=JSON.parse(fs.readFileSync(projectFile,'utf8'))
  const before=fs.readFileSync(serviceFile,'utf8')
  const line=/^export const serviceOrigin: string = '[^']*'/m
  if (!line.test(before)) throw new Error('未找到小程序的接口配置项，已停止写入。')
  const after=before.replace(line,"export const serviceOrigin: string = '"+origin+"'")
  if (json.appid!==appid) {
    json.appid=appid
    fs.writeFileSync(projectFile,JSON.stringify(json,null,2)+'\n')
  }
  if (before!==after) fs.writeFileSync(serviceFile,after)
  console.log('已应用小程序 AppID '+appid)
  console.log(origin?'服务地址 '+origin:'当前为本机开发模式，仅微信开发者工具可连接。')
  if (!config.WX_APP_SECRET) console.warn('尚未配置微信登录服务端密钥。请在实际运行后端的环境中设置。')
  console.log('请重启商城服务并在微信开发者工具中重新打开项目。')
}
try { sync() } catch (error) {
  console.error(error.message)
  process.exitCode=1
}

'use strict'
const fs=require('node:fs')
const path=require('node:path')
const {execFileSync}=require('node:child_process')
const {evaluate}=require('./cloud.cjs')
const {pair}=require('./desk-key.cjs')
const project=require('../cloudfunctions/springShop/project.json')

async function connect() {
  const local=path.join(__dirname,'.env')
  if (fs.existsSync(local)) process.loadEnvFile(local)
  if (process.env.SHOP_BACKEND==='local') return
  pair()
  const port=Number(process.env.WX_AUTOMATION_PORT||19583)
  if (!Number.isInteger(port)||port<1||port>65535) throw new Error('开发者工具端口无效')
  const appId=()=>evaluate(()=>wx.getAccountInfoSync().miniProgram.appId,null,port)
  let current
  try {current=await appId()} catch { /* 首次启动时工具尚未连接 */ }
  if (current && current!==project.appid) throw new Error('开发者工具端口已被其他项目占用，请修改 WX_AUTOMATION_PORT')
  if (!current) {
    const cli=[process.env.WX_IDE_CLI,String.raw`D:\tool\code\wx\微信web开发者工具\cli.bat`,
      String.raw`D:\Stable Build\微信web开发者工具\cli.bat`,
      path.join(process.env['ProgramFiles(x86)']||'','Tencent','微信web开发者工具','cli.bat'),
      path.join(process.env.ProgramFiles||'','Tencent','微信web开发者工具','cli.bat')
    ].find(file=>file&&fs.existsSync(file))
    if (!cli) throw new Error('请在 server/.env 中填写 WX_IDE_CLI 为微信开发者工具 cli.bat 的位置')
    const folder=path.resolve(__dirname,'..')
    if (/[%"&|<>]/.test(cli+folder)) throw new Error('开发工具或项目路径含特殊字符，请手动开启联调')
    execFileSync(process.env.ComSpec||'cmd.exe',['/d','/s','/c',
      '""'+cli+'" auto --project "'+folder+'" --auto-port '+port+' --lang zh"'],
      {windowsVerbatimArguments:true,windowsHide:true,stdio:'inherit',timeout:90000})
    for (let n=0;n<18&&!current;n++) {
      await new Promise(resolve=>setTimeout(resolve,900))
      try {current=await appId()} catch { /* 等待小程序编译完成 */ }
    }
  }
  if (current!==project.appid) throw new Error('请检查微信开发者工具登录状态、服务端口和项目 AppID')
  console.log('已连接微信开发者工具，云环境 '+project.env)
}
connect().catch(e=>{console.error(e.message);process.exitCode=1})

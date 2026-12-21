'use strict'
const http = require('node:http')
const path = require('node:path')
const fs = require('node:fs')
const {openDatabase,check,ShopError} = require('./db.cjs')
const {auth,wechatIdentity} = require('./auth.cjs')
const {makeShop} = require('./shop.cjs')
const {preparePhoto} = require('./products.cjs')
const {orderWorkbook} = require('./workbook.cjs')
const {chinaDate} = require('./reports.cjs')

const files = new Map([
  ['/', ['index.html','text/html']],
  ['/app.js',['app.js','text/javascript']],
  ['/commerce.js',['commerce.js','text/javascript']],
  ['/style.css',['style.css','text/css']],
  ['/seal.svg',['seal.svg','image/svg+xml']]
])
async function readJSON(req,max=32768) {
  check(req.headers['content-type']?.split(';')[0].trim()==='application/json','需使用 JSON 请求',415)
  let size=0
  const chunks=[]
  for await (const part of req) {
    size+=part.length
    check(size<=max,'请求内容过长，请检查图片或表单大小',413)
    chunks.push(part)
  }
  let body
  try {body=JSON.parse(Buffer.concat(chunks).toString('utf8'))} catch {check(false,'数据格式有误')}
  check(body && typeof body==='object' && !Array.isArray(body),'数据格式有误')
  return body
}

function createServer(db,env) {
  const identity=auth(db)
  const shop=makeShop(db)
  const cloudDesk=env.SHOP_BACKEND==='cloud' ? require('./cloud.cjs').connectDesk(Number(env.WX_AUTOMATION_PORT||19583)) : null
  if (cloudDesk && env.PUBLIC_ORIGIN) throw Error('开发者工具联调仅限本机，不能用公网地址转发。')
  const origin=env.PUBLIC_ORIGIN || ''
  if (origin && (!origin.startsWith('https://') || new URL(origin).origin!==origin))
    throw new Error('PUBLIC_ORIGIN 应为完整 HTTPS 来源，不含路径或末尾斜杠')
  const limits=new Map()
  function throttle(key,max) {
    const now=Date.now()
    if (limits.size>1024) for (const [k,r] of limits) if (r.until<=now) limits.delete(k)
    const entry=limits.get(key)
    if (!entry || entry.until<=now) limits.set(key,{count:1,until:now+60000})
    else check(++entry.count<=max,'操作太频繁，请稍后再试',429)
  }
  const server=http.createServer(async (req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' blob: data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
    const cookie=(value)=>res.setHeader('Set-Cookie','gift_admin='+value+'; HttpOnly; SameSite=Strict; Path=/desk/; Max-Age='+
      (value?28800:0)+(origin?'; Secure':''))
    res.setHeader('Content-Type','application/json; charset=utf-8')
    try {
      const host=req.headers.host
      check(host && (origin ? new URL(origin).host===host : /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)),
        '请使用已配置的服务域名',403)
      if (req.method==='GET' && req.url==='/exceljs.min.js') {
        res.setHeader('Content-Type','text/javascript')
        return res.end(fs.readFileSync(require.resolve('exceljs/dist/exceljs.min.js')))
      }
      const media=/^\/media\/([a-f0-9]{64}|zhen|zun|ruyi)\.jpg$/.exec(req.url)
      if (req.method==='GET' && media) {
        const key=media[1]
        const bytes=key.length===64 ? db.one('SELECT jpeg FROM photos WHERE hash=?',key)?.jpeg
          : fs.readFileSync(path.join(__dirname,'../miniprogram/assets/images/products',key+'.jpg'))
        check(bytes,'图片不存在',404)
        res.setHeader('Content-Type','image/jpeg')
        res.setHeader('Cache-Control','public, max-age=86400')
        return res.end(bytes)
      }
      const file=files.get(req.url)
      if (file && req.method==='GET') {
        const content=fs.readFileSync(path.join(__dirname,'public',file[0]))
        res.setHeader('Content-Type',file[1]+'; charset=utf-8')
        return res.end(content)
      }
      const route=/^\/(api|desk)\/([A-Za-z]+)$/.exec(req.url)
      check(req.method==='POST' && route,'请求地址不存在',404)
      const web=route[1]==='desk', method=route[2]
      check(!cloudDesk || web,'请使用微信云开发入口',404)
      if (web) check(req.headers.origin===(origin || 'http://'+host),'请打开管理端后操作',403)
      const credential=web ? /(?:^|;\s*)gift_admin=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie||'')?.[1]
        : /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization||'')?.[1]
      const productWrite=['adminAddProduct','adminProduct'].includes(method)
      if (productWrite) {
        const {admin}=identity.principal(credential,web)
        check(admin && !admin.changeRequired,'未获得管理权限',403)
      }
      const input=await readJSON(req,productWrite?7*1024*1024:method==='create'?128*1024:32768)
      const photo=productWrite?await preparePhoto(input.photoData):null
      const ip=origin ? req.headers['x-real-ip'] || req.socket.remoteAddress : req.socket.remoteAddress
      if (['login','password','bind'].includes(method)) throttle(ip+'/'+route[0],web?8:24)
      let data
      if (!web && method==='catalog') data=shop.catalog()
      else if (!web && method==='login') data=identity.userLogin(await wechatIdentity(input.code,env))
      else if (web && method==='login') {
        const result=identity.adminLogin(input)
        cookie(result.cookie)
        data={changeRequired:result.changeRequired}
      } else {
        const actor=identity.principal(credential,web)
        if (cloudDesk && web && !['logout','password'].includes(method)) {
          if (method==='account') {
            data=identity.manage(actor,'account',input)
            if (!data.changeRequired) Object.assign(data,await cloudDesk('account'))
          } else {
            check(actor.admin && !actor.admin.changeRequired,'请先修改初始密码',403)
            check(method.startsWith('admin') || ['bindCode','unbind'].includes(method),'无此操作',404)
            data=await cloudDesk(method,input,photo)
          }
        } else if (['logout','bind','account','password','bindCode','unbind'].includes(method)) {
          data=db.transaction(()=>identity.manage(actor,method,input))
          if (web && (method==='logout'||method==='password')) cookie('')
        } else data=shop.dispatch(actor,method,input,photo)
        if (method==='adminExport') {
          const content=await orderWorkbook(data)
          res.setHeader('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
          res.setHeader('Content-Disposition','attachment; filename="orders-'+chinaDate(Date.now())+'.xlsx"')
          return res.end(content)
        }
      }
      res.end(JSON.stringify({data}))
    } catch (error) {
      const known=error instanceof ShopError
      if (!known) console.error('请求处理失败',error.code || error.name)
      res.statusCode=known?error.status:500
      res.end(JSON.stringify({message:known?error.message:'服务暂时不可用，请稍后重试'}))
    }
  })
  let timer
  server.on('listening',()=>{
    if (cloudDesk) return
    shop.expire()
    timer=setInterval(()=>{
      try { shop.expire() } catch(error) { console.error('超时订单处理失败',error.code||error.name) }
    },15000)
    timer.unref()
  })
  server.on('close',()=>clearInterval(timer))
  return server
}

if (require.main===module) {
  const local=path.join(__dirname,'.env')
  if (fs.existsSync(local)) process.loadEnvFile(local)
  process.env.SHOP_BACKEND=process.env.SHOP_BACKEND||'cloud'
  const port=Number(process.env.PORT || 8787)
  const db=openDatabase()
  const server=createServer(db,process.env)
  server.on('error',error=>{
    if (error.code==='EADDRINUSE') {
      console.error('端口 '+port+' 正在使用。如商城已启动，可直接打开管理端。')
    } else console.error('服务启动失败',error.code)
    db.close()
    process.exitCode=1
  })
  server.listen(port,'127.0.0.1',()=>{
    console.log('商城管理端 '+(process.env.PUBLIC_ORIGIN||'http://127.0.0.1:'+port))
    if (process.env.SHOP_BACKEND==='cloud')
      console.log('微信云开发管理模式，请保持微信开发者工具和商城窗口运行。')
    else if (!process.env.WX_APP_ID || !process.env.WX_APP_SECRET)
      console.log('微信登录未配置，需在服务端设置 WX_APP_ID 和 WX_APP_SECRET。')
    console.log('服务运行期间请保持此窗口打开，按 Ctrl+C 停止。')
  })
  const stop=()=>server.close(()=>db.close())
  process.on('SIGINT',stop)
  process.on('SIGTERM',stop)
}
module.exports={createServer}

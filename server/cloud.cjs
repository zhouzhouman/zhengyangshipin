'use strict'
const {randomUUID}=require('node:crypto')
const {sign}=require('./desk-key.cjs')
const {ShopError,check}=require('./db.cjs')
const project=require('../cloudfunctions/springShop/project.json')

// 本机联调经开发者工具的 loopback 自动化接口调用微信。传输的仅是已签名的单次业务请求。
// 私钥、后台登录密码和浏览器 Cookie 不进入模拟器或小程序。
function evaluate(fn,arg,port) {
  return new Promise((resolve,reject)=>{
    const socket=new WebSocket('ws://127.0.0.1:'+port)
    const id=randomUUID()
    const fail=()=>finish(null,new ShopError('请先在本机启动微信开发者工具并运行「启动商城」',503))
    let done=false
    const timer=setTimeout(fail,30000)
    function finish(result,error) {
      if(done) return
      done=true
      clearTimeout(timer)
      socket.close()
      if (error) reject(error)
      else resolve(result)
    }
    socket.addEventListener('open',()=>socket.send(JSON.stringify({
      id,method:'App.callFunction',params:{functionDeclaration:fn.toString(),args:[arg]}
    })))
    socket.addEventListener('message',e=>{
      let data
      try { data=JSON.parse(e.data) } catch { return }
      if (data.id!==id) return
      if (data.error) return fail()
      finish(data.result?.result)
    })
    socket.addEventListener('error',fail)
    socket.addEventListener('close',fail)
  })
}

async function viaIDE({appid,env,data}) {
  if (wx.getAccountInfoSync().miniProgram.appId!==appid) return {status:403,message:'开发者工具当前项目不匹配'}
  const config={env}
  try {
    const result=await wx.cloud.callFunction({name:'springShop',data,config})
    return result.result
  } catch(e) {return {status:503,message:'微信云调用失败，请检查开发者工具的登录和云环境（'+(e.errCode||'网络异常')+'）'}}
}

function connectDesk(port) {
  check(Number.isInteger(port)&&port>0&&port<65536,'开发者工具端口不正确')
  async function call(data) {
    const result=await evaluate(viaIDE,{...project,data},port)
    if (result?.status!==200) throw new ShopError(result?.message||'云端未返回数据',result?.status||503)
    return result.data
  }
  const cloud=(method,input)=>call(sign(method,input))
  const pics=new Map()
  async function cover(ref) {
    if(!pics.has(ref)) {
      const data=await Promise.all(ref.slice(4).split('.').map(key=>call({method:'photo',input:{key}})))
      const body=data.join('')
      const type=body.startsWith('iVBOR')?'png':body.startsWith('UklG')?'webp':'jpeg'
      if (pics.size>=15) pics.delete(pics.keys().next().value)
      pics.set(ref,'data:image/'+type+';base64,'+body)
    }
    return pics.get(ref)
  }
  return async function desk(method,input={},photo) {
    const payload={...input,photoData:undefined,photoParts:undefined}
    if (photo) {
      const body=photo.toString('base64')
      payload.photoParts=[]
      for(let i=0;i<body.length;i+=262144) {
        payload.photoParts.push(await cloud('adminPhoto',{index:payload.photoParts.length,body:body.slice(i,i+262144)}))
      }
    }
    const value=await cloud(method,payload)
    if (method==='adminOverview') {
      await Promise.all(value.products.map(async p=>{
        if (p.photo?.startsWith('pic:')&&!p.archived) p.previewURL=await cover(p.photo).catch(()=>'')
      }))
    }
    return value
  }
}
module.exports={connectDesk,evaluate}

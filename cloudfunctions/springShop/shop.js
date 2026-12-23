'use strict'
const {check,token,digest,text,day,cents,addressFields,productFields,quote}=require('./domain')
const orders=require('./orders')
const {payments}=require('./payments')
const {estimate}=require('./freight')
const seed=require('./catalog.json')
const {appid,env}=require('./project.json')

function initialCatalog() {
  return {kind:'catalog',products:seed.map(p=>({...p,listed:true,archived:false,revision:1,stock:null,epoch:0,photo:''})),
    fee:null,freightMinutes:2880,payMinutes:1440}
}
function viewCatalog(shop,staff) {
  const {fee,payMinutes,freightMinutes}=shop
  const products=shop.products.filter(p=>staff||!p.archived).map(({epoch,...p})=>p)
  return {fee,payMinutes,freightMinutes,products,regional:fee===null}
}
function changeAddress(user,method,input) {
  const list=user.addresses
  const pos=list.findIndex(row=>row.id===input.id)
  if (input.id || method!=='saveAddress') check(pos>=0,'地址已变更，请重新选择',409)
  let saved
  if (method==='deleteAddress') {
    list.splice(pos,1)
  } else if (method==='setDefault') {
    list.unshift(list.splice(pos,1)[0])
  } else {
    check(pos>=0||list.length<50,'最多可保存 50 个地址')
    saved={...addressFields(input.form),id:input.id||token(10)}
    if (pos>=0) list.splice(pos,1)
    list.splice(input.form.isDefault===true||pos===0?0:1,0,saved)
  }
  list.forEach((a,i)=>{a.isDefault=i===0})
  return saved||list
}
function changeCatalog(shop,method,input,photo) {
  if (method==='adminFee') {
    shop.fee=input.fee===null?null:cents(input.fee,true)
    return true
  }
  if (method==='adminTimers') {
    const {payMinutes,freightMinutes}=input
    check([payMinutes,freightMinutes].every(n=>Number.isInteger(n)&&n>=1&&n<=43200),'时限需为 1 至 43200 分钟')
    Object.assign(shop,{payMinutes,freightMinutes})
    return true
  }
  const adding=method==='adminAddProduct'
  let p=adding?{id:'g'+token(8),revision:0,archived:false,epoch:0}:shop.products.find(p=>p.id===input.id)
  if (!adding) check(p && p.revision===input.revision,'商品资料或库存已变更，请刷新',409)
  if (method==='adminArchive'||method==='adminRestore') {
    p.archived=method==='adminArchive'
    p.listed=false
  } else {
    check(!p.archived,'请先恢复礼盒',409)
    const fields=productFields(input,p)
    // 改成不限量后，原有预留不能再退回新设置的库存。
    if (fields.stock===null && p.stock!=null) p.epoch++
    Object.assign(p,fields)
    if (photo) p.photo=photo
    if (adding) shop.products.push(p)
  }
  p.revision++
  check(Buffer.byteLength(JSON.stringify(shop))<800000,'礼盒资料过多，请精简后重试')
  return {id:p.id}
}
function validImage(bytes) {
  check(Buffer.isBuffer(bytes)&&bytes.length>10,'封面大小或内容异常')
  const start=bytes.subarray(0,12).toString('hex')
  check(start.startsWith('ffd8ff')||start.startsWith('89504e470d0a1a0a')||
    /^52494646[0-9a-f]{8}57454250/.test(start),'请上传 JPG、PNG 或 WebP 图片')
}
const partPattern=/^i[0-9a-f]{30}$/
async function uploadPart(store,{body,index}) {
  check(Number.isInteger(index) && index>=0 && index<27 && typeof body==='string' &&
    body.length>0 && body.length<=262144 && /^[a-zA-Z0-9+/]+={0,2}$/.test(body),'封面数据有误')
  const bytes=Buffer.from(body,'base64')
  check(bytes.toString('base64')===body,'封面编码不正确')
  if (!index) validImage(bytes)
  const key='i'+digest(bytes).slice(0,30)
  await store.put(key,{kind:'image',body,bytes:bytes.length})
  return key
}
async function readPart(store,key) {
  check(typeof key==='string' && partPattern.test(key),'封面编号无效')
  const row=await store.get(key)
  check(row?.kind==='image','未找到封面',404)
  return row
}
// 头像只允许本人通过 profile 访问。与公开封面使用不同的文档编号和类型。
const avatarKey=uid=>'a'+uid.slice(1)
function needsProfile(user) {
  // 旧账号保留已选资料。用户主动恢复默认资料后也不再提示。
  return !user || (!user.profileConfirmed && !user.keepDefault && !user.hasAvatar &&
    user.nickname==='新春礼客' && user.avatarId==='fortune')
}
function checkAvatar(body) {
  check(typeof body==='string' && body.length<=131072,'头像太大，请换一张图片')
  const bytes=Buffer.from(body,'base64')
  check(bytes.length>100 && bytes.toString('base64')===body && bytes.readUInt16BE(0)===0xffd8 &&
    bytes.readUInt16BE(bytes.length-2)===0xffd9,'头像格式不正确，请重新选择')
  // 仅接收小程序裁剪的正方形 JPEG，限制解码时的像素数。
  for (let pos=2;pos+10<bytes.length && bytes[pos]===0xff;) {
    const marker=bytes[pos+1],length=bytes.readUInt16BE(pos+2)
    if (length<2 || pos+2+length>bytes.length || marker===0xda) break
    if ([0xc0,0xc1,0xc2].includes(marker)) {
      const side=bytes.readUInt16BE(pos+5)
      if (length>=11 && side===bytes.readUInt16BE(pos+7) && side>0 && side<=320) return
      break
    }
    pos+=length+2
  }
  check(false,'头像尺寸不正确，请重新选择')
}
async function setProfile(tx,user,input) {
  const nickname=text(input.nickname,64,'昵称')
  check(nickname.replace(/[\u200B-\u200D\uFEFF]/g,'').trim(),'请输入昵称')
  check(['fortune','spring','joy','gift'].includes(input.avatarId),'请选择头像')
  const revision=user.profileRevision||0
  check(input.profileRevision===undefined || input.profileRevision===revision,'资料已在其他设备修改，请重新打开页面',409)
  if (input.avatarData!==undefined) {
    if (input.avatarData!=='') checkAvatar(input.avatarData)
    if (input.avatarData || user.hasAvatar)
      await tx.put(avatarKey(user.uid),{kind:'avatar',body:input.avatarData})
    user.hasAvatar=!!input.avatarData
  }
  const result={nickname,avatarId:input.avatarId,profileRevision:revision+1}
  Object.assign(user,result,{profileConfirmed:true})
  return result
}
function service(store,gateway=null,shippingAPI=null) {
  const pay=payments(store,gateway)
  const shipping=require('./wechat-shipping').shippingService(store,shippingAPI)
  const refunds=require('./refunds').refunds(store,gateway)
  let initialized
  async function setup() {
    await store.ensure()
    if (!await store.get('catalog')) await store.atomic(async tx=>{
      if (!await tx.get('catalog')) await tx.put('catalog',initialCatalog())
    })
  }
  function ready() {
    if (!initialized) initialized=setup().catch(err=>{initialized=null;throw err})
    return initialized
  }
  async function session(tx,uid,auth) {
    const u=await tx.get(uid)
    check(u?.kind==='user' && typeof auth==='string' &&
      u.sessions.some(s=>s.until>Date.now() && s.hash===digest(auth)),'登录已过期，请重新登录',401)
    return u
  }
  async function login(uid,initialProfile) {
    const raw=token()
    return store.atomic(async tx=>{
      const now=Date.now()
      const user=await tx.get(uid)||{kind:'user',uid,created:now,addresses:[],nickname:'新春礼客',avatarId:'fortune',sessions:[]}
      // 在事务内再次核对，旧登录页、并发登录均不能覆盖已有资料。
      if (initialProfile!==undefined && needsProfile(user)) {
        check(initialProfile && typeof initialProfile==='object' && !Array.isArray(initialProfile),'登录资料无效')
        const {nickname,avatarData}=initialProfile
        if (nickname!==undefined || avatarData!==undefined) {
          await setProfile(tx,user,{nickname:nickname===undefined?user.nickname:nickname,
            avatarData,avatarId:user.avatarId,profileRevision:initialProfile.profileRevision})
        } else user.profileConfirmed=true
      }
      user.sessions=user.sessions.filter(s=>s.until>now).slice(-7)
      user.sessions.push({hash:digest(raw),until:now+7*day})
      user.lastLogin=now
      await tx.put(uid,user)
      return {token:raw,needsProfile:needsProfile(user)}
    })
  }
  async function detail(id,uid) {
    const key=orders.orderKey(id)
    let row=await store.get(key)
    orders.requireOrder(row,uid)
    if (row.status==='待收货' && row.order.wechatShipping?.state==='synced') {
      await shipping.sync(id,true)
      row=await store.get(key)
    }
    if (row.pay && row.status==='待付款') {
      try { await pay.sync(row) }
      catch { return {...row.order,paymentChecking:true} }
      row=await store.get(key)
    }
    return {...orders.requireOrder(row,uid),...(uid?{}:{reference:row.reference,
      notifiedAt:row.notifiedAt||0,reconciliation:row.reconciliation||null,
      refundNumber:row.refundRequest?.id||'',refundReason:row.refundRequest?.reason||'',
      refundReference:row.refundReference||''})}
  }
  async function customer(uid,auth,method,input,openid,ip) {
    const actor={name:'微信/'+uid.slice(1,9),uid,staff:false}
    if (method==='receiptInfo') {
      await session(store,uid,auth)
      const row=await store.get(orders.orderKey(input.id)),o=orders.requireOrder(row,uid)
      check(o.status==='待收货','请刷新订单',409)
      if (!o.wechatShipping || o.wechatShipping.state==='local') return {local:true}
      check(o.wechatShipping.state==='synced','微信发货信息尚未确认，请联系商家核对',409)
      return {transactionId:row.reference}
    }
    if (method==='update' && input.action==='cancel') {
      const row=await store.atomic(async tx=>{
        await session(tx,uid,auth)
        return pay.cancel(tx,actor,input.id)
      })
      return pay.sync(row)
    }
    if (['profile','orders','order','addresses','checkoutQuote','preparePayment','paymentStatus'].includes(method)) {
      const user=await session(store,uid,auth)
      if (method==='addresses') return user.addresses
      if (method==='checkoutQuote') {
        const address=user.addresses.find(a=>a.id===input.addressId)
        check(address,'地址已变更，请重新选择',409)
        return quote(input.items,await store.get('catalog'),address.region[0])
      }
      if (method==='preparePayment') return pay.prepare(input.id,uid,openid,ip)
      if (method==='paymentStatus') {
        const row=await store.get(orders.orderKey(input.id))
        orders.requireOrder(row,uid)
        const o=await pay.sync(row)
        return {status:o.status,paid:o.paymentMethod==='wechat' && ['待发货','待收货','已完成'].includes(o.status)}
      }
      if (method==='order') return {...await detail(input.id,uid),serverTime:Date.now()}
      if (method==='orders') return orders.list(store,input,uid)
      const [operator,counts,avatar]=await Promise.all([
        store.get('operator'),orders.counts(store,uid),
        user.hasAvatar && input.withAvatar===true ? store.get(avatarKey(uid)) : null
      ])
      return {nickname:user.nickname,avatarId:user.avatarId,needsProfile:needsProfile(user),
        profileRevision:user.profileRevision||0,avatarData:avatar?.kind==='avatar'?avatar.body:'',
        admin:operator?.uid===uid,counts,addressCount:user.addresses.length}
    }
    return store.atomic(async tx=>{
      const user=await session(tx,uid,auth)
      let result=true
      switch (method) {
        case 'logout': user.sessions=user.sessions.filter(s=>s.hash!==digest(auth)); break
        case 'bind': {
          const op=await tx.get('operator')
          const code=String(input.code||'').trim().toUpperCase()
          check(op && !op.uid && op.until>Date.now() && op.hash===digest(code),'绑定码无效或已过期')
          await tx.put('operator',{kind:'operator',uid})
          await orders.audit(tx,actor.name,'bind','admin')
          return true
        }
        case 'saveProfile': result=await setProfile(tx,user,input);break
        case 'saveAddress': case 'deleteAddress': case 'setDefault':
          result=changeAddress(user,method,input);break
        case 'create': return orders.create(tx,user,input,await pay.enabled(tx))
        case 'update': return orders.update(tx,actor,input)
        case 'hide': {
          const key=orders.orderKey(input.id)
          const row=await tx.get(key)
          check(['已取消','已完成'].includes(orders.requireOrder(row,uid).status),'只能移除已结束的订单')
          row.hidden=true
          await tx.put(key,row)
          return true
        }
        default: check(false,'无此操作',404)
      }
      await tx.put(uid,user)
      return result
    })
  }
  async function authorize(tx,actor) {
    if (actor.web) return
    await session(tx,actor.uid,actor.auth)
    const op=await tx.get('operator')
    check(op && op.uid===actor.uid,'未获得管理权限',403)
  }
  async function admin(actor,method,input) {
    await authorize(store,actor)
    if (method==='adminShippingStatus') {
      check(shippingAPI,'微信发货服务未配置',503)
      return shippingAPI.status()
    }
    if (method==='adminSyncShipping') return (await shipping.sync(input.id))||{label:'正在核对，请稍后刷新'}
    if (method==='adminRefund'||method==='adminCheckRefund') {
      check(actor.web,'请在配对电脑上核对退款',403)
      return method==='adminRefund'?refunds.start(actor,input):refunds.query(input.id)
    }
    if (method==='adminReconcilePayment') {
      check(actor.web && gateway,'请在配对电脑上核对微信交易',403)
      const row=await store.get(orders.orderKey(input.id))
      check(row?.paidAt && row.pay?.merchant===gateway.merchant && row.reference,'未找到该商户收款记录',404)
      const verification=await pay.reconcile(row)
      let shippingState=null,shippingError=null
      const [fulfillment,history]=await Promise.allSettled([
        shippingAPI?shippingAPI.getOrder(row):Promise.resolve(null),gateway.refundHistory(row)])
      if (fulfillment.status==='fulfilled') shippingState=fulfillment.value?.orderState??null
      else shippingError=String(Number(fulfillment.reason?.errCode)||fulfillment.reason?.status||'UNAVAILABLE')
      return {...verification,shippingState,shippingError,refundHistory:history.value||'unknown'}
    }
    if (method==='adminPhoto') return uploadPart(store,input)
    if (method==='account') return {bound:!!(await store.get('operator'))?.uid,env}
    if (method==='adminOverview') {
      const [shop,counts,members]=await Promise.all([store.get('catalog'),orders.counts(store),store.count({kind:'user'})])
      return {...viewCatalog(shop,true),counts,members}
    }
    if (method==='adminStats') return orders.stats(store,input.days)
    if (method==='adminAudit') return store.list({kind:'audit'},0,50)
    if (method==='adminOrders') return orders.list(store,input)
    if (method==='adminExport') {
      check(actor.web,'请在电脑端导出',403)
      const rows=await orders.list(store,input,null,true)
      await orders.audit(store,actor.name,'adminExport',rows.length+' 单')
      return rows
    }
    if (method==='adminDetail') return detail(input.id)
    if (method==='adminFreightQuote') {
      const order=orders.requireOrder(await store.get(orders.orderKey(input.id)))
      check(order.status==='待付款' && order.fee===null && order.expiresAt>Date.now(),'请刷新订单再核定运费',409)
      check(order.freightRate,'该订单没有地区报价，请手动核定运费')
      check(!order.netGrams || order.netGrams<=50000,'单件限重 50 kg，请先核对拆件方案')
      const fee=estimate(order.freightRate,input.extraKg)
      check(fee!==null,'请填写 0 至 50 kg 以内的计费续重，最多三位小数')
      return {fee}
    }
    if (method==='adminUpdate' && input.action==='cancel') {
      const row=await store.atomic(async tx=>{
        await authorize(tx,actor)
        return pay.cancel(tx,actor,input.id)
      })
      return pay.sync(row)
    }
    let photo
    if (['adminProduct','adminAddProduct'].includes(method) && input.photoParts) {
      const ids=input.photoParts
      check(Array.isArray(ids) && ids.length>0 && ids.length<=27,'封面大小超出限制')
      const parts=await Promise.all(ids.map(id=>readPart(store,id)))
      check(parts.reduce((total,p)=>total+p.bytes,0)<=5*1024*1024 &&
        parts.slice(0,-1).every(p=>p.body.length===262144),'封面数据不完整')
      validImage(Buffer.from(parts[0].body,'base64'))
      photo='pic:'+ids.join('.')
    }
    return store.atomic(async tx=>{
      await authorize(tx,actor)
      if (method==='bindCode'||method==='unbind') {
        check(actor.web,'请使用电脑管理端',403)
        const op=await tx.get('operator')
        const code=method==='bindCode'?token(6).toUpperCase():''
        if (code) check(!op?.uid,'已有绑定账号，需先解绑')
        await tx.put('operator',{kind:'operator',uid:'',hash:code?digest(code):'',until:code?Date.now()+300000:0})
        await orders.audit(tx,actor.name,method,'admin')
        return code?{code}:true
      }
      if (method==='adminUpdate') return orders.update(tx,actor,input)
      if (method==='adminShipBatch') return orders.batch(tx,actor,input.rows)
      check(['adminProduct','adminAddProduct','adminArchive','adminRestore','adminFee','adminTimers'].includes(method),'无此操作',404)
      const shop=await tx.get('catalog')
      const result=changeCatalog(shop,method,input,photo)
      await tx.put('catalog',shop)
      await orders.audit(tx,actor.name,method,result.id||(method==='adminFee'?String(shop.fee):'订单时限'))
      return result
    })
  }
  async function run(actor,method,input={}) {
    check(typeof method==='string' && input && typeof input==='object' && !Array.isArray(input),'数据格式有误')
    await ready()
    if (method==='photo') return (await readPart(store,input.key)).body
    if (method==='loginOptions' && !actor.web) {
      // 微信调用上下文已核验。登录前不返回头像、昵称或其他用户资料。
      const user=await store.get(actor.uid)
      return needsProfile(user) ? {choose:true,profileRevision:user?.profileRevision||0} : {choose:false}
    }
    if (method==='login' && !actor.web) return login(actor.uid,input.initialProfile)
    if (['catalog','profile','order','orders','create','adminOrders','adminDetail','adminOverview','adminExport'].includes(method))
      await orders.expire(store)
    if (method==='catalog') return {...viewCatalog(await store.get('catalog'),false),wechatPay:await pay.enabled()}
    if (actor.web || method.startsWith('admin')) return admin({...actor,staff:true},method,input)
    return customer(actor.uid,actor.auth,method,input,actor.openid,actor.ip)
  }
  return {
    ready,
    wechat(context,event) {
      check(context.APPID===appid && context.OPENID,'请在本小程序中登录',401)
      const uid='u'+digest(appid+'/'+context.OPENID).slice(0,30)
      return run({uid,openid:context.OPENID,ip:context.CLIENTIP||context.CLIENTIPV6,
        web:false,name:'微信/'+uid.slice(1,9),auth:event.token},event.method,event.input)
    },
    paymentReady:pay.enabled,
    verifyPayment:pay.verify,
    desk(method,input) { return run({web:true,name:'电脑/admin'},method,input) },
    async paymentNotification(id) { await ready();return pay.notify(id) },
    async sweep() {
      await ready()
      const expired=await orders.expire(store)
      const [payments,deliveries,refundChecks,receipts]=await Promise.all([pay.sweep(),shipping.sweep(),refunds.sweep(),pay.reconcileDue()])
      return {expired,payments,deliveries,refundChecks,receipts}
    }
  }
}
module.exports={service}

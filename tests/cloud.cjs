'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {service}=require('../cloudfunctions/springShop/shop')
const {appid,env}=require('../cloudfunctions/springShop/project.json')
const {token}=require('../cloudfunctions/springShop/domain')
const {orderWorkbook}=require('../server/workbook.cjs')
const fs=require('node:fs')

const {memory}=require('./memory.cjs')

test('兼容官方定时来源和已签名的 SCF 定时器，拒绝普通客户端模拟触发',()=>{
  const {isExpiryTimer}=require('../cloudfunctions/springShop/trigger')
  const {generateKeyPairSync,sign}=require('node:crypto')
  const {publicKey,privateKey}=generateKeyPairSync('ed25519')
  const timer={Type:'Timer',TriggerName:'springGiftExpiry'}
  const context={SOURCE:'wx_devtools',OPENID:'previous'}
  assert.equal(isExpiryTimer(timer,{SOURCE:'wx_trigger'},null),true)
  assert.equal(isExpiryTimer(timer,context,publicKey),false)
  const proof=target=>sign(null,Buffer.from([timer.TriggerName,target,appid].join('/')),privateKey).toString('base64')
  assert.equal(isExpiryTimer({...timer,Message:proof('other')},context,publicKey),false)
  assert.equal(isExpiryTimer({...timer,Message:proof(env)},context,publicKey),true)
  assert.equal(isExpiryTimer({...timer,Message:proof(env),TriggerName:'other'},context,publicKey),false)
})

test('云库自检在隔离键中下单，取消后回滚且不修改原有业务数据',async()=>{
  const {checkDatabase}=require('../cloudfunctions/springShop/check-database')
  const store=memory()
  const before={kind:'catalog',products:[{stock:30}]}
  await store.put('catalog',before)
  assert.deepEqual(await checkDatabase(store),{order:true,idempotent:true,combinedFreight:true,stockRestored:true,rollback:true})
  assert.deepEqual(await store.get('catalog'),before)
  assert.equal(await store.count({}),1)
})

test('云库读取与建集合都找不到资源时，明确提示检查 Document 服务',async()=>{
  const {storeFor}=require('../cloudfunctions/springShop/store')
  const missing=async()=>{throw Object.assign(new Error('missing'),{code:'RESOURCE_NOT_FOUND'})}
  const store=storeFor({database:()=>({collection:()=>({limit:()=>({get:missing})}),createCollection:missing})})
  await assert.rejects(store.ensure(),{code:'DOCUMENT_NOT_ENABLED'})
})

test('微信资料按身份隔离，头像与昵称同步，恢复印章后清除缩略图',async()=>{
  const store=memory(),shop=service(store)
  const call=(OPENID,method,input={},token='')=>shop.wechat({APPID:appid,OPENID},{method,input,token})
  const first=await call('alice','login'),bob=await call('bob','login')
  assert.equal(first.needsProfile,true)
  const save=input=>call('alice','saveProfile',input,first.token)
  const profile=()=>call('alice','profile',{withAvatar:true},first.token)
  const avatarData=(await require('sharp')('miniprogram/assets/images/products/zhen.jpg')
    .resize(240,240).jpeg().toBuffer()).toString('base64')
  const original={nickname:'小年快乐🧧',avatarId:'fortune',avatarData,profileRevision:0}
  const {digest}=require('../cloudfunctions/springShop/domain')
  const privateKey='a'+digest(appid+'/alice').slice(0,30)
  await assert.rejects(call('alice','saveProfile',original),/过期/)
  await assert.rejects(call('alice','profile',{withAvatar:true},bob.token),/过期/)
  await assert.rejects(save({...original,avatarData:'wxfile://tmp/avatar'}),/头像/)
  await assert.rejects(save({...original,avatarData:'a'.repeat(131073)}),/太大/)
  await assert.rejects(save({...original,avatarData:fs.readFileSync('miniprogram/assets/images/products/zhen.jpg','base64')}),/尺寸/)
  await assert.rejects(save({...original,nickname:'\u200b'}),/昵称/)
  assert.equal((await profile()).profileRevision,0)
  await save(original)
  const second=await call('alice','login')
  assert.equal(second.needsProfile,false)
  const reloaded=await call('alice','profile',{withAvatar:true},second.token)
  assert.equal(reloaded.nickname,original.nickname)
  assert.equal(reloaded.avatarData,avatarData)
  assert.equal((await call('alice','profile',{},second.token)).avatarData,'')
  assert.equal((await call('bob','profile',{withAvatar:true,uid:'alice'},bob.token)).avatarData,'')
  await assert.rejects(call('bob','photo',{key:privateKey}),/封面/)
  await assert.rejects(save({...original,avatarData:''}),/其他设备/)
  await save({nickname:'新春安康',avatarId:'fortune',profileRevision:1})
  assert.equal((await profile()).avatarData,avatarData)
  await save({nickname:'新春礼客',avatarId:'fortune',avatarData:'',profileRevision:2})
  assert.equal((await profile()).avatarData,'')
  assert.equal((await store.get(privateKey)).body,'')
  assert.equal((await profile()).needsProfile,false)
  assert.deepEqual(await call('alice','loginOptions'),{choose:false})
  await call('alice','login',{initialProfile:original})
  assert.equal((await profile()).avatarData,'')
})

test('首次登录可直接保存微信资料，再次登录或并发登录不会覆盖主动修改的内容',async()=>{
  const store=memory(),shop=service(store)
  const call=(method,input={},token='',OPENID='first')=>shop.wechat({APPID:appid,OPENID},{method,input,token})
  const options=()=>call('loginOptions')
  assert.deepEqual(await options(),{choose:true,profileRevision:0})
  assert.equal(await store.count({kind:'user'}),0)
  const initialProfile={nickname:'新年好',avatarData:'wxfile://broken',profileRevision:0}
  await assert.rejects(call('login',{initialProfile}),/头像/)
  assert.equal(await store.count({kind:'user'}),0)
  initialProfile.avatarData=(await require('sharp')('miniprogram/assets/images/products/zhen.jpg')
    .resize(240,240).jpeg().toBuffer()).toString('base64')
  const [a,b]=await Promise.all([call('login',{initialProfile}),
    call('login',{initialProfile:{nickname:'另一台设备',profileRevision:0}})])
  assert.deepEqual(await options(),{choose:false})
  const read=token=>call('profile',{withAvatar:true},token)
  assert.equal((await read(a.token)).nickname,initialProfile.nickname)
  assert.equal((await read(b.token)).avatarData,initialProfile.avatarData)
  await call('saveProfile',{nickname:'我的新名字',avatarId:'joy',avatarData:'',profileRevision:1},a.token)
  const again=await call('login',{initialProfile})
  const after=await read(again.token)
  assert.equal(after.nickname,'我的新名字')
  assert.equal(after.avatarId,'joy')
  assert.equal(after.avatarData,'')
  assert.equal(after.profileRevision,2)
  await call('login',{initialProfile:{profileRevision:0}},'','skip')
  assert.deepEqual(await call('loginOptions',{},'','skip'),{choose:false})
  const later=await call('login',{initialProfile},'','skip')
  assert.equal((await call('profile',{withAvatar:true},later.token,'skip')).avatarData,'')
})

test('登录直接返回下单或原操作页面，保留商品数量和订单筛选',()=>{
  const {loginRoute}=require('../.build/utils/login-route')
  for (const [query,path] of [
    [{source:'direct',id:'zhen',count:'3'},'/pages/checkout/index?source=direct&id=zhen&count=3'],
    [{source:'cart'},'/pages/checkout/index?source=cart'],
    [{target:'orders',status:'待收货'},'/pages/orders/index?status='+encodeURIComponent('待收货')],
    [{target:'address'},'/pages/address/index'],[{target:'admin'},'/pages/admin/index'],
    [{target:'profile',redirect:'https://example.org'},'']
  ]) {
    assert.equal(loginRoute(query),path)
  }
})

test('CloudBase 微信身份、双端库存、幂等下单、到期释放和批量发货',async t=>{
  const shop=service(memory()),desk=shop.desk
  let now=Date.now()
  t.mock.method(Date,'now',()=>now)
  const call=(name,method,input={},token='')=>shop.wechat({OPENID:name,APPID:appid},{method,input,token})
  const alice=(await call('alice','login')).token
  const bob=(await call('bob','login')).token
  const user=(method,input)=>call('alice',method,input,alice)
  const phone=(method,input)=>call('bob',method,input,bob)
  await assert.rejects(call('bob','profile',{},alice),/过期/)
  await assert.rejects(phone('adminOverview'),/权限/)
  const {code}=await desk('bindCode')
  await phone('bind',{code})
  await assert.rejects(user('bind',{code}),/绑定码/)
  const p=(await phone('adminOverview')).products[0]
  const body=fs.readFileSync('miniprogram/assets/images/products/zhen.jpg').toString('base64')
  await assert.rejects(user('adminPhoto',{body,index:0}),/权限/)
  const key=await desk('adminPhoto',{body,index:0})
  await phone('adminProduct',{...p,stock:1,photoParts:[key]})
  assert.equal(await user('photo',{key}),body)
  assert.equal((await user('catalog')).products[0].photo,'pic:'+key)
  await assert.rejects(user('photo',{key:'operator'}),/封面/)
  assert.equal((await desk('adminOverview')).products[0].stock,1)
  const address=await user('saveAddress',{form:{name:'测试',phone:'13800000000',region:['测试','测试','测试'],detail:'测试地址'}})
  const create={requestId:token(12),address,source:'direct',quote:{items:[{id:p.id,count:1,price:p.price}],goods:p.price,fee:null,total:null}}
  const [order,repeat]=await Promise.all([user('create',create),user('create',create)])
  assert.equal(order.id,repeat.id)
  await assert.rejects(user('create',{...create,requestId:token(12)}),/库存不足/)
  assert.equal((await desk('adminOverview')).products[0].stock,0)
  assert.equal((await phone('adminOrders')).items[0].id,order.id)
  await assert.rejects(phone('order',{id:order.id}),/不存在/)
  const fee=await desk('adminUpdate',{id:order.id,action:'freight',fee:500})
  assert.equal((await user('order',{id:order.id})).total,fee.total)
  now=fee.expiresAt+1
  await shop.sweep()
  await shop.sweep()
  assert.equal((await phone('adminOverview')).products[0].stock,1)
  assert.equal((await user('order',order)).status,'已取消')
  await desk('adminFee',{fee:0})
  const second=await user('create',{...create,requestId:token(12),quote:{...create.quote,fee:0,total:p.price}})
  await phone('adminUpdate',{id:second.id,action:'receipt',amount:second.total,verified:true,reference:'TEST123456'})
  const rows=[{id:second.id,carrier:'测试承运方',tracking:'TEST54321'}]
  await assert.rejects(desk('adminShipBatch',{rows:[...rows,...rows]}),/重复/)
  await desk('adminShipBatch',{rows})
  assert.equal((await user('order',second)).status,'待收货')
  assert.equal((await phone('adminStats',{days:7})).totals.paid,1)
  assert((await orderWorkbook(await desk('adminExport'))).length>2000)
  await desk('unbind')
  await assert.rejects(phone('adminOverview'),/权限/)
  await user('logout')
  await assert.rejects(user('addresses'),/过期/)
})
test('小程序云模式没有本机降级，不接收冒用 AppID',async()=>{
  const storage=new Map()
  let init
  global.wx={
    getStorageSync:k=>storage.get(k),setStorageSync:(k,v)=>storage.set(k,v),
    cloud:{init:opts=>{init=opts},callFunction:async({name,data,config})=>{
      assert.equal(name,'springShop')
      assert.equal(config.env,env||'local-test-only')
      assert(!data.input.openid)
      return {result:data.method==='login'?{status:200,data:{token:'private'}}:{status:401,message:'请重新登录'}}
    }}
  }
  const api=require('../.build/api/client')
  const config=require('../.build/config/cloud')
  assert.equal(config.cloudEnv,env)
  if (!env) {
    await assert.rejects(api.login(),/尚未配置/)
    assert.equal(init,undefined)
    config.cloudEnv='local-test-only'
  }
  await api.login()
  assert.equal(init.env,env||'local-test-only')
  assert.equal(api.session(),'private')
  await assert.rejects(api.request('profile'),/重新登录/)
  assert.equal(api.session(),'')
  const shop=service(memory())
  assert.throws(()=>shop.wechat({APPID:'other',OPENID:'fake'},{method:'login'}),/登录/)
  assert.deepEqual(require('../server/catalog.json'),require('../cloudfunctions/springShop/catalog.json'))
  assert.equal(require('../project.config.json').appid,appid)
  assert(!fs.existsSync('cloudfunctions/springShop/.env'))
})

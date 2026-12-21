'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {openDatabase,passwordHash,token} = require('../server/db.cjs')
const {auth} = require('../server/auth.cjs')
const {createServer} = require('../server/index.cjs')
require('../.build/config/cloud').backend='local'

test('双端账号、订单流程与权限（独立内存库，不访问微信或店铺）',async t=>{
  const db=openDatabase(':memory:')
  const server=createServer(db,{})
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>{server.close(); db.close()})
  const origin='http://127.0.0.1:'+server.address().port
  const pwd=token(14), next=token(16)
  db.run('INSERT INTO admins(name,hash) VALUES (?,?)','admin',passwordHash(pwd))
  const identities=auth(db)
  const customer=identities.userLogin('buyer-a').token
  const manager=identities.userLogin('manager-b').token
  let cookie
  const call=async (key,op,input={},expected=200)=>{
    const web=key==='desk'
    const headers={'content-type':'application/json',origin}
    if(web && cookie) headers.cookie=cookie
    if(!web && key) headers.authorization='Bearer '+key
    const res=await fetch(origin+(web?'/desk/':'/api/')+op,{method:'POST',headers,body:JSON.stringify(input)})
    if(web && res.headers.has('set-cookie')) cookie=res.headers.get('set-cookie').split(';')[0]
    const data=await res.json()
    assert.equal(res.status,expected,op+' '+(data.message||''))
    return data.data
  }
  const desk=(...args)=>call('desk',...args)
  const user=(...args)=>call(customer,...args)
  const mobile=(...args)=>call(manager,...args)
  const page=await (await fetch(origin)).text()
  assert.match(page,/新春礼集/)
  await call(null,'login',{code:'unavailable'},503)
  await call(null,'profile',{},401)
  await user('adminOverview',{},403)
  await desk('login',{name:'admin',password:pwd})
  assert.equal((await desk('account')).changeRequired,true)
  await desk('adminOverview',{},403)
  await desk('password',{current:pwd,password:next})
  await desk('login',{name:'admin',password:next})
  const {code}=await desk('bindCode')
  await mobile('bind',{code})
  assert.equal((await mobile('profile')).admin,true)
  // 以仅在本次内存库中有效的测试账号运行小程序管理页。请求走本次测试的 HTTP 服务。
  let adminSpec
  global.Page=spec=>{adminSpec=spec}
  global.wx={
    getDeviceInfo:()=>({platform:'devtools'}),
    getStorageSync:()=>({version:1,token:manager}),
    request:opts=>{
      const route=new URL(opts.url).pathname
      fetch(origin+route,{method:opts.method,headers:opts.header,body:JSON.stringify(opts.data)})
        .then(async res=>opts.success({statusCode:res.status,data:await res.json()}))
        .catch(opts.fail)
    },
    showModal:opts=>{ if (!opts.success) throw new Error(opts.content);opts.success({confirm:true}) },
    showToast:()=>{},
    pageScrollTo:()=>{}
  }
  require('../.build/pages/admin/index.js')
  const vm={...adminSpec,data:structuredClone(adminSpec.data),setData(values){ Object.assign(this.data,values) }}
  const execute=vm.run.bind(vm)
  let last
  vm.run=fn=>{last=execute(fn);return last}
  await vm.load()
  assert.equal(vm.data.permitted,true)
  assert.equal(vm.data.products.length,3)
  vm.submit({currentTarget:{dataset:{op:'fee'}},detail:{value:{fee:'3.25'}}})
  await last
  assert.equal((await desk('adminOverview')).fee,325)
  vm.submit({currentTarget:{dataset:{op:'fee'}},detail:{value:{fee:''}}})
  await last
  assert.equal(vm.data.fee,'')
  assert.equal(vm.data.counts.length,5)
  assert.equal((await user('profile')).admin,false)
  await user('bind',{code},400)
  const product=(await desk('adminOverview')).products[0]
  await mobile('adminProduct',{...product,stock:3,price:18900})
  await desk('adminProduct',{...product,stock:6},409)
  const catalog=await call(null,'catalog')
  assert.equal(catalog.products[0].price,18900)
  await user('saveProfile',{nickname:'迎春',avatarId:'joy'})
  const relogin=identities.userLogin('buyer-a').token
  assert.equal((await call(relogin,'profile')).nickname,'迎春')
  const form={name:'下单人',phone:'13800000000',region:['浙江省','杭州市','西湖区'],detail:'一号',isDefault:false}
  const address=await user('saveAddress',{form})
  assert.equal(address.isDefault,true)
  const second=await user('saveAddress',{form:{...form,detail:'二号',isDefault:true}})
  assert.equal((await user('addresses'))[0].id,second.id)
  await user('deleteAddress',{id:second.id})
  assert.equal((await user('addresses'))[0].isDefault,true)
  assert.deepEqual(await mobile('addresses'),[])
  const quote={items:[{id:'zhen',count:2,price:18900}],goods:37800,total:null,fee:null}
  const submission={quote,source:'direct',address,requestId:token(10),remark:'福'}
  await user('create',{...submission,quote:{...quote,goods:18800}},409)
  const order=await user('create',submission)
  const {id}=order
  await vm.load()
  assert.equal(vm.data.rows[0].id,id)
  vm.view({currentTarget:{dataset:{id}}})
  await last
  assert.equal(vm.data.detail.phone,form.phone)
  assert.equal(vm.data.detail.pending,true)
  assert.equal(order.status,'待付款')
  assert.equal((await user('create',submission)).id,id)
  assert.equal((await mobile('adminOverview')).products[0].stock,1)
  await user('create',{...submission,requestId:token(10)},409)
  await mobile('order',{id},404)
  await user('update',{id,action:'ship'},409)
  await desk('adminUpdate',{id,action:'ship'},409)
  await user('deleteAddress',{id:address.id})
  assert.equal((await user('order',{id})).address.detail,'一号')
  const list=await user('orders',{keyword:'臻选',status:'待付款'})
  assert.equal(list.items.length,1)
  assert(!list.items[0].address)
  await mobile('adminUpdate',{id,action:'freight',fee:600})
  const payment={id,action:'receipt',verified:true,reference:'REF12345678',amount:38400}
  await desk('adminUpdate',{...payment,amount:37800},400)
  await desk('adminUpdate',payment)
  assert.equal((await user('order',{id})).status,'待发货')
  await vm.loadStats(1)
  assert.equal(vm.data.stats.total,'384.00')
  assert.equal(vm.data.stats.boxes,2)
  await user('adminStats',{},403)
  await user('adminExport',{},403)
  await user('adminShipBatch',{rows:[]},403)
  await mobile('adminExport',{},403)
  await user('update',{id,action:'cancel'},409)
  vm.submit({currentTarget:{dataset:{op:'ship'}},detail:{value:{carrier:'承运单位',tracking:'WX123456789'}}})
  await last
  assert.equal((await user('order',{id})).logistics.tracking,'WX123456789')
  await user('update',{id,action:'receive'})
  assert.equal((await user('order',{id})).history.length,4)
  await user('hide',{id})
  assert.equal((await user('orders')).items.length,0)
  assert.equal((await desk('adminDetail',{id})).status,'已完成')
  await mobile('adminFee',{fee:0})
  const newAddress=await user('saveAddress',{form})
  const single=await user('create',{...submission,address:newAddress,requestId:token(10),
    quote:{items:[{id:'zhen',count:1,price:18900}],goods:18900,total:18900,fee:0}})
  await user('update',{id:single.id,action:'cancel'})
  assert.equal((await mobile('adminOverview')).products[0].stock,1)
  const unlimited=await user('create',{...submission,address:newAddress,requestId:token(10),
    quote:{items:[{id:'zun',count:1,price:39800}],goods:39800,total:39800,fee:0}})
  const zu=(await desk('adminOverview')).products.find(p=>p.id==='zun')
  await desk('adminProduct',{...zu,stock:4})
  await desk('adminUpdate',{id:unlimited.id,action:'cancel'})
  assert.equal((await desk('adminOverview')).products.find(p=>p.id==='zun').stock,4)
  vm.setData({panel:'shelf'})
  vm.editProduct({currentTarget:{dataset:{}}})
  vm.submit({currentTarget:{dataset:{op:'product'}},detail:{value:{
    name:'新年点心',description:'好味道',introduction:'手工点心',stock:'11',price:'69.90',listed:true,items:'糕点\n饼干'
  }}})
  await last
  const giftBox=vm.data.products.at(-1)
  assert.equal(giftBox.price,6990)
  assert.equal(giftBox.stock,11)
  assert.deepEqual(giftBox.items,['糕点','饼干'])
  vm.submit({currentTarget:{dataset:{op:'archive',id:giftBox.id}},detail:{value:{}}})
  await last
  assert(vm.data.products.at(-1).archived)
  await desk('unbind')
  await mobile('adminOverview',{},403)
  await vm.load()
  assert.equal(vm.data.permitted,false)
  assert.equal(vm.data.detail,null)
  await user('logout')
  await user('profile',{},401)
})

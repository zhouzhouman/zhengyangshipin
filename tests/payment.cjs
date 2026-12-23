'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {service}=require('../cloudfunctions/springShop/shop')
const {appid,env}=require('../cloudfunctions/springShop/project.json')
const {cloudPay,notificationId}=require('../cloudfunctions/springShop/cloud-pay')
const {token}=require('../cloudfunctions/springShop/domain')
const {memory}=require('./memory.cjs')
const merchant='1000000000'
const paid='4200000000000000000000000001'
const ok={returnCode:'SUCCESS',resultCode:'SUCCESS'}
const payment={timeStamp:'1700000000',nonceStr:'test',package:'prepay_id=mock',signType:'MD5',paySign:'test'}

async function scenario(t,fee=0,enabled=true) {
  const store=memory(),calls=[]
  let now=Date.now()
  t.mock.method(Date,'now',()=>now)
  const trade={...ok,subMchId:merchant,subAppid:appid,subOpenid:'alice',
    tradeType:'JSAPI',tradeState:'NOTPAY',transactionId:paid}
  const sdk={
    async unifiedOrder(params) {
      calls.push(params)
      Object.assign(trade,{outTradeNo:params.outTradeNo,totalFee:params.totalFee})
      return {...ok,payment}
    },
    async queryOrder(params) {
      assert.deepEqual(params,{outTradeNo:trade.outTradeNo,subMchId:merchant})
      return {...trade}
    },
    async closeOrder(params) {
      assert.equal(params.outTradeNo,trade.outTradeNo)
      return ok
    }
  }
  const shop=service(store,cloudPay(sdk,enabled?merchant:'')),desk=shop.desk
  async function login(OPENID) {
    const context={OPENID,APPID:appid}
    const {token}=await shop.wechat(context,{method:'login'})
    return (method,input={})=>shop.wechat(context,{method,input,token})
  }
  const user=await login('alice'),bob=await login('bob')
  const p=(await desk('adminOverview')).products[0]
  await desk('adminProduct',{...p,stock:2})
  await desk('adminFee',{fee})
  const address=await user('saveAddress',{form:{name:'测试',phone:'13800000000',region:['测试','测试','测试'],detail:'测试地址'}})
  const create=()=>user('create',{requestId:token(12),address,source:'direct',
    quote:{items:[{id:p.id,count:1,price:p.price}],goods:p.price,fee,total:fee===null?null:fee+p.price}})
  const order=await create(),id=order.id
  const stock=async()=>(await user('catalog')).products[0].stock
  return {id,user,bob,shop,desk,order,calls,trade,sdk,create,stock,advance:ms=>{now+=ms}}
}

test('没有配置商户时不提供微信支付，保留手工订单取消流程',async t=>{
  const {order,user,id,stock,calls}=await scenario(t,0,false)
  assert.equal(order.paymentMethod,'manual')
  assert.equal((await user('catalog')).wechatPay,false)
  await assert.rejects(user('preparePayment',{id}),/未配置/)
  assert.equal(calls.length,0)
  assert.equal((await user('update',{id,action:'cancel'})).status,'已取消')
  assert.equal(await stock(),2)
})

test('预下单核验归属和运费，忽略客户端金额、商户及付款人，禁止手工入账',async t=>{
  const {id,order,user,bob,desk,calls}=await scenario(t,null)
  await assert.rejects(bob('preparePayment',{id}),/不存在/)
  await assert.rejects(user('preparePayment',{id}),/运费/)
  await assert.rejects(bob('paymentStatus',{id}),/不存在/)
  const freight=await desk('adminUpdate',{id,action:'freight',fee:501})
  await assert.rejects(desk('adminUpdate',{id,action:'receipt',verified:true,amount:freight.total,reference:paid}),/查单/)
  const req={id,subMchId:'wrong',totalFee:1,openid:'bob',paymentMethod:'manual'}
  assert.deepEqual(await user('preparePayment',req),payment)
  assert.equal(calls.length,1)
  assert.equal(calls[0].totalFee,order.goods+501)
  assert.equal(calls[0].subMchId,merchant)
  assert.equal(calls[0].subOpenid,'alice')
  assert.equal(calls[0].outTradeNo,id)
  assert.equal(calls[0].envId,env)
  assert.equal(calls[0].functionName,'springShop')
  assert.match(calls[0].timeExpire,/^\d{14}$/)
  assert.equal((await user('paymentStatus',{id,paid:true})).paid,false)
  await assert.rejects(user('paymentNotification',{id}),/无此操作/)
})

test('并发拉起被拦截，回调和主动查单并发只产生一次收款、一次统计',async t=>{
  const {id,user,shop,desk,trade,calls,stock,order}=await scenario(t)
  const results=await Promise.allSettled([user('preparePayment',{id}),user('preparePayment',{id})])
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
  assert.equal(calls.length,1)
  assert.equal(notificationId({...ok,outTradeNo:id}),id)
  assert.equal(notificationId({return_code:'SUCCESS',result_code:'SUCCESS',out_trade_no:id}),id)
  assert.equal(notificationId({method:'order',...ok,outTradeNo:id}),undefined)
  assert.equal(await shop.paymentNotification(id),false)
  trade.tradeState='SUCCESS'
  const rs=await Promise.all([shop.paymentNotification(id),user('paymentStatus',{id}),shop.paymentNotification(id)])
  assert.deepEqual(rs,[true,{status:'待发货',paid:true},true])
  await assert.rejects(user('preparePayment',{id}),/不能发起/)
  await assert.rejects(user('update',{id,action:'cancel'}),/已支付/)
  const detail=await desk('adminDetail',{id})
  assert.equal(detail.reference,paid)
  assert.equal(detail.history.length,2)
  assert.equal(detail.expiresAt,null)
  assert.equal((await user('order',{id})).reference,undefined)
  assert.equal((await desk('adminAudit')).filter(a=>a.action==='wechatPay').length,1)
  assert.equal((await desk('adminStats')).totals.amount,order.total)
  assert.equal(await stock(),1)
  await desk('adminUpdate',{id,action:'ship',carrier:'测试',tracking:'test0001'})
  assert.equal(await shop.paymentNotification(id),true)
  assert.equal((await user('order',{id})).status,'待收货')
})

test('异步通知不作为凭据，金额、币种、流水、商户、小程序、付款人及订单号必须一致',async t=>{
  const {id,user,desk,trade,shop,sdk}=await scenario(t)
  await user('preparePayment',{id})
  const good={...trade,tradeState:'SUCCESS'}
  for (const bad of [{totalFee:1},{feeType:'USD'},{transactionId:'x'},{subMchId:'wrong'},
    {subAppid:'wrong'},{subOpenid:'bob'},{outTradeNo:'other'},{tradeType:'NATIVE'},
    {tradeState:'REFUND'},{resultCode:'FAIL'},{returnCode:'FAIL'}]) {
    sdk.queryOrder=async()=>({...good,...bad})
    await assert.rejects(shop.paymentNotification(id))
    assert.equal((await desk('adminStats')).totals.amount,0)
  }
  sdk.queryOrder=async()=>good
  assert.equal((await user('order',{id})).status,'待发货')
})

test('同一微信流水不能重复记入其他订单',async t=>{
  const {id,user,desk,trade,shop,create}=await scenario(t)
  await user('preparePayment',{id})
  trade.tradeState='SUCCESS'
  await shop.paymentNotification(id)
  const next=await create()
  await user('preparePayment',{id:next.id})
  await assert.rejects(shop.paymentNotification(next.id),/流水/)
  assert.equal((await desk('adminStats')).totals.paid,1)
})

test('取消先锁定，微信确认关单前不释放库存；关单失败保留重试',async t=>{
  const {user,id,sdk,stock,shop,advance,desk}=await scenario(t)
  await user('preparePayment',{id})
  assert.equal((await user('update',{id,action:'cancel'})).paymentClosing,true)
  await assert.rejects(user('preparePayment',{id}),/不能发起/)
  advance(6*60000)
  sdk.closeOrder=async()=>({returnCode:'FAIL'})
  await shop.sweep()
  assert.equal(await stock(),1)
  sdk.closeOrder=async()=>ok
  advance(60001)
  await shop.sweep()
  await shop.sweep()
  assert.equal((await desk('adminDetail',{id})).status,'已取消')
  assert.equal(await stock(),2)
})

test('到期查单异常不释放库存，关单时遇到刚付款会补记到账',async t=>{
  const {id,user,shop,stock,trade,advance,sdk}=await scenario(t)
  await user('preparePayment',{id})
  advance(86400001)
  trade.resultCode='FAIL'
  assert.equal((await shop.sweep()).payments.failed,1)
  assert.equal(await stock(),1)
  assert.equal((await user('order',{id})).paymentChecking,true)
  trade.resultCode='SUCCESS'
  sdk.closeOrder=async()=>{trade.tradeState='SUCCESS';return {returnCode:'FAIL'}}
  advance(60001)
  await shop.sweep()
  assert.equal((await user('order',{id})).status,'待发货')
  assert.equal(await stock(),1)
})

test('预下单失败可重试，用户重试前查到已支付时不再次下单',async t=>{
  const {id,user,sdk,calls,trade}=await scenario(t)
  const start=sdk.unifiedOrder
  sdk.unifiedOrder=async()=>({returnCode:'FAIL'})
  await assert.rejects(user('preparePayment',{id}),/预下单/)
  sdk.unifiedOrder=start
  await user('preparePayment',{id})
  await user('preparePayment',{id})
  assert.deepEqual(calls[0],calls[1])
  trade.tradeState='SUCCESS'
  await assert.rejects(user('preparePayment',{id}),/已更新/)
  assert.equal(calls.length,2)
})

test('收银台只发送订单号，用户取消、待确认和真实查单成功分别提示',async t=>{
  const api=require('../.build/api/client')
  const {payForOrder}=require('../.build/api/payment')
  const {orderCard}=require('../.build/utils/order-view')
  const {order}=await scenario(t)
  assert.equal(orderCard(order).payable,true)
  for(const attrs of [{status:'已取消'},{total:null},{paymentMethod:'manual'},{paymentChecking:true},{paymentClosing:true}])
    assert.equal(orderCard({...order,...attrs}).payable,false)
  let confirmed=false,cancel=true
  t.mock.method(api,'request',async(method,input)=>{
    assert.deepEqual(input,{id:order.id})
    if (method==='preparePayment') return payment
    assert.equal(method,'paymentStatus')
    return {status:confirmed?'待发货':'待付款',paid:confirmed}
  })
  global.wx={requestPayment:params=>{
    assert.equal(params.package,payment.package)
    if (cancel) params.fail({errMsg:'requestPayment:fail cancel'})
    else params.success({})
  }}
  assert.match(await payForOrder(order.id),/取消支付/)
  cancel=false
  const pending=payForOrder(order.id)
  await assert.rejects(payForOrder(order.id),/正在支付/)
  assert.match(await pending,/待核实/)
  confirmed=true
  assert.equal(await payForOrder(order.id),'支付成功')
})

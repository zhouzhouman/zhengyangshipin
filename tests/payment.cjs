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

test('商户号不等于授权。受理关系缺失时关闭支付，成功预下单并查到未支付才允许新订单',async()=>{
  const store=memory(),context={APPID:appid,OPENID:'operator',CLIENTIP:'2001:db8::8'}
  const calls=[]
  let allowed=false
  const sdk={
    async queryOrder({outTradeNo}) {
      if (!calls.length || calls.at(-1).outTradeNo!==outTradeNo)
        return {...ok,resultCode:'FAIL',errCode:0,errCodeDes:allowed?'此交易订单号不存在':'受理关系不存在'}
      return {...ok,tradeState:'NOTPAY',subAppid:appid,subMchId:merchant,tradeType:'JSAPI',outTradeNo,totalFee:1}
    },
    async unifiedOrder(req) {calls.push(req);return {...ok,payment}}
  }
  const shop=service(store,cloudPay(sdk,merchant))
  const catalog=()=>shop.wechat(context,{method:'catalog'})
  const verify=()=>shop.verifyPayment(context.OPENID,context.CLIENTIP)
  assert.equal((await catalog()).wechatPay,false)
  await assert.rejects(shop.wechat(context,{method:'verifyPayment'}),/登录/)
  assert.deepEqual(await verify(),{ready:false,stage:'query',reason:'MERCHANT_RELATION_MISSING'})
  assert.equal(calls.length,0)
  assert.equal((await catalog()).wechatPay,false)
  allowed=true
  assert.deepEqual(await verify(),{ready:true,stage:'confirm'})
  assert.equal(calls[0].spbillCreateIp,context.CLIENTIP)
  assert.equal(calls[0].totalFee,1)
  assert.match(calls[0].outTradeNo,/^ZYCHECK[0-9a-f]{20}$/)
  assert.equal(await store.count({kind:'order'}),0)
  assert.equal((await catalog()).wechatPay,true)
  assert.equal(await service(store,cloudPay(sdk,'1000000001')).paymentReady(),false)
  allowed=false
  assert.equal((await verify()).ready,false)
  assert.equal((await catalog()).wechatPay,false)
})

test('云支付核验遇到 JSAPI 未授权、查单不一致和无效终端 IP 均不放行',async()=>{
  const sdk={
    queryOrder:async()=>({...ok,resultCode:'FAIL',errCode:'ORDERNOTEXIST'}),
    unifiedOrder:async()=>({...ok,resultCode:'FAIL',errCodeDes:'商户无权限'})
  }
  const shop=service(memory(),cloudPay(sdk,merchant))
  await assert.rejects(shop.verifyPayment('me','127.0.0.1'),/客户端 IP/)
  const verify=()=>shop.verifyPayment('me','192.0.2.2')
  assert.deepEqual(await verify(),{ready:false,stage:'prepay',reason:'PAYMENT_NOT_AUTHORIZED'})
  sdk.unifiedOrder=async()=>{
    sdk.queryOrder=async({outTradeNo})=>({...ok,outTradeNo,tradeState:'NOTPAY',subMchId:merchant,
      subAppid:appid,totalFee:2,tradeType:'JSAPI'})
    return {...ok,payment}
  }
  const mismatch=await verify()
  assert.equal(mismatch.reason,'PREPAY_FIELDS')
  assert.equal(mismatch.fields.amount,'mismatch')
  assert.equal(await shop.paymentReady(),false)
})

test('实测的 NOTPAY 响应可缺交易类型，必须由同笔预下单证明 JSAPI，任何冲突都拒绝',async()=>{
  const store=memory()
  let prepayType='JSAPI',queryType,amount=1,feeType='CNY',id
  const gateway=cloudPay({
    async unifiedOrder(req) {
      id=req.outTradeNo
      return {...ok,payment,tradeType:prepayType}
    },
    async queryOrder({outTradeNo}) {
      if (id!==outTradeNo) return {...ok,resultCode:'FAIL',errCodeDes:'订单不存在'}
      return {...ok,subMchId:merchant,subAppid:appid,outTradeNo,tradeState:'NOTPAY',
        tradeType:queryType,totalFee:amount,feeType}
    }
  },merchant)
  const shop=service(store,gateway)
  const run=()=>shop.verifyPayment('operator','192.0.2.17')
  assert.deepEqual(await run(),{ready:true,stage:'confirm'})
  assert.equal(await shop.paymentReady(),true)
  for(const sample of [[undefined,undefined,1,'CNY'],['NATIVE','JSAPI',1,'CNY'],
    ['JSAPI','NATIVE',1,'CNY'],['JSAPI',undefined,undefined,'CNY'],['JSAPI',undefined,1,'USD']]) {
    ;[prepayType,queryType,amount,feeType]=sample
    assert.equal((await run()).reason,'PREPAY_FIELDS')
    assert.equal(await shop.paymentReady(),false)
  }
})

async function scenario(t,fee=0,enabled=true,shipping=null) {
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
  if (enabled) await store.put('paymentSetup',{merchant,appid,env,ready:true})
  const shop=service(store,cloudPay(sdk,enabled?merchant:''),shipping),desk=shop.desk
  async function login(OPENID) {
    const context={OPENID,APPID:appid,CLIENTIP:'192.0.2.17'}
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

async function refundable(t) {
  const ctx=await scenario(t,700)
  const {id,user,sdk,trade,order}=ctx
  await user('preparePayment',{id})
  trade.tradeState='SUCCESS'
  await user('paymentStatus',{id})
  const sent=[]
  const info={...ok,transactionId:paid,outTradeNo:id,subMchId:merchant,subAppid:appid,totalFee:order.total}
  const confirmation={...info,refundCount:1,refundStatus_0:'PROCESSING',refundFee_0:order.total,
    outRefundNo_0:'R'+id,refundId_0:'50000000000000000000000001'}
  sdk.refund=async req=>{
    sent.push(req)
    return {...info,outRefundNo:req.outRefundNo,refundFee:req.refundFee}
  }
  sdk.queryRefund=async req=>{
    if (req.transactionId===paid) return {...ok,resultCode:'FAIL',errCode:'REFUNDNOTEXIST'}
    assert.equal(req.outRefundNo,'R'+id)
    return confirmation
  }
  return {...ctx,sent,confirmation,command:{id,confirmed:true,amount:order.total,reason:'发货前取消',suffix:id.slice(-6)}}
}

test('全额退款须配对电脑确认，申请后暂停发货，实际到账只冲减一次并恢复库存',async t=>{
  const {id,user,desk,order,sent,confirmation,stock,shop,command,advance}=await refundable(t)
  await assert.rejects(user('adminRefund',command),/管理权限/)
  for(const bad of [{amount:1},{confirmed:false},{suffix:'错误'},{reason:''}])
    await assert.rejects(desk('adminRefund',{...command,...bad}))
  assert.equal(sent.length,0)
  const result=await desk('adminReconcilePayment',{id})
  assert.equal(result.matched,true)
  assert.equal(result.refundHistory,'none')
  assert.equal((await desk('adminRefund',command)).state,'processing')
  assert.equal(sent[0].transactionId,paid)
  assert.equal(sent[0].totalFee,order.total)
  assert.equal(sent[0].refundFee,order.total)
  assert.equal((await desk('adminRefund',command)).state,'processing')
  assert.equal(sent.length,1)
  const row={id,carrier:'顺丰',tracking:'SF12345678'}
  await assert.rejects(desk('adminUpdate',{...row,action:'ship'}),/退款/)
  await assert.rejects(desk('adminShipBatch',{rows:[row]}),/退款/)
  assert.equal((await desk('adminStats')).totals.amount,order.total)
  assert.equal(await stock(),1)
  confirmation.refundStatus_0='SUCCESS'
  advance(62000)
  await Promise.all([shop.sweep(),desk('adminCheckRefund',{id})])
  assert.equal((await desk('adminCheckRefund',{id})).state,'success')
  const after=await user('order',{id})
  assert.equal(after.status,'已取消')
  assert.equal(after.refund.state,'success')
  assert.equal(after.refundReference,undefined)
  const {totals,ranking}=await desk('adminStats')
  assert.equal(totals.gross,order.total)
  assert.equal(totals.refunded,order.total)
  assert.equal(totals.amount,0)
  assert.equal(totals.boxes,0)
  assert.equal(ranking.length,0)
  assert.equal(await stock(),2)
  assert.equal((await desk('adminAudit')).filter(a=>a.action==='refundPaid').length,1)
  await assert.rejects(desk('adminRefund',command),/未发货/)
  assert.equal(sent.length,1)
  const exported=await desk('adminExport')
  assert.equal(exported[0].refundReference,confirmation.refundId_0)
  const book=new (require('exceljs').Workbook)()
  await book.xlsx.load(await require('../server/workbook.cjs').orderWorkbook(exported))
  assert.equal(book.getWorksheet('批量发货').rowCount,1)
  assert.equal(book.getWorksheet('订单汇总').getCell('AC2').value,order.total/100)
  assert.equal(book.getWorksheet('订单汇总').getCell('AF2').value,0)
})
test('退款超时不重发，商户、原流水、退款单号或金额异常时不冲销',async t=>{
  const {id,sdk,desk,command,order,stock,confirmation,advance,shop}=await refundable(t)
  let calls=0
  sdk.refund=async()=>{calls++;throw Error('timeout')}
  assert.equal((await desk('adminRefund',command)).state,'unknown')
  confirmation.refundStatus_0='SUCCESS'
  for (const bad of [{subMchId:'other'},{subAppid:'other'},{transactionId:'1'},{outTradeNo:'x'},
    {refundCount:2},{outRefundNo_0:'y'},{refundFee_0:1},{refundId_0:'invalid'},{feeType:'USD'}]) {
    sdk.queryRefund=async()=>({...confirmation,...bad})
    assert.equal((await desk('adminCheckRefund',{id})).state,'review')
  }
  advance(60000)
  await shop.sweep()
  assert.equal(calls,1)
  assert.equal((await desk('adminStats')).totals.amount,order.total)
  assert.equal(await stock(),1)
})
test('微信拒绝授权后不计退款，手动重试复用退款单号，已发货不能再退',async t=>{
  const {id,sdk,desk,command,advance}=await refundable(t)
  const sent=[]
  sdk.refund=async req=>{sent.push(req.outRefundNo);return {...ok,resultCode:'FAIL',errCode:'NOAUTH'}}
  assert.equal((await desk('adminRefund',command)).state,'denied')
  sdk.queryRefund=async()=>({...ok,resultCode:'FAIL',errCode:'REFUNDNOTEXIST'})
  await assert.rejects(desk('adminRefund',command),/退款已提交/)
  advance(61000)
  await desk('adminRefund',command)
  assert.deepEqual(sent,['R'+id,'R'+id])
})
test('发货后拒绝操作未发货退款接口',async t=>{
  const {id,order,desk}=await shipped(t)
  await assert.rejects(desk('adminRefund',{id,amount:order.total,suffix:id.slice(-6),reason:'测试',confirmed:true}),/未发货/)
})

test('次日按流水复核，差异不改账，重查成功后不循环对账，通知可单独追溯',async t=>{
  const {shop,trade,id,desk,user,order,advance}=await refundable(t)
  assert.equal((await desk('adminDetail',{id})).notifiedAt,0)
  await shop.paymentNotification(id)
  assert.ok((await desk('adminDetail',{id})).notifiedAt>0)
  assert.equal((await user('order',{id})).notifiedAt,undefined)
  assert.equal((await shop.sweep()).receipts.checked,0)
  advance(86400000*2)
  trade.totalFee=1
  assert.equal((await shop.sweep()).receipts.failed,1)
  assert.equal((await desk('adminDetail',{id})).reconciliation.matched,false)
  assert.equal((await desk('adminStats')).totals.amount,order.total)
  trade.totalFee=order.total
  advance(31*60000)
  assert.equal((await shop.sweep()).receipts.failed,0)
  assert.equal((await desk('adminDetail',{id})).reconciliation.matched,true)
  assert.equal((await shop.sweep()).receipts.checked,0)
})

async function shipped(t,mode='ok',batch=false) {
  const {shippingAPI}=require('../cloudfunctions/springShop/wechat-shipping')
  const sent=[]
  const remote={transactionId:paid,subMerchantId:merchant,openid:'alice',orderState:1}
  const api=shippingAPI({logistics:{getAllDelivery:async()=>({data:[{deliveryId:'SF',deliveryName:'顺丰速运'}]})},
    wxa:{sec:{order:{
      isTradeManaged:async()=>{
        if(mode==='denied')throw Object.assign(Error(),{errCode:48001})
        return {isTradeManaged:mode!=='local'}
      },
      getOrder:async()=>({order:remote}),
      uploadShippingInfo:async body=>{
        sent.push(body)
        if (mode==='timeout') throw Error('timeout')
        remote.orderState=2
        remote.shipping={shippingList:body.shippingList,finishShipping:true}
        return {errCode:0}
      }
    }}}})
  const ctx=await scenario(t,0,true,api)
  const {id,user,trade,desk,order}=ctx
  Object.assign(remote,{merchantTradeNo:id,paidAmount:order.total})
  await user('preparePayment',{id})
  trade.tradeState='SUCCESS'
  await user('paymentStatus',{id})
  const row={id,carrier:'顺丰',tracking:'SF12345678'}
  if (batch) await desk('adminShipBatch',{rows:[row]})
  else await desk('adminUpdate',{action:'ship',...row})
  return {...ctx,sent,remote}
}

test('微信单发货前核对原交易，定时与人工并发只上报一次，确认收货以微信查单为准',async t=>{
  const {shop,user,desk,id,sent,remote}=await shipped(t)
  await assert.rejects(user('update',{id,action:'receive'}),/微信确认/)
  await Promise.all([shop.sweep(),desk('adminSyncShipping',{id})])
  assert.equal(sent.length,1)
  assert.equal(sent[0].orderKey.transactionId,paid)
  assert.equal(sent[0].shippingList[0].expressCompany,'SF')
  assert.equal(sent[0].shippingList[0].contact.receiverContact,'****0000')
  assert.equal(sent[0].payer.openid,'alice')
  assert.equal((await user('receiptInfo',{id})).transactionId,paid)
  assert.equal((await user('order',{id})).status,'待收货')
  remote.orderState=3
  assert.equal((await user('order',{id})).status,'已完成')
  assert.equal(sent.length,1)
})
test('微信批量发货遇到提交超时仅回查，已有运单不同不覆盖',async t=>{
  const {shop,desk,id,sent,remote}=await shipped(t,'timeout',true)
  await shop.sweep()
  assert.equal((await desk('adminSyncShipping',{id})).state,'uncertain')
  remote.orderState=2
  remote.shipping={shippingList:[{expressCompany:'SF',trackingNo:'DIFFERENT'}],finishShipping:true}
  assert.equal((await desk('adminSyncShipping',{id})).state,'review')
  remote.shipping.shippingList=sent[0].shippingList
  assert.equal((await desk('adminSyncShipping',{id})).state,'synced')
  assert.equal(sent.length,1)
})
test('没有微信发货接口权限不伪报成功，普通顾客无法触发上报',async t=>{
  const {user,desk,id,sent}=await shipped(t,'denied')
  await assert.rejects(user('adminSyncShipping',{id}),/管理权限/)
  assert.equal((await desk('adminSyncShipping',{id})).state,'denied')
  assert.equal(sent.length,0)
})
test('未纳入微信发货管理时保留本地收货',async t=>{
  const {user,desk,id,sent}=await shipped(t,'local')
  assert.equal((await desk('adminSyncShipping',{id})).state,'local')
  assert.equal((await user('update',{id,action:'receive'})).status,'已完成')
  assert.equal(sent.length,0)
})

test('真机测试已撤下，旧预览版也不能开单、查测试单或发起支付',async t=>{
  const {user,desk,calls,shop}=await scenario(t)
  for(const method of ['openPaymentTrial','trialStatus','prepareTrialPayment']) {
    await assert.rejects(user(method),/无此操作/)
    await assert.rejects(desk(method),/无此操作/)
  }
  assert.equal(shop.openPaymentTrial,undefined)
  assert.equal(calls.length,0)
})

test('报价单 31 个目的地，完整省名和简称一致，未列地区不默认收费',()=>{
  const {rateFor,estimate}=require('../cloudfunctions/springShop/freight')
  const expected=[
    ['广东',500,100],['上海 江苏 浙江 福建 江西 湖北 安徽 广西 湖南 北京 天津 河南 重庆 四川',500,180],
    ['云南 海南 河北 贵州 山东',500,200],['陕西 山西 黑龙江 吉林 辽宁',500,300],
    ['内蒙古 甘肃 青海 宁夏',500,350],['新疆 西藏',1200,1200]
  ]
  const names=new Set()
  for (const [list,first,extra] of expected) for(const name of list.split(' ')) {
    const rate=rateFor(name)
    assert.equal(rate.first,first)
    assert.equal(rate.extra,extra)
    assert.deepEqual(rateFor(rate.province),rate)
    assert.equal(estimate(rate,'0'),first)
    assert.equal(estimate(rate,'2.5'),first+extra*2.5)
    names.add(rate.province)
  }
  assert.equal(names.size,31)
  for (const name of ['广东省东莞市','香港特别行政区','台湾省','',null,'__proto__']) assert.equal(rateFor(name),undefined)
  for (const kg of ['','-1','0.0001','1e1','50','NaN']) assert.equal(estimate(rateFor('广东'),kg),null)
})

test('混合礼盒只算一次首重，商家试算不改订单，正式核定后才可按应付总额预下单',async t=>{
  const {user,bob,desk,calls}=await scenario(t,null)
  const {products}=await user('catalog')
  assert.deepEqual(products.map(p=>p.netGrams),[1828,2394,2600])
  for (const p of products)
    assert.equal(p.netGrams,p.items.reduce((sum,v)=>sum+Number(v.match(/(\d+)g/)?.[1]||0),0))
  const address=await user('saveAddress',{form:{name:'测试',phone:'13800000000',region:['上海市','上海市','测试'],detail:'测试地址'}})
  const items=products.map(p=>({id:p.id,count:1,netGrams:1}))
  const req={items,addressId:address.id,province:'广东省',fee:1}
  await assert.rejects(bob('checkoutQuote',req),/地址/)
  const quote=await user('checkoutQuote',req)
  assert.equal(quote.netGrams,6822)
  assert.equal(quote.total,null)
  assert.equal(quote.freightRate.extra,180)
  const data={requestId:token(12),address,source:'cart',quote}
  await assert.rejects(user('create',{...data,quote:{...quote,fee:0,total:quote.goods}}),/变化/)
  const order=await user('create',{...data,quote:{...quote,netGrams:0,freightRate:{first:1,extra:0}}})
  const id=order.id
  assert.equal(order.netGrams,6822)
  assert.equal(order.freightRate.first,500)
  await assert.rejects(user('adminFreightQuote',{id,extraKg:'6'}),/管理权限/)
  const {fee}=await desk('adminFreightQuote',{id,extraKg:'6'})
  assert.equal(fee,1580)
  assert.equal((await user('order',{id})).total,null)
  await assert.rejects(user('preparePayment',{id}),/运费/)
  await desk('adminUpdate',{id,action:'freight',fee})
  await assert.rejects(desk('adminFreightQuote',{id,extraKg:'1'}),/刷新/)
  await user('preparePayment',{id,total:1})
  assert.equal(calls[0].totalFee,18800+28800+39800+1580)
})

test('真机页面逻辑接入内存商城，快速改数量不串价，商家核定运费后刷新才可付款',async t=>{
  const {user,desk,calls}=await scenario(t,null)
  const address=await user('saveAddress',{form:{name:'测试',phone:'13800000000',region:['广东省','东莞市','测试'],detail:'测试地址'}})
  const api=require('../.build/api/client')
  const oldWx=global.wx,oldPage=global.Page
  t.after(()=>{global.wx=oldWx;global.Page=oldPage})
  global.wx={setNavigationBarTitle(){},pageScrollTo(){},showToast({title}){throw Error(title)}}
  let page,release
  global.Page=spec=>{page={...spec,setData(next){Object.assign(this.data,next)}}}
  t.mock.method(api,'request',async(method,input)=>{
    if (method==='checkoutQuote' && input.items[0].count===2)
      await new Promise(resolve=>{release=resolve})
    return user(method,input)
  })
  require('../.build/pages/checkout/index')
  const checkout=page
  checkout.onLoad({source:'direct',id:'ruyi',count:'1'})
  checkout.setData({selectedId:address.id})
  await checkout.load()
  assert.equal(checkout.data.error,'')
  assert.equal(checkout.data.view.netWeight,'2.394 kg')
  assert.match(checkout.data.view.freightNote,/广东省/)
  const changing=checkout.changeCount({detail:{value:2}})
  await checkout.submit()
  assert.equal(checkout.data.receipt,null)
  await checkout.changeCount({detail:{value:3}})
  release()
  await changing
  assert.equal(checkout.data.view.netWeight,'7.182 kg')
  assert.equal(checkout.data.view.pending,true)
  await checkout.submit()
  const {id,payable}=checkout.data.receipt
  assert.equal(payable,false)
  await checkout.pay()
  assert.equal(calls.length,0)
  require('../.build/pages/orders/detail')
  page.onLoad({id})
  await page.load()
  assert.equal(page.data.order.payable,false)
  await desk('adminUpdate',{id,action:'freight',fee:1150})
  await page.load()
  assert.equal(page.data.order.payable,true)
  assert.equal(Number(page.data.order.amount),875.5)
})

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
  assert.equal(calls[0].spbillCreateIp,'192.0.2.17')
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
    {subAppid:'wrong'},{subOpenid:'bob'},{outTradeNo:'other'},{tradeType:'NATIVE'},{tradeType:undefined},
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

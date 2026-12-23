'use strict'
const {appid}=require('./project.json')
const {check,digest,token}=require('./domain')
const orders=require('./orders')
const minute=60000
const label={
  pending:'等待同步微信发货信息',synced:'微信已登记发货',confirmed:'微信已确认收货',
  local:'小程序未开通微信发货管理，已登记商城物流',
  denied:'微信发货接口未获授权，请在小程序后台核对发货管理',
  review:'请核对微信后台的原有发货记录，系统不会覆盖',
  carrier:'请核对快递公司，必要时在微信后台录入后重新核对',
  uncertain:'微信发货结果待核对，请先检查后台，避免重复录入',
  retry:'暂时无法核对微信物流，稍后重试'
}
function state(value) {return {state:value,label:label[value]}}
function company(name,list) {
  const normalized=s=>s.trim().toUpperCase().replace(/(快递|速递|速运|物流)$/,'')
  const matches=list.filter(c=>c.code===name.trim().toUpperCase()||normalized(name)===normalized(c.name))
  return matches.length===1?matches[0].code:null
}

function shippingAPI(api) {
  async function managed() {
    const r=await api.wxa.sec.order.isTradeManaged({appid})
    const enabled=r.isTradeManaged??r.is_trade_managed
    check(typeof enabled==='boolean','无法确认微信发货管理状态',503)
    return enabled
  }
  async function carriers() {
    const r=await api.logistics.getAllDelivery({})
    return r.data.map(v=>({code:v.deliveryId??v.delivery_id,name:v.deliveryName??v.delivery_name}))
      .filter(v=>v.name && v.code)
  }
  async function status() {
    const [a,b]=await Promise.allSettled([managed(),carriers()])
    const code=r=>r.status==='fulfilled'?null:String(Number(r.reason?.errCode)||'UNAVAILABLE')
    return {managed:a.value??null,carriers:b.value||[],managementError:code(a),carrierError:code(b)}
  }
  async function getOrder(row) {
    const r=await api.wxa.sec.order.getOrder({transactionId:row.reference})
    const o=r.order
    check(o && o.transactionId===row.reference && o.merchantTradeNo===row.order.id &&
      String(o.subMerchantId||o.merchantId)===row.pay.merchant && o.paidAmount===row.order.total &&
      o.openid && 'u'+digest(appid+'/'+o.openid).slice(0,30)===row.owner,'微信发货订单与商城不符',409)
    return o
  }
  async function upload(row,openid,expressCompany) {
    const o=row.order
    const info={trackingNo:o.logistics.tracking,expressCompany,
      itemDesc:Array.from(o.items.map(i=>i.name+'×'+i.count).join('、')).slice(0,120).join('')}
    if (expressCompany==='SF') info.contact={receiverContact:'****'+o.address.phone.slice(-4)}
    const res=await api.wxa.sec.order.uploadShippingInfo({
      orderKey:{orderNumberType:2,transactionId:row.reference},logisticsType:1,deliveryMode:1,
      shippingList:[info],uploadTime:new Date().toISOString(),payer:{openid}
    })
    check(res && (res.errCode??res.errcode)===0,'微信未确认发货结果',503)
  }
  return {managed,carriers,status,getOrder,upload}
}

// 发货与排队同一事务。网络调用在提交后执行，发出请求前持久化标记，超时后仅回查。
function shippingService(store,api) {
  async function sync(id,checkOnly=false) {
    const key=orders.orderKey(id),lease=token(12)
    const row=await store.atomic(async tx=>{
      const row=await tx.get(key),o=orders.requireOrder(row)
      check(o.wechatShipping && row.pay && row.reference && o.logistics,'该单无需同步微信发货')
      if (row.status!=='待收货'||row.shippingLock?.until>Date.now()) return null
      row.shippingLock={lease,until:Date.now()+minute}
      await tx.put(key,row)
      return row
    })
    if (!row) return
    const saved=row.order.wechatShipping.state
    let result='retry',sent=!!row.shippingSent
    try {
      if (saved==='local') result='local'
      else if (saved!=='synced' && !sent && !await api.managed()) result='local'
      else {
        const remote=await api.getOrder(row)
        const records=remote.shipping?.shippingList||[]
        const companies=await api.carriers()
        const code=company(row.order.logistics.carrier,companies)
        if (!code) result='carrier'
        else if (records.length || remote.orderState!==1 || remote.shipping?.finishShipping) {
          const same=records.length===1 && records[0].trackingNo===row.order.logistics.tracking &&
            records[0].expressCompany===code && remote.shipping?.finishShipping===true
          result=!same?'review':[3,4].includes(remote.orderState)?'confirmed':
            [2,6].includes(remote.orderState)?'synced':'review'
        } else if (sent || checkOnly || saved==='synced') result='uncertain'
        else {
          await store.atomic(async tx=>{
            const current=await tx.get(key)
            check(current.shippingLock?.lease===lease && !current.shippingSent &&
              current.status==='待收货' && current.reference===row.reference,'发货状态已改变',409)
            current.shippingSent=Date.now()
            await tx.put(key,current)
          })
          sent=true
          await api.upload(row,remote.openid,code)
          result='synced'
        }
      }
    } catch(e) {
      result=Number(e.errCode)===48001?'denied':e.status===409?'review':sent?'uncertain':'retry'
    }
    return store.atomic(async tx=>{
      const current=await tx.get(key)
      if (current?.shippingLock?.lease!==lease) return
      delete current.shippingLock
      if (current.status==='待收货') {
        if (saved==='synced' && result!=='confirmed') result='synced'
        current.order.wechatShipping=state(result)
        current.shippingTries=(current.shippingTries||0)+1
        current.shippingDue=['retry','uncertain'].includes(result) && current.shippingTries<5
          ?Date.now()+minute*2**current.shippingTries:0
        if (result==='confirmed') orders.transition(current,'已完成',Date.now())
        if (saved!==result) await orders.audit(tx,'微信发货',result==='confirmed'?'receive':'syncShipping',id+' '+label[result])
      }
      await tx.put(key,current)
      return current.order.wechatShipping
    })
  }
  async function sweep() {
    const due=await store.list({kind:'order',status:'待收货',shippingDue:Date.now()},0,4)
    const results=await Promise.allSettled(due.map(row=>sync(row.order.id)))
    return {checked:due.length,failed:results.filter(r=>r.status==='rejected' ||
      ['retry','denied','review','uncertain','carrier'].includes(r.value?.state)).length}
  }
  return {sync,sweep}
}
module.exports={shippingAPI,shippingService}

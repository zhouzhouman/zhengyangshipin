'use strict'
const {check,token}=require('./domain')
const orders=require('./orders')
const minute=60000
const system={staff:true,name:'微信支付'}

function payments(store,gateway) {
  function configured(row) {
    check(gateway && (!row.pay || row.pay.merchant===gateway.merchant),
      '微信支付未配置或商户已变更，请联系商家',503)
  }
  // SDK 请求始终放在事务外。重试同一商户订单号前先查单，避免再次拉起已付订单。
  async function prepare(id,uid,openid) {
    const key=orders.orderKey(id)
    const attempt=token(12)
    const row=await store.atomic(async tx=>{
      const row=await tx.get(key),o=orders.requireOrder(row,uid)
      configured(row)
      check(o.paymentMethod==='wechat' && o.status==='待付款' && !o.paymentClosing,'当前订单不能发起微信支付',409)
      check(o.fee!==null && Number.isSafeInteger(o.total) && o.total===o.goods+o.fee &&
        o.total>0 && o.total<=2147483647,'请先确认运费及订单金额')
      check(o.expiresAt>Date.now(),'付款时间已过，请刷新订单',409)
      check(!(row.preparing?.until>Date.now()),'正在发起支付，请稍候',409)
      row.preparing={attempt,until:Date.now()+minute}
      await tx.put(key,row)
      return row
    })
    try {
      if (row.pay) {
        const current=await sync(row)
        check(current.status==='待付款' && !current.paymentClosing,'订单状态已更新，请刷新',409)
      }
      const payment=await gateway.start(row.order,openid)
      await store.atomic(async tx=>{
        const latest=await tx.get(key),o=orders.requireOrder(latest,uid)
        check(latest.preparing?.attempt===attempt && o.status==='待付款' && !o.paymentClosing &&
          o.expiresAt>Date.now() && row.order.total===o.total,'订单状态已变化，请刷新',409)
        delete latest.preparing
        latest.pay=latest.pay||{merchant:gateway.merchant,startedAt:Date.now()}
        // 发出支付参数前，原子地从普通过期队列切到微信查单队列。
        latest.expires=0
        latest.payCheckAt=Math.min(o.expiresAt,Date.now()+minute)
        await tx.put(key,latest)
      })
      return payment
    } catch(err) {
      await store.atomic(async tx=>{
        const row=await tx.get(key)
        if (row?.preparing?.attempt===attempt) {
          delete row.preparing
          await tx.put(key,row)
        }
      })
      throw err
    }
  }
  async function sync(row) {
    const o=orders.requireOrder(row)
    if (!row.pay || o.status!=='待付款') return o
    configured(row)
    let result=await gateway.query(row)
    const closing=o.paymentClosing || o.expiresAt<=Date.now()
    if (closing && result.state==='NOTPAY') {
      // 云支付关单存在最短时间限制，提前取消时先禁止重试，定时器稍后关单。
      if (Date.now()<row.pay.startedAt+5*minute) return o
      if (await gateway.close(o.id)) result={state:'CLOSED'}
      else result=await gateway.query(row) // 查单与关单之间可能刚支付成功
    }
    if (result.state==='NOTPAY') return o
    return store.atomic(async tx=>{
      const current=await tx.get(orders.orderKey(o.id))
      check(current?.pay?.merchant===row.pay.merchant && current.owner===row.owner &&
        current.order.total===o.total,'交易核对失败，请联系商家',409)
      if (result.state==='SUCCESS') return orders.acceptPayment(tx,current,result.reference,result.paidAt)
      check(result.state==='CLOSED','微信交易状态待核实',409)
      if (current.status!=='待付款') return current.order
      return orders.update(tx,system,{id:o.id,action:'cancel'},false,true)
    })
  }
  async function cancel(tx,actor,id) {
    const key=orders.orderKey(id),row=await tx.get(key)
    const o=orders.requireOrder(row,actor.staff?null:actor.uid)
    if (!row.pay) {
      await orders.update(tx,actor,{id,action:'cancel'})
      return tx.get(key)
    }
    check(o.status==='待付款','订单已支付或已取消，请刷新',409)
    if (!o.paymentClosing) {
      o.paymentClosing=true
      row.payCheckAt=Date.now()
      await tx.put(key,row)
      await orders.audit(tx,actor.name,'requestClose',id)
    }
    return row
  }
  async function notify(id) {
    const row=await store.get(orders.orderKey(id))
    check(row?.pay && row.order.id===id,'未知支付订单',404)
    const o=await sync(row)
    return ['待发货','待收货','已完成'].includes(o.status)
  }
  async function sweep() {
    const due=await store.list({kind:'order',status:'待付款',payDue:Date.now()},0,10)
    // 先推进下次检查时间，避免单笔故障长期占用队首。
    const results=await Promise.allSettled(due.map(async item=>{
      const key=orders.orderKey(item.order.id)
      const row=await store.atomic(async tx=>{
        const current=await tx.get(key)
        if (!current?.payCheckAt || current.payCheckAt>Date.now() || current.status!=='待付款') return
        const now=Date.now(),end=current.order.expiresAt
        const wait=current.order.paymentClosing || now-current.pay.startedAt<5*minute?minute:5*minute
        current.payCheckAt=end>now?Math.min(end,now+wait):now+minute
        await tx.put(key,current)
        return current
      })
      if (row) await sync(row)
    }))
    const failed=results.filter(r=>r.status==='rejected').length
    if (failed) console.warn('微信查单待重试',failed)
    return {checked:due.length,failed}
  }
  return {prepare,sync,cancel,notify,sweep}
}
module.exports={payments}

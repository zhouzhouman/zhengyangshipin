'use strict'
const {check,token}=require('./domain')
const orders=require('./orders')
const minute=60000
const system={staff:true,name:'微信支付'}

function payments(store,gateway) {
  // 核验记录仅适用于同一云环境中的同一小程序、同一商户。换号后必须重新核验。
  const {appid,env}=require('./project.json')
  async function enabled(source=store) {
    if (!gateway) return false
    const record=await source.get('paymentSetup')
    return record?.ready===true && record.merchant===gateway.merchant &&
      record.appid===appid && record.env===env
  }
  async function verify(openid,ip) {
    check(gateway,'请先在云函数中设置支付商户号',503)
    const result=await gateway.verify(openid,ip)
    await store.put('paymentSetup',{kind:'paymentSetup',appid,env,merchant:gateway.merchant,
      checkedAt:Date.now(),...result})
    return result
  }
  function configured(row) {
    check(gateway && (!row.pay || row.pay.merchant===gateway.merchant),
      '微信支付未配置或商户已变更，请联系商家',503)
  }
  // SDK 请求始终放在事务外。重试同一商户订单号前先查单，避免再次拉起已付订单。
  async function prepare(id,uid,openid,ip) {
    const key=orders.orderKey(id)
    const attempt=token(12)
    const row=await store.atomic(async tx=>{
      const row=await tx.get(key),o=orders.requireOrder(row,uid)
      configured(row)
      check(await enabled(tx),'微信支付尚未通过商户核验，请联系商家',503)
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
      const payment=await gateway.start(row.order,openid,ip)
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
    if (!row.paidAt) await sync(row)
    return store.atomic(async tx=>{
      const current=await tx.get(orders.orderKey(id))
      if (!current.paidAt || !current.reference) return false
      if (!current.notifiedAt) {
        current.notifiedAt=Date.now()
        await tx.put(orders.orderKey(id),current)
      }
      return true
    })
  }
  // 逐笔复核原收款，保留原账，不根据异常响应冲销。
  async function reconcile(row) {
    configured(row)
    check(row?.paidAt && row.pay && row.reference && !row.order.refund,'请核对原付款记录或查询退款进度',409)
    let matched=false
    try {
      const trade=await gateway.query(row)
      matched=trade.state==='SUCCESS' && trade.reference===row.reference
    } catch { /* 查单未完成时保留原账，稍后再次核对 */ }
    const result={matched,amount:row.order.total,at:Date.now(),label:matched?'微信收款已核对':'待复核微信收款'}
    if (row.kind!=='order') return result
    return store.atomic(async tx=>{
      const key=orders.orderKey(row.order.id),current=await tx.get(key)
      check(current.reference===row.reference && !current.order.refund,'交易已变更，请刷新',409)
      if ((current.reconciliation?.at||0)>result.at) return current.reconciliation
      current.reconcileTries=(current.reconcileTries||0)+1
      current.reconcileDue=matched||current.reconcileTries>=4?0:Date.now()+30*minute
      if (current.reconciliation?.matched!==matched) await orders.audit(tx,'微信对账','reconcile',row.order.id+' '+result.label)
      current.reconciliation=result
      await tx.put(key,current)
      return result
    })
  }
  async function reconcileDue() {
    const rows=await store.list({kind:'order',reconcileDue:Date.now()},0,5)
    const results=await Promise.allSettled(rows.map(row=>reconcile(row)))
    return {checked:rows.length,failed:results.filter(r=>r.status==='rejected'||!r.value.matched).length}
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
  return {prepare,sync,cancel,notify,sweep,enabled,verify,reconcile,reconcileDue}
}
module.exports={payments}

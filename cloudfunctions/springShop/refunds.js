'use strict'
const {check,text,digest,token}=require('./domain')
const orders=require('./orders')
const minute=60000
const labels={processing:'微信退款处理中',unknown:'退款结果待核实',review:'退款需人工核对',
  denied:'待核实退款权限',missing:'微信暂未查到退款单',success:'已全额退款'}

// 仅配对电脑可以发起未发货整单退款。所有重试复用退款单号，定时器永远只查询。
function refunds(store,gateway) {
  function verify(row) {
    const o=orders.requireOrder(row)
    check(gateway && row.pay?.merchant===gateway.merchant && row.reference && row.paidAt &&
      o.paymentMethod==='wechat' && o.status==='待发货' && !o.logistics,'仅支持未发货的微信已付款订单',409)
    return o
  }
  async function record(row,result) {
    const key=orders.orderKey(row.order.id),request=row.refundRequest
    return store.atomic(async tx=>{
      const current=await tx.get(key)
      if (current?.order.refund?.state==='success') return current.order.refund
      const o=verify(current),r=current.refundRequest
      check(r?.id===request.id && current.reference===row.reference && row.order.total===o.total,'原支付单发生变化',409)
      const now=Date.now(),previous=o.refund.state
      if (r.attempt!==request.attempt && result.state!=='success') return o.refund
      let state=result.state
      if (previous==='processing' && state==='missing') state='unknown'
      if (state==='success') {
        const unique='f'+digest(result.reference).slice(0,30)
        check(!await tx.get(unique),'该退款流水已处理，请核账',409)
        await tx.put(unique,{kind:'refundReceipt',id:o.id})
        current.refundReference=result.reference
        current.refundedAt=now
        current.reconcileDue=0
        current.reconciliation={label:'已核实全额退款',at:now}
        await orders.restore(tx,current.allocation||[])
        current.allocation=[]
        orders.transition(current,'已取消',now)
        o.cancelReason='商家已按原付款全额退款'
      }
      r.checks++
      current.refundDue=['unknown','missing','processing'].includes(state) && r.checks<96
        ?now+(r.checks<6?minute:30*minute):0
      o.refund={state,label:labels[state],amount:o.total}
      await tx.put(key,current)
      if (previous!==state) await orders.audit(tx,'微信退款',state==='success'?'refundPaid':'refundStatus',o.id+' '+labels[state])
      return o.refund
    })
  }
  async function query(id) {
    const row=await store.get(orders.orderKey(id))
    if (row?.order.refund?.state==='success') return row.order.refund
    verify(row)
    check(row.refundRequest,'该笔订单未申请退款')
    let result
    try {result=await gateway.queryRefund(row)}
    catch(e) {result={state:e.status===409?'review':'unknown'}}
    return record(row,result)
  }
  async function start(actor,input) {
    const key=orders.orderKey(input.id)
    const before=await store.get(key),o=verify(before)
    check(input.confirmed===true && input.amount===o.total && input.suffix===o.id.slice(-6),'请重新核对订单号和退款金额')
    const reason=text(input.reason,60,'退款原因')
    check(Buffer.byteLength(reason)<=80,'退款原因过长，请控制在 26 个汉字内')
    if (before.refundRequest) {
      check(before.refundRequest.reason===reason,'重试时请保留原退款原因')
      const result=await query(input.id)
      if (!['missing','denied'].includes(result.state)) return result
    }
    const payment=await gateway.query(before)
    check(payment.state==='SUCCESS' && payment.reference===before.reference,'原支付流水未核实，无法退款',409)
    const row=await store.atomic(async tx=>{
      const row=await tx.get(key),order=verify(row)
      check(order.total===o.total && row.reference===before.reference,'原单已变更',409)
      const now=Date.now(),old=row.refundRequest
      if (old) check(before.refundRequest && old.reason===reason && old.sentAt<=now-minute &&
        ['missing','denied'].includes(order.refund.state),'退款已提交，请先查询结果',409)
      row.refundRequest={id:'R'+o.id,reason,attempt:token(12),sentAt:now,checks:0}
      row.reconcileDue=0
      order.refund={state:'unknown',label:labels.unknown,amount:o.total}
      row.refundDue=now+minute
      await tx.put(key,row)
      await orders.audit(tx,actor.name,'refundRequest',o.id)
      return row
    })
    let result
    try {result=await gateway.refund(row)}
    catch(e) {result={state:e.status===409?'review':'unknown'}}
    return record(row,result)
  }
  async function sweep() {
    const due=await store.list({kind:'order',status:'待发货',refundDue:Date.now()},0,4)
    const results=await Promise.allSettled(due.map(r=>query(r.order.id)))
    return {checked:due.length,failed:results.filter(r=>r.status==='rejected'||!['success','processing'].includes(r.value.state)).length}
  }
  return {start,query,sweep}
}
module.exports={refunds}

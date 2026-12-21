'use strict'
const {check}=require('./db.cjs')
const day=86400000
const chinaDate=t=>new Date(t+8*3600000).toISOString().slice(0,10)
const localTime=t=>t?new Date(t+8*3600000).toISOString().slice(0,19).replace('T',' '):''
function midnight(value) {
  const ms=Date.parse(value+'T00:00:00+08:00')
  check(typeof value==='string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(ms) && chinaDate(ms)===value,'日期格式有误')
  return ms
}
function stats(db,days=7) {
  check([1,7,30,90].includes(days),'请选择有效统计周期')
  const end=midnight(chinaDate(Date.now()))+day
  const start=end-days*day
  const trend=Array.from({length:days},(_,i)=>({date:chinaDate(start+i*day),paid:0,amount:0,created:0}))
  const totals={created:0,paid:0,amount:0,goods:0,boxes:0,shipping:0,gifts:0}
  const byId=new Map()
  for (const row of db.all('SELECT created FROM orders WHERE created>=? AND created<?',start,end)) {
    trend[Math.floor((row.created-start)/day)].created++
    totals.created++
  }
  // 旧订单和新订单均以商家首次确认收款的时间入账。
  const paid=db.all(`SELECT body FROM orders WHERE receipt IS NOT NULL
    AND EXISTS (SELECT 1 FROM json_each(body,'$.history') h
    WHERE json_extract(h.value,'$.status')='待发货' AND json_extract(h.value,'$.at')>=?
    AND json_extract(h.value,'$.at')<?) ORDER BY created`,start,end)
  for (const row of paid) {
    const order=JSON.parse(row.body)
    const at=order.history.find(e=>e.status==='待发货').at
    const point=trend[Math.floor((at-start)/day)]
    point.paid++
    point.amount+=order.total
    totals.paid++
    totals.amount+=order.total
    totals.goods+=order.goods
    totals.shipping+=order.fee
    totals.boxes+=order.count
    if (order.gift) totals.gifts++
    for (const item of order.items) {
      const rank=byId.get(item.id)||{id:item.id,boxes:0,amount:0}
      rank.name=item.name
      rank.boxes+=item.count
      rank.amount+=item.lineAmount
      byId.set(item.id,rank)
    }
  }
  totals.average=totals.paid?Math.round(totals.amount/totals.paid):0
  return {trend,totals,ranking:[...byId.values()].sort((a,b)=>b.boxes-a.boxes || b.amount-a.amount)}
}
module.exports={chinaDate,localTime,midnight,stats}

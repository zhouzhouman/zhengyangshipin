'use strict'
const {check,digest,token,text,cents,day,midnight,chinaDate,statuses,quote,giftOptions,shipment}=require('./domain')

const deadline=(shop,fee,now)=>now+60000*(fee===null?shop.freightMinutes:shop.payMinutes)
const orderKey=id=>'o'+digest(text(id,50,'订单号')).slice(0,30)
const receiptKey=ref=>'r'+digest(ref).slice(0,30)
function requireOrder(row,uid) {
  check(row && row.kind==='order' && (!uid || (row.owner===uid && !row.hidden)),'订单不存在或已移除',404)
  return row.order
}
function audit(tx,actor,action,subject) {
  const at=Date.now(),id='a'+token(12)
  return tx.put(id,{kind:'audit',actor,action,subject,at,sort:String(at)+id})
}
async function create(tx,user,input,wechatPay=false) {
  const {requestId,source,address,quote:expected}=input
  check(typeof requestId==='string' && /^[A-Za-z0-9]{12,60}$/.test(requestId),'请重新进入结算页')
  const id='L'+digest(user.uid+'/'+requestId).slice(0,23).toUpperCase()
  const key=orderKey(id)
  const previous=await tx.get(key)
  if (previous) return requireOrder(previous,user.uid)
  check(['direct','cart'].includes(source) && expected,'请选择要结算的礼盒')
  const chosen=user.addresses.find(a=>a.id===address?.id)
  check(chosen && ['name','phone','detail'].every(k=>chosen[k]===address[k]) &&
    JSON.stringify(chosen.region)===JSON.stringify(address.region),'地址有变化，请重新确认',409)
  const shop=await tx.get('catalog')
  const bill=quote(expected.items,shop,chosen.region[0])
  check(expected.goods===bill.goods && expected.fee===bill.fee && expected.total===bill.total &&
    bill.items.every((p,i)=>p.price===expected.items[i].price && (!expected.items[i].name||expected.items[i].name===p.name)),
    '礼盒价格或运费有变化，请重新确认',409)
  const remark=typeof input.remark==='string'?input.remark.trim():''
  check(remark.length<=200,'买家备注最多 200 字')
  const now=Date.now(),status='待付款',gift=giftOptions(input.gift)
  const order={...bill,id,source,remark,gift,status,createdAt:now,address:chosen,history:[{status,at:now}],
    paymentMethod:wechatPay?'wechat':'manual',
    expiresAt:deadline(shop,bill.fee,now)}
  const reserved=[]
  for (const line of bill.items) {
    const p=shop.products.find(p=>p.id===line.id)
    if (p.stock===null) continue
    p.stock-=line.count
    p.revision++
    reserved.push({id:p.id,count:line.count,epoch:p.epoch||0})
  }
  if (reserved.length) await tx.put('catalog',shop)
  await tx.put(key,{kind:'order',owner:user.uid,order,reserved,hidden:false,status,created:now,paidAt:0,
    expires:order.expiresAt,reference:'',sort:String(now)+id,search:[id,...bill.items.map(p=>p.name)].join('\n')})
  return order
}
function transition(row,status,now) {
  row.status=row.order.status=status
  row.order.history.push({status,at:now})
  row.expires=0
  row.order.expiresAt=null
  if (row.pay) {
    row.payCheckAt=0
    delete row.order.paymentClosing
  }
  row.reserved=[]
}
function registerShipment(row,logistics,now) {
  check(!row.order.refund,'退款处理中，不能发货',409)
  row.order.logistics=logistics
  transition(row,'待收货',now)
  if (row.order.paymentMethod==='wechat') {
    row.shippingDue=now
    row.order.wechatShipping={state:'pending',label:'等待同步微信发货信息'}
  }
}
async function recordPayment(tx,row,ref,now) {
  check(!await tx.get(receiptKey(ref)),'该流水已登记',409)
  await tx.put(receiptKey(ref),{kind:'receipt',id:row.order.id})
  row.reference=ref
  row.paidAt=now
  if (row.order.paymentMethod==='wechat') {
    row.allocation=row.reserved
    row.reconcileDue=midnight(chinaDate(now))+day+9*3600000
  }
  transition(row,'待发货',now)
}
async function restore(tx,heldItems) {
  if (!heldItems.length) return
  const shop=await tx.get('catalog')
  for (const held of heldItems) {
    const p=shop.products.find(p=>p.id===held.id)
    if (p && p.stock!==null && (p.epoch||0)===held.epoch) {
      p.stock+=held.count
      p.revision++
    }
  }
  await tx.put('catalog',shop)
}
async function acceptPayment(tx,row,ref,paidAt) {
  check(row.pay && row.order.paymentMethod==='wechat','订单未发起微信支付',409)
  if (row.paidAt) {
    check(row.reference===ref,'微信流水不一致',409)
    return row.order
  }
  check(row.status==='待付款','订单状态异常，请联系商家核对',409)
  await recordPayment(tx,row,ref,paidAt)
  await tx.put(orderKey(row.order.id),row)
  await audit(tx,'微信支付','wechatPay',row.order.id)
  return row.order
}
async function update(tx,actor,input,automatic=false,closedByWechat=false) {
  const key=orderKey(input.id), row=await tx.get(key)
  const now=Date.now()
  if (automatic && (!row || !row.expires || row.expires>now || row.status!=='待付款')) return false
  const order=requireOrder(row,actor.staff?null:actor.uid)
  const {status,id}=order
  const expired=status==='待付款' && order.expiresAt>0 && order.expiresAt<=now
  const action=expired?'timeout':input.action
  if ((expired || action==='cancel') && status==='待付款') {
    check(!row.pay || closedByWechat,'微信支付状态核对中，请稍后刷新',409)
    if (expired) order.cancelReason=order.fee===null?'运费确认超时':'付款确认超时'
    await restore(tx,row.reserved)
    transition(row,'已取消',now)
  } else if (!actor.staff && action==='receive' && status==='待收货') {
    check(!order.wechatShipping || order.wechatShipping.state==='local','请通过微信确认收货，稍后刷新订单',409)
    transition(row,'已完成',now)
  } else if (actor.staff && status==='待付款' && ((action==='freight' && order.fee===null) || (action==='startTimer' && !order.expiresAt))) {
    const shop=await tx.get('catalog')
    if (action==='freight') {
      order.fee=cents(input.fee,true)
      order.total=order.goods+order.fee
      order.freightNote='商家已核定本单运费'
    }
    row.expires=order.expiresAt=deadline(shop,order.fee,now)
  } else if (actor.staff && action==='receipt' && status==='待付款') {
    check(order.paymentMethod!=='wechat' && !row.pay,'微信支付订单只能通过微信查单确认',409)
    check(order.total!==null && input.amount===order.total && input.verified===true,'请先核实到账金额')
    const ref=text(input.reference,64,'到账流水号')
    check(/^[A-Za-z0-9_-]{8,64}$/.test(ref),'请填写真实的到账流水号')
    await recordPayment(tx,row,ref,now)
  } else if (actor.staff && action==='ship' && status==='待发货') {
    registerShipment(row,shipment(input),now)
  } else check(false,'当前状态不支持此操作，请刷新订单',409)
  await tx.put(key,row)
  await audit(tx,expired?'系统':actor.name,action,id)
  return order
}

async function expire(store) {
  const due=await store.list({kind:'order',status:'待付款',expired:Date.now()},0,30)
  for (const row of due)
    await store.atomic(tx=>update(tx,{staff:true,name:'系统'},{id:row.order.id},true))
  return due.length
}
async function batch(tx,actor,rows) {
  check(Array.isArray(rows)&&rows.length>0&&rows.length<=100,'每次请提交 1 至 100 笔订单')
  const seen=new Set()
  const checked=await Promise.all(rows.map(async (input,index)=>{
    try {
      const id=text(input?.id,50,'订单号')
      check(!seen.has(id),'订单号重复')
      seen.add(id)
      const logistics=shipment(input)
      const key=orderKey(id),row=await tx.get(key)
      check(row?.status==='待发货','订单不存在或已非待发货状态',409)
      registerShipment(row,logistics,Date.now())
      return {key,row}
    } catch(e) {
      if (e.status) e.message='第 '+(index+1)+' 行，'+e.message+'。整批未发货。'
      throw e
    }
  }))
  await Promise.all(checked.map(({key,row})=>tx.put(key,row)))
  await audit(tx,actor.name,'ship',checked.map(c=>c.row.order.id).join('、'))
  return {shipped:rows.length}
}
async function counts(store,owner) {
  const base=owner?{kind:'order',owner,hidden:false}:{kind:'order'}
  return Promise.all(statuses.map(async status=>({status,count:await store.count({...base,status})})))
}
async function* scan(store,filter) {
  for (let offset=0;;offset+=100) {
    const rows=await store.list(filter,offset,100)
    yield* rows
    if (rows.length<100) return
  }
}
async function list(store,input,owner,exporting=false) {
  const filter={kind:'order'}
  if (owner) Object.assign(filter,{owner,hidden:false})
  if (input.status && input.status!=='全部') {
    check(statuses.includes(input.status),'订单状态无效')
    filter.status=input.status
  }
  if (input.keyword) filter.keyword=text(input.keyword,64,'查询条件')
  if (!owner) {
    if (input.from) filter.from=midnight(input.from)
    if (input.to) filter.to=midnight(input.to)+day
    check(!input.from||!input.to||filter.from<filter.to,'开始日期不能晚于结束日期')
  }
  if (exporting) {
    const output=[]
    for await (const row of scan(store,filter)) {
      check(output.length<5000,'单次最多导出 5000 单，请缩小日期范围')
      output.push({...row.order,reference:row.reference,refundReference:row.refundReference||'',refundedAt:row.refundedAt||0,
        reconciliation:row.reconciliation})
    }
    check(output.length,'没有符合条件的订单')
    return output
  }
  const offset=Number.isSafeInteger(input.offset)&&input.offset>=0?input.offset:0
  const rows=await store.list(filter,offset,21)
  return {more:rows.length>20,items:rows.slice(0,20).map(row=>{
    const {address,remark,gift,...summary}=row.order
    return {...summary,isGift:!!gift,shipDate:gift?.shipDate||'',...(!owner&&row.reconciliation?{reconciliation:row.reconciliation}:{})}
  })}
}
async function stats(store,days=7) {
  check([1,7,30,90].includes(days),'请选择有效统计周期')
  const end=midnight(chinaDate(Date.now()))+day,start=end-days*day
  const trend=Array.from({length:days},(_,i)=>({date:chinaDate(start+i*day),paid:0,amount:0,created:0}))
  const totals={created:0,paid:0,amount:0,goods:0,boxes:0,shipping:0,gifts:0,gross:0,refunded:0,refunds:0}
  const ranking=new Map()
  for await (const row of scan(store,{kind:'order',from:start,to:end})) {
    trend[Math.floor((row.created-start)/day)].created++
    totals.created++
  }
  for await (const {order:o,paidAt} of scan(store,{kind:'order',paidSince:start})) {
    if (paidAt>=end) continue
    totals.gross+=o.total
    if (o.refund?.state==='success') {
      totals.refunded+=o.total
      totals.refunds++
      continue
    }
    const point=trend[Math.floor((paidAt-start)/day)]
    point.paid++
    point.amount+=o.total
    totals.paid++
    totals.amount+=o.total
    totals.goods+=o.goods
    totals.boxes+=o.count
    totals.shipping+=o.fee
    if (o.gift) totals.gifts++
    for (const item of o.items) {
      const r=ranking.get(item.id)||{id:item.id,name:item.name,boxes:0,amount:0}
      r.boxes+=item.count
      r.amount+=item.lineAmount
      ranking.set(r.id,r)
    }
  }
  totals.average=totals.paid?Math.round(totals.amount/totals.paid):0
  return {trend,totals,ranking:[...ranking.values()].sort((a,b)=>b.boxes-a.boxes||b.amount-a.amount)}
}
module.exports={orderKey,requireOrder,create,update,acceptPayment,expire,batch,list,stats,counts,audit,transition,restore}

'use strict'
const {createHash,randomBytes}=require('crypto')
const {freightInfo}=require('./freight')
const digest=data=>createHash('sha256').update(data).digest('hex')
const token=(n=32)=>randomBytes(n).toString('hex')
class ShopError extends Error {
  constructor(message,status=400) { super(message); this.status=status }
}
function check(ok,message,status) { if (!ok) throw new ShopError(message,status) }
const statuses = ['待付款','待发货','待收货','已完成','已取消']
function text(value,max,label) {
  check(typeof value==='string' && value.trim() && value.trim().length<=max &&
    !/[\x00-\x1f\x7f]/.test(value),'请正确填写'+label)
  return value.trim()
}
function cents(value, allowZero = false) {
  check(Number.isSafeInteger(value) && value >= (allowZero ? 0 : 1) && value<=100000000,'金额超出范围')
  return value
}
const day=86400000
const chinaDate=t=>new Date(t+8*3600000).toISOString().slice(0,10)
const localTime=t=>t?new Date(t+8*3600000).toISOString().slice(0,19).replace('T',' '):''
function midnight(value) {
  const ms=Date.parse(value+'T00:00:00+08:00')
  check(typeof value==='string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(ms) && chinaDate(ms)===value,'日期格式有误')
  return ms
}
function giftOptions(gift) {
  if (gift==null) return null
  check(['新春纳福','阖家团圆','万事如意'].includes(gift.style) && typeof gift.hidePrice==='boolean','请选择贺卡样式和价格选项')
  const shipDate=gift.shipDate||''
  if (shipDate) {
    midnight(shipDate)
    check(shipDate>=chinaDate(Date.now()),'期望发货日不能早于今天')
  }
  const message=typeof gift.message==='string'?gift.message.trim():''
  check(message && message.length<=120 && !/[\x00-\x09\x0b-\x1f\x7f]/.test(message),'请填写 1 至 120 字的祝福语')
  return {style:gift.style,message,hidePrice:gift.hidePrice,shipDate,
    sender:gift.sender?text(gift.sender,24,'赠礼署名'):''}
}
function quote(lines,{products,fee},province) {
  check(Array.isArray(lines) && lines.length && lines.length<=100,'请选择要结算的礼盒')
  const seen = new Set()
  let count = 0, goods = 0
  const items = lines.map(row=>{
    const gift = products.find(p=>p.id===row?.id)
    check(gift?.listed && !seen.has(gift.id),'礼盒已下架或选择有误')
    seen.add(gift.id)
    check(Number.isSafeInteger(row.count) && row.count>0 && row.count<=999,'单款最多购买 999 盒')
    check(gift.stock===null || gift.stock>=row.count,gift.name+' 库存不足',409)
    const lineAmount = gift.price*row.count
    count += row.count
    goods += lineAmount
    return {id:gift.id,name:gift.name,price:gift.price,count:row.count,lineAmount,photo:gift.photo||'',netGrams:gift.netGrams??null}
  })
  return {items,count,goods,fee,total:fee===null?null:goods+fee,...freightInfo(province,items,fee)}
}
function productFields(input,previous={}) {
  const {stock,listed}=input
  const price=cents(input.price)
  check(typeof listed==='boolean','请选择上下架状态')
  check(stock===null || (Number.isSafeInteger(stock) && stock>=0 && stock<=9999999),'请填写正确的库存数量')
  const field=(key,max,label)=>text(input[key]===undefined?previous[key]:input[key],max,label)
  const items=input.items===undefined?previous.items:input.items
  check(Array.isArray(items) && items.length>=1 && items.length<=50,'礼盒清单需填写 1 至 50 行')
  const intro=input.introduction===undefined?previous.introduction:input.introduction
  const introduction=typeof intro==='string'?intro.replace(/\r\n?/g,'\n').trim():''
  check(introduction && introduction.length<=500 && !/[\x00-\x09\x0b-\x1f\x7f]/.test(introduction),'请填写 1 至 500 字的详情介绍')
  const details={name:field('name',40,'商品名称'),description:field('description',80,'商品简介'),
    introduction,items:items.map(item=>text(item,100,'清单内容')),
    photo:previous.photo||''}
  const netGrams=input.netGrams===undefined?(previous.netGrams??null):input.netGrams
  check(netGrams===null || (Number.isSafeInteger(netGrams) && netGrams>0 && netGrams<=50000),
    '每盒净重请填写 1 至 50000 克，未确定可留空')
  return {...details,price,stock,listed,netGrams}
}
function addressFields(a) {
  check(a && Array.isArray(a.region) && a.region.length===3,'请选择完整的地区')
  const phone=text(a.phone,20,'手机号').replace(/[\s-]/g,'').replace(/^\+86/,'')
  check(/^1[3-9]\d{9}$/.test(phone),'请填写正确的手机号码')
  return {name:text(a.name,30,'收货人'),phone,
    region:a.region.map(s=>text(s,60,'所在地区')),detail:text(a.detail,120,'详细地址')}
}
function shipment(input) {
  const carrier=text(input.carrier,40,'物流公司')
  const tracking=text(input.tracking,50,'物流单号')
  check(/^[0-9A-Za-z-]{6,50}$/.test(tracking),'请填写正确的物流单号')
  return {carrier,tracking}
}
module.exports={ShopError,check,digest,token,statuses,text,cents,day,chinaDate,midnight,localTime,giftOptions,quote,productFields,addressFields,shipment}

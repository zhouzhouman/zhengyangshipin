'use strict'
// 报价单位为分。省级名称只做完整匹配，未知目的地不套用默认价。
const zones=[
  [500,100,['广东省']],
  [500,180,['上海市','江苏省','浙江省','福建省','江西省','湖北省','安徽省','广西壮族自治区',
    '湖南省','北京市','天津市','河南省','重庆市','四川省']],
  [500,200,['云南省','海南省','河北省','贵州省','山东省']],
  [500,300,['陕西省','山西省','黑龙江省','吉林省','辽宁省']],
  [500,350,['内蒙古自治区','甘肃省','青海省','宁夏回族自治区']],
  [1200,1200,['新疆维吾尔自治区','西藏自治区']]
]
const rates=new Map()
for (const [first,extra,provinces] of zones) {
  for (const province of provinces) {
    const rate={province,first,extra}
    rates.set(province,rate)
    rates.set(province.replace(/(?:壮族自治区|回族自治区|维吾尔自治区|自治区|省|市)$/,''),rate)
  }
}
function rateFor(province) {
  return typeof province==='string'?rates.get(province.trim()):undefined
}

// 下单快照保留当时的地区费率。标识净重不含外箱，不能推定承运方的计费重。
function freightInfo(province,items,fee) {
  const netGrams=items.every(p=>Number.isSafeInteger(p.netGrams)&&p.netGrams>0)
    ?items.reduce((sum,p)=>sum+p.netGrams*p.count,0):null
  if (fee!==null) return {netGrams}
  const rate=rateFor(province)
  if (!rate) return {netGrams,freightNote:'该地区需商家确认配送范围与运费。'}
  const freightNote=rate.province+' · 首重 '+rate.first/100+' 元，续重 '+rate.extra/100+' 元/kg。多盒合并计重，首重只收一次。'
  return {netGrams,freightRate:{...rate},freightNote}
}
// 输入为承运方核定的整单续重，不减去假定的首重，不擅自对公斤数进位。
function estimate(rate,extraKg) {
  if (!rate || typeof extraKg!=='string' || !/^\d{1,2}(?:\.\d{1,3})?$/.test(extraKg)) return null
  const grams=Math.round(Number(extraKg)*1000)
  if (grams>=50000) return null
  return rate.first+Math.round(rate.extra*grams/1000)
}
module.exports={rateFor,freightInfo,estimate}

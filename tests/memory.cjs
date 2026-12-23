'use strict'
function memory() {
  let rows=new Map()
  let previous=Promise.resolve()
  const match=f=>[...rows.values()].filter(row=>Object.entries(f).every(([k,v])=>{
    if(k==='expired') return row.expires>0&&row.expires<=v
    if(k==='payDue') return row.payCheckAt>0&&row.payCheckAt<=v
    if(k==='shippingDue'||k==='refundDue'||k==='reconcileDue') return row[k]>0&&row[k]<=v
    if(k==='paidSince') return row.paidAt>=v
    if(k==='from') return row.created>=v
    if(k==='to') return row.created<v
    if(k==='keyword') return row.search.includes(v)
    return row[k]===v
  }))
  const driver=map=>({
    get:async key=>structuredClone(map.get(key)),
    put:async(k,v)=>map.set(k,structuredClone(v))
  })
  return {
    ensure:async()=>{},
    get:key=>driver(rows).get(key),put:(key,value)=>driver(rows).put(key,value),
    list:async(f,offset,n)=>match(f).sort((a,b)=>f.payDue?a.payCheckAt-b.payCheckAt:b.sort.localeCompare(a.sort)).slice(offset,offset+n),
    count:async f=>match(f).length,
    atomic:fn=>{
      const result=previous.then(async()=>{
        const draft=structuredClone(rows)
        const res=await fn(driver(draft))
        rows=draft
        return res
      })
      previous=result.catch(()=>{})
      return result
    }
  }
}

module.exports={memory}

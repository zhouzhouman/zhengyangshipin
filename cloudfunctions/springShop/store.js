'use strict'
const {check}=require('./domain')
const table='spring_gifts'

// CloudBase 的 Node SDK 在事务内返回文档，事务外返回数组。
// 只允许服务端写入的文档参与业务，客户端不能指定身份或数据库操作。
function storeFor(app) {
  const db=app.database({throwOnCode:true})
  const cmd=db.command
  const collection=db.collection(table)
  const verified=row=>{
    if (!row) return null
    check(!Object.prototype.hasOwnProperty.call(row,'_openid'),'请检查云数据库权限',503)
    const {_id,...data}=row
    return data
  }
  const docs=scope=>({
    async get(key) {
      const res=await scope.collection(table).doc(key).get()
      return verified(Array.isArray(res.data)?res.data[0]:res.data)
    },
    async put(key,value) {
      const res=await scope.collection(table).doc(key).set(value)
      if (res.code) throw res
    }
  })
  function where({kind,owner,hidden,status,expired,payDue,shippingDue,refundDue,reconcileDue,from,to,paidSince,keyword}) {
    const test={kind,_openid:cmd.exists(false)}
    if (owner) test.owner=owner
    if (hidden!==undefined) test.hidden=hidden
    if (status) test.status=status
    if (expired) test.expires=cmd.lte(expired).and(cmd.gt(0))
    if (payDue) test.payCheckAt=cmd.lte(payDue).and(cmd.gt(0))
    if (shippingDue) test.shippingDue=cmd.lte(shippingDue).and(cmd.gt(0))
    if (refundDue) test.refundDue=cmd.lte(refundDue).and(cmd.gt(0))
    if (reconcileDue) test.reconcileDue=cmd.lte(reconcileDue).and(cmd.gt(0))
    if (from!==undefined && to!==undefined) test.created=cmd.gte(from).and(cmd.lt(to))
    else if (from!==undefined) test.created=cmd.gte(from)
    else if (to!==undefined) test.created=cmd.lt(to)
    if (paidSince) test.paidAt=cmd.gte(paidSince)
    if (keyword) test.search=db.RegExp({regexp:keyword.replace(/[.*+?^$()|[\]\\]/g,'\\$&'),options:'i'})
    return collection.where(test)
  }
  return {
    ...docs(db),
    async ensure() {
      try { await collection.limit(1).get() }
      catch (err) {
        if (!/RESOURCE_NOT_FOUND|DATABASE_COLLECTION_NOT_EXIST|COLLECTION_NOT_FOUND|collection.*(not exist|doesn't exist)|-502005/i.test([err.code,err.message].join(' '))) throw err
        try { await db.createCollection(table) }
        catch (e) {
          if (!/ALREADY_EXIST|COLLECTION_EXIST|已存在/i.test(e.code+' '+e.message)) {
            // PG 环境尚未开启文档服务时，读取和建集合会同时返回 RESOURCE_NOT_FOUND。
            if (err.code==='RESOURCE_NOT_FOUND' && e.code==='RESOURCE_NOT_FOUND')
              throw Object.assign(new Error('Document 服务不可用，请检查环境和 pgdoc 插件'),{code:'DOCUMENT_NOT_ENABLED'})
            e.code='CREATE_'+(e.code||'FAILED')
            throw e
          }
        }
        await collection.limit(1).get()
      }
    },
    atomic:fn=>db.runTransaction(tx=>fn(docs(tx)),4),
    async list(filter,offset,limit) {
      const query=where(filter)
      const due=filter.payDue?'payCheckAt':filter.shippingDue?'shippingDue':filter.refundDue?'refundDue':filter.reconcileDue?'reconcileDue':null
      const sorted=due?query.orderBy(due,'asc'):query.orderBy('sort','desc')
      const rows=await sorted.skip(offset).limit(limit).get()
      return rows.data.map(verified)
    },
    async count(filter) {return (await where(filter).count()).total}
  }
}
module.exports={storeFor,table}

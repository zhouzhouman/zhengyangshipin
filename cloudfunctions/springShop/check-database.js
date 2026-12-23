'use strict'
const {check,digest,token}=require('./domain')
const orders=require('./orders')
const {estimate}=require('./freight')

// 只由签名管理端调用。测试数据使用随机隔离键，连商品目录和审计记录也不使用业务键。
async function checkDatabase(store) {
  const salt=token(16),rollback=new Error('rollback')
  const key=name=>'t'+digest(salt+'/'+name).slice(0,30)
  const written=new Set()
  try {
    await store.atomic(async tx=>{
      const scoped={
        get:name=>tx.get(key(name)),
        put(name,value) { written.add(key(name));return tx.put(key(name),value) }
      }
      const item={id:'check',name:'库存测试',count:2,price:100,netGrams:1828}
      await scoped.put('catalog',{fee:null,freightMinutes:10,payMinutes:10,products:[{...item,listed:true,stock:3,revision:1}]})
      const address={id:'check',name:'测试',region:['广东省','测试','测试'],phone:'',detail:'测试'}
      const user={uid:salt,addresses:[address]}
      const request={requestId:salt,address,source:'direct',quote:{items:[item],goods:200,fee:null,total:null}}
      const order=await orders.create(scoped,user,request,true)
      const repeated=await orders.create(scoped,user,request,true)
      check(order.id===repeated.id && (await scoped.get('catalog')).products[0].stock===1,
        '重复提交检查失败',503)
      const fee=estimate(order.freightRate,'3')
      check(order.total===null && order.netGrams===3656 && fee===800,'合并计重试算失败',503)
      const confirmed=await orders.update(scoped,{staff:true,name:'测试'},{id:order.id,action:'freight',fee})
      check(confirmed.total===1000 && confirmed.paymentMethod==='wechat','运费与应付合计检查失败',503)
      const cancelled=await orders.update(scoped,{uid:salt,name:'测试'},{id:order.id,action:'cancel'})
      check(cancelled.status==='已取消' && (await scoped.get('catalog')).products[0].stock===3,
        '取消与库存检查失败',503)
      throw rollback
    })
  } catch(e) {
    if (e!==rollback) throw e
    const rows=await Promise.all([...written].map(k=>store.get(k)))
    check(rows.length>=3 && rows.every(row=>!row),'事务回滚检查失败',503)
    return {order:true,idempotent:true,combinedFreight:true,stockRestored:true,rollback:true}
  }
  throw new Error('事务未按预期回滚')
}
module.exports={checkDatabase}

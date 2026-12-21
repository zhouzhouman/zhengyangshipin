'use strict'
const {products} = require('./products.cjs')
const {chinaDate,midnight,stats} = require('./reports.cjs')
const {token,check} = require('./db.cjs')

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
function makeShop(db) {
  const {one,all,run,audit,transaction} = db
  const inventory=products(db,text,cents)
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
  function deadline(fee,at) {
    const limits=one('SELECT payMinutes,freightMinutes FROM settings WHERE id=1')
    return at+60000*(fee===null?limits.freightMinutes:limits.payMinutes)
  }
  function expire() {
    const now=Date.now()
    const sql="SELECT id FROM orders WHERE status='待付款' AND expiresAt<=?"
    if (!one(sql+' LIMIT 1',now)) return
    transaction(()=>{
      for (const row of all(sql,now))
        update({actor:'系统'},{id:row.id,action:'timeout'},true,now)
    })
  }
  function catalog() {
    expire()
    return inventory.catalog()
  }
  function addresses(uid) {
    return all('SELECT * FROM addresses WHERE owner=? ORDER BY preferred DESC,updated DESC',uid)
      .map(r=>({...JSON.parse(r.body),id:r.id,isDefault:!!r.preferred}))
  }
  function editAddress(uid,op,input) {
    const rows = addresses(uid)
    const id = input.id || token(10)
    const old = rows.find(a=>a.id===id)
    if (op!=='saveAddress' || input.id) check(old,'地址已变更，请重新选择',409)
    if (op==='deleteAddress') {
      run('DELETE FROM addresses WHERE id=? AND owner=?',id,uid)
      if (old.isDefault && rows.length>1) run('UPDATE addresses SET preferred=1 WHERE id=?',rows[1].id)
    } else {
      if (op==='saveAddress') {
        const a=input.form || {}
        check(old || rows.length<50,'最多可保存 50 个地址')
        check(Array.isArray(a.region) && a.region.length===3,'请选择完整的地区')
        const phone = text(a.phone,20,'手机号').replace(/[\s-]/g,'').replace(/^\+86/,'')
        check(/^1[3-9]\d{9}$/.test(phone),'请填写正确的手机号码')
        const body = {name:text(a.name,30,'收货人'),phone,
          region:a.region.map(s=>text(s,60,'所在地区')),detail:text(a.detail,120,'详细地址')}
        const args = [JSON.stringify(body),Date.now(),id,uid]
        if (old) run('UPDATE addresses SET body=?,updated=? WHERE id=? AND owner=?',...args)
        else run('INSERT INTO addresses(body,updated,id,owner,preferred) VALUES (?,?,?,?,0)',...args)
      }
      if (!rows.length || op==='setDefault' || input.form.isDefault===true)
        run('UPDATE addresses SET preferred=(id=?) WHERE owner=?',id,uid)
    }
    const updated = addresses(uid)
    return op==='saveAddress' ? updated.find(a=>a.id===id) : updated
  }
  function counts(uid) {
    const data = uid ? all('SELECT status,count(*) n FROM orders WHERE owner=? AND hidden=0 GROUP BY status',uid)
      : all('SELECT status,count(*) n FROM orders GROUP BY status')
    return statuses.map(status=>({status,count:data.find(item=>item.status===status)?.n || 0}))
  }
  function quote(lines) {
    check(Array.isArray(lines) && lines.length && lines.length<=100,'请选择要结算的礼盒')
    const {products,fee} = inventory.catalog()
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
      return {id:gift.id,name:gift.name,price:gift.price,count:row.count,lineAmount,photo:gift.photo||''}
    })
    return {items,count,goods,fee,total:fee===null?null:goods+fee}
  }
  function create(uid,input) {
    const {requestId,quote:expected,address:submitted,source} = input
    check(typeof requestId==='string' && /^[A-Za-z0-9]{12,60}$/.test(requestId),'请重新进入结算页')
    const previous = one('SELECT body FROM orders WHERE owner=? AND requestId=?',uid,requestId)
    if (previous) return JSON.parse(previous.body)
    check(['cart','direct'].includes(source) && expected,'请选择要结算的礼盒')
    const bill = quote(expected.items)
    check(expected.goods===bill.goods && bill.fee===expected.fee && bill.total===expected.total &&
      bill.items.every((item,i)=>item.price===expected.items[i].price),'礼盒价格或运费有变化，请重新确认',409)
    const address = addresses(uid).find(a=>a.id===submitted?.id)
    check(address && ['name','phone','detail'].every(k=>address[k]===submitted[k]) &&
      JSON.stringify(address.region)===JSON.stringify(submitted.region),'地址有变化，请重新确认',409)
    const remark = typeof input.remark==='string' ? input.remark.trim() : ''
    check(remark.length<=200,'买家备注最多 200 字')
    const createdAt = Date.now(), status = '待付款'
    const expiresAt=deadline(bill.fee,createdAt)
    const gift=giftOptions(input.gift)
    const order = {...bill,expiresAt,gift,id:'L'+createdAt.toString(36).toUpperCase()+token(5).toUpperCase(),
      createdAt,status,history:[{status,at:createdAt}],address,source,remark}
    run('INSERT INTO orders(id,owner,requestId,status,created,body,expiresAt) VALUES (?,?,?,?,?,?,?)',
      order.id,uid,requestId,status,createdAt,JSON.stringify(order),expiresAt)
    for (const row of bill.items) {
      const result=run('UPDATE catalog SET stock=stock-?,revision=revision+1 WHERE id=? AND stock IS NOT NULL',row.count,row.id)
      if (result.changes) run('INSERT INTO reservations VALUES (?,?,?)',order.id,row.id,row.count)
    }
    return order
  }
  function orderById(id,uid) {
    const row = uid ? one('SELECT body FROM orders WHERE owner=? AND hidden=0 AND id=?',uid,id)
      : one('SELECT body FROM orders WHERE id=?',id)
    check(row,'订单不存在或已移除',404)
    return JSON.parse(row.body)
  }
  function orderList(input,uid,exporting=false) {
    const clauses=[],args=[]
    if (uid) { clauses.push('owner=? AND hidden=0'); args.push(uid) }
    if (input.status && input.status!=='全部') {
      check(statuses.includes(input.status),'订单状态无效')
      clauses.push('status=?')
      args.push(input.status)
    }
    if (input.keyword) {
      const term=text(input.keyword,64,'查询条件')
      clauses.push(`(instr(lower(id),lower(?))>0 OR EXISTS (
        SELECT 1 FROM json_each(orders.body,'$.items') AS line
        WHERE instr(lower(json_extract(line.value,'$.name')),lower(?))>0))`)
      args.push(term,term)
    }
    if (!uid) {
      if (input.from) { clauses.push('created>=?');args.push(midnight(input.from)) }
      if (input.to) { clauses.push('created<?');args.push(midnight(input.to)+86400000) }
      if (input.from && input.to) check(input.from<=input.to,'开始日期不能晚于结束日期')
    }
    const offset=Number.isSafeInteger(input.offset) && input.offset>=0 ? input.offset : 0
    const where = clauses.length ? ' WHERE '+clauses.join(' AND ') : ''
    if (exporting) {
      const rows=all('SELECT body,receipt FROM orders'+where+' ORDER BY created DESC,id DESC LIMIT 5001',...args)
      check(rows.length<=5000,'单次最多导出 5000 单，请缩小日期范围')
      check(rows.length,'没有符合条件的订单')
      return rows.map(row=>({...JSON.parse(row.body),reference:row.receipt}))
    }
    const rows = all('SELECT body FROM orders'+where+' ORDER BY created DESC,id DESC LIMIT 21 OFFSET ?',...args,offset)
    const items = rows.slice(0,20).map(row=>{
      const {address,remark,gift,...summary} = JSON.parse(row.body)
      return {...summary,isGift:!!gift,shipDate:gift?.shipDate||''}
    })
    return {items,more:rows.length>20}
  }
  function update(actor,input,staff,timeoutAt=0) {
    const {action}=input
    const id=text(input.id,50,'订单号')
    const order=orderById(id,staff?null:actor.userId)
    const status=order.status
    let next
    const expired=action==='timeout' && timeoutAt>0 && order.expiresAt<=timeoutAt
    if ((action==='cancel'||expired) && status==='待付款') {
      if (expired) order.cancelReason=order.fee===null?'运费确认超时':'付款确认超时'
      next='已取消'
      // 仅退回下单时实际扣减过的库存。
      for (const row of all('SELECT productId,quantity FROM reservations WHERE orderId=?',id))
        run('UPDATE catalog SET stock=stock+?,revision=revision+1 WHERE id=? AND stock IS NOT NULL',row.quantity,row.productId)
    } else if (!staff && action==='receive' && status==='待收货') {
      next='已完成'
    } else if (staff && action==='freight' && status==='待付款' && order.fee===null) {
      order.fee=cents(input.fee,true)
      order.total=order.goods+order.fee
      order.expiresAt=deadline(order.fee,Date.now())
    } else if (staff && action==='startTimer' && status==='待付款' && !order.expiresAt) {
      order.expiresAt=deadline(order.fee,Date.now())
    } else if (staff && action==='receipt' && status==='待付款') {
      check(order.total!==null && order.total===input.amount && input.verified===true,'请先核实实际到账金额与订单总额一致')
      const ref=text(input.reference,64,'到账流水号')
      check(/^[A-Za-z0-9_-]{8,64}$/.test(ref),'请录入真实到账流水号，8 至 64 位')
      check(!one('SELECT id FROM orders WHERE receipt=?',ref),'该流水已登记',409)
      run('UPDATE orders SET receipt=? WHERE id=?',ref,id)
      next='待发货'
    } else if (staff && action==='ship' && status==='待发货') {
      const carrier=text(input.carrier,40,'物流公司')
      const tracking=text(input.tracking,50,'物流单号')
      check(/^[0-9A-Za-z-]{6,50}$/.test(tracking),'请填写正确的物流单号')
      order.logistics={carrier,tracking}
      next='待收货'
    } else {
      check(false,'当前状态不支持此操作，请刷新订单',409)
    }
    if (next) {
      if (status==='待付款') run('DELETE FROM reservations WHERE orderId=?',id)
      order.expiresAt=null
      order.status=next
      order.history.push({status:next,at:Date.now()})
    }
    run('UPDATE orders SET status=?,body=?,expiresAt=? WHERE id=?',order.status,JSON.stringify(order),order.expiresAt??null,id)
    audit(actor.actor,action,id)
    return order
  }
  function shipBatch(actor,rows) {
    check(Array.isArray(rows) && rows.length>=1 && rows.length<=100,'每次请提交 1 至 100 笔订单')
    const seen=new Set()
    for (const [i,row] of rows.entries()) {
      try {
        const id=text(row?.id,50,'订单号')
        check(!seen.has(id),'订单号重复')
        seen.add(id)
        update(actor,{id,carrier:row.carrier,tracking:row.tracking,action:'ship'},true)
      } catch(error) {
        if (error.status) error.message='第 '+(i+1)+' 行，'+error.message+'。整批未发货。'
        throw error
      }
    }
    return {shipped:rows.length}
  }
  function staffAction(actor,method,input,photo) {
    check(actor.admin && !actor.admin.changeRequired,'未获得管理权限',403)
    switch (method) {
      case 'adminStats': return stats(db,input.days)
      case 'adminExport': {
        check(actor.web,'请在电脑管理端导出',403)
        const orders=orderList(input,null,true)
        audit(actor.actor,method,String(orders.length)+' 单')
        return orders
      }
      case 'adminShipBatch': return shipBatch(actor,input.rows)
      case 'adminTimers': {
        const {payMinutes,freightMinutes}=input
        check([payMinutes,freightMinutes].every(n=>Number.isInteger(n)&&n>=1&&n<=43200),'时限需为 1 至 43200 分钟')
        run('UPDATE settings SET payMinutes=?,freightMinutes=? WHERE id=1',payMinutes,freightMinutes)
        audit(actor.actor,method,'付款 '+payMinutes+' 分钟，核运费 '+freightMinutes+' 分钟')
        return true
      }
      case 'adminOverview': return {...inventory.catalog(true),counts:counts(),members:one('SELECT count(*) n FROM users').n}
      case 'adminOrders': return orderList(input)
      case 'adminDetail': {
        const id=text(input.id,50,'订单号')
        return {...orderById(id),reference:one('SELECT receipt FROM orders WHERE id=?',id).receipt}
      }
      case 'adminUpdate': return update(actor,input,true)
      case 'adminAddProduct': case 'adminProduct': case 'adminArchive': case 'adminRestore':
        return inventory.save(actor,method,input,photo)
      case 'adminFee':
        run('UPDATE settings SET fee=? WHERE id=1',input.fee===null ? null : cents(input.fee,true))
        audit(actor.actor,method,String(input.fee))
        return true
      case 'adminAudit': return all('SELECT actor,action,subject,at FROM audit ORDER BY id DESC LIMIT 50')
      default: check(false,'无此操作',404)
    }
  }
  function dispatch(actor,method,input,photo) {
    // 先单独提交过期订单，后续收款或下单失败不会回滚库存释放。
    expire()
    return transaction(()=>{
      if (method.startsWith('admin')) return staffAction(actor,method,input,photo)
      const uid=actor.userId
      check(uid,'请先微信登录',401)
      switch (method) {
        case 'profile':
          return {...one('SELECT nickname,avatarId FROM users WHERE id=?',uid),
            admin:!!actor.admin && !actor.admin.changeRequired,counts:counts(uid),
            addressCount:one('SELECT count(*) n FROM addresses WHERE owner=?',uid).n}
        case 'saveProfile': {
          const nickname=text(input.nickname,16,'昵称')
          check(nickname.replace(/[\u200B-\u200D\uFEFF]/g,'').trim(),'请输入昵称')
          check(['fortune','spring','joy','gift'].includes(input.avatarId),'请选择头像')
          run('UPDATE users SET nickname=?,avatarId=? WHERE id=?',nickname,input.avatarId,uid)
          return {nickname,avatarId:input.avatarId}
        }
        case 'addresses': return addresses(uid)
        case 'saveAddress': case 'setDefault': case 'deleteAddress': return editAddress(uid,method,input)
        case 'create': return create(uid,input)
        case 'orders': return orderList(input,uid)
        case 'order': return {...orderById(text(input.id,50,'订单号'),uid),serverTime:Date.now()}
        case 'update': return update(actor,input,false)
        case 'hide': {
          const order=orderById(text(input.id,50,'订单号'),uid)
          check(['已完成','已取消'].includes(order.status),'只能移除已完成或已取消的订单')
          run('UPDATE orders SET hidden=1 WHERE id=? AND owner=?',order.id,uid)
          return true
        }
        default: check(false,'无此操作',404)
      }
    })
  }
  return {catalog,dispatch,expire}
}
module.exports={makeShop}

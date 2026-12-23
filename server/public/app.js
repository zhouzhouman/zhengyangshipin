'use strict'
const screenArea=document.querySelector('#screen')
const nav=document.querySelector('#nav')
const banner=document.querySelector('#message')
const esc=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
const money=n=>n==null?'运费待确认':'¥'+(n/100).toFixed(2)
const date=t=>new Date(t).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})
const btn=(action,label,value='',style='ghost')=>`<button type="button" data-act="${action}" data-value="${esc(value)}" class="${style}">${esc(label)}</button>`
const field=(label,name,value='',type='text',extra='required')=>`<label>${esc(label)}<input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`
const amount=(label,name,n,optional=false)=>field(label,name,n==null?'':(n/100).toFixed(2),'number','min="0" max="1000000" step="0.01" '+(optional?'':'required'))
const fen=value=>value===''?null:Math.round(Number(value)*100)
let store,from='',to='',days=7
const filters=()=>({status:filter,keyword,from,to})
let timer, page='', filter='全部', keyword='', offset=0, current, account
function notify(message) {
  banner.hidden=false
  banner.textContent=message
  clearTimeout(timer)
  timer=setTimeout(()=>banner.hidden=true,4000)
}
async function api(method,body={}) {
  const response=await fetch('/desk/'+method,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
  const result=await response.json()
  if (!response.ok) {
    if (response.status===401) login()
    throw new Error(result.message||'操作失败')
  }
  return result.data
}
function login() {
  page='login'
  current=account=null
  store=null
  nav.innerHTML=''
  screenArea.innerHTML=`<section class="center"><h1>商家登录</h1><p>管理礼盒、订单及配送信息</p>
    <form id="login">${field('管理员账号','name','admin','text','autocomplete="username" required')}
    ${field('密码','password','','password','autocomplete="current-password" required')}<button>登录管理端</button></form></section>`
}
function passwordForm() {
  return `<section class="center"><h2>${account.changeRequired?'首次登录，请设置新密码':'修改登录密码'}</h2>
    <p>至少 12 位。保存后所有电脑端会话将退出。</p><form id="password">
    ${field('当前密码','current','','password','autocomplete="current-password" required')}
    ${field('新密码','password','','password','autocomplete="new-password" minlength="12" maxlength="128" required')}
    ${field('确认新密码','repeat','','password','autocomplete="new-password" required')}<button>保存新密码</button></form></section>`
}
async function start() {
  account=await api('account')
  document.querySelector('.brand small').textContent=account.env?'云端 · '+account.env:'商家管理'
  if (account.changeRequired) {
    nav.innerHTML=btn('logout','退出','','')
    screenArea.innerHTML=passwordForm()
  } else await show('orders')
}
const tabs={orders:'订单管理',products:'礼盒与运费',dashboard:'销售看板',audit:'操作记录',account:'账号与权限'}
async function show(which) {
  page=which
  nav.innerHTML=Object.entries(tabs).map(([k,label])=>btn('tab',label,k,k===page?'active':'')).join('')+btn('logout','退出','','')
  screenArea.textContent='正在读取…'
  let html=''
  if (which==='dashboard') html=dashboard(await api('adminStats',{days}),days)
  else if (which==='account') {
    account=await api('account')
    html=`<section><h2>管理员 · ${esc(account.name)}</h2>
      <p>${account.bound?'已绑定微信。解绑后该微信立即失去管理权限。':'先在小程序中使用店主的微信登录，再到「我的 → 商家管理」输入绑定码。请勿向他人提供绑定码。'}</p>
      ${account.bound?btn('unbind','解除微信绑定'):btn('bindCode','生成 5 分钟绑定码','','')}
      <div id="binding"></div></section>`+passwordForm()
  } else if (which==='audit') {
    const rows=await api('adminAudit')
    const labels={adminExport:'导出订单',adminArchive:'删除礼盒',adminRestore:'恢复礼盒',adminAddProduct:'新增礼盒',timeout:'超时取消',startTimer:'启用倒计时',adminTimers:'修改时限',adminProduct:'修改礼盒',adminFee:'设置运费（分）',ship:'登记发货',cancel:'取消订单',receive:'确认收货',
      password:'修改密码',bindCode:'生成绑定码',bind:'绑定微信',unbind:'解绑微信',receipt:'核实收款',freight:'确认运费',
      wechatPay:'微信支付到账',trialPaid:'真机测试到账 0.01 元',openPaymentTrial:'开通真机支付测试',requestClose:'申请微信关单',
      syncShipping:'微信发货同步',refundRequest:'提交微信退款',refundStatus:'核对退款',refundPaid:'微信退款成功',reconcile:'核对收款'}
    html=`<section><h2>最近 50 次操作</h2>${rows.map(r=>`<div class="line flex"><span>${date(r.at)}</span><span>${esc(r.actor)}</span><span>${esc(labels[r.action]||r.action)}</span><span>${esc(r.subject)}</span></div>`).join('')||'暂无操作'}</section>`
  } else {
    const overview=await api('adminOverview')
    store=overview
    if (which==='products') html=shelf(store)
    else {
      const list=await api('adminOrders',{...filters(),offset})
      html=`<div class="summary">${overview.counts.map(c=>`<button class="${c.status===filter?'chosen':''}" data-act="filter" data-value="${c.status}">${c.status}<strong>${c.count}</strong></button>`).join('')}</div>
      <section><div class="row"><h2>${esc(filter)}订单</h2><small>微信用户 ${overview.members} 人</small></div>
        <form class="flex" id="search"><input name="keyword" value="${esc(keyword)}" placeholder="订单号或礼盒名称" maxlength="64">${field('从','from',from,'date','')}${field('至','to',to,'date','')}<button>搜索</button>${btn('filter','全部订单','全部')}${btn('refresh','刷新')}</form>
        <div class="row tools"><small>按下单日期筛选 · 北京时间</small><div class="flex">
          ${account.env?btn('shippingStatus','检查微信发货权限'):''}${btn('export','导出 Excel')}${btn('batch','批量发货','','')}</div></div>
        ${list.items.map(o=>`<div class="line flex">${o.status==='待发货'&&!o.refund?`<input aria-label="选择订单 ${esc(o.id)}" type="checkbox" name="shipId" value="${esc(o.id)}">`:''}<span>${esc(o.id)}<br><small>${date(o.createdAt)}</small></span>
        <span>${o.items.map(i=>esc(i.name)+' × '+i.count).join('<br>')}${o.reconciliation?.matched===false?'<br><b>待复核微信收款</b>':''}</span>
        <span>${money(o.total)}${o.isGift?'<br><small>赠礼 '+esc(o.shipDate)+'</small>':''}</span><span><b class="tag">${displayStatus(o)}</b><br><small>${o.wechatShipping?esc(o.wechatShipping.label):timeLimit(o)}</small></span>${btn('detail','查看订单',o.id)}</div>`).join('')||'<p>没有符合条件的订单</p>'}
        <div class="flex">${offset?btn('prev','上一页'):''}${list.more?btn('next','下一页'):''}</div></section>`
    }
  }
  if (which===page) screenArea.innerHTML=html
}
async function detail(id) {
  const o=await api('adminDetail',{id})
  current=o
  const a=o.address
  let actions=''
  if (o.status==='待付款') {
    actions=`<section>${o.fee==null?
      `<h2>核定运费</h2>
      ${o.freightRate && (!o.netGrams||o.netGrams<=50000)?`<form id="estimateFreight" class="flex">
        ${field('整单计费续重（kg，不含首重）','extraKg','','number','required min="0" max="49.999" step="0.001" placeholder="无续重填 0"')}
        <button class="ghost">试算并填入运费</button></form>
        <p>先核对承运方的打包重量和首重标准。试算只填入参考金额，确认后才允许顾客付款。</p>`:''}
      <form id="freight" class="flex">${amount('最终运费（元）','fee',null)}<button>确认运费</button></form>`:
      o.paymentMethod==='wechat'?
      `<h2>微信支付</h2><p>${o.paymentClosing?'取消确认中，待微信关单后释放库存。':'系统查单确认到账，请勿另行收款。'}重新打开详情可核对状态。</p>`:
      `<h2>登记已核实的到账记录</h2><p>此单采用人工核账。此操作不会从顾客账户扣款，请先核对商户账单。</p>
      <form id="receipt" class="flex">${field('已到账金额（元）','amount','','number','min="0.01" step="0.01" required')}${field('唯一到账流水号','reference')}
      <label class="inline"><input required type="checkbox" name="verified">已核实到账</label><button>登记收款</button></form>`}
      ${!o.expiresAt?btn('startTimer','启用倒计时',o.id):''}
      ${o.paymentClosing?'':btn('cancel','取消未付款订单',o.id)}</section>`
  } else if (o.status==='待发货' && !o.refund) actions=`<section><h2>登记发货</h2><form class="flex" id="ship">${field('物流公司或编码','carrier')}${field('物流单号','tracking')}<button>确认已交运</button></form></section>`
  actions+=settlementTools(o)
  screenArea.innerHTML=`<section><div class="row"><h2>${esc(o.id)} · ${displayStatus(o)}</h2>${btn('refresh','返回列表')}</div>
    <strong>${timeLimit(o)}</strong>
    <p>${esc(a.name)}　${esc(a.phone)}　${esc(a.region.join(' '))} ${esc(a.detail)}</p>
    <p>买家备注　${esc(o.remark||'无')}</p>
    ${o.items.map(i=>`<div class="line row"><span>${esc(i.name)} × ${i.count}</span><strong>${money(i.lineAmount)}</strong></div>`).join('')}
    <div class="line row"><span>商品 ${money(o.goods)}　配送 ${money(o.fee)}</span><b class="money">${money(o.total)}</b></div>
    ${o.netGrams?'<p>合计食品净重 '+esc((o.netGrams/1000).toFixed(3))+' kg（不含包装）</p>':''}
    ${o.freightNote?'<p>'+esc(o.freightNote)+'</p>':''}
    ${o.netGrams>50000?'<p>食品净重已超过单件 50 kg 限制，请与承运方核对拆件方案。</p>':''}
    ${o.reference?'<p>到账流水　'+esc(o.reference)+'</p>':''}
    ${o.logistics?'<p>物流　'+esc(o.logistics.carrier)+'　'+esc(o.logistics.tracking)+'</p>':''}
    ${o.history.map(e=>`<p>${date(e.at)}　${e.status}</p>`).join('')}</section>${giftBlock(o)}${actions}`
}
let busy=false
async function run(task) {
  if (busy) return
  busy=true
  try { await task() } catch (error) { notify(error.message) } finally { busy=false }
}
document.addEventListener('click',event=>{
  const target=event.target.closest('[data-act]')
  if (!target) return
  const {act,value}=target.dataset
  run(async()=>{
    if (act==='logout') { await api('logout'); login() }
    if (act==='tab') await show(value)
    if (act==='bindCode') {
      const {code}=await api('bindCode')
      const div=document.querySelector('#binding')
      div.className='code'
      div.textContent=code
      setTimeout(()=>{if (div.textContent===code) div.textContent='已过期'},300000)
    }
    if (act==='unbind' && confirm('确认解除小程序管理员绑定？')) { await api('unbind'); await show('account') }
    if (act==='period') { days=Number(value); await show('dashboard') }
    if (act==='print') window.print()
    if (act==='addProduct') {
      const box=document.querySelector('#newProduct')
      if (!box.firstChild) box.innerHTML=productForm({listed:true})
      box.querySelector('input[name=name]').focus()
    }
    if (act==='closeEditor') document.querySelector('#newProduct').innerHTML=''
    if (act==='archive'||act==='restore') {
      const p=store.products.find(item=>item.id===value)
      if (confirm((act==='archive'?'将礼盒移入回收站？历史订单会保留。':'恢复礼盒并保持下架？')+'\n'+p.name)) {
        await api(act==='archive'?'adminArchive':'adminRestore',{id:value,revision:p.revision})
        await show('products')
      }
    }
    if (act==='startTimer' && confirm('按当前时限为该订单开始计时？超时将自动取消。')) {
      await api('adminUpdate',{id:value,action:'startTimer'})
      await detail(value)
    }
    if (act==='export' && confirm('导出当前筛选结果的全部页？文件含收货信息，请妥善保管。')) {
      notify('正在生成订单工作簿…')
      await downloadOrders(filters())
      notify('已生成工作簿')
    }
    if (act==='batch') {
      const chosen=[...document.querySelectorAll('input[name=shipId]:checked')].map(el=>({id:el.value}))
      screenArea.innerHTML=batchPanel()
      fillRows(chosen.length?chosen:[{}])
    }
    if (act==='addRow') {
      if (document.querySelectorAll('.shiprow').length>=100) throw Error('最多 100 行')
      document.querySelector('#shipmentRows').insertAdjacentHTML('beforeend',shipmentRow({}))
    }
    if (act==='removeRow') target.closest('.shiprow').remove()
    if (act==='import') fillRows(await readBatch(document.querySelector('#sheet').files[0]))
    if (act==='paste') {
      const rows=document.querySelector('#paste').value.split(/\r?\n/).filter(line=>line.trim()).map(line=>{
        const parts=line.split('\t').map(s=>s.trim())
        if (parts.length!==3) throw Error('请粘贴订单号、物流公司和物流单号三列')
        return {id:parts[0],carrier:parts[1],tracking:parts[2]}
      })
      fillRows(rows.filter(row=>row.id!=='订单号'))
    }
    if (act==='filter') { offset=0; keyword=''; from='';to=''; filter=value; await show('orders') }
    if (act==='refresh') await show(page==='dashboard'?'dashboard':'orders')
    if (act==='detail') await detail(value)
    if (act==='shippingStatus') {
      const info=await api('adminShippingStatus')
      const status=info.managed===true?'已开通微信发货管理':info.managed===false?'未开通微信发货管理':'未确认发货权限（'+info.managementError+'），请核对小程序后台'
      alert(status+'\n可识别的快递公司及编码\n'+info.carriers.map(c=>c.name+' '+c.code).join('、'))
    }
    if (act==='syncShipping'||act==='checkRefund') {
      const result=await api(act==='syncShipping'?'adminSyncShipping':'adminCheckRefund',{id:value})
      await detail(value)
      notify(result.label)
    }
    if (act==='reconcile') {
      const result=await api('adminReconcilePayment',{id:value})
      await detail(value)
      const note={found:'。微信另有退款记录，请核对商户账单',denied:'。微信退款查询未获授权',unknown:'。暂未确认退款记录'}
      notify(result.matched?'原收款金额、付款人及交易流水一致 '+money(result.amount)+(note[result.refundHistory]||''):'未核对成功，请查商户账单')
    }
    if (act==='prev' || act==='next') { offset=Math.max(0,offset+(act==='next'?20:-20)); await show('orders') }
    if (act==='cancel' && confirm('确认取消这笔未付款订单并释放库存？')) {
      await api('adminUpdate',{id:value,action:'cancel'})
      await detail(value)
    }
  })
})
document.addEventListener('submit',event=>{
  event.preventDefault()
  const form=event.target
  const data=Object.fromEntries(new FormData(form))
  const action=form.getAttribute('id')
  run(async()=>{
    if (action==='login') { await api('login',data); await start() }
    if (action==='password') {
      if (data.password!==data.repeat) throw new Error('两次密码不一致')
      await api('password',{password:data.password,current:data.current})
      login()
      notify('密码已修改，请重新登录')
    }
    if (action==='shipment') {
      const rows=[...form.querySelectorAll('.shiprow')].map(row=>Object.fromEntries(
        [...row.querySelectorAll('input')].map(el=>[el.name,el.value.trim()])))
      if (!rows.length) throw Error('请先填写要发货的订单')
      if (confirm('已校对并实际交运这 '+rows.length+' 笔订单？确认后将同步微信发货信息，微信可能通知顾客。')) {
        await api('adminShipBatch',{rows})
        offset=0
        await show('orders')
        notify('已登记 '+rows.length+' 笔发货')
      }
    }
    if (action==='timers') {
      await api('adminTimers',{payMinutes:Number(data.payMinutes),freightMinutes:Number(data.freightMinutes)})
      notify('时限已保存')
    }
    if (action==='search') {
      if (data.from && data.to && data.from>data.to) throw Error('开始日期不能晚于结束日期')
      from=data.from;to=data.to;keyword=data.keyword.trim(); offset=0; await show('orders') }
    if (action==='fee' || form.hasAttribute('data-product')) {
      if (action==='fee') await api('adminFee',{fee:fen(data.fee)})
      else {
        const id=form.dataset.product
        await api(id?'adminProduct':'adminAddProduct',{id,revision:Number(form.dataset.revision),
          price:fen(data.price),stock:data.stock===''?null:Number(data.stock),listed:!!data.listed,
          netGrams:data.netGrams===undefined?undefined:data.netGrams===''?null:Number(data.netGrams),
          name:data.name,description:data.description,introduction:data.introduction,
          items:data.items.split(/\r?\n/).map(s=>s.trim()).filter(Boolean),photoData:await readPhoto(data.photo)})
      }
      await show('products')
      notify('已保存')
    }
    if (action==='estimateFreight') {
      const id=current.id
      const {fee}=await api('adminFreightQuote',{id,extraKg:data.extraKg.trim()})
      if (current?.id===id && form.isConnected) {
        document.querySelector('#freight input[name=fee]').value=(fee/100).toFixed(2)
        notify('参考运费 '+money(fee)+'，请核对后确认。')
      }
    }
    if (action==='refund') {
      const {id,total}=current
      const suffix=data.suffix.trim().toUpperCase()
      if (suffix!==id.slice(-6)) throw Error('订单号后六位不一致')
      if (!confirm('确认对订单 '+id+' 原路全额退款 '+money(total)+'？这将发起真实退款。')) return
      const result=await api('adminRefund',{id,amount:total,suffix,reason:data.reason.trim(),confirmed:true})
      await detail(id)
      notify(result.label)
    }
    if (['freight','receipt','ship'].includes(action)) {
      const message=action==='freight'?'确认本单运费 '+money(fen(data.fee))+'？核定后顾客可按新总额付款。':
        action==='receipt'?'请再次确认款项已实际到账，登记后订单进入待发货。':'确认包裹已交运？微信订单将同步发货信息，微信可能通知顾客。'
      if (!confirm(message)) return
      const id=current.id
      await api('adminUpdate',{id,action,...data,amount:data.amount?fen(data.amount):undefined,
        fee:data.fee?fen(data.fee):undefined,verified:data.verified==='on'})
      await detail(id)
      notify('已登记')
    }
  })
})
run(async()=>{
  try {await start()} catch (error) { if (page!=='login') { login(); throw error } }
})

'use strict'
// 电脑管理端的商品、履约与统计视图
const displayStatus=o=>o.refund?esc(o.refund.label):o.status==='待付款' && o.fee===null?'待确认运费':o.status
function settlementTools(o) {
  if (o.paymentMethod!=='wechat' || !o.reference) return ''
  const shipping=o.wechatShipping
  const sync=shipping?`<section><h2>微信发货信息</h2><p>${esc(shipping.label)}</p>
    ${o.status==='待收货'&&shipping.state!=='local'?btn('syncShipping','核对并同步微信物流',o.id):''}
    ${['denied','uncertain','review','carrier'].includes(shipping.state)?'<p>请到小程序后台核对发货信息。已有记录时请勿重复录入。核对后可在这里刷新。</p>':''}</section>`:''
  const refund=o.refund
  const retry=refund && ['denied','missing'].includes(refund.state)
  const submit=o.status==='待发货' && (!refund||retry)
  return sync+`<section><h2>微信收款与退款</h2>
    <p>${esc(o.reconciliation?.label||'次日 09:00 起自动核对原收款')}${o.reconciliation?'　'+date(o.reconciliation.at):''}</p>
    <p>${o.notifiedAt?'微信支付通知已核实　'+date(o.notifiedAt):'尚无单独的支付通知记录，收款以微信查单为准'}</p>
    ${refund?`<p>${esc(refund.label)}　${money(refund.amount)}</p>
      <p>退款单号　${esc(o.refundNumber)}　${esc(o.refundReason)}</p>
      ${o.refundReference?'<p>微信退款流水　'+esc(o.refundReference)+'</p>':''}
      ${refund.state!=='success'?btn('checkRefund','查询退款结果',o.id):''}`:btn('reconcile','核对微信收款',o.id)}
    ${submit?`<details><summary>${retry?'同单号重试退款':'发货前全额退款'}</summary>
      <p>将原路退回 ${money(o.total)}（含运费）。提交后暂停发货。请先核对商户平台，切勿重复操作。</p>
      <form id="refund" class="flex">
      ${field('退款原因','reason',o.refundReason||'','text','required maxlength="26" '+(retry?'readonly':''))}
      ${field('输入订单号后六位','suffix','','text','required minlength="6" maxlength="6" autocomplete="off"')}
      <button>核对退款 ${money(o.total)}</button></form></details>`:''}</section>`
}
function timeLimit(o) {
  if (o.cancelReason) return esc(o.cancelReason)
  if (o.status!=='待付款') return ''
  if (!o.expiresAt) return '旧订单，未计时'
  return (o.fee===null?'核定运费':o.paymentMethod==='wechat'?'微信支付':'确认到账')+'截止 '+date(o.expiresAt)
}
const imageKey=p=>p.previewURL || (p.photo && /^[a-f0-9]{64}$/.test(p.photo)?'/media/'+p.photo+'.jpg':
  ['zhen','ruyi','zun'].includes(p.id)?'/media/'+p.id+'.jpg':'')
function productForm(p) {
  const key=imageKey(p)
  const thumb=`<div class="thumb">礼<img alt="" ${key?'src="'+esc(key)+'"':'hidden'}></div>`
  const state=p.archived?'回收站':!p.listed?'已下架':p.stock===0?'已售罄':'在售'
  if (p.archived) return `<div class="row line"><div class="flex">${thumb}<b>${esc(p.name)}</b> <small>${money(p.price)}</small></div>
    ${btn('restore','恢复为下架',p.id)}</div>`
  return `<form class="editor" data-product="${p.id||''}" data-revision="${p.revision||''}">
    <div class="row"><div class="flex">${thumb}<div><h3>${esc(p.name||'新增礼盒')}</h3>
    ${p.id?`<small>${state} · ${p.items.length} 项清单</small>`:'<small>填写资料并保存后可上架</small>'}</div></div>
    <div class="flex pricing">
    ${amount('售价（元）','price',p.price??null)}${field('可售库存','stock',p.stock??'','number','min="0" max="9999999" step="1" placeholder="不限"')}
    <label class="inline"><input name="listed" type="checkbox" ${p.listed?'checked':''}>上架</label>
    <button>保存礼盒</button>${p.id?btn('archive','删除',p.id):btn('closeEditor','取消')}</div></div>
    <details ${p.id?'':'open'}><summary>编辑名称、封面与礼盒清单</summary>
      <div class="editor-grid"><div>
      ${field('礼盒名称','name',p.name||'','text','required maxlength="40"')}
      ${store?.regional!==undefined?field('每盒食品净重（克，不含包装）','netGrams',p.netGrams??'','number','min="1" max="50000" step="1" placeholder="未标明可留空"'):''}
      ${field('货架简介','description',p.description||'','text','required maxlength="80"')}
      <label>详情介绍<textarea name="introduction" required maxlength="500" rows="4">${esc(p.introduction||'')}</textarea></label>
      <label>上传封面 · JPG、PNG 或 WebP，最大 5 MB<input type="file" name="photo" accept="image/jpeg,image/png,image/webp"></label>
      </div><label>礼盒清单 · 每行一项，最多 50 项<textarea name="items" rows="13" required placeholder="品牌：商品名称、规格及数量">${esc((p.items||[]).join('\n'))}</textarea></label>
      </div>
    </details>
  </form>`
}
function shelf(store) {
  const active=store.products.filter(p=>!p.archived)
  const removed=store.products.filter(p=>p.archived)
  return `<section class="shelf">
    <div class="row"><h2>礼盒管理 · ${active.length} 款</h2>
    <div class="flex"><input type="search" id="productSearch" placeholder="查找礼盒" aria-label="查找礼盒">${btn('addProduct','＋ 新增礼盒','','')}</div></div>
    <p>库存留空表示不限，填 0 表示售罄。下单预留库存，取消时自动退回。</p>
    <div id="newProduct"></div>
    <div id="shelf">${active.map(productForm).join('')||'<p>还没有礼盒，请先新增商品。</p>'}</div>
    <details class="bin"><summary>回收站（${removed.length}）</summary>${removed.map(productForm).join('')||'<p>回收站为空</p>'}</details>
  </section>
  <section><h2>配送费用</h2><p>留空时需逐单核定，填 0 表示免运费。仅影响新订单。</p>
    <form class="flex" id="fee">${amount('每单运费（元）','fee',store.fee,true)}<button>保存运费</button></form></section>
  <section><h2>超时自动取消</h2>
    <p>核定运费后重新开始付款计时。人工收款需在截止前登记到账，请给对账留足时间。修改时限仅影响之后开始的计时。</p>
    <form id="timers" class="flex">
    ${field('等待商家核定运费（分钟）','freightMinutes',store.freightMinutes,'number','required min="1" max="43200"')}
    ${field('等待商家确认到账（分钟）','payMinutes',store.payMinutes,'number','required min="1" max="43200"')}
    <button>保存时限</button></form></section>`
}
function readPhoto(file) {
  if (!file?.size) return ''
  if (file.size>5*1024*1024) throw Error('请上传 5 MB 以内的图片')
  return new Promise((resolve,reject)=>{
    const reader=new FileReader()
    reader.onload=()=>resolve(reader.result.split(',')[1])
    reader.onerror=()=>reject(Error('图片读取失败'))
    reader.readAsDataURL(file)
  })
}
document.addEventListener('change',e=>{
  if (e.target.name!=='photo') return
  const file=e.target.files[0]
  if (!file) return
  const img=e.target.form.querySelector('img')
  if (img.src.startsWith('blob:')) URL.revokeObjectURL(img.src)
  img.src=URL.createObjectURL(file)
  img.hidden=false
})
document.addEventListener('input',e=>{
  if (e.target.id==='productSearch') {
    for (const form of document.querySelectorAll('#shelf form'))
      form.hidden=!form.elements.namedItem('name').value.includes(e.target.value.trim())
  }
})
document.addEventListener('invalid',e=>{
  const section=e.target.closest('details')
  if (section) section.open=true
},true)

function dashboard(data,days) {
  const {totals:t,trend,ranking}=data
  const max=Math.max(1,...trend.map(d=>d.amount))
  const gap=900/trend.length
  const metrics=[['实收金额',money(t.amount),'含运费 '+money(t.shipping)],['收款订单',t.paid+' 单','含赠礼 '+t.gifts+' 单'],
    ['售出礼盒',t.boxes+' 盒','商品 '+money(t.goods)],['客单价',money(t.average),'同期下单 '+t.created+' 单']]
  return `<div class="row heading"><h1>销售看板</h1><div class="flex periods">${[1,7,30,90].map(n=>btn('period',n===1?'今日':'近 '+n+' 天',n,days===n?'':'ghost')).join('')}${btn('refresh','刷新')}</div></div>
  <div class="metrics">${metrics.map(([label,value,note])=>`<section><small>${label}</small><strong>${value}</strong>${note}</section>`).join('')}</div>
  <section><div class="row"><h2>每日实收</h2><small>${trend[0].date} 至 ${trend.at(-1).date} · 北京时间</small></div>
    <p>下单数按创建时间统计，含取消单。销售与销量按收款时间统计。</p>
    ${t.gross!==undefined?`<p>原收款 ${money(t.gross)}　已全额退款 ${t.refunds} 单 · ${money(t.refunded)}　净收款 ${money(t.amount)}。退款冲减原收款日的金额与销量。</p>`:''}
    ${t.paid?`<div class="row"><small>峰值 ${money(max)}</small><small>悬停查看每日实收</small></div>
    <svg class="chart" viewBox="0 0 900 154" role="img" aria-label="每日实收金额柱状图">
    <path d="M0 6H900 M0 78H900 M0 151H900" stroke="#eee4d5"/>
    ${trend.map((d,i)=>{
      const h=Math.max(2,145*d.amount/max),w=Math.min(90,gap*.72)
      return `<rect x="${i*gap+(gap-w)/2}" y="${151-h}" width="${w}" height="${h}" rx="3" fill="${d.amount?'#891e22':'#d8c8b0'}"><title>${d.date}　${money(d.amount)}　${d.paid} 单</title></rect>`
    }).join('')}</svg>
    <div class="row"><small>${trend[0].date}</small>${days>1?'<small>'+trend.at(-1).date+'</small>':''}</div>`:'<div class="zero">这段时间还没有确认收款的订单</div>'}
    <details><summary>每日数据</summary><table><thead><tr><th>日期</th><th>下单数</th><th>收款单数</th><th>实收金额</th></tr></thead>
    <tbody>${trend.slice().reverse().map(d=>`<tr><td>${d.date}</td><td>${d.created}</td><td>${d.paid}</td><td>${money(d.amount)}</td></tr>`).join('')}</tbody></table></details></section>
  <section><h2>礼盒销量排行</h2>${ranking.map((r,i)=>`<div class="line rank"><span><b>${i+1}</b>　${esc(r.name)}</span>
    <progress max="${ranking[0].boxes}" value="${r.boxes}"></progress><span>${r.boxes} 盒</span><strong>${money(r.amount)}</strong></div>`).join('')||'<p>暂无销量</p>'}</section>`
}

function giftBlock(o) {
  const g=o.gift
  if (!g) return ''
  return `<section class="gift"><div class="row"><h2>新春赠礼</h2>${btn('print','打印贺卡与装箱单')}</div>
    <p>${g.hidePrice?'包裹内请勿放价格单据':'可随包裹附价格'} · ${g.shipDate?'期望发货日 '+esc(g.shipDate):'正常发货'}</p>
    <div class="printable"><div class="greeting theme${['新春纳福','阖家团圆','万事如意'].indexOf(g.style)}">
    <h2>${esc(g.style)}</h2><div class="blessing">${esc(g.message)}</div><div class="signature">${esc(g.sender)}</div></div>
    <div class="packing"><h3>新春礼集 · 装箱单</h3><p>${esc(o.id)}</p>
    ${o.items.map(row=>`<div class="row line">${esc(row.name)} × ${row.count} ${g.hidePrice?'':money(row.lineAmount)}</div>`).join('')}
    </div></div></section>`
}

async function downloadOrders(filters) {
  const response=await fetch('/desk/adminExport',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(filters)})
  if (!response.ok) {
    if (response.status===401) login()
    throw Error((await response.json()).message)
  }
  const link=document.createElement('a')
  link.href=URL.createObjectURL(await response.blob())
  link.download='新春礼集-'+filters.status+'-'+Date.now()+'.xlsx'
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),60000)
}
function batchPanel() {
  return `<section id="batch"><div class="row"><h2>批量发货</h2>${btn('refresh','返回订单管理')}</div>
  <p>勾选待发货订单后填写运单，或导入导出文件里的「批量发货」表。每次最多 100 单，只登记已实际交运的包裹。</p>
  <div class="flex"><label>导入 .xlsx 工作簿<input id="sheet" type="file" accept=".xlsx"></label>${btn('import','读取发货表')}</div>
  <p>导入会替换下方明细。物流公司和单号都为空的行会跳过，请将运单号保留为文本。</p>
  <details><summary>从 Excel 粘贴三列</summary><textarea rows="4" id="paste" placeholder="订单号　物流公司　物流单号（各列用制表符分隔）"></textarea>${btn('paste','读取粘贴内容')}</details>
  <form id="shipment"><div id="shipmentRows"></div><div class="row">${btn('addRow','＋ 添加一行')}<button>确认批量发货</button></div></form></section>`
}
function shipmentRow({id='',carrier='',tracking=''}) {
  return `<div class="shiprow"><input aria-label="订单号" placeholder="订单号" required maxlength="50" name="id" value="${esc(id)}">
    <input aria-label="物流公司" placeholder="物流公司" required maxlength="40" name="carrier" value="${esc(carrier)}">
    <input aria-label="物流单号" placeholder="物流单号" required pattern="[0-9A-Za-z\\-]{6,50}" name="tracking" value="${esc(tracking)}">
    ${btn('removeRow','移除')}</div>`
}
function fillRows(rows) {
  if (!rows.length || rows.length>100) throw Error('请填写 1 至 100 笔发货记录')
  document.querySelector('#shipmentRows').innerHTML=rows.map(shipmentRow).join('')
}
async function readBatch(file) {
  if (!file || !/\.xlsx$/i.test(file.name) || file.size>10*1024*1024) throw Error('请选择不超过 10 MB 的 .xlsx 文件')
  if (!window.ExcelJS) await new Promise((resolve,reject)=>{
    const script=document.createElement('script')
    script.src='/exceljs.min.js'
    script.onload=resolve
    script.onerror=()=>reject(Error('Excel 组件加载失败'))
    document.head.append(script)
  })
  const book=new ExcelJS.Workbook()
  try {await book.xlsx.load(await file.arrayBuffer())} catch {throw Error('无法读取工作簿，请使用导出的原始格式')}
  const sheet=book.getWorksheet('批量发货')
  if (!sheet || ['订单号','物流公司','物流单号'].some((v,i)=>sheet.getRow(1).getCell(i+1).text!==v))
    throw Error('未找到正确的「批量发货」工作表，请保留前三列及表头')
  const rows=[]
  sheet.eachRow((row,n)=>{
    if (n===1) return
    const [id,carrier,tracking]=[1,2,3].map(i=>{
      const value=row.getCell(i).value
      if (value==null) return ''
      if (typeof value!=='string') throw Error('第 '+n+' 行需填写文本，长单号请先设为文本再输入')
      return value.trim()
    })
    if (carrier || tracking) rows.push({id,carrier,tracking})
  })
  return rows
}

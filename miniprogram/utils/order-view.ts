import { cover } from '../config/assets'
import { feeLabel, Quote } from '../services/checkout'
import { isClosed, Order, OrderSummary, OrderStatus } from '../services/orders'
import { yuan } from './money'
import { notifyError } from './feedback'

const captions: Record<OrderStatus, string> = {
  待付款: '此单需商家核实到账。请联系客服确认付款安排。',
  待发货: '商家已确认收款，正在为您准备礼盒。',
  待收货: '礼盒已交运，请签收并核对商品后再确认收货。',
  已完成: '感谢选购，祝您新春如意。',
  已取消: '订单已取消，可再次选购。'
}
const events: Record<OrderStatus, string> = {
  待付款: '提交订单', 待发货: '商家确认收款', 待收货: '商家发货',
  已完成: '确认收货', 已取消: '取消订单'
}

function dateTime(ms: number) {
  const date = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  const day = [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-')
  return day + ' ' + [date.getHours(), date.getMinutes(), date.getSeconds()].map(pad).join(':')
}

export function presentQuote(quote: Quote) {
  return {
    rows: quote.items.map(item => ({
      id: item.id, name: item.name, count: item.count, photo: cover(item.id,item.photo),
      unit: yuan(item.price), amount: yuan(item.lineAmount)
    })),
    count: quote.count,
    goods: yuan(quote.goods),
    fee: feeLabel(quote.fee),
    freightNote: quote.freightNote || '',
    netWeight:quote.netGrams ? (quote.netGrams/1000).toFixed(3)+' kg' : '',
    overLimit:!!quote.netGrams && quote.netGrams>50000,
    canEstimate:!!quote.freightRate && quote.fee===null && (!quote.netGrams||quote.netGrams<=50000),
    pending: quote.total === null,
    amount: yuan(quote.total ?? quote.goods)
  }
}

// 列表不携带收货人、手机、地址和买家备注。
export function orderCard(order: OrderSummary) {
  const online=order.paymentMethod==='wechat'
  const checking=order.status==='待付款' && (order.paymentClosing || order.paymentChecking ||
    !!(order.expiresAt && order.expiresAt<=(order.serverTime||Date.now())))
  const payable=online && order.status==='待付款' && order.total!==null && !checking
  return {
    ...presentQuote(order),
    id: order.id,
    status: order.status,
    online,checking,payable,
    shippingSync:order.wechatShipping||null, refund:order.refund||null,
    label: order.refund?.label || (checking ? (order.paymentClosing?'取消确认中':'订单核对中') :
      order.status==='待付款' && order.fee===null ? '待确认运费' : order.status),
    expiresAt: order.expiresAt||0,
    deadline: order.expiresAt ? dateTime(order.expiresAt) : '',
    cancelReason: order.cancelReason||'',
    isGift: !!order.isGift,
    shipDate: order.shipDate||'',
    closed: isClosed(order.status),
    created: dateTime(order.createdAt)
  }
}

export function orderView(order: Order) {
  const { name, phone, region, detail } = order.address
  const card=orderCard(order)
  return {
    ...card,
    recipient: name,
    phone,
    maskedPhone: phone.slice(0, 3) + '****' + phone.slice(-4),
    destination: [...region, detail].join(' '),
    remark: order.remark,
    source: order.source === 'cart' ? '购物车结算' : '立即购买',
    gift: order.gift||null,
    caption: order.refund ? (order.refund.state==='success'?'微信已完成全额退款，到账时间以支付渠道为准。':'商家正在处理退款，本单已暂停发货。') :
      order.cancelReason || (card.checking ? '正在核对订单，请稍后下拉刷新，勿重复付款。' :
      card.payable ? '请核对金额后使用微信支付。已扣款请下拉刷新，勿重复付款。' :
      order.status==='待付款' && order.fee===null ? '商家核定运费后，请在订单详情点「刷新运费」，核对应付总额。' : captions[order.status]),
    logistics: order.logistics || null,
    history: order.history.slice().reverse().map(event => ({
      title: order.refund?.state==='success' && event.status==='已取消' ? '微信全额退款完成' :
        card.online && event.status==='待发货' ? '微信支付到账' : events[event.status], time: dateTime(event.at)
    }))
  }
}

export function openOrders(status?: OrderStatus, replace = false) {
  const url = '/pages/orders/index' + (status ? '?status=' + encodeURIComponent(status) : '')
  const options = { url, fail: () => notifyError(null, '暂时无法打开订单列表') }
  if (replace) wx.redirectTo(options)
  else wx.navigateTo(options)
}

export function openOrderDetail(id: string, replace = false) {
  const options = {
    url: '/pages/orders/detail?id=' + encodeURIComponent(id),
    fail: () => notifyError(null, '暂时无法打开订单详情')
  }
  if (replace) wx.redirectTo(options)
  else wx.navigateTo(options)
}

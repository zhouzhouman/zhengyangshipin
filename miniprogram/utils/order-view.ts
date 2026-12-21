import { cover } from '../config/assets'
import { feeLabel, Quote } from '../services/checkout'
import { isClosed, Order, OrderSummary, OrderStatus } from '../services/orders'
import { yuan } from './money'
import { notifyError } from './feedback'

const captions: Record<OrderStatus, string> = {
  待付款: '在线支付暂未开通，尚未付款的订单可以取消。',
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
    pending: quote.total === null,
    amount: yuan(quote.total ?? quote.goods)
  }
}

// 列表不携带收货人、手机、地址和买家备注。
export function orderCard(order: OrderSummary) {
  return {
    ...presentQuote(order),
    id: order.id,
    status: order.status,
    label: order.status==='待付款' && order.fee===null ? '待确认运费' : order.status,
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
  return {
    ...orderCard(order),
    recipient: name,
    phone,
    maskedPhone: phone.slice(0, 3) + '****' + phone.slice(-4),
    destination: [...region, detail].join(' '),
    remark: order.remark,
    source: order.source === 'cart' ? '购物车结算' : '立即购买',
    gift: order.gift||null,
    caption: order.cancelReason || (order.status==='待付款' && order.fee===null ?
      '商家核定运费后，确认到账的时限将重新计算。' : captions[order.status]),
    logistics: order.logistics || null,
    history: order.history.slice().reverse().map(event => ({
      title: events[event.status], time: dateTime(event.at)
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

import { products } from '../data/products'
import { shipping } from '../config/shipping'
import { getCart, summarize } from './cart'
import { yuan } from '../utils/money'

export type CheckoutSource = { kind: 'cart' } | { kind: 'direct', id: string, count: number }
export const remarkLimit = 200

export function quoteFor(source: CheckoutSource) {
  const cart = source.kind === 'cart'
    ? getCart()
    : summarize([{ id: source.id, count: source.count, selected: true }])
  if (!cart.selectedCount) throw new RangeError('请先选择要购买的礼盒')
  const items = cart.rows.filter(row => row.selected).map(({ id, count, name, price, lineAmount, photo }) =>
    ({ id, count, name, price, lineAmount, photo }))
  if (items.length>100) throw new RangeError('单笔订单最多 100 款礼盒，请分开结算')
  for (const row of items) {
    const current = products.find(p => p.id === row.id)
    if (!current?.listed) throw new RangeError(row.name + ' 已下架，请调整礼单')
    if (row.count > 999 || (current.stock !== null && row.count > current.stock))
      throw new RangeError(row.name + ' 超出可购买数量')
  }
  const fee = shipping.feeFen
  const total = fee === null ? null : cart.amount + fee
  if (fee !== null && (fee < 0 || !Number.isSafeInteger(fee) || !Number.isSafeInteger(total))) {
    throw new RangeError('运费或订单金额异常')
  }
  return { items, count: cart.selectedCount, goods: cart.amount, fee, total }
}

export type Quote = ReturnType<typeof quoteFor> & {
  freightNote?:string, netGrams?:number|null, freightRate?:{province:string,first:number,extra:number}
}

export function feeLabel(fee: number | null) {
  return fee === null ? '待确认' : '¥' + yuan(fee)
}

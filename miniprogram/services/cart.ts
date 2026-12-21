import { products } from '../data/products'
import { readLocal, writeLocal, StorageError } from '../storage/index'
import { isQuantity, subtotal } from './purchase'

const version = 1

export interface CartItem {
  id: string
  count: number
  selected: boolean
}

interface StoredCart {
  version: number
  items: CartItem[]
}

function findGift(id: string) {
  const product = products.find(p => p.id === id)
  if (!product) throw new RangeError('该礼盒暂不可用')
  return product
}

function isCartItem(value: unknown): value is CartItem {
  if (!value || typeof value !== 'object') return false
  const item = value as Partial<CartItem>
  return typeof item.id === 'string' && typeof item.count === 'number' &&
    isQuantity(item.count) && typeof item.selected === 'boolean'
}

function readItems(): CartItem[] {
  const raw = readLocal('cart')
  if (raw === '' || raw == null) return []
  const data = raw as Partial<StoredCart>
  if (data.version !== version || !Array.isArray(data.items)) {
    // 无法识别的版本不能用空购物车覆盖。
    throw new StorageError('本地购物车格式不兼容')
  }
  const items = new Map<string, CartItem>()
  for (const item of data.items) {
    if (!isCartItem(item) || !products.some(p => p.id === item.id)) continue
    const previous = items.get(item.id)
    items.set(item.id, {
      id: item.id,
      count: (previous?.count || 0) + item.count,
      selected: item.selected || !!previous?.selected
    })
  }
  return Array.from(items.values())
}

// 只保存商品 ID、件数与勾选状态。名称和金额始终取当前商品目录。
export function summarize(items: CartItem[]) {
  let totalCount = 0
  let selectedCount = 0
  let amount = 0
  const rows = items.map(item => {
    const gift = findGift(item.id)
    const lineAmount = subtotal(gift, item.count)
    totalCount += item.count
    if (item.selected) {
      selectedCount += item.count
      amount += lineAmount
    }
    const reason = !gift.listed ? '已下架' : gift.stock === 0 ? '暂时售罄' :
      gift.stock !== null && gift.stock < item.count ? '仅剩 ' + gift.stock + ' 盒，请调整数量' :
      item.count > 999 ? '单款最多 999 盒' : ''
    return { ...item, name: gift.name, price: gift.price, photo:gift.photo||'', lineAmount, reason }
  })
  if (!Number.isSafeInteger(totalCount) || !Number.isSafeInteger(amount)) {
    throw new RangeError('购买数量过大')
  }
  return {
    rows, totalCount, selectedCount, amount,
    allSelected: totalCount > 0 && totalCount === selectedCount,
    badge: totalCount > 99 ? '99+' : totalCount ? String(totalCount) : ''
  }
}

export const getCart = () => summarize(readItems())
export const quantity = (id: string) => readItems().find(item => item.id === id)?.count || 0

export function cartBadge() {
  // 读取异常不阻断商品浏览，购物车页单独显示重试入口。
  try { return getCart().badge } catch { return '' }
}

function save(items: CartItem[]) {
  const cart = summarize(items)
  writeLocal<StoredCart>('cart', { version, items })
  return cart
}

export function add(id: string, count = 1) {
  return addMany([{ id, count }])
}

// 再次购买时整单合并，校验全部商品后只写入一次。
export function addMany(lines: Pick<CartItem, 'id' | 'count'>[]) {
  if (!lines.length) throw new RangeError('没有可加入购物车的礼盒')
  const items = readItems()
  for (const { id, count } of lines) {
    if (!isQuantity(count)) throw new RangeError('购买数量无效')
    const gift = findGift(id)
    const existing = items.find(item => item.id === id)
    if (!gift.listed) throw new RangeError(gift.name + ' 已下架')
    const next = (existing?.count || 0) + count
    if (next > 999 || (gift.stock !== null && next > gift.stock)) throw new RangeError('超出可购买数量')

    if (existing) {
      existing.count += count
      existing.selected = true
    } else {
      items.push({ id, count, selected: true })
    }
  }
  return save(items)
}

function updateItem(id: string, change: (item: CartItem) => void) {
  const items = readItems()
  const item = items.find(row => row.id === id)
  if (!item) throw new RangeError('礼盒已从购物车移除')
  change(item)
  return save(items)
}

export function updateQuantity(id: string, count: number) {
  const gift = findGift(id)
  if (!isQuantity(count)) throw new RangeError('购买数量无效')
  return updateItem(id, item => {
    if (count > item.count) {
      if (!gift.listed) throw new RangeError('礼盒已下架')
      if (count > 999 || (gift.stock !== null && count > gift.stock)) throw new RangeError('超出可购买数量')
    }
    item.count = count
  })
}

export function toggleItem(id: string) {
  return updateItem(id, item => { item.selected = !item.selected })
}

export function selectAll(selected: boolean) {
  return save(readItems().map(item => ({ ...item, selected })))
}

export function removeItems(ids: string[]) {
  return save(readItems().filter(item => !ids.includes(item.id)))
}

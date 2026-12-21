import { Product } from '../data/products'

export function isQuantity(value: number) {
  return Number.isSafeInteger(value) && value >= 1
}

export function subtotal(product: Product, count: number) {
  const amount = product.price * count
  if (!isQuantity(count) || !Number.isSafeInteger(amount)) {
    throw new RangeError('购买数量无效')
  }
  return amount
}

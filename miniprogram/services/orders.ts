import type { Address } from './address'
import type { CheckoutSource, Quote } from './checkout'

export const orderStatuses = ['待付款', '待发货', '待收货', '已完成', '已取消'] as const
export type OrderStatus = typeof orderStatuses[number]
export type OrderAction = 'receive' | 'cancel'
export interface OrderEvent { status: OrderStatus, at: number }

export function isStatus(value: unknown): value is OrderStatus {
  return orderStatuses.some(status => status === value)
}
export function isClosed(status: OrderStatus) {
  return status === '已完成' || status === '已取消'
}
export interface Gift {
  style: string
  message: string
  sender: string
  hidePrice: boolean
  shipDate: string
}
export interface Submission {
  gift?: Gift | null
  requestId: string
  source: CheckoutSource
  address: Address
  quote: Quote
  remark: string
}
export interface OrderSummary extends Quote {
  wechatShipping?: {state:string,label:string}
  refund?: {state:string,label:string,amount:number}
  paymentMethod?: 'wechat' | 'manual'
  paymentClosing?: boolean
  paymentChecking?: boolean
  serverTime?: number
  expiresAt?: number | null
  cancelReason?: string
  isGift?: boolean
  shipDate?: string
  id: string
  createdAt: number
  status: OrderStatus
  history: OrderEvent[]
  logistics?: { carrier: string, tracking: string }
  source: CheckoutSource['kind']
}
export interface Order extends OrderSummary {
  gift?: Gift | null
  address: Address
  remark: string
}
export function newRequestId() {
  return 'R' + Date.now() + Math.random().toString(36).slice(2)
}

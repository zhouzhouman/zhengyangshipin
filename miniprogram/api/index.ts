import { products, Product } from '../data/products'
import { shipping } from '../config/shipping'
import { AddressForm, Address } from '../services/address'
import { UserInfo } from '../services/profile'
import { OrderAction, Order, OrderSummary, OrderStatus, Submission, isClosed } from '../services/orders'
import { addMany, removeItems } from '../services/cart'
import { request } from './client'
import { previewCatalogOnly } from '../config/cloud'
import { previewProducts } from '../data/preview'

export interface Catalog {products: Product[], fee: number | null, payMinutes:number, freightMinutes:number,wechatPay?:boolean,regional?:boolean}
export interface Counts {status: OrderStatus, count: number}
export interface OrderList {items: OrderSummary[], more: boolean}
export interface Account extends UserInfo {admin: boolean, counts: Counts[], addressCount: number}
let reading: Promise<Product[]> | undefined
export function getProducts() {
  if (!reading) {
    const source:Promise<Catalog> = previewCatalogOnly()
      ? Promise.resolve({products:previewProducts,fee:null,payMinutes:0,freightMinutes:0})
      : request<Catalog>('catalog', {}, false)
    reading = source.then(data => {
      products.splice(0,products.length,...data.products)
      shipping.feeFen = data.fee
      shipping.payMinutes = data.payMinutes
      shipping.freightMinutes = data.freightMinutes
      shipping.wechatPay = !!data.wechatPay
      shipping.regional = data.regional===true
      return products.filter(p => p.listed)
    }).finally(() => { reading = undefined })
  }
  return reading
}
export const getProductDetail = async (id: string) => (await getProducts()).find(p => p.id === id)
export const getUserInfo = (withAvatar=false) => request<Account>('profile',{withAvatar})
export const updateUserInfo = (profile:UserInfo) => request<UserInfo>('saveProfile',profile)
export const getAddresses = () => request<Address[]>('addresses')
export const updateAddress = (form:AddressForm,id?:string) => request<Address>('saveAddress',{form,id})
export const deleteAddress = (id:string) => request<Address[]>('deleteAddress',{id})
export const setDefaultAddress = (id:string) => request<Address[]>('setDefault',{id})
export const getOrders = (status:string,keyword:string,offset:number) =>
  request<OrderList>('orders',{status,keyword,offset})
export const getOrderDetail = (id:string) => request<Order>('order',{id})
export const updateOrder = (id:string,action:OrderAction) => request<Order>('update',{id,action})
export const deleteOrder = (id:string) => request<boolean>('hide',{id})
export async function reorder(id:string) {
  const [order] = await Promise.all([getOrderDetail(id),getProducts()])
  if (!isClosed(order.status)) throw new RangeError('请先处理当前订单')
  return addMany(order.items)
}

export async function createOrder(input:Submission) {
  const order = await request<Order>('create',{...input,source:input.source.kind})
  let cartWarning = false
  if (order.source === 'cart') {
    try { removeItems(order.items.map(row => row.id)) } catch { cartWarning = true }
  }
  return { order,cartWarning }
}

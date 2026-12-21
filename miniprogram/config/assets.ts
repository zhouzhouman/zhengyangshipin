import type { OrderStatus } from '../services/orders'
import { serviceURL } from './service'
import { picturePath } from '../api/pictures'

const root = '/assets/images/'

export const cartIcon = root + 'icons/cart-on.png'
export function cover(id:string,photo?:string) {
  if (photo?.startsWith('pic:')) return picturePath(photo)
  if (photo && photo.startsWith('cloud://')) return photo
  if (photo && /^[a-f0-9]{64}$/.test(photo)) return serviceURL()+'/media/'+photo+'.jpg'
  return ['zhen','ruyi','zun'].includes(id)?root+'products/'+id+'.jpg':''
}

const icon = (name: string) => root + 'icons/' + name + '.png'
export const orderIcons: Record<OrderStatus, string> = {
  待付款: icon('wallet'),
  待发货: icon('parcel'),
  待收货: icon('delivery'),
  已完成: icon('complete'),
  已取消: icon('cancelled')
}
export const serviceIcons = {
  addresses: icon('location'),
  support: icon('support'),
  agreement: icon('agreement'),
  privacy: icon('privacy')
}

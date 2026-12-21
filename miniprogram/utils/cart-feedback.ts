import { cartBadge } from '../services/cart'
import { userMessage } from './feedback'

// 仅在有原生 tabBar 的页面调用。
export function syncCartBadge(text = cartBadge()) {
  if (text) wx.setTabBarBadge({ index: 2, text })
  else wx.removeTabBarBadge({ index: 2 })
}

export function cartError(error: unknown) {
  return userMessage(error, '购物车更新失败，请重试')
}

export function showCartError(error: unknown) {
  wx.showToast({ title: cartError(error), icon: 'none' })
}

import { CheckoutSource } from '../services/checkout'
import { session } from '../api/client'
import { notifyError } from './feedback'

export function openCheckout(source: CheckoutSource) {
  const query = source.kind === 'cart'
    ? 'source=cart'
    : 'source=direct&id=' + encodeURIComponent(source.id) + '&count=' + source.count
  wx.navigateTo({
    url: (session() ? '/pages/checkout/index?' : '/pages/login/index?') + query,
    fail: () => notifyError(null, '暂时无法打开订单确认页')
  })
}

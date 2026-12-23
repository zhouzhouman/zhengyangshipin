import { getProducts } from '../../api/index'
import { cover, cartIcon } from '../../config/assets'
import { getCart, removeItems, selectAll, toggleItem, updateQuantity } from '../../services/cart'
import { cartError, showCartError, syncCartBadge } from '../../utils/cart-feedback'
import { yuan } from '../../utils/money'
import { openProduct } from '../../utils/open-product'
import { openCheckout } from '../../utils/checkout'
import { feeLabel } from '../../services/checkout'
import { shipping } from '../../config/shipping'

type Cart = ReturnType<typeof getCart>

function present(cart: Cart) {
  const rows = cart.rows.map(({ id, name, count, selected, price, lineAmount, photo, reason }) => ({
    id, name, count, selected, reason, photo: cover(id,photo), price: yuan(price), lineAmount: yuan(lineAmount)
  }))
  return {
    rows,
    totalCount: cart.totalCount,
    selectedCount: cart.selectedCount,
    allSelected: cart.allSelected,
    amount: yuan(cart.amount)
  }
}

type Row = ReturnType<typeof present>['rows'][number]

Page({
  data: {
    cartIcon,
    cart: null as ReturnType<typeof present> | null,
    error: '',
    delivery: feeLabel(shipping.feeFen),
    pending: [] as Row[]
  },
  onShow() {
    this.dismiss()
    this.refresh()
  },
  async refresh() {
    try {
      await getProducts()
      this.setData({ delivery: shipping.regional?'按地区和重量核定':feeLabel(shipping.feeFen) })
      this.display(getCart())
    } catch (error) {
      this.setData({ cart: null, error: cartError(error) })
    }
  },
  display(cart: Cart) {
    this.setData({ cart: present(cart), error: '' })
    syncCartBadge(cart.badge)
  },
  change(action: () => Cart) {
    try {
      this.display(action())
    } catch (error) {
      showCartError(error)
    }
  },
  toggle(e: WechatMiniprogram.TouchEvent) {
    this.change(() => toggleItem(e.currentTarget.dataset.id))
  },
  toggleAll() {
    this.change(() => selectAll(!this.data.cart?.allSelected))
  },
  changeCount(e: WechatMiniprogram.CustomEvent<{ value: number }>) {
    this.change(() => updateQuantity(e.currentTarget.dataset.id, e.detail.value))
  },
  requestRemove(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id
    const pending = this.data.cart?.rows.filter(row => id ? row.id === id : row.selected)
    if (pending?.length) this.setData({ pending })
  },
  confirmRemove() {
    if (!this.data.pending.length) return
    const ids = this.data.pending.map(row => row.id)
    this.dismiss()
    this.change(() => removeItems(ids))
  },
  checkout() {
    const invalid = this.data.cart?.rows.find(row=>row.selected && row.reason)
    if (invalid) {
      wx.showToast({title:invalid.name + ' ' + invalid.reason,icon:'none'})
      return
    }
    if (this.data.cart?.selectedCount) openCheckout({ kind: 'cart' })
  },
  dismiss() { this.setData({ pending: [] }) },
  failed(e: WechatMiniprogram.CustomEvent) {
    const { cart, pending } = this.data
    if (!cart) return
    const fallback = (row: Row) => row.id === e.currentTarget.dataset.id ? { ...row, photo: '' } : row
    this.setData({ cart: { ...cart, rows: cart.rows.map(fallback) }, pending: pending.map(fallback) })
  },
  openGift: openProduct,
  shop() { wx.switchTab({ url: '/pages/gifts/index' }) },
  noop() {}
})

import { getProductDetail } from '../../api/index'
import { cartIcon, cover } from '../../config/assets'
import { Product } from '../../data/products'
import { add, cartBadge } from '../../services/cart'
import { subtotal } from '../../services/purchase'
import { yuan } from '../../utils/money'
import { showCartError } from '../../utils/cart-feedback'
import { openCheckout } from '../../utils/checkout'

function present(product: Product) {
  const lines = product.items.map((item, index) => {
    const separator = item.indexOf('：')
    return {
      number: String(index + 1).padStart(2, '0'),
      brand: separator < 0 ? '' : item.slice(0, separator),
      name: item.slice(separator + 1)
    }
  })
  return { ...product, lines, unitPrice: yuan(product.price) }
}

Component({
  options: { addGlobalClass: true },
  properties: { giftId: String },
  data: {
    product: null as ReturnType<typeof present> | null,
    loading: true,
    error: '',
    photo: '',
    count: 1,
    amount: '',
    cartIcon,
    badge: '',
    zoomed: false
  },
  lifetimes: {
    attached() { this.loadGift() }
  },
  pageLifetimes: {
    show() { this.setData({ badge: cartBadge() }) }
  },
  methods: {
    async loadGift() {
      this.setData({ loading: true, error: '' })
      try {
        const gift = await getProductDetail(this.data.giftId)
        if (!gift) {
          this.setData({ loading: false, error: '未找到这款礼盒' })
          return
        }
        const product = present(gift)
        this.setData({
          product, loading: false, photo: cover(gift.id,gift.photo),
          count: 1, amount: product.unitPrice, badge: cartBadge()
        })
      } catch {
        this.setData({ loading: false, error: '礼盒信息暂时无法加载' })
      }
    },
    changeCount(e: WechatMiniprogram.CustomEvent<{ value: number }>) {
      const { product } = this.data
      if (!product) return
      const count = e.detail.value
      if (count > 999 || (product.stock !== null && count > product.stock)) {
        wx.showToast({title:'超出可购买数量',icon:'none'})
        return
      }
      try {
        this.setData({ count, amount: yuan(subtotal(product, count)) })
      } catch {
        wx.showToast({ title: '请调整购买数量', icon: 'none' })
      }
    },
    addGift() {
      const { product, count } = this.data
      if (!product) return
      try {
        const { badge } = add(product.id, count)
        this.setData({ badge })
        wx.showToast({ title: '已加入购物车', icon: 'success' })
      } catch (error) {
        showCartError(error)
      }
    },
    buyNow() {
      const { product, count } = this.data
      if (product) openCheckout({ kind: 'direct', id: product.id, count })
    },
    openCart() { wx.switchTab({ url: '/pages/cart/index' }) },
    browse() { wx.switchTab({ url: '/pages/gifts/index' }) },
    failed() { this.setData({ photo: '', zoomed: false }) },
    enlarge() {
      if (this.data.photo) this.setData({ zoomed: true })
    },
    shrink() { this.setData({ zoomed: false }) },
    noop() {}
  }
})

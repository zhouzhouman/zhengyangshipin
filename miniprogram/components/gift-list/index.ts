import { getProducts } from '../../api/index'
import { previewCatalogOnly } from '../../config/cloud'
import { Product } from '../../data/products'
import { add } from '../../services/cart'
import { showCartError, syncCartBadge } from '../../utils/cart-feedback'
import { yuan } from '../../utils/money'
import { cover } from '../../config/assets'
import { openProduct } from '../../utils/open-product'

type Card = Pick<Product, 'id' | 'name' | 'description'> & {
  amount: string
  soldOut: boolean
  src: string
}

Component({
  options: { addGlobalClass: true },
  data: { cards: [] as Card[], error: '', loaded: false, preview:false },
  lifetimes: {
    attached() { this.refresh() },
    ready() { syncCartBadge() }
  },
  pageLifetimes: {
    show() { this.refresh() }
  },
  methods: {
    async refresh() {
      try {
        const cards = (await getProducts()).map(({ id, name, description, price, photo, stock }) => ({
          id, name, description, amount: yuan(price), src: cover(id,photo), soldOut:stock===0
        }))
        this.setData({ cards, error: '', loaded: true, preview:previewCatalogOnly() })
        syncCartBadge()
      } catch (error) {
        this.setData({ cards: [], error: error instanceof RangeError ? error.message : '礼盒加载失败' })
      }
    },
    failed(e: WechatMiniprogram.CustomEvent) {
      const id = e.currentTarget.dataset.id
      this.setData({ cards: this.data.cards.map(c => c.id === id ? { ...c, src: '' } : c) })
    },
    openGift: openProduct,
    addGift(e: WechatMiniprogram.TouchEvent) {
      try {
        syncCartBadge(add(e.currentTarget.dataset.id).badge)
        wx.showToast({ title: '已加入购物车', icon: 'success' })
      } catch (error) {
        showCartError(error)
      }
    }
  }
})

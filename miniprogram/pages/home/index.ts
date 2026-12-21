import { getProducts } from '../../api/index'
import { cover } from '../../config/assets'
import { Product } from '../../data/products'
import { openProduct } from '../../utils/open-product'

type Slide = Pick<Product, 'id' | 'name'> & { src: string }

Page({
  data: { top: 44, height: 32, slides: [] as Slide[], playing: true },
  onLoad() {
    const { top, height } = wx.getMenuButtonBoundingClientRect()
    if (top && height) this.setData({ top, height })
  },
  async showSlides() {
    const products = await getProducts().catch(() => [])
    const slides = products.filter(p=>p.stock!==0).reverse().slice(0,8).map(({ id, name, photo }) => ({
      id, name, src: cover(id,photo)
    }))
    this.setData({ slides })
  },
  shop() {
    const { top, height } = this.data
    wx.pageScrollTo({ selector: '#selection', offsetTop: -(top + height + 6), duration: 350 })
  },
  openGift: openProduct,
  onHide() { this.setData({ playing: false }) },
  onShow() { this.setData({ playing: true }); this.showSlides() },
  failed(e: WechatMiniprogram.CustomEvent) {
    const id = e.currentTarget.dataset.id
    this.setData({ slides: this.data.slides.map(s => s.id === id ? { ...s, src: '' } : s) })
  }
})

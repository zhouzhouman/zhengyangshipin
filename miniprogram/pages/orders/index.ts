import { getOrders } from '../../api/index'
import { isStatus, orderStatuses, OrderStatus } from '../../services/orders'
import { openOrderDetail, orderCard } from '../../utils/order-view'
import { userMessage } from '../../utils/feedback'

type Filter = '全部' | OrderStatus
Page({
  sequence: 0,
  timer: 0,
  data: {
    filters: ['全部', ...orderStatuses],
    active: '全部' as Filter,
    keyword: '',
    rows: [] as ReturnType<typeof orderCard>[],
    hasMore: false, ready: false, error: '', busy: false
  },
  onLoad(query) {
    const active = orderStatuses.find(name => name === query.status || encodeURIComponent(name) === query.status)
    if (active) this.setData({ active })
  },
  onShow() { this.load() },
  onUnload() { clearTimeout(this.timer); this.sequence++ },
  async onPullDownRefresh() {
    try { await this.load() } finally { wx.stopPullDownRefresh() }
  },
  onReachBottom() {
    if (!this.data.busy && this.data.hasMore) this.fetch(true)
  },
  load() { return this.fetch(false) },
  async fetch(append: boolean) {
    const seq = ++this.sequence
    const { active,keyword,rows } = this.data
    this.setData({ busy: true })
    try {
      const result = await getOrders(active, keyword.trim(), append ? rows.length : 0)
      if (seq !== this.sequence) return
      const fresh = result.items.map(orderCard)
      this.setData({ rows: append ? rows.concat(fresh) : fresh, hasMore: result.more, ready: true, error: '' })
    } catch (error) {
      if (seq === this.sequence) this.setData({ error: userMessage(error,'订单加载失败，请重试'), hasMore: false })
    } finally {
      if (seq === this.sequence) this.setData({ busy: false })
    }
  },
  filter(e: WechatMiniprogram.TouchEvent) {
    const status = e.currentTarget.dataset.status
    if (status === '全部' || isStatus(status)) this.apply(status,this.data.keyword)
  },
  search(e: WechatMiniprogram.Input) { this.apply(this.data.active,e.detail.value,true) },
  clear() { this.apply(this.data.active,'') },
  reset() { this.apply('全部','') },
  apply(active:Filter,keyword:string,delay=false) {
    this.setData({ active, keyword, hasMore:false })
    clearTimeout(this.timer)
    this.sequence++
    if (delay) this.timer=setTimeout(() => this.load(),300)
    else this.load()
    wx.pageScrollTo({ scrollTop:0, duration:0 })
  },
  detail(e: WechatMiniprogram.TouchEvent) { openOrderDetail(e.currentTarget.dataset.id) },
  shop() { wx.switchTab({ url: '/pages/gifts/index' }) }
})

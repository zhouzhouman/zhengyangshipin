import { getOrderDetail } from '../../api/index'
import { notifyError, userMessage } from '../../utils/feedback'
import { openOrders, orderView } from '../../utils/order-view'

Page({
  timer:0,
  active:false,
  sequence:0,
  data: {
    countdown:'',
    id: '',
    order: null as ReturnType<typeof orderView> | null,
    showPhone: false,
    error: ''
  },
  onLoad(query) { this.setData({ id: query.id || '' }) },
  onShow() { this.active=true; this.load() },
  stop() { this.active=false; this.sequence++; clearInterval(this.timer) },
  onHide() { this.stop(); this.setData({ showPhone: false }) },
  onUnload() { this.stop() },
  async onPullDownRefresh() {
    try { await this.load() } finally { wx.stopPullDownRefresh() }
  },
  async load() {
    const seq=++this.sequence
    clearInterval(this.timer)
    try {
      const order = await getOrderDetail(this.data.id)
      if (seq!==this.sequence) return
      this.setData({ order: orderView(order), error: '', countdown:'' })
      if (this.active && order.expiresAt && !this.data.order?.checking) {
        const until=order.expiresAt-(order.serverTime || Date.now())+Date.now()
        const tick=()=>{
          const seconds=Math.ceil((until-Date.now())/1000)
          if (seconds<=0) { clearInterval(this.timer); this.load(); return }
          const parts=[Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60]
          this.setData({countdown:parts.map(n=>String(n).padStart(2,'0')).join(':')})
        }
        this.timer=setInterval(tick,1000)
        tick()
      }
    } catch (error) {
      if (seq!==this.sequence) return
      this.setData({ order: null, error: userMessage(error, '订单加载失败，请重试') })
    }
  },
  updated() {
    this.load()
    wx.pageScrollTo({ scrollTop: 0, duration: 250 })
  },
  togglePhone() { this.setData({ showPhone: !this.data.showPhone }) },
  copyId() {
    wx.setClipboardData({
      data: this.data.id,
      fail: () => notifyError(null, '复制失败，请长按订单号复制')
    })
  },
  orders() {
    const stack = getCurrentPages()
    if (stack[stack.length - 2]?.route === 'pages/orders/index') wx.navigateBack()
    else openOrders(undefined, true)
  }
})

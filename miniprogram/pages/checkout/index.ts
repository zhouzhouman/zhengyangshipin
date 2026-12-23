import { createOrder, getAddresses, getProducts } from '../../api/index'
import { payForOrder } from '../../api/payment'
import { Address } from '../../services/address'
import { CheckoutSource, Quote, quoteFor, remarkLimit } from '../../services/checkout'
import { newRequestId } from '../../services/orders'
import { shipping } from '../../config/shipping'
import { notifyError, userMessage } from '../../utils/feedback'
import { openOrderDetail, openOrders, presentQuote, orderView } from '../../utils/order-view'

const wishes=[
  '岁岁平安，年年有喜。愿新的一年，好运常伴，福气满门！',
  '愿你我常相聚，家人常安康，年夜饭桌上总有说不完的笑话。',
  '新岁启封，愿你一路有好风景，心里的愿望都慢慢实现。'
]

Page({
  data: {
    source: null as CheckoutSource | null,
    quote: null as Quote | null,
    view: null as ReturnType<typeof presentQuote> | null,
    address: null as Address | null,
    selectedId: '',
    requestId: '',
    remark: '',
    gifting:false,
    styles:['新春纳福','阖家团圆','万事如意'],
    limitTip:'',
    today:'',
    gift:{style:'新春纳福',message:wishes[0],sender:'',hidePrice:true,shipDate:''},
    remarkLimit,
    loading: true,
    error: '',
    submitting: false,
    paying:false, online:false,
    receipt: null as (ReturnType<typeof orderView> & {cartWarning:boolean}) | null
  },
  onLoad(query) {
    const source: CheckoutSource | null = query.source === 'cart'
      ? { kind: 'cart' }
      : query.source === 'direct' && query.id
        ? { kind: 'direct', id: query.id, count: Number(query.count) }
        : null
    const today=new Date(Date.now()+8*3600000).toISOString().slice(0,10)
    this.setData({ source, requestId: newRequestId(),today })
  },
  onShow() {
    if (!this.data.receipt && !this.data.submitting) this.load()
  },
  async load() {
    const { source, selectedId } = this.data
    this.setData({ loading: true, error: '' })
    try {
      if (!source) throw new RangeError('请选择要结算的礼盒')
      const [addresses] = await Promise.all([getAddresses(),getProducts()])
      const quote = quoteFor(source)
      const preferred = addresses.find(a => a.isDefault) || addresses[0]
      const chosen = addresses.find(a => a.id === selectedId)
      const address = chosen || preferred || null
      const minutes=quote.fee===null?shipping.freightMinutes:shipping.payMinutes
      const span=minutes%60===0 ? minutes/60+' 小时' : minutes+' 分钟'
      const action=quote.fee===null?'商家核定运费':shipping.wechatPay?'完成微信支付':'商家确认到账'
      this.setData({
        online:shipping.wechatPay,
        limitTip:minutes?'提交后 '+span+' 内需'+action+'，超时未付款的订单将取消。':'',
        quote, view: presentQuote(quote), address, selectedId: chosen?.id || '', loading: false
      })
      if (selectedId && !chosen && address) {
        wx.showToast({ title: '地址已变更，请重新核对', icon: 'none' })
      }
    } catch (error) {
      this.setData({ loading: false, error: userMessage(error, '订单信息加载失败') })
    }
  },
  pickAddress() {
    if (this.data.submitting) return
    const { address } = this.data
    const url = address
      ? '/pages/address/index?select=1&selected=' + encodeURIComponent(address.id)
      : '/pages/address/edit?use=1'
    wx.navigateTo({
      url,
      events: { chosen: (id: string) => this.setData({ selectedId: id }) },
      fail: () => notifyError(null, '暂时无法打开收货地址')
    })
  },
  changeCount(e: WechatMiniprogram.CustomEvent<{ value: number }>) {
    const { source, submitting } = this.data
    if (submitting || source?.kind !== 'direct') return
    const next = { ...source, count: e.detail.value }
    try {
      const quote = quoteFor(next)
      this.setData({ source: next, quote, view: presentQuote(quote) })
    } catch (error) {
      notifyError(error, '请调整购买数量')
    }
  },
  writeRemark(e: WechatMiniprogram.TextareaInput) {
    this.setData({ remark: e.detail.value })
  },
  toggleGift(e:WechatMiniprogram.SwitchChange) {
    this.setData({gifting:e.detail.value})
  },
  giftField(e:WechatMiniprogram.CustomEvent<{value:string|boolean}>) {
    const field=e.currentTarget.dataset.field
    if (['sender','message','shipDate','hidePrice'].includes(field))
      this.setData({gift:{...this.data.gift,[field]:e.detail.value}})
  },
  chooseStyle(e:WechatMiniprogram.TouchEvent) {
    this.setData({gift:{...this.data.gift,style:e.currentTarget.dataset.style}})
  },
  nextWish() {
    const gift=this.data.gift
    const message=wishes[(wishes.indexOf(gift.message)+1)%wishes.length]
    const change=()=>this.setData({gift:{...gift,message}})
    if (gift.message.trim() && !wishes.includes(gift.message)) {
      wx.showModal({title:'替换自写祝福？',content:'将换成推荐祝福语。',success:r=>{if (r.confirm) change()}})
    } else change()
  },
  clearDate() { this.setData({gift:{...this.data.gift,shipDate:''}}) },
  async submit() {
    const { receipt, submitting, source, quote, address, requestId, remark, loading } = this.data
    if (receipt || submitting || loading || !source || !quote) return
    if (!address) {
      this.pickAddress()
      return
    }
    const gift=this.data.gifting?this.data.gift:null
    if (gift && !gift.message.trim()) {
      wx.showToast({title:'请填写祝福语',icon:'none'})
      return
    }
    this.setData({ submitting: true })
    try {
      const { order, cartWarning } = await createOrder({ source, quote, address, remark, requestId, gift })
      this.setData({ view: presentQuote(order), receipt: { ...orderView(order),cartWarning }, submitting: false })
      wx.setNavigationBarTitle({ title: '订单提交成功' })
      wx.pageScrollTo({ scrollTop: 0, duration: 0 })
    } catch (error) {
      this.setData({ submitting: false })
      notifyError(error, '订单未能保存，请重试')
      if (error instanceof RangeError) this.load()
    }
  },
  async pay() {
    const {receipt,paying}=this.data
    if (!receipt?.payable || paying) return
    this.setData({paying:true})
    try {
      const title=await payForOrder(receipt.id)
      wx.showToast({title,icon:'none',duration:2600})
    } catch(error) { notifyError(error,'请刷新核对支付结果') }
    finally {
      this.setData({paying:false})
      this.detail()
    }
  },
  detail() {
    if (this.data.receipt) openOrderDetail(this.data.receipt.id, true)
  },
  orders() { openOrders(undefined, true) },
  cart() {
    if (!this.data.submitting) wx.switchTab({ url: '/pages/cart/index' })
  },
  shop() { wx.switchTab({ url: '/pages/gifts/index' }) }
})

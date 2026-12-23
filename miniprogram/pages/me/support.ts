import { requireLogin } from '../../api/client'
import { notifyError } from '../../utils/feedback'
import { openOrders } from '../../utils/order-view'

const questions = [
  {
    id: 'gifts', title: '在哪里查看礼盒内的商品？',
    answer: '进入「礼盒」，轻点喜欢的礼盒，详情页会列出每件商品和数量。选好后，可以加入购物车，也可以直接购买。',
    link: '浏览礼盒'
  },
  {
    id:'card',title:'怎么送礼并附上贺卡？',
    answer:'结算时选择亲友的收货地址，打开「送给亲友」，选择贺卡、填写祝福语和署名。默认包裹内隐藏价格，自己的订单仍可查看金额。期望发货日供商家安排，请与客服确认。每笔订单对应一个地址和一张贺卡。'
  },
  {
    id:'timeout',title:'订单为什么会自动取消？',
    answer:'待确认运费的订单归入「待付款」。商家核定运费后，确认到账的时限会重新计算。超过订单详情显示的期限，订单会自动取消。如已付款，请及时联系客服核实，请勿重复支付。',
    link:'查看我的订单'
  },
  {
    id: 'delivery', title: '配送费用如何计算？',
    answer: '运费待确认时，同单多盒合并计重，只收一次首重。食品净重不含包装，实际运费由商家按收货地区和包裹计费重核定。核定后重新打开订单详情，确认总额再支付。'
  },
  {
    id: 'address', title: '怎样更换收货地址？',
    answer: '在地址簿中新增或编辑地址，可将常用地址设为默认。提交前也可以在订单确认页重新选择。修改或删除地址不会改变已提交订单里的收货信息。',
    link: '管理收货地址'
  },
  {
    id: 'progress', title: '提交订单后怎样查看配送进度？',
    answer: '提交不会自动扣款。订单显示「微信支付」时，核对总额后可在微信收银台付款。取消支付后可在待付款订单继续支付。已扣款请刷新详情，切勿重复支付。发货后可查看物流公司和运单号。',
    link: '查看我的订单'
  },
  {
    id:'refund',title:'已付款的订单如何申请退款？',
    answer:'请在订单详情复制订单号，联系客服说明原因。微信订单尚未发货时，商家核实后可办理含运费的整单原路退款。请在订单详情查看进度，到账时间以原支付渠道为准。已发货或需要部分退款，请联系客服协商处理。'
  },
  {
    id: 'orders', title: '怎样查找、取消订单或再次选购？',
    answer: '在「全部订单」用礼盒名称或订单号搜索。待付款订单可取消，已完成或已取消的订单可点「再买一单」。礼盒会按原数量加入购物车，价格按当前商品计算。',
    link: '打开全部订单'
  },
  {
    id: 'profile', title: '换手机后能找回原来的订单吗？',
    answer: '使用同一个微信账号登录后，可查看该账号的订单、地址与商城资料。购物车仅保存在当前设备，请在换机前确认需要的礼盒。'
  }
]

Page({
  data: {
    questions,
    expanded: '',
    canContact: false,
    failed: false
  },
  onLoad() {
    this.setData({ canContact: wx.canIUse('button.open-type.contact') })
  },
  toggle(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id
    this.setData({ expanded: this.data.expanded === id ? '' : id })
  },
  follow(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id
    const fail = () => notifyError(null, '暂时无法打开页面，请重试')
    if (id === 'gifts') wx.switchTab({ url: '/pages/gifts/index', fail })
    if (id !== 'gifts' && !requireLogin(id==='address'?'address':'orders')) return
    if (id === 'address') wx.navigateTo({ url: '/pages/address/index', fail })
    if (id === 'progress' || id === 'orders' || id === 'timeout') openOrders()
  },
  contactFailed() {
    this.setData({ failed: true })
  }
})

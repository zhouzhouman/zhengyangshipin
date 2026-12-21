import { getUserInfo, getProducts } from '../../api/index'
import { session, logout, requireLogin } from '../../api/client'
import { orderIcons, serviceIcons } from '../../config/assets'
import { isStatus, orderStatuses } from '../../services/orders'
import { avatarFor, avatarImage, defaultUser } from '../../services/profile'
import { syncCartBadge } from '../../utils/cart-feedback'
import { notifyError } from '../../utils/feedback'
import { openOrders } from '../../utils/order-view'

const services = [
  { id: 'addresses', title: '收货地址', icon: serviceIcons.addresses, url: '/pages/address/index' },
  { id: 'support', title: '联系客服', icon: serviceIcons.support, url: '/pages/me/support' },
  { id: 'agreement', title: '用户协议', icon: serviceIcons.agreement, url: '/pages/me/policy?doc=agreement' },
  { id: 'privacy', title: '隐私政策', icon: serviceIcons.privacy, url: '/pages/me/policy?doc=privacy' }
]

Page({
  data: {
    nickname: '新春礼客',
    logged: false,
    admin: false,
    avatar: avatarFor(defaultUser.avatarId),
    avatarSrc: '',
    profileError: false,
    counts: orderStatuses.map(status => ({ status, icon: orderIcons[status], count: 0 })),
    orderError: false,
    addressHint: '管理地址',
    services,
    missing: {} as Record<string, boolean>
  },
  onShow() {
    getProducts().then(() => syncCartBadge()).catch(() => {})
    this.loadUser()
  },
  guest() {
    this.setData({
      logged: false, nickname:'新春礼客', avatar:avatarFor(defaultUser.avatarId),avatarSrc:'',
      profileError:false, admin:false, orderError:false, addressHint:'管理地址',
      counts:orderStatuses.map(status => ({status,icon:orderIcons[status],count:0}))
    })
  },
  async loadUser() {
    try {
      const current=session()
      if (!current) return this.guest()
      const user = await getUserInfo(true)
      if (session()!==current) return
      this.setData({
        nickname:user.nickname,avatar:avatarFor(user.avatarId),logged:true,admin:user.admin,
        avatarSrc:avatarImage(user.avatarData),
        profileError:false,orderError:false,
        addressHint:user.addressCount ? '已保存 ' + user.addressCount + ' 个' : '添加地址',
        counts:user.counts.map(row => ({...row,icon:orderIcons[row.status]}))
      })
    } catch {
      this.guest()
      try {
        if (session()) this.setData({profileError:true,orderError:true})
      } catch { this.setData({profileError:true,orderError:true}) }
    }
  },
  signOut() {
    wx.showModal({
      title:'退出当前账号？', content:'购物车会保留在本机，订单和地址可重新登录后查看。',
      confirmText:'退出',confirmColor:'#85191c',
      success:async result => {
        if (!result.confirm) return
        try { await logout() }
        catch { notifyError(null,'未能连接服务器，已尝试清除本机登录') }
        this.guest()
      }
    })
  },
  manage() {
    if (requireLogin('admin')) wx.navigateTo({url:'/pages/admin/index'})
  },
  missingIcon(e: WechatMiniprogram.CustomEvent) {
    const id = e.currentTarget.dataset.id
    if (isStatus(id) || services.some(row => row.id === id)) {
      this.setData({ missing: { ...this.data.missing, [id]: true } })
    }
  },
  orders(e: WechatMiniprogram.TouchEvent) {
    const status = e.currentTarget.dataset.status
    if (!requireLogin('orders',isStatus(status)?status:'')) return
    openOrders(isStatus(status) ? status : undefined)
  },
  open(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id
    if (id==='profile' && this.data.profileError && session()) return this.loadUser()
    if ((id==='profile' || id==='addresses') && !requireLogin(id==='addresses'?'address':'profile')) return
    const url = id === 'profile' ? '/pages/me/profile' : services.find(row => row.id === id)?.url
    if (url) wx.navigateTo({ url, fail: () => notifyError(null, '暂时无法打开页面，请重试') })
  },
  shop() { wx.switchTab({ url: '/pages/gifts/index' }) }
})

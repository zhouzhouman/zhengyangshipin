import { getAddresses, updateAddress } from '../../api/index'
import { AddressForm } from '../../services/address'
import { userMessage } from '../../utils/feedback'

Page({
  data: {
    id: '',
    use: 0,
    form: { name: '', phone: '', region: [], detail: '', isDefault: false } as AddressForm,
    lockedDefault: false,
    ready: false,
    saving: false,
    error: '',
    warning: ''
  },
  onLoad(query) {
    this.setData({ id: query.id || '', use: query.use === '2' ? 2 : query.use === '1' ? 1 : 0 })
    if (query.id) wx.setNavigationBarTitle({ title: '编辑收货地址' })
    this.load()
  },
  async load() {
    try {
      const items = await getAddresses()
      const item = items.find(a => a.id === this.data.id)
      if (this.data.id && !item) throw new RangeError('该地址已删除，请返回重新选择')
      const lockedDefault = !items.length || !!item?.isDefault
      const form = item || { ...this.data.form, isDefault: lockedDefault }
      this.setData({ form, lockedDefault, ready: true, error: '' })
    } catch (error) {
      this.setData({ error: userMessage(error, '地址加载失败，请重试') })
    }
  },
  input(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const field = e.currentTarget.dataset.field
    if (field === 'name' || field === 'phone' || field === 'detail') {
      this.setData({ ['form.' + field]: e.detail.value, warning: '' })
    }
  },
  regionChanged(e: WechatMiniprogram.CustomEvent<{ value: string[] }>) {
    this.setData({ 'form.region': e.detail.value, warning: '' })
  },
  toggleDefault(e: WechatMiniprogram.SwitchChange) {
    if (!this.data.lockedDefault) this.setData({ 'form.isDefault': e.detail.value })
  },
  async save() {
    const { id, form, saving, ready, use } = this.data
    if (!ready || saving) return
    this.setData({ saving: true, warning: '' })
    try {
      const saved = await updateAddress(form, id || undefined)
      if (use) this.getOpenerEventChannel?.()?.emit?.('chosen', saved.id)
      wx.navigateBack({
        delta: use || 1,
        fail: () => wx.redirectTo({ url: '/pages/address/index' })
      })
    } catch (error) {
      this.setData({ saving: false, warning: userMessage(error, '地址保存失败，请重试') })
    }
  }
})

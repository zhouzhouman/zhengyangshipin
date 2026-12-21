import { deleteAddress, getAddresses, setDefaultAddress } from '../../api/index'
import { Address } from '../../services/address'
import { notifyError, userMessage } from '../../utils/feedback'

Page({
  data: {
    selecting: false,
    selectedId: '',
    items: [] as Address[],
    busy: false,
    ready: false,
    error: ''
  },
  onLoad(query) {
    const selecting = query.select === '1'
    this.setData({ selecting, selectedId: query.selected || '' })
    if (selecting) wx.setNavigationBarTitle({ title: '选择收货地址' })
  },
  onShow() { this.load() },
  async load() {
    try {
      const items = await getAddresses()
      this.setData({ items, ready: true, error: '' })
    } catch (error) {
      this.setData({ error: userMessage(error, '地址加载失败，请重试') })
    }
  },
  choose(e: WechatMiniprogram.TouchEvent) {
    if (this.data.busy) return
    if (!this.data.selecting) {
      this.edit(e)
      return
    }
    this.getOpenerEventChannel?.()?.emit?.('chosen', e.currentTarget.dataset.id)
    wx.navigateBack()
  },
  edit(e: WechatMiniprogram.TouchEvent) {
    if (this.data.busy) return
    const id = e.currentTarget.dataset.id
    const query = id ? '?id=' + encodeURIComponent(id) : this.data.selecting ? '?use=2' : ''
    wx.navigateTo({
      url: '/pages/address/edit' + query,
      events: {
        chosen: (savedId: string) => this.getOpenerEventChannel?.()?.emit?.('chosen', savedId)
      },
      fail: () => notifyError(null, '暂时无法打开地址编辑页')
    })
  },
  async change(operation: () => Promise<Address[]>) {
    if (this.data.busy) return
    this.setData({ busy: true })
    try {
      this.setData({ items: await operation() })
    } catch (error) {
      notifyError(error, '地址更新失败，请重试')
    } finally {
      this.setData({ busy: false })
    }
  },
  makeDefault(e: WechatMiniprogram.TouchEvent) {
    this.change(() => setDefaultAddress(e.currentTarget.dataset.id))
  },
  remove(e: WechatMiniprogram.TouchEvent) {
    const item = this.data.items.find(a => a.id === e.currentTarget.dataset.id)
    if (!item || this.data.busy) return
    const promote = item.isDefault && this.data.items.length > 1
    wx.showModal({
      title: '删除收货地址？',
      content: '将删除“' + item.name + '”的地址。' + (promote ? '下一条地址将自动设为默认地址。' : ''),
      confirmText: '删除',
      confirmColor: '#85191c',
      success: result => {
        if (result.confirm) this.change(() => deleteAddress(item.id))
      }
    })
  }
})

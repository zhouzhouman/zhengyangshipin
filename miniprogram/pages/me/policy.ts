import { policies, PolicyId } from '../../config/policies'
import { notifyError } from '../../utils/feedback'

Page({
  data: {
    document: policies.agreement,
    other: 'privacy' as PolicyId,
    otherTitle: policies.privacy.title
  },
  onLoad(query) {
    const id = query.doc === 'privacy' ? 'privacy' : 'agreement'
    const other = id === 'privacy' ? 'agreement' : 'privacy'
    this.setData({ document: policies[id], other, otherTitle: policies[other].title })
    wx.setNavigationBarTitle({ title: policies[id].title })
  },
  switchDocument() {
    wx.redirectTo({
      url: '/pages/me/policy?doc=' + this.data.other,
      fail: () => notifyError(null, '暂时无法打开，请重试')
    })
  },
  support() {
    wx.navigateTo({
      url: '/pages/me/support',
      fail: () => notifyError(null, '暂时无法打开客服页面')
    })
  }
})

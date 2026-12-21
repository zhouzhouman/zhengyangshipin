// 保留初版分享路径，新增礼盒共用详情页。
export function openProduct(e: WechatMiniprogram.TouchEvent) {
  const { id } = e.currentTarget.dataset
  wx.navigateTo({
    url: '/pages/detail/' + (['zhen','ruyi','zun'].includes(id)?id:'index?id='+encodeURIComponent(id)),
    fail: () => wx.showToast({ title: '暂时无法打开礼盒详情', icon: 'none' })
  })
}

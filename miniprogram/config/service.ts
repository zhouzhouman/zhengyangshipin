// 填入已在微信公众平台配置的 HTTPS request 合法域名。不要在小程序填写密钥。
export const serviceOrigin: string = ''

export function serviceURL() {
  if (serviceOrigin) {
    if (!/^https:\/\/[a-zA-Z0-9.-]+$/.test(serviceOrigin)) throw new RangeError('商城服务地址配置有误')
    return serviceOrigin
  }
  if (wx.getDeviceInfo().platform === 'devtools') return 'http://127.0.0.1:8787'
  throw new RangeError('商家尚未开通线上服务')
}

// 只有明确选择 local 时才走旧的 HTTP / SQLite 服务。
export const backend: 'cloud' | 'local' = 'cloud'
// 运行 npm run cloud:configure -- 环境ID 后，与 springShop/project.json 一起更新。
export const cloudEnv: string = 'zhengyang-shop-d2g8todfz4c590f9c'
export function previewCatalogOnly() {
  return useCloud() && !cloudEnv && wx.getDeviceInfo().platform === 'devtools'
}
export const cloudFunction = 'springShop'
export function useCloud() { return backend === 'cloud' }
let ready = false
export function initCloud() {
  if (ready || !useCloud()) return
  if (!cloudEnv) throw new RangeError('尚未配置商城云环境，暂不能登录、下单或支付')
  if (!wx.cloud || typeof wx.cloud.init !== 'function') throw new RangeError('当前微信版本不支持云开发，请升级微信')
  wx.cloud.init({ env:cloudEnv, traceUser:false })
  ready = true
}

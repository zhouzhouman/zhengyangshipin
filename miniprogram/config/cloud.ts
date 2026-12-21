// 只有明确选择 local 时才走旧的 HTTP / SQLite 服务。
export const backend: 'cloud' | 'local' = 'cloud'
export const cloudEnv: string = 'test-d6gfcfkyu866578f2'
export const cloudFunction = 'springShop'
export function useCloud() { return backend === 'cloud' }
let ready = false
export function initCloud() {
  if (ready || !useCloud()) return
  if (!wx.cloud || typeof wx.cloud.init !== 'function') throw new RangeError('当前微信版本不支持云开发，请升级微信')
  wx.cloud.init({ ...(cloudEnv ? {env:cloudEnv} : {}), traceUser:false })
  ready = true
}

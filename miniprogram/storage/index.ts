const keys = {
  session: 'spring-gifts:session',
  cart: 'spring-gifts:cart'
} as const
type Key = keyof typeof keys
export class StorageError extends Error {}
export function readLocal(key: Key): unknown {
  try { return wx.getStorageSync(keys[key]) }
  catch { throw new StorageError('无法读取本地数据，请重试') }
}
export function writeLocal<T>(key: Key, value:T) {
  try { wx.setStorageSync(keys[key],value) }
  catch { throw new StorageError('保存失败，请检查存储空间') }
}

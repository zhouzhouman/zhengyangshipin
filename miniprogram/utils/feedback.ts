import { StorageError } from '../storage/index'

export function userMessage(error: unknown, fallback: string) {
  if (error instanceof RangeError || error instanceof StorageError) return error.message
  return fallback
}

export function notifyError(error: unknown, fallback: string) {
  wx.showToast({ title: userMessage(error, fallback), icon: 'none' })
}

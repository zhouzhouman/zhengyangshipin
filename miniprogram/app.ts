import { initCloud } from './config/cloud'

App({
  onLaunch() {
    try { initCloud() } catch { /* 请求时重试并向顾客显示错误。 */ }
  }
})

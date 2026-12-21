import { orderStatuses } from '../services/orders'

// 登录后直接返回发起操作的页面，不接受外部传入的跳转地址。
export function loginRoute(query: Record<string,string|undefined>) {
  if (query.source==='cart') return '/pages/checkout/index?source=cart'
  if (query.source==='direct' && query.id) {
    return '/pages/checkout/index?source=direct&id='+encodeURIComponent(query.id)+'&count='+Number(query.count)
  }
  if (query.target==='orders') {
    const status=orderStatuses.find(s=>s===query.status || encodeURIComponent(s)===query.status)
    return '/pages/orders/index'+(status?'?status='+encodeURIComponent(status):'')
  }
  if (query.target==='address' || query.target==='admin') return '/pages/'+query.target+'/index'
  return ''
}

export function finishLogin(redirect:string, saved=false) {
  const success=()=>{if (saved) wx.showToast({title:'资料已保存',icon:'success'})}
  const fail=()=>wx.switchTab({url:'/pages/me/index',success})
  if (redirect) wx.redirectTo({url:redirect,success,fail})
  else wx.navigateBack({success,fail})
}

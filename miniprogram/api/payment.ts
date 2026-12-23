import { request } from './client'
import { useCloud } from '../config/cloud'
import { OrderStatus } from '../services/orders'

type Payment = Pick<WechatMiniprogram.RequestPaymentOption,'timeStamp'|'nonceStr'|'package'|'paySign'|'signType'>
type Status = {status:OrderStatus,paid:boolean}
const active=new Set<string>()

// 微信客户端回调只决定提示方式。只有云端查到实付才展示成功。
export async function payForOrder(id:string) {
  if (!useCloud() || typeof wx.requestPayment!=='function') throw new RangeError('请在手机微信中支付')
  if (active.has(id)) throw new RangeError('正在支付，请稍候')
  active.add(id)
  try {
    const payment=await request<Payment>('preparePayment',{id})
    const result=await new Promise<'submitted'|'cancel'|'fail'>(resolve=>{
      wx.requestPayment({...payment,
        success:()=>resolve('submitted'),
        fail:e=>resolve(/cancel/i.test(e.errMsg)?'cancel':'fail')
      })
    })
    for (let i=0;i<(result==='submitted'?3:1);i++) {
      if (i) await new Promise(resolve=>setTimeout(resolve,800*i))
      const order=await request<Status>('paymentStatus',{id}).catch(()=>null)
      if (order?.paid) return '支付成功'
      if (order?.status==='已取消') return '订单已取消'
      if (order && result==='cancel') return '已取消支付，订单保留'
    }
    return '支付结果待核实，请刷新订单，勿重复付款'
  } finally { active.delete(id) }
}

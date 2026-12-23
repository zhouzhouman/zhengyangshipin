import { deleteOrder, reorder, updateOrder } from '../../api/index'
import { payForOrder } from '../../api/payment'
import { request } from '../../api/client'
import { useCloud } from '../../config/cloud'
import { openOrderDetail } from '../../utils/order-view'
import { isClosed, isStatus, OrderAction, OrderStatus } from '../../services/orders'
import { notifyError } from '../../utils/feedback'

type Command = OrderAction | 'again' | 'remove' | 'support'
const primary: Record<OrderStatus, Command> = {
  待付款: 'cancel', 待发货: 'support', 待收货: 'receive', 已完成: 'again', 已取消: 'again'
}
const prompts = {
  receive: { label:'确认收货', title:'确认已收到礼盒？', content:'请确认已签收并核对商品，确认后订单将完成。' },
  cancel: { label:'取消订单', title:'取消这笔订单？', content:'确认未付款后才会取消并释放库存。已发起微信支付的订单可能需要几分钟核对。' },
  again: { label:'再买一单', title:'将礼盒加入购物车？', content:'按原数量加入购物车，价格及库存以当前商品为准。' },
  remove: { label:'移除记录', title:'从我的订单移除？', content:'移除后无法在列表中查看，商家仍会保留必要的交易记录。' },
  support: { label:'联系客服', title:'', content:'' }
}
Component({
  properties: { orderId:String, status:String, detailed:Boolean, payable:Boolean, checking:Boolean },
  data: { busy:false, label:'', closed:false },
  observers: {
    status(status:string) {
      if (isStatus(status)) this.setData({ label: prompts[primary[status]].label, closed:isClosed(status) })
    }
  },
  methods: {
    async pay() {
      const {busy,payable,checking,orderId}=this.data
      if (busy || !payable || checking || !orderId) return
      this.setData({busy:true})
      try {
        const title=await payForOrder(orderId)
        wx.showToast({title,icon:'none',duration:2600})
      } catch (error) { notifyError(error,'请刷新核对支付结果') }
      finally {
        this.setData({busy:false})
        this.triggerEvent('updated')
      }
    },
    contact() { wx.navigateTo({url:'/pages/me/support'}) },
    request(e:WechatMiniprogram.TouchEvent) {
      const { busy,status,orderId }=this.data
      if (busy || this.data.checking || !isStatus(status) || !orderId) return
      const command = e.currentTarget.dataset.secondary ? 'remove' : primary[status]
      if (command==='receive' && useCloud() && !this.data.detailed) return openOrderDetail(orderId)
      if (command==='support') { wx.navigateTo({url:'/pages/me/support'}); return }
      const prompt=prompts[command]
      this.setData({busy:true})
      wx.showModal({
        title:prompt.title,content:prompt.content,confirmColor:'#85191c',cancelText:'返回',
        confirmText:command==='again'?'加入':prompt.label,
        success: result => {
          if (result.confirm) this.execute(orderId,command)
          else this.setData({busy:false})
        },
        fail:()=>this.setData({busy:false})
      })
    },
    async execute(id:string,command:Exclude<Command,'support'>) {
      try {
        if (command==='again') {
          await reorder(id)
          wx.switchTab({url:'/pages/cart/index'})
        } else if (command==='remove') {
          await deleteOrder(id)
          this.triggerEvent('removed')
        } else {
          if (command==='receive' && useCloud()) {
            const info=await request<{local?:boolean,transactionId?:string}>('receiptInfo',{id})
            if (!info.local) {
              const client=wx as typeof wx & {openBusinessView?:(config:{
                businessType:string,extraData:{transaction_id:string},fail:()=>void
              })=>void}
              if (!client.openBusinessView || !info.transactionId) throw new RangeError('请升级微信后确认收货')
              client.openBusinessView({businessType:'weappOrderConfirm',extraData:{transaction_id:info.transactionId},
                fail:()=>notifyError(null,'未打开微信确认收货，请稍后重试')})
              // 返回时详情页 onShow 重新向服务端核对，不能凭客户端回调确认收货。
              return
            }
          }
          const order=await updateOrder(id,command)
          this.triggerEvent('updated')
          wx.showToast({ title:order.paymentClosing?'正在核对支付，稍后刷新':'订单'+order.status,icon:'none' })
        }
      } catch (error) {
        notifyError(error,'操作失败，请刷新重试')
        this.triggerEvent('updated')
      } finally { this.setData({busy:false}) }
    }
  }
})

import { getUserInfo, Catalog, Counts, OrderList } from '../../api/index'
import { request } from '../../api/client'
import { Product } from '../../data/products'
import { Order } from '../../services/orders'
import { orderCard, orderView } from '../../utils/order-view'
import { userMessage } from '../../utils/feedback'
import { cover } from '../../config/assets'
import { useCloud } from '../../config/cloud'

type Overview = Catalog & { counts: Counts[], members: number }
type Stats = {
  totals:{created:number,paid:number,amount:number,boxes:number,shipping:number,average:number,gifts:number,refunded?:number,refunds?:number}
  trend:{date:string,amount:number,paid:number,created:number}[]
  ranking:{name:string,id:string,boxes:number,amount:number}[]
}
type AdminOrder = Order & { reference?:string }
type FormData = Record<string,string|boolean>
function showProduct(p:Product) {
  return {...p,amount:price(p.price),available:p.stock===null?'':String(p.stock),photoUrl:cover(p.id,p.photo),lines:p.items.join('\n')}
}
type ProductView = ReturnType<typeof showProduct>
function showStats(data:Stats) {
  const t=data.totals,max=Math.max(1,...data.trend.map(d=>d.amount))
  return {
    ...t,total:price(t.amount),shipping:price(t.shipping),average:price(t.average),returned:price(t.refunded||0),
    trend:data.trend.slice().reverse().map(d=>({...d,day:d.date.slice(5),value:price(d.amount),pct:Math.round(d.amount/max*100)})),
    ranking:data.ranking.map(r=>({...r,value:price(r.amount)}))
  }
}
function photoData(filePath:string):Promise<string> {
  return new Promise((resolve,reject)=>wx.getFileSystemManager().readFile({
    filePath,encoding:'base64',success:r=>resolve(String(r.data)),fail:()=>reject(new RangeError('封面读取失败，请重新选择'))
  }))
}
type Operation = 'archive' | 'restore' | 'timers' | 'startTimer' | 'bind' | 'fee' | 'product' | 'cancel' | 'freight' | 'receipt' | 'ship'
const messages:Record<Operation,string> = {
  archive:'将礼盒移入回收站？不会影响已经提交的订单。',
  restore:'将礼盒恢复为下架状态？',
  timers:'新的时限仅适用于之后开始的计时。请预留充足的人工核账时间。',
  startTimer:'按当前时限启用倒计时？超时将自动取消。',
  bind:'将此微信绑定为商家管理员，可查看顾客订单及收货信息。请确认你是店主本人。',
  fee:'修改每单配送费用，仅对新订单生效。',
  product:'保存后商品价格、上下架状态和库存立即生效。',
  cancel:'确认取消这笔待付款订单并释放库存？',
  freight:'确认该笔订单的配送费用？请先与顾客核对。',
  receipt:'请确认款项已实际到账并核对流水。登记只会更新订单状态，不会向顾客扣款。',
  ship:'确认包裹已交运、运单号无误？微信订单将同步发货信息，微信可能通知顾客。'
}
const price = (n:number|null) => n===null ? '' : (n/100).toFixed(2)
function fen(value:string|boolean,optional=false) {
  const s=String(value).trim()
  if (!s && optional) return null
  if (!/^\d+(\.\d{1,2})?$/.test(s)) throw new RangeError('请填写金额，最多两位小数')
  return Math.round(Number(s)*100)
}
Page({
  picking:false,
  data: {
    editor:null as ProductView|null, chosenPhoto:'', days:7, periods:[1,7,30,90],
    stats:null as ReturnType<typeof showStats>|null, payMinutes:1440, freightMinutes:2880,
    ready:false, permitted:false, busy:false, error:'', panel:'orders',
    members:0, counts:[] as Counts[], status:'全部', keyword:'', more:false,
    products:[] as ProductView[], fee:'', cloud:useCloud(), suggestedFee:'',
    rows:[] as ReturnType<typeof orderCard>[],
    detail:null as (ReturnType<typeof orderView> & {reference:string}) | null
  },
  onShow() {
    if (this.picking) { this.picking=false; return }
    this.load()
  },
  onHide() { if (!this.picking) this.setData({detail:null,ready:false}) },
  async onPullDownRefresh() {
    if (this.data.editor) { wx.stopPullDownRefresh(); return }
    try { await this.load() } finally { wx.stopPullDownRefresh() }
  },
  async load() {
    this.setData({error:'',ready:false,detail:null,editor:null,chosenPhoto:'',stats:null})
    try {
      const user=await getUserInfo()
      if (!user.admin) {
        this.setData({permitted:false,ready:true,rows:[],products:[],counts:[]})
        return
      }
      const info=await request<Overview>('adminOverview')
      this.setData({
        permitted:true, members:info.members, counts:info.counts, fee:price(info.fee),
        payMinutes:info.payMinutes,freightMinutes:info.freightMinutes,
        products:info.products.map(showProduct)
      })
      if (this.data.panel==='orders') await this.list(false)
      if (this.data.panel==='stats') await this.loadStats(this.data.days)
      this.setData({ready:true})
    } catch (error) {
      this.setData({error:userMessage(error,'暂时无法读取店铺')})
    }
  },
  async loadStats(days:number) {
    const stats=showStats(await request<Stats>('adminStats',{days}))
    this.setData({days,stats})
  },
  period(e:WechatMiniprogram.TouchEvent) {
    this.run(()=>this.loadStats(Number(e.currentTarget.dataset.days)))
  },
  editProduct(e:WechatMiniprogram.TouchEvent) {
    const id=e.currentTarget.dataset.id
    const editor=id?this.data.products.find(p=>p.id===id):{
      id:'',name:'',description:'',introduction:'',amount:'',price:0,available:'',stock:null,
      listed:true,revision:0,items:[],photoUrl:'',lines:''
    }
    this.setData({editor:editor||null,chosenPhoto:''})
    wx.pageScrollTo({scrollTop:0,duration:0})
  },
  closeEditor() { this.setData({editor:null,chosenPhoto:''}) },
  choosePhoto() {
    this.picking=true
    wx.chooseMedia({
      count:1,mediaType:['image'],sizeType:['compressed'],sourceType:['album','camera'],
      success:r=>{
        const file=r.tempFiles[0]
        if (file.size>5*1024*1024) wx.showToast({title:'图片请小于 5 MB',icon:'none'})
        else this.setData({chosenPhoto:file.tempFilePath})
      },
      fail:r=>{if (!r.errMsg.includes('cancel')) wx.showToast({title:'选图失败，请重试',icon:'none'})},
      complete:()=>{setTimeout(()=>{this.picking=false},500)}
    })
  },
  async list(append:boolean) {
    const {status,keyword,rows}=this.data
    const result=await request<OrderList>('adminOrders',{status,keyword:keyword.trim(),offset:append?rows.length:0})
    const fresh=result.items.map(orderCard)
    this.setData({rows:append?rows.concat(fresh):fresh,more:result.more})
  },
  async run(action:()=>Promise<void>) {
    if (this.data.busy) return
    this.setData({busy:true})
    try { await action() }
    catch (error) {
      wx.showModal({title:'操作未完成',content:userMessage(error,'请刷新后重试'),showCancel:false,confirmColor:'#85191c'})
    } finally { this.setData({busy:false}) }
  },
  switchPanel(e:WechatMiniprogram.TouchEvent) {
    if (this.data.busy) return
    this.setData({panel:e.currentTarget.dataset.panel})
    this.load()
  },
  filter(e:WechatMiniprogram.TouchEvent) {
    if (this.data.busy) return
    this.setData({status:e.currentTarget.dataset.status,keyword:''})
    this.run(()=>this.list(false))
  },
  search(e:WechatMiniprogram.Input) {
    this.setData({keyword:e.detail.value})
  },
  query() { this.run(()=>this.list(false)) },
  more() { this.run(()=>this.list(true)) },
  view(e:WechatMiniprogram.TouchEvent) {
    this.run(async()=>{
      const order=await request<AdminOrder>('adminDetail',{id:e.currentTarget.dataset.id})
      this.setData({detail:{...orderView(order),reference:order.reference || ''},suggestedFee:''})
      wx.pageScrollTo({scrollTop:0,duration:0})
    })
  },
  estimateFreight(e:WechatMiniprogram.CustomEvent<{value:FormData}>) {
    const id=this.data.detail?.id
    if (!id) return
    this.run(async()=>{
      const {fee}=await request<{fee:number}>('adminFreightQuote',{id,extraKg:String(e.detail.value.extraKg).trim()})
      if (this.data.detail?.id===id) {
        this.setData({suggestedFee:price(fee)})
        wx.showToast({title:'已填入参考运费，请核对',icon:'none'})
      }
    })
  },
  syncShipping() {
    const id=this.data.detail?.id
    if (!id) return
    this.run(async()=>{
      await request('adminSyncShipping',{id})
      const order=await request<AdminOrder>('adminDetail',{id})
      if (this.data.detail?.id===id) this.setData({detail:{...orderView(order),reference:order.reference||''}})
    })
  },
  submit(e:WechatMiniprogram.CustomEvent<{value:FormData}>) {
    const op=e.currentTarget.dataset.op as Operation
    const key=e.currentTarget.dataset.id
    const values=e.detail.value
    const id=this.data.detail?.id
    if (this.data.busy || !messages[op]) return
    wx.showModal({
      title:'请确认',content:op==='freight'?'确认本单运费 ¥'+values.fee+'？核定后顾客可按新总额付款。':messages[op],confirmColor:'#85191c',
      success:result=>{
        if (!result.confirm) return
        this.run(async()=>{
          if (op==='bind') await request('bind',{code:values.code})
          else if (op==='fee') await request('adminFee',{fee:fen(values.fee,true)})
          else if (op==='timers') await request('adminTimers',{payMinutes:Number(values.payMinutes),freightMinutes:Number(values.freightMinutes)})
          else if (op==='archive'||op==='restore') {
            const p=this.data.products.find(p=>p.id===key)
            if (!p) throw new RangeError('请刷新礼盒')
            await request(op==='archive'?'adminArchive':'adminRestore',{id:key,revision:p.revision})
          } else if (op==='product') {
            const product=this.data.editor
            if (!product) throw new RangeError('请刷新礼盒')
            const stock=String(values.stock).trim()
            if (stock && !/^\d+$/.test(stock)) throw new RangeError('库存请填写非负整数')
            const photo=this.data.chosenPhoto
            const body=photo?await photoData(photo):''
            const photoParts:string[]=[]
            if (body && useCloud()) {
              for (let pos=0;pos<body.length;pos+=262144) {
                photoParts.push(await request<string>('adminPhoto',{body:body.slice(pos,pos+262144),index:photoParts.length}))
              }
            }
            await request(product.id?'adminProduct':'adminAddProduct',{
              id:product.id,revision:product.revision,price:fen(values.price),
              stock:stock===''?null:Number(stock),listed:values.listed===true,
              netGrams:this.data.cloud?(values.netGrams?Number(values.netGrams):null):undefined,
              name:values.name,description:values.description,introduction:values.introduction,
              items:String(values.items).split(/\r?\n/).map(s=>s.trim()).filter(Boolean),
              photoParts:photoParts.length?photoParts:undefined,photoData:useCloud()?'':body
            })
          } else {
            await request('adminUpdate',{
              id,action:op,fee:op==='freight'?fen(values.fee):undefined,
              amount:op==='receipt'?fen(values.amount):undefined,verified:values.verified===true,
              reference:values.reference,carrier:values.carrier,tracking:values.tracking
            })
          }
          await this.load()
          wx.showToast({title:'已保存',icon:'success'})
        })
      }
    })
  }
})

// 区域运费根据结算地址由云端计算，null 不能视为零元。
export const shipping: { feeFen: number | null, payMinutes:number, freightMinutes:number, wechatPay:boolean, regional:boolean } = {
  feeFen:null, payMinutes:0, freightMinutes:0, wechatPay:false, regional:false
}

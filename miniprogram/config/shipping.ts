// 每单固定运费，单位为分。null 表示尚未确定，不能视为零元。
export const shipping: { feeFen: number | null, payMinutes:number, freightMinutes:number, wechatPay:boolean } = {
  feeFen:null, payMinutes:0, freightMinutes:0, wechatPay:false
}

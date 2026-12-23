'use strict'
const ExcelJS=require('exceljs')
const {localTime}=require('./reports.cjs')

async function orderWorkbook(orders) {
  const book=new ExcelJS.Workbook()
  book.creator='新春礼集'
  function sheet(name,fields) {
    const ws=book.addWorksheet(name,{views:[{state:'frozen',ySplit:1,xSplit:1,showGridLines:false}]})
    ws.columns=fields.map(([header,width])=>({header,width}))
    ws.autoFilter={from:{row:1,column:1},to:{row:1,column:fields.length}}
    const header=ws.getRow(1)
    header.height=26
    header.eachCell(cell=>{
      cell.font={bold:true,color:{argb:'FFFFE8BE'}}
      cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF78181C'}}
      cell.alignment={vertical:'middle',horizontal:'center'}
    })
    return values=>{
      // ExcelJS preserves string cell types, including leading zeros and user text starting with "=".
      const row=ws.addRow(values.map(v=>typeof v==='string'?v.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,''):v))
      const heights=values.map((value,i)=>{
        if (typeof value!=='string') return 1
        return value.split('\n').reduce((total,line)=>{
          const units=line.replace(/[^\x00-\x7f]/g,'XX').length
          return total+Math.max(1,Math.ceil(units/(fields[i][1]-2)))
        },0)
      })
      row.height=Math.min(400,Math.max(32,Math.max(...heights)*17+6))
      row.eachCell((cell,i)=>{
        cell.alignment={vertical:'middle',wrapText:true}
        if (fields[i-1][2]) cell.numFmt='#,##0.00'
        if (row.number%2===0) cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFFFF6EA'}}
      })
    }
  }
  const id=['订单号',26]
  const summary=sheet('订单汇总',[id,['下单时间',22],['状态',16],['礼盒明细',42],['盒数',8],['商品金额（元）',18,true],
    ['运费（元）',14,true],['订单总额（元）',18,true],['收款时间',22],['到账流水',26],['收货人',16],['电话',18],
    ['省',14],['市',14],['区县',16],['详细地址',42],['买家备注',32],['物流公司',16],['物流单号',28],
    ['赠礼样式',16],['祝福语',40],['署名',18],['包裹隐藏价格',18],['期望发货日',16],['处理期限',22],['取消原因',18],
    ['微信发货状态',30],['退款状态',22],['已退款（元）',16,true],['微信退款流水',32],['退款核实时间',22],['净收款（元）',16,true],['微信收款复核',22]])
  const lines=sheet('商品明细',[id,['礼盒编号',22],['名称',32],['单价（元）',16,true],['数量',9],['小计（元）',16,true],['状态',16]])
  const batch=sheet('批量发货',[id,['物流公司',20],['物流单号',30],['收货人',18],['期望发货日',16],['赠礼样式',16],['包裹隐藏价格',18]])
  for (const o of orders) {
    const a=o.address,g=o.gift
    const status=o.refund?.label||(o.status==='待付款'&&o.fee===null?'待确认运费':o.status)
    const refunded=o.refund?.state==='success'?o.refund.amount:0
    const hidden=g?(g.hidePrice?'是':'否'):''
    const paid=o.history.find(e=>e.status==='待发货')?.at
    summary([o.id,localTime(o.createdAt),status,o.items.map(p=>p.name+' × '+p.count).join('、'),o.count,o.goods/100,
      o.fee===null?'待确认':o.fee/100,o.total===null?'待确认':o.total/100,localTime(paid),o.reference||'',a.name,a.phone,
      ...a.region,a.detail,o.remark,o.logistics?.carrier||'',o.logistics?.tracking||'',g?.style||'',g?.message||'',
      g?.sender||'',hidden,g?.shipDate||'',localTime(o.expiresAt),o.cancelReason||'',
      o.wechatShipping?.label||'',o.refund?.label||'',refunded/100,o.refundReference||'',localTime(o.refundedAt),
      paid?(o.total-refunded)/100:0,o.reconciliation?.label||''])
    for (const p of o.items) lines([o.id,p.id,p.name,p.price/100,p.count,p.lineAmount/100,status])
    if (o.status==='待发货'&&!o.refund) batch([o.id,'','',a.name,g?.shipDate||'',g?.style||'',hidden])
  }
  book.getWorksheet('批量发货').getColumn(3).numFmt='@'
  return book.xlsx.writeBuffer()
}
module.exports={orderWorkbook}

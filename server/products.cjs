'use strict'
const {token,digest,check}=require('./db.cjs')
const sharp=require('sharp')

async function preparePhoto(data) {
  if (data===undefined || data==='') return null
  check(typeof data==='string' && /^[a-zA-Z0-9+/]+={0,2}$/.test(data),'图片格式错误')
  const bytes=Buffer.from(data,'base64')
  check(bytes.length<=5*1024*1024,'封面图请控制在 5 MB 以内')
  try {
    const image=sharp(bytes,{limitInputPixels:32000000,failOn:'error'})
    const meta=await image.metadata()
    if (['jpeg','png','webp'].includes(meta.format) && !meta.pages) {
      return await image.rotate().resize(1440,1440,{fit:'inside',withoutEnlargement:true})
        .flatten({background:'#fffaf2'}).jpeg({quality:86}).toBuffer()
    }
  } catch { /* 不保存原始数据或元数据 */ }
  check(false,'请上传有效的 JPG、PNG 或 WebP 静态图片（最多 3200 万像素）')
}

function products(db,text,cents) {
  const {run,one,all,audit}=db
  function catalog(staff=false) {
    const rows=all('SELECT * FROM catalog'+(staff?'':' WHERE archived=0')+' ORDER BY archived,rowid')
    const settings=one('SELECT fee,payMinutes,freightMinutes FROM settings WHERE id=1')
    return {...settings,products:rows.map(({details,listed,archived,...row})=>({
      ...row,...JSON.parse(details),listed:!!listed,archived:!!archived
    }))}
  }
  function save(actor,method,input,photo) {
    const adding=method==='adminAddProduct'
    const id=adding?'g'+token(8):text(input.id,50,'礼盒编号')
    const old=adding?null:one('SELECT * FROM catalog WHERE id=?',id)
    if (!adding) {
      check(old && old.revision===input.revision,'商品资料或库存已变更，请刷新后重试',409)
      if (method==='adminArchive'||method==='adminRestore') {
        const archive=method==='adminArchive'
        check(!!old.archived!==archive,'商品状态已改变，请刷新',409)
        run('UPDATE catalog SET archived=?,listed=0,revision=revision+1 WHERE id=?',Number(archive),id)
        audit(actor.actor,method,id)
        return true
      }
      check(!old.archived,'请先恢复礼盒',409)
    }
    const {stock,listed}=input
    const price=cents(input.price)
    check(typeof listed==='boolean','请选择上下架状态')
    check(stock===null || (Number.isSafeInteger(stock) && stock>=0 && stock<=9999999),'请填写正确的库存数量')
    const previous=old?JSON.parse(old.details):{}
    const field=(key,max,label)=>text(input[key]===undefined?previous[key]:input[key],max,label)
    const items=input.items===undefined?previous.items:input.items
    check(Array.isArray(items) && items.length>=1 && items.length<=50,'礼盒清单需填写 1 至 50 行')
    const intro=input.introduction===undefined?previous.introduction:input.introduction
    const introduction=typeof intro==='string'?intro.replace(/\r\n?/g,'\n').trim():''
    check(introduction && introduction.length<=500 && !/[\x00-\x09\x0b-\x1f\x7f]/.test(introduction),'请填写 1 至 500 字的详情介绍')
    const details={name:field('name',40,'商品名称'),description:field('description',80,'商品简介'),
      introduction,items:items.map(item=>text(item,100,'清单内容')),
      photo:previous.photo||''}
    if (photo) {
      details.photo=digest(photo)
      run('INSERT OR IGNORE INTO photos(hash,jpeg) VALUES (?,?)',details.photo,photo)
    }
    const args=[price,stock,Number(listed),JSON.stringify(details),id]
    if (adding) run('INSERT INTO catalog(price,stock,listed,details,id) VALUES(?,?,?,?,?)',...args)
    else run('UPDATE catalog SET price=?,stock=?,listed=?,details=?,revision=revision+1 WHERE id=?',...args)
    if (stock===null) run('DELETE FROM reservations WHERE productId=?',id)
    audit(actor.actor,method,id)
    return {id}
  }
  return {catalog,save}
}
module.exports={products,preparePhoto}

import { avatarPrefix } from '../services/profile'

// 重新绘制后仅上传小尺寸 JPEG，不上传微信临时路径或照片的原始元数据。
export async function prepareAvatar(path:string) {
  const canvas=await new Promise<WechatMiniprogram.Canvas>((resolve,reject)=>{
    wx.createSelectorQuery().select('#portraitCanvas').node(result=>{
      if (result?.node) resolve(result.node as WechatMiniprogram.Canvas)
      else reject(new RangeError('头像处理暂不可用，请重试'))
    }).exec()
  })
  const size=240
  canvas.width=size
  canvas.height=size
  const ctx=canvas.getContext('2d')
  const image=canvas.createImage()
  await new Promise<void>((resolve,reject)=>{
    image.onload=()=>resolve()
    image.onerror=()=>reject(new RangeError('头像读取失败，请换一张图片'))
    image.src=path
  })
  const side=Math.min(image.width,image.height)
  if (!side) throw new RangeError('头像读取失败，请重新选择')
  ctx.fillStyle='#fff'
  ctx.fillRect(0,0,size,size)
  ctx.drawImage(image,(image.width-side)/2,(image.height-side)/2,side,side,0,0,size,size)
  const result=canvas.toDataURL('image/jpeg',0.82)
  if (!result.startsWith(avatarPrefix) || result.length-avatarPrefix.length>128*1024) {
    throw new RangeError('头像处理失败，请重新选择')
  }
  return result
}

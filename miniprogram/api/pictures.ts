// 商品图片独立于订单和目录，按内容编号缓存，不向 setData 传入整张 base64。
const paths=new Map<string,string>()
const loading=new Map<string,Promise<void>>()
export function picturePath(ref:string) {return paths.get(ref)||''}

async function save(ref:string,read:(key:string)=>Promise<string>) {
  const keys=ref.slice(4).split('.')
  if (!keys.length || keys.length>27 || !keys.every(k=>/^i[a-f0-9]{30}$/.test(k))) return
  const fs=wx.getFileSystemManager()
  let hash=0
  for (let i=0;i<ref.length;i++) hash=(Math.imul(hash,31)+ref.charCodeAt(i))>>>0
  const id=[keys[0],keys[Math.floor(keys.length/2)],keys[keys.length-1],hash].join('-')
  const path=wx.env.USER_DATA_PATH+'/gift-'+id
  try {
    fs.accessSync(path)
    paths.set(ref,path)
    return
  } catch { /* 首次读取 */ }
  const chunks:string[]=[]
  for (let i=0;i<keys.length;i+=4) chunks.push(...await Promise.all(keys.slice(i,i+4).map(read)))
  const body=chunks.join('')
  try {
    fs.writeFileSync(path,body,'base64')
  } catch {
    // 只回收本功能自己的旧缓存，保留其他文件。
    const root=wx.env.USER_DATA_PATH
    for (const file of fs.readdirSync(root)) {
      if (/^gift-i[0-9a-f]{30}-i[0-9a-f]{30}-i[0-9a-f]{30}-[0-9]+$/.test(file) && !Array.from(paths.values()).includes(root+'/'+file)) {
        fs.unlinkSync(root+'/'+file)
      }
    }
    fs.writeFileSync(path,body,'base64')
  }
  paths.set(ref,path)
}

type Line={photo?:string}
type Payload={products?:Line[],items?:(Line&{items?:Line[]})[]}
export async function cachePictures(data:unknown,read:(key:string)=>Promise<string>) {
  const model=data as Payload
  const refs=new Set<string>()
  const add=(p:Line)=>{if (p?.photo?.startsWith('pic:')) refs.add(p.photo)}
  model?.products?.forEach(add)
  model?.items?.forEach(p=>{add(p);p.items?.forEach(add)})
  await Promise.all(Array.from(refs,ref=>{
    if (paths.has(ref)) return
    if (!loading.has(ref)) {
      const job=save(ref,read).catch(()=>{}).finally(()=>loading.delete(ref))
      loading.set(ref,job)
    }
    return loading.get(ref)
  }))
}

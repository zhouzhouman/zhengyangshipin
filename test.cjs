const assert = require('node:assert/strict')
const fs = require('node:fs')
const sharp = require('sharp')
const { wxmlToJs, wxssToJs } = require('miniprogram-compiler')
const app = require('./miniprogram/app.json')
require('./.build/config/cloud').backend='local'
const api = require('./.build/api')
const { cover } = require('./.build/config/assets')
const { subtotal } = require('./.build/services/purchase')
const cart = require('./.build/services/cart')
const cwd = process.cwd() + '/miniprogram'
// 小程序编译器在 Windows 上也要求用正斜杠标识页面路径。
const files=fs.readdirSync(cwd,{recursive:true}).map(file=>file.replaceAll('\\','/')).sort()
const sources=ext=>files.filter(file=>file.endsWith(ext)&&!file.includes('node_modules/'))
const render = new Function('global','window',wxmlToJs(cwd,{wxmlList:sources('.wxml'),wxsList:sources('.wxs')}))({}, {})
const tree = (path, data) => render(path+'.wxml')(data)
const tick = () => new Promise(resolve=>setImmediate(resolve))
const tap = id => ({currentTarget:{dataset:{id}}})

function nodes(root, tag) {
  if (!root || typeof root !== 'object') return []
  return [...(root.tag === tag ? [root] : []), ...(root.children||[]).flatMap(n=>nodes(n,tag))]
}

function registration(path) {
  let config
  global.Page = global.Component = definition => { config = definition }
  require('./.build/'+path)
  assert(config, path)
  return config
}

function mount(spec, props = {}) {
  return {
    ...(spec.methods || spec),
    data: {...structuredClone(spec.data||{}), ...props},
    setData(patch) { Object.assign(this.data,patch) }
  }
}

async function main() {
  const db = require('./server/db.cjs').openDatabase(':memory:')
  const shop = require('./server/shop.cjs').makeShop(db)
  const getDeviceInfo = () => ({platform:'devtools'})
  const request = opts=>{
    assert.equal(opts.url,require('./.build/config/service').serviceURL()+'/api/catalog')
    opts.success({statusCode:200,data:{data:shop.catalog()}})
  }
  global.wx = {request,getDeviceInfo}
  const products = await api.getProducts()
  assert.deepEqual(products.map(p=>[p.id,p.name,p.price,p.items.length]),[
    ['zhen','春节臻选礼盒',18800,7],['ruyi','新春如意礼盒',28800,10],['zun','新春尊享礼盒',39800,10]
  ])
  const tabs = app.tabBar.list.map(t=>t.pagePath)
  assert.deepEqual(tabs,['pages/home/index','pages/gifts/index','pages/cart/index','pages/me/index'])
  assert.deepEqual(app.pages,[...tabs,...products.map(p=>'pages/detail/'+p.id),'pages/detail/index',
    'pages/checkout/index','pages/address/index','pages/address/edit','pages/orders/index','pages/orders/detail',
    'pages/me/profile','pages/me/support','pages/me/policy','pages/login/index','pages/admin/index'])
  for (const path of app.pages) {
    const config = require('./miniprogram/'+path+'.json')
    assert(fs.existsSync('.build/'+path+'.js'))
    for(const value of Object.values(config.usingComponents||{})) {
      assert(fs.existsSync(cwd+value+'.wxml'))
    }
  }
  for (const path of app.tabBar.list.flatMap(t=>['/'+t.iconPath,'/'+t.selectedIconPath])) {
    const meta = await sharp(cwd+path).metadata()
    assert(meta.width && meta.width===meta.height)
  }
  const photos = new Set()
  for (const p of products) {
    const file = cwd+cover(p.id)
    const meta = await sharp(file).metadata()
    assert(meta.width >= 400 && Math.abs(meta.width/meta.height - 1.52) < 0.05, p.name)
    photos.add(fs.readFileSync(file).toString('base64'))
  }
  assert.equal(photos.size,3)
  assert(wxssToJs(cwd,{wxssList:sources('.wxss')}))
  const edit=tree('pages/me/profile',{ready:true,cloud:true,avatars:[],avatar:{id:'fortune'}})
  assert(nodes(edit,'wx-button').some(b=>b.attr.openType==='chooseAvatar' && b.attr.bindchooseavatar==='chooseAvatar'))
  assert(nodes(edit,'wx-input').some(i=>i.attr.type==='nickname' && i.attr.name==='nickname'))
  assert(nodes(edit,'wx-form').some(f=>f.attr.bindsubmit==='save'))
  assert(nodes(edit,'wx-button').some(b=>b.attr.formType==='submit'))
  const initial=tree('pages/login/index',{choose:true})
  assert(nodes(initial,'wx-button').some(b=>b.attr.openType==='chooseAvatar'))
  assert(nodes(initial,'wx-input').some(i=>i.attr.type==='nickname' && i.attr.name==='nickname'))
  assert(nodes(initial,'wx-form').some(f=>f.attr.bindsubmit==='enter'))
  const returning=tree('pages/login/index',{choose:false})
  assert(!nodes(returning,'wx-button').some(b=>b.attr.openType==='chooseAvatar'))
  assert(!nodes(returning,'wx-input').length)
  assert(nodes(returning,'wx-button').some(b=>b.attr.formType==='submit'))
  console.log('PASS TypeScript, WXML, WXSS,',app.pages.length,'routes, 8 icons and 3 distinct photos')

  let badge, target, route, tab, stored = '', toast
  global.wx = {
    request,getDeviceInfo,
    setTabBarBadge: o=>{ assert.equal(o.index,2); badge=o.text },
    removeTabBarBadge: o=>{ assert.equal(o.index,2); badge='' },
    showToast: o=>{ toast=o.title },
    getStorageSync: key=>{ if(key==='spring-gifts:session') return ''; assert.equal(key,'spring-gifts:cart'); return structuredClone(stored) },
    setStorageSync: (key,v)=>{ assert.equal(key,'spring-gifts:cart'); stored=structuredClone(v) },
    getMenuButtonBoundingClientRect: ()=>({top:44,height:32}),
    pageScrollTo: o=>target=o, navigateTo: o=>route=o.url, switchTab: o=>tab=o.url
  }
  const home = mount(registration('pages/home'))
  const listSpec = registration('components/gift-list')
  const vm = mount(listSpec)
  const detailSpec = registration('components/product-detail')
  const stepperSpec = registration('components/quantity-stepper')
  const page = () => JSON.stringify(tree('pages/home/index',home.data))
  const list = () => JSON.stringify(tree('components/gift-list/index',vm.data))
  await home.onLoad()
  await home.showSlides()
  home.shop()
  assert.equal(target.selector,'#selection')
  assert.equal(target.offsetTop,-82)
  await vm.refresh()
  assert.deepEqual(vm.data.cards.map(c=>c.amount),['188','288','398'])
  assert(page().includes('立即选购') && page().includes('wx-swiper'))
  assert(list().includes('"catchtap":"addGift"') && list().includes('"bindtap":"openGift"'))
  assert.equal(home.data.slides.length,3)
  let total = 0
  for (const p of products) {
    const path = 'pages/detail/'+p.id
    assert(page().includes(p.name) && page().includes(cover(p.id)))
    assert(list().includes(p.name) && list().includes(cover(p.id)))
    for (const entry of [home,vm]) {
      route = ''
      entry.openGift(tap(p.id))
      assert.equal(route,'/'+path)
    }
    home.onHide()
    assert.equal(home.data.playing,false)
    registration(path)
    const wrapper = nodes(tree(path,{}),'wx-product-detail')[0]
    assert.equal(wrapper.attr.giftId,p.id)
    const detail = mount(detailSpec,wrapper.attr)
    const content = () => tree('components/product-detail/index',detail.data)
    const screen = () => JSON.stringify(content())
    assert(screen().includes('正在加载'))
    detailSpec.lifetimes.attached.call(detail)
    await tick()
    assert.equal(detail.data.product.id,p.id)
    assert.equal(detail.data.amount,String(p.price/100))
    assert(screen().includes(p.name) && screen().includes(cover(p.id)))
    assert(screen().includes(p.introduction) && screen().includes('加入购物车') && screen().includes('立即购买'))
    assert.deepEqual(detail.data.product.lines.map(l=>[l.brand,l.name].filter(Boolean).join('：')),p.items)
    for(const line of detail.data.product.lines) assert(screen().includes(line.name))
    detail.enlarge()
    assert(screen().includes('wx-movable-view'))
    detail.shrink()
    assert(!screen().includes('wx-movable-view'))

    function step(delta) {
      const control = nodes(content(),'wx-quantity-stepper').at(-1)
      assert.equal(control.attr.value,detail.data.count)
      const stepper = mount(stepperSpec,control.attr)
      stepper.triggerEvent = (name,detailEvent) => detail[control.attr['bind:'+name]]({detail:detailEvent})
      const buttons = nodes(tree('components/quantity-stepper/index',stepper.data),'wx-button')
      assert.equal(buttons[0].attr.disabled,detail.data.count===1)
      const action = buttons[delta===1 ? 1 : 0].attr
      stepper[action.bindtap]({currentTarget:{dataset:{delta:action['data-delta']}}})
    }
    step(-1)
    assert.equal(detail.data.count,1)
    step(1)
    assert.equal(detail.data.count,2)
    assert.equal(detail.data.amount,String(2*p.price/100))
    detail.buyNow()
    assert.equal(route,'/pages/login/index?source=direct&id='+p.id+'&count=2')
    step(1)
    assert.equal(detail.data.amount,String(3*p.price/100))
    assert(nodes(content(),'wx-quantity-stepper').every(n=>n.attr.value===3))
    step(-1)
    assert.equal(cart.quantity(p.id),0)
    detail.addGift()
    total += 2
    assert.equal(detail.data.badge,String(total))
    assert.equal(cart.quantity(p.id),2)
    detail.openCart()
    assert.equal(tab,'/pages/cart/index')
    home.onShow()
    assert.equal(home.data.playing,true)
    listSpec.pageLifetimes.show.call(vm)
    await tick()
    assert.equal(badge,String(total))
    assert.equal(cart.quantity(p.id),2)
    detail.failed()
    detail.enlarge()
    assert(!detail.data.zoomed && !screen().includes(cover(p.id)) && screen().includes(p.name))
    console.log('PASS',p.name,'route, image, contents, quantity, checkout entry, cart and return')
  }

  vm.addGift(tap('zhen'))
  const basket = mount(registration('pages/cart'))
  const cartScreen = () => JSON.stringify(tree('pages/cart/index',basket.data))
  basket.onShow(); await tick()
  assert.equal(badge,'7')
  assert.deepEqual(basket.data.cart.rows.map(c=>c.count),[3,2,2])
  assert(!cartScreen().includes('加入购物车'))
  basket.openGift(tap('ruyi'))
  assert.equal(route,'/pages/detail/ruyi')
  vm.failed(tap('ruyi'))
  home.failed(tap('ruyi'))
  assert(!list().includes(cover('ruyi')) && !page().includes(cover('ruyi')))
  assert(list().includes(cover('zhen')))
  for(const n of [-1,0,1.5,Infinity,NaN]) {
    assert.throws(()=>cart.add('zhen',n),RangeError)
    assert.throws(()=>subtotal(products[0],n),RangeError)
  }
  assert.equal(cart.quantity('zhen'),3)
  assert.throws(()=>subtotal(products[0],Number.MAX_SAFE_INTEGER),RangeError)
  const saved = structuredClone(stored)
  cart.add('zhen',93)
  assert.equal(cart.cartBadge(),'99+')
  stored=saved
  function checkCart(total, selected, amount, all) {
    const model = basket.data.cart
    assert.deepEqual([model.totalCount,model.selectedCount,model.amount,model.allSelected],
      [total,selected,String(amount),all])
    assert.equal(cart.getCart().amount,amount*100)
    assert.equal(badge,total?String(total):'')
  }
  const change = (id,value)=>basket.changeCount({...tap(id),detail:{value}})
  checkCart(7,7,1936,true)
  change('zhen',2)
  change('ruyi',1)
  change('zun',1)
  checkCart(4,4,1062,true)
  change('ruyi',0)
  checkCart(4,4,1062,true)
  assert.throws(()=>cart.updateQuantity('ruyi',-1))
  assert.throws(()=>cart.add('missing'))
  assert.throws(()=>cart.toggleItem('missing'))
  basket.toggle(tap('ruyi'))
  checkCart(4,3,774,false)
  change('ruyi',2)
  checkCart(5,3,774,false)
  change('ruyi',1)
  assert.equal(stored.version,1)
  assert.deepEqual(stored.items.map(i=>i.selected),[true,false,true])
  assert(stored.items.every(i=>Object.keys(i).sort().join(',')==='count,id,selected'))
  delete require.cache[require.resolve('./.build/services/cart')]
  const restored=require('./.build/services/cart').getCart()
  assert.deepEqual(restored,cart.getCart())
  assert.equal(restored.amount,77400)
  basket.checkout()
  assert.equal(route,'/pages/login/index?source=cart')
  const quote=require('./.build/services/checkout').quoteFor({kind:'cart'})
  assert.deepEqual(quote.items.map(c=>c.id),['zhen','zun'])
  assert.equal(quote.goods,77400)
  basket.toggleAll()
  checkCart(4,4,1062,true)
  basket.toggleAll()
  checkCart(4,0,0,false)
  route=''
  basket.checkout()
  assert.equal(route,'')
  basket.requestRemove(tap(undefined))
  assert.deepEqual(basket.data.pending,[])
  vm.addGift(tap('zhen'))
  basket.onShow(); await tick()
  checkCart(5,3,564,false)
  basket.toggle(tap('zun'))
  basket.requestRemove(tap('ruyi'))
  assert.deepEqual(basket.data.pending.map(p=>p.id),['ruyi'])
  basket.dismiss()
  checkCart(5,4,962,false)
  basket.requestRemove(tap(undefined))
  assert.deepEqual(basket.data.pending.map(p=>p.id),['zhen','zun'])
  basket.confirmRemove()
  checkCart(1,0,0,false)
  basket.toggleAll()
  checkCart(1,1,288,true)
  basket.failed(tap('ruyi'))
  assert(!cartScreen().includes(cover('ruyi')))
  basket.requestRemove(tap('ruyi'))
  basket.confirmRemove()
  checkCart(0,0,0,false)
  assert(cartScreen().includes('购物车还是空的'))
  basket.shop()
  assert.equal(tab,'/pages/gifts/index')
  console.log('PASS quantities, selection, totals, restoration, checkout entry, deletion and empty state')

  stored = {version:1, items:[
    null, {id:'unknown',count:3,selected:true}, {id:'zhen',count:-1,selected:true},
    {id:'ruyi',count:1,selected:false,price:1}, {id:'ruyi',count:1,selected:true}
  ]}
  basket.onShow(); await tick()
  checkCart(2,2,576,true)
  const beforeFailure = structuredClone(stored)
  const write = wx.setStorageSync
  wx.setStorageSync = ()=>{throw new Error('storage full')}
  basket.toggleAll()
  assert(toast.includes('保存失败'))
  vm.addGift(tap('zhen'))
  assert(toast.includes('保存失败'))
  assert.deepEqual(stored,beforeFailure)
  checkCart(2,2,576,true)
  wx.setStorageSync=write
  const read = wx.getStorageSync
  wx.getStorageSync = ()=>{throw new Error('read failed')}
  basket.onShow(); await tick()
  assert(cartScreen().includes('重新加载'))
  assert.throws(()=>cart.add('zun'))
  wx.getStorageSync=read
  await basket.refresh()
  checkCart(2,2,576,true)
  stored={version:2,items:[]}
  assert.throws(()=>cart.add('zun'))
  assert.equal(stored.version,2)
  stored=''
  console.log('PASS invalid entries, unavailable storage, write rollback and version guard')
  const missing=mount(detailSpec,{giftId:'missing'})
  await missing.loadGift()
  assert(missing.data.error && !missing.data.product)
  missing.browse()
  assert.equal(tab,'/pages/gifts/index')
  const fetch = api.getProductDetail
  api.getProductDetail=async()=>{throw new Error('offline')}
  const retry=mount(detailSpec,{giftId:'zun'})
  await retry.loadGift()
  assert(retry.data.error && !retry.data.product)
  api.getProductDetail=fetch
  await retry.loadGift()
  assert(!retry.data.error && retry.data.product.id==='zun')
  const identities=require('./server/auth.cjs').auth(db)
  const customer=identities.principal(identities.userLogin('demo-checkout').token,false)
  const staff={admin:{},web:true,actor:'管理测试'}
  const admin=(method,input={})=>shop.dispatch(staff,method,input)
  const customerCall=(method,input={})=>shop.dispatch(customer,method,input)
  const photo=await require('./server/products.cjs').preparePhoto(fs.readFileSync(cwd+cover('zhen')).toString('base64'))
  const newId=shop.dispatch(staff,'adminAddProduct',{
    name:'新年茶礼',description:'好茶与点心',introduction:'团圆茶礼',items:['茶点：一盒'],
    stock:2,listed:true,price:6600
  },photo).id
  customerCall('saveAddress',{form:{name:'测试用户',phone:'13800000000',region:['浙江省','杭州市','西湖区'],detail:'一号'}})
  const oldStorage=wx.getStorageSync
  wx.getStorageSync=key=>key==='spring-gifts:session'?{version:1,token:'demo'}:oldStorage(key)
  wx.request=opts=>{
    const op=new URL(opts.url).pathname.split('/').pop()
    const data=op==='catalog'?shop.catalog():customerCall(op,opts.data)
    opts.success({statusCode:200,data:{data}})
  }
  wx.setNavigationBarTitle=()=>{}
  await vm.refresh()
  const newCard=vm.data.cards.find(p=>p.id===newId)
  assert.match(newCard.src,/\/media\/[a-f0-9]{64}\.jpg$/)
  vm.openGift(tap(newId))
  assert.equal(route,'/pages/detail/index?id='+newId)
  const dynamic=mount(registration('pages/detail/index'))
  dynamic.onLoad({id:newId})
  const props=nodes(tree('pages/detail/index',dynamic.data),'wx-product-detail')[0].attr
  assert.equal(props.giftId,newId)
  const product=mount(detailSpec,props)
  await product.loadGift()
  assert.equal(product.data.photo,newCard.src)
  const checkout=mount(registration('pages/checkout'))
  checkout.onLoad({source:'direct',id:newId,count:'2'})
  await checkout.load()
  assert.match(checkout.data.limitTip,/48 小时/)
  checkout.toggleGift({detail:{value:true}})
  checkout.chooseStyle({currentTarget:{dataset:{style:'万事如意'}}})
  checkout.nextWish()
  for(const [field,value] of Object.entries({message:'新年平安！',sender:'小红',shipDate:'2099-01-01'}))
    checkout.giftField({currentTarget:{dataset:{field}},detail:{value}})
  assert.equal(nodes(tree('pages/checkout/index',checkout.data),'wx-greeting').length,1)
  assert(JSON.stringify(tree('components/greeting/index',{gift:checkout.data.gift})).includes('新年平安！'))
  await checkout.submit()
  assert.equal(checkout.data.receipt.label,'待确认运费')
  assert.equal(checkout.data.receipt.gift.sender,'小红')
  const id=checkout.data.receipt.id
  assert.deepEqual(admin('adminDetail',{id}).gift,checkout.data.gift)
  assert.equal(customerCall('orders').items[0].gift,undefined)
  assert.equal(customerCall('orders').items[0].isGift,true)
  await vm.refresh()
  assert(vm.data.cards.find(p=>p.id===newId).soldOut)
  assert(list().includes('暂时售罄'))
  const order=mount(registration('pages/orders/detail'))
  order.onLoad({id})
  order.active=true
  await order.load()
  order.onHide()
  assert.match(order.data.countdown,/^\d+:\d\d:\d\d$/)
  assert.equal(nodes(tree('pages/orders/detail',order.data),'wx-greeting').length,1)
  assert.equal(order.data.order.rows[0].photo,newCard.src)
  const manager=mount(registration('pages/admin'))
  manager.setData({permitted:true,ready:true,panel:'shelf'})
  manager.editProduct(tap(''))
  const adminScreen=()=>JSON.stringify(tree('pages/admin/index',manager.data))
  assert(adminScreen().includes('新增礼盒') && adminScreen().includes('选择封面图'))
  manager.closeEditor()
  manager.setData({panel:'stats'})
  wx.request=opts=>opts.success({statusCode:200,data:{data:admin('adminStats',opts.data)}})
  await manager.loadStats(7)
  assert.equal(manager.data.stats.trend.length,7)
  assert(adminScreen().includes('每日实收'))
  console.log('PASS dynamic gift route, image, gift checkout, stock, live countdown, admin editor and sales views')
  db.close()
  console.log('PASS cart merging, badge limit, invalid counts, missing products and retry')
}
main().catch(e=>{console.error(e);process.exitCode=1})

import { serviceURL } from '../config/service'
import { readLocal, writeLocal } from '../storage/index'
import { cloudEnv, cloudFunction, initCloud, useCloud } from '../config/cloud'
import { cachePictures } from './pictures'

export function session() {
  const raw = readLocal('session') as { version?: number, token?: string, env?:string } | null
  if ((raw?.env||'')!==(useCloud()?cloudEnv:'')) return ''
  return raw?.version === 1 && typeof raw.token === 'string' ? raw.token : ''
}
function setSession(token: string) {
  writeLocal('session', { version: 1, token, env:useCloud()?cloudEnv:'' })
}

async function invokeCloud<T>(method:string,body:object,token:string) {
  initCloud()
  let response: ICloud.CallFunctionResult
  try {
    response=await wx.cloud.callFunction({name:cloudFunction,data:{method,input:body,token},config:{env:cloudEnv}})
  } catch {
    throw new RangeError('暂时连不上微信云服务，请稍后重试')
  }
  const result=response.result as {status:number,data?:T,message?:string}|undefined
  if (result?.status===200 && typeof result.data!=='undefined') {
    if (['catalog','adminOverview','order','orders','adminOrders','adminDetail','checkoutQuote','create'].includes(method)) {
      await cachePictures(result.data,key=>invokeCloud<string>('photo',{key},''))
    }
    return result.data
  }
  if (token && result?.status===401 && session()===token) setSession('')
  throw new RangeError(result?.message||'云服务暂不可用，请稍后再试')
}

export function request<T>(method: string, body: object = {}, secure = true): Promise<T> {
  return new Promise((resolve,reject) => {
    const token = secure ? session() : ''
    if (secure && !token) throw new RangeError('请先在「我的」中微信登录')
    if (useCloud()) {
      resolve(invokeCloud<T>(method,body,token))
      return
    }
    wx.request<{ data: T, message?: string }>({
      url: serviceURL() + '/api/' + method, method: 'POST',
      data: body as Record<string, unknown>, timeout: 15000,
      header: { 'content-type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      success(res) {
        if (res.statusCode === 200 && res.data && typeof res.data.data !== 'undefined') {
          resolve(res.data.data)
          return
        }
        try {
          if (secure && res.statusCode === 401 && session() === token) setSession('')
        } catch { /* 过期凭据已在服务端失效。 */ }
        reject(new RangeError(res.data?.message || '商城服务暂不可用，请稍后再试'))
      },
      fail: () => reject(new RangeError('无法连接商城，请检查网络后重试'))
    })
  })
}

export type InitialProfile = {profileRevision:number,nickname?:string,avatarData?:string}

export async function loginOptions() {
  if (!useCloud()) return {choose:false as const}
  return request<{choose:true,profileRevision:number}|{choose:false}>('loginOptions',{},false)
}

export async function login(initialProfile?:InitialProfile) {
  const code = useCloud()?'':await new Promise<string>((resolve,reject) => wx.login({
    timeout: 10000,
    success: result => result.code ? resolve(result.code) : reject(new RangeError('未获取到微信登录凭证')),
    fail: () => reject(new RangeError('微信登录失败，请重试'))
  }))
  const body=code ? {code} : initialProfile ? {initialProfile} : {}
  const result = await request<{token:string}>('login', body, false)
  if (!result.token) throw new RangeError('微信登录暂不可用')
  setSession(result.token)
}

export async function logout() {
  try { await request('logout') } finally { setSession('') }
}

export function requireLogin(target: 'profile' | 'orders' | 'address' | 'admin' = 'profile',status = '') {
  if (session()) return true
  wx.navigateTo({ url: '/pages/login/index?target=' + target + '&status=' + encodeURIComponent(status),
    fail: () => wx.showToast({title:'请返回「我的」登录',icon:'none'}) })
  return false
}

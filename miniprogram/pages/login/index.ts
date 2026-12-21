import { InitialProfile, login, loginOptions } from '../../api/client'
import { avatarPrefix, nicknameLimit } from '../../services/profile'
import { prepareAvatar } from '../../utils/avatar'
import { finishLogin, loginRoute } from '../../utils/login-route'
import { userMessage } from '../../utils/feedback'

Page({
  data: {
    busy:false, checking:true, unavailable:false, choose:false, preparing:false,
    avatarSrc:'', profileRevision:0, nicknameLimit, reviewFailed:false,
    error:'', redirect:''
  },
  onLoad(query) {
    this.setData({redirect:loginRoute(query)})
    this.checkAccount()
  },
  async checkAccount() {
    if (this.data.busy) return
    this.setData({checking:true,unavailable:false,error:''})
    try {
      const options=await loginOptions()
      this.setData({choose:options.choose,profileRevision:options.choose ? options.profileRevision : 0})
    } catch {
      // 查询失败仍允许登录。未展示选择框时不提交初始资料。
      this.setData({unavailable:true})
    } finally {
      this.setData({checking:false})
    }
  },
  async chooseAvatar(e:WechatMiniprogram.CustomEvent<{avatarUrl?:string}>) {
    const path=e.detail.avatarUrl
    if (!path || this.data.busy || this.data.preparing) return
    this.setData({preparing:true,error:''})
    try {
      this.setData({avatarSrc:await prepareAvatar(path)})
    } catch (error) {
      this.setData({error:userMessage(error,'头像处理失败，请重新选择')})
    } finally {
      this.setData({preparing:false})
    }
  },
  clearAvatar() {
    if (!this.data.busy && !this.data.preparing) this.setData({avatarSrc:''})
  },
  input() {
    if (this.data.reviewFailed || this.data.error) this.setData({reviewFailed:false,error:''})
  },
  review(e:WechatMiniprogram.CustomEvent<{pass:boolean,timeout:boolean}>) {
    const {pass,timeout}=e.detail
    this.setData({reviewFailed:!pass,error:pass?'':timeout?'昵称校验超时，请重新填写':'昵称未通过微信检查，请更换'})
  },
  async enter(e:WechatMiniprogram.FormSubmit) {
    const {busy,checking,preparing,choose,reviewFailed,profileRevision,avatarSrc}=this.data
    if (busy || checking || preparing) return
    if (reviewFailed) return this.setData({error:'请更换昵称或清空后登录'})
    let initial:InitialProfile|undefined
    if (choose) {
      const nickname=String(e.detail.value.nickname||'').trim()
      initial={profileRevision}
      if (nickname) initial.nickname=nickname
      if (avatarSrc) initial.avatarData=avatarSrc.slice(avatarPrefix.length)
    }
    this.setData({busy:true,error:''})
    try {
      await login(initial)
      finishLogin(this.data.redirect)
    } catch (error) {
      this.setData({error:userMessage(error,'登录失败，请稍后重试'),busy:false})
    }
  },
  back() { wx.navigateBack({fail:()=>wx.switchTab({url:'/pages/home/index'})}) }
})

import { getUserInfo, updateUserInfo } from '../../api/index'
import { avatarFor, avatarImage, avatarPrefix, avatars, defaultUser, nicknameLimit } from '../../services/profile'
import { useCloud } from '../../config/cloud'
import { prepareAvatar } from '../../utils/avatar'
import { finishLogin } from '../../utils/login-route'
import { userMessage } from '../../utils/feedback'

Page({
  data: {
    avatars,
    avatar: avatarFor(defaultUser.avatarId),
    avatarSrc: '',
    avatarChanged: false,
    preparing: false,
    cloud: useCloud(),
    profileRevision: 0,
    nickname: '',
    nicknameLimit: useCloud() ? nicknameLimit : 16,
    reviewFailed: false,
    ready: false,
    saving: false,
    error: '',
    warning: ''
  },
  onLoad() { this.load() },
  async load() {
    this.setData({ error: '' })
    try {
      const user = await getUserInfo(true)
      this.setData({
        nickname:user.nickname, avatar:avatarFor(user.avatarId),
        avatarSrc:avatarImage(user.avatarData), profileRevision:user.profileRevision||0, ready:true
      })
    } catch (error) {
      this.setData({ error: userMessage(error, '暂时无法读取个人资料') })
    }
  },
  choose(e: WechatMiniprogram.TouchEvent) {
    const avatar = avatars.find(item => item.id === e.currentTarget.dataset.id)
    if (avatar && !this.data.saving && !this.data.preparing)
      this.setData({ avatar, avatarSrc:'', avatarChanged:true })
  },
  async chooseAvatar(e:WechatMiniprogram.CustomEvent<{avatarUrl?:string}>) {
    const path=e.detail.avatarUrl
    if (!path || this.data.saving || this.data.preparing) return
    this.setData({preparing:true, warning:''})
    try {
      const avatarSrc=await prepareAvatar(path)
      this.setData({avatarSrc,avatarChanged:true})
    } catch (error) {
      this.setData({warning:userMessage(error,'头像处理失败，请重新选择')})
    } finally {
      this.setData({preparing:false})
    }
  },
  input() {
    if (this.data.reviewFailed || this.data.warning) this.setData({reviewFailed:false,warning:''})
  },
  review(e:WechatMiniprogram.CustomEvent<{pass:boolean,timeout:boolean}>) {
    const {pass,timeout}=e.detail
    if (pass) this.setData({reviewFailed:false,warning:''})
    else this.setData({reviewFailed:true,warning:timeout?'昵称校验超时，请重新填写':'昵称未通过微信检查，请更换'})
  },
  reset() {
    if (this.data.saving || this.data.preparing) return
    this.setData({ nickname:defaultUser.nickname, avatar:avatarFor(defaultUser.avatarId),
      avatarSrc:'', avatarChanged:true, reviewFailed:false, warning:'' })
  },
  async save(e:WechatMiniprogram.FormSubmit) {
    const { avatar, ready, saving, preparing, reviewFailed, cloud, avatarSrc, avatarChanged, profileRevision } = this.data
    if (!ready || saving || preparing) return
    if (reviewFailed) return this.setData({warning:'请重新填写昵称'})
    // 以微信审核后的表单值为准，避免直接使用输入过程中尚未检查的内容。
    const value=String(e.detail.value.nickname||'').trim()
    const nickname=value || (cloud ? defaultUser.nickname : '')
    if (!nickname) return this.setData({warning:'请填写昵称'})
    this.setData({ saving: true, warning: '' })
    try {
      await updateUserInfo({
        nickname, avatarId:avatar.id,
        ...(cloud ? {profileRevision} : {}),
        ...(cloud && avatarChanged ? {avatarData:avatarSrc.slice(avatarPrefix.length)} : {})
      })
      finishLogin('',true)
    } catch (error) {
      this.setData({ saving: false, warning: userMessage(error, '保存失败，请稍后重试') })
    }
  }
})

'use strict'
const {verify}=require('crypto')
const {env,appid}=require('./project.json')
const trigger='springGiftExpiry'
const message=Buffer.from([trigger,env,appid].join('/'))

// 微信原生触发器提供 wx_trigger。SCF 直连触发器可能复用上次微信上下文，
// 因而另验定时任务专用的签名，不能信任客户端填写的 Type 或 TriggerName。
function isExpiryTimer(event,context,key) {
  if (event.Type!=='Timer'||event.TriggerName!==trigger) return false
  if (context.SOURCE==='wx_trigger') return true
  return !!key && typeof event.Message==='string' && event.Message.length===88 &&
    verify(null,message,key,Buffer.from(event.Message,'base64'))
}

module.exports={isExpiryTimer}

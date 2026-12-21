'use strict'
const {token,digest,check,matches,passwordHash} = require('./db.cjs')

async function wechatIdentity(code, env) {
  const {WX_APP_ID:appid, WX_APP_SECRET:secret} = env
  check(appid && secret,'商家尚未配置微信登录，请稍后再试',503)
  check(typeof code === 'string' && /^[a-zA-Z0-9_-]{4,180}$/.test(code),'请重新发起微信登录')
  const query = new URLSearchParams({appid,secret,js_code:code,grant_type:'authorization_code'})
  let data
  try {
    const response = await fetch('https://api.weixin.qq.com/sns/jscode2session?' + query,
      {signal:AbortSignal.timeout(8000),redirect:'error'})
    data = await response.json()
  } catch { check(false,'微信登录服务暂时不可用',502) }
  check(data && !data.errcode && typeof data.openid === 'string' && data.openid,
    '微信登录未通过，请重新登录或联系商家',401)
  // 只保存小程序范围内的用户标识摘要，不返回 openid 或 session_key。
  return digest(appid + '/' + data.openid)
}

function auth(db) {
  const {one,run,audit,transaction} = db
  function issue(userId,admin) {
    const raw = token()
    run('DELETE FROM sessions WHERE expires <= ?', Date.now())
    run('INSERT INTO sessions VALUES (?,?,?,?)',digest(raw),userId,admin,
      Date.now()+(admin ? 8*3600000 : 7*86400000))
    return raw
  }
  function userLogin(identity) {
    return transaction(() => {
      const now = Date.now()
      run(`INSERT INTO users(identity,nickname,avatarId,created,lastLogin) VALUES (?,?,?,?,?)
        ON CONFLICT(identity) DO UPDATE SET lastLogin=excluded.lastLogin`,
        identity,'新春礼客','fortune',now,now)
      const user = one('SELECT id FROM users WHERE identity=?',identity)
      return {token:issue(user.id,null)}
    })
  }
  function adminLogin({name,password}) {
    const record = one('SELECT * FROM admins WHERE name=?',typeof name==='string'?name:'')
    check(record && typeof password==='string' && password.length<=128 && matches(password,record.hash),
      '账号或密码有误',401)
    return {cookie:issue(null,record.name),changeRequired:!!record.changeRequired}
  }
  function principal(raw,web) {
    check(typeof raw==='string' && raw.length===64,'请先登录',401)
    const hash = digest(raw)
    const session = one('SELECT * FROM sessions WHERE hash=? AND expires>?',hash,Date.now())
    check(session && (web ? session.admin : session.userId),'登录已过期，请重新登录',401)
    const admin = web ? one('SELECT * FROM admins WHERE name=?',session.admin)
      : one('SELECT * FROM admins WHERE userId=?',session.userId)
    return {hash,web,userId:session.userId,admin,actor:web ? '电脑/'+admin.name : '微信/'+session.userId}
  }
  function manage(actor,method,input) {
    const {web,admin,userId,hash} = actor
    if (method==='logout') {
      run('DELETE FROM sessions WHERE hash=?',hash)
      return true
    }
    if (method==='bind' && !web) {
      const code = String(input.code || '').trim().toUpperCase()
      const target = one('SELECT * FROM admins WHERE bindHash=? AND bindUntil>?',digest(code),Date.now())
      check(!admin && target && !target.changeRequired && !target.userId,'绑定码无效或已过期')
      run('UPDATE admins SET userId=?,bindHash=NULL,bindUntil=NULL WHERE name=?',userId,target.name)
      audit(actor.actor,method,target.name)
      return true
    }
    check(web && admin,'请使用电脑端管理员账号操作',403)
    if (method==='account') return {name:admin.name,changeRequired:!!admin.changeRequired,bound:!!admin.userId}
    if (method==='password') {
      const {current,password} = input
      check(typeof current==='string' && current.length<=128 && matches(current,admin.hash),'原密码不正确')
      check(typeof password==='string' && password.trim().length>=12 && password.length<=128 &&
        password!==current,'请使用 12 至 128 位的新密码')
      run('UPDATE admins SET hash=?,changeRequired=0,bindHash=NULL,bindUntil=NULL WHERE name=?',
        passwordHash(password),admin.name)
      run('DELETE FROM sessions WHERE admin=?',admin.name)
      audit(actor.actor,method,admin.name)
      return true
    }
    check(!admin.changeRequired,'请先修改初始密码',403)
    if (method==='bindCode') {
      check(!admin.userId,'已有绑定账号，需先解绑')
      const code = token(6).toUpperCase()
      run('UPDATE admins SET bindHash=?,bindUntil=? WHERE name=?',digest(code),Date.now()+300000,admin.name)
      audit(actor.actor,method,admin.name)
      return {code}
    }
    if (method==='unbind') {
      run('UPDATE admins SET userId=NULL,bindHash=NULL,bindUntil=NULL WHERE name=?',admin.name)
      audit(actor.actor,method,admin.name)
      return true
    }
    check(false,'无此操作',404)
  }
  return {userLogin,adminLogin,principal,manage}
}
module.exports = {auth,wechatIdentity}

'use strict'
const fs=require('node:fs')
const path=require('node:path')
const crypto=require('node:crypto')
const {root}=require('./db.cjs')
const project=require('../cloudfunctions/springShop/project.json')
const keyFile=path.join(root,'desk-'+project.env+'.pem')
const publicFile=path.join(__dirname,'../cloudfunctions/springShop/desk-public.pem')

function pair() {
  if (!project.env) throw Error('请先运行 npm run cloud:configure -- 环境ID，绑定自己的云环境。')
  fs.mkdirSync(root,{recursive:true,mode:0o700})
  if (!fs.existsSync(keyFile)) {
    if (fs.existsSync(publicFile)) throw Error('此环境已有电脑端公钥，请从原电脑安全恢复签名私钥。')
    const {privateKey}=crypto.generateKeyPairSync('ed25519')
    fs.writeFileSync(keyFile,privateKey.export({type:'pkcs8',format:'pem'}),{flag:'wx',mode:0o600})
  }
  const publicKey=crypto.createPublicKey(fs.readFileSync(keyFile)).export({type:'spki',format:'pem'})
  if (!fs.existsSync(publicFile)) fs.writeFileSync(publicFile,publicKey,{flag:'wx'})
  if (fs.readFileSync(publicFile,'utf8').trim()!==publicKey.trim()) throw Error('签名密钥与当前云端公钥不符')
}
function sign(method,input) {
  const payload=JSON.stringify({env:project.env,appid:project.appid,method,input,at:Date.now(),nonce:crypto.randomBytes(16).toString('hex')})
  return {payload,signature:crypto.sign(null,Buffer.from(payload),fs.readFileSync(keyFile)).toString('base64')}
}
if (require.main===module) pair()
module.exports={sign,pair}

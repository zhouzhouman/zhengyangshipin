'use strict'
const {openDatabase,root,token,passwordHash} = require('./db.cjs')
const {writeFileSync} = require('node:fs')
const path = require('node:path')
const db = openDatabase()
try {
  db.transaction(() => {
    if (db.one('SELECT name FROM admins LIMIT 1')) {
      console.log('管理员已存在，未更改密码。')
      return
    }
    const password = token(12)
    const file = path.join(root, '首次登录.txt')
    db.run('INSERT INTO admins(name,hash) VALUES (?,?)','admin',passwordHash(password))
    writeFileSync(file, '管理员账号  admin\n初始密码  ' + password +
      '\n\n仅供首次登录。请在本机管理端设置新密码后删除本文件，请勿上传或转发。\n',
      {flag:'wx',mode:0o600})
    console.log('管理员已建立，首次登录资料位于 ' + file)
  })
} finally { db.close() }

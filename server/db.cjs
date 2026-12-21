'use strict'
const {DatabaseSync} = require('node:sqlite')
const {mkdirSync} = require('node:fs')
const path = require('node:path')
const {randomBytes, createHash, scryptSync, timingSafeEqual} = require('node:crypto')
const seed = require('./catalog.json')

const root = process.platform === 'win32' && process.env.LOCALAPPDATA
  ? path.join(process.env.LOCALAPPDATA, 'SpringGifts', 'shop')
  : path.resolve(__dirname, '..', '.runtime')
const token = (bytes = 32) => randomBytes(bytes).toString('hex')
const digest = value => createHash('sha256').update(value).digest('hex')
function passwordHash(password, salt = token(16)) {
  const key = scryptSync(password, salt, 64, {N:32768, r:8, p:2, maxmem:64*1024*1024})
  return salt + '.' + key.toString('hex')
}
function matches(password, saved) {
  const calculated = passwordHash(password, saved.split('.')[0])
  return timingSafeEqual(Buffer.from(calculated), Buffer.from(saved))
}
class ShopError extends Error {
  constructor(message, status = 400) { super(message); this.status = status }
}
function check(ok, message, status) { if (!ok) throw new ShopError(message, status) }
function openDatabase(filename = path.join(root, 'shop.sqlite')) {
  if (filename !== ':memory:') mkdirSync(path.dirname(filename), {recursive:true, mode:0o700})
  const db = new DatabaseSync(filename)
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=4000;
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY, identity TEXT UNIQUE NOT NULL, nickname TEXT NOT NULL,
      avatarId TEXT NOT NULL, created INTEGER NOT NULL, lastLogin INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS admins (
      name TEXT PRIMARY KEY, hash TEXT NOT NULL, changeRequired INTEGER NOT NULL DEFAULT 1,
      userId INTEGER UNIQUE REFERENCES users(id), bindHash TEXT, bindUntil INTEGER
    );
    CREATE TABLE IF NOT EXISTS sessions (
      hash TEXT PRIMARY KEY, userId INTEGER REFERENCES users(id), admin TEXT REFERENCES admins(name),
      expires INTEGER NOT NULL, CHECK ((userId IS NULL) != (admin IS NULL))
    );
    CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires);
    CREATE TABLE IF NOT EXISTS catalog (
      id TEXT PRIMARY KEY, price INTEGER NOT NULL, listed INTEGER NOT NULL DEFAULT 1,
      stock INTEGER, revision INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY, fee INTEGER);
    INSERT OR IGNORE INTO settings(id,fee) VALUES (1,NULL);
    CREATE TABLE IF NOT EXISTS photos (
      hash TEXT PRIMARY KEY, jpeg BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS addresses (
      id TEXT PRIMARY KEY, owner INTEGER NOT NULL REFERENCES users(id),
      body TEXT NOT NULL, preferred INTEGER NOT NULL, updated INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS addresses_owner ON addresses(owner);
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY, owner INTEGER NOT NULL REFERENCES users(id),
      requestId TEXT NOT NULL, status TEXT NOT NULL, created INTEGER NOT NULL,
      body TEXT NOT NULL, hidden INTEGER NOT NULL DEFAULT 0,
      receipt TEXT UNIQUE, UNIQUE(owner,requestId)
    );
    CREATE TABLE IF NOT EXISTS reservations (
      orderId TEXT NOT NULL REFERENCES orders(id), productId TEXT NOT NULL REFERENCES catalog(id),
      quantity INTEGER NOT NULL, PRIMARY KEY (orderId,productId)
    );
    CREATE INDEX IF NOT EXISTS orders_owner ON orders(owner,created DESC);
    CREATE INDEX IF NOT EXISTS orders_status ON orders(status,created DESC);
    CREATE TABLE IF NOT EXISTS audit (
      id INTEGER PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL, subject TEXT NOT NULL, at INTEGER NOT NULL
    );
  `)
  const run = (sql,...args) => db.prepare(sql).run(...args)
  const one = (sql,...args) => db.prepare(sql).get(...args)
  const all = (sql,...args) => db.prepare(sql).all(...args)
  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  function audit(actor,action,subject) {
    run('INSERT INTO audit(actor,action,subject,at) VALUES (?,?,?,?)',actor,action,subject,Date.now())
  }
  transaction(() => {
    // Older stores already have prices, stock, revisions and orders. Migrate them in place.
    const column = (table,name,type) => {
      if (!all('PRAGMA table_info('+table+')').some(row=>row.name===name))
        db.exec('ALTER TABLE '+table+' ADD COLUMN '+name+' '+type)
    }
    column('catalog','details','TEXT')
    column('catalog','archived','INTEGER NOT NULL DEFAULT 0')
    column('settings','payMinutes','INTEGER NOT NULL DEFAULT 1440')
    column('settings','freightMinutes','INTEGER NOT NULL DEFAULT 2880')
    column('orders','expiresAt','INTEGER')
    db.exec("CREATE INDEX IF NOT EXISTS orders_expiry ON orders(expiresAt) WHERE status='待付款'")
    for (const {id,price,...details} of seed) {
      run('INSERT OR IGNORE INTO catalog(id,price) VALUES (?,?)',id,price)
      run('UPDATE catalog SET details=? WHERE id=? AND details IS NULL',JSON.stringify(details),id)
    }
  })
  return {run,one,all,audit,transaction,close:()=>db.close()}
}
module.exports = {openDatabase,root,token,digest,passwordHash,matches,ShopError,check}

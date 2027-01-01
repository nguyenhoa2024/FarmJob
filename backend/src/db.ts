import { DatabaseSync } from 'node:sqlite'
import { chmodSync, closeSync, openSync, readFileSync, readdirSync } from 'node:fs'
import { createHash, randomBytes, scrypt, timingSafeEqual, randomUUID } from 'node:crypto'
export type Row = Record<string, any>
export const secret = () => randomBytes(32).toString('hex')
export const hash = (s: string) => createHash('sha256').update(s).digest('hex')
export const equal = (a: string, b: string) => timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)))
export function password(s: string, salt = secret()) {
  return new Promise<string>((resolve, reject) => scrypt(s, salt, 64, { N: 32768, maxmem: 64 << 20 }, (err, key) => err ? reject(err) : resolve(salt + '.' + key.toString('hex'))))
}
export const iso = (ms: number) => new Date(ms).toISOString()
export function open(path: string) {
  if (path !== ':memory:') {
    closeSync(openSync(path, 'a', 0o600))
    chmodSync(path, 0o600)
  }
  const db = new DatabaseSync(path)
  db.exec('pragma busy_timeout=5000;pragma journal_mode=WAL;pragma foreign_keys=ON;pragma synchronous=FULL')
  const run = (sql: string, ...args: any[]) => db.prepare(sql).run(...args)
  const one = (sql: string, ...args: any[]) => db.prepare(sql).get(...args) as Row | undefined
  const all = (sql: string, ...args: any[]) => db.prepare(sql).all(...args) as Row[]
  function transaction<T>(fn: () => T) {
    db.exec('BEGIN IMMEDIATE')
    try { const result = fn(); db.exec('COMMIT'); return result }
    catch (e) { if (db.isTransaction) db.exec('ROLLBACK'); throw e }
  }
  function migrate(down = false) {
    transaction(() => {
      db.exec('CREATE TABLE IF NOT EXISTS migrations(name TEXT PRIMARY KEY,checksum TEXT)')
      const root = new URL('../migrations/', import.meta.url)
      const files = readdirSync(root).filter(x => x.endsWith('.up.sql')).sort()
      const applied = all('select * from migrations order by name')
      for (const [i, name] of files.entries()) {
        const up = readFileSync(new URL(name, root), 'utf8')
        const undo = readFileSync(new URL(name.replace('.up.', '.down.'), root), 'utf8')
        const checksum = hash(up + '\0' + undo)
        if (applied[i]) {
          if (applied[i].name !== name || applied[i].checksum !== checksum) throw Error('Migration mismatch')
          if (down && i === applied.length - 1) { db.exec(undo); run('delete from migrations where name=?', name) }
        } else if (!down) { db.exec(up); run('insert into migrations values(?,?)', name, checksum) }
      }
      if (applied.length > files.length) throw Error('Unknown migration')
    })
  }
  function backup(file: string) {
    closeSync(openSync(file, 'wx', 0o600))
    run('VACUUM INTO ?', file)
  }
  function purge(now: number) {
    for (const [table, col, days] of [['activity', 'at', one('select * from settings')!.activity_retention_days], ['metrics', 'at', 8], ['heartbeats', 'received_at', 7]] as const) {
      while (run('delete from ' + table + ' where rowid in (select rowid from ' + table + ' where ' + col + '<? limit 500)', iso(now - days * 86400000)).changes === 500) { }
    }
    run('delete from sessions where created<=? or seen<=?', now - 604800000, now - 43200000)
  }
  function addUser(username: string, digest: string, role: string, at: string) {
    const id = randomUUID()
    run('insert into users(id,username,password,role,created_at) values(?,?,?,?,?)', id, username, digest, role, at)
    return id
  }
  return { db, run, one, all, transaction, migrate, backup, purge, addUser }
}

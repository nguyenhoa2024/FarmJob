import { open, password, iso } from './db.ts'
import { env } from './config.ts'
import { randomUUID } from 'node:crypto'
import { text } from 'node:stream/consumers'
const [cmd, arg, ...extra] = process.argv.slice(2)
if (extra.length || !['migrate', 'rollback', 'backup', 'purge', 'create-admin', 'seed-demo'].includes(cmd)) throw Error('Invalid command')
const store = open(env().dbPath)
try {
  if (cmd === 'backup') store.backup(arg)
  else if (cmd === 'rollback') store.migrate(true)
  else {
    store.migrate()
    if (cmd === 'purge') store.purge(Date.now())
    if (cmd === 'create-admin' || cmd === 'seed-demo') {
      const demo = cmd === 'seed-demo'
      const username = arg ?? 'admin'
      if (!/^[a-z0-9._-]{3,32}$/.test(username)) throw Error('Invalid username')
      if (process.stdin.isTTY) throw Error('Pipe password via stdin')
      const pass = (await text(process.stdin)).replace(/\r?\n$/, '')
      if (pass.length < 10 || pass.length > 200) throw Error('Password length must be 10–200')
      const digest = await password(pass)
      const at = iso(Date.now())
      store.transaction(() => {
        if (demo && store.one('select id from users')) throw Error('Already initialized')
        store.addUser(username, digest, 'admin', at)
        if (demo) for (let i = 0; i < 5; i++)store.run("insert into devices(id,install_id,name,model,os_version,app_version,app_build,approval,created_at,updated_at,last_seen_at) values(?,?,?,'iPhone','18','1.0','1',?,?,?,?)", randomUUID(), randomUUID(), 'Demo ' + i, i ? 'APPROVED' : 'PENDING', at, at, i > 1 ? at : null)
      })
    }
  }
} finally { store.db.close() }

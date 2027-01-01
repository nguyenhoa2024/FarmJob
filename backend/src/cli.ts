import { open, password, iso } from './db.ts'
import { env } from './config.ts'
import { randomUUID } from 'node:crypto'
import { text } from 'node:stream/consumers'
const [cmd, arg, ...extra] = process.argv.slice(2)
if (extra.length || !['migrate', 'rollback', 'backup', 'purge', 'create-admin', 'seed-demo'].includes(cmd)) throw Error('Invalid command')
const store = open(env().dbPath)
const { repo } = store
try {
  if (cmd === 'backup') store.backup(arg)
  else if (cmd === 'rollback') store.migrate(true)
  else {
    store.migrate()
    if (cmd === 'purge') await store.purge(Date.now())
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
        if (demo && repo.hasUsers()) throw Error('Already initialized')
        repo.addUser(username, digest, 'admin', at)
        if (demo) for (let i = 0; i < 5; i++)repo.demo(randomUUID(), randomUUID(), 'Demo ' + i, i ? 'APPROVED' : 'PENDING', at, at, i > 1 ? at : null)
      })
    }
  }
} finally { store.db.close() }

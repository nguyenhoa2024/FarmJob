import { existsSync } from 'node:fs'
import { save } from './routes/metadata.ts'
import { resolve } from 'node:path'
import { restore } from './store/backup.ts'
import { open, password, iso } from './db.ts'
import { env } from './config.ts'
import { randomUUID } from 'node:crypto'
import { text } from 'node:stream/consumers'
const config = env()
const [cmd, arg, ...extra] = process.argv.slice(2)
if (cmd === 'restore') {
  if (!arg || extra.length !== 1) throw Error('Expected restore <backup> <new-db-path>')
  const live = resolve(config.dbPath)
  if ([arg, extra[0]].some(path => resolve(path) === live)) throw Error('Restore requires paths distinct from DB_PATH')
  await restore(arg, extra[0])
} else {
  if (extra.length || !['migrate', 'rollback', 'backup', 'purge', 'create-admin', 'seed-demo'].includes(cmd)) throw Error('Invalid command')
  if (cmd === 'backup' && !arg) throw Error('Expected backup <new-file>')
  if (cmd === "seed-demo" && existsSync(config.dbPath)) throw Error("Already initialized")
  const store = open(config.dbPath)
  const { repo } = store
  try {
    if (cmd === 'backup') await store.backup(arg)
    else if (cmd === 'rollback') store.migrate(true)
    else {
      store.migrate()
      if (cmd === 'purge') await store.purge(Date.now(), config.devicesEnabled)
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
          if (demo) {
            const group_id = randomUUID()
            repo.demoGroup(group_id, at)
            const account_id = save(repo, 'accounts', undefined, { uid: '00001', name: 'Mẫu tài khoản', group_id }, at, username)
            save(repo, 'pages', undefined, { uid: '00002', name: 'Mẫu trang', account_id }, at, username)
          }
          if (demo && config.devicesEnabled) for (let i = 0; i < 5; i++)repo.demo(randomUUID(), randomUUID(), 'Mẫu máy ' + i, i ? 'APPROVED' : 'PENDING', at, at, i > 1 ? at : null)
          if (demo && config.devicesEnabled) repo.demoDevices(randomUUID(), at)
        })
      }
    }
  } finally { store.db.close() }
}

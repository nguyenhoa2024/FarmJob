import { workspace, taskFixture } from './workspace.ts'
import { listBackups } from '../src/store/backup.ts'
import { open } from '../src/db.ts'
import { engine } from '../src/engine.ts'
const { dir, track } = workspace({ after: fn => { process.once('exit', fn) } })
const file = taskFixture(dir, track)
const store = open(':memory:')
store.migrate()
const { db, repo } = store
function fill(n: number, sql: string) {
  db.exec(`with recursive seq(i) as (values(1) union all select i+1 from seq where i<${n}) ${sql} from seq`)
}
fill(10000, "insert into users(id,username) select i,'user'||i")
fill(10000, "insert into codes(id,created_by) select i,i")
db.exec("insert into devices(id,approval,app_version) values('d','APPROVED','1')")
fill(500000, "insert into events(device_id,event_id,received_at) select 'd',i,datetime(i,'unixepoch')")
fill(1000000, "insert into activity(at,actor_type,actor_name,action,device_id,target_id) select strftime('%Y-%m-%dT%H:%M:%fZ',i,'unixepoch'),'user','user'||(i%10000),'device.updated','d',i")
fill(40320, "insert into metrics select strftime('%Y-%m-%dT%H:%M:%fZ','now','-'||(i*15)||' seconds'),1,1,1,100,0,1,100")
db.exec("insert into hourly select strftime('%Y-%m-%dT%H:00:00.000Z',received_at),count(*) from events group by 1")
const service = engine(repo, Date.now, () => { }, true)
const queries = {
  activity: () => repo.activities({}, false),
  search: () => repo.activities({ q: 'missing' }, false),
  common: () => repo.activities({ q: "device" }, false),
  rare: () => repo.activities({ q: "updated 999999" }, false),
  actor: () => repo.activities({ actor_type: 'user' }, false),
  action: () => repo.activities({ action: 'device.updated' }, false),
  device: () => repo.activities({ device_id: 'd' }, false),
  date: () => repo.activities({ from: '1970-01-01' }, false),
  users: () => repo.users({}), codes: () => repo.codes({}),
  devices: () => repo.devices({}, '', null, false),
  alerts: () => repo.alerts({}, true), history: () => repo.history('d', 100),
  metrics: () => service.metrics('7d'), overview: service.overview,
  tasks: () => repo.tasks(file), backups: () => listBackups(dir)
}
for (const [name, query] of Object.entries(queries)) {
  const start = performance.now()
  await query()
  console.log(name, (performance.now() - start).toFixed(2))
}
db.close()

// FJ-10. Exercise HTTP serialization, the file-backed worker and WAL commit.
const { buildApp } = await import('../src/app.ts')
const { hash, iso } = await import('../src/db.ts')
const path = dir + '/large.db'
const app = buildApp({ config: { dbPath: path, logLevel: 'silent', devicesEnabled: true }, loops: false })
track(path)
try {
  const { db, repo } = app.store
  const now = Date.now(), user = repo.addUser('bench', 'fixture', 'admin', iso(now))
  repo.startSession(hash('bench'), user, now, now)
  const headers = { cookie: 'fj_session=bench', 'x-csrf-token': hash('csrf:bench') }
  const fill = (n: number, sql: string) => db.exec(`with recursive seq(i) as (values(1) union all select i+1 from seq where i<${n}) ${sql} from seq`)
  app.store.transaction(() => {
    fill(1000, "insert into devices(id,name,approval,app_version) select i,'Device '||i,'APPROVED','1'")
    fill(100000, "insert into accounts(id,uid,name,note,status,source,created_at,updated_at) select i,100000+i,'Tài khoản '||i,'ghi chú','PENDING','manual',datetime(i,'unixepoch'),datetime(i,'unixepoch')")
    fill(100000, "insert into pages(id,uid,name,note,status,source,account_id,created_at,updated_at) select i,100000+i,'Trang '||i,'ghi chú','AUTHORIZED','manual',i,datetime(i,'unixepoch'),datetime(i,'unixepoch')")
    fill(1000000, "insert into changes(kind,record_id,at,actor_name,action,changes) select 'accounts',1+(i%100000),strftime('%Y-%m-%dT%H:%M:%fZ','now','-'||i||' seconds'),'bench','updated','[]'")
  })
  const { monitorEventLoopDelay } = await import('node:perf_hooks')
  const lag = monitorEventLoopDelay({ resolution: 10 })
  for (const endpoint of ['/devices', '/devices?sort=app_version', '/accounts?group_id=none', '/accounts?status=PENDING&sort=name', '/accounts?source=manual', '/accounts?updated_from=1970-01-01T00:00:00Z', '/pages?account_id=2', '/pages?sort=uid', '/pages?sort=synced_at', '/pages?sort=created_at', '/accounts', '/accounts?has_pages=true', '/accounts?q=missing', '/accounts?sort=pages_count', '/accounts/1/history', '/pages?q=Trang', '/pages?q=missing', '/pages?status=AUTHORIZED', '/sync/status', '/overview', '/stats?days=90', '/imports']) {
    const payload = endpoint === '/imports' ? { format: 'txt', content: Array.from({ length: 20000 }, (_, i) => String(900000 + i) + '|Tên ' + i).join('\n'), dry_run: false, file_name: 'bench', on_duplicate: 'skip', kind: 'accounts' } : undefined
    if (payload) lag.enable()
    const start = performance.now()
    const res = await app.inject({ url: '/api/v1' + endpoint, method: payload ? 'POST' : 'GET', headers, payload })
    if (res.statusCode !== 200 || payload && res.json().created !== 20000) throw Error(endpoint)
    console.log(endpoint, (performance.now() - start).toFixed(2))
    if (payload) {
      lag.disable()
      console.log('max import event loop delay', (lag.max / 1e6).toFixed(2))
    }
  }
} finally { await app.close() }

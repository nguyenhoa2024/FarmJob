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
const service = engine(repo, Date.now, () => {}, true)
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

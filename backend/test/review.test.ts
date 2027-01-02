import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { buildApp } from '../src/app.ts'
import { hash, iso, type Row } from '../src/db.ts'
import { readFileSync, existsSync } from 'node:fs'

const day = 86400000
async function fixture(t: TestContext) {
  let now = Date.now()
  const app = buildApp({ config: { devicesEnabled: true, dbPath: ':memory:', logLevel: 'silent' }, clock: () => now, loops: false })
  t.after(() => app.close())
  const db = app.store
  const user = db.addUser('alice', 'fake.digest', 'admin', iso(now))
  const raw = randomUUID()
  db.run('insert into sessions values(?,?,?,?)', hash(raw), user, now, now)
  const headers = { cookie: 'fj_session=' + raw, 'x-csrf-token': hash('csrf:' + raw) }
  const call = (path: string, payload?: Row, method: 'GET' | 'POST' | 'PATCH' = 'POST') => app.inject({ method, url: '/api/v1' + path, headers, payload })
  const code = async () => (await call('/enrollment-codes', { label: 'test', ttl_minutes: 5 })).json()
  const enroll = (code: string) => call('/device/enroll', { code, install_id: randomUUID(), name: 'test', model: 'phone', app_version: '1', app_build: '1', os_version: '1' })
  const issued = await code()
  const { device_id: id, device_token: token } = (await enroll(issued.code)).json()
  const approve = () => call('/devices/' + id + '/approve')
  const approved = (await approve()).json()
  const batch = async (...events: Row[]) => (await app.inject({ url: '/api/v1/device/events/batch', method: 'POST', headers: { authorization: 'Bearer ' + token }, payload: { schema_version: 1, events } })).json().results
  return { app, db, call, headers, issued, enroll, code, approve, approved, batch, id, now, advance: (ms: number) => now += ms }
}
test('approval grace leaves status offline', async t => {
  const { app, approved, advance, db } = await fixture(t)
  assert.equal(approved.status, 'OFFLINE')
  assert(!('approved_at' in approved))
  advance(179000); app.detect()
  assert(!db.one('select * from alerts'))
  advance(2000); app.detect()
  assert(db.one('select * from alerts'))
})
test('pairing refuses wrong, reused, expired and double approval', async t => {
  const f = await fixture(t)
  for (const code of ['wrong', f.issued.code]) assert.equal((await f.enroll(code)).json().error.code, 'INVALID_CODE')
  const exp = await f.code()
  f.advance(300001)
  assert.equal((await f.enroll(exp.code)).json().error.code, 'INVALID_CODE')
  assert.equal((await f.approve()).json().error.code, 'INVALID_STATE')
})
test('human readable identities', async t => {
  const f = await fixture(t)
  f.advance(181000); f.app.detect()
  const id = f.db.one('select id from alerts')!.id
  assert.equal((await f.call('/alerts/' + id + '/ack')).json().acked_by, 'alice')
  assert.equal(f.issued.created_by, 'alice')
})
test('UUID case is immaterial to identity and digest', async t => {
  const f = await fixture(t)
  const e = { type: 'app.launched', occurred_at: iso(f.now), event_id: randomUUID() }
  const results = await f.batch(e, { ...e, event_id: e.event_id.toUpperCase() })
  assert.equal(results[1].result, 'duplicate')
})
test('event horizon and retention including resolved alerts', async t => {
  const f = await fixture(t)
  const event = (offset: number) => ({ type: 'app.launched', occurred_at: iso(f.now + offset), event_id: randomUUID() })
  const e = event(0)
  const results = await f.batch(e, event(day + 1), event(-90 * day - 1))
  assert.deepEqual(results.map((r: Row) => r.code), [undefined, 'INVALID_EVENT', 'INVALID_EVENT'])
  assert.equal(f.db.one('select received_at from events')?.received_at, iso(f.now))
  f.advance(181000); f.app.detect()
  await f.call('/devices/' + f.id + '/revoke')
  await f.db.purge(f.now + 91 * day)
  for (const table of ['alerts', 'hourly', 'events']) assert(!f.db.one('select * from ' + table))
})
test('purge yields between chunks', async t => {
  const f = await fixture(t)
  for (let i = 0; i < 1100; i++)f.db.run('insert into metrics(at) values(?)', iso(0))
  let remaining = 0
  setImmediate(() => remaining = f.db.one('select count(*) n from metrics')!.n)
  await f.db.purge(f.now)
  assert(remaining > 0 && remaining < 1100)
})
test('ordinary reads work on query-only connection and throttle touches', async t => {
  const f = await fixture(t)
  f.advance(59000)
  f.db.db.exec('pragma query_only=on')
  assert.equal((await f.call('/overview', undefined, 'GET')).statusCode, 200)
  f.db.db.exec('pragma query_only=off')
  f.advance(1001)
  await f.call('/auth/me', undefined, 'GET')
  assert.equal(f.db.one('select seen from sessions')!.seen, f.now + 60001)
})
test('audit field names without free text', async t => {
  const f = await fixture(t)
  await f.call('/devices/' + f.id, { note: 'private value' }, 'PATCH')
  const r = await f.call('/activity', undefined, 'GET')
  assert.deepEqual(r.json().items[0].details.fields, ['note'])
  assert(!r.body.includes('private value'))
})
test('password cost is bounded', async t => {
  const f = await fixture(t)
  let status = 0
  for (let i = 0; i < 6; i++)status = (await f.call('/auth/password', { current_password: 'wrong', new_password: 'aaaaaaaaaaa' })).statusCode
  assert.equal(status, 429)
})
test('hot access plans are indexed', async t => {
  const { db } = await fixture(t)
  for (const query of ["select * from devices order by created_at desc,rowid desc limit 25", "select * from alerts where state='OPEN' order by rowid desc limit 25", "select * from events where received_at<'x'", "select * from events where device_id='x' and event_id='y'", "select * from heartbeats where device_id='x' order by received_at desc limit 100"]) {
    const plan = db.all('explain query plan ' + query).map(r => r.detail).join()
    assert.match(plan, /USING .*INDEX/, query)
    assert.doesNotMatch(plan, /TEMP B-TREE/)
  }
})
test('storage boundary and static plugin never enters glob registration', () => {
  for (const file of ['app', 'engine', 'cli']) assert(!/\b(select .* from |insert into |update \w+ set |delete from )/i.test(readFileSync('src/' + file + '.ts', 'utf8')), file)
  for (const name of ['users','devices','alerts','dashboard']) {
    const file = 'src/routes/'+name+'.ts'
    assert(existsSync(file))
    assert.doesNotMatch(readFileSync(file,'utf8'), /\b(select .* from |insert into |update \w+ set |delete from )/i)
  }
  assert.match(readFileSync('src/app.ts', 'utf8'), /serve: false/)
})

test('future-dated event stays deduplicated through its replay window', async t => {
  const f = await fixture(t)
  const e = { type: 'app.launched', occurred_at: iso(f.now + day), event_id: randomUUID() }
  assert.equal((await f.batch(e))[0].result, 'accepted')
  f.advance(90 * day + 1)
  await f.db.purge(f.now + 90 * day + 1)
  assert.equal((await f.batch(e))[0].result, 'duplicate')
  f.advance(day)
  await f.db.purge(f.now + 91 * day + 1)
  assert.equal((await f.batch(e))[0].code, 'INVALID_EVENT')
  assert(!f.db.one('select * from events'))
})
test('filtered SQL pages preserve totals and version ordering', async t => {
  const f = await fixture(t)
  for (let i = 0; i < 30; i++)f.db.run('insert into devices(id,name,app_version) values(?,?,?)', String(i), 'phone' + i, i % 2 ? '1.10' : '1.9')
  await f.call('/settings', { version: 1, min_app_version: '1.10' }, 'PATCH')
  const page = (await f.call('/devices?q=phone&sort=name&order=asc&outdated=true&page_size=10&page=2', undefined, 'GET')).json()
  assert.equal(page.total, 16) // The enrolled device also matches by model.
  assert.equal(page.items.length, 6)
  assert.equal(page.items.at(-1).id, f.id)
  assert(page.items.slice(0, 5).every((d: Row) => d.app_version === '1.9'))
})

test('002 indexes existing activity, follows retention and rolls back without losing rows', async () => {
  const { open } = await import('../src/db.ts')
  const store = open(':memory:')
  try {
    store.migrate()
    store.migrate(true); store.migrate(true)
    store.run("insert into activity(actor_name,action) values('Anna','test')")
    store.migrate()
    store.run("insert into activity(actor_name,action) values('Bob','test')")
    const search = (page: number) => store.repo.activities({ q: 'TE', page, page_size: 1 }, false)
    assert.equal(search(1).items[0].actor_name, 'Bob')
    assert.equal(search(2).items[0].actor_name, 'Anna')
    assert.equal(search(3).total, 2)
    store.run('delete from activity where id=2')
    assert.equal(search(1).total, 1)
    const remaining = store.one("select count(*) n from migrations")!.n
    for (let i = 0; i < remaining - 1; i++) store.migrate(true)
    assert.equal(store.one("select name from sqlite_master where name='activity_search'"), undefined)
    assert.equal(store.one('select actor_name from activity')!.actor_name, 'Anna')
  } finally { store.db.close() }
})

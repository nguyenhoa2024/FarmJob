import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { buildApp } from '../src/app.ts'
import { hash, iso, open, type Row } from '../src/db.ts'
import { spec } from '../src/contract.ts'
import { operations, access } from '../src/routes/permissions.ts'
import { graphFixture } from './graph.ts'
import { workspace } from './workspace.ts'

function fixture(t: TestContext, config: Row = {}) {
  let now = Date.now(), logs = ''
  const app = buildApp({ config: { dbPath: ':memory:', coordinatorDbPath: '/missing', backupDir: '/missing', ...config }, clock: () => now, loops: false, logStream: { write: s => { logs += s } } })
  t.after(() => app.close())
  const db = app.store
  function client(role: string) {
    const raw = randomUUID(), id = db.addUser(role, 'fixture', role, iso(now))
    db.repo.startSession(hash(raw), id, now, now)
    const headers = { cookie: 'fj_session=' + raw, 'x-csrf-token': hash('csrf:' + raw) }
    return (path: string, payload?: Row, method: 'GET' | 'POST' | 'PATCH' | 'DELETE' = payload ? 'POST' : 'GET') => app.inject({ url: '/api/v1' + path, headers, payload, method })
  }
  return { app, db, call: client('admin'), client, advance: (ms: number) => { now += ms }, logs: () => logs }
}
test('003 upgrades and rolls back with data, periods end at final heartbeat across restart', t => {
  const { dir, track } = workspace(t)
  const file = dir + '/period.db'
  let s = open(file)
  track(file)
  s.migrate(); s.migrate(true)
  s.run("insert into devices(id,name,approval) values('a','Mẫu','APPROVED')")
  s.migrate()
  const beat = (ms: number) => s.repo.heartbeat('1', '1', '1', null, null, null, iso(ms), null, iso(ms), 'a')
  beat(1000); beat(2000)
  assert.equal(s.all('select * from periods').length, 1)
  s.db.close()
  s = open(file)
  try {
    s.migrate()
    beat(183000)
    s.repo.approval('REVOKED', null, 0, iso(184000), 'a')
    assert.deepEqual(s.all('select * from periods order by started_at').map(x => x.ended_at), [iso(2000), iso(183000)])
    s.migrate(true)
    assert.equal(s.one('select name from devices')!.name, 'Mẫu')
    assert.deepEqual(s.all('pragma foreign_key_check'), [])
  } finally { s.db.close() }
})
for (const devicesEnabled of [true, false]) test('permissions match contract and access, devices=' + devicesEnabled, async t => {
  const { call, client } = fixture(t, { devicesEnabled })
  const items = (await call('/permissions')).json().items
  assert.deepEqual(items.map((x: Row) => x.key).sort(), [...spec.components.schemas.Permission.properties.key.enum].sort())
  const roles = ['viewer', 'operator', 'admin']
  for (const item of items) {
    const [method, path] = operations[item.key].split(' ')
    assert(spec.paths[path][method])
    assert.deepEqual(item.roles, roles.slice(roles.indexOf(access(path, method))))
  }
  for (const role of roles) {
    const invoke = role === 'admin' ? call : client(role)
    for (const [path, ops] of Object.entries(spec.paths as Record<string, Row>)) {
      if (path === '/stream' || path === '/auth/logout') continue
      for (const [method, op] of Object.entries(ops)) {
        if (method === 'parameters' || op.security) continue
        const res = await invoke(path.replace('{id}', 'missing'), method === 'post' ? {} : undefined, method.toUpperCase() as 'GET')
        assert.equal(res.statusCode === 403, roles.indexOf(role) < roles.indexOf(access(path, method)), role + ' ' + path)
        assert(res.statusCode < 500, path)
      }
    }
    assert.equal((await invoke('/accounts/bulk', { action: 'delete', ids: ['missing'] })).statusCode, role === 'admin' ? 404 : 403)
  }
})
test('races, partial patches, history and selected formula-safe exports', async t => {
  const { call } = fixture(t)
  const group = (await call('/groups', { kind: 'account', name: 'Quản lý' })).json()
  assert.equal((await call('/groups', { kind: 'account', name: 'QUẢN LÝ' })).statusCode, 409)
  const create = () => call('/accounts', { uid: '00001', name: '=2', group_id: group.id })
  const responses = await Promise.all([create(), create()])
  assert.deepEqual(responses.map(x => x.statusCode).sort(), [201, 409])
  const id = responses.find(x => x.statusCode === 201)!.json().id
  await Promise.all([{ note: 'Đã duyệt' }, { status: 'AUTHORIZED' }].map(b => call('/accounts/' + id, b, 'PATCH')))
  await call('/accounts', { uid: '00002', name: 'B' })
  const csv = (await call('/accounts/export.csv?ids=' + id)).body
  assert.match(csv, /"'=2"/); assert.doesNotMatch(csv, /00002/)
  assert.match(csv, /Đã duyệt/); assert.match(csv, /AUTHORIZED/)
  await call('/groups/' + group.id, undefined, 'DELETE')
  const history = (await call('/accounts/' + id + '/history')).json()
  assert.deepEqual(history.items[0].changes, [{ field: 'group', old: group.id, new: null }])
  assert.equal(history.total, 4)
  assert.equal((await call('/accounts?q=ĐÃ')).json().total, 1)
  assert.equal((await call('/imports', { kind: 'accounts', format: 'csv', file_name: 'a', content: csv, on_duplicate: 'update', dry_run: false })).json().updated, 1)
  assert.equal((await call('/accounts/' + id)).json().name, '=2')
})
test('forbidden files, dry run and injected mid-import failure persist nothing', async t => {
  const { call, db, logs } = fixture(t)
  const payload = { format: 'txt', kind: 'accounts', content: '00001|A\n00002|B', file_name: 'a', dry_run: false, on_duplicate: 'update' }
  const bad = 'xs=fixture-value'
  const answer = await call('/imports', { ...payload, content: payload.content + '\n00003|' + bad })
  assert.equal(answer.json().error.code, 'FORBIDDEN_FIELD')
  assert(!answer.body.includes(bad))
  assert.equal((await call('/accounts', { name: bad, uid: '12345' })).statusCode, 400)
  assert.equal((await call('/imports', { ...payload, dry_run: true })).json().created, 2)
  db.db.exec("create trigger stop_import before insert on accounts when new.uid='00002' begin select raise(abort,'stop');end")
  assert.equal((await call('/imports', payload)).statusCode, 500)
  for (const k of ['accounts', 'changes', 'runs', 'activity', 'row_errors']) assert.equal(db.all('select * from ' + k).length, 0)
  assert(!logs().includes(bad))
})
test('browser-bound one-use state, paging, failure isolation, expiry, revocation and ciphertext', async t => {
  const graph = await graphFixture()
  t.after(() => { graph.close() })
  const { app, call, db, advance, logs } = fixture(t, graph.config)
  async function begin() {
    const auth = await call('/integrations/meta/authorize', undefined, 'POST')
    const cookie = String(auth.headers['set-cookie'])
    assert.match(cookie, /HttpOnly/); assert.match(cookie, /SameSite=Lax/)
    return { cookie: cookie.split(';')[0], state: new URL(auth.json().url).searchParams.get('state')! }
  }
  const finish = async ({ cookie, state }: Row) => (await app.inject({ url: '/api/v1/integrations/meta/callback?code=x&state=' + state, headers: { cookie } })).headers.location
  const first = await begin(), second = await begin()
  assert.match(String(await finish({ ...first, state: 'wrong' })), /failed/)
  assert.match(String(await finish({ ...first, cookie: second.cookie })), /failed/)
  assert.match(String(await finish(first)), /connected/)
  assert.match(String(await finish(first)), /failed/)
  advance(600001)
  assert.match(String(await finish(second)), /failed/)
  assert.equal(db.all('select id from pages').length, 2)
  const result = await call('/integrations')
  assert(!result.body.includes(graph.token))
  const id = result.json().items[0].id
  assert(!Buffer.from(db.one('select cipher from integrations')!.cipher).includes(graph.token))
  async function sync(mode: string) {
    graph.mode(mode)
    const job = (await call('/integrations/' + id + '/sync', undefined, 'POST')).json()
    assert.equal(job.state, 'RUNNING')
    await app.waitForSync()
    return db.one('select * from runs where id=?', job.id)!

  }
  assert.equal((await sync('down')).error_code, 'GRAPH_ERROR')
  assert.equal(graph.calls(), 3)
  assert.equal((await sync('limit')).error_code, 'RATE_LIMITED')
  assert.equal(db.all("select id from pages where status='AUTHORIZED'").length, 2)
  assert.equal((await sync('empty')).updated, 2)
  assert.equal(db.all("select id from pages where status='REVOKED'").length, 2)
  graph.mode('ok')
  app.syncDue()
  assert.equal(graph.calls(), 0)
  advance(86400000)
  app.syncDue()
  app.syncDue()
  await app.waitForSync()
  assert.equal(graph.calls(), 2)
  assert.equal(db.all("select id from runs where actor_name='system' and state='SUCCESS'").length, 1)
  graph.mode('expired')
  advance(86400000)
  app.syncDue()
  await app.waitForSync()
  assert.equal(db.one("select error_code from runs order by started_at desc limit 1")?.error_code, 'EXPIRED')
  assert.equal(db.one('select state from integrations')!.state, 'EXPIRED')
  assert(!logs().includes(graph.token))
})
test('large imports yield, keep one transaction, and cap row errors', async t => {
  const { call, db } = fixture(t)
  const content = Array.from({ length: 20000 }, (_, i) => i < 2000 ? 'bad' : String(i + 10000)).join('\n')
  const result = await call('/imports', { kind: 'accounts', format: 'txt', content, on_duplicate: 'skip', dry_run: false, file_name: 'large' })
  assert.equal(result.statusCode, 200)
  const body = result.json()
  assert.equal(body.created, 18000)
  assert.equal(body.errors.length, 100)
  assert.equal(body.failed, 2000)
  assert.equal(db.one('select count(*) n from row_errors')!.n, 1000)
  assert.equal(db.one('select count(*) n from changes')!.n, 18000)
})
test('unconfigured integration, no live calls', async t => {
  const { call } = fixture(t, { metaAppId: '', metaAppSecret: '', publicUrl: '', integrationKey: '' })
  const res = (await call('/integrations')).json()
  assert.equal(res.configured, false)
  assert.deepEqual(res.missing.sort(), ['INTEGRATION_KEY', 'META_APP_ID', 'META_APP_SECRET', 'PUBLIC_URL'])
  assert.equal((await call('/integrations/meta/authorize', undefined, 'POST')).statusCode, 409)
})

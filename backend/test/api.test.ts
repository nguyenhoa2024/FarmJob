import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { statSync, unlinkSync, mkdtempSync, rmdirSync, realpathSync, lstatSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { buildApp } from '../src/app.ts'
import { open, password, iso, type Row } from '../src/db.ts'
import { spec } from '../src/contract.ts'
import { sampler } from '../src/metrics.ts'

test('migration cycle, backup and restore', async () => {
  const base = resolve('../.farmjob-tmp')
  mkdirSync(base, { recursive: true, mode: 0o700 })
  assert.equal(realpathSync(base), base)
  assert.equal(statSync(base).dev, statSync('..').dev)
  const dir = mkdtempSync(base + '/restore-')
  const file = dir + '/copy.db'
  const store = open(':memory:')
  const files = new Map<string, number>()
  try {
    store.migrate()
    const applied = store.one("select count(*) n from migrations")!.n
    for (let i = 0; i < applied; i++) store.migrate(true)
    assert.equal(store.one("select count(*) n from migrations")!.n, 0)
    store.migrate()
    store.addUser('test', 'digest', 'admin', iso(0))
    await store.backup(file)
    files.set(file, lstatSync(file).ino)
    assert.equal(statSync(file).mode & 511, 384)
    const restored = open(file)
    try {
      restored.migrate()
      assert.equal(restored.one('select username from users')?.username, 'test')
      assert.equal(restored.one('pragma synchronous')?.synchronous, 2)
      assert.equal(restored.one('pragma journal_mode')?.journal_mode, 'wal')
      assert.equal(restored.one('pragma foreign_keys')?.foreign_keys, 1)
    } finally { restored.db.close() }
  } finally {
    store.db.close()
    for (const [p, ino] of files) {
      assert.equal(realpathSync(dir), dir)
      assert.equal(lstatSync(p).ino, ino)
      assert(lstatSync(p).isFile())
      unlinkSync(p)
    }
    rmdirSync(dir)
  }
})
test('API integration', async t => {
  let now = Date.now(), logs = ''
  const app = buildApp({ config: { devicesEnabled: true, dbPath: ':memory:', backupDir: resolve('../.farmjob-tmp'), coordinatorDbPath: '/missing' }, loops: false, clock: () => now, logStream: { write: line => { logs += line } } })
  t.after(() => app.close())
  const addr = await app.listen({ host: '127.0.0.1', port: 0 })
  const pass = randomUUID(), digest = await password(pass)
  const root = '/api/v1'
  async function call(method: string, path: string, headers: Record<string, string> = {}, payload?: Row, status?: number) {
    const r = await app.inject({ url: root + path, method: method as 'GET', headers, payload })
    if (status) assert.equal(r.statusCode, status, method + ' ' + path + ' ' + r.statusCode)
    return r
  }
  const users: Row = {}, ids: Row = {}
  for (const role of ['admin', 'operator', 'viewer']) {
    ids[role] = app.store.addUser(role, digest, role, iso(now))
    const r = await call('POST', '/auth/login', {}, { username: role, password: pass }, 200)
    users[role] = { cookie: r.headers['set-cookie']!.toString().split(';')[0], 'x-csrf-token': r.json().csrf_token }
  }
  const { admin, viewer, operator } = users
  await t.test('RBAC for all operations', async () => {
    for (const [template, operations] of Object.entries(spec.paths as Record<string, Row>)) {
      for (const [verb, op] of Object.entries(operations)) {
        if (verb === 'parameters') continue
        const path = template.replace('{id}', 'none'), method = verb.toUpperCase()
        if (op.security?.length === 0) {
          assert.notEqual((await call(method, path)).statusCode, 401)
          continue
        }
        await call(method, path, {}, undefined, 401)
        if (op.security?.[0].device) continue
        const adminOnly = path.startsWith('/integrations') || path.startsWith('/servers') || verb === 'delete' && !path.startsWith('/groups') || path === '/system/backups' || path.startsWith('/users') || path === '/activity/export.csv' || path === '/settings' && verb === 'patch'
        const operatorOnly = path === '/enrollment-codes' || path.endsWith('/export.csv') || verb !== 'get' && !path.startsWith('/auth')
        for (const role of ['viewer', 'operator', 'admin']) {
          const forbidden = role !== 'admin' && (adminOnly || role === 'viewer' && operatorOnly)
          if (path === '/stream') {
            const response = await fetch(addr + root + path, { headers: users[role] })
            assert.equal(response.status, 200); await response.body!.cancel()
            continue
          }
          const r = await call(method, path, verb === 'get' ? users[role] : { cookie: users[role].cookie })
          if (forbidden) {
            assert.equal(r.statusCode, 403)
            assert.equal(r.json().error.code, 'FORBIDDEN', path)
            await call(method, path, users[role], undefined, 403)
          }
          else if (verb !== 'get') assert.equal(r.json().error.code, 'CSRF', path)
          else assert([200, 404].includes(r.statusCode), path)
        }
      }
    }
  })
  await call('POST', '/auth/login', {}, { username: 'unknown', password: pass }, 401)
  await call('PATCH', '/users/' + ids.admin, admin, { disabled: true }, 409)
  await call('PATCH', '/settings', admin, { version: 1, min_app_version: '1.10' }, 200)
  await call('PATCH', '/settings', admin, { version: 1 }, 409)
  await call('PATCH', '/settings', admin, { version: 2, extra: true }, 400)
  await call('GET', '/devices?extra=true', admin, undefined, 400)
  const code = (await call('POST', '/enrollment-codes', operator, { label: 'demo' }, 201)).json().code
  const beat = { os_version: '18', app_version: '1.9', app_build: '123' }
  const enrollment = { ...beat, code, name: '=sum(1)', model: 'Phone', install_id: randomUUID() }
  const { device_id: id, device_token: token } = (await call('POST', '/device/enroll', {}, enrollment, 201)).json()
  await call('POST', '/device/enroll', {}, enrollment, 400)
  const device = { authorization: 'Bearer ' + token }
  const heartbeat = '/device/heartbeat', url = '/devices/' + id
  await call('POST', heartbeat, device, beat, 403)
  await call('POST', url + '/approve', operator, undefined, 200)
  await call('POST', heartbeat, device, { ...beat, extra: 1 }, 400)
  const stream = await fetch(addr + root + '/stream', { headers: viewer })
  const reader = stream.body!.getReader()
  assert((await call('POST', heartbeat, device, beat, 200)).json().outdated)
  let data = ''
  while (!data.includes('event: device.updated')) {
    const chunk = await reader.read()
    assert(!chunk.done)
    data += new TextDecoder().decode(chunk.value)
  }
  assert(data.includes('"last_ip":null'))
  assert.equal((await call('GET', url, viewer)).json().last_ip, null)
  assert.match((await call('GET', '/devices/export.csv', operator)).body, /"'=sum/)
  await call('PATCH', '/users/' + ids.viewer, admin, { disabled: true }, 200)
  while (!(await reader.read()).done) { }
  await call('GET', '/auth/me', viewer, undefined, 401)
  await t.test('parallel retry after lost ACK, conflict, invalid item', async () => {
    const event = { event_id: randomUUID(), occurred_at: iso(now), type: 'app.launched' }
    const batch = { schema_version: 1, events: [event, { ...event, extra: true }, { ...event, type: 'app.updated' }] }
    const path = '/device/events/batch'
    const replies = await Promise.all(Array.from({ length: 12 }, async () => {
      const r = await fetch(addr + root + path, { method: 'POST', headers: { ...device, 'content-type': 'application/json' }, body: JSON.stringify(batch) })
      assert.equal(r.status, 200)
      const { results } = await r.json() as Row
      assert.equal(results[1].code, 'INVALID_EVENT')
      assert.equal(results[2].code, 'ID_CONFLICT')
      return results[0].result
    }))
    assert.equal(replies.filter(x => x === 'accepted').length, 1)
    assert.equal(replies.filter(x => x === 'duplicate').length, 11)
    assert.equal((await call('POST', path, device, batch, 200)).json().results[0].result, 'duplicate')
    assert.equal((await call('GET', '/overview', admin)).json().events_24h.at(-1).count, 1)
  })
  now += 181000; app.detect(); app.detect()
  const alerts = async () => (await call('GET', '/alerts?state=OPEN', admin, undefined, 200)).json().items
  assert.equal((await alerts()).length, 1)
  await call('POST', '/alerts/' + (await alerts())[0].id + '/ack', operator, undefined, 200)
  app.detect()
  assert.equal((await alerts()).length, 0)
  await call('POST', heartbeat, device, beat, 200)
  assert.equal((await call('GET', '/alerts?state=ACKED', admin)).json().total, 0)
  const m = { ...sampler('/')(), cpu_percent: 99, mem_used_mb: 1, disk_used_gb: 0 }
  app.sample(m); app.sample(m)
  assert.equal((await alerts()).length, 0)
  app.sample(m); app.sample(m)
  assert.equal((await alerts()).length, 1)
  app.sample({ ...m, cpu_percent: 1 })
  assert.equal((await alerts()).length, 0)
  await call('GET', '/system/metrics', admin, undefined, 200)
  await call('POST', url + '/revoke', operator, undefined, 200)
  await call('POST', heartbeat, device, beat, 401)
  await call('POST', '/device/events/batch', device, { schema_version: 1, events: [{}] }, 401)
  const replacement = (await call('POST', '/enrollment-codes', operator, { label: 'replacement' }, 201)).json().code
  const renewed = (await call('POST', '/device/enroll', {}, { ...enrollment, code: replacement }, 201)).json()
  assert.equal(renewed.device_id, id)
  assert.notEqual(renewed.device_token, token)
  await call('POST', url + '/approve', operator, undefined, 200)
  await call('POST', heartbeat, device, beat, 401)
  await call('POST', heartbeat, { authorization: 'Bearer ' + renewed.device_token }, beat, 200)
  const audit = (await call('GET', '/activity/export.csv', admin, undefined, 200)).body
  for (const s of [pass, token, code, admin.cookie.split('=')[1], admin['x-csrf-token']]) assert(!(logs + audit).includes(s))
  assert(logs.length)
  await call('POST', '/auth/password', admin, { current_password: pass, new_password: randomUUID() }, 204)
  now += 43200000
  await call('GET', '/auth/me', admin, undefined, 401)
})

test('retention and bounded login/device traffic, shutdown with active SSE', async t => {
  let now = Date.now()
  const app = buildApp({ config: { devicesEnabled: true, dbPath: ':memory:', logLevel: 'silent' }, clock: () => now })
  t.after(() => app.close())
  const addr = await app.listen({ host: '127.0.0.1', port: 0 })
  const pass = randomUUID()
  app.store.addUser('admin', await password(pass), 'admin', iso(now))
  const login = () => app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: 'admin', password: pass } })
  const r = await login()
  for (let i = 1; i < 8; i++)assert.equal((await login()).statusCode, 200)
  const limited = await login()
  assert.equal(limited.statusCode, 429)
  assert.equal(limited.headers['retry-after'], '60')
  const { hash } = await import('../src/db.ts')
  const token = randomUUID()
  app.store.run("insert into devices(id,token,approval,app_version) values('1',?,'APPROVED','1')", hash(token))
  const send = () => app.inject({ method: 'POST', url: '/api/v1/device/heartbeat', headers: { authorization: 'Bearer ' + token }, payload: { os_version: '1', app_version: '1', app_build: '1' } })
  for (let i = 0; i < 120; i++)assert.equal((await send()).statusCode, 200)
  assert.equal((await send()).statusCode, 429)
  const stream = await fetch(addr + '/api/v1/stream', { headers: { cookie: String(r.headers['set-cookie']).split(';')[0] } })
  assert.equal(stream.status, 200)
  app.sample(sampler('/')())
  await app.store.purge(now + 7.5 * 86400000)
  assert(!app.store.one('select * from heartbeats'))
  assert(app.store.one('select * from metrics'))
  await app.store.purge(now + 9 * 86400000)
  assert(!app.store.one('select * from metrics'))
  await app.close()
  assert.match(await stream.text(), /connected/)
})

test('SPA fallback, JSON API errors and coordinator projection', async t => {
  const { writeFileSync } = await import('node:fs')
  const { DatabaseSync } = await import('node:sqlite')
  const base = resolve('../.farmjob-tmp')
  mkdirSync(base, { recursive: true, mode: 0o700 })
  assert.equal(realpathSync(base), base)
  assert.equal(statSync(base).dev, statSync('..').dev)
  const dir = mkdtempSync(base + '/spa-')
  const files = new Map<string, number>()
  t.after(() => {
    for (const [file, ino] of files) {
      assert.equal(realpathSync(dir), dir)
      assert.equal(lstatSync(file).ino, ino)
      assert(lstatSync(file).isFile())
      unlinkSync(file)
    }
    rmdirSync(dir)
  })
  const index = dir + '/index.html'
  writeFileSync(index, '<main>console</main>', { flag: 'wx' })
  files.set(index, lstatSync(index).ino)
  const coordinatorDbPath = dir + '/tasks.db'
  const coordinator = new DatabaseSync(coordinatorDbPath)
  files.set(coordinatorDbPath, lstatSync(coordinatorDbPath).ino)
  try {
    coordinator.exec(`create table tasks(id,title,priority,state,owner,reviewer,branch,generation,lease_expires_at,last_seen_at,commit_sha,blocked_reason,depends_on,updated_at);
      insert into tasks(id,depends_on) values ('FJ-02','["FJ-01"]')`)
  } finally { coordinator.close() }
  const app = buildApp({ config: { devicesEnabled: true, dbPath: ':memory:', staticDir: dir, coordinatorDbPath }, loops: false })
  t.after(() => app.close())
  assert.equal((await app.inject('/device/demo.v1')).body, '<main>console</main>')
  const missing = await app.inject('/api/unknown')
  assert.equal(missing.statusCode, 404)
  assert.equal(missing.json().error.request_id, missing.headers['x-request-id'])
  const pass = randomUUID()
  app.store.addUser('admin', await password(pass), 'admin', iso(Date.now()))
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: 'admin', password: pass } })
  const tasks = await app.inject({ url: '/api/v1/ai/tasks', headers: { cookie: String(r.headers['set-cookie']).split(';')[0] } })
  assert.deepEqual(tasks.json().items[0].depends_on, ['FJ-01'])
})

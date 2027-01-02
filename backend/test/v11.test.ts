import { graphFixture } from './graph.ts'
import { request } from 'node:http'
import { once } from 'node:events'
import { Ajv } from 'ajv'
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { fork, spawnSync } from 'node:child_process'
import { lstatSync, existsSync, symlinkSync, readdirSync } from 'node:fs'
import { buildApp } from '../src/app.ts'
import { hash, iso, open, password, type Row } from '../src/db.ts'
import { expand, spec } from '../src/contract.ts'
import { env } from '../src/config.ts'

import { workspace, taskFixture } from './workspace.ts'
function server(config: Row) {
  const app = buildApp({ config: { dbPath: ':memory:', logLevel: 'silent', ...config }, loops: false })
  const now = Date.now()
  function client(role: string) {
    const token = randomUUID()
    const id = app.store.addUser(token, 'fake', role, iso(now))
    app.store.run('insert into sessions values(?,?,?,?)', hash(token), id, now, now)
    const headers = { cookie: 'fj_session=' + token, 'x-csrf-token': hash('csrf:' + token) }
    const call = (path: string, method: 'GET' | 'POST' | 'PATCH' = 'GET', payload?: Row) => app.inject({ url: '/api/v1' + path, headers, method, payload })
    return Object.assign(call, { headers })
  }
  return { app, admin: client('admin'), viewer: client('viewer') }
}
test('default server, auth precedence and signed-in API document', async t => {
  assert.equal(env({}).devicesEnabled, true)
  const { app, admin, viewer } = server({ devicesEnabled: false })
  t.after(() => app.close())
  assert.equal((await admin('/auth/me')).json().modules.devices, false)
  assert.equal((await app.inject('/api/v1/devices')).statusCode, 401)
  assert.equal((await viewer('/enrollment-codes')).statusCode, 403)
  for (const [url, methods] of Object.entries(spec.paths as Record<string, Row>)) {
    if (!/^\/(device|enrollment-codes)/.test(url)) continue
    for (const method of Object.keys(methods)) {
      if (method === 'parameters') continue
      const r = await admin(url.replace('{id}', 'x'), method.toUpperCase() as 'GET')
      assert.equal(r.statusCode, 404, url)
      assert.equal(r.json().error.code, 'MODULE_DISABLED')
    }
  }
  assert.deepEqual((await viewer('/openapi.json')).json(), spec)
  const summary = (await admin('/overview')).json()
  assert.equal(summary.devices, null)
  assert.deepEqual(summary.versions, [])
})
test('numeric sort when enabled, disabling preserves devices and hides unresolved alerts', async t => {
  const { dir, track } = workspace(t)
  const dbPath = dir + '/existing.db'
  const on = server({ dbPath, devicesEnabled: true })
  track(dbPath)
  try {
    assert.equal((await on.admin('/auth/me')).json().modules.devices, true)
    for (const v of ['1.10', '1.9', '1.2.12']) on.app.store.run("insert into devices(id,app_version,approval) values(?,?,'APPROVED')", v, v)
    on.app.detect()
    const rows = (await on.admin('/devices?sort=app_version&order=asc')).json().items
    assert.deepEqual(rows.map((r: Row) => r.id), ['1.2.12', '1.9', '1.10'])
  } finally { await on.app.close() }
  const off = server({ dbPath, devicesEnabled: false })
  try {
    const db = off.app.store
    const alerts = db.all('select * from alerts')
    assert.equal(alerts.length, 3)
    db.run("insert into devices(id,app_version,approval) values('new','1','APPROVED')")
    const address = await off.app.listen({ host: '127.0.0.1', port: 0 })
    const stream = await fetch(address + '/api/v1/stream', { headers: off.viewer.headers })
    const reader = stream.body!.getReader()
    off.app.detect()
    await off.admin('/settings', 'PATCH', { version: 1, min_app_version: '2' })
    assert.equal((await off.admin('/overview')).json().alerts_open, 0)
    assert.equal((await off.admin('/alerts')).json().total, 0)
    assert.equal((await off.admin('/alerts/' + alerts[0].id + '/ack', 'POST')).statusCode, 404)
    assert.deepEqual(db.all('select * from alerts'), alerts)
    assert.equal(db.all('select * from devices').length, 4)
    for (let i = 0; i < 3; i++)off.app.sample({ cpu_percent: 99, load1: 1, mem_used_mb: 1, mem_total_mb: 10, swap_used_mb: 0, disk_used_gb: 1, disk_total_gb: 10 })
    assert.equal((await off.admin('/overview')).json().alerts_open, 1)
    assert.equal((await off.admin('/alerts')).json().items[0].type, 'HOST_CPU')
    let data = ''
    while (!data.includes('event: metrics.sample')) {
      const chunk = await reader.read()
      assert(!chunk.done)
      data += new TextDecoder().decode(chunk.value)
    }
    assert(!data.includes('event: device.updated'))
    await reader.cancel()
  } finally { await off.app.close() }
})
function cli(db: string, args: string[], enabled = false) {
  return spawnSync(process.execPath, ['src/cli.ts', ...args], { env: { ...process.env, DB_PATH: db, DEVICES_ENABLED: String(enabled) }, input: randomUUID(), encoding: 'utf8' })
}
test('seed-demo follows module flag and CLI restore checks migrations and target', t => {
  const { dir, track } = workspace(t)
  for (const enabled of [false, true]) {
    const file = dir + '/' + enabled + '.db'
    assert.equal(cli(file, ['seed-demo'], enabled).status, 0)
    const db = new DatabaseSync(track(file))
    try { assert.equal(db.prepare('select count(*) n from devices').get()!.n, enabled ? 5 : 0) } finally { db.close() }
  }
  const backup = dir + '/cli.db', target = dir + '/new.db', live = dir + '/untouched.db'
  assert.equal(cli(dir + '/false.db', ['backup', backup]).status, 0)
  track(backup)
  assert.equal(cli(live, ['restore', backup, target]).status, 0)
  track(target)
  assert.notEqual(cli(live, ['restore', backup, target]).status, 0)
  const db = new DatabaseSync(backup)
  db.exec("update migrations set checksum='changed'")
  db.close()
  assert.notEqual(cli(live, ['restore', backup, dir + '/bad.db']).status, 0)
  assert.notEqual(cli(live, ['restore', target, live]).status, 0)
  assert(!existsSync(live))
  assert(!existsSync(dir + '/bad.db'))
})
test('online backup permits ingestion, excludes partial files and symlinks, restores and audits', async t => {
  const { dir, track } = workspace(t)
  const dbPath = dir + '/live.db'
  const { app, admin } = server({ devicesEnabled: true, backupDir: dir, dbPath })
  track(dbPath)
  try {
    const db = app.store
    db.run("insert into devices(id,app_version,approval,token,note) values('d','1','APPROVED',?,zeroblob(8000000))", hash('token'))
    const path = '/system/backups'
    assert.equal((await admin(path, 'POST', { path: 'invalid' })).statusCode, 400)
    let done = false
    const pending = admin(path, 'POST').then(r => { done = true; return r })
    const busy = await admin(path, 'POST')
    assert.equal(busy.statusCode, 409)
    assert.equal(busy.json().error.code, 'BACKUP_RUNNING')
    assert.deepEqual((await admin(path)).json().items, [])
    const write = await app.inject({ url: '/api/v1/device/events/batch', method: 'POST', headers: { authorization: 'Bearer token' }, payload: { schema_version: 1, events: [{ event_id: randomUUID(), type: 'app.launched', occurred_at: iso(Date.now()) }] } })
    assert.equal(write.json().results[0].result, 'accepted')
    assert(!done)
    const response = await pending
    assert.equal(response.statusCode, 201)
    const item = response.json()
    const file = track(dir + '/' + item.name)
    assert.equal(lstatSync(file).mode & 511, 384)
    assert.equal(lstatSync(file).size, item.size_bytes)
    const link = dir + '/' + item.name.replace(/\d/, (d: string) => d === '0' ? '1' : '0')
    symlinkSync(file, link); track(link)
    assert.deepEqual((await admin(path)).json().items, [item])
    assert(db.one("select * from activity where action='backup.created'"))
    const restored = dir + '/restored.db'
    assert.equal(cli(dir + '/unused', ['restore', file, restored]).status, 0)
    const copy = new DatabaseSync(track(restored))
    try {
      assert.equal(copy.prepare('pragma integrity_check').get()!.integrity_check, 'ok')
      assert(copy.prepare("select id from devices where id='d'").get())
    } finally { copy.close() }
    const before = readdirSync(dir)
    db.run("update migrations set checksum='wrong'")
    assert.equal((await admin(path, 'POST')).statusCode, 500)
    assert.deepEqual(readdirSync(dir), before)
  } finally { await app.close() }
})


test('APP_ENV is closed', () => {
  assert.equal(env({}).environment, 'production')
  assert.equal(env({ APP_ENV: 'staging' }).environment, 'staging')
  for (const APP_ENV of ['', 'dev', 'Production']) assert.throws(() => env({ APP_ENV }), /APP_ENV/)
})

for (const devicesEnabled of [true, false]) test('response contract devices=' + devicesEnabled, async t => {
  const { dir, track } = workspace(t)
  const coordinatorDbPath = taskFixture(dir, track)
  const graph = await graphFixture()
  t.after(() => { graph.close() })
  const environment = devicesEnabled ? 'staging' : 'production'
  const app = buildApp({
    loops: false, config: {
      ...graph.config, devicesEnabled, environment, backupDir: dir,
      coordinatorDbPath, dbPath: ':memory:', logLevel: 'silent'
    }
  })
  const base = await app.listen({ host: '127.0.0.1', port: 0 }) + '/api/v1'
  const ajv = new Ajv({ strict: false })
  const pending = new Set<string>()
  const headers: Record<string, string> = {}
  let browser = ''
  let id = 'none'
  async function call(path: string, method = 'get', payload?: Row, error?: number): Promise<Row> {
    const key = method + ' ' + path
    const responses = spec.paths[path][method].responses
    const r = await fetch(base + path.replace('{id}', id), {
      method: method.toUpperCase(), headers: {
        ...headers, ...(payload && { 'content-type': 'application/json' })
      }, body: JSON.stringify(payload)
    })
    if (path.endsWith('/authorize') && !error) browser = r.headers.get('set-cookie')!.split(';')[0]
    const status = error ?? Number(Object.keys(responses).find(k => /^2\d\d$/.test(k)))
    assert.equal(r.status, status, key + ' got ' + r.status)
    const response = expand(responses[status] ?? responses[Math.floor(status / 100) + 'XX'])
    let body: any
    if (status === 204) {
      assert.equal(await r.text(), '')
      assert(!r.headers.has('content-type'))
    } else {
      const media = r.headers.get('content-type')!.split(';')[0]
      if (media === 'text/event-stream') {
        const reader = r.body!.getReader()
        body = new TextDecoder().decode((await reader.read()).value)
        await reader.cancel()
      } else body = media === 'application/json' ? await r.json() : await r.text()
      if (path === '/system/backups' && status === 201) track(dir + '/' + body.name)
      const schema = response.content?.[media]?.schema
      if (schema) {
        if (media === 'application/json') {
          assert.equal(schema.type, 'object', key)
          assert.equal(schema.additionalProperties, false, key)
          assert(schema.required.length, key)
        } else assert.equal(schema.type, 'string', key)
        assert(ajv.validate(schema, body), key + ' ' + ajv.errorsText())
      }
      if (path === '/auth/login' && !error) {
        headers.cookie = r.headers.get('set-cookie')!.split(';')[0]
        headers['x-csrf-token'] = (body as Row).csrf_token
      }
      if (error) assert.equal((body as Row).error.request_id, r.headers.get('x-request-id'))
      if (path === '/openapi.json' && !error) assert.deepEqual(body, spec)
    }
    if (!error) pending.delete(key)
    if (!devicesEnabled && error === 404 && !path.startsWith('/phone/')) {
      assert.equal(body.error.code, 'MODULE_DISABLED')
      pending.delete(key)
    }
    return body
  }
  try {
    const pass = randomUUID()
    app.sample({
      cpu_percent: 1, load1: 1, mem_used_mb: 1, mem_total_mb: 100,
      swap_used_mb: 0, disk_used_gb: 1, disk_total_gb: 10
    })
    app.store.addUser('admin', await password(pass), 'admin', iso(Date.now()))
    for (const [path, ops] of Object.entries(spec.paths as Record<string, Row>)) {
      for (const [method, op] of Object.entries(ops)) {
        if (method === 'parameters') continue
        pending.add(method + ' ' + path)
        if (op.security?.length === 0) {
          if (method === 'post') await call(path, method, {}, !devicesEnabled && path === '/device/enroll' ? 404 : 400)
        } else await call(path, method, undefined, !devicesEnabled && op.security?.[0].device && !path.startsWith('/phone/') ? 404 : 401)
      }
    }
    await call('/health/live')
    await call('/health/ready')
    assert.equal((await call('/auth/login', 'post', { username: 'admin', password: pass })).environment, environment)
    assert.equal((await call('/auth/me')).environment, environment)
    await call('/settings', 'patch', { version: (await call('/settings')).version })
    id = (await call('/users', 'post', { username: 'test', password: pass, role: 'viewer' })).id
    await call('/users/{id}', 'patch', { disabled: true })
    if (devicesEnabled) {
      const { code } = await call('/enrollment-codes', 'post', { label: 'test' })
      const version = { app_version: '1', app_build: '1', os_version: '16' }
      const device = await call('/device/enroll', 'post', { code, ...version, install_id: randomUUID(), name: 'test', model: 'phone' })
      id = device.device_id
      headers.authorization = 'Bearer ' + device.device_token
      await call('/devices/{id}/approve', 'post')
      await call('/device/heartbeat', 'post', version)
      await call('/device/events/batch', 'post', { schema_version: 1, events: [{}, { event_id: randomUUID(), type: 'app.launched', occurred_at: iso(Date.now()) }] })
      await call('/devices/{id}/connections')
      await call('/devices/bulk', 'post', { ids: [id], action: 'set_group', group_id: null })
      await call('/devices/{id}/heartbeats')
      await call('/devices/{id}', 'patch', { note: 'note' })
      for (const path of ['/devices/{id}', '/devices', '/devices/export.csv', '/enrollment-codes']) await call(path)
      await call('/devices/{id}/revoke', 'post')
    } else for (const key of pending) {
      const [method, path] = key.split(' ')
      if (/^\/(device|enrollment)/.test(path)) await call(path, method, undefined, 404)
    }
    // Phone API — works with or without devicesEnabled
    const reg = await call('/phone/register', 'post', { install_id: randomUUID(), name: 'lua-test' })
    // Approve the phone device so heartbeat/page-sync work
    app.store.run("update devices set approval='APPROVED' where id=?", reg.device_id)
    const phoneHeaders = { authorization: 'Bearer ' + reg.device_token }
    const savedHeaders = { ...headers }
    Object.assign(headers, phoneHeaders)
    await call('/phone/heartbeat', 'post', {})
    const syncResult = await call('/phone/page-sync', 'post', { sync_id: randomUUID(), account: { uid: '999' }, pages: [{ uid: '111' }] })
    await call('/phone/sync-status')
    await call('/phone/jobs/pull', 'post', { limit: 1 })
    await call('/phone/jobs/report', 'post', { job_id: 'none', status: 'SUCCESS' }, 404)
    pending.delete('post /phone/jobs/report')
    Object.assign(headers, savedHeaders)
    // Website jobs/sync routes
    await call('/jobs/interaction-stats')
    if (devicesEnabled) {
      const job = await call('/jobs', 'post', { device_id: reg.device_id, action: 'check_page', payload: {} })
      id = job.id
      await call('/jobs/{id}')
      await call('/jobs/{id}', 'delete')
      for (const p of ['/jobs', '/sync/page-runs']) await call(p)
      id = syncResult.run_id
      await call('/sync/page-runs/{id}')
      // Device management routes — use the phone device (approved, not revoked)
      id = reg.device_id
      await call('/devices/{id}', 'delete')
      await call('/devices/{id}/restore', 'post')
      await call('/devices/scan', 'post', {})
      await call('/devices', 'post', { name: 'manual' })
    } else {
      // exercise jobs and sync routes even with devices off
      const offJob = await call('/jobs', 'post', { device_id: reg.device_id, action: 'check_page', payload: {} })
      for (const p of ['/jobs', '/sync/page-runs']) await call(p)
      id = offJob.id
      await call('/jobs/{id}')
      await call('/jobs/{id}', 'delete')
      id = syncResult.run_id
      await call('/sync/page-runs/{id}')
    }
    // Server management
    const srv = await call('/servers', 'post', { name: 'test-nvc' })
    id = srv.id
    await call('/servers')
    await call('/servers/{id}')
    await call('/servers/{id}', 'patch', { name: 'renamed' })
    // Action endpoints fail with NO_API_KEY (no INTEGRATION_KEY in test env)
    await call('/servers/{id}/fetch-jobs', 'post', { uid: '1', device_id: 'x' }, 400)
    pending.delete('post /servers/{id}/fetch-jobs')
    await call('/servers/{id}/complete-job', 'post', { job_id: 'x' }, 400)
    pending.delete('post /servers/{id}/complete-job')
    await call('/servers/{id}/skip-job', 'post', { job_id: 'x' }, 400)
    pending.delete('post /servers/{id}/skip-job')
    await call('/servers/{id}/profile', 'get', undefined, 400)
    pending.delete('get /servers/{id}/profile')
    await call('/servers/{id}', 'delete')

    id = (await call('/accounts', 'post', { uid: '99999', name: 'TempAcct' })).id
    await call('/accounts/{id}/pages')
    await call('/accounts/{id}', 'delete')
    id = randomUUID()
    app.store.repo.openAlert(id, 'HOST_CPU', 'critical', null, null, 99, iso(Date.now()))
    await call('/alerts/{id}/ack', 'post')
    await call('/alerts/{id}/ack', 'post', undefined, 409)
    const csrf = headers['x-csrf-token']
    headers['x-csrf-token'] = 'wrong'
    await call('/stream', 'get', undefined, 403)
    headers['x-csrf-token'] = csrf
    await call('/system/backups', 'post')
    for (const path of ['/system/backups', '/users', '/alerts', '/overview', '/system/metrics', '/activity', '/activity/export.csv', '/stream', '/ai/tasks', '/openapi.json']) await call(path)
    for (const path of ['/permissions', '/sync/status', '/sync/runs', '/stats', '/groups']) await call(path)
    id = (await call('/groups', 'post', { kind: 'account', name: 'Mẫu' })).id
    await call('/groups/{id}', 'patch', { note: 'Đổi' })
    await call('/groups/{id}', 'delete')
    for (const kind of ['accounts', 'pages']) {
      const path = '/' + kind
      id = (await call(path, 'post', { uid: '00234', name: 'Mẫu' })).id
      await call(path + '/bulk', 'post', { ids: [id], action: 'set_status', status: 'AUTHORIZED' })
      await call(path + '/{id}', 'patch', { note: 'Mới' })
      for (const suffix of ['', '/{id}', '/{id}/history', '/export.csv']) await call(path + suffix)
      await call(path + '/{id}', 'delete')
    }
    id = (await call('/imports', 'post', { kind: 'accounts', format: 'txt', file_name: 'a', content: '00123|Tên', on_duplicate: 'skip', dry_run: false })).run_id
    await call('/sync/runs/{id}/errors')
    const login = await call('/integrations/meta/authorize', 'post')
    const state = new URL(login.url).searchParams.get('state')
    const cb = '/integrations/meta/callback'
    const redirect = await fetch(base + cb + '?state=' + state + '&code=test', { redirect: 'manual', headers: { cookie: browser } })
    assert.equal(redirect.status, 302)
    assert.equal(redirect.headers.get('location'), '/#/integrations?result=connected')
    pending.delete('get ' + cb)
    id = (await call('/integrations')).items[0].id
    await call('/integrations/{id}', 'patch', { account_id: null })
    const job = await call('/integrations/{id}/sync', 'post')
    await app.waitForSync()
    assert.equal(app.store.one('select state from runs where id=?', job.id)?.state, 'SUCCESS')
    await call('/integrations/{id}/disconnect', 'post')
    await call('/auth/password', 'post', { current_password: pass, new_password: randomUUID() })
    await call('/auth/logout', 'post')
    assert.deepEqual([...pending], [])
  } finally { await app.close() }
})


test('SIGTERM drains streams and an in-flight write', { timeout: 9000 }, async t => {
  const { dir, track } = workspace(t)
  const file = dir + '/shutdown.db'
  const store = open(file)
  track(file)
  store.migrate()
  const now = Date.now()
  const user = store.addUser('admin', 'fake', 'admin', iso(now))
  store.run('insert into sessions values(?,?,?,?)', hash('session'), user, now, now)
  store.db.close()
  const child = fork('src/main.ts', [], { execArgv: [], env: { DB_PATH: file, HOST: '127.0.0.1', PORT: '0', LOG_LEVEL: 'silent' } })
  const exit = once(child, 'exit')
  const timeout = setTimeout(() => child.kill('SIGKILL'), 8000)
  try {
    const url = (await Promise.race([once(child, 'message'), exit]))[0] + '/api/v1'
    const headers = { cookie: 'fj_session=session', 'x-csrf-token': hash('csrf:session') }
    const streams = await Promise.all([1, 2].map(() => fetch(url + '/stream', { headers })))
    for (const stream of streams) assert.equal(stream.status, 200)
    const req = request(url + '/settings', {
      method: 'PATCH', headers: {
        ...headers,
        expect: '100-continue', 'content-type': 'application/json'
      }
    })
    const response = once(req, 'response')
    req.flushHeaders()
    await once(req, 'continue')
    req.write('{"version":1,')
    const start = performance.now()
    child.kill('SIGTERM')
    for (const stream of streams) assert.match(await stream.text(), /^: connected/)
    req.end('"cpu_alert_percent":77}')
    const [res] = await response
    res.resume()
    assert.equal(res.statusCode, 200)
    assert.deepEqual(await exit, [0, null])
    assert(performance.now() - start < 5000)
    const reopened = open(file)
    try { assert.equal(reopened.repo.settings()!.cpu_alert_percent, 77) }
    finally { reopened.db.close() }
  } finally {
    clearTimeout(timeout)
    if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL')
    await exit
  }
})

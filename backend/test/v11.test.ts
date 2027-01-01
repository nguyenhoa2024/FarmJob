import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { mkdirSync, mkdtempSync, lstatSync, realpathSync, unlinkSync, rmdirSync, existsSync, symlinkSync, readdirSync } from 'node:fs'
import { buildApp } from '../src/app.ts'
import { hash, iso, type Row } from '../src/db.ts'
import { spec } from '../src/contract.ts'
import { env } from '../src/config.ts'

function workspace(t: TestContext) {
  const base = resolve('../.farmjob-tmp')
  mkdirSync(base, { recursive: true, mode: 0o700 })
  assert.equal(realpathSync(base), base)
  assert.equal(lstatSync(base).dev, lstatSync('..').dev)
  const dir = mkdtempSync(base + '/v11-')
  const files = new Map<string, number>()
  function track(file: string) {
    files.set(file, lstatSync(file).ino)
    return file
  }
  t.after(() => {
    for (const [file, ino] of files) {
      assert.equal(realpathSync(dir), dir)
      assert.equal(lstatSync(file).ino, ino)
      assert.equal(lstatSync(file).dev, lstatSync(dir).dev)
      unlinkSync(file)
    }
    rmdirSync(dir)
  })
  return { dir, track }
}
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
  const { app, admin, viewer } = server({ devicesEnabled: env({}).devicesEnabled })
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

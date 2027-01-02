import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { buildApp } from '../src/app.ts'
import { password, iso, type Row } from '../src/db.ts'

test('Phone API — register, heartbeat, page-sync, jobs', async t => {
  let now = Date.now()
  const app = buildApp({
    config: { devicesEnabled: true, dbPath: ':memory:', backupDir: '/tmp', coordinatorDbPath: '/missing' },
    loops: false,
    clock: () => now,
    logStream: { write: () => {} },
  })
  t.after(() => app.close())
  const addr = await app.listen({ host: '127.0.0.1', port: 0 })
  const pass = randomUUID(), digest = await password(pass)
  const root = '/api/v1'
  app.store.addUser('admin', digest, 'admin', iso(now))

  async function call(method: string, path: string, headers: Record<string, string> = {}, payload?: Row, status?: number) {
    const r = await app.inject({ url: root + path, method: method as 'GET', headers, payload })
    if (status) assert.equal(r.statusCode, status, `${method} ${path} → ${r.statusCode}`)
    return r
  }

  const loginRes = await call('POST', '/auth/login', {}, { username: 'admin', password: pass }, 200)
  const admin = { cookie: loginRes.headers['set-cookie']!.toString().split(';')[0], 'x-csrf-token': loginRes.json().csrf_token }

  await t.test('register — creates a new device', async () => {
    const r = await call('POST', '/phone/register', {}, {
      name: 'iPhone 15',
      install_id: randomUUID(),
      model: 'iPhone15,2',
      ios_version: '18.2',
      app_version: '2.0.1',
    }, 200)
    const body = r.json()
    assert.ok(body.device_id)
    assert.equal(body.approval, 'PENDING')
    assert.equal(body.message, 'REGISTERED')
  })

  await t.test('register — validation fails without install_id', async () => {
    await call('POST', '/phone/register', {}, { name: 'Phone' }, 400)
  })

  await t.test('register — validation fails without name', async () => {
    await call('POST', '/phone/register', {}, { install_id: randomUUID() }, 400)
  })

  let deviceId: string, deviceToken: string

  await t.test('register and approve — full flow', async () => {
    const installId = randomUUID()
    const r = await call('POST', '/phone/register', {}, {
      name: 'Test Phone',
      install_id: installId,
      model: 'TestModel',
      ios_version: '18.0',
      app_version: '2.0.0',
    }, 200)
    const body = r.json()
    deviceId = body.device_id
    assert.ok(deviceId)
    assert.ok(body.device_token, 'register should return device_token')
    deviceToken = body.device_token

    await call('POST', `/devices/${deviceId}/approve`, admin, undefined, 200)

    const device = (await call('GET', `/devices/${deviceId}`, admin)).json()
    assert.equal(device.approval, 'APPROVED')
    assert.equal(device.source, 'lua')
  })

  const device = () => ({ authorization: 'Bearer ' + deviceToken })

  await t.test('heartbeat — updates device info', async () => {
    const r = await call('POST', '/phone/heartbeat', device(), {
      ios_version: '18.1',
      app_version: '2.0.1',
      battery_level: 85,
      free_disk_mb: 1024,
      account_uid: '100012345',
    }, 200)
    const body = r.json()
    assert.ok(body.server_time)
    assert.ok(typeof body.heartbeat_interval_seconds === 'number')

    const dev = (await call('GET', `/devices/${deviceId}`, admin)).json()
    assert.equal(dev.account_uid, '100012345')
  })

  await t.test('heartbeat — rejected without auth', async () => {
    await call('POST', '/phone/heartbeat', {}, {
      ios_version: '18.0',
      app_version: '2.0.0',
    }, 401)
  })

  await t.test('page-sync — syncs pages for an account', async () => {
    const syncId = randomUUID()
    const r = await call('POST', '/phone/page-sync', device(), {
      sync_id: syncId,
      schema_version: 1,
      account: { uid: '100012345', name: 'Test Account' },
      pages: [
        { uid: '200001', name: 'Page Alpha', status: 'LIVE' },
        { uid: '200002', name: 'Page Beta', status: 'DIE' },
        { uid: '200003', name: 'Page Gamma', status: 'UNKNOWN' },
      ],
    }, 200)
    const body = r.json()
    assert.equal(body.sync_id, syncId)
    assert.equal(body.status, 'ACCEPTED')
    assert.equal(body.total_pages, 3)
    assert.equal(body.new_pages, 3)
    assert.equal(body.updated_pages, 0)
    assert.equal(body.removed_pages, 0)
  })

  await t.test('page-sync — duplicate sync_id is rejected', async () => {
    const syncId = randomUUID()
    await call('POST', '/phone/page-sync', device(), {
      sync_id: syncId,
      account: { uid: '100012345', name: 'Test Account' },
      pages: [{ uid: '200001', name: 'Page Alpha', status: 'LIVE' }],
    }, 200)

    const r2 = await call('POST', '/phone/page-sync', device(), {
      sync_id: syncId,
      account: { uid: '100012345', name: 'Test Account' },
      pages: [{ uid: '200001', name: 'Page Alpha', status: 'LIVE' }],
    }, 200)
    assert.equal(r2.json().status, 'DUPLICATE')
  })

  await t.test('page-sync — missing pages marked STALE', async () => {
    const r = await call('POST', '/phone/page-sync', device(), {
      sync_id: randomUUID(),
      account: { uid: '100012345', name: 'Test Account' },
      pages: [
        { uid: '200001', name: 'Page Alpha', status: 'LIVE' },
      ],
    }, 200)
    assert.equal(r.json().removed_pages, 2)

    const page2 = app.store.one("select check_status from pages where uid='200002'") as Row | undefined
    assert.equal(page2?.check_status, 'STALE')
  })

  await t.test('sync-status — returns recent syncs', async () => {
    const r = await call('GET', '/phone/sync-status', device(), undefined, 200)
    const body = r.json()
    assert.equal(body.device_id, deviceId)
    assert.ok(body.last_sync)
    assert.ok(body.recent_syncs.length >= 1)
  })

  await t.test('page-sync — validation fails without sync_id', async () => {
    const r = await call('POST', '/phone/page-sync', device(), {
      account: { uid: '100012345', name: 'Test Account' },
      pages: [],
    })
    assert.equal(r.statusCode, 400)
  })

  await t.test('page-sync — validation fails without account', async () => {
    const r = await call('POST', '/phone/page-sync', device(), {
      sync_id: randomUUID(),
      pages: [],
    })
    assert.equal(r.statusCode, 400)
  })

  await t.test('jobs — create and list via website API', async () => {
    const r = await call('POST', '/jobs', admin, {
      device_id: deviceId,
      action: 'check_page',
      payload: { page_uid: '200001' },
    }, 201)
    const body = r.json()
    assert.ok(body.id)
    assert.ok(['CREATED', 'QUEUED'].includes(body.status))
    assert.equal(body.action, 'check_page')

    const list = await call('GET', '/jobs', admin, undefined, 200)
    assert.ok(list.json().items.length >= 1)
  })

  await t.test('jobs — pull pending job from device', async () => {
    const r = await call('POST', '/phone/jobs/pull', device(), {
      limit: 5,
    }, 200)
    const body = r.json()
    assert.ok(body.jobs.length >= 1, 'should have at least one job')
    const job = body.jobs[0]
    assert.equal(job.action, 'check_page')
    assert.ok(['CLAIMED', 'RUNNING'].includes(job.status), `job status should be CLAIMED or RUNNING, got ${job.status}`)
  })

  await t.test('jobs — report job result', async () => {
    const list = await call('GET', '/jobs', admin, undefined, 200)
    const claimedJob = list.json().items.find((j: Row) => j.status === 'CLAIMED' || j.status === 'RUNNING')
    assert.ok(claimedJob, 'should have a claimed/running job')

    const r = await call('POST', '/phone/jobs/report', device(), {
      job_id: claimedJob.id,
      status: 'SUCCESS',
      result_code: 'PAGE_LIVE',
    }, 200)
    assert.equal(r.json().status, 'SUCCESS')
  })

  await t.test('jobs — cancel unclaimed job', async () => {
    const cr = await call('POST', '/jobs', admin, {
      device_id: deviceId,
      action: 'check_page',
      payload: { page_uid: '200002' },
    }, 201)
    const jobId = cr.json().id

    const r = await call('DELETE', `/jobs/${jobId}`, admin, undefined, 200)
    assert.equal(r.json().status, 'CANCELLED')
  })

  await t.test('jobs — idempotency key prevents duplicates', async () => {
    const key = randomUUID()
    const r1 = await call('POST', '/jobs', admin, {
      device_id: deviceId,
      action: 'check_page',
      payload: { page_uid: '200003' },
      idempotency_key: key,
    }, 201)

    const r2 = await call('POST', '/jobs', admin, {
      device_id: deviceId,
      action: 'check_page',
      payload: { page_uid: '200003' },
      idempotency_key: key,
    }, 200)
    assert.equal(r1.json().id, r2.json().id)
  })

  await t.test('website sync/page-runs endpoint', async () => {
    const r = await call('GET', '/sync/page-runs', admin, undefined, 200)
    assert.ok(r.json().items.length >= 1)
  })

  await t.test('re-registration after revoke', async () => {
    await call('POST', `/devices/${deviceId}/revoke`, admin, undefined, 200)

    const installId = app.store.one('select install_id from devices where id=?', deviceId) as Row
    const r = await call('POST', '/phone/register', {}, {
      name: 'Test Phone Reregistered',
      install_id: installId.install_id,
      model: 'TestModel',
      ios_version: '18.2',
      app_version: '2.1.0',
    }, 200)
    assert.equal(r.json().device_id, deviceId)
    assert.equal(r.json().approval, 'PENDING')
    assert.equal(r.json().message, 'REGISTERED')
  })
})

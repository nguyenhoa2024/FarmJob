import test from 'node:test'
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, realpathSync, statSync, lstatSync, existsSync, unlinkSync, rmdirSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { open, hash, iso } from '../src/db.ts'
import { buildApp } from '../src/app.ts'

test('parallel SQLite writers, live backup, SIGKILL and recovery', { timeout: 15000 }, async t => {
  const base = resolve('../.farmjob-tmp')
  mkdirSync(base, { recursive: true, mode: 0o700 })
  assert.equal(realpathSync(base), base)
  assert.equal(statSync(base).dev, statSync('..').dev)
  const dir = mkdtempSync(base + '/writers-')
  const file = dir + '/app.db', copy = dir + '/copy.db'
  const files = new Map<string, number>()
  function record(path: string) {
    for (const suffix of ['', '-shm', '-wal']) if (existsSync(path + suffix)) files.set(path + suffix, lstatSync(path + suffix).ino)
  }
  const app = buildApp({ config: { devicesEnabled: true, dbPath: file, logLevel: 'silent' }, loops: false })
  record(file)
  const child = fork('test/writer.ts', [file], { execArgv: [] })
  const remoteReady = once(child, 'message')
  const extra = fork('test/writer.ts', [file], { execArgv: [] })
  const extraReady = once(extra, 'message')
  const extraExit = once(extra, 'exit')
  const exit = once(child, 'exit')
  t.after(async () => {
    if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL')
    if (extra.exitCode === null && !extra.signalCode) extra.kill()
    await extraExit
    await exit
    await app.close()
    for (const [path, ino] of files) if (existsSync(path)) {
      assert.equal(realpathSync(dir), dir)
      assert.equal(lstatSync(path).ino, ino)
      assert(lstatSync(path).isFile())
      unlinkSync(path)
    }
    rmdirSync(dir)
  })
  const remote = (await remoteReady)[0]
  const local = await app.listen({ host: '127.0.0.1', port: 0 })
  app.store.run("insert into devices(id,token,approval,app_version) values('d',?,'APPROVED','1')", hash('test'))
  const acked = new Set<string>()
  async function send(origin: string, n = 1) {
    const events = Array.from({ length: n }, () => ({ event_id: randomUUID(), type: 'app.launched', occurred_at: iso(Date.now()) }))
    const res = await fetch(origin + '/api/v1/device/events/batch', { method: 'POST', headers: { authorization: 'Bearer test', 'content-type': 'application/json' }, body: JSON.stringify({ events, schema_version: 1 }) })
    assert.equal(res.status, 200)
    for (const result of (await res.json() as any).results) {
      assert.equal(result.result, 'accepted')
      acked.add(result.event_id)
    }
  }
  await Promise.all([local, remote, (await extraReady)[0]].map(async origin => {
    for (let i = 0; i < 35; i++) {
      await send(origin)
      if (origin === local && i === 4) {
        const before = [...acked]
        await app.store.backup(copy); record(copy)
        const restored = open(copy)
        try {
          assert.equal(restored.one('pragma integrity_check')?.integrity_check, 'ok')
          const ids = new Set(restored.all('select event_id from events').map(r => r.event_id))
          for (const id of before) assert(ids.has(id))
          assert.equal(restored.one('select sum(count) n from hourly')!.n, ids.size)
        } finally { restored.db.close() }
      }
    }
  }))
  assert.equal(acked.size, 105)
  await app.close()
  extra.kill()
  await extraExit
  const armed = once(child, 'message')
  child.send('arm')
  await armed
  await assert.rejects(send(remote, 100), TypeError)
  assert.equal((await exit)[1], 'SIGKILL')
  const recovered = open(file)
  try {
    recovered.migrate()
    assert.equal(recovered.one('select count(*) n from events')!.n, acked.size)
    assert.equal(recovered.one('pragma integrity_check')?.integrity_check, 'ok')
    for (const id of acked) assert.equal(recovered.one('select count(*) n from events where event_id=?', id)?.n, 1)
    assert.equal(recovered.one('select sum(count) n from hourly')?.n, recovered.one('select count(*) n from events')?.n)
  } finally { recovered.db.close() }
})

test('slow statement logger never includes values or SQL', () => {
  const lines: string[] = []
  const store = open(':memory:', name => lines.push(name))
  try {
    store.db.function('delay', () => { const end = performance.now() + 110; while (performance.now() < end) { }; return 1 })
    store.one('select delay(),?', 'sensitive')
    store.migrate()
    store.db.exec('create temp trigger slow_user after insert on users begin select delay(); end')
    store.addUser('sensitive', 'private', 'viewer', iso(0))
    assert.deepEqual(lines, ['one', 'addUser'])
  } finally { store.db.close() }
})

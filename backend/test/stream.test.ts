import test from 'node:test'
import assert from 'node:assert/strict'
import { buildApp } from '../src/app.ts'
import { iso, hash } from '../src/db.ts'
import { connect } from 'node:net'
import { once } from 'node:events'

test('reading stream survives 300 long notes while stalled socket is bounded', { timeout: 15000 }, async t => {
  const app = buildApp({ config: { devicesEnabled: true, dbPath: ':memory:', logLevel: 'silent' }, loops: false })
  t.after(() => app.close())
  const addr = await app.listen({ host: '127.0.0.1', port: 0 })
  const db = app.store, now = Date.now()
  const uid = db.addUser('alice', 'unused', 'admin', iso(now))
  db.run('insert into sessions values(?,?,?,?)', hash('session'), uid, now, now)
  for (let i = 0; i < 300; i++)db.run('insert into devices(id,note,app_version) values(?,?,?)', String(i), 'x'.repeat(500), '1')
  const headers = { cookie: 'fj_session=session', 'x-csrf-token': hash('csrf:session') }
  const slow = connect(Number(new URL(addr).port), '127.0.0.1')
  t.after(() => { slow.destroy() })
  slow.write('GET /api/v1/stream HTTP/1.1\r\nHost: localhost\r\nCookie: fj_session=session\r\n\r\n')
  await once(slow, 'readable')
  const r = await fetch(addr + '/api/v1/stream', { headers })
  assert.equal(app.streamCount(), 2)
  const reader = r.body!.getReader()
  for (let version = 1; version <= 40; version++) {
    const result = await app.inject({ method: 'PATCH', url: '/api/v1/settings', headers, payload: { version } })
    assert.equal(result.statusCode, 200)
    let data = ''
    while (data.split('event: device.updated').length < 301 || !data.endsWith('\n\n')) {
      const chunk = await reader.read()
      assert(!chunk.done)
      data += new TextDecoder().decode(chunk.value)
    }
    if (app.streamCount() === 1) break
  }
  assert.equal(app.streamCount(), 1)
  await reader.cancel()
})

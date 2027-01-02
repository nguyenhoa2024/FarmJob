import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { buildApp } from '../src/app.ts'
import { hash, iso, password, type Row } from '../src/db.ts'

function server(t: TestContext) {
  const app = buildApp({ config: { dbPath: ':memory:', logLevel: 'silent', devicesEnabled: true }, loops: false })
  t.after(() => app.close())
  const now = Date.now()
  function login(id: string) {
    const token = randomUUID()
    app.store.run('insert into sessions values(?,?,?,?)', hash(token), id, now, now)
    return { cookie: 'fj_session=' + token, 'x-csrf-token': hash('csrf:' + token) }
  }
  const user = (name: string, role: string) => app.store.addUser(name, 'secret-digest', role, iso(now))
  async function get(path: string, headers: Row) {
    const r = await app.inject({ url: '/api/v1' + path, headers })
    return { status: r.statusCode, body: r.json(), text: r.body }
  }
  return { app, login, user, get }
}

for (const list of ['users', 'enrollment-codes']) test(list + ' are paged by the server', async t => {
  const { app, login, user, get } = server(t)
  const admin = user('admin', 'admin'), headers = login(admin)
  const names = Array.from({ length: 59 }, (_, i) => 'item' + String(i).padStart(2, '0'))
  if (list === 'users') names.forEach(n => user(n, 'viewer'))
  else names.forEach(n => app.store.run('insert into codes values(?,?,?,?,?,?,null,null)', randomUUID(), 'digest-' + n, n, admin, iso(1), iso(2)))
  const all = list === 'users' ? [...names.toReversed(), 'admin'] : names.toReversed()
  const key = list === 'users' ? 'username' : 'label'
  const first = await get('/' + list, headers)
  assert.deepEqual([first.body.page, first.body.page_size, first.body.total, first.body.items.length], [1, 25, all.length, 25])
  const seen: string[] = []
  for (let page = 1; page <= 4; page++) {
    const r = await get(`/${list}?page=${page}&page_size=20`, headers)
    assert.equal(r.body.total, all.length)
    assert.doesNotMatch(r.text, /digest/)
    seen.push(...r.body.items.map((x: Row) => x[key]))
  }
  assert.deepEqual(seen, all)
  if (list !== 'users') assert.equal(first.body.items[0].created_by, 'admin')
  for (const bad of ['page=0', 'page_size=0', 'page_size=101', 'page=x', 'page=-1', 'limit=5']) assert.equal((await get(`/${list}?${bad}`, headers)).status, 400, bad)
  assert.equal((await get('/' + list, login(user('someone', 'viewer')))).status, 403)
})

test('streams are limited per session and per user', async t => {
  const { app, login, user } = server(t)
  const addr = await app.listen({ host: '127.0.0.1', port: 0 })
  const alice = user('alice', 'viewer'), stop = new AbortController()
  t.after(() => stop.abort())
  const open = async (headers: Record<string, string>) => (await fetch(addr + '/api/v1/stream', { headers, signal: stop.signal })).status
  const sessions = Array.from({ length: 5 }, () => login(alice))
  for (let i = 0; i < 4; i++) assert.equal(await open(sessions[0]), 200)
  assert.equal(await open(sessions[0]), 429)
  for (const s of sessions.slice(1, 4)) for (let i = 0; i < 4; i++) assert.equal(await open(s), 200)
  assert.equal(app.streamCount(), 16)
  assert.equal(await open(sessions[4]), 429)
  const bob = login(user('bob', 'viewer'))
  assert.equal(await open(bob), 200)
  // the cookie changed under a tab that still belongs to the old session
  assert.equal(await open({ ...bob, 'x-csrf-token': sessions[0]['x-csrf-token'] }), 403)
  assert.equal(await open({ cookie: bob.cookie }), 200)
})

test('staging and production sessions live side by side on one host name', async t => {
  const jar: string[] = []
  for (const environment of ['production', 'staging'] as const) {
    const app = buildApp({ config: { dbPath: ':memory:', logLevel: 'silent', environment }, loops: false })
    t.after(() => app.close())
    app.store.addUser('admin', await password('password-123'), 'admin', iso(Date.now()))
    const r = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: 'admin', password: 'password-123' } })
    jar.push(String(r.headers['set-cookie']).split(';')[0])
    const me = await app.inject({ url: '/api/v1/auth/me', headers: { cookie: jar.join('; ') } })
    assert.deepEqual([me.statusCode, me.json().environment], [200, environment])
    if (environment === 'staging') assert.equal((await app.inject({ url: '/api/v1/auth/me', headers: { cookie: jar[0] } })).statusCode, 401)
  }
  assert.notEqual(jar[0].split('=')[0], jar[1].split('=')[0])
})

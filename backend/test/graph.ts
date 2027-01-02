import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomBytes, createHmac } from 'node:crypto'
import assert from 'node:assert/strict'

export async function graphFixture() {
  let mode = 'ok', calls = 0
  const token = randomBytes(32).toString('hex'), metaAppSecret = randomBytes(20).toString('hex')
  const server = createServer((req, res) => {
    const { pathname, searchParams: q } = new URL(req.url!, 'http://localhost')
    const send = (value: unknown) => res.end(JSON.stringify(value))
    const exchange = pathname.endsWith('access_token')
    if (exchange && !q.has('grant_type')) return send({ access_token: 'short' })
    const expected = exchange ? 'short' : token
    assert.equal(req.headers.authorization, 'Bearer ' + expected)
    assert.equal(q.get('appsecret_proof'), createHmac('sha256', metaAppSecret).update(expected).digest('hex'))
    if (exchange) return send({ access_token: token, expires_in: 864000 })
    if (req.method === 'DELETE') return send({ success: true })
    assert.equal(q.get('fields'), 'id,name')
    if (pathname.endsWith('/me')) return send({ id: '12345', name: 'Mẫu' })
    assert(pathname.endsWith('/me/accounts'))
    calls++
    if (mode === 'limit') { res.statusCode = 429; return send({ error: { code: 4 } }) }
    if (mode === 'expired') return send({ error: { code: 190 } })
    if (mode === 'down') { res.statusCode = 500; return send({}) }
    if (mode === 'empty') return send({ data: [] })
    if (q.has('after')) return send({ data: [{ id: '00002', name: 'B' }] })
    return send({ data: [{ id: '00001', name: 'A' }], paging: { next: 'ignored', cursors: { after: 'cursor' } } })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address()
  assert(addr && typeof addr === 'object')
  const base = 'http://127.0.0.1:' + addr.port
  return {
    config: { metaGraphBase: base, publicUrl: base, metaAppSecret, metaAppId: '1234', integrationKey: randomBytes(32).toString('base64') },
    mode: (v: string) => { mode = v; calls = 0 }, calls: () => calls, token, close: () => server.close()
  }
}

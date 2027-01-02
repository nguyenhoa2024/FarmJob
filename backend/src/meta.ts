import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomUUID } from 'node:crypto'
import type { FastifyRequest, FastifyReply } from 'fastify'
import { hash, secret, iso, type Row, type open } from './db.ts'
import type { env } from './config.ts'
import { fail, required } from './routes/context.ts'
import { save } from './routes/metadata.ts'
import { guard } from './import.ts'

const scopes = ['public_profile', 'pages_show_list']
const callback = '/api/v1/integrations/meta/callback'
const cookie = 'fj_meta_state'
const projection = `select id,'meta' provider,external_id,name,state,account_id,connected_at,expires_at,last_sync_at,last_error,
(select name from accounts where id=i.account_id) account_name,
(select count(*) from pages where integration_id=i.id and status='AUTHORIZED') pages_count from integrations i`

export function meta(c: ReturnType<typeof env>, store: ReturnType<typeof open>, clock: () => number, changed: () => void, waitForImport: () => Promise<void>) {
  const { run, one, all, transaction, repo } = store
  const now = () => iso(clock())
  const key = Buffer.from(c.integrationKey ?? '', 'base64')
  const version = c.metaGraphVersion
  const publicUrl = c.publicUrl && URL.canParse(c.publicUrl) ? new URL(c.publicUrl) : null
  const validUrl = publicUrl && !publicUrl.username && !publicUrl.password && !publicUrl.search && !publicUrl.hash &&
    (publicUrl.protocol === 'https:' || publicUrl.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(publicUrl.hostname))
  const missing = Object.entries({
    META_APP_ID: c.metaAppId, META_APP_SECRET: c.metaAppSecret,
    INTEGRATION_KEY: key.length === 32 && key.toString('base64') === c.integrationKey, PUBLIC_URL: validUrl,
    META_GRAPH_VERSION: /^v\d+\.\d+$/.test(version)
  }).filter(([, v]) => !v).map(([k]) => k)
  const redirect_uri = validUrl ? publicUrl.href.replace(/\/$/, '') + callback : null
  const configured = !missing.length
  const origin = new URL(c.metaGraphBase || 'https://graph.facebook.com')
  if (c.metaGraphBase && (!['127.0.0.1', '[::1]'].includes(origin.hostname) || !['http:', 'https:'].includes(origin.protocol))) throw Error('Loopback required')
  const client_id = c.metaAppId!, client_secret = c.metaAppSecret!
  function audit(actor: Row, action: string, id: string | null, req: FastifyRequest) {
    repo.audit(now(), 'user', actor.id, actor.username, 'integration.' + action, 'integration', id, null, req.id, '{}')
  }
  function encrypt(token: string, id: string) {
    const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv)
    cipher.setAAD(Buffer.from(id))
    const data = Buffer.concat([cipher.update(token), cipher.final()])
    return Buffer.concat([iv, cipher.getAuthTag(), data])
  }
  function decrypt({ cipher, id }: Row) {
    const d = createDecipheriv('aes-256-gcm', key, cipher.slice(0, 12))
    d.setAAD(Buffer.from(id)); d.setAuthTag(cipher.slice(12, 28))
    return Buffer.concat([d.update(cipher.slice(28)), d.final()]).toString()
  }
  async function graph(path: string, params: Record<string, string>, token?: string, method = 'GET') {
    const url = new URL('/' + version + '/' + path, origin)
    if (token) params.appsecret_proof = createHmac('sha256', client_secret).update(token).digest('hex')
    url.search = new URLSearchParams(params).toString()
    for (let attempt = 0; attempt < 3; attempt++) {
      let response: Response, body: Row
      try {
        response = await fetch(url, { method, headers: token ? { Authorization: 'Bearer ' + token } : {}, redirect: 'error', signal: AbortSignal.timeout(5000) })
        if (response.status === 429) throw Error('RATE_LIMITED')
        if (response.status === 401 || response.status === 403) throw Error('EXPIRED')
        body = await response.json() as Row
      } catch (e) {
        if (e instanceof Error && ['RATE_LIMITED', 'EXPIRED'].includes(e.message)) throw e
        continue
      }
      if (response.ok && !body.error) return body
      const code = body.error?.code
      if ([190, 102, 10, 200].includes(code) || response.status === 401 || response.status === 403) throw Error('EXPIRED')
      if ([4, 17, 32, 613].includes(code) || response.status === 429) throw Error('RATE_LIMITED')
      if (response.status < 500) break
    }
    throw Error('GRAPH_ERROR')
  }
  function start(actor: string, id: string | null) {
    const rid = randomUUID()
    run("insert into runs(id,source,kind,state,actor_name,integration_id,started_at) values(?,'api','pages','RUNNING',?,?,?)", rid, actor, id, now())
    return one('select * from runs where id=?', rid)!
  }
  function failed(job: Row, error: unknown) {
    const code = error instanceof Error && ['EXPIRED', 'RATE_LIMITED'].includes(error.message) ? error.message : 'GRAPH_ERROR'
    transaction(() => {
      run("update runs set state='FAILED',finished_at=?,error_code=? where id=?", now(), code, job.id)
      if (job.integration_id) run("update integrations set last_error=?,state=?,last_sync_at=?,cipher=case when ?='EXPIRED' then null else cipher end where id=? and state!='DISCONNECTED'", code, code === 'EXPIRED' ? 'EXPIRED' : 'ERROR', now(), code, job.integration_id)
    })
    changed()
  }
  async function profile(token: string) {
    const me = await graph('me', { fields: 'id,name' }, token)
    if (typeof me.id !== 'string' || !/^\d+$/.test(me.id) || typeof me.name !== 'string') throw Error()
    guard(me.name)
    return me
  }
  async function sync(job: Row, login: Row, identity?: Row) {
    try {
      if (login.expires_at && login.expires_at <= now()) throw Error('EXPIRED')
      const token = decrypt(login)
      const me = identity ?? await profile(token)
      if (me.id !== login.external_id) throw Error('EXPIRED')
      const pages = new Map<string, string>()
      let after = ''
      const cursors = new Set<string>()
      do {
        const result = await graph('me/accounts', { fields: 'id,name', ...(after ? { after } : {}) }, token)
        if (!Array.isArray(result.data)) throw Error()
        for (const page of result.data) {
          if (typeof page.id !== 'string' || !/^\d{5,20}$/.test(page.id) || typeof page.name !== 'string' || !page.name || page.name.length > 120) throw Error()
          guard(page.name); pages.set(page.id, page.name)
        }
        after = result.paging?.next ? result.paging.cursors?.after : ''
        if (typeof after !== 'string' || result.paging?.next && !after || cursors.has(after) || cursors.size >= 1000) throw Error()
        cursors.add(after)
      } while (after)
      await waitForImport()
      transaction(() => {
        const current = one('select * from integrations where id=? and cipher=?', login.id, login.cipher)
        if (!current) throw Error()
        let created = 0, updated = 0, unchanged = 0
        const at = now()
        for (const [uid, name] of pages) {
          const old = one('select * from pages where uid=?', uid)
          const data = { uid, name, status: 'AUTHORIZED', account_id: current.account_id }
          if (!old) created++
          else if (old.name === name && old.status === data.status && old.account_id === data.account_id) unchanged++
          else updated++
          const id = save(repo, 'pages', old, data, at, job.actor_name, 'api', job.id)
          run('update pages set integration_id=? where id=?', login.id, id)
        }
        for (const old of all("select * from pages where integration_id=? and status!='REVOKED'", login.id)) {
          if (pages.has(old.uid)) continue
          save(repo, 'pages', old, { status: 'REVOKED' }, at, job.actor_name, 'api', job.id); updated++
        }
        run("update integrations set state='CONNECTED',name=?,last_sync_at=?,last_error=null where id=?", me.name, at, login.id)
        run("update runs set state='SUCCESS',finished_at=?,created=?,updated=?,unchanged=?,total=? where id=?", at, created, updated, unchanged, created + updated + unchanged, job.id)
      })
      changed()
    } catch (e) { await waitForImport(); failed(job, e) }
  }
  const pending = new Set<Promise<void>>()
  function schedule(login: Row, actor: string) {
    if (!login?.cipher) fail(409, 'INVALID_STATE')
    if (one("select id from runs where integration_id=? and state='RUNNING'", login.id)) fail(409, 'SYNC_RUNNING')
    const job = start(actor, login.id)
    const work = sync(job, login)
    pending.add(work)
    void work.finally(() => pending.delete(work))
    changed()
    return job
  }
  async function complete(req: FastifyRequest, res: FastifyReply, q: Row) {
    const back = (result: string) => res.redirect('/#/integrations?result=' + result)
    const state = transaction(() => one('delete from oauth where state=? and browser=? and expires>? returning actor', hash(q.state ?? ''), hash(req.cookies[cookie] ?? ''), clock()))
    if (!configured || !state) return back('failed')
    res.clearCookie(cookie, { path: callback })
    const admin = one("select id,username from users where id=? and role='admin' and disabled=0", state.actor)
    if (!admin) return back('failed')
    const job = transaction(() => start(admin.username, null))
    if (q.error || !q.code) { failed(job, null); return back(q.error ? 'denied' : 'failed') }
    try {
      const short = await graph('oauth/access_token', { client_id, client_secret, code: q.code, redirect_uri: redirect_uri! })
      if (!short.access_token) throw Error()
      const long = await graph('oauth/access_token', { client_id, client_secret, grant_type: 'fb_exchange_token', fb_exchange_token: short.access_token }, short.access_token)
      if (typeof long.access_token !== 'string' || !long.access_token) throw Error()
      const me = await profile(long.access_token)
      await waitForImport()
      const login = transaction(() => {
        if (!one("select id from users where id=? and role='admin' and disabled=0", admin.id)) throw Error()
        const id = one('select id from integrations where external_id=?', me.id)?.id ?? randomUUID()
        if (one("select id from runs where integration_id=? and state='RUNNING'", id)) throw Error()
        run(`insert into integrations(id,external_id,name,state,connected_at,expires_at,cipher) values(?,?,?,'CONNECTED',?,?,?)
          on conflict(id) do update set name=excluded.name,state='CONNECTED',connected_at=excluded.connected_at,expires_at=excluded.expires_at,cipher=excluded.cipher,last_error=null`,
          id, me.id, me.name, now(), long.expires_in ? iso(clock() + long.expires_in * 1000) : null, encrypt(long.access_token, id))
        run('update runs set integration_id=? where id=?', id, job.id)
        audit(admin, 'connected', id, req)
        return one('select * from integrations where id=?', id)!
      })
      await sync({ ...job, integration_id: login.id }, login, me)
      return back(one('select state from runs where id=?', job.id)?.state === 'SUCCESS' ? 'connected' : 'failed')
    } catch (e) { await waitForImport(); failed(job, e); return back('failed') }
  }
  const items = () => all(projection).map(row => ({ ...row, scopes } as Row))
  async function route(path: string, id: string, b: Row, q: Row, req: FastifyRequest, res: FastifyReply, actor: Row) {
    if (path.endsWith('/callback')) return complete(req, res, q)
    if (path === '/integrations') return { configured, missing, redirect_uri, items: items() }
    if (!configured && !path.endsWith('/disconnect') && path !== '/integrations/{id}') fail(409, 'NOT_CONFIGURED')
    if (path.endsWith('/authorize')) {
      const state = secret(), browser = secret()
      transaction(() => {
        run('delete from oauth where expires<=?', clock())
        run('insert into oauth values(?,?,?,?)', hash(state), hash(browser), clock() + 600000, actor.id)
        audit(actor, 'authorize', null, req)
      })
      res.setCookie(cookie, browser, { path: callback, httpOnly: true, sameSite: 'lax', secure: c.cookieSecure || redirect_uri!.startsWith('https:'), maxAge: 600 })
      return { url: 'https://www.facebook.com/' + version + '/dialog/oauth?' + new URLSearchParams({ client_id, redirect_uri: redirect_uri!, state, response_type: 'code', scope: scopes.join(',') }) }
    }
    const login = required(one('select * from integrations where id=?', id))
    if (path.endsWith('/sync')) {
      res.code(202)
      return transaction(() => {
        audit(actor, 'sync', id, req)
        return schedule(login, actor.username)
      })
    }
    if (path.endsWith('/disconnect')) {
      transaction(() => {
        run("update integrations set state='DISCONNECTED',cipher=null where id=?", id)
        audit(actor, 'disconnected', id, req)
      })
      try { await graph('me/permissions', {}, decrypt(login), 'DELETE') } catch { }
    } else transaction(() => {
      if (b.account_id !== null) required(one('select id from accounts where id=?', b.account_id))
      audit(actor, 'linked', id, req)
      run('update integrations set account_id=? where id=?', b.account_id, id)
      for (const p of all('select * from pages where integration_id=?', id)) save(repo, 'pages', p, b, now(), actor.username)
    })
    changed()
    return items().find(row => row.id === id)
  }
  function recover() {
    transaction(() => run("update runs set state='FAILED',finished_at=?,error_code='INTERRUPTED' where state='RUNNING'", now()))
  }
  function daily() {
    if (!configured) return
    transaction(() => run('delete from oauth where expires<=?', clock()))
    for (const login of all("select * from integrations where cipher is not null and coalesce(last_sync_at,connected_at)<=? and not exists(select 1 from runs where integration_id=integrations.id and state='RUNNING')", iso(clock() - 86400000))) transaction(() => schedule(login, 'system'))
  }
  return { route, daily, recover, drain: () => Promise.allSettled(pending) }
}

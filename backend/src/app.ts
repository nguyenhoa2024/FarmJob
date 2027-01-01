import Fastify, { LogController, type FastifyReply, type FastifyRequest } from 'fastify'
import cookie from '@fastify/cookie'
import assets from '@fastify/static'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { resolve, sep } from 'node:path'
import { realpathSync, statSync } from 'node:fs'
import { open, password, hash, secret, equal, iso, type Row } from './db.ts'
import { engine, hour, visible } from './engine.ts'
import { sampler } from './metrics.ts'
import { spec, validation, validEvent } from './contract.ts'
import { env } from './config.ts'

class Failure extends Error {
  statusCode: number
  constructor(status: number, code: string) { super(code); this.statusCode = status }
}
function fail(status: number, code: string): never { throw new Failure(status, code) }
function required(row?: Row) { return row ?? fail(404, 'NOT_FOUND') }
function publicUser({ password, ...u }: Row) { return { ...u, disabled: Boolean(u.disabled) } }
function access(path: string, method: string) {
  if (path.startsWith('/users') || path === '/activity/export.csv' || path === '/settings' && method === 'patch') return 'admin'
  if (path === '/enrollment-codes' || path === '/devices/export.csv' || method !== 'get' && /^\/(devices|alerts)/.test(path)) return 'operator'
  return 'viewer'
}
function tasks(file: string) {
  let db: DatabaseSync | undefined
  try {
    db = new DatabaseSync(file, { readOnly: true })
    const rows = db.prepare('select id,title,priority,state,owner,reviewer,branch,generation,lease_expires_at,last_seen_at,commit_sha,blocked_reason,depends_on,updated_at from tasks').all()
    return { available: true, items: rows.map(r => ({ ...r, depends_on: JSON.parse(String(r.depends_on)) })) }
  } catch { return { available: false, items: [] } } finally { db?.close() }
}
function csv(rows: Row[], keys: string[]) {
  const cell = (x: unknown) => '"' + String(x ?? '').replace(/^\s*[=+@-]/, "'$&").replaceAll('"', '""') + '"'
  return [keys.join(','), ...rows.map(row => keys.map(k => cell(typeof row[k] === 'object' && row[k] !== null ? JSON.stringify(row[k]) : row[k])).join(','))].join('\r\n')
}
type Options = { config?: Partial<ReturnType<typeof env>>, clock?: () => number, loops?: boolean, readMetrics?: () => Row, logStream?: { write: (line: string) => void } }
export function buildApp({ config, clock = Date.now, loops = true, readMetrics, logStream }: Options = {}) {
  const c = { ...env(), ...config }
  const app = Fastify({ trustProxy: c.trustProxy.length ? c.trustProxy : false, logController: new LogController({ disableRequestLogging: true }), logger: { level: c.logLevel, stream: logStream }, genReqId: () => randomUUID(), exposeHeadRoutes: false })
  app.register(cookie)
  const store = open(c.dbPath)
  store.migrate()
  const { one, run, all, transaction } = store
  if (!Number.isFinite(c.metricsIntervalSeconds) || c.metricsIntervalSeconds <= 0) throw Error('Invalid metrics interval')
  const at = () => iso(clock())
  const streams = new Set<{ reply: FastifyReply, sid: string, role: string, id: string }>()
  const active = (sid: string) => one('select u.*,s.created,s.hash from sessions s join users u on u.id=s.user_id where hash=? and disabled=0 and seen>? and created>?', sid, clock() - 43200000, clock() - 604800000)
  function checkStreams(close = false) {
    for (const client of streams) if (close || active(client.sid)?.role !== client.role) {
      streams.delete(client); client.reply.raw.end()
    }
  }
  let dirty = false
  function broadcast(name: string, data: Row) {
    for (const client of streams) {
      const payload = name === 'device.updated' ? visible(data, client.role) : data
      if (!client.reply.raw.write(name ? 'event: ' + name + '\ndata: ' + JSON.stringify(payload) + '\n\n' : ': ping\n\n')) {
        streams.delete(client); client.reply.raw.destroy()
      }
    }
  }
  let pending: [string, Row][] = []
  const service = engine(store, clock, (name, data) => pending.push([name, data]))
  const { device, sync, settings, activity, overview } = service
  // Hold notifications until COMMIT succeeds, including session revocations.
  function write<T>(fn: () => T) {
    try {
      const result = transaction(fn)
      checkStreams()
      for (const [name, row] of pending) { broadcast(name, row); dirty = true }
      return result
    } finally { pending = [] }
  }
  const rates = new Map<string, { end: number, n: number }>()
  function limit(key: string, max: number, reply: FastifyReply) {
    let bucket = rates.get(key)
    if (!bucket || bucket.end <= clock()) { bucket = { end: clock() + 60000, n: 0 }; rates.set(key, bucket) }
    if (++bucket.n > max) { reply.header('Retry-After', Math.ceil((bucket.end - clock()) / 1000)); fail(429, 'RATE_LIMITED') }
  }
  const headers = { 'Content-Security-Policy': "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:", 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' }
  app.addHook('onRequest', async (req, res) => { res.headers(headers).header('x-request-id', req.id) })
  app.setErrorHandler((err: any, req, res) => {
    const status = err.statusCode ?? 500
    const code = err instanceof Failure ? err.message : status >= 500 ? 'INTERNAL_ERROR' : 'VALIDATION'
    if (status >= 500) app.log.error({ request_id: req.id, status }, code)
    res.code(status).send({ error: { code, message: code, request_id: req.id } })
  })
  if (c.staticDir) app.register(assets, { root: resolve(c.staticDir), serve: false })
  app.setNotFoundHandler((req, res) => {
    let path: string
    try { path = decodeURIComponent(req.url.split('?')[0]) } catch { fail(400, 'VALIDATION') }
    if (c.staticDir && req.method === 'GET' && !/^\/api(?:\/|$)/.test(path) && !path.includes('..')) {
      const root = realpathSync(c.staticDir)
      let file = path.slice(1)
      try {
        if (!statSync(resolve(root, file)).isFile()) file = 'index.html'
      } catch { file = 'index.html' }
      if (realpathSync(resolve(root, file)).startsWith(root + sep)) return res.sendFile(file)
    }
    fail(404, 'NOT_FOUND')
  })
  const cookieOpts = { path: '/', httpOnly: true, sameSite: 'strict' as const, secure: c.cookieSecure }
  function session(user: Row, raw: string, created: number) {
    return { user: publicUser(user), csrf_token: hash('csrf:' + raw), expires_at: iso(Math.min(created + 604800000, clock() + 43200000)) }
  }
  const dummy = secret() + '.' + secret() + secret()
  for (const [path, ops] of Object.entries(spec.paths as Record<string, Row>)) {
    for (const method of Object.keys(ops).filter(k => k !== 'parameters')) {
      const valid = validation(path, method), security = ops[method].security ?? spec.security
      const role = access(path, method)
      app.route({
        method: method.toUpperCase() as 'GET' | 'POST' | 'PATCH', url: '/api/v1' + path.replace('{id}', ':id'), handler: async (req: FastifyRequest, res: FastifyReply) => {
          const b = req.body as Row, q = req.query as Row, id = (req.params as Row).id
          const raw = req.cookies.fj_session ?? '', sid = hash(raw)
          const bearer = req.headers.authorization?.match(/^Bearer ([^ ]+)$/i)?.[1]
          function authorize(): Row {
            if (!security.length) return {}
            if (security[0].device) {
              const d = bearer && one('select * from devices where token=?', hash(bearer))
              if (!d || d.approval === 'REVOKED' || !equal(d.token, hash(bearer!))) fail(401, 'DEVICE_UNAUTHORIZED')
              limit('device:' + d.id, 120, res)
              if (d.approval !== 'APPROVED') fail(403, 'DEVICE_PENDING')
              return d
            }
            const u = active(sid) ?? fail(401, 'UNAUTHORIZED')
            if (!equal(u.hash, sid)) fail(401, 'UNAUTHORIZED')
            if (role !== 'viewer' && u.role !== 'admin' && u.role !== role) fail(403, 'FORBIDDEN')
            if (method !== 'get' && !equal(String(req.headers['x-csrf-token'] ?? ''), hash('csrf:' + raw))) fail(403, 'CSRF')
            run('update sessions set seen=? where hash=?', clock(), sid)
            return u
          }
          const auth = authorize()
          if (!valid(b, q)) fail(400, 'VALIDATION')
          if (path === '/health/live') return { status: 'ok' }
          if (path === '/health/ready') {
            try { if (settings()) return { status: 'ok' } } catch { }
            fail(503, 'NOT_READY')
          }
          if (path === '/stream') {
            if ([...streams].filter(s => s.id === auth.id).length >= 4) { res.header('Retry-After', 15); fail(429, 'RATE_LIMITED') }
            res.hijack()
            const client = { reply: res, sid, id: auth.id, role: auth.role }
            streams.add(client)
            res.raw.on('close', () => streams.delete(client))
            res.raw.writeHead(200, { ...headers, 'x-request-id': req.id, 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' })
            res.raw.write(': connected\n\n')
            return
          }
          let digest: string | undefined, verified: string | undefined
          if (path === '/auth/login') {
            limit('ip:' + req.ip, 30, res); limit('username:' + b.username, 8, res)
            verified = one('select password from users where username=?', b.username)?.password ?? dummy
            digest = await password(b.password, verified!.split('.')[0])
          } else if (path === '/auth/password') {
            if (!equal(await password(b.current_password, auth.password.split('.')[0]), auth.password)) fail(400, 'WRONG_PASSWORD')
            digest = await password(b.new_password)
          } else if (path.startsWith('/users') && b?.password) digest = await password(b.password)
          return write(() => {
            // Recheck under BEGIN IMMEDIATE so revocation and ingestion serialize.
            if (security[0]?.device && !one("select id from devices where id=? and token=? and approval='APPROVED'", auth.id, hash(bearer!))) fail(401, "DEVICE_UNAUTHORIZED")
            const actor = digest && security.length ? authorize() : auth
            const audit = (action: string, target?: string, targetId?: string, did?: string) => activity(action, actor, target, targetId, req.id, did)
            const empty = () => { res.code(204); return null }
            const s = settings()
            const page = q.page ?? 1, page_size = q.page_size ?? 25
            const list = (rows: Row[]) => ({ items: rows.slice((page - 1) * page_size, page * page_size), total: rows.length, page, page_size })
            const loadDevice = (key: string) => device(required(one('select * from devices where id=?', key)), s)
            switch (path) {
              case '/auth/login': {
                const u = one('select * from users where username=?', b.username)
                if (!equal(digest!, verified!) || !u || u.disabled || u.password !== verified) fail(401, 'INVALID_CREDENTIALS')
                const token = secret(), now = clock()
                u.last_login_at = iso(now)
                run('update users set last_login_at=? where id=?', u.last_login_at, u.id)
                run('insert into sessions values(?,?,?,?)', hash(token), u.id, now, now)
                res.setCookie('fj_session', token, { ...cookieOpts, maxAge: 604800 })
                activity('auth.login', u, undefined, undefined, req.id)
                return session(u, token, now)
              }
              case '/auth/me': {
                const { created, hash: sessionHash, ...user } = actor
                return session(user, raw, created)
              }
              case '/auth/logout':
                run('delete from sessions where hash=?', sid)
                res.clearCookie('fj_session', cookieOpts)
                audit('auth.logout'); return empty()
              case '/auth/password':
                if (auth.password !== actor.password) fail(400, 'WRONG_PASSWORD')
                run('update users set password=? where id=?', digest, actor.id)
                run('delete from sessions where user_id=? and hash<>?', actor.id, sid)
                audit('auth.password'); return empty()
              case '/users':
                if (method === 'get') return { items: all('select * from users').map(publicUser) }
                if (one('select id from users where username=?', b.username)) fail(409, 'USERNAME_TAKEN')
                const uid = store.addUser(b.username, digest!, b.role, at())
                audit('user.created', 'user', uid); res.code(201)
                return publicUser(required(one('select * from users where id=?', uid)))
              case '/users/{id}': {
                const u = required(one('select * from users where id=?', id))
                const next = { ...u, ...b }
                run('update users set role=?,disabled=?,password=? where id=?', next.role, +next.disabled, digest ?? u.password, id)
                if (!one("select id from users where disabled=0 and role='admin'")) fail(409, 'LAST_ADMIN')
                if (digest || next.role !== u.role || next.disabled) run('delete from sessions where user_id=?', id)
                audit('user.updated', 'user', id)
                return publicUser(next)
              }
              case '/settings': {
                if (method === 'get') return s
                if (s.version !== b.version) fail(409, 'VERSION_CONFLICT')
                const next: Row = { ...s, ...b, version: s.version + 1, updated_at: at() }
                if (next.offline_after_seconds < 2 * next.heartbeat_interval_seconds) fail(400, 'VALIDATION')
                run('update settings set ' + Object.keys(next).map(k => k + '=?').join(','), ...Object.values(next))
                audit('settings.updated')
                for (const d of all('select * from devices')) sync(device(d, next))
                return next
              }
              case '/ai/tasks': return tasks(c.coordinatorDbPath)
              case '/overview': return overview()
              case '/system/metrics': return service.metrics(q.range)
              case '/enrollment-codes': {
                const fields = 'select id,label,created_by,created_at,expires_at,used_at,device_id from codes'
                if (method === 'get') return { items: all(fields + ' order by rowid desc') }
                const code = secret(), key = randomUUID()
                run('insert into codes values(?,?,?,?,?,?,null,null)', key, hash(code), b.label, actor.id, at(), iso(clock() + (b.ttl_minutes ?? 60) * 60000))
                audit('enrollment.created', 'enrollment', key); res.code(201)
                return { ...one(fields + ' where id=?', key), code }
              }
              case '/device/enroll': {
                const code = one('select * from codes where hash=? and used_at is null and expires_at>?', hash(b.code), at())
                if (!code || !equal(hash(b.code), code.hash)) fail(400, 'INVALID_CODE')
                const install = b.install_id.toLowerCase()
                const old = one('select * from devices where install_id=?', install)
                if (old && old.approval !== 'REVOKED') fail(409, 'ALREADY_ENROLLED')
                const key = old?.id ?? randomUUID(), token = secret()
                run(`insert into devices(id,install_id,token,name,model,os_version,app_version,app_build,created_at,updated_at) values(?,?,?,?,?,?,?,?,?,?)
 on conflict(install_id) do update set token=excluded.token,name=excluded.name,model=excluded.model,os_version=excluded.os_version,app_version=excluded.app_version,app_build=excluded.app_build,updated_at=excluded.updated_at,approval='PENDING',battery_level=null,network=null,free_disk_mb=null,last_seen_at=null,last_ip=null`, key, install, hash(token), b.name, b.model, b.os_version, b.app_version, b.app_build, at(), at())
                run('update codes set used_at=?,device_id=? where id=?', at(), key, code.id)
                const d = loadDevice(key)
                sync(d); activity('device.enrolled', d, 'device', key, req.id); res.code(201)
                return { device_id: key, device_token: token, approval: d.approval, heartbeat_interval_seconds: s.heartbeat_interval_seconds }
              }
              case '/device/heartbeat': {
                const now = at()
                run('update devices set os_version=?,app_version=?,app_build=?,battery_level=?,free_disk_mb=?,network=?,last_seen_at=?,last_ip=?,updated_at=? where id=?', b.os_version, b.app_version, b.app_build, b.battery_level ?? null, b.free_disk_mb ?? null, b.network ?? null, now, req.ip, now, actor.id)
                run('insert into heartbeats select id,last_seen_at,app_version,battery_level,free_disk_mb,network from devices where id=?', actor.id)
                const d = loadDevice(actor.id); sync(d)
                return { server_time: now, heartbeat_interval_seconds: s.heartbeat_interval_seconds, min_app_version: s.min_app_version, outdated: d.outdated }
              }
              case '/device/events/batch': {
                const results = b.events.map((e: Row) => {
                  const event_id = typeof e?.event_id === 'string' ? e.event_id : ''
                  if (!validEvent(e)) return { event_id, result: 'rejected', code: 'INVALID_EVENT' }
                  const payload = JSON.stringify(e, Object.keys(e).sort()), content = hash(payload)
                  const previous = one('select hash from events where device_id=? and event_id=?', actor.id, event_id)
                  if (previous) return previous.hash === content ? { event_id, result: 'duplicate' } : { event_id, result: 'rejected', code: 'ID_CONFLICT' }
                  run('insert into events values(?,?,?,?)', actor.id, event_id, content, payload)
                  run('insert into hourly values(?,1) on conflict(hour) do update set count=count+1', hour(Date.parse(e.occurred_at)))
                  dirty = true
                  return { event_id, result: 'accepted' }
                })
                return { results }
              }
              case '/devices/{id}/heartbeats':
                loadDevice(id)
                return { items: all('select received_at,app_version,battery_level,free_disk_mb,network from heartbeats where device_id=? order by received_at desc,rowid desc limit ?', id, q.limit ?? 100) }
              case '/devices/{id}':
              case '/devices/{id}/approve':
              case '/devices/{id}/revoke': {
                const d = loadDevice(id)
                if (method === 'get') return visible(d, actor.role)
                if (method === 'patch') {
                  run('update devices set name=?,note=?,updated_at=? where id=?', b.name ?? d.name, b.note ?? d.note, at(), id)
                  audit('device.updated', 'device', id)
                } else {
                  const approve = path.endsWith('/approve')
                  if (d.approval === 'REVOKED' || approve && d.approval !== 'PENDING') fail(409, 'INVALID_STATE')
                  run('update devices set approval=?,token=case when ? then token else null end,updated_at=? where id=?', approve ? 'APPROVED' : 'REVOKED', +approve, at(), id)
                  audit(approve ? 'device.approved' : 'device.revoked', 'device', id)
                }
                const updated = loadDevice(id); sync(updated); return updated
              }
              case '/devices':
              case '/devices/export.csv': {
                const rows = all('select * from devices order by ' + (q.sort ?? 'created_at') + ' ' + (q.order ?? 'desc') + ',rowid desc').map(r => device(r, s)).filter(d =>
                  ['status', 'approval', 'outdated'].every(k => q[k] === undefined || q[k] === d[k]) && (!q.q || [d.name, d.model, d.install_id].some(x => x.toLowerCase().includes(q.q.toLowerCase())))).map(d => visible(d, actor.role))
                if (path === '/devices') return list(rows)
                audit('devices.exported')
                res.type('text/csv'); return csv(rows, Object.keys(spec.components.schemas.Device.properties))
              }
              case '/activity':
              case '/activity/export.csv': {
                const filters = ['actor_type', 'action', 'device_id'].filter(k => q[k] !== undefined)
                const clauses = filters.map(k => k + '=?'), args = filters.map(k => q[k])
                if (q.from) { clauses.push('at>=?'); args.push(iso(Date.parse(q.from))) }
                if (q.to) { clauses.push('at<=?'); args.push(iso(Date.parse(q.to))) }
                if (q.q) { clauses.push("instr(lower(actor_name||' '||action||' '||ifnull(target_id,'')),lower(?))"); args.push(q.q) }
                const from = ' from activity' + (clauses.length ? ' where ' + clauses.join(' and ') : '')
                const exporting = path !== '/activity'
                const items = all('select *' + from + ' order by id desc limit ? offset ?', ...args, exporting ? 50000 : page_size, exporting ? 0 : (page - 1) * page_size).map(row => ({ ...row, details: {} }))
                if (!exporting) return { items, total: one('select count(*) n' + from, ...args)!.n, page, page_size }
                audit('activity.exported')
                res.type('text/csv'); return csv(items, Object.keys(spec.components.schemas.Activity.properties))
              }
              case '/alerts': return list(all('select * from alerts order by rowid desc').filter(a => (!q.state || a.state === q.state) && (!q.type || a.type === q.type)))
              case '/alerts/{id}/ack': {
                const a = required(one('select * from alerts where id=?', id))
                if (a.state !== 'OPEN') fail(409, 'INVALID_STATE')
                run("update alerts set state='ACKED',acked_by=?,acked_at=? where id=?", actor.id, at(), id)
                const result = required(one('select * from alerts where id=?', id))
                pending.push(['alert.updated', result]); audit('alert.acked', 'alert', id, a.device_id)
                return result
              }
              default: fail(404, 'NOT_FOUND')
            }
          })
        }
      })
    }
  }
  const intervals: NodeJS.Timeout[] = []
  function every(ms: number, fn: () => void) {
    intervals.push(setInterval(() => { try { fn() } catch { app.log.error('Background task failed') } }, ms).unref())
  }
  const detect = () => write(service.detect)
  const sample = (m: Row) => write(() => service.sample(m))
  if (loops) {
    const read = readMetrics ?? sampler(c.diskPath)
    every(c.metricsIntervalSeconds * 1000, () => sample(read()))
    every(5000, detect)
    every(3600000, () => store.purge(clock()))
  }
  every(15000, () => {
    checkStreams(); broadcast('', {})
    for (const [key, bucket] of rates) if (bucket.end <= clock()) rates.delete(key)
  })
  every(1000, () => {
    checkStreams()
    if (dirty && streams.size) { broadcast('overview.changed', overview()); dirty = false }
  })
  app.addHook('preClose', async () => { intervals.forEach(clearInterval); checkStreams(true) })
  app.addHook('onClose', async () => store.db.close())
  return Object.assign(app, { store, detect, sample })
}

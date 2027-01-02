import { largeImport } from './large-import.ts'
import { meta } from "./meta.ts"
import { listBackups } from './store/backup.ts'
import { randomUUID } from 'node:crypto'
import Fastify, { LogController, type FastifyReply, type FastifyRequest } from 'fastify'
import cookie from '@fastify/cookie'
import assets from '@fastify/static'
import { Failure, fail, publicUser, type Context } from './routes/context.ts'
import { users } from './routes/users.ts'
import { dashboard } from './routes/dashboard.ts'
import { devices } from './routes/devices.ts'
import { phone } from './routes/phone.ts'
import { alerts } from './routes/alerts.ts'

import { resolve, sep } from 'node:path'
import { realpathSync, statSync } from 'node:fs'
import { open, password, hash, secret, equal, iso, type Row } from './db.ts'
import { engine, visible } from './engine.ts'
import { sampler } from './metrics.ts'
import { spec, validation } from './contract.ts'
import { env } from './config.ts'

import { access, permissions } from './routes/permissions.ts'
import { metadata } from './routes/metadata.ts'
import { reports } from './routes/reports.ts'
import { servers as serversRoute } from './routes/servers.ts'
import { guard } from './import.ts'
type Options = { config?: Partial<ReturnType<typeof env>>, clock?: () => number, loops?: boolean, readMetrics?: () => Row, logStream?: { write: (line: string) => void } }
export function buildApp({ config, clock = Date.now, loops = true, readMetrics, logStream }: Options = {}) {
  const c = { ...env(), ...config }
  const app = Fastify({ trustProxy: c.trustProxy.length ? c.trustProxy : false, logController: new LogController({ disableRequestLogging: true }), logger: { level: c.logLevel, stream: logStream }, genReqId: () => randomUUID(), exposeHeadRoutes: false })
  app.register(cookie)
  const store = open(c.dbPath, statement => app.log.warn({ statement }, 'Slow query'))
  store.migrate()
  let backupRunning: ReturnType<typeof store.onlineBackup> | undefined
  const { repo, transaction } = store
  if (!Number.isFinite(c.metricsIntervalSeconds) || c.metricsIntervalSeconds <= 0) throw Error('Invalid metrics interval')
  const at = () => iso(clock())
  if (c.devicesEnabled) transaction(() => repo.closePeriods(iso(clock() - repo.settings()!.offline_after_seconds * 1000)))
  const streams = new Set<{ reply: FastifyReply, sid: string, role: string, id: string }>()
  const active = (sid: string) => repo.session(sid, clock() - 43200000, clock() - 604800000)
  function checkStreams(close = false) {
    for (const client of streams) if (close || active(client.sid)?.role !== client.role) {
      streams.delete(client); client.reply.raw.end()
    }
  }
  let dirty = false
  function broadcast(name: string, data: Row) {
    for (const client of streams) {
      const payload = name === 'device.updated' ? visible(data, client.role) : data
      client.reply.raw.write(name ? 'event: ' + name + '\ndata: ' + JSON.stringify(payload) + '\n\n' : ': ping\n\n')
      if (client.reply.raw.writableLength > 1024 * 1024) {
        streams.delete(client); client.reply.raw.destroy()
      }
    }
  }
  let importing: Promise<Row> | undefined
  const kinds = new Set<string>()
  function invalidate(...keys: string[]) {
    dirty = true
    for (const key of keys) kinds.add(key)
  }
  const integration = meta(c, store, clock, () => invalidate('integrations', 'sync', 'pages', 'accounts'),
    async () => { while (importing) await importing.catch(() => { }) })
  let pending: [string, Row][] = []
  const service = engine(repo, clock, (name, data) => pending.push([name, data]), c.devicesEnabled)
  const { settings, overview } = service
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
    if (status >= 500) app.log.error({ request_id: req.id, status, err }, code)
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
  // Cookies do not know ports: on one host name, staging would otherwise sign production out.
  const sessionCookie = c.environment === 'staging' ? 'fj_session_staging' : 'fj_session'
  const cookieOpts = { path: '/', httpOnly: true, sameSite: 'strict' as const, secure: c.cookieSecure }
  function session(user: Row, raw: string, created: number) {
    return { environment: c.environment, modules: { devices: c.devicesEnabled }, user: publicUser(user), csrf_token: hash('csrf:' + raw), expires_at: iso(Math.min(created + 604800000, clock() + 43200000)) }
  }
  const dummy = secret() + '.' + secret() + secret()
  for (const [path, ops] of Object.entries(spec.paths as Record<string, Row>)) {
    for (const method of Object.keys(ops).filter(k => k !== 'parameters')) {
      const valid = validation(path, method), security = ops[method].security ?? spec.security
      const role = access(path, method)
      app.route({
        ...(path === '/imports' ? { bodyLimit: 6000000 } : {}),
        method: method.toUpperCase() as 'GET' | 'POST' | 'PATCH', url: '/api/v1' + path.replace('{id}', ':id'), handler: async (req: FastifyRequest, res: FastifyReply) => {
          const b = req.body as Row, q = req.query as Row, id = (req.params as Row).id
          const raw = req.cookies[sessionCookie] ?? '', sid = hash(raw)
          const bearer = req.headers.authorization?.match(/^Bearer ([^ ]+)$/i)?.[1]
          function authorize(): Row {
            if (!security.length) return {}
            if (security[0].device) {
              const d = bearer && repo.deviceByToken(hash(bearer))
              if (!d || d.approval === 'REVOKED' || !equal(d.token, hash(bearer!))) fail(401, 'DEVICE_UNAUTHORIZED')
              limit('device:' + d.id, 120, res)
              if (d.approval !== 'APPROVED') fail(403, 'DEVICE_PENDING')
              return d
            }
            const u = active(sid) ?? fail(401, 'UNAUTHORIZED')
            if (!equal(u.hash, sid)) fail(401, 'UNAUTHORIZED')
            if (role !== 'viewer' && u.role !== 'admin' && u.role !== role) fail(403, 'FORBIDDEN')
            if (method !== 'get' && !equal(String(req.headers['x-csrf-token'] ?? ''), hash('csrf:' + raw))) fail(403, 'CSRF')
            if (!importing && clock() - u.seen >= 60000) repo.touch(clock(), sid, clock() - 60000)
            return u
          }
          const phoneRoute = path.startsWith('/phone/')
          const deviceRoute = path.startsWith('/device') || phoneRoute || path === '/enrollment-codes'
          if (!c.devicesEnabled && !phoneRoute && security[0]?.device) fail(404, 'MODULE_DISABLED')
          while (importing && !path.startsWith('/health/') && (c.dbPath === ':memory:' || method !== 'get' || path.endsWith('.csv') || path.endsWith('/callback'))) await importing.catch(() => { })
          const auth = authorize()
          if (!c.devicesEnabled && deviceRoute && !phoneRoute) fail(404, 'MODULE_DISABLED')
          if (!valid(b, q)) {
            if (path.endsWith('/callback')) return res.redirect('/#/integrations?result=failed')
            fail(400, 'VALIDATION')
          }
          if (q.ids !== undefined && (!q.ids || q.ids.split(',').length > 100)) fail(400, 'VALIDATION')
          guard(b?.name); guard(b?.note)
          if (path === '/imports' && b.content.length > 10000) {
            const task = largeImport(store, { path: c.dbPath, b, at: at(), sid, request: req.id }, authorize)
            importing = task
            try {
              const { result, activity } = await task
              if (activity) {
                broadcast('activity.created', { ...activity, details: {} })
                invalidate('accounts', 'pages', 'sync', 'groups')
              }
              return result
            } finally { if (importing === task) importing = undefined }
          }
          if (path.startsWith("/integrations")) return integration.route(path, id, b, q, req, res, auth)
          if (path === '/permissions') return permissions()
          if (path === '/system/backups') {
            if (method === 'get') return listBackups(c.backupDir)
            if (backupRunning) fail(409, 'BACKUP_RUNNING')
            backupRunning = store.onlineBackup(c.backupDir, clock())
            try {
              const item = await backupRunning
              write(() => service.activity('backup.created', auth, 'backup', item.name, req.id))
              res.code(201)
              return item
            } finally { backupRunning = undefined }
          }
          if (path === '/openapi.json') return spec
          if (path === '/health/live') return { status: 'ok' }
          if (path === '/health/ready') {
            try { if (settings()) return { status: 'ok' } } catch { }
            fail(503, 'NOT_READY')
          }
          if (path === '/stream') {
            // A tab may still show a session that another tab has replaced. Its stream must not carry the new user's events.
            const expected = req.headers['x-csrf-token']
            if (expected !== undefined && !equal(String(expected), hash('csrf:' + raw))) fail(403, 'CSRF')
            // A session is one browser, which allows 6 connections per host. More streams would leave none for requests.
            const own = [...streams].filter(s => s.id === auth.id)
            if (own.length >= 16 || own.filter(s => s.sid === sid).length >= 4) { res.header('Retry-After', 15); fail(429, 'RATE_LIMITED') }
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
            verified = repo.passwordFor(b.username)?.password ?? dummy
            digest = await password(b.password, verified!.split('.')[0])
          } else if (path === '/auth/password') {
            limit('password:' + auth.id, 5, res)
            if (!equal(await password(b.current_password, auth.password.split('.')[0]), auth.password)) fail(400, 'WRONG_PASSWORD')
            digest = await password(b.new_password)
          } else if (path.startsWith('/users') && b?.password) digest = await password(b.password)
          // Exports append an audit row separately. Keep list reads outside the writer lock.
          const execute = method === 'get' ? <T>(fn: () => T) => fn() : write
          if (digest) while (importing) await importing.catch(() => { })
          const answer = execute(() => {
            // Recheck under BEGIN IMMEDIATE so revocation and ingestion serialize.
            if (security[0]?.device && !repo.authorized(auth.id, hash(bearer!))) fail(401, "DEVICE_UNAUTHORIZED")
            const actor = digest && security.length ? authorize() : auth
            const audit: Context['audit'] = (action, target, targetId, did, details) => {
              const fields = Object.keys(b ?? {}).filter(k => !['password', 'current_password', 'new_password', 'code'].includes(k))
              const append = () => service.activity(action, actor, target, targetId, req.id, did, details ?? (fields.length ? { fields } : {}))
              if (method === 'get') write(append)
              else append()
            }
            const s = settings()
            const ctx: Context = {
              devicesEnabled: c.devicesEnabled, path, method, repo, service, actor, auth, s, req, res, b, q, id, at, clock, audit,
              raw, sid, digest, verified, session, sessionCookie, cookieOpts, coordinatorDbPath: c.coordinatorDbPath,
              changed: () => { dirty = true }, notify: (name, row) => pending.push([name, row])
            }
            if (path === '/stats' || path.startsWith('/sync/')) return reports(ctx)
            if (/^\/(accounts|pages|groups|imports|jobs)/.test(path)) return metadata(ctx)
            if (path.startsWith('/auth/') || path.startsWith('/users')) return users(ctx)
            if (path.startsWith('/phone/')) return phone({ ...ctx, integrationKey: c.integrationKey ?? '' } as any)
            if (path.startsWith('/device') || path === '/enrollment-codes') return devices(ctx)
            if (path.startsWith('/alerts') || path.startsWith('/activity')) return alerts(ctx)
            if (path.startsWith('/servers')) return serversRoute({ ...ctx, integrationKey: c.integrationKey ?? '' } as any)
            return dashboard(ctx)
          })
          if (method !== 'get' && !b?.dry_run) {
            const kind = path.split('/')[1]
            switch (kind) {
              case 'imports': invalidate('sync', 'groups', 'accounts', 'pages'); break
              case 'groups': invalidate('groups', 'devices', 'accounts'); break
              case 'devices': case 'device': invalidate('devices', 'groups'); break
              case 'phone': invalidate('devices', 'accounts', 'pages', 'sync'); break
              case 'accounts': case 'pages': invalidate('accounts', 'pages', 'groups', 'integrations'); break
              case 'jobs': invalidate('jobs'); break
              case 'servers': invalidate('jobs'); break
            }
          }
          return answer
        }
      })
    }
  }
  const intervals: NodeJS.Timeout[] = []
  function every(ms: number, fn: () => void) {
    intervals.push(setInterval(() => { try { if (!importing) fn() } catch (e) { app.log.error({ err: e }, 'Background task failed') } }, ms).unref())
  }
  const detect = () => { if (c.devicesEnabled) write(service.detect) }
  const sample = (m: Row) => write(() => service.sample(m))
  if (loops) {
    integration.recover()
    integration.daily()
    every(60000, integration.daily)
    const read = readMetrics ?? sampler(c.diskPath)
    every(c.metricsIntervalSeconds * 1000, () => sample(read()))
    if (c.devicesEnabled) every(5000, detect)
    every(3600000, () => void store.purge(clock(), c.devicesEnabled).catch(() => app.log.error('Purge failed')))
  }
  every(15000, () => {
    checkStreams(); broadcast('', {})
    for (const [key, bucket] of rates) if (bucket.end <= clock()) rates.delete(key)
  })
  every(1000, () => {
    checkStreams()
    if (kinds.size) { broadcast('data.changed', { kinds: [...kinds] }); kinds.clear() }
    if (dirty && streams.size) { broadcast('overview.changed', overview()); dirty = false }
  })
  let draining = false
  app.addHook('onSend', async (_req, reply, payload) => {
    if (draining) reply.header('connection', 'close')
    return payload
  })
  app.addHook('preClose', async () => { draining = true; intervals.forEach(clearInterval); checkStreams(true) })
  app.addHook('onClose', async () => { await integration.drain(); store.db.close() })
  return Object.assign(app, { store, detect, sample, syncDue: integration.daily, waitForSync: integration.drain, streamCount: () => streams.size })
}

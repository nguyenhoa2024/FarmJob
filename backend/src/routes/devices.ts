import { recordChange } from '../store/history.ts'
import { list } from './metadata.ts'
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { createConnection } from 'node:net'
import { request as httpReq } from 'node:http'
import { networkInterfaces } from 'node:os'
import { equal, secret, hash, iso, type Row } from '../db.ts'
import { hour, visible } from '../engine.ts'
import { validEvent, spec } from '../contract.ts'
import { csv, required, fail, type Context } from './context.ts'

const ENGINE_PORT = 46960
const PROBE_TIMEOUT = 500
const CONCURRENCY = 50

interface ScanResult {
  name: string
  ip: string
  port: number
  service: string
  model: string
  os_version: string
  battery: number
  engine_version: string
}

function httpGet(host: string, port: number, path: string, timeout: number): Promise<any> {
  return new Promise(resolve => {
    const req = httpReq({ host, port, path, method: 'GET', timeout }, res => {
      let data = ''
      res.on('data', (c: Buffer) => data += c)
      res.on('end', () => { try { resolve(JSON.parse(data)) } catch { resolve(null) } })
    })
    req.on('error', () => resolve(null))
    req.on('timeout', () => { req.destroy(); resolve(null) })
    req.end()
  })
}

function tcpProbe(host: string, port: number, timeout: number): Promise<boolean> {
  return new Promise(resolve => {
    const sock = createConnection({ host, port, timeout })
    sock.on('connect', () => { sock.destroy(); resolve(true) })
    sock.on('error', () => resolve(false))
    sock.on('timeout', () => { sock.destroy(); resolve(false) })
  })
}

async function probeEngine(ip: string): Promise<ScanResult | null> {
  const ok = await tcpProbe(ip, ENGINE_PORT, PROBE_TIMEOUT)
  if (!ok) return null
  const info: any = await httpGet(ip, ENGINE_PORT, '/deviceinfo', 2000)
  if (!info || typeof info !== 'object') return null
  const root: any = await httpGet(ip, ENGINE_PORT, '/', 2000)
  return {
    name: info.devname ?? ip,
    ip,
    port: ENGINE_PORT,
    service: root?.service ?? 'dcinject',
    model: info.devtype ?? '',
    os_version: info.sysversion ?? '',
    battery: typeof info.battery === 'number' ? info.battery : -1,
    engine_version: info.engine ?? root?.version ?? '',
  }
}

function cidrToPrefix(mask: string): number {
  return mask.split('.').reduce((n, o) => {
    const bits = (+o).toString(2)
    return n + bits.split('').filter(b => b === '1').length
  }, 0)
}

function generateSubnetIps(baseIp: string, prefix: number): string[] {
  if (prefix > 24) prefix = 24
  if (prefix < 24) return []
  const parts = baseIp.split('.').map(Number)
  const ips: string[] = []
  for (let i = 1; i < 255; i++) {
    const ip = `${parts[0]}.${parts[1]}.${parts[2]}.${i}`
    if (ip !== baseIp) ips.push(ip)
  }
  return ips
}

function parseIpRange(range: string): string[] {
  const ips: string[] = []
  for (const raw of range.split(/[\n,;]+/)) {
    const trimmed = raw.trim()
    if (!trimmed) continue
    parseOneLine(trimmed, ips)
  }
  return ips
}

function parseOneLine(trimmed: string, ips: string[]): void {
  // Wildcard: "192.168.5.*"
  const wildcard4 = trimmed.match(/^(\d+)\.(\d+)\.(\d+)\.\*$/)
  if (wildcard4) {
    const [, a, b, c] = wildcard4
    for (let i = 1; i < 255; i++) ips.push(`${a}.${b}.${c}.${i}`)
    return
  }

  // Double wildcard: "192.168.*.*"
  const wildcard34 = trimmed.match(/^(\d+)\.(\d+)\.\*\.\*$/)
  if (wildcard34) {
    const [, a, b] = wildcard34
    for (let c = 0; c <= 15; c++) {
      for (let d = 1; d < 255; d++) ips.push(`${a}.${b}.${c}.${d}`)
    }
    return
  }

  // CIDR: "192.168.5.0/24"
  const cidrMatch = trimmed.match(/^(\d+\.\d+\.\d+)\.(\d+)\/(\d+)$/)
  if (cidrMatch) {
    const base = cidrMatch[1]
    const prefix = Number(cidrMatch[3])
    if (prefix >= 24) {
      for (let i = 1; i < 255; i++) ips.push(`${base}.${i}`)
    }
    return
  }

  // Range with last octet: "192.168.5.1-254"
  const rangeMatch = trimmed.match(/^(\d+\.\d+\.\d+)\.(\d+)-(\d+)$/)
  if (rangeMatch) {
    const base = rangeMatch[1]
    const start = Math.max(1, Math.min(254, Number(rangeMatch[2])))
    const end = Math.max(start, Math.min(254, Number(rangeMatch[3])))
    for (let i = start; i <= end; i++) ips.push(`${base}.${i}`)
    return
  }

  // Range with full IPs: "192.168.5.1-192.168.5.254"
  const fullRangeMatch = trimmed.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)-(\d+)\.(\d+)\.(\d+)\.(\d+)$/)
  if (fullRangeMatch) {
    const [, a1, a2, a3, a4, b1, b2, b3, b4] = fullRangeMatch.map(Number)
    if (a1 === b1 && a2 === b2 && a3 === b3) {
      const start = Math.max(1, Math.min(254, a4))
      const end = Math.max(start, Math.min(254, b4))
      for (let i = start; i <= end; i++) ips.push(`${a1}.${a2}.${a3}.${i}`)
    }
    return
  }

  // Multi-segment: "192.168.5-6.1-254"
  const multiMatch = trimmed.match(/^(\d+)\.(\d+)\.(\d+)-(\d+)\.(\d+)-(\d+)$/)
  if (multiMatch) {
    const [, a, b, c1, c2, d1, d2] = multiMatch.map(Number)
    const cStart = Math.max(0, Math.min(255, c1))
    const cEnd = Math.max(cStart, Math.min(255, c2))
    const dStart = Math.max(1, Math.min(254, d1))
    const dEnd = Math.max(dStart, Math.min(254, d2))
    for (let c = cStart; c <= cEnd; c++) {
      for (let d = dStart; d <= dEnd; d++) ips.push(`${a}.${b}.${c}.${d}`)
    }
    return
  }

  // Single IP: "192.168.5.21"
  if (/^\d+\.\d+\.\d+\.\d+$/.test(trimmed)) {
    ips.push(trimmed)
  }
}

function detectLocalSubnets(): string[] {
  const subnets: string[] = []
  const ifaces = networkInterfaces()
  for (const name in ifaces) {
    for (const info of ifaces[name]!) {
      if (info.family !== 'IPv4' || info.internal) continue
      const parts = info.address.split('.')
      subnets.push(`${parts[0]}.${parts[1]}.${parts[2]}.1-254`)
    }
  }
  return subnets
}

function arpTableIps(): Promise<string[]> {
  return new Promise(resolve => {
    execFile('ip', ['neigh', 'show'], { timeout: 3000 }, (err, stdout) => {
      if (!stdout) { resolve([]); return }
      const ips: string[] = []
      for (const line of stdout.split('\n')) {
        const m = line.match(/^(\d+\.\d+\.\d+\.\d+)\s/)
        if (m && /REACHABLE|STALE|DELAY/.test(line)) ips.push(m[1])
      }
      resolve(ips)
    })
  })
}

async function parallel<T>(items: T[], fn: (item: T) => Promise<any>, limit: number): Promise<any[]> {
  const results: any[] = []
  let idx = 0
  async function worker() {
    while (idx < items.length) {
      const i = idx++
      results[i] = await fn(items[i])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()))
  return results
}

async function scanLan(timeoutMs = 5000, ipRange?: string): Promise<{ results: ScanResult[]; total_probed: number }> {
  const deadline = Date.now() + timeoutMs
  const candidateSet = new Set<string>()

  if (ipRange) {
    for (const ip of parseIpRange(ipRange)) candidateSet.add(ip)
  }

  if (candidateSet.size === 0) {
    const [arpIps, ifaces] = await Promise.all([arpTableIps(), Promise.resolve(networkInterfaces())])
    for (const ip of arpIps) candidateSet.add(ip)
    for (const name in ifaces) {
      for (const info of ifaces[name]!) {
        if (info.family !== 'IPv4' || info.internal) continue
        const prefix = cidrToPrefix(info.netmask)
        if (prefix >= 24) {
          for (const ip of generateSubnetIps(info.address, prefix)) candidateSet.add(ip)
        }
      }
    }
  }

  if (candidateSet.size > 1024) {
    const arr = [...candidateSet]
    candidateSet.clear()
    for (let i = 0; i < 1024; i++) candidateSet.add(arr[i])
  }

  const candidates = [...candidateSet]
  const results: ScanResult[] = []
  await parallel(candidates, async (ip) => {
    if (Date.now() > deadline) return
    const r = await probeEngine(ip)
    if (r) results.push(r)
  }, CONCURRENCY)

  return { results, total_probed: candidates.length }
}

export function devices(ctx: Context) {
  const { path, method, repo, actor, b, q, req, res, s, id, clock, at, audit, changed } = ctx
  const { activity, device, sync } = ctx.service
  const loadDevice = (key: string) => device(required(repo.deviceById(key)), s)
  if (b?.group_id != null) required(repo.deviceGroup(b.group_id))
  switch (path) {
    case '/devices/{id}/connections': {
      const d = loadDevice(id)
      const out = list(repo, q, 'started_at,ended_at,app_version,network', 'periods where device_id=?', [id], 'started_at desc')
      for (const p of out.items) {
        if (!p.ended_at && d.status === 'OFFLINE') p.ended_at = d.last_seen_at
        p.duration_seconds = Math.max(0, Math.floor((Date.parse(p.ended_at ?? at()) - Date.parse(p.started_at)) / 1000))
      }
      return out
    }
    case '/devices/bulk': {
      const edit = b.action === 'set_group'
      const del = b.action === 'delete'
      if (edit !== ('group_id' in b) && !del) fail(400, 'VALIDATION')
      let changed = 0
      for (const key of b.ids) {
        const d = loadDevice(key)
        if (del) {
          if (d.deleted_at) continue
          repo.softDeleteDevice(key, at(), actor.username)
          audit('device.deleted', 'device', key)
          recordChange(repo, 'devices', key, d, { ...d, deleted_at: at(), deleted_by: actor.username }, at(), actor.username)
          sync({ ...d, deleted_at: at() })
        } else if (edit) {
          if (d.group_id === b.group_id) continue
          devices({ ...ctx, id: key, path: '/devices/{id}', method: 'patch', b: { group_id: b.group_id } })
        } else {
          if (d.approval === 'REVOKED' || b.action === 'approve' && d.approval !== 'PENDING') continue
          devices({ ...ctx, id: key, path: '/devices/{id}/' + b.action, method: 'post', b: {} })
        }
        changed++
      }
      return { changed, skipped: b.ids.length - changed }
    }
    case '/enrollment-codes': {
      if (method === 'get') return repo.codes(q)
      const code = secret(), key = randomUUID()
      repo.issueCode(key, hash(code), b.label, actor.id, at(), iso(clock() + (b.ttl_minutes ?? 60) * 60000))
      audit('enrollment.created', 'enrollment', key); res.code(201)
      return { ...repo.code(key), code }
    }
    case '/device/enroll': {
      const code = repo.usableCode(hash(b.code), at())
      if (!code || !equal(hash(b.code), code.hash)) fail(400, 'INVALID_CODE')
      const install = b.install_id.toLowerCase()
      const old = repo.installed(install)
      if (old && old.approval !== 'REVOKED') fail(409, 'ALREADY_ENROLLED')
      const key = old?.id ?? randomUUID(), token = secret()
      repo.enroll(key, install, hash(token), b.name, b.model, b.os_version, b.app_version, b.app_build, at(), at())
      repo.consumeCode(at(), key, code.id)
      const d = loadDevice(key)
      recordChange(repo, 'devices', key, old, d, at(), 'device')
      sync(d); activity('device.enrolled', d, 'device', key, req.id); res.code(201)
      return { device_id: key, device_token: token, approval: d.approval, heartbeat_interval_seconds: s.heartbeat_interval_seconds }
    }
    case '/device/heartbeat': {
      const now = at()
      repo.heartbeat(b.os_version, b.app_version, b.app_build, b.battery_level ?? null, b.free_disk_mb ?? null, b.network ?? null, now, req.ip, now, actor.id)
      repo.recordBeat(actor.id)
      const d = loadDevice(actor.id); sync(d)
      return { server_time: now, heartbeat_interval_seconds: s.heartbeat_interval_seconds, min_app_version: s.min_app_version, outdated: d.outdated }
    }
    case '/device/events/batch': {
      const results = b.events.map((e: Row) => {
        const event_id = typeof e?.event_id === 'string' ? e.event_id.toLowerCase() : ''
        const occurred = typeof e?.occurred_at === 'string' ? Date.parse(e.occurred_at) : NaN
        if (!validEvent(e) || !Number.isFinite(occurred) || occurred > clock() + 86400000 || occurred < clock() - s.activity_retention_days * 86400000) return { event_id, result: 'rejected', code: 'INVALID_EVENT' }
        const payload = JSON.stringify({ ...e, event_id }, Object.keys(e).sort()), content = hash(payload)
        const previous = repo.event(actor.id, event_id)
        if (previous) return previous.hash === content ? { event_id, result: 'duplicate' } : { event_id, result: 'rejected', code: 'ID_CONFLICT' }
        repo.addEvent(actor.id, event_id, content, payload, at(), iso(occurred))
        repo.incrementHour(hour(occurred))
        changed()
        return { event_id, result: 'accepted' }
      })
      return { results }
    }
    case '/devices/{id}/heartbeats':
      loadDevice(id)
      return { items: repo.history(id, q.limit ?? 100) }
    case '/devices/{id}/restore': {
      const d = loadDevice(id)
      if (!d.deleted_at) fail(409, 'NOT_DELETED')
      repo.restoreDevice(id, at())
      audit('device.restored', 'device', id)
      const updated = loadDevice(id)
      recordChange(repo, 'devices', id, d, updated, at(), actor.username)
      sync(updated)
      return updated
    }
    case '/devices/{id}':
    case '/devices/{id}/approve':
    case '/devices/{id}/revoke': {
      const d = loadDevice(id)
      if (method === 'get') return visible(d, actor.role)
      if (method === 'delete') {
        if (d.deleted_at) fail(409, 'ALREADY_DELETED')
        repo.softDeleteDevice(id, at(), actor.username)
        audit('device.deleted', 'device', id)
        const updated = loadDevice(id)
        recordChange(repo, 'devices', id, d, updated, at(), actor.username)
        sync(updated)
        return updated
      }
      if (method === 'patch') {
        if ("group_id" in b) repo.assignDevice(id, b.group_id)
        repo.editDevice(b.name ?? d.name, b.note ?? d.note, at(), id)
        audit('device.updated', 'device', id)
      } else {
        const approve = path.endsWith('/approve')
        if (d.approval === 'REVOKED' || approve && d.approval !== 'PENDING') fail(409, 'INVALID_STATE')
        repo.approval(approve ? 'APPROVED' : 'REVOKED', approve ? at() : null, +approve, at(), id)
        audit(approve ? 'device.approved' : 'device.revoked', 'device', id)
      }
      const updated = loadDevice(id)
      recordChange(repo, 'devices', id, d, updated, at(), actor.username)
      sync(updated)
      return updated
    }
    case '/devices/scan': {
      if (method !== 'post') fail(405, 'METHOD_NOT_ALLOWED')
      const timeout = Math.min(Math.max(Number(b?.timeout) || 5000, 2000), 15000)
      const ipRange = typeof b?.ip_range === 'string' ? b.ip_range.trim() : undefined
      const existingIps = new Set(repo.allDeviceIps())
      const scannedAt = at()
      audit('devices.scanned')
      return scanLan(timeout, ipRange).then(({ results, total_probed }) => ({
        items: results.map(r => ({ ...r, already_added: existingIps.has(r.ip) })),
        scanned_at: scannedAt,
        total_probed,
        subnets: detectLocalSubnets(),
      }))
    }
    case '/devices':
    case '/devices/export.csv': {
      if (method === 'post' && path === '/devices') {
        const name = (b.name ?? '').trim()
        if (!name) fail(400, 'VALIDATION')
        const ip = (b.ip ?? '').trim()
        if (ip) {
          const existing = repo.deviceByIp(ip)
          if (existing) fail(409, 'DUPLICATE_IP')
        }
        const key = randomUUID()
        repo.addManualDevice(key, name, ip || null, b.model ?? null, b.note ?? '', b.group_id ?? null, 'manual', at())
        audit('device.created', 'device', key)
        const d = loadDevice(key)
        recordChange(repo, 'devices', key, null, d, at(), actor.username)
        sync(d); res.code(201)
        return d
      }
      const result = repo.devices(q, iso(clock() - s.offline_after_seconds * 1000), s.min_app_version, path !== '/devices')
      const rows = result.items.map(r => visible(device(r, s), actor.role))
      if (path === '/devices') return { ...result, items: rows }
      audit('devices.exported')
      res.type('text/csv'); return csv(rows, Object.keys(spec.components.schemas.Device.properties))
    }
    default: fail(404, 'NOT_FOUND')
  }
}

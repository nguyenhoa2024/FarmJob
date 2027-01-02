import { recordChange } from '../store/history.ts'
import { list } from './metadata.ts'
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { equal, secret, hash, iso, type Row } from '../db.ts'
import { hour, visible } from '../engine.ts'
import { validEvent, spec } from '../contract.ts'
import { csv, required, fail, type Context } from './context.ts'

interface ScanResult {
  name: string
  host: string
  ip: string
  port: number
  service: string
  txt: Record<string, string>
}

function scanLan(timeoutMs = 5000): Promise<ScanResult[]> {
  return new Promise((resolve) => {
    const results: ScanResult[] = []
    const proc = execFile('avahi-browse', ['-t', '-r', '-p', '--all'], { timeout: timeoutMs + 1000 }, (err, stdout) => {
      if (!stdout) { resolve(results); return }
      const lines = stdout.split('\n')
      for (const line of lines) {
        if (!line.startsWith('=')) continue
        const parts = line.split(';')
        if (parts.length < 10) continue
        const [, , , name, svc, , host, ip, port, txt] = parts
        if (!ip || !name) continue
        const txtObj: Record<string, string> = {}
        if (txt) {
          for (const kv of txt.replace(/^"|"$/g, '').split('" "')) {
            const eq = kv.indexOf('=')
            if (eq > 0) txtObj[kv.slice(0, eq)] = kv.slice(eq + 1)
          }
        }
        if (!results.some(r => r.ip === ip && r.name === name)) {
          results.push({ name: name!, host: host ?? '', ip, port: parseInt(port ?? '0', 10), service: svc ?? '', txt: txtObj })
        }
      }
      resolve(results)
    })
    setTimeout(() => { try { proc.kill() } catch {} }, timeoutMs)
  })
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
      const existingIps = new Set(repo.allDeviceIps())
      const scannedAt = at()
      audit('devices.scanned')
      return scanLan(timeout).then(results => ({
        items: results.map(r => ({ ...r, already_added: existingIps.has(r.ip) })),
        scanned_at: scannedAt,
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

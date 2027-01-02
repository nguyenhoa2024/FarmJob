import { older } from './version.ts'
import { randomUUID } from 'node:crypto'
import { iso, type open, type Row } from './db.ts'
export const hour = (ms: number) => iso(Math.floor(ms / 3600000) * 3600000)
export const visible = (d: Row, role: string) => ({ ...d, last_ip: role === 'viewer' ? null : d.last_ip })
type EngineStore = Pick<ReturnType<typeof open>['repo'],
  'counts' | 'failedDay' | 'groupName' | 'closePeriods' | 'alert' | 'approved' | 'audit' | 'buckets' | 'currentDevices' | 'deviceAlert' | 'hourly' | 'latest'
  | 'openAlert' | 'openCount' | 'recent' | 'resolveAlert' | 'sample' | 'settings' | 'unresolved'>

export function engine(repo: EngineStore, clock: () => number, emit: (name: string, row: Row) => void, enabled: boolean) {
  const settings = () => repo.settings()!
  // Keep the alert deadline internal to this projection. Never expose approval time.
  const deadlines = new WeakMap<Row, number>()
  function device({ token, approved_at, ...d }: Row, s = settings()) {
    const online = d.approval === 'APPROVED' && d.last_seen_at && Date.parse(d.last_seen_at) >= clock() - s.offline_after_seconds * 1000
    const result = { ...d, group_name: d.group_id ? repo.groupName(d.group_id) : null, outdated: older(d.app_version, s.min_app_version), status: online ? 'ONLINE' : 'OFFLINE' } as Row
    deadlines.set(result, Math.max(Date.parse(d.last_seen_at) || 0, Date.parse(approved_at) || 0) + s.offline_after_seconds * 1000)
    return result
  }
  function activity(action: string, actor?: Row, target?: string, id?: string, request?: string, deviceId?: string, details: Row = {}) {
    const type = actor?.username ? 'user' : actor ? 'device' : 'system'
    const result = repo.audit(iso(clock()), type, actor?.id ?? null, actor?.username ?? type, action, target ?? null, id ?? null, deviceId ?? (target === 'device' ? id : null) ?? null, request ?? null, JSON.stringify(details))
    emit('activity.created', { ...result, details })
  }
  function alert(type: string, bad: boolean, value: number | null, d?: Row, open = true) {
    const at = iso(clock()), did = d?.id ?? null
    const old = repo.unresolved(type, did)
    if (bad ? (old || !open) : !old) return
    const id = old?.id ?? randomUUID()
    if (bad) repo.openAlert(id, type, d ? 'warning' : 'critical', did, d?.name ?? null, value, at)
    else repo.resolveAlert(at, id)
    emit('alert.updated', repo.alert(id)!)
    activity(bad ? 'alert.opened' : 'alert.resolved', undefined, 'alert', id, undefined, did)
  }
  function sync(d: Row, changed = true) {
    const bad = d.approval === 'APPROVED' && d.status === 'OFFLINE' && clock() > (deadlines.get(d) ?? 0)
    if (changed || bad && !repo.deviceAlert(d.id)) emit('device.updated', d)
    alert('DEVICE_OFFLINE', bad, null, d)
  }
  function detect() {
    const s = settings()
    repo.closePeriods(iso(clock() - s.offline_after_seconds * 1000))
    for (const d of repo.approved()) sync(device(d, s), false)
  }
  function sample(m: Row) {
    const at = iso(clock())
    repo.sample(at, m.cpu_percent, m.load1, m.mem_used_mb, m.mem_total_mb, m.swap_used_mb, m.disk_used_gb, m.disk_total_gb)
    emit('metrics.sample', { at, ...m })
    const s = settings(), recent = repo.recent()
    for (const type of ['cpu', 'memory', 'disk']) {
      const percent = (r: Row) => type === 'cpu' ? r.cpu_percent : type === 'memory' ? 100 * r.mem_used_mb / r.mem_total_mb : 100 * r.disk_used_gb / r.disk_total_gb
      const high = (r: Row) => percent(r) >= s[type + '_alert_percent']
      alert('HOST_' + type.toUpperCase(), high(m), percent(m), undefined, recent.length === 3 && recent.every(high))
    }
  }
  const latest = () => repo.latest() ?? null
  function overview() {
    const s = settings(), devices = { total: 0, online: 0, offline: 0, pending: 0, outdated: 0 }, versions = new Map<string, number>()
    for (const row of enabled ? repo.currentDevices() : []) {
      const d = device(row, s)
      devices.total++
      if (d.approval === 'PENDING') devices.pending++
      else if (d.status === 'ONLINE') devices.online++
      else devices.offline++
      if (d.outdated) devices.outdated++
      if (d.app_version) versions.set(d.app_version, (versions.get(d.app_version) ?? 0) + 1)
    }
    const now = clock()
    const rawStats = repo.interactionStats() as Row | undefined
    const interactions = {
      total_jobs: Number(rawStats?.total_jobs) || 0,
      success_count: Number(rawStats?.success_count) || 0,
      failed_count: Number(rawStats?.failed_count) || 0,
      pending_count: Number(rawStats?.pending_count) || 0,
      total_reward: Number(rawStats?.total_reward) || 0,
      unique_pages: Number(rawStats?.unique_pages) || 0,
    }
    return {
      devices: enabled ? devices : null,
      versions: Array.from(versions, ([app_version, count]) => ({ app_version, count })),
      accounts: repo.counts('accounts'), pages: repo.counts('pages'),
      interactions,
      sync_failed_24h: repo.failedDay(iso(clock() - 86400000)),
      alerts_open: repo.openCount(enabled)!.n, metrics: latest(),
      events_24h: Array.from({ length: 24 }, (_, i) => {
        const h = hour(now - (23 - i) * 3600000)
        return { hour: h, count: enabled ? repo.hourly(h)?.count ?? 0 : 0 }
      })
    }
  }
  function metrics(range = '1h') {
    const span = ({ '1h': 1, '6h': 6, '24h': 24, '7d': 168 } as Row)[range] * 3600000
    const start = clock() - span
    return { current: latest(), items: repo.buckets(start, span) }
  }
  return { settings, device, activity, sync, detect, sample, overview, metrics }
}

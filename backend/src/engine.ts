import { randomUUID } from 'node:crypto'
import { iso, type open, type Row } from './db.ts'
export const hour = (ms: number) => iso(Math.floor(ms / 3600000) * 3600000)
export const visible = (d: Row, role: string) => ({ ...d, last_ip: role === 'viewer' ? null : d.last_ip })
export function engine(store: ReturnType<typeof open>, clock: () => number, emit: (name: string, row: Row) => void) {
  const { one, all, run } = store
  const settings = () => one('select * from settings')!
  function device({ token, ...d }: Row, s = settings()) {
    const a = d.app_version.split('.'), b = s.min_app_version?.split('.') ?? []
    let delta = 0
    for (let i = 0; i < 4 && !delta; i++)delta = (a[i] ?? '0').localeCompare(b[i] ?? '0', 'en', { numeric: true })
    const online = d.approval === 'APPROVED' && d.last_seen_at && Date.parse(d.last_seen_at) >= clock() - s.offline_after_seconds * 1000
    return { ...d, outdated: delta < 0, status: online ? 'ONLINE' : 'OFFLINE' } as Row
  }
  function activity(action: string, actor?: Row, target?: string, id?: string, request?: string, deviceId?: string) {
    const type = actor?.username ? 'user' : actor ? 'device' : 'system'
    const result = run('insert into activity(at,actor_type,actor_id,actor_name,action,target_type,target_id,device_id,request_id) values(?,?,?,?,?,?,?,?,?)', iso(clock()), type, actor?.id ?? null, actor?.username ?? type, action, target ?? null, id ?? null, deviceId ?? (target === 'device' ? id : null) ?? null, request ?? null)
    emit('activity.created', { ...one('select * from activity where id=?', result.lastInsertRowid), details: {} })
  }
  function alert(type: string, bad: boolean, value: number | null, d?: Row, open = true) {
    const at = iso(clock()), did = d?.id ?? null
    const old = one("select * from alerts where type=? and device_id is ? and state!='RESOLVED'", type, did)
    if (bad ? (old || !open) : !old) return
    const id = old?.id ?? randomUUID()
    if (bad) run("insert into alerts values(?,?,'OPEN',?,?,?,?,?,null,null,null)", id, type, d ? 'warning' : 'critical', did, d?.name ?? null, value, at)
    else run("update alerts set state='RESOLVED',resolved_at=? where id=?", at, id)
    emit('alert.updated', one('select * from alerts where id=?', id)!)
    activity(bad ? 'alert.opened' : 'alert.resolved', undefined, 'alert', id, undefined, did)
  }
  function sync(d: Row, changed = true) {
    const bad = d.approval === 'APPROVED' && d.status === 'OFFLINE'
    if (changed || bad && !one("select id from alerts where device_id=? and state!='RESOLVED'", d.id)) emit('device.updated', d)
    alert('DEVICE_OFFLINE', bad, null, d)
  }
  function detect() {
    const s = settings()
    for (const d of all("select * from devices where approval='APPROVED'")) sync(device(d, s), false)
  }
  function sample(m: Row) {
    const at = iso(clock())
    run('insert into metrics values(?,?,?,?,?,?,?,?)', at, m.cpu_percent, m.load1, m.mem_used_mb, m.mem_total_mb, m.swap_used_mb, m.disk_used_gb, m.disk_total_gb)
    emit('metrics.sample', { at, ...m })
    const s = settings(), recent = all('select * from metrics order by rowid desc limit 3')
    for (const type of ['cpu', 'memory', 'disk']) {
      const percent = (r: Row) => type === 'cpu' ? r.cpu_percent : type === 'memory' ? 100 * r.mem_used_mb / r.mem_total_mb : 100 * r.disk_used_gb / r.disk_total_gb
      const high = (r: Row) => percent(r) >= s[type + '_alert_percent']
      alert('HOST_' + type.toUpperCase(), high(m), percent(m), undefined, recent.length === 3 && recent.every(high))
    }
  }
  const latest = () => one('select * from metrics order by at desc,rowid desc limit 1') ?? null
  function overview() {
    const s = settings(), devices = { total: 0, online: 0, offline: 0, pending: 0, outdated: 0 }, versions = new Map<string, number>()
    for (const row of all("select * from devices where approval!='REVOKED'")) {
      const d = device(row, s)
      devices.total++
      if (d.approval === 'PENDING') devices.pending++
      else if (d.status === 'ONLINE') devices.online++
      else devices.offline++
      if (d.outdated) devices.outdated++
      versions.set(d.app_version, (versions.get(d.app_version) ?? 0) + 1)
    }
    const now = clock()
    return {
devices, versions: Array.from(versions, ([app_version, count]) => ({ app_version, count })), alerts_open: one("select count(*) n from alerts where state='OPEN'")!.n, metrics: latest(), events_24h: Array.from({ length: 24 }, (_, i) => {
        const h = hour(now - (23 - i) * 3600000)
        return { hour: h, count: one('select count from hourly where hour=?', h)?.count ?? 0 }
      })
}
  }
  function metrics(range = '1h') {
    const span = ({ '1h': 1, '6h': 6, '24h': 24, '7d': 168 } as Row)[range] * 3600000
    const start = clock() - span
    const fields = ['cpu_percent', 'load1', 'mem_used_mb', 'mem_total_mb', 'swap_used_mb', 'disk_used_gb', 'disk_total_gb']
    const avg = fields.map(k => (k.endsWith('_mb') ? 'round(avg(' + k + '))' : 'avg(' + k + ')') + ' as ' + k)
    return { current: latest(), items: all('select min(at) at,' + avg.join(',') + ' from metrics where at>=? group by min(719,cast((unixepoch(at,\'subsec\')*1000-?)/? as integer)) order by min(at)', iso(start), start, span / 720) }
  }
  return { settings, device, activity, sync, detect, sample, overview, metrics }
}

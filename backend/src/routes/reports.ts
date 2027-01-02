import { iso, type Row } from '../db.ts'
import { required, type Context } from './context.ts'
import { list } from './metadata.ts'

export function reports({ path, repo: r, q, id, devicesEnabled, service, clock }: Context) {
  if (path === '/sync/page-runs/{id}') {
    const run = required(r.one('select * from page_sync_runs where id=?', id))
    const items = r.syncRunItems(id)
    return { ...run, items }
  }
  if (path === '/sync/page-runs') {
    return r.syncRuns(q)
  }
  if (path.endsWith('/errors')) {
    required(r.one('select id from runs where id=?', id))
    return list(r, q, 'line,uid,code', 'row_errors where run_id=?', [id], 'line')
  }
  if (path.endsWith('/runs')) {
    const keys = ['source', 'state', 'kind'].filter(k => k in q)
    return list(r, q, '*', 'runs where 1' + keys.map(k => ' and ' + k + '=?').join(''), keys.map(k => q[k]), 'started_at desc,rowid desc')
  }
  if (path === '/sync/status') {
    const data = service.overview()
    const fresh = (table: string) => r.one('select count(*) total,count(*)-count(synced_at) never_synced,max(synced_at) last_synced_at from ' + table)
    const last = (source: string) => r.one('select * from runs where source=? order by started_at desc,rowid desc limit 1', source) ?? null
    const d = data.devices
    return {
      devices: d ? { total: d.total, online: d.online, offline: d.offline, ...r.one("select count(*)-count(last_seen_at) never_seen,max(last_seen_at) last_seen_at from devices where approval!='REVOKED'") } : null,
      accounts: fresh('accounts'), pages: fresh('pages'), running: r.all("select * from runs where state='RUNNING'"), last_import: last('import'), last_api: last('api'), failed_24h: data.sync_failed_24h
    }
  }
  const by = (table: string, k: string) => r.all('select ' + k + ' key,count(*) count from ' + table + ' group by ' + k)
  const n = q.days ?? 30, today = Date.parse(iso(clock()).slice(0, 10))
  const days: Row[] = Array.from({ length: n }, (_, i) => {
    const start = iso(today - (n - i - 1) * 86400000), end = iso(Date.parse(start) + 86400000)
    const devices_online = devicesEnabled ? r.one('select count(distinct device_id) n from periods join devices on devices.id=periods.device_id where started_at<? and coalesce(ended_at,last_seen_at)>=?', end, start)!.n : 0
    const device_events = devicesEnabled ? r.one('select count(*) n from events where received_at>=? and received_at<?', start, end)!.n : 0
    return { day: start.slice(0, 10), devices_online, device_events, account_changes: 0, page_changes: 0 }
  })
  for (const item of r.all('select * from daily_changes where day>=?', days[0].day)) {
    const day = days.find(d => d.day === item.day)
    if (day) day[item.kind === 'accounts' ? 'account_changes' : 'page_changes'] = item.n
  }
  return {
    days, devices: devicesEnabled ? { by_group: by('devices', 'group_id'), by_model: by('devices', 'model'), by_os: by('devices', 'os_version'), by_app: by('devices', 'app_version') } : null,
    accounts: { by_group: by('accounts', 'group_id'), by_status: by('accounts', 'status') },
    pages: { by_status: by('pages', 'status'), without_account: r.one('select count(*) n from pages where account_id is null')!.n }
  }
}

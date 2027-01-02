import { recordChange } from '../store/history.ts'
import { randomUUID } from 'node:crypto'
import { type Row, iso } from '../db.ts'
import { csv, fail, required, type Context } from './context.ts'
import { parseImport } from '../import.ts'

type Repo = Context['repo']
export function list(repo: Repo, q: Row, fields: string, from: string, args: any[], order: string, exporting = false) {
  const page = q.page ?? 1, page_size = q.page_size ?? 25
  const items = repo.all('select ' + fields + ' from ' + from + ' order by ' + order + ' limit ? offset ?', ...args, exporting ? -1 : page_size, exporting ? 0 : (page - 1) * page_size)
  return { items, page, page_size, total: exporting || page === 1 && items.length < page_size ? items.length : repo.one('select count(*) n from ' + from, ...args)!.n }
}
const groups = "select id,kind,name,note,created_at,updated_at,case kind when 'account' then (select count(*) from accounts where group_id=g.id) else (select count(*) from devices where group_id=g.id) end members from groups g"
export function save(repo: Repo, table: string, old: Row | undefined, input: Row, at: string, actor: string, source = 'manual', run: string | null = null) {
  const accounts = table === 'accounts', link = accounts ? 'group_id' : 'account_id'
  const id = old?.id ?? randomUUID()
  const row: Row = { name: input.uid, status: 'PENDING', note: '', [link]: null, ...old, ...input }
  const changed = recordChange(repo, table, id, old, row, at, actor, source, run)
  if (!changed && old && source === 'manual') return id
  const searchNote = accounts ? (row.note ?? '') : ((row.note ?? '') + ' ' + (row.note2 ?? '') + ' ' + (row.note3 ?? ''))
  const args = [(row.uid + ' ' + row.name + ' ' + searchNote).toLowerCase(), row.name, row.status, row.note, row[link], source === 'manual' ? old?.source ?? source : source, source === 'manual' ? old?.synced_at ?? null : at, at]
  if (old) {
    const extra = accounts ? ',device_id=?' : ',avatar=?,check_status=?,permission_status=?,last_checked_at=?,note2=?,note3=?'
    const extraArgs = accounts ? [row.device_id ?? old.device_id ?? null] : [row.avatar ?? old.avatar ?? null, row.check_status ?? old.check_status ?? 'UNKNOWN', row.permission_status ?? old.permission_status ?? 'UNKNOWN', row.last_checked_at ?? old.last_checked_at ?? null, row.note2 ?? old.note2 ?? '', row.note3 ?? old.note3 ?? '']
    repo.run('update ' + table + ' set search_text=?,name=?,status=?,note=?,' + link + '=?,source=?,synced_at=?,updated_at=?' + extra + ' where id=?', ...args, ...extraArgs, id)
  } else {
    const extra = accounts ? ',device_id' : ',avatar,check_status,permission_status,last_checked_at,note2,note3'
    const extraArgs = accounts ? [row.device_id ?? null] : [row.avatar ?? null, row.check_status ?? 'UNKNOWN', row.permission_status ?? 'UNKNOWN', null, row.note2 ?? '', row.note3 ?? '']
    repo.run('insert into ' + table + '(search_text,name,status,note,' + link + ',source,synced_at,updated_at' + extra + ',id,uid,created_at) values(?,?,?,?,?,?,?,?' + ',?'.repeat(extraArgs.length) + ',?,?,?)', ...args, ...extraArgs, id, row.uid, at)
  }
  if (!accounts && row.account_id) {
    repo.run('insert or ignore into account_pages(page_id,account_id,created_at) values(?,?,?)', id, row.account_id, at)
  }
  return id
}
export function importRows(repo: Repo, b: Row, actor: string, at: string, rows = parseImport(b)) {
  const steps = importSteps(repo, b, actor, at, rows)
  let next = steps.next()
  while (!next.done) next = steps.next()
  return next.value
}
export function* importSteps(repo: Repo, b: Row, actor: string, at: string, rows: ReturnType<typeof parseImport>) {
  const { kind, dry_run } = b, run_id = dry_run ? null : randomUUID()
  const result = { run_id, dry_run, total: rows.length, created: 0, updated: 0, unchanged: 0, skipped: 0, failed: 0, errors: [] as Row[] }
  if (run_id) repo.run("insert into runs(id,source,kind,actor_name,file_name,started_at) values(?,'import',?,?,?,?)", run_id, kind, actor, b.file_name, at)
  let index = 0
  for (const { line, uid, code, row } of rows) {
    if (++index % 250 === 0) yield
    function reject(reason: string) {
      if (++result.failed <= 100) result.errors.push({ line, uid, code: reason })
      if (run_id && result.failed <= 1000) repo.run('insert into row_errors values(?,?,?,?)', run_id, line, uid, reason)
    }
    if (code) { reject(code); continue }
    const old = repo.one('select * from ' + kind + ' where uid=?', uid)
    if (old && b.on_duplicate === 'skip') { result.skipped++; continue }
    if ('account_uid' in row) {
      row.account_id = row.account_uid ? repo.one('select id from accounts where uid=?', row.account_uid)?.id : null
      if (row.account_id === undefined) { reject('UNKNOWN_ACCOUNT'); continue }
      delete row.account_uid
    }
    if ('group' in row) {
      const norm = row.group.toLowerCase()
      let id = norm ? repo.one("select id from groups where kind='account' and norm=?", norm)?.id : null
      if (id === undefined) {
        id = randomUUID()
        if (run_id) {
          repo.run("insert into groups values(?,'account',?,?,'',?,?)", id, row.group, norm, at, at)
          recordChange(repo, 'groups', id, undefined, { name: row.group, note: '' }, at, actor, 'import', run_id)
        }
      }
      row.group_id = id
      delete row.group
    }
    if (!row.name) delete row.name
    if (!old) result.created++
    else if (Object.keys(row).some(k => old[k] !== row[k])) result.updated++
    else result.unchanged++
    if (run_id) save(repo, kind, old, row, at, actor, 'import', run_id)
  }
  const { total, created, updated, unchanged, skipped, failed } = result
  if (run_id) repo.run('update runs set state=?,finished_at=?,total=?,created=?,updated=?,unchanged=?,skipped=?,failed=? where id=?', failed === total ? 'FAILED' : failed ? 'PARTIAL' : 'SUCCESS', at, total, created, updated, unchanged, skipped, failed, run_id)
  return result
}
export function metadata(c: Context) {
  const { repo: r, path, b, q, method, id, actor, res, audit } = c
  const now = c.at(), user = actor.username
  const table = path.split('/')[1], accounts = table === 'accounts'
  if (table === 'imports') {
    const result = importRows(r, b, user, now)
    if (!b.dry_run) audit(b.kind + '.imported', 'run', result.run_id!)
    return result
  }
  if (table === 'jobs') {
    if (path === '/jobs/interaction-stats' && method === 'get') {
      const raw = r.interactionStats() as Row | undefined
      const stats = {
        total_jobs: Number(raw?.total_jobs) || 0,
        success_count: Number(raw?.success_count) || 0,
        failed_count: Number(raw?.failed_count) || 0,
        pending_count: Number(raw?.pending_count) || 0,
        total_reward: Number(raw?.total_reward) || 0,
        unique_pages: Number(raw?.unique_pages) || 0,
      }
      const byAction = r.interactionsByAction().map((r: Row) => ({
        action: r.action, total: Number(r.total) || 0,
        success: Number(r.success) || 0, reward: Number(r.reward) || 0,
      }))
      const recent = r.recentInteractions(20).map((r: Row) => ({
        ...r, reward: Number(r.reward) || 0,
      }))
      return { stats, by_action: byAction, recent }
    }
    if (method === 'get') {
      if (id) {
        const job = required(r.one('select * from jobs where id=?', id))
        job.payload = JSON.parse(String(job.payload || '{}'))
        job.attempts = r.jobAttempts(id)
        return job
      }
      const result = r.jobs(q)
      for (const j of result.items) j.payload = JSON.parse(String(j.payload || '{}'))
      return result
    }
    if (method === 'delete' && id) {
      const job = required(r.one('select * from jobs where id=?', id))
      if (!['CREATED', 'QUEUED'].includes(String(job.status))) fail(409, 'INVALID_STATE')
      r.cancelJob(id, now)
      audit('job.cancelled', 'job', id)
      return r.one('select * from jobs where id=?', id)
    }
    if (method === 'post') {
      const deviceId = b.device_id
      if (!deviceId) fail(400, 'VALIDATION')
      required(r.deviceById(deviceId))
      const action = (b.action ?? '').trim()
      if (!action) fail(400, 'VALIDATION')

      if (b.idempotency_key) {
        const existing = r.jobByIdempotencyKey(b.idempotency_key)
        if (existing) { existing.payload = JSON.parse(String(existing.payload || '{}')); return existing }
      }

      const jobId = randomUUID()
      const reward = Number(b.reward) || 0
      r.createJob(
        jobId, deviceId,
        b.account_uid ? String(b.account_uid) : null,
        b.page_uid ? String(b.page_uid) : null,
        action,
        JSON.stringify(b.payload ?? {}),
        b.priority ?? 0,
        b.idempotency_key ?? null,
        b.max_retries ?? 3,
        now,
        reward,
      )
      audit('job.created', 'job', jobId)
      res.code(201)
      const created = r.job(jobId)!
      created.payload = JSON.parse(String(created.payload || '{}'))
      return created
    }
    fail(405, 'METHOD_NOT_ALLOWED')
  }
  if (table === 'groups') {
    if (method === 'get') return { items: r.all(groups + (q.kind ? ' where kind=?' : '') + ' order by norm', ...q.kind ? [q.kind] : []) }
    const old = id ? required(r.one('select * from groups where id=?', id)) : undefined
    if (method === 'delete') {
      for (const a of r.all('select * from accounts where group_id=?', id)) save(r, 'accounts', a, { group_id: null }, now, user)
      for (const d of r.all('select id,group_id from devices where group_id=?', id)) {
        recordChange(r, 'devices', d.id, d, { group_id: null }, now, user)
        r.run('update devices set group_id=null,updated_at=? where id=?', now, d.id)
      }
      recordChange(r, 'groups', id, old, undefined, now, user)
      r.run('delete from groups where id=?', id)
      audit('group.deleted', 'group', id); res.code(204); return
    }
    const key = id ?? randomUUID(), { kind, name, note = '' } = { ...old, ...b }, norm = name.toLowerCase()
    if (r.one('select id from groups where norm=? and kind=? and id<>?', norm, kind, key)) fail(409, 'NAME_TAKEN')
    if (old) r.run('update groups set name=?,norm=?,note=?,updated_at=? where id=?', name, norm, note, now, key)
    else { r.run('insert into groups values(?,?,?,?,?,?,?)', key, kind, name, norm, note, now, now); res.code(201) }
    recordChange(r, 'groups', key, old, { name, note }, now, user)
    audit(old ? 'group.updated' : 'group.created', 'group', key)
    return r.one(groups + ' where id=?', key)
  }
  if (path === '/accounts/{id}/pages' && method === 'get') {
    required(r.one('select id from accounts where id=?', id))
    return { items: r.all(
      'select p.id,p.uid,p.name,p.avatar,p.check_status,p.permission_status,p.status,p.note,p.note2,p.note3,p.last_checked_at,p.synced_at,p.created_at,p.updated_at,' +
      '(select uid from accounts where id=p.account_id) account_uid ' +
      'from account_pages pm join pages p on p.id=pm.page_id where pm.account_id=? order by p.name', id
    ) }
  }
  const link = accounts ? 'group_id' : 'account_id'
  const fields = accounts
    ? 'a.id,a.uid,a.name,a.group_id,a.device_id,a.note,a.status,a.source,a.synced_at,a.created_at,a.updated_at,a.pages_count,' +
      "(select name from groups where id=a.group_id) group_name," +
      "(select name from devices where id=a.device_id) device_name," +
      "(select count(*) from account_pages pm join pages p on p.id=pm.page_id where pm.account_id=a.id and p.check_status='LIVE') live_count," +
      "(select count(*) from account_pages pm join pages p on p.id=pm.page_id where pm.account_id=a.id and p.check_status='DIE') die_count," +
      "(select count(*) from account_pages pm join pages p on p.id=pm.page_id where pm.account_id=a.id and p.check_status NOT IN ('LIVE','DIE')) unknown_count"
    : 'a.id,a.uid,a.name,a.note,a.note2,a.note3,a.status,a.account_id,a.avatar,a.check_status,a.permission_status,a.last_checked_at,a.created_at,a.updated_at,a.source,a.synced_at,' +
      '(select uid from accounts where id=a.account_id) account_uid,(select name from accounts where id=a.account_id) account_name'
  const get = (key: string) => required(r.one('select ' + fields + ' from ' + table + ' a where id=?', key))
  if (method === 'get') {
    if (id) {
      const item = get(id)
      if (!path.endsWith('/history')) return item
      const out = list(r, q, 'id,at,actor_name,action,run_id,changes', 'changes where kind=? and record_id=?', [table, id], 'id desc')
      for (const row of out.items) row.changes = JSON.parse(row.changes)
      return out
    }
    const where = ['1'], args: any[] = []
    for (const k of ['status', 'source', link]) if (k in q) { where.push(k + ' is ?'); args.push(q[k] === 'none' ? null : q[k]) }
    if (q.ids !== undefined) { where.push('id in (select value from json_each(?))'); args.push(JSON.stringify(q.ids.split(','))) }
    if (q.has_pages !== undefined) where.push(q.has_pages ? 'pages_count>0' : 'pages_count=0')
    if (accounts && q.device_id) { where.push('device_id is ?'); args.push(q.device_id === 'none' ? null : q.device_id) }
    if (!accounts && q.check_status) { where.push('check_status=?'); args.push(q.check_status) }
    if (q.q) { where.push("instr(search_text,?)"); args.push(q.q.toLowerCase()) }
    for (const [k, op] of [['updated_from', '>='], ['updated_to', '<=']]) if (q[k]) { where.push('updated_at' + op + '?'); args.push(iso(Date.parse(q[k]))) }
    const exporting = path.endsWith('.csv')
    const out = list(r, q, fields, table + ' a where ' + where.join(' and '), args, (q.sort ?? 'updated_at') + (q.order === 'asc' ? ' asc,a.rowid asc' : ' desc,a.rowid desc'), exporting)
    if (!exporting) return out
    audit(table + '.exported'); res.type('text/csv')
    return csv(out.items.map(x => ({ ...x, group: x.group_name })), accounts ? ['uid', 'name', 'status', 'note', 'group'] : ['uid', 'name', 'status', 'check_status', 'permission_status', 'note', 'note2', 'note3', 'account_uid'])
  }
  const bulk = path.endsWith('/bulk'), del = method === 'delete' || b?.action === 'delete'
  if (del && actor.role !== 'admin') fail(403, 'FORBIDDEN')
  const key = b?.action === 'set_status' ? 'status' : link
  if (bulk && b.ids.some((v: string) => !v)) fail(400, 'VALIDATION')
  if (bulk && Object.keys(b).some(k => !['action', 'ids'].includes(k) && (del || k !== key))) fail(400, 'VALIDATION')
  if (bulk && !del && !(key in b)) fail(400, 'VALIDATION')
  if (b?.[link] != null) required(r.one(accounts ? "select id from groups where kind='account' and id=?" : 'select id from accounts where id=?', b[link]))
  if (b?.uid && r.one('select id from ' + table + ' where uid=?', b.uid)) fail(409, 'UID_EXISTS')
  let changed = 0, last = ''
  for (const target of bulk ? b.ids : [id]) {
    const old = target ? get(target) : undefined
    if (del) {
      if (accounts) {
        for (const p of r.all('select * from pages where account_id=?', target)) save(r, 'pages', p, { account_id: null }, now, user)
        r.run('delete from account_pages where account_id=?', target)
      } else {
        r.run('delete from account_pages where page_id=?', target)
      }
      recordChange(r, table, target, old, undefined, now, user)
      r.run('delete from ' + table + ' where id=?', target)
    } else {
      if (bulk && old?.[key] === b[key]) continue
      last = save(r, table, old, bulk ? { [key]: b[key] } : b, now, user)
    }
    changed++
    audit(table + (del ? '.deleted' : old ? '.updated' : '.created'), table, target ?? last)
  }
  if (bulk) return { changed, skipped: b.ids.length - changed }
  if (del) { res.code(204); return }
  if (!id) res.code(201)
  return get(last)
}

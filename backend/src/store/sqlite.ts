import { migrations } from './migrations.ts'
import { snapshot, createBackup } from './backup.ts'
import { older } from '../version.ts'
import { DatabaseSync, type SQLInputValue as Value } from 'node:sqlite'
import { chmodSync, closeSync, openSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { setImmediate } from 'node:timers/promises'
import { iso, type Row } from '../db.ts'
export function open(path: string, slow: (name: string) => void = name => console.warn('Slow statement', name)) {
  if (path !== ':memory:') {
    closeSync(openSync(path, 'a', 0o600))
    chmodSync(path, 0o600)
  }
  const db = new DatabaseSync(path)
  db.exec('pragma busy_timeout=5000;pragma journal_mode=WAL;pragma foreign_keys=ON;pragma synchronous=FULL')
  function timed<T>(name: string, fn: () => T) {
    const start = performance.now()
    try { return fn() } finally { if (performance.now() - start > 100) slow(name) }
  }
  const cached = new Map<string, ReturnType<typeof db.prepare>>()
  function statement(sql: string) {
    let stmt = cached.get(sql)
    if (!stmt) {
      if (cached.size >= 128) cached.clear()
      stmt = db.prepare(sql)
      cached.set(sql, stmt)
    }
    return stmt
  }
  const namedRun = (name: string, sql: string, ...args: Value[]) => timed(name, () => statement(sql).run(...args))
  const namedOne = (name: string, sql: string, ...args: Value[]) => timed(name, () => statement(sql).get(...args) as Row | undefined)
  const namedAll = (name: string, sql: string, ...args: Value[]) => timed(name, () => db.prepare(sql).all(...args) as Row[])
  const run = namedRun.bind(null, 'run')
  const one = namedOne.bind(null, 'one')
  const all = namedAll.bind(null, 'all')
  function transaction<T>(fn: () => T) {
    timed('beginWrite', () => db.exec('BEGIN IMMEDIATE'))
    try { const result = fn(); timed('commit', () => db.exec('COMMIT')); return result }
    catch (e) { if (db.isTransaction) db.exec('ROLLBACK'); throw e }
  }
  function execMigration(sql: string) {
    const lines = sql.split('\n')
    const bulk: string[] = []
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].trim() === '-- @addcolumn' && i + 1 < lines.length) {
        if (bulk.length) { db.exec(bulk.join('\n')); bulk.length = 0 }
        try { db.exec(lines[++i]) } catch (e: any) { if (!e.message?.includes('duplicate column')) throw e }
      } else { bulk.push(lines[i]) }
    }
    if (bulk.length) db.exec(bulk.join('\n'))
  }
  function migrate(down = false) {
    transaction(() => {
      db.exec('CREATE TABLE IF NOT EXISTS migrations(name TEXT PRIMARY KEY,checksum TEXT)')
      const files = migrations()
      const applied = all('select * from migrations order by name')
      for (const [i, { name, up, undo, checksum }] of files.entries()) {
        if (applied[i]) {
          if (applied[i].name !== name || applied[i].checksum !== checksum) throw Error('Migration mismatch')
          if (down && i === applied.length - 1) { db.exec(undo); run('delete from migrations where name=?', name) }
        } else if (!down) { execMigration(up); run('insert into migrations values(?,?)', name, checksum) }
      }
      if (applied.length > files.length) throw Error('Unknown migration')
    })
  }
  const backup = (target: string) => snapshot(db, target)
  const onlineBackup = (dir: string, now: number) => createBackup(db, dir, now)
  async function purge(now: number, devicesEnabled = true) {
    const days = repo.settings()!.activity_retention_days
    for (const [table, col, age] of [
      ['metrics', 'at', 8], ['heartbeats', 'received_at', 7], ['activity', 'at', days],
      ['events', 'received_at', days], ['hourly', 'hour', days], ['alerts', 'resolved_at', days],
      ['sessions', 'seen', 0.5], ['sessions', 'created', 7]
    ] as const) {
      if (!devicesEnabled && ['events', 'hourly', 'heartbeats'].includes(table)) continue
      const cutoff = now - age * 86400000
      const hostOnly = !devicesEnabled && table === 'alerts' ? "type!='DEVICE_OFFLINE' and " : ''
      const sql = 'delete from ' + table + ' where rowid in (select rowid from ' + table + ' where ' + hostOnly + col + '<?' + (table === 'events' ? ' and occurred_at<?' : '') + ' limit 500)'
      // Future-dated events can remain replayable after receipt expires.
      const args = table === 'sessions' ? [cutoff] : table === 'events' ? [iso(cutoff), iso(cutoff)] : [iso(cutoff)]
      while (db.isOpen) {
        const { changes } = namedRun('purge' + table, sql, ...args)
        if (changes) await setImmediate()
        if (changes !== 500) break
      }
    }
  }
  function addUser(username: string, digest: string, role: string, at: string) {
    const id = randomUUID()
    namedRun('addUser', 'insert into users(id,username,password,role,created_at) values(?,?,?,?,?)', id, username, digest, role, at)
    return id
  }
  const codeFields = 'id,label,(select username from users where id=codes.created_by) as created_by,created_at,expires_at,used_at,device_id'
  function page(table: string, clauses: string[], args: Value[], order: string, q: Row, limit?: number, fields = '*') {
    const from = ' from ' + table + (clauses.length ? ' where ' + clauses.join(' and ') : '')
    const page = q.page ?? 1, page_size = q.page_size ?? 25
    const items = namedAll(table + 'Page', 'select ' + fields + from + ' order by ' + order + ' limit ? offset ?', ...args, limit ?? page_size, limit ? 0 : (page - 1) * page_size)
    return { items, page, page_size, total: limit ? items.length : namedOne(table + 'Count', 'select count(*) n' + from, ...args)!.n }
  }
  db.function('versionKey', { deterministic: true }, version => {
    const parts = String(version).split('.')
    return Array.from({ length: 4 }, (_, i) => {
      const n = (parts[i] ?? '0').replace(/^0+(?=\d)/, '')
      return String(n.length).padStart(10, '0') + n
    }).join('')
  })
  db.function('outdated', { deterministic: true }, (a, b) => Number(older(String(a), b ? String(b) : null)))
  db.function('containsText', { deterministic: true }, (value, term) => Number(String(value ?? '').toLowerCase().includes(String(term).toLowerCase())))
  function counts(table: string) {
    const result: Row = { total: 0, pending: 0, authorized: 0, expired: 0, revoked: 0 }
    for (const row of all('select status,count(*) n from ' + table + ' group by status')) {
      if (row.status) result[row.status.toLowerCase()] = row.n
      result.total += row.n
    }
    return result
  }
  const repo = {
    counts,
    failedDay: (since: string) => one("select count(*) n from runs where state='FAILED' and started_at>=?", since)!.n,
    groupName: (id: string) => one("select name from groups where id=?", id)?.name ?? null,
    deviceGroup: (id: string) => one("select id from groups where id=? and kind='device'", id),
    assignDevice: (id: string, group: string | null) => run("update devices set group_id=? where id=?", group, id),
    demoDevices: (id: string, at: string) => {
      run("insert into groups values(?,'device','Mẫu điện thoại','mẫu điện thoại','',?,?)", id, at, at)
      run('update devices set group_id=?', id)
      run("insert into periods select id,last_seen_at,null,app_version,network from devices where last_seen_at is not null")
    },
    demoGroup: (id: string, at: string) => run("insert into groups values(?,'account','Mẫu tài khoản','mẫu tài khoản','',?,?)", id, at, at),
    run, one, all,
    closePeriods: (before: string) => run("update periods set ended_at=(select last_seen_at from devices where id=device_id) where ended_at is null and device_id in (select id from devices where last_seen_at<?)", before),
    addUser, tasks: (file: string) => timed('tasks', () => tasks(file)),
    saveSettings(next: Row) {
      namedRun('saveSettings', 'update settings set ' + Object.keys(next).map(k => k + '=?').join(','), ...Object.values(next))
    },
    codes: (q: Row) => page('codes', [], [], 'rowid desc', q, undefined, codeFields),
    code: (id: string) => one('select ' + codeFields + ' from codes where id=?', id),
    buckets(start: number, span: number) {
      const fields = ['cpu_percent', 'load1', 'mem_used_mb', 'mem_total_mb', 'swap_used_mb', 'disk_used_gb', 'disk_total_gb']
      const avg = fields.map(k => (k.endsWith('_mb') ? 'round(avg(' + k + '))' : 'avg(' + k + ')') + ' as ' + k)
      return namedAll('buckets', 'select min(at) at,' + avg.join(',') + ' from metrics where at>=? group by min(719,cast((unixepoch(at,\'subsec\')*1000-?)/? as integer)) order by min(at)', iso(start), start, span / 720)
    },
    devices(q: Row, since: string, min: string | null, exporting: boolean) {
      const clauses: string[] = [], args: Value[] = []
      if (q.deleted === 'true') { clauses.push('deleted_at IS NOT NULL') }
      else { clauses.push('deleted_at IS NULL') }
      if ('group_id' in q) { clauses.push('group_id is ?'); args.push(q.group_id === 'none' ? null : q.group_id) }
      if ('ids' in q) { clauses.push('id in (select value from json_each(?))'); args.push(JSON.stringify(q.ids.split(','))) }
      if (q.approval) { clauses.push('approval=?'); args.push(q.approval) }
      if (q.status) { clauses.push("case when approval='APPROVED' and last_seen_at>=? then 'ONLINE' else 'OFFLINE' end=?"); args.push(since, q.status) }
      if (q.outdated !== undefined) { clauses.push('outdated(app_version,?)=?'); args.push(min, +q.outdated) }
      if (q.q) { clauses.push('(containsText(name,?) or containsText(model,?) or containsText(install_id,?) or containsText(last_ip,?))'); args.push(q.q, q.q, q.q, q.q) }
      const sort = q.sort === 'app_version' ? 'versionKey(app_version)' : ['name', 'last_seen_at', 'battery_level', 'model', 'os_version'].includes(q.sort) ? q.sort : 'created_at'
      return page('devices', clauses, args, sort + (q.order === 'asc' ? ' asc' : ' desc') + ',rowid desc', q, exporting ? -1 : undefined)
    },
    alerts(q: Row, enabled: boolean) {
      const keys = ['state', 'type'].filter(k => q[k])
      const clauses = keys.map(k => k + '=?')
      if (!enabled) clauses.push("(type!='DEVICE_OFFLINE' or state='RESOLVED')")
      return page('alerts', clauses, keys.map(k => q[k]), 'rowid desc', q)
    },
    activities(q: Row, exporting: boolean) {
      const keys = ['actor_type', 'action', 'device_id'].filter(k => q[k] !== undefined)
      const clauses = keys.map(k => k + '=?'), args = keys.map(k => q[k])
      if (q.category) { clauses.push("(substr(action,1,instr(action,'.')) IN ('auth.','user.','settings.','backup.','integration.') OR substr(action,-9)='.exported' OR substr(action,-8)='.deleted')=?"); args.push(Number(q.category === "audit")) }
      if (q.from) { clauses.push('at>=?'); args.push(iso(Date.parse(q.from))) }
      if (q.to) { clauses.push('at<=?'); args.push(iso(Date.parse(q.to))) }
      if (q.q) { clauses.push("instr(lower(actor_name||' '||action||' '||ifnull(target_id,'')),lower(?))"); args.push(q.q) }
      // A short page already determines the total. Full pages use a forward scan.
      if (q.q && !exporting && clauses.length === 1) {
        const page = q.page ?? 1, page_size = q.page_size ?? 25
        const offset = (page - 1) * page_size
        const term = one('select lower(?) term', q.q)!.term
        const hits = namedAll('searchPage', 'select id from activity_search where instr(body,?) order by id desc limit ? offset ?',
          term, page_size, offset)
        const total = hits.length === page_size || (!hits.length && offset)
          ? namedOne('searchCount', 'select count(*) n from activity_search where instr(body,?)', term)!.n
          : offset + hits.length
        const items = hits.length ? namedAll('searchItems',
          'select * from activity where id in (' + hits.map(() => '?').join(',') + ') order by id desc', ...hits.map(h => h.id)) : []
        for (const row of items) row.details = JSON.parse(row.details)
        return { items, total, page, page_size }
      }
      const result = page('activity', clauses, args, 'id desc', q, exporting ? 50000 : undefined)
      for (const row of result.items) row.details = JSON.parse(row.details)
      return result
    },
    session: (sid: Value, idle: Value, absolute: Value) => namedOne('session', 'select u.*,s.created,s.hash,s.seen from sessions s join users u on u.id=s.user_id where hash=? and disabled=0 and seen>? and created>?', sid, idle, absolute),
    deviceByToken: (token: Value) => namedOne('deviceByToken', 'select * from devices where token=?', token),
    touch: (now: Value, sid: Value, before: Value) => namedRun('touch', 'update sessions set seen=? where hash=? and seen<=?', now, sid, before),
    passwordFor: (username: Value) => namedOne('passwordFor', 'select password from users where username=?', username),
    authorized: (id: Value, token: Value) => namedOne('authorized', "select id from devices where id=? and token=? and approval='APPROVED' and deleted_at is null", id, token),
    deviceById: (id: Value) => namedOne('deviceById', 'select * from devices where id=?', id),
    userByName: (username: Value) => namedOne('userByName', 'select * from users where username=?', username),
    loggedIn: (at: Value, id: Value) => namedRun('loggedIn', 'update users set last_login_at=? where id=?', at, id),
    startSession: (sid: Value, user: Value, created: Value, seen: Value) => namedRun('startSession', 'insert into sessions values(?,?,?,?)', sid, user, created, seen),
    logout: (sid: Value) => namedRun('logout', 'delete from sessions where hash=?', sid),
    changePassword: (digest: Value, id: Value) => namedRun('changePassword', 'update users set password=? where id=?', digest, id),
    expireOthers: (id: Value, sid: Value) => namedRun('expireOthers', 'delete from sessions where user_id=? and hash<>?', id, sid),
    users: (q: Row) => page('users', [], [], 'rowid desc', q),
    usernameExists: (username: Value) => namedOne('usernameExists', 'select id from users where username=?', username),
    user: (id: Value) => namedOne('user', 'select * from users where id=?', id),
    editUser: (role: Value, disabled: Value, digest: Value, id: Value) => namedRun('editUser', 'update users set role=?,disabled=?,password=? where id=?', role, disabled, digest, id),
    enabledAdmin: () => namedOne('enabledAdmin', "select id from users where disabled=0 and role='admin'"),
    expireAll: (id: Value) => namedRun('expireAll', 'delete from sessions where user_id=?', id),
    allDevices: () => namedAll('allDevices', 'select * from devices'),
    issueCode: (id: Value, digest: Value, label: Value, user: Value, created: Value, expires: Value) => namedRun('issueCode', 'insert into codes values(?,?,?,?,?,?,null,null)', id, digest, label, user, created, expires),
    usableCode: (digest: Value, now: Value) => namedOne('usableCode', 'select * from codes where hash=? and used_at is null and expires_at>?', digest, now),
    installed: (installId: Value) => namedOne('installed', 'select * from devices where install_id=?', installId),
    enroll: (id: Value, installId: Value, token: Value, name: Value, model: Value, os: Value, version: Value, build: Value, created: Value, updated: Value) => namedRun('enroll', `insert into devices(id,install_id,token,name,model,os_version,app_version,app_build,created_at,updated_at) values(?,?,?,?,?,?,?,?,?,?)
 on conflict(install_id) do update set token=excluded.token,name=excluded.name,model=excluded.model,os_version=excluded.os_version,app_version=excluded.app_version,app_build=excluded.app_build,updated_at=excluded.updated_at,approved_at=null,approval='PENDING',battery_level=null,network=null,free_disk_mb=null,last_seen_at=null,last_ip=null`, id, installId, token, name, model, os, version, build, created, updated),
    consumeCode: (at: Value, device: Value, id: Value) => namedRun('consumeCode', 'update codes set used_at=?,device_id=? where id=?', at, device, id),
    heartbeat: (os: Value, version: Value, build: Value, battery: Value, disk: Value, network: Value, seen: Value, ip: Value, updated: Value, id: Value) => namedRun('heartbeat', 'update devices set os_version=?,app_version=?,app_build=?,battery_level=?,free_disk_mb=?,network=?,last_seen_at=?,last_ip=?,updated_at=? where id=?', os, version, build, battery, disk, network, seen, ip, updated, id),
    recordBeat: (id: Value) => namedRun('recordBeat', 'insert into heartbeats select id,last_seen_at,app_version,battery_level,free_disk_mb,network from devices where id=?', id),
    event: (device: Value, event: Value) => namedOne('event', 'select hash from events where device_id=? and event_id=?', device, event),
    addEvent: (device: Value, event: Value, digest: Value, payload: Value, received: Value, occurred: Value) => namedRun('addEvent', 'insert into events values(?,?,?,?,?,?)', device, event, digest, payload, received, occurred),
    incrementHour: (hour: Value) => namedRun('incrementHour', 'insert into hourly values(?,1) on conflict(hour) do update set count=count+1', hour),
    history: (device: Value, limit: Value) => namedAll('history', 'select received_at,app_version,battery_level,free_disk_mb,network from heartbeats where device_id=? order by received_at desc,rowid desc limit ?', device, limit),
    editDevice: (name: Value, note: Value, updated: Value, id: Value) => namedRun('editDevice', 'update devices set name=?,note=?,updated_at=? where id=?', name, note, updated, id),
    softDeleteDevice: (id: Value, deletedAt: Value, deletedBy: Value) => namedRun('softDeleteDevice', 'update devices set deleted_at=?,deleted_by=?,token=null,updated_at=? where id=?', deletedAt, deletedBy, deletedAt, id),
    restoreDevice: (id: Value, updated: Value) => namedRun('restoreDevice', "update devices set deleted_at=null,deleted_by=null,approval='PENDING',updated_at=? where id=?", updated, id),
    addManualDevice: (id: Value, name: Value, ip: Value, model: Value, note: Value, groupId: Value, source: Value, created: Value) => namedRun('addManualDevice', "insert into devices(id,name,last_ip,model,note,group_id,source,approval,created_at,updated_at) values(?,?,?,?,?,?,?,'PENDING',?,?)", id, name, ip, model, note, groupId, source, created, created),
    deviceByIp: (ip: Value) => namedOne('deviceByIp', 'select * from devices where last_ip=? and deleted_at is null', ip),
    allDeviceIps: () => all('select last_ip from devices where last_ip is not null and deleted_at is null').map((r: Row) => r.last_ip as string),
    syncRunByDeviceAndSyncId: (deviceId: Value, syncId: Value) => namedOne('syncRunByDeviceAndSyncId', 'select * from page_sync_runs where device_id=? and sync_id=?', deviceId, syncId),
    syncRuns: (q: Row) => {
      const clauses: string[] = [], args: Value[] = []
      if (q.device_id) { clauses.push('device_id=?'); args.push(q.device_id) }
      if (q.account_uid) { clauses.push('account_uid=?'); args.push(q.account_uid) }
      if (q.status) { clauses.push('status=?'); args.push(q.status) }
      return page('page_sync_runs', clauses, args, 'received_at desc', q)
    },
    syncRunItems: (runId: Value) => namedAll('syncRunItems', 'select * from page_sync_items where run_id=? order by id', runId),
    jobs: (q: Row) => {
      const clauses: string[] = [], args: Value[] = []
      if (q.device_id) { clauses.push('device_id=?'); args.push(q.device_id) }
      if (q.account_uid) { clauses.push('account_uid=?'); args.push(q.account_uid) }
      if (q.status) { clauses.push('status=?'); args.push(q.status) }
      if (q.action) { clauses.push('action=?'); args.push(q.action) }
      if (q.source) { clauses.push('source=?'); args.push(q.source) }
      return page('jobs', clauses, args, q.sort === 'priority' ? 'priority desc,created_at desc' : 'created_at desc', q)
    },
    job: (id: Value) => namedOne('job', 'select * from jobs where id=?', id),
    jobAttempts: (jobId: Value) => namedAll('jobAttempts', 'select * from job_attempts where job_id=? order by attempt', jobId),
    createJob: (id: Value, deviceId: Value, accountUid: Value, pageUid: Value, action: Value, payload: Value, priority: Value, idempotencyKey: Value, maxRetries: Value, created: Value, reward?: Value) => namedRun('createJob', "insert into jobs(id,device_id,account_uid,page_uid,action,payload,status,priority,idempotency_key,max_retries,reward,created_at) values(?,?,?,?,?,?,'QUEUED',?,?,?,?,?)", id, deviceId, accountUid, pageUid, action, payload, priority, idempotencyKey, maxRetries, reward ?? 0, created),
    jobByIdempotencyKey: (key: Value) => namedOne('jobByIdempotencyKey', 'select * from jobs where idempotency_key=?', key),
    cancelJob: (id: Value, at: Value) => namedRun('cancelJob', "update jobs set status='CANCELLED',completed_at=? where id=? and status in ('CREATED','QUEUED')", at, id),
    statusChecks: (q: Row) => {
      const clauses: string[] = [], args: Value[] = []
      if (q.page_id) { clauses.push('page_id=?'); args.push(q.page_id) }
      if (q.status) { clauses.push('status=?'); args.push(q.status) }
      return page('page_status_checks', clauses, args, 'created_at desc', q)
    },
    createStatusCheck: (pageId: Value, pageUid: Value, checkType: Value, created: Value) => namedRun('createStatusCheck', "insert into page_status_checks(page_id,page_uid,check_type,status,created_at) values(?,?,?,'PENDING',?)", pageId, pageUid, checkType, created),
    approval: (state: Value, approvedAt: Value, keepToken: Value, updated: Value, id: Value) => namedRun('approval', 'update devices set approval=?,approved_at=?,token=case when ? then token else null end,updated_at=? where id=?', state, approvedAt, keepToken, updated, id),
    alert: (id: Value) => namedOne('alert', 'select * from alerts where id=?', id),
    ack: (user: Value, at: Value, id: Value) => namedRun('ack', "update alerts set state='ACKED',acked_by=?,acked_at=? where id=?", user, at, id),
    settings: () => namedOne('settings', 'select * from settings'),
    audit: (at: Value, actorType: Value, actorId: Value, actorName: Value, action: Value, target: Value, targetId: Value, device: Value, request: Value, details: Value) => namedOne('audit', 'insert into activity(at,actor_type,actor_id,actor_name,action,target_type,target_id,device_id,request_id,details) values(?,?,?,?,?,?,?,?,?,?) returning *', at, actorType, actorId, actorName, action, target, targetId, device, request, details),
    unresolved: (type: Value, device: Value) => namedOne('unresolved', "select * from alerts where type=? and device_id is ? and state!='RESOLVED'", type, device),
    openAlert: (id: Value, type: Value, severity: Value, device: Value, name: Value, value: Value, at: Value) => namedRun('openAlert', "insert into alerts values(?,?,'OPEN',?,?,?,?,?,null,null,null)", id, type, severity, device, name, value, at),
    resolveAlert: (at: Value, id: Value) => namedRun('resolveAlert', "update alerts set state='RESOLVED',resolved_at=? where id=?", at, id),
    deviceAlert: (id: Value) => namedOne('deviceAlert', "select id from alerts where device_id=? and state!='RESOLVED'", id),
    approved: () => namedAll('approved', "select * from devices where approval='APPROVED'"),
    sample: (at: Value, cpu: Value, load: Value, used: Value, total: Value, swap: Value, disk: Value, capacity: Value) => namedRun('sample', 'insert into metrics values(?,?,?,?,?,?,?,?)', at, cpu, load, used, total, swap, disk, capacity),
    recent: () => namedAll('recent', 'select * from metrics order by rowid desc limit 3'),
    latest: () => namedOne('latest', 'select * from metrics order by at desc,rowid desc limit 1'),
    currentDevices: () => namedAll('currentDevices', "select * from devices where approval!='REVOKED'"),
    openCount: (enabled: boolean) => namedOne('openCount', "select count(*) n from alerts where state='OPEN' and (? or type!='DEVICE_OFFLINE')", Number(enabled)),
    hourly: (hour: Value) => namedOne('hourly', 'select count from hourly where hour=?', hour),
    hasUsers: () => namedOne('hasUsers', 'select id from users'),
    demo: (id: Value, install: Value, name: Value, approval: Value, created: Value, updated: Value, seen: Value) => namedRun('demo', "insert into devices(id,install_id,name,model,os_version,app_version,app_build,approval,created_at,updated_at,last_seen_at) values(?,?,?,'iPhone','18','1.0','1',?,?,?,?)", id, install, name, approval, created, updated, seen),
    servers: () => namedAll('servers', 'select id,name,type,base_url,enabled,created_at,updated_at from servers order by created_at'),
    server: (id: Value) => namedOne('server', 'select * from servers where id=?', id),
    createServer: (id: Value, name: Value, type: Value, baseUrl: Value, cipher: Value, created: Value) => namedRun('createServer', 'insert into servers(id,name,type,base_url,api_key_cipher,enabled,created_at,updated_at) values(?,?,?,?,?,1,?,?)', id, name, type, baseUrl, cipher, created, created),
    updateServer: (name: Value, baseUrl: Value, enabled: Value, updated: Value, id: Value) => namedRun('updateServer', 'update servers set name=?,base_url=?,enabled=?,updated_at=? where id=?', name, baseUrl, enabled, updated, id),
    updateServerKey: (cipher: Value, updated: Value, id: Value) => namedRun('updateServerKey', 'update servers set api_key_cipher=?,updated_at=? where id=?', cipher, updated, id),
    deleteServer: (id: Value) => namedRun('deleteServer', 'delete from servers where id=?', id),
    createJobWithSource: (id: Value, deviceId: Value, accountUid: Value, pageUid: Value, action: Value, payload: Value, priority: Value, idempotencyKey: Value, maxRetries: Value, source: Value, externalRef: Value, created: Value) => namedRun('createJobWithSource', "insert into jobs(id,device_id,account_uid,page_uid,action,payload,status,priority,idempotency_key,max_retries,source,external_job_ref,created_at) values(?,?,?,?,?,?,'QUEUED',?,?,?,?,?,?)", id, deviceId, accountUid, pageUid, action, payload, priority, idempotencyKey, maxRetries, source, externalRef, created),
    jobByExternalRef: (ref: Value, source: Value) => namedOne('jobByExternalRef', 'select * from jobs where external_job_ref=? and source=?', ref, source),
    interactionStats: () => namedOne('interactionStats', `
      select
        coalesce(count(*),0) as total_jobs,
        coalesce(sum(case when status='SUCCESS' then 1 else 0 end),0) as success_count,
        coalesce(sum(case when status='FAILED' then 1 else 0 end),0) as failed_count,
        coalesce(sum(case when status in ('CREATED','QUEUED','CLAIMED','RUNNING') then 1 else 0 end),0) as pending_count,
        coalesce(sum(case when status='SUCCESS' then coalesce(reward,0) else 0 end),0) as total_reward,
        coalesce(count(distinct page_uid),0) as unique_pages
      from jobs where action like 'fb_%' or action='check_page'
    `),
    interactionsByAction: () => namedAll('interactionsByAction', `
      select action,
        coalesce(count(*),0) as total,
        coalesce(sum(case when status='SUCCESS' then 1 else 0 end),0) as success,
        coalesce(sum(case when status='SUCCESS' then coalesce(reward,0) else 0 end),0) as reward
      from jobs where action like 'fb_%' or action='check_page'
      group by action order by total desc
    `),
    recentInteractions: (limit: Value) => namedAll('recentInteractions', `
      select id, action, page_uid, account_uid, status, reward, result_code, error_code, completed_at, created_at, device_id
      from jobs where (action like 'fb_%' or action='check_page')
      order by coalesce(completed_at, created_at) desc limit ?
    `, limit),
  }
  return { db, run, one, all, transaction, migrate, backup, onlineBackup, purge, addUser, repo }

}

function tasks(file: string) {
  let db: DatabaseSync | undefined
  try {
    db = new DatabaseSync(file, { readOnly: true })
    const rows = db.prepare('select id,title,priority,state,owner,reviewer,branch,generation,lease_expires_at,last_seen_at,commit_sha,blocked_reason,depends_on,updated_at from tasks').all()
    return { available: true, items: rows.map(r => ({ ...r, depends_on: JSON.parse(String(r.depends_on)) })) }
  } catch { return { available: false, items: [] } } finally { db?.close() }
}

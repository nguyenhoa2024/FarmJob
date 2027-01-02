import { randomUUID, createDecipheriv } from 'node:crypto'
import * as nvc from '../adapters/nhiemvucheo.ts'
import { hash, secret, iso, type Row } from '../db.ts'
import { fail, type Context } from './context.ts'

export function phone(ctx: Context) {
  const { path, method, repo, auth, b, q, at, audit, changed } = ctx

  switch (path) {
    case '/phone/register': {
      if (method !== 'post') fail(405, 'METHOD_NOT_ALLOWED')
      const name = (b.name ?? '').trim()
      const installId = (b.install_id ?? '').trim()
      const model = (b.model ?? '').trim()
      const iosVersion = (b.ios_version ?? '').trim()
      const appVersion = (b.app_version ?? '').trim()
      const appId = (b.app_id ?? '').trim()
      if (!installId) fail(400, 'VALIDATION')
      if (!name) fail(400, 'VALIDATION')

      const existing = repo.installed(installId) as Row | undefined
      if (existing && existing.approval !== 'REVOKED' && existing.deleted_at === null) {
        return {
          device_id: existing.id,
          approval: existing.approval,
          message: 'ALREADY_REGISTERED',
        }
      }

      const id = existing?.id ?? randomUUID()
      const token = secret()
      const now = at()
      if (existing) {
        repo.restoreDevice(now, id)
        repo.run('update devices set name=?,model=?,os_version=?,app_version=?,source=?,last_ip=?,token=?,updated_at=? where id=?',
          name, model || null, iosVersion || null, appVersion || null, 'lua', ctx.req.ip ?? null, hash(token), now, id)
      } else {
        repo.addManualDevice(id, name, ctx.req.ip ?? null, model || null, '', null, 'lua', now)
        repo.run('update devices set install_id=?,os_version=?,app_version=?,token=? where id=?',
          installId, iosVersion || null, appVersion || null, hash(token), id)
      }
      audit('phone.registered', 'device', id)
      changed()
      return {
        device_id: id,
        device_token: token,
        approval: 'PENDING',
        message: 'REGISTERED',
      }
    }

    case '/phone/heartbeat': {
      if (method !== 'post') fail(405, 'METHOD_NOT_ALLOWED')
      const deviceId = auth.id
      const now = at()
      const ip = ctx.req.ip ?? null

      repo.heartbeat(
        b.ios_version ?? auth.os_version,
        b.app_version ?? auth.app_version,
        b.app_build ?? auth.app_build,
        b.battery_level ?? null,
        b.free_disk_mb ?? null,
        b.network ?? null,
        now, ip, now, deviceId
      )
      repo.recordBeat(deviceId)

      if (b.account_uid) {
        repo.run('update devices set account_uid=?,updated_at=? where id=?',
          String(b.account_uid), now, deviceId)
      }

      audit('phone.heartbeat', 'device', deviceId)
      changed()

      const s = repo.settings()!
      return {
        server_time: now,
        heartbeat_interval_seconds: s.heartbeat_interval_seconds,
        min_app_version: s.min_app_version,
      }
    }

    case '/phone/page-sync': {
      if (method !== 'post') fail(405, 'METHOD_NOT_ALLOWED')
      const deviceId = auth.id
      const now = at()

      if (!b.sync_id) fail(400, 'VALIDATION')
      if (!b.account || !b.account.uid) fail(400, 'VALIDATION')
      const syncId = String(b.sync_id)
      const accountUid = String(b.account.uid)
      const accountName = String(b.account.name ?? '')
      const pages: Row[] = Array.isArray(b.pages) ? b.pages : []

      const existingSync = repo.syncRunByDeviceAndSyncId(deviceId, syncId)
      if (existingSync) {
        return {
          sync_id: syncId,
          status: 'DUPLICATE',
          message: 'Sync already processed',
          run_id: existingSync.id,
        }
      }

      let account = repo.one('select * from accounts where uid=?', accountUid) as Row | undefined
      if (!account) {
        const accId = randomUUID()
        repo.run(
          'insert into accounts(id,uid,name,device_id,status,note,source,synced_at,created_at,updated_at,search_text) values(?,?,?,?,?,?,?,?,?,?,?)',
          accId, accountUid, accountName, deviceId, 'PENDING', '', 'phone_sync', now, now, now,
          (accountUid + ' ' + accountName).toLowerCase()
        )
        account = { id: accId, uid: accountUid }
      } else {
        repo.run('update accounts set name=?,device_id=?,synced_at=?,updated_at=?,source=? where id=?',
          accountName || account.name, deviceId, now, now, 'phone_sync', account.id)
      }

      repo.run('update devices set account_uid=?,last_sync_at=?,updated_at=? where id=?',
        accountUid, now, now, deviceId)

      const runId = randomUUID()
      let newPages = 0, updatedPages = 0, removedPages = 0

      repo.run(
        `insert into page_sync_runs(id,device_id,sync_id,account_uid,account_name,schema_version,app_id,app_version,ios_version,install_id,total_pages,new_pages,updated_pages,removed_pages,status,occurred_at,received_at)
         values(?,?,?,?,?,?,?,?,?,?,?,0,0,0,?,?,?)`,
        runId, deviceId, syncId, accountUid, accountName,
        b.schema_version ?? 1, b.app_id ?? null, b.app_version ?? null,
        b.ios_version ?? null, b.install_id ?? null,
        pages.length, 'ACCEPTED', b.occurred_at ?? now, now
      )

      const existingPageUids = new Set<string>()
      const syncedPageUids = new Set<string>()

      const existingPagesRows = repo.all(
        'select p.uid from pages p join account_pages ap on ap.page_id=p.id where ap.account_id=?',
        account.id
      )
      for (const r of existingPagesRows) existingPageUids.add(String(r.uid))

      for (const pg of pages) {
        if (!pg.uid) continue
        const pageUid = String(pg.uid)
        if (syncedPageUids.has(pageUid)) continue
        syncedPageUids.add(pageUid)

        const pageName = String(pg.name ?? '')
        const avatarUrl = pg.avatar_url ? String(pg.avatar_url) : null
        const status = ['LIVE', 'DIE', 'UNKNOWN'].includes(String(pg.status)) ? String(pg.status) : 'UNKNOWN'
        const observedAt = pg.observed_at ? String(pg.observed_at) : now
        const source = pg.source ? String(pg.source) : 'farmkit'
        const pageNote = pg.note != null ? String(pg.note) : ''
        const pageNote2 = pg.note2 != null ? String(pg.note2) : ''
        const pageNote3 = pg.note3 != null ? String(pg.note3) : ''

        let existing = repo.one('select * from pages where uid=?', pageUid) as Row | undefined
        let action: string

        if (existing) {
          repo.run(
            'update pages set name=?,avatar=?,check_status=?,source=?,note=?,note2=?,note3=?,synced_at=?,updated_at=?,search_text=? where id=?',
            pageName || existing.name, avatarUrl ?? existing.avatar, status,
            source, pageNote || existing.note, pageNote2 || existing.note2, pageNote3 || existing.note3,
            now, now,
            (pageUid + ' ' + (pageName || existing.name) + ' ' + (pageNote || (existing.note ?? '')) + ' ' + (pageNote2 || (existing.note2 ?? '')) + ' ' + (pageNote3 || (existing.note3 ?? ''))).toLowerCase(),
            existing.id
          )
          if (existingPageUids.has(pageUid)) {
            action = 'UPDATED'
            updatedPages++
          } else {
            action = 'CREATED'
            newPages++
          }
          const apExists = repo.one('select 1 from account_pages where page_id=? and account_id=?', existing.id, account!.id)
          if (!apExists) {
            repo.run('insert into account_pages(page_id,account_id,created_at) values(?,?,?)', existing.id, account!.id, now)
          }
        } else {
          const pageId = randomUUID()
          repo.run(
            'insert into pages(id,uid,name,account_id,avatar,status,note,note2,note3,check_status,source,synced_at,created_at,updated_at,search_text) values(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
            pageId, pageUid, pageName, account!.id, avatarUrl, 'PENDING', pageNote, pageNote2, pageNote3, status, source, now, now, now,
            (pageUid + ' ' + pageName + ' ' + pageNote + ' ' + pageNote2 + ' ' + pageNote3).toLowerCase()
          )
          repo.run('insert into account_pages(page_id,account_id,created_at) values(?,?,?)', pageId, account!.id, now)
          existing = { id: pageId }
          action = 'CREATED'
          newPages++
        }

        repo.run(
          'insert into page_sync_items(run_id,page_uid,page_name,avatar_url,status,source,observed_at,action) values(?,?,?,?,?,?,?,?)',
          runId, pageUid, pageName, avatarUrl, status, source, observedAt, action
        )
      }

      for (const uid of existingPageUids) {
        if (!syncedPageUids.has(uid)) {
          const pg = repo.one('select id from pages where uid=?', uid) as Row | undefined
          if (pg) {
            repo.run("update pages set check_status='STALE',updated_at=? where id=?", now, pg.id)
            repo.run(
              "insert into page_sync_items(run_id,page_uid,page_name,status,source,observed_at,action) values(?,?,null,'STALE','farmkit',?,?)",
              runId, uid, now, 'REMOVED'
            )
            removedPages++
          }
        }
      }

      repo.run(
        'update page_sync_runs set new_pages=?,updated_pages=?,removed_pages=? where id=?',
        newPages, updatedPages, removedPages, runId
      )

      const totalSyncPages = repo.one(
        'select count(*) n from account_pages ap join pages p on p.id=ap.page_id where ap.account_id=?',
        account!.id
      )
      repo.run('update accounts set pages_count=?,updated_at=? where id=?',
        totalSyncPages?.n ?? 0, now, account!.id)
      repo.run('update devices set sync_page_count=?,updated_at=? where id=?',
        totalSyncPages?.n ?? 0, now, deviceId)

      audit('phone.page_sync', 'device', deviceId, undefined, {
        sync_id: syncId, account_uid: accountUid, total: pages.length,
        new: newPages, updated: updatedPages, removed: removedPages,
      })
      changed()

      return {
        sync_id: syncId,
        run_id: runId,
        status: 'ACCEPTED',
        total_pages: pages.length,
        new_pages: newPages,
        updated_pages: updatedPages,
        removed_pages: removedPages,
      }
    }

    case '/phone/sync-status': {
      if (method !== 'get') fail(405, 'METHOD_NOT_ALLOWED')
      const deviceId = auth.id
      const limit = Math.min(Math.max(Number(q.limit) || 20, 1), 100)

      const runs = repo.all(
        'select * from page_sync_runs where device_id=? order by received_at desc limit ?',
        deviceId, limit
      )
      const lastSync = runs[0] ?? null
      return {
        device_id: deviceId,
        last_sync: lastSync ? {
          sync_id: lastSync.sync_id,
          account_uid: lastSync.account_uid,
          total_pages: lastSync.total_pages,
          status: lastSync.status,
          received_at: lastSync.received_at,
        } : null,
        recent_syncs: runs.map((r: Row) => ({
          run_id: r.id,
          sync_id: r.sync_id,
          account_uid: r.account_uid,
          total_pages: r.total_pages,
          new_pages: r.new_pages,
          updated_pages: r.updated_pages,
          removed_pages: r.removed_pages,
          status: r.status,
          received_at: r.received_at,
        })),
      }
    }

    case '/phone/jobs/pull': {
      if (method !== 'post') fail(405, 'METHOD_NOT_ALLOWED')
      const deviceId = auth.id
      const now = at()
      const limit = Math.min(Math.max(Number(b.limit) || 5, 1), 20)

      repo.run(
        "update jobs set status='EXPIRED',expired_at=? where device_id=? and status in ('QUEUED','CLAIMED') and lease_expires_at<? and lease_expires_at is not null",
        now, deviceId, now
      )

      const jobs = repo.all(
        "select * from jobs where device_id=? and status in ('CREATED','QUEUED') order by priority desc, created_at asc limit ?",
        deviceId, limit
      )

      const leaseToken = randomUUID()
      const leaseExpires = iso(ctx.clock() + 300_000)

      for (const job of jobs) {
        repo.run(
          "update jobs set status='CLAIMED',claimed_at=?,lease_token=?,lease_expires_at=? where id=?",
          now, leaseToken, leaseExpires, job.id
        )
      }

      return {
        jobs: jobs.map((j: Row) => ({
          job_id: j.id,
          action: j.action,
          status: 'CLAIMED',
          account_uid: j.account_uid,
          page_uid: j.page_uid,
          payload: JSON.parse(String(j.payload || '{}')),
          lease_token: leaseToken,
          lease_expires_at: leaseExpires,
        })),
        server_time: now,
      }
    }

    case '/phone/jobs/report': {
      if (method !== 'post') fail(405, 'METHOD_NOT_ALLOWED')
      const deviceId = auth.id
      const now = at()

      if (!b.job_id) fail(400, 'VALIDATION')
      const jobId = String(b.job_id)
      const resultStatus = String(b.status ?? 'SUCCESS')
      const resultCode = b.result_code ? String(b.result_code) : null
      const errorCode = b.error_code ? String(b.error_code) : null
      const errorMessage = b.error_message ? String(b.error_message) : null

      const job = repo.one('select * from jobs where id=? and device_id=?', jobId, deviceId) as Row | undefined
      if (!job) fail(404, 'NOT_FOUND')

      if (!['CLAIMED', 'RUNNING'].includes(String(job.status))) {
        fail(409, 'INVALID_STATE')
      }

      const validStatuses = ['SUCCESS', 'FAILED', 'SKIPPED']
      if (!validStatuses.includes(resultStatus)) fail(400, 'VALIDATION')

      const attempt = (job.retry_count ?? 0) + 1
      repo.run(
        'insert into job_attempts(job_id,attempt,status,started_at,completed_at,result_code,error_code,error_message) values(?,?,?,?,?,?,?,?)',
        jobId, attempt, resultStatus, job.claimed_at ?? now, now, resultCode, errorCode, errorMessage
      )

      if (resultStatus === 'FAILED' && attempt < (job.max_retries ?? 3)) {
        repo.run(
          "update jobs set status='RETRYING',retry_count=?,error_code=?,updated_at=? where id=?",
          attempt, errorCode, now, jobId
        )
        const backoff = Math.min(attempt * 60_000, 300_000)
        repo.run(
          "update jobs set status='QUEUED',lease_token=null,lease_expires_at=null where id=?", jobId
        )
      } else {
        const finalStatus = resultStatus === 'SUCCESS' ? 'SUCCESS' : resultStatus === 'SKIPPED' ? 'SKIPPED' : 'FAILED'
        repo.run(
          'update jobs set status=?,completed_at=?,result_code=?,error_code=?,retry_count=? where id=?',
          finalStatus, now, resultCode, errorCode, attempt, jobId
        )
      }

      audit('phone.job_report', 'device', deviceId, undefined, {
        job_id: jobId, status: resultStatus, result_code: resultCode,
      })
      changed()

      if (job.source === 'nhiemvucheo' && job.external_job_ref && (resultStatus === 'SUCCESS' || resultStatus === 'SKIPPED')) {
        const srv = repo.all('select * from servers where type=? and enabled=1', 'nhiemvucheo')[0] as any
        if (srv?.api_key_cipher) {
          const integrationKey = (ctx as any).integrationKey as string | undefined
          if (integrationKey) {
            try {
              const key = Buffer.from(integrationKey, 'base64')
              const d = createDecipheriv('aes-256-gcm', key, srv.api_key_cipher.slice(0, 12))
              d.setAAD(Buffer.from(srv.id)); d.setAuthTag(srv.api_key_cipher.slice(12, 28))
              const apiKey = Buffer.concat([d.update(srv.api_key_cipher.slice(28)), d.final()]).toString()
              const uid = job.account_uid
              const payload = JSON.parse(String(job.payload || '{}'))
              if (uid) {
                const fn = resultStatus === 'SUCCESS'
                  ? nvc.completeJob(uid, job.external_job_ref, apiKey, { reaction: payload.reaction, commentPos: payload.commentPos })
                  : nvc.skipJob(uid, job.external_job_ref, apiKey)
                fn.catch(() => {})
              }
            } catch {}
          }
        }
      }

      return { job_id: jobId, status: resultStatus, acknowledged: true }
    }

    default:
      fail(404, 'NOT_FOUND')
  }
}

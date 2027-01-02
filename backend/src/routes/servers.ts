import { randomUUID, createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { fail, required, type Context } from './context.ts'
import * as nvc from '../adapters/nhiemvucheo.ts'
import type { Row } from '../db.ts'

function encrypt(token: string, id: string, keyBase64: string): Buffer {
  const key = Buffer.from(keyBase64, 'base64')
  if (key.length !== 32) throw new Error('INTEGRATION_KEY required (32 bytes base64)')
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(Buffer.from(id))
  const data = Buffer.concat([cipher.update(token), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), data])
}

function decrypt(cipher: Buffer, id: string, keyBase64: string): string {
  const key = Buffer.from(keyBase64, 'base64')
  const d = createDecipheriv('aes-256-gcm', key, cipher.slice(0, 12))
  d.setAAD(Buffer.from(id))
  d.setAuthTag(cipher.slice(12, 28))
  return Buffer.concat([d.update(cipher.slice(28)), d.final()]).toString()
}

export function servers(ctx: Context) {
  const { path, method, repo, actor, b, id, at, audit, res, changed } = ctx
  const integrationKey = (ctx as any).integrationKey as string

  switch (path) {
    case '/servers': {
      if (method === 'get') {
        const rows = repo.servers()
        return { items: rows.map((r: Row) => ({ ...r, has_api_key: !!r.api_key_cipher })) }
      }
      if (method === 'post') {
        const name = (b.name ?? '').trim()
        if (!name) fail(400, 'VALIDATION')
        const type = b.type ?? 'nhiemvucheo'
        if (type !== 'nhiemvucheo') fail(400, 'UNSUPPORTED_TYPE')
        const baseUrl = (b.base_url ?? 'https://nhiemvucheo.com').replace(/\/+$/, '')
        const serverId = randomUUID()
        let cipher: Buffer | null = null
        if (b.api_key) {
          cipher = encrypt(b.api_key, serverId, integrationKey)
        }
        repo.createServer(serverId, name, type, baseUrl, cipher, at())
        audit('server.created', 'server', serverId)
        res.code(201)
        const created = repo.server(serverId)
        return { ...created, api_key_cipher: undefined, has_api_key: !!cipher }
      }
      fail(405, 'METHOD_NOT_ALLOWED')
    }

    case '/servers/{id}': {
      const srv = required(repo.server(id))
      if (method === 'get') {
        return { ...srv, api_key_cipher: undefined, has_api_key: !!srv.api_key_cipher }
      }
      if (method === 'patch') {
        const name = b.name != null ? (b.name ?? '').trim() : srv.name
        const baseUrl = b.base_url != null ? (b.base_url ?? '').replace(/\/+$/, '') : srv.base_url
        const enabled = b.enabled != null ? (b.enabled ? 1 : 0) : srv.enabled
        repo.updateServer(name, baseUrl, enabled, at(), id)
        if (b.api_key !== undefined) {
          const cipher = b.api_key ? encrypt(b.api_key, id, integrationKey) : null
          repo.updateServerKey(cipher, at(), id)
        }
        audit('server.updated', 'server', id)
        const updated = repo.server(id)
        return { ...updated, api_key_cipher: undefined, has_api_key: !!updated.api_key_cipher }
      }
      if (method === 'delete') {
        repo.deleteServer(id)
        audit('server.deleted', 'server', id)
        return { deleted: true }
      }
      fail(405, 'METHOD_NOT_ALLOWED')
    }

    case '/servers/{id}/fetch-jobs': {
      if (method !== 'post') fail(405, 'METHOD_NOT_ALLOWED')
      const srv = required(repo.server(id))
      if (!srv.enabled) fail(409, 'SERVER_DISABLED')
      if (!srv.api_key_cipher) fail(400, 'NO_API_KEY')

      const uid = (b.uid ?? '').trim()
      if (!uid) fail(400, 'VALIDATION')
      const deviceId = (b.device_id ?? '').trim()
      if (!deviceId) fail(400, 'VALIDATION')
      required(repo.deviceById(deviceId))

      const apiKey = decrypt(srv.api_key_cipher, id, integrationKey)
      const category = b.category ?? undefined
      const limit = Math.min(Math.max(Number(b.limit) || 10, 1), 50)

      return nvc.fetchJobs(uid, apiKey, { category, limit }).then(result => {
        if (!result.success || !result.data?.jobs?.length) {
          return {
            fetched: 0,
            created: 0,
            stopReason: result.data?.stopReason ?? null,
            retryAfterMs: result.data?.retryAfterMs ?? null,
          }
        }

        let created = 0
        const now = at()
        for (const job of result.data.jobs) {
          const existing = repo.jobByExternalRef(job.job, 'nhiemvucheo')
          if (existing) continue

          const jobId = randomUUID()
          const payload = JSON.stringify({
            jobUrl: job.jobUrl,
            postId: job.postId,
            targetUid: job.targetUid,
            comment: job.comment,
            commentPos: job.commentPos,
            reaction: job.reaction,
            reward: job.reward,
            actorUid: job.actorUid,
            remainingHint: job.remainingHint,
            completeBefore: job.completeBefore,
          })

          repo.createJobWithSource(
            jobId, deviceId, uid, null,
            job.category, payload, 0,
            null, 1,
            'nhiemvucheo', job.job, now,
          )
          created++
        }
        if (created) changed()

        return {
          fetched: result.data.jobs.length,
          created,
          stopReason: result.data.stopReason ?? null,
          retryAfterMs: result.data.retryAfterMs ?? null,
        }
      })
    }

    case '/servers/{id}/complete-job': {
      if (method !== 'post') fail(405, 'METHOD_NOT_ALLOWED')
      const srv = required(repo.server(id))
      if (!srv.api_key_cipher) fail(400, 'NO_API_KEY')

      const jobId = (b.job_id ?? '').trim()
      if (!jobId) fail(400, 'VALIDATION')
      const job = required(repo.job(jobId)) as Row
      if (job.source !== 'nhiemvucheo' || !job.external_job_ref) fail(400, 'NOT_NVC_JOB')

      const apiKey = decrypt(srv.api_key_cipher, id, integrationKey)
      const uid = job.account_uid ?? b.uid
      if (!uid) fail(400, 'VALIDATION')

      const payload = JSON.parse(String(job.payload || '{}'))
      const extra: { reaction?: string; commentPos?: number } = {}
      if (payload.reaction) extra.reaction = payload.reaction
      if (payload.commentPos != null) extra.commentPos = payload.commentPos

      return nvc.completeJob(uid, job.external_job_ref, apiKey, extra).then(result => {
        audit('server.job_completed', 'job', jobId, undefined, { nvc_code: result.data?.code })
        return { job_id: jobId, nvc_result: result.data }
      })
    }

    case '/servers/{id}/skip-job': {
      if (method !== 'post') fail(405, 'METHOD_NOT_ALLOWED')
      const srv = required(repo.server(id))
      if (!srv.api_key_cipher) fail(400, 'NO_API_KEY')

      const jobId = (b.job_id ?? '').trim()
      if (!jobId) fail(400, 'VALIDATION')
      const job = required(repo.job(jobId)) as Row
      if (job.source !== 'nhiemvucheo' || !job.external_job_ref) fail(400, 'NOT_NVC_JOB')

      const apiKey = decrypt(srv.api_key_cipher, id, integrationKey)
      const uid = job.account_uid ?? b.uid
      if (!uid) fail(400, 'VALIDATION')

      return nvc.skipJob(uid, job.external_job_ref, apiKey).then(result => {
        audit('server.job_skipped', 'job', jobId, undefined, { nvc_code: result.data?.code })
        return { job_id: jobId, nvc_result: result.data }
      })
    }

    case '/servers/{id}/profile': {
      if (method !== 'get') fail(405, 'METHOD_NOT_ALLOWED')
      const srv = required(repo.server(id))
      if (!srv.api_key_cipher) fail(400, 'NO_API_KEY')
      const apiKey = decrypt(srv.api_key_cipher, id, integrationKey)
      return nvc.getProfile(apiKey).then(result => result.data)
    }

    default:
      fail(404, 'NOT_FOUND')
  }
}

import { request as httpsReq } from 'node:https'

const BASE = 'https://nhiemvucheo.com'

export interface NvcJob {
  job: string
  category: string
  reaction: string | null
  jobUrl: string
  postId: string
  targetUid: string
  comment: string | null
  commentPos: number | null
  reward: number
  actorUid: string
  remainingHint?: number
  completeBefore?: string
}

export interface NvcFetchResult {
  success: boolean
  data: {
    jobs: NvcJob[]
    stopReason: string | null
    retryAfterMs: number | null
    lane?: { id: number; kind: string }
  }
}

export interface NvcCompleteResult {
  success: boolean
  data: {
    code: string
    assignmentId?: string
    status?: string
    reward?: number
    overrun?: boolean
  }
}

function api<T>(method: string, path: string, apiKey: string, body?: unknown): Promise<T> {
  return new Promise((resolve, reject) => {
    const url = new URL('/api/v1/account' + path, BASE)
    const postData = body ? JSON.stringify(body) : undefined
    const req = httpsReq(
      {
        hostname: url.hostname,
        port: 443,
        path: url.pathname + url.search,
        method,
        timeout: 30_000,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...(postData ? { 'Content-Length': Buffer.byteLength(postData) } : {}),
        },
      },
      (res) => {
        let data = ''
        res.on('data', (c: Buffer) => (data += c))
        res.on('end', () => {
          try {
            const parsed = JSON.parse(data)
            if (res.statusCode && res.statusCode >= 400) {
              reject(Object.assign(new Error(parsed.error ?? `HTTP ${res.statusCode}`), { status: res.statusCode, body: parsed }))
            } else {
              resolve(parsed as T)
            }
          } catch {
            reject(new Error(`Invalid JSON from NVC: ${res.statusCode}`))
          }
        })
      },
    )
    req.on('error', reject)
    req.on('timeout', () => {
      req.destroy()
      reject(new Error('NVC request timeout'))
    })
    if (postData) req.write(postData)
    req.end()
  })
}

export function fetchJobs(uid: string, apiKey: string, options?: { category?: string; reaction?: string; limit?: number }): Promise<NvcFetchResult> {
  const params = new URLSearchParams({ uid })
  if (options?.category) params.set('category', options.category)
  if (options?.reaction) params.set('reaction', options.reaction)
  if (options?.limit) params.set('limit', String(options.limit))
  return api('GET', '/jobs?' + params.toString(), apiKey)
}

export function completeJob(uid: string, jobRef: string, apiKey: string, extra?: { reaction?: string; commentPos?: number }): Promise<NvcCompleteResult> {
  const body: Record<string, unknown> = { uid, job: jobRef }
  if (extra?.reaction) body.reaction = extra.reaction
  if (extra?.commentPos != null) body.commentPos = extra.commentPos
  return api('POST', '/jobs/complete', apiKey, body)
}

export function skipJob(uid: string, jobRef: string, apiKey: string): Promise<NvcCompleteResult> {
  return api('POST', '/jobs/skip', apiKey, { uid, job: jobRef })
}

export function getProfile(apiKey: string): Promise<{ success: boolean; data: { username: string; displayName: string; walletXu: number; lockedXu: number; debtXu: number } }> {
  return api('GET', '/profile', apiKey)
}

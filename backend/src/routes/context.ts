import type { FastifyRequest, FastifyReply } from 'fastify'
import type { Row, open } from '../db.ts'
import type { engine } from '../engine.ts'

export interface Context {
  devicesEnabled: boolean
  repo: ReturnType<typeof open>['repo']
  service: ReturnType<typeof engine>
  req: FastifyRequest
  res: FastifyReply
  path: string
  method: string
  id: string
  b: Row
  q: Row
  actor: Row
  auth: Row
  s: Row
  sid: string
  raw: string
  digest?: string
  verified?: string
  clock: () => number
  at: () => string
  session: (user: Row, raw: string, created: number) => Row
  sessionCookie: string
  cookieOpts: { path: string, httpOnly: boolean, sameSite: 'strict', secure: boolean }
  coordinatorDbPath: string
  audit: (action: string, target?: string, id?: string, did?: string, details?: Row) => void
  changed: () => void
  notify: (name: string, row: Row) => void
}
export class Failure extends Error {
  statusCode: number
  constructor(status: number, code: string) { super(code); this.statusCode = status }
}
export function fail(status: number, code: string): never { throw new Failure(status, code) }
export function required(row?: Row) { return row ?? fail(404, 'NOT_FOUND') }
export function publicUser({ password, ...u }: Row) { return { ...u, disabled: Boolean(u.disabled) } }
export function csv(rows: Row[], keys: string[]) {
  const cell = (x: unknown) => '"' + String(x ?? '').replace(/^'*\s*[=+@-]/, "'$&").replaceAll('"', '""') + '"'
  return [keys.join(','), ...rows.map(row => keys.map(k => cell(typeof row[k] === 'object' && row[k] !== null ? JSON.stringify(row[k]) : row[k])).join(','))].join('\r\n')
}

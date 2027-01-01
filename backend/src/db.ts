import { createHash, randomBytes, scrypt, timingSafeEqual, randomUUID } from 'node:crypto'
export type Row = Record<string, any>
export const secret = () => randomBytes(32).toString('hex')
export const hash = (s: string) => createHash('sha256').update(s).digest('hex')
export const equal = (a: string, b: string) => timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)))
export function password(s: string, salt = secret()) {
  return new Promise<string>((resolve, reject) => scrypt(s, salt, 64, { N: 32768, maxmem: 64 << 20 }, (err, key) => err ? reject(err) : resolve(salt + '.' + key.toString('hex'))))
}
export const iso = (ms: number) => new Date(ms).toISOString()
export { open } from './store/sqlite.ts'

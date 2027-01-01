import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'

export function migrations() {
  const root = new URL('../../migrations/', import.meta.url)
  return readdirSync(root).filter(name => name.endsWith('.up.sql')).sort().map(name => {
    const up = readFileSync(new URL(name, root), 'utf8')
    const undo = readFileSync(new URL(name.replace('.up.', '.down.'), root), 'utf8')
    const checksum = createHash('sha256').update(up + '\0' + undo).digest('hex')
    return { name, up, undo, checksum }
  })
}

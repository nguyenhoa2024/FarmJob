import { randomUUID } from 'node:crypto'
import { backup, DatabaseSync } from 'node:sqlite'
import { dirname, join } from 'node:path'
import { link, lstat, mkdir, open, readdir, rename, unlink } from 'node:fs/promises'
import { Worker } from 'node:worker_threads'
import { once } from 'node:events'

const completed = /^farmjob-\d{13}-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.db$/

async function metadata(dir: string, name: string) {
  const stat = await lstat(join(dir, name))
  if (!stat.isFile() || !completed.test(name)) throw Error('Invalid backup')
  return { name, size_bytes: stat.size, created_at: new Date(Number(name.split('-')[1])).toISOString() }
}

export async function listBackups(dir: string) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  const names = entries.filter(e => e.isFile() && completed.test(e.name)).map(e => e.name)
  return { items: await Promise.all(names.sort().reverse().map(name => metadata(dir, name))) }
}

async function assertMissing(path: string) {
  try { await lstat(path) } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
  throw Error('Destination exists')
}

export async function snapshot(source: DatabaseSync, target: string, generated = false) {
  await assertMissing(target)
  const dir = dirname(target)
  const temp = join(dir, '.' + randomUUID() + '.partial')
  const handle = await open(temp, 'wx', 0o600)
  const owner = await handle.stat()
  let moved = false
  try {
    await backup(source, temp, { rate: 64 })
    const worker = new Worker(new URL('./verify.ts', import.meta.url), { workerData: temp })
    const [status] = await once(worker, 'exit')
    if (status !== 0) throw Error('Backup verification failed')
    await handle.sync()
    const current = await lstat(temp)
    if (current.ino !== owner.ino || current.dev !== owner.dev) throw Error('Temporary file replaced')
    if (generated) {
      await rename(temp, target)
      moved = true
    } else {
      // A hard link publishes CLI output atomically without replacing a racing target.
      await link(temp, target)
    }
    const directory = await open(dir, 'r')
    try { await directory.sync() } finally { await directory.close() }
  } finally {
    await handle.close()
    if (!moved) {
      const current = await lstat(temp)
      if (current.ino === owner.ino && current.dev === owner.dev) await unlink(temp)
    }
  }
}

export async function createBackup(source: DatabaseSync, dir: string, now: number) {
  await mkdir(dir, { recursive: true, mode: 0o700 })
  if (!(await lstat(dir)).isDirectory()) throw Error('Invalid backup directory')
  const name = 'farmjob-' + now.toString().padStart(13, '0') + '-' + randomUUID() + '.db'
  await snapshot(source, join(dir, name), true)
  return metadata(dir, name)
}

export async function restore(file: string, target: string) {
  if (!(await lstat(file)).isFile()) throw Error('Invalid backup file')
  await assertMissing(target)
  const source = new DatabaseSync(file, { readOnly: true })
  try { await snapshot(source, target) } finally { source.close() }
}

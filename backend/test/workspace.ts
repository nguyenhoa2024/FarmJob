import { DatabaseSync } from 'node:sqlite'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { mkdirSync, mkdtempSync, lstatSync, realpathSync, unlinkSync, rmdirSync } from 'node:fs'

export function workspace(t: { after(fn: () => void): void }) {
  const base = resolve('../.farmjob-tmp')
  mkdirSync(base, { recursive: true, mode: 0o700 })
  assert.equal(realpathSync(base), base)
  assert.equal(lstatSync(base).dev, lstatSync('..').dev)
  const dir = mkdtempSync(base + '/v11-')
  const files = new Map<string, number>()
  function track(file: string) {
    files.set(file, lstatSync(file).ino)
    return file
  }
  t.after(() => {
    for (const [file, ino] of files) {
      assert.equal(realpathSync(dir), dir)
      assert.equal(lstatSync(file).ino, ino)
      assert.equal(lstatSync(file).dev, lstatSync(dir).dev)
      unlinkSync(file)
    }
    rmdirSync(dir)
  })
  return { dir, track }
}

export function taskFixture(dir: string, track: (file: string) => string) {
  const coordinatorDbPath = dir + '/tasks.db'
  const coordinator = new DatabaseSync(coordinatorDbPath)
  track(coordinatorDbPath)
  coordinator.exec("create table tasks as select 'A' id,'test' title,'P1' priority,'READY' state,null owner,null reviewer,null branch,0 generation,null lease_expires_at,null last_seen_at,null commit_sha,null blocked_reason,'[]' depends_on,'2027-01-01' updated_at")
  coordinator.close()
  return coordinatorDbPath
}

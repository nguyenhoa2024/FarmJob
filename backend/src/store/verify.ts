// Integrity checks can scan the whole database. Keep them off the request thread.
import { workerData } from 'node:worker_threads'
import { DatabaseSync } from 'node:sqlite'
import { migrations } from './migrations.ts'

const db = new DatabaseSync(workerData)
try {
  // Publish one self-contained file, with no dependency on WAL sidecars.
  db.exec('PRAGMA journal_mode=DELETE')
  const check = db.prepare('PRAGMA integrity_check').all()
  if (check.length !== 1 || check[0].integrity_check !== 'ok') throw Error('Integrity check failed')
  const rows = db.prepare('SELECT name,checksum FROM migrations ORDER BY name').all()
  const expected = migrations()
  if (rows.length !== expected.length ||
    expected.some(({ name, checksum }, i) => rows[i].name !== name || rows[i].checksum !== checksum)) {
    throw Error('Migration mismatch')
  }
} finally {
  db.close()
}

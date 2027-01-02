import { Worker } from 'node:worker_threads'
import { setImmediate } from 'node:timers/promises'
import { importSteps } from './routes/metadata.ts'
import type { Row, open } from './db.ts'
import { Failure } from './routes/context.ts'

function workerResult(workerData: Row) {
  return new Promise<Row>((resolve, reject) => {
    const worker = new Worker(new URL('./store/import-worker.ts', import.meta.url), { workerData, execArgv: [] })
    worker.once('message', m => m.status ? reject(new Failure(m.status, m.code)) : resolve(m))
    worker.once('error', () => reject(new Error('Import failed')))
    worker.once('exit', () => reject(new Error('Import stopped')))
  })
}

// In-memory fixtures have only one connection. The app gates other DB users
// until COMMIT while this path yields between groups of rows.
export async function largeImport(store: ReturnType<typeof open>, workerData: Row, authorize: () => Row) {
  const output = await workerResult(workerData)
  if (!output.rows) return output
  const { b, at, request } = workerData
  const { repo, db } = store
  db.exec('BEGIN IMMEDIATE')
  try {
    const user = authorize()
    const steps = importSteps(repo, b, user.username, at, output.rows)
    let next = steps.next()
    while (!next.done) {
      await setImmediate()
      next = steps.next()
    }
    const result = next.value
    const activity = result.run_id ? repo.audit(at, 'user', user.id, user.username, b.kind + '.imported', 'run', result.run_id, null, request, '{}') : null
    db.exec('COMMIT')
    return { result, activity }
  } catch (e) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw e
  }
}

import { parentPort, workerData } from 'node:worker_threads'
import { open } from '../db.ts'
import { parseImport } from '../import.ts'
import { importRows } from '../routes/metadata.ts'
import { Failure, fail } from '../routes/context.ts'

const { path, b, at, sid, request } = workerData
try {
  const rows = parseImport(b)
  if (path === ':memory:') parentPort!.postMessage({ rows })
  else {
    const store = open(path, () => { })
    try {
      const output = store.transaction(() => {
        const time = Date.parse(at)
        const user = store.repo.session(sid, time - 43200000, time - 604800000)
        if (!user) fail(401, 'UNAUTHORIZED')
        if (!['admin', 'operator'].includes(user.role)) fail(403, 'FORBIDDEN')
        const result = importRows(store.repo, b, user.username, at, rows)
        const activity = result.run_id ? store.repo.audit(at, 'user', user.id, user.username, b.kind + '.imported', 'run', result.run_id, null, request, '{}') : null
        return { result, activity }
      })
      parentPort!.postMessage(output)
    } finally { store.db.close() }
  }
} catch (e) {
  parentPort!.postMessage(e instanceof Failure ? { status: e.statusCode, code: e.message } : { status: 500, code: 'INTERNAL_ERROR' })
}

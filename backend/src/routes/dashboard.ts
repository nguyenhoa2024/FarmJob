import type { Row } from '../db.ts'
import { fail, type Context } from './context.ts'

export function dashboard(ctx: Context) {
  const { path, method, repo, coordinatorDbPath, service, s, b, q, audit, at } = ctx
  const { device, sync, overview } = service
  switch (path) {
    case '/settings': {
      if (method === 'get') return s
      if (s.version !== b.version) fail(409, 'VERSION_CONFLICT')
      const next: Row = { ...s, ...b, version: s.version + 1, updated_at: at() }
      if (next.offline_after_seconds < 2 * next.heartbeat_interval_seconds) fail(400, 'VALIDATION')
      repo.saveSettings(next)
      audit('settings.updated')
      if (ctx.devicesEnabled) for (const d of repo.allDevices()) sync(device(d, next))
      return next
    }
    case '/ai/tasks': return repo.tasks(coordinatorDbPath)
    case '/overview': return overview()
    case '/system/metrics': return service.metrics(q.range)
    default: fail(404, 'NOT_FOUND')
  }
}

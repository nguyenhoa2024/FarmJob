import { spec } from '../contract.ts'
import { csv, required, fail, type Context } from './context.ts'

export function alerts(ctx: Context) {
  const { path, q, repo, actor, id, res, audit, at, notify } = ctx
  switch (path) {
    case '/activity':
    case '/activity/export.csv': {
      const result = repo.activities(q, path !== '/activity')
      if (path === '/activity') return result
      const items = result.items
      audit('activity.exported')
      res.type('text/csv'); return csv(items, Object.keys(spec.components.schemas.Activity.properties))
    }
    case '/alerts': return repo.alerts(q, ctx.devicesEnabled)
    case '/alerts/{id}/ack': {
      const a = required(repo.alert(id))
      if (!ctx.devicesEnabled && a.type === 'DEVICE_OFFLINE') fail(404, 'NOT_FOUND')
      if (a.state !== 'OPEN') fail(409, 'INVALID_STATE')
      repo.ack(actor.username, at(), id)
      const result = required(repo.alert(id))
      notify('alert.updated', result); audit('alert.acked', 'alert', id, a.device_id)
      return result
    }
    default: fail(404, 'NOT_FOUND')
  }
}

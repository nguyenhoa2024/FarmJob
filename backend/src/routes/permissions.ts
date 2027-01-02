export function access(path: string, method: string) {
  if (path.startsWith('/integrations') || path.startsWith('/servers') || method === 'delete' && path !== '/groups/{id}' || path === '/system/backups' || path.startsWith('/users') || path === '/activity/export.csv' || path === '/settings' && method === 'patch') return 'admin'
  if (path === '/imports' || path === '/enrollment-codes' || path.endsWith('/export.csv') || method !== 'get' && /^\/(accounts|pages|groups|devices|alerts|jobs)/.test(path)) return 'operator'
  return 'viewer'
}
export const operations: Record<string, string> = {
  'devices.view': 'get /devices', 'devices.edit': 'patch /devices/{id}', 'devices.export': 'get /devices/export.csv', 'enrollment.manage': 'post /enrollment-codes', 'groups.manage': 'post /groups',
  'sync.view': 'get /sync/status', 'integrations.manage': 'get /integrations', 'alerts.view': 'get /alerts', 'alerts.ack': 'post /alerts/{id}/ack', 'activity.view': 'get /activity', 'activity.export': 'get /activity/export.csv',
  'system.view': 'get /system/metrics', 'settings.view': 'get /settings', 'settings.edit': 'patch /settings', 'users.manage': 'get /users', 'backups.manage': 'get /system/backups'
}
for (const k of ['accounts', 'pages']) {
  operations[k + '.view'] = 'get /' + k
  operations[k + '.edit'] = 'post /' + k
  operations[k + '.import'] = 'post /imports'
  operations[k + '.export'] = 'get /' + k + '/export.csv'
  operations[k + '.delete'] = 'delete /' + k + '/{id}'
}
export function permissions() {
  const roles = ['viewer', 'operator', 'admin']
  return {
    items: Object.entries(operations).map(([key, op]) => {
      const [method, path] = op.split(' ')
      return { key, roles: roles.slice(roles.indexOf(access(path, method))) }
    })
  }
}

import type { open, Row } from '../db.ts'

export function recordChange(repo: ReturnType<typeof open>['repo'], kind: string, id: string,
  old: Row | undefined, next: Row | undefined, at: string, actor: string, source = 'manual', run: string | null = null) {
  const fields = ['name', 'note', 'status', 'approval', 'group_id', 'account_id']
  const changes = fields.flatMap(key => {
    const before = old?.[key] ?? null, after = next?.[key] ?? null
    return before === after ? [] : [{ field: key.replace('_id', ''), old: before, new: after }]
  })
  if (!changes.length) return false
  const action = source === 'api' ? 'synced' : source === 'import' ? 'imported' : !next ? 'deleted' : old ? 'updated' : 'created'
  repo.run('insert into changes(kind,record_id,at,actor_name,action,run_id,changes) values(?,?,?,?,?,?,?)',
    kind, id, at, actor, action, run, JSON.stringify(changes))
  return true
}

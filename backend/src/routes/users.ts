import { equal, secret, hash, iso } from '../db.ts'
import { publicUser, required, fail, type Context } from './context.ts'

export function users(ctx: Context) {
  const { actor, auth, method, sid, raw, digest, verified, session, cookieOpts, at, clock, audit, b, q, req, res, repo, id, path } = ctx
  const empty = () => { res.code(204); return null }
  const { activity } = ctx.service
  switch (path) {
    case '/auth/login': {
      const u = repo.userByName(b.username)
      if (!equal(digest!, verified!) || !u || u.disabled || u.password !== verified) fail(401, 'INVALID_CREDENTIALS')
      const token = secret(), now = clock()
      u.last_login_at = iso(now)
      repo.loggedIn(u.last_login_at, u.id)
      repo.startSession(hash(token), u.id, now, now)
      res.setCookie(ctx.sessionCookie, token, { ...cookieOpts, maxAge: 604800 })
      activity('auth.login', u, undefined, undefined, req.id)
      return session(u, token, now)
    }
    case '/auth/me': {
      const { created, seen, hash: sessionHash, ...user } = actor
      return session(user, raw, created)
    }
    case '/auth/logout':
      repo.logout(sid)
      res.clearCookie(ctx.sessionCookie, cookieOpts)
      audit('auth.logout'); return empty()
    case '/auth/password':
      if (auth.password !== actor.password) fail(400, 'WRONG_PASSWORD')
      repo.changePassword(digest!, actor.id)
      repo.expireOthers(actor.id, sid)
      audit('auth.password'); return empty()
    case '/users':
      if (method === 'get') { const r = repo.users(q); return { ...r, items: r.items.map(publicUser) } }
      if (repo.usernameExists(b.username)) fail(409, 'USERNAME_TAKEN')
      const uid = repo.addUser(b.username, digest!, b.role, at())
      audit('user.created', 'user', uid); res.code(201)
      return publicUser(required(repo.user(uid)))
    case '/users/{id}': {
      const u = required(repo.user(id))
      const next = { ...u, ...b }
      repo.editUser(next.role, +next.disabled, digest ?? u.password, id)
      if (!repo.enabledAdmin()) fail(409, 'LAST_ADMIN')
      if (digest || next.role !== u.role || next.disabled) repo.expireAll(id)
      audit('user.updated', 'user', id, undefined, { old_role: u.role, new_role: next.role, disabled: Boolean(next.disabled) })
      return publicUser(next)
    }
    default: fail(404, 'NOT_FOUND')
  }
}

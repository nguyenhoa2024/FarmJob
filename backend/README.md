# Device console backend

Run from backend/ with Node 26. The server reads process environment variables.
See .env.example for defaults. Keep ../docs/openapi.yaml and migrations/ available at runtime.
Use a dedicated directory for built SPA assets. Only list actual proxy addresses in TRUST_PROXY.
Enable COOKIE_SECURE behind HTTPS.

Run `node src/cli.ts migrate` then pipe one password line from a secure source to
`node src/cli.ts create-admin [username]` (default admin). For an empty demo database,
`node src/cli.ts seed-demo` also reads the admin password from stdin.
Start with `node src/main.ts`. Startup checks migration checksums and applies pending migrations.

Use `node src/cli.ts backup <new-file>` for a standalone SQLite backup.
Test a restore by pointing DB_PATH at a private copy of that file.
Stop the server before `node src/cli.ts rollback`. This removes the most recent migration
and its data. The first migration owns all application tables.
`node src/cli.ts purge` runs retention immediately.

## Integration

```ts
import { buildApp } from './src/app.ts'
const app = buildApp({ config: { dbPath: ':memory:', logLevel: 'silent' }, loops: false })
const origin = await app.listen({ host: '127.0.0.1', port: 0 })
// Run requests here.
await app.close()
```

Inject clock as a function returning epoch milliseconds. With loops disabled,
call app.detect() and app.sample(metric) explicitly. Stream housekeeping stays active.
For fixtures, app.store.addUser takes username, awaited password digest from src/db.ts,
role and ISO creation time. Use one server process per database. SSE and rate counters
are local to that process. Login allows 30 attempts per IP and 8 per username per minute.
Devices share 120 requests per minute across heartbeat and batch. Each user can open four streams.

## Storage and retention

This unreleased revision changes migration 001 in place. Start with a fresh test database.
The migration checksum guard rejects the previous 001. Preserve any existing database
and use a separate path until a data migration is prepared.

Routes and the alert engine use named repository operations in src/store/sqlite.ts.
Ordinary GETs do not acquire a write transaction. A session touch is conditional
and occurs at most once per minute. CSV exports append their own audit entries.
Password changes allow five attempts per user per minute. A stream is disconnected
when its queued output exceeds 1 MiB.

Events are bucketed by UTC occurrence hour. The server accepts timestamps from
the retention cutoff through 24 hours ahead. Purge deletes up to 500 rows per
statement and yields between batches. Both receipt and occurrence must be past
retention before deleting an event, so clock skew cannot reopen the replay window.
Hourly counts and resolved alerts follow activity retention. Metrics keep eight
days and heartbeat history keeps seven.

A PostgreSQL move would require an asynchronous repository and transaction API,
awaited calls throughout handlers, engine, CLI and tests, pooled connections,
PostgreSQL migrations, replacements for SQLite functions, rowid ordering and
VACUUM INTO, and explicit locking for revocation, event deduplication and the
last-admin check. Preserve post-commit notifications and rerun crash and
concurrency tests. Multiple servers would also need shared rate counters and
stream invalidation. The coordinator currently has a separate SQLite reader.

## Static files

The installed @fastify/static 11.0.0 declares glob ^14.0.0. The newest published
14.x found during review was the installed 14.0.9. glob 15 is outside that range.
GHSA-ph72-6qx5-m2gq and GHSA-w4g8-mp59-hhc3 remain dependency findings.
The plugin imports glob but calls it only during route registration with serving
enabled and wildcard disabled (index.js lines 146–195). Our registration uses
serve: false. The SPA fallback uses reply.sendFile on a checked path. No glob
pattern or glob options are derived from a request. Recheck before enabling
automatic static routes or changing the plugin version.

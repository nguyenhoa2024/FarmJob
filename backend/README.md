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

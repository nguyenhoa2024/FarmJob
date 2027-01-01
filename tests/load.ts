// Load and reconciliation test with synthetic devices against a private backend process and a temporary database.
// node tests/load.ts --devices 50 --steady 40 --outage 10 [--interval 5]
// Acceptance run: --steady 900 --outage 300
import { spawn, execFileSync } from "node:child_process";
import { randomUUID, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { setTimeout as sleep } from "node:timers/promises";

const { values: a } = parseArgs({ options: { devices: { type: "string", default: "50" }, steady: { type: "string", default: "40" }, outage: { type: "string", default: "10" }, interval: { type: "string", default: "5" } } });
const N = Number(a.devices), STEADY = Number(a.steady) * 1000, OUTAGE = Number(a.outage) * 1000, EVERY = Number(a.interval) * 1000;
const root = resolve(import.meta.dirname, "..");
mkdirSync(join(root, ".farmjob-tmp"), { recursive: true, mode: 0o700 });
const dir = mkdtempSync(join(root, ".farmjob-tmp/load-"));
const port = await new Promise<number>((res) => { const s = createServer().listen(0, "127.0.0.1", () => { const p = (s.address() as any).port; s.close(() => res(p)); }); });
const env = { ...process.env, HOST: "127.0.0.1", PORT: String(port), DB_PATH: join(dir, "load.db"), LOG_LEVEL: "warn", DEVICES_ENABLED: "true", BACKUP_DIR: dir, COORDINATOR_DB_PATH: join(dir, "none.db"), METRICS_INTERVAL_SECONDS: "5", DISK_PATH: root };
const password = randomBytes(12).toString("hex"), base = `http://127.0.0.1:${port}/api/v1`;
const cli = (...x: string[]) => execFileSync(process.execPath, ["src/cli.ts", ...x], { cwd: join(root, "backend"), env, input: password + "\n", stdio: ["pipe", "ignore", "inherit"] });
let server: ReturnType<typeof spawn> | undefined, serverLog = 0, slow = 0, dbErrors = 0;
const start = async () => {
  server = spawn(process.execPath, ["src/main.ts"], { cwd: join(root, "backend"), env, stdio: ["ignore", "pipe", "inherit"] });
  server.stdout!.on("data", (x) => { for (const l of String(x).split("\n")) if (l) { serverLog++; if (/slow query/i.test(l)) slow++; if (/busy|locked|Background task failed|INTERNAL/i.test(l)) dbErrors++; } });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(base + "/health/ready")).ok) return; } catch { /* not up yet */ } await sleep(100); }
  throw new Error("backend did not start");
};
const stop = async () => { if (server && server.exitCode === null) { const p = new Promise((r) => server!.once("exit", r)); server.kill("SIGTERM"); await p; } };
const pct = (v: number[], p: number) => { const s = [...v].sort((x, y) => x - y); return s.length ? Math.round(s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]! * 10) / 10 : NaN; };

let failed = true;
try {
  cli("migrate"); cli("create-admin", "loadadmin"); await start();
  let res = await fetch(base + "/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "loadadmin", password }) });
  if (!res.ok) throw new Error("login " + res.status);
  const cookie = res.headers.getSetCookie()[0]!.split(";")[0]!, csrf = ((await res.json()) as any).csrf_token;
  const ui = async (method: string, path: string, body?: unknown): Promise<any> => {
    const r = await fetch(base + path, { method, headers: { cookie, "x-csrf-token": csrf, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    if (!r.ok) throw new Error(`${method} ${path} ${r.status} ${await r.text()}`);
    return r.json();
  };
  const devices: { id: string; token: string; queue: any[]; busy: boolean }[] = [];
  for (let i = 0; i < N; i++) {
    const { code } = await ui("POST", "/enrollment-codes", { label: `load ${i}` });
    for (;;) {
      res = await fetch(base + "/device/enroll", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, install_id: randomUUID(), name: `Synthetic ${i}`, model: "iPhone15,2", os_version: "18.1", app_version: "1.0.0", app_build: "1" }) });
      if (res.status !== 429) break;
      await sleep(1000 * Number(res.headers.get("retry-after") ?? 1));
    }
    if (res.status !== 201) throw new Error(`enroll ${res.status} ${await res.text()}`);
    const d = (await res.json()) as any;
    await ui("POST", `/devices/${d.device_id}/approve`);
    devices.push({ id: d.device_id, token: d.device_token, queue: [], busy: false });
  }

  // dashboard: time from heartbeat send to the matching device.updated on SSE
  const seen: number[] = [], waiting = new Map<string, number>(), sse = new AbortController();
  const listen = (async () => {
    const r = await fetch(base + "/stream", { headers: { cookie }, signal: sse.signal }); let buf = "";
    for await (const chunk of r.body!.pipeThrough(new TextDecoderStream() as any) as any) {
      buf += chunk; const parts = buf.split(/\r?\n\r?\n/); buf = parts.pop()!;
      for (const p of parts) if (/^event: ?device\.updated/m.test(p)) {
        const d = JSON.parse(p.match(/^data: ?(.*)$/m)![1]!), t = waiting.get(d.id);
        if (t !== undefined) { seen.push(performance.now() - t); waiting.delete(d.id); }
      }
    }
  })().catch((e) => { if (!sse.signal.aborted) throw e; });

  const ack: number[] = [], codes: Record<number, number> = {}, accepted = new Set<string>(); let unique = 0, duplicates = 0, lostAcks = 0, down = false, sentHb = 0;
  const post = async (d: (typeof devices)[0], path: string, body: unknown) => {
    const t = performance.now();
    const r = await fetch(base + path, { method: "POST", headers: { authorization: `Bearer ${d.token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
    const j = (await r.json()) as any; ack.push(performance.now() - t); codes[r.status] = (codes[r.status] ?? 0) + 1;
    return { r, j };
  };
  const flush = async (d: (typeof devices)[0]) => {
    if (d.busy || down) return; d.busy = true;
    try {
      while (d.queue.length && !down) {
        const events = d.queue.slice(0, 100), { r, j } = await post(d, "/device/events/batch", { schema_version: 1, events });
        if (r.status === 429) { await sleep(1000 * Number(r.headers.get("retry-after") ?? 1)); continue; }
        if (!r.ok) { await sleep(500); continue; }
        if (Math.random() < 0.02) { lostAcks++; continue; } // ACK lost after commit: same ids are sent again
        for (const x of j.results) { if (x.result === "rejected") throw new Error("rejected " + x.code); if (x.result === "duplicate") duplicates++; accepted.add(x.event_id); }
        d.queue.splice(0, events.length);
      }
    } finally { d.busy = false; }
  };
  const errors: unknown[] = [];
  const tick = async (d: (typeof devices)[0]) => {
    d.queue.push({ event_id: randomUUID(), type: "app.foreground", occurred_at: new Date().toISOString() }); unique++;
    if (down) return;
    if (!waiting.has(d.id)) waiting.set(d.id, performance.now());
    sentHb++;
    await Promise.all([post(d, "/device/heartbeat", { os_version: "18.1", app_version: "1.0.0", app_build: "1", battery_level: 0.5 }), flush(d)]);
  };
  const stat = () => { const f = readFileSync(`/proc/${server!.pid}/stat`, "utf8").split(") ")[1]!.split(" "); return { cpu: (Number(f[11]) + Number(f[12])) / 100, rss: Number(readFileSync(`/proc/${server!.pid}/status`, "utf8").match(/VmRSS:\s+(\d+)/)![1]) / 1024 }; };
  const s0 = stat(), rss: number[] = [], t0 = performance.now();
  const rssTimer = setInterval(() => rss.push(stat().rss), 1000);
  const timers: NodeJS.Timeout[] = [];
  devices.forEach((d, i) => timers.push(setTimeout(() => { const go = () => void tick(d).catch((e) => errors.push(e)); go(); timers.push(setInterval(go, EVERY)); }, (i * EVERY) / N)));
  await sleep(STEADY);
  const steady = { requests: ack.length, ack: [50, 95, 99].map((p) => pct(ack, p)), ui: [50, 95, 99].map((p) => pct(seen, p)), cpu: (100 * (stat().cpu - s0.cpu)) / ((performance.now() - t0) / 1000) };
  // leak check: compare median memory of the second and the last quarter of the steady phase
  const q = Math.floor(rss.length / 4), leak = pct(rss.slice(3 * q), 50) / pct(rss.slice(q, 2 * q), 50) - 1;
  down = true; await sleep(OUTAGE); ack.length = 0;
  const backlog = devices.reduce((n, d) => n + d.queue.length, 0), r0 = performance.now(); down = false;
  await Promise.all(devices.map(flush));
  let drained = NaN;
  for (const end = performance.now() + 120_000; performance.now() < end; await sleep(20)) if (devices.every((d) => d.queue.length <= 1)) { drained = (performance.now() - r0) / 1000; break; }
  for (const t of timers) { clearTimeout(t); clearInterval(t); }
  await Promise.all(devices.map(async (d) => { while (d.busy) await sleep(20); await flush(d); }));
  await sleep(1500); clearInterval(rssTimer); sse.abort(); await listen;
  const count = async () => ((await ui("GET", "/overview")) as any).events_24h.reduce((n: number, h: any) => n + h.count, 0) as number;
  const before = await count(); await stop(); await start(); const after = await count();
  const disk = ["", "-wal"].reduce((n, x) => { try { return n + statSync(join(dir, "load.db" + x)).size; } catch { return n; } }, 0) / 2 ** 20;
  const total = Object.values(codes).reduce((x, y) => x + y, 0), e5 = Object.entries(codes).filter(([c]) => +c >= 500).reduce((n, [, c]) => n + c, 0);
  const checks = { ack_p95: steady.ack[1]! <= 500, ack_p99: steady.ack[2]! <= 1500, dashboard_p95: steady.ui[1]! <= 2000, http_5xx: e5 / total < 0.01, drained_in_120s: drained <= 120, all_accepted: accepted.size === unique, counted_once: before === unique, survives_restart: after === unique, no_client_errors: errors.length === 0, no_db_errors: dbErrors === 0, ...(STEADY >= 600_000 ? { memory_growth_under_20_percent: leak < 0.2 } : {}) };
  console.log(JSON.stringify({ devices: N, steady_s: STEADY / 1000, outage_s: OUTAGE / 1000, unique_events: unique, counted: before, counted_after_restart: after, duplicates, lost_acks: lostAcks, http: codes, heartbeats: sentHb, dashboard_samples: seen.length, ack_ms_p50_p95_p99: steady.ack, dashboard_ms_p50_p95_p99: steady.ui, recovery_ack_ms_p95: pct(ack, 95), backlog, drain_s: +drained.toFixed(2), server_cpu_percent: +steady.cpu.toFixed(1), rss_mb_start_end_max: [s0.rss, rss.at(-1)!, Math.max(...rss)].map(Math.round), rss_growth_percent: +(100 * leak).toFixed(1), db_mb: +disk.toFixed(1), slow_statements: slow, db_errors: dbErrors, checks }, null, 1));
  if (errors.length) console.error(errors[0]);
  failed = Object.values(checks).some((x) => !x);
} finally { await stop(); rmSync(dir, { recursive: true }); }
process.exit(failed ? 1 : 0);

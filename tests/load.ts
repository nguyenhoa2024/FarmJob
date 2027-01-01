// Load and reconciliation test with synthetic devices against a private backend process and a temporary database.
// node tests/load.ts --devices 50 --steady 40 --outage 10 [--interval 5]
// Acceptance run: --steady 900 --outage 300
import { spawn, execFileSync } from "node:child_process";
import { randomUUID, randomBytes } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { setTimeout as sleep } from "node:timers/promises";
import { onExit, scratch } from "./scratch.ts";

const { values: a } = parseArgs({ options: { devices: { type: "string", default: "50" }, steady: { type: "string", default: "40" }, outage: { type: "string", default: "10" }, interval: { type: "string", default: "5" } } });
const N = Number(a.devices), STEADY = Number(a.steady) * 1000, OUTAGE = Number(a.outage) * 1000, EVERY = Number(a.interval) * 1000;
const root = resolve(import.meta.dirname, "..");
const tmp = scratch(), dir = tmp.dir;
const port = await new Promise<number>((res) => { const s = createServer().listen(0, "127.0.0.1", () => { const p = (s.address() as any).port; s.close(() => res(p)); }); });
const env = { ...process.env, HOST: "127.0.0.1", PORT: String(port), DB_PATH: join(dir, "load.db"), LOG_LEVEL: "warn", DEVICES_ENABLED: "true", BACKUP_DIR: dir, COORDINATOR_DB_PATH: join(dir, "none.db"), METRICS_INTERVAL_SECONDS: "5", DISK_PATH: root };
const password = randomBytes(12).toString("hex"), base = `http://127.0.0.1:${port}/api/v1`;
const cli = (...x: string[]) => execFileSync(process.execPath, ["src/cli.ts", ...x], { cwd: join(root, "backend"), env, input: password + "\n", stdio: ["pipe", "ignore", "inherit"] });
let server: ReturnType<typeof spawn> | undefined, serverLog = 0, slow = 0, dbErrors = 0;
const start = async () => {
  server = spawn(process.execPath, ["src/main.ts"], { cwd: join(root, "backend"), env, stdio: ["ignore", "pipe", "inherit"] });
  server.stdout!.on("data", (x) => { for (const l of String(x).split("\n")) if (l) { serverLog++; if (/slow query/i.test(l)) slow++; if (/busy|locked|Background task failed|INTERNAL/i.test(l)) dbErrors++; } });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(base + "/health/ready")).ok) { tmp.own("load.db"); return; } } catch { /* not up yet */ } await sleep(100); }
  throw new Error("backend did not start");
};
const stop = async () => { if (server && server.exitCode === null) { const p = new Promise((r) => server!.once("exit", r)); server.kill("SIGTERM"); await p; } };
let cleanup = "";
const finish = onExit(async () => { await stop(); cleanup = tmp.clean(); });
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
  // every heartbeat carries a unique free_disk_mb, so each update is matched to exactly the heartbeat that caused it
  const seen: { t: number; ms: number }[] = [], waiting = new Map<string, number>(), sse = new AbortController(); let marker = 0;
  const listen = (async () => {
    const r = await fetch(base + "/stream", { headers: { cookie }, signal: sse.signal }); let buf = "";
    for await (const chunk of r.body!.pipeThrough(new TextDecoderStream() as any) as any) {
      buf += chunk; const parts = buf.split(/\r?\n\r?\n/); buf = parts.pop()!;
      for (const p of parts) if (/^event: ?device\.updated/m.test(p)) {
        const d = JSON.parse(p.match(/^data: ?(.*)$/m)![1]!), k = `${d.id}:${d.free_disk_mb}`, t = waiting.get(k);
        if (t !== undefined) { seen.push({ t, ms: performance.now() - t }); waiting.delete(k); }
      }
    }
  })().catch((e) => { if (!sse.signal.aborted) throw e; });

  const ack: { t: number; ms: number }[] = [], codes: Record<number, number> = {}, accepted = new Set<string>(), generated = new Set<string>();
  let duplicates = 0, lostAcks = 0, down = false, sentHb = 0, giveUp = Infinity;
  const errors: unknown[] = [];
  const post = async (d: (typeof devices)[0], path: string, body: unknown) => {
    const t = performance.now();
    const r = await fetch(base + path, { method: "POST", headers: { authorization: `Bearer ${d.token}`, "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
    const j = (await r.json()) as any; codes[r.status] = (codes[r.status] ?? 0) + 1;
    return { r, j, t, ms: performance.now() - t };
  };
  const flush = async (d: (typeof devices)[0]) => {
    if (d.busy || down) return; d.busy = true;
    try {
      while (d.queue.length && !down && performance.now() < giveUp) {
        const events = d.queue.slice(0, 100), { r, j, t, ms } = await post(d, "/device/events/batch", { schema_version: 1, events });
        if (r.status === 429) { await sleep(1000 * Number(r.headers.get("retry-after") ?? 1)); continue; }
        if (!r.ok) { await sleep(500); continue; }
        ack.push({ t, ms }); // only successful event batches count towards ACK latency
        if (Math.random() < 0.02) { lostAcks++; continue; } // ACK lost after commit: same ids are sent again
        if (j.results.length !== events.length) throw new Error("result count differs from batch");
        for (const x of j.results) { if (x.result === "rejected") throw new Error("rejected " + x.code); if (x.result === "duplicate") duplicates++; accepted.add(`${d.id}:${x.event_id}`); }
        d.queue.splice(0, events.length);
      }
    } finally { d.busy = false; }
  };
  const tick = async (d: (typeof devices)[0]) => {
    const event_id = randomUUID(); generated.add(`${d.id}:${event_id}`);
    d.queue.push({ event_id, type: "app.foreground", occurred_at: new Date().toISOString() });
    if (down) return;
    const free_disk_mb = ++marker; waiting.set(`${d.id}:${free_disk_mb}`, performance.now()); sentHb++;
    const beat = post(d, "/device/heartbeat", { os_version: "18.1", app_version: "1.0.0", app_build: "1", battery_level: 0.5, free_disk_mb }).then(({ r }) => { if (!r.ok) throw new Error("heartbeat " + r.status); });
    await Promise.all([beat, flush(d)]);
  };
  const stat = () => { const f = readFileSync(`/proc/${server!.pid}/stat`, "utf8").split(") ")[1]!.split(" "); return { cpu: (Number(f[11]) + Number(f[12])) / 100, rss: Number(readFileSync(`/proc/${server!.pid}/status`, "utf8").match(/VmRSS:\s+(\d+)/)![1]) / 1024 }; };
  const s0 = stat(), rss: number[] = [], t0 = performance.now();
  const rssTimer = setInterval(() => rss.push(stat().rss), 1000);
  // absolute schedule: a late tick is caught up, never skipped, so the event total is exact
  let running = true; const origin = performance.now();
  const loops = devices.map(async (d, i) => {
    for (let k = 0; running; k++) {
      await sleep(Math.max(0, origin + (i * EVERY) / N + k * EVERY - performance.now()));
      if (running) void tick(d).catch((e) => errors.push(e));
    }
  });
  await sleep(Math.max(0, origin + STEADY - performance.now() - 1));
  const steadyEvents = generated.size, steadyExpected = Math.round((N * STEADY) / EVERY);
  const steadyEnd = performance.now(), steadyCpu = (100 * (stat().cpu - s0.cpu)) / ((performance.now() - t0) / 1000);
  // leak check: compare median memory of the second and the last quarter of the steady phase
  const q = Math.floor(rss.length / 4), leak = pct(rss.slice(3 * q), 50) / pct(rss.slice(q, 2 * q), 50) - 1;
  down = true; await sleep(OUTAGE);
  // samples belong to the phase in which the request was SENT, so slow answers that arrive after the phase still count
  const early = (v: typeof ack) => v.filter((x) => x.t < steadyEnd).map((x) => x.ms);
  const steady = { ack: [50, 95, 99].map((p) => pct(early(ack), p)), ui: [50, 95, 99].map((p) => pct(early(seen), p)), cpu: steadyCpu };
  const missedUpdates = waiting.size; // everything sent in the steady phase had the whole outage to arrive
  // recovery is over when every event that was queued at reconnect has been accepted; newer events do not matter
  let pending = devices.flatMap((d) => d.queue.map((e) => `${d.id}:${e.event_id}`)); const backlog = pending.length, r0 = performance.now(); down = false;
  giveUp = r0 + 120_000;
  for (const d of devices) void flush(d).catch((e) => errors.push(e));
  let drained = Infinity;
  for (; performance.now() < giveUp; await sleep(20)) if (!(pending = pending.filter((k) => !accepted.has(k))).length) { drained = (performance.now() - r0) / 1000; break; }
  running = false; giveUp = performance.now() + 30_000; await Promise.all(loops);
  for (; performance.now() < giveUp && devices.some((d) => d.busy || d.queue.length); await sleep(50)) for (const d of devices) void flush(d).catch((e) => errors.push(e));
  await sleep(1500); clearInterval(rssTimer); sse.abort(); await listen;
  const count = async () => ((await ui("GET", "/overview")) as any).events_24h.reduce((n: number, h: any) => n + h.count, 0) as number;
  const before = await count(); await stop();
  // compare the exact (device, event) pairs on disk with the generated ones, not just totals
  const db = new DatabaseSync(join(dir, "load.db"), { readOnly: true });
  const stored = (db.prepare("SELECT device_id||':'||event_id k FROM events").all() as { k: string }[]).map((x) => x.k); db.close();
  const storedSet = new Set(stored), lost = [...generated].filter((x) => !storedSet.has(x)).length, foreign = stored.filter((x) => !generated.has(x)).length;
  await start(); const after = await count(), unique = generated.size;
  const disk = ["", "-wal"].reduce((n, x) => { try { return n + statSync(join(dir, "load.db" + x)).size; } catch { return n; } }, 0) / 2 ** 20;
  const total = Object.values(codes).reduce((x, y) => x + y, 0), e5 = Object.entries(codes).filter(([c]) => +c >= 500).reduce((n, [, c]) => n + c, 0);
  const checks = { ack_p95: steady.ack[1]! <= 500, ack_p99: steady.ack[2]! <= 1500, dashboard_p95: steady.ui[1]! <= 2000, http_5xx: e5 / total < 0.01, drained_in_120s: drained <= 120, steady_total_exact: steadyEvents === steadyExpected, all_accepted: accepted.size === unique && [...generated].every((x) => accepted.has(x)), stored_ids_match: lost === 0 && foreign === 0 && stored.length === unique, every_heartbeat_reached_dashboard: missedUpdates === 0 && waiting.size === 0, counted_once: before === unique, survives_restart: after === unique, no_client_errors: errors.length === 0, no_db_errors: dbErrors === 0, ...(STEADY >= 600_000 ? { memory_growth_under_20_percent: leak < 0.2 } : {}) };
  console.log(JSON.stringify({ devices: N, steady_s: STEADY / 1000, outage_s: OUTAGE / 1000, steady_events: steadyEvents, steady_expected: steadyExpected, unique_events: unique, lost_events: lost, foreign_events: foreign, missed_dashboard_updates: waiting.size, counted: before, counted_after_restart: after, duplicates, lost_acks: lostAcks, http: codes, heartbeats: sentHb, dashboard_samples: seen.length, ack_ms_p50_p95_p99: steady.ack, dashboard_ms_p50_p95_p99: steady.ui, recovery_ack_ms_p95: pct(ack.filter((x) => x.t >= r0).map((x) => x.ms), 95), backlog, drain_s: +drained.toFixed(2), server_cpu_percent: +steady.cpu.toFixed(1), rss_mb_start_end_max: [s0.rss, rss.at(-1)!, Math.max(...rss)].map(Math.round), rss_growth_percent: +(100 * leak).toFixed(1), db_mb: +disk.toFixed(1), slow_statements: slow, db_errors: dbErrors, checks }, null, 1));
  if (errors.length) console.error(errors[0]);
  failed = Object.values(checks).some((x) => !x);
} finally { await finish(); }
process.exit(failed || cleanup !== "CLEAN" ? 1 : 0);

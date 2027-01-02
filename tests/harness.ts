// Starts a private backend on a temporary database with the real website build and synthetic data.
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { onExit, scratch } from "./scratch.ts";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

export const root = resolve(import.meta.dirname, "..");
export const frontend = process.env.FRONTEND_DIR ?? join(root, "frontend");
export type Api = (method: string, path: string, body?: unknown) => Promise<any>;
const json = { "content-type": "application/json" };

export async function startStack(o: { devices: boolean; synthetic?: number; quiet?: boolean; inspect?: boolean }) {
  const tmp = scratch(), dir = tmp.dir;
  const port = await new Promise<number>((res) => { const s = createServer().listen(0, "127.0.0.1", () => { const p = (s.address() as any).port; s.close(() => res(p)); }); });
  const env = { ...process.env, HOST: "127.0.0.1", PORT: String(port), DB_PATH: join(dir, "e2e.db"), BACKUP_DIR: dir, COORDINATOR_DB_PATH: join(dir, "none.db"), STATIC_DIR: join(frontend, "dist"), DEVICES_ENABLED: String(o.devices), METRICS_INTERVAL_SECONDS: o.quiet ? "3600" : "2", LOG_LEVEL: "warn", DISK_PATH: root };
  const password = randomBytes(9).toString("hex"), url = `http://127.0.0.1:${port}`, api = url + "/api/v1";
  const cwd = join(root, "backend"), log: string[] = [];
  let proc: ChildProcess | undefined;
  const start = async () => {
    proc = spawn(process.execPath, [...(o.inspect ? ["--inspect=127.0.0.1:0"] : []), "src/main.ts"], { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    for (const s of [proc.stdout!, proc.stderr!]) s.on("data", (x) => log.push(String(x)));
    for (let i = 0; i < 100; i++) { try { if ((await fetch(api + "/health/ready")).ok) { tmp.own("e2e.db"); return; } } catch { /* starting */ } await sleep(100); }
    throw new Error("backend did not start: " + log.join(""));
  };
  const stop = async (signal: NodeJS.Signals = "SIGTERM") => { if (proc && proc.exitCode === null && proc.signalCode === null) { const p = new Promise((r) => proc!.once("exit", r)); proc.kill(signal); await p; } };
  const close = onExit(async () => { await stop(); if (tmp.clean() !== "CLEAN") process.exitCode = 1; });
  try {
    execFileSync(process.execPath, ["src/cli.ts", "create-admin", "admin"], { cwd, env, input: password + "\n", stdio: ["pipe", "ignore", "inherit"] });
    await start();
    const r = await fetch(api + "/auth/login", { method: "POST", headers: json, body: JSON.stringify({ username: "admin", password }) });
    const cookie = r.headers.getSetCookie()[0]!.split(";")[0]!, csrf = ((await r.json()) as any).csrf_token;
    const admin: Api = async (method, path, body) => {
      const x = await fetch(api + path, { method, headers: { cookie, "x-csrf-token": csrf, ...(body ? json : {}) }, body: body ? JSON.stringify(body) : undefined });
      if (!x.ok) throw new Error(`${method} ${path}: ${x.status} ${await x.text()}`);
      return x.status === 204 ? null : x.json();
    };
    for (const role of ["operator", "viewer"]) await admin("POST", "/users", { username: role, password, role });
    for (let i = 0; i < 6; i++) await admin("POST", "/users", { username: `admin${i}`, password, role: "admin" }); // one per parallel browser: streams are limited per user
    const devices: { id: string; token: string }[] = [];
    const device = (d: { token: string }, path: string, body: unknown) => fetch(api + path, { method: "POST", headers: { ...json, authorization: `Bearer ${d.token}` }, body: JSON.stringify(body) });
    const beat = (d: { token: string }, battery = 0.8) => device(d, "/device/heartbeat", { os_version: "18.1", app_version: "1.2.0", app_build: "12", battery_level: battery, free_disk_mb: 20480, network: "wifi" });
    for (let i = 0; i < (o.devices ? (o.synthetic ?? 30) : 0); i++) {
      const { code } = await admin("POST", "/enrollment-codes", { label: `Synthetic ${i}` });
      const e = (await (await fetch(api + "/device/enroll", { method: "POST", headers: json, body: JSON.stringify({ code, install_id: randomUUID(), name: `Máy thử ${String(i).padStart(2, "0")} tên dài để kiểm tra bố cục`, model: "iPhone15,2", os_version: "18.1", app_version: i % 3 ? "1.2.0" : "1.1.0", app_build: "12" }) })).json()) as any;
      const d = { id: e.device_id, token: e.device_token }; devices.push(d);
      if (i % 5 === 0) continue; // stays PENDING
      await admin("POST", `/devices/${d.id}/approve`);
      if (i % 5 === 1) continue; // approved, never seen
      await beat(d, (i % 10) / 10);
      await device(d, "/device/events/batch", { schema_version: 1, events: [{ event_id: randomUUID(), type: "app.launched", occurred_at: new Date(Date.now() - i * 1_800_000).toISOString() }] });
    }
    // sample records with long and accented names, every status, one account with many pages
    const STATUS = ["AUTHORIZED", "PENDING", "EXPIRED", "REVOKED"], groups: string[] = [], accounts: string[] = [], pages: string[] = [];
    for (const name of ["Mẫu nhóm miền Bắc", "Mẫu nhóm miền Nam"]) groups.push((await admin("POST", "/groups", { kind: "account", name })).id);
    for (let i = 0; i < 32; i++) accounts.push((await admin("POST", "/accounts", { uid: String(100000000000000 + i), name: `Mẫu tài khoản ${String(i).padStart(2, "0")} có tên khá dài`, group_id: i % 3 ? groups[i % 2] : null, status: STATUS[i % 4], note: i % 2 ? "Ghi chú mẫu" : "" })).id);
    for (let i = 0; i < 40; i++) pages.push((await admin("POST", "/pages", { uid: String(200000000000000 + i), name: `Mẫu Page ${String(i).padStart(2, "0")}`, account_id: i < 28 ? accounts[0] : i < 36 ? accounts[i - 27] : null, status: STATUS[i % 4] })).id);
    if (devices.length) { const g = (await admin("POST", "/groups", { kind: "device", name: "Mẫu kệ máy số 1" })).id; await admin("POST", "/devices/bulk", { ids: devices.slice(0, 12).map((d) => d.id), action: "set_group", group_id: g }); }
    // quiet: nothing may change on its own while buttons are tried
    if (o.quiet) await admin("PATCH", "/settings", { version: (await admin("GET", "/settings")).version, offline_after_seconds: 86400 });
    return { url, api, password, admin, devices, groups, accounts, pages, beat, start, stop, close, log, pid: () => proc!.pid! };
  } catch (e) { await close(); throw e; }
}

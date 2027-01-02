import { openWorkerLog } from "./log.ts";
// Runs one AI CLI under a task lease: renews the lease, stops it when ownership is lost, and hands off on quota limits.
import { spawn, execFileSync, spawnSync } from "node:child_process";
import { closeSync, readSync, fstatSync } from "node:fs";
import { CoordError, MARK, sessionPids, unitOf, type Lease, type Provider, type Store } from "./store.ts";
import type { Usage } from "./resources.ts";

export function command(p: Provider, worktree: string, prompt: string): { argv: string[]; stdin: string } {
  if (p === "codex") return { argv: ["codex", "exec", "-C", worktree, "--sandbox", "workspace-write", "-"], stdin: prompt };
  // agy takes its prompt only as an argument; Linux caps one argument at 128 KiB
  if (p === "gemini") {
    if (Buffer.byteLength(prompt) > 120_000) throw new Error("prompt too long for agy");
    return { argv: ["agy", `--print=${prompt}`, "--mode", "auto", "--sandbox", "--add-dir", worktree], stdin: "" };
  }
  return { argv: ["claude", "--print", "--permission-mode", "acceptEdits"], stdin: prompt };
}
// Only the CLI's own closing lines count; the same words inside test output or code must not disable a provider.
const LIMIT = /^(\W*error:?\s*)?(you('|’)ve (hit|reached) your .{0,30}limit|you have (hit|reached) your .{0,30}limit|(claude )?usage limit reached|(individual )?quota (has been )?(exceeded|exhausted|reached)|(?!test|assert|expect).{0,60}\bRESOURCE_EXHAUSTED(?=[\W_]*$|\W*[:,.)"'])|(you are |you're )?out of (credits|quota)\b|(.{0,60}\bstatus:? |http(\/[\d.]+)? )?429 too many requests|rate limit (reached|exceeded))/i;
export const looksLimited = (tail: string) => tail.replace(/\x1b\[[\d;]*m/g, "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(-4).some((l) => LIMIT.test(l));
const RETRY_MS = 15 * 60_000;

export const canIsolate = () => spawnSync("systemd-run", ["--user", "--scope", "--quiet", "--collect", "--", "true"], { stdio: "ignore", timeout: 5000 }).status === 0;
/** Wrap a command in a private systemd user scope. Refuses to run without one: its children could not be proven stopped. */
function contained(session: string, argv: string[], isolated = canIsolate()): string[] {
  if (!isolated) throw new Error("no user systemd scope available, so child processes could not be tracked; nothing was started");
  return ["systemd-run", "--user", "--scope", "--quiet", "--collect", `--unit=${unitOf(session)}`, "--", ...argv];
}

/** Stop everything in the session's scope or carrying its marker; nothing else can be signalled. */
export async function stopSession(id: string, graceMs = 5000): Promise<boolean> {
  const signal = (s: NodeJS.Signals) => { for (const p of sessionPids(id)) try { process.kill(p, s); } catch { /* gone */ } };
  for (const [sig, wait] of [["SIGTERM", graceMs], ["SIGKILL", 2000]] as const) {
    if (!sessionPids(id).length) return true;
    signal(sig);
    for (const end = Date.now() + wait; Date.now() < end && sessionPids(id).length; ) await new Promise((r) => setTimeout(r, 50));
  }
  return !sessionPids(id).length;
}

function tailOf(fd: number, start: number, max = 4000) {
  const n = fstatSync(fd).size;
  const b = Buffer.alloc(Math.max(0, Math.min(n - start, max)));
  readSync(fd, b, 0, b.length, n - b.length);
  return b.toString("utf8");
}
const git = (cwd: string, ...a: string[]) => { try { return execFileSync("git", a, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return ""; } };

export type RunOpts = { store: Store; lease: Lease; provider: Provider; worktree: string; prompt: string; logPath: string; argv?: string[]; heartbeatMs?: number; checkpointMs?: number; leaseMinutes?: number; isolated?: boolean };
export type RunResult = { outcome: "exited" | "handoff" | "lost"; code: number | null };

/** Every outcome except "lost" leaves the task in HANDOFF with a checkpoint and no process of this session alive. */
export async function runWorker(o: RunOpts): Promise<RunResult> {
  const { store, lease, worktree } = o;
  const snapshot = (next: string) => ({ done: "automatic checkpoint", next, commit: git(worktree, "rev-parse", "HEAD") || undefined, files: git(worktree, "status", "--porcelain").slice(0, 4000) });
  let log: number | undefined, start = 0;
  let code: number | null = null, lost = false, problem = "";
  try {
    store.verify(lease);
    const run = o.argv ? { argv: o.argv, stdin: o.prompt } : command(o.provider, worktree, o.prompt);
    const [cmd, ...args] = contained(lease.session, run.argv, o.isolated);
    log = openWorkerLog(o.logPath);
    start = fstatSync(log).size;
    const child = spawn(cmd!, args, { cwd: worktree, stdio: ["pipe", log, log], detached: true, env: { ...process.env, [MARK]: lease.session } });
    const exited = new Promise<number | null>((res) => { child.once("exit", (c) => res(c)); child.once("error", () => res(127)); });
    if (child.pid) store.setSessionPid(lease.session, child.pid);
    child.stdin!.on("error", () => {});
    child.stdin!.end(run.stdin);
    let lastCp = Date.now();
    const beat = setInterval(() => {
      try {
        store.renew(lease, o.leaseMinutes ?? 60);
        if (Date.now() - lastCp >= (o.checkpointMs ?? 15 * 60_000)) { store.checkpoint(lease, snapshot("continue the running session")); lastCp = Date.now(); }
      } catch (e) {
        if (e instanceof CoordError && !lost) { lost = true; void stopSession(lease.session); }
        // a busy database is retried on the next beat; the lease is far longer than one beat
      }
    }, o.heartbeatMs ?? 60_000);
    const onSignal = () => void stopSession(lease.session);
    process.on("SIGINT", onSignal); process.on("SIGTERM", onSignal);
    code = await exited;
    clearInterval(beat);
    process.off("SIGINT", onSignal); process.off("SIGTERM", onSignal);
  } catch (e) {
    if (e instanceof CoordError) lost = true; else problem = (e as Error).message;
  }
  const stopped = await stopSession(lease.session);
  try {
    if (lost) return { outcome: "lost", code };
    const limited = !problem && code !== 0 && looksLimited(tailOf(log!, start));
    const next = problem ? `worker could not start: ${problem}` : code === 0 ? "worker finished: verify, test and commit its work"
      : limited ? "provider limit reached: another AI continues from this diff" : `worker exited with code ${code}: read the log, then continue`;
    store.handoff(lease, snapshot(next), limited ? new Date(store.now() + RETRY_MS).toISOString() : undefined);
    return { outcome: !problem && code === 0 ? "exited" : "handoff", code };
  } catch (e) {
    if (e instanceof CoordError) return { outcome: "lost", code };
    throw e;
  } finally {
    if (log !== undefined) closeSync(log);
    if (stopped) store.endSession(lease.session);
  }
}

/** Run one heavy command (build, browser suite) while holding the machine-wide lock. */
export async function runHeavy(store: Store, session: string, argv: string[], usage: Usage, isolated?: boolean): Promise<number> {
  const [cmd, ...args] = contained(session, argv, isolated);
  if (!store.gate(usage).allowed) throw new CoordError("RESOURCES", "RAM or disk reached 90%; needs two samples under 80% taken 60 s apart");
  const token = store.lock("heavy-build", session, 60);
  const onSignal = () => void stopSession(session);
  process.on("SIGINT", onSignal); process.on("SIGTERM", onSignal);
  try {
    const child = spawn(cmd!, args, { stdio: "inherit", env: { ...process.env, [MARK]: session } });
    return await new Promise<number>((res) => { child.once("exit", (c) => res(c ?? 1)); child.once("error", () => res(127)); });
  } finally {
    process.off("SIGINT", onSignal); process.off("SIGTERM", onSignal);
    if (await stopSession(session)) store.unlock("heavy-build", session, token);
  }
}

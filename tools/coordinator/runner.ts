// Runs one AI CLI under a task lease: renews the lease, stops it when ownership is lost, and hands off on quota limits.
import { spawn, execFileSync } from "node:child_process";
import { closeSync, openSync, readSync, fstatSync } from "node:fs";
import { CoordError, type Lease, type Provider, type Store } from "./store.ts";

export function command(p: Provider, worktree: string, prompt: string): { argv: string[]; stdin: string } {
  if (p === "codex") return { argv: ["codex", "exec", "-C", worktree, "--sandbox", "workspace-write", "-"], stdin: prompt };
  // agy takes its prompt only as an argument; Linux caps one argument at 128 KiB
  if (p === "gemini") {
    if (Buffer.byteLength(prompt) > 120_000) throw new Error("prompt too long for agy");
    return { argv: ["agy", `--print=${prompt}`, "--mode", "auto", "--sandbox", "--add-dir", worktree], stdin: "" };
  }
  return { argv: ["claude", "--print", "--permission-mode", "acceptEdits"], stdin: prompt };
}
export const looksLimited = (tail: string) => /usage limit|rate.?limit(ed| reached| exceeded)|quota (exceeded|exhausted|reached)|RESOURCE_EXHAUSTED|out of (credits|quota)|hit your .*limit/i.test(tail);

function tailOf(path: string, max = 4000) {
  const fd = openSync(path, "r");
  try { const n = fstatSync(fd).size, b = Buffer.alloc(Math.min(n, max)); readSync(fd, b, 0, b.length, n - b.length); return b.toString("utf8"); } finally { closeSync(fd); }
}
const git = (cwd: string, ...a: string[]) => { try { return execFileSync("git", a, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return ""; } };

export type RunOpts = { store: Store; lease: Lease; provider: Provider; worktree: string; prompt: string; logPath: string; argv?: string[]; heartbeatMs?: number; checkpointMs?: number; leaseMinutes?: number };
export type RunResult = { outcome: "exited" | "handoff" | "lost"; code: number | null };

export async function runWorker(o: RunOpts): Promise<RunResult> {
  const { store, lease, worktree } = o;
  store.verify(lease);
  const run = o.argv ? { argv: o.argv, stdin: o.prompt } : command(o.provider, worktree, o.prompt);
  const [cmd, ...args] = run.argv;
  const log = openSync(o.logPath, "a", 0o600);
  const child = spawn(cmd!, args, { cwd: worktree, stdio: ["pipe", log, log], detached: true });
  closeSync(log);
  const exited = new Promise<number | null>((res) => { child.once("exit", (c) => res(c)); child.once("error", () => res(127)); });
  if (child.pid) store.setSessionPid(lease.session, child.pid);
  child.stdin!.on("error", () => {});
  child.stdin!.end(run.stdin);
  // detached gives the child its own process group, so this signal reaches only what we started
  const stop = (sig: NodeJS.Signals) => { try { if (child.pid && child.exitCode === null) process.kill(-child.pid, sig); } catch { /* already gone */ } };
  let lost = false, lastCp = Date.now();
  const snapshot = (next: string) => ({ done: "automatic checkpoint", next, commit: git(worktree, "rev-parse", "HEAD") || undefined, files: git(worktree, "status", "--porcelain").slice(0, 4000) });
  const beat = setInterval(() => {
    try {
      store.renew(lease, o.leaseMinutes ?? 60);
      if (Date.now() - lastCp >= (o.checkpointMs ?? 15 * 60_000)) { store.checkpoint(lease, snapshot("continue the running session")); lastCp = Date.now(); }
    } catch (e) {
      if (e instanceof CoordError) { lost = true; stop("SIGTERM"); setTimeout(() => stop("SIGKILL"), 10_000).unref(); }
      // a busy database is retried on the next beat; the lease is far longer than one beat
    }
  }, o.heartbeatMs ?? 60_000);
  const onSignal = () => stop("SIGTERM");
  process.on("SIGINT", onSignal); process.on("SIGTERM", onSignal);
  const code = await exited;
  clearInterval(beat);
  process.off("SIGINT", onSignal); process.off("SIGTERM", onSignal);
  try {
    if (lost) return { outcome: "lost", code };
    if (code !== 0) {
      const limited = looksLimited(tailOf(o.logPath));
      if (limited) store.setQuota(o.provider, true, null, "cli output");
      store.handoff(lease, snapshot(limited ? "provider limit reached: another AI continues from this diff" : `worker exited with code ${code}: read the log, then continue`));
      return { outcome: "handoff", code };
    }
    store.checkpoint(lease, snapshot("coordinator verifies the result"));
    return { outcome: "exited", code };
  } catch (e) {
    if (e instanceof CoordError) return { outcome: "lost", code };
    throw e;
  } finally { store.endSession(lease.session); }
}

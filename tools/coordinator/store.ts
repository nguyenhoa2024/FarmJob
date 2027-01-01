// Transactional task store shared by all AI sessions on this machine.
// Every write that changes a claimed task must present the session id and generation it was given.
import { DatabaseSync } from "node:sqlite";
import { chmodSync, existsSync, readFileSync, readdirSync } from "node:fs";
import { posix } from "node:path";
import { Gate, type Usage } from "./resources.ts";

export const STATES = ["TODO", "READY", "RUNNING", "TESTING", "REVIEW", "FIX_REQUIRED", "HANDOFF", "WAITING_REVIEW", "BLOCKED", "DONE"] as const;
export type State = (typeof STATES)[number];
export const PROVIDERS = ["claude", "codex", "gemini"] as const;
export type Provider = (typeof PROVIDERS)[number];

// Owner-driven moves. Claim, hand-off, review and completion have their own methods.
const MOVES: Partial<Record<State, State[]>> = {
  RUNNING: ["TESTING", "REVIEW", "WAITING_REVIEW", "BLOCKED"],
  TESTING: ["RUNNING", "REVIEW", "WAITING_REVIEW", "BLOCKED"],
  FIX_REQUIRED: ["RUNNING", "BLOCKED"],
  BLOCKED: ["RUNNING"],
  WAITING_REVIEW: ["RUNNING", "REVIEW"],
  REVIEW: ["RUNNING", "WAITING_REVIEW"],
};
const HELD = "('RUNNING','TESTING','REVIEW','FIX_REQUIRED','WAITING_REVIEW','BLOCKED')";

export class CoordError extends Error {
  code: string;
  constructor(code: string, message: string) { super(`${code}: ${message}`); this.code = code; }
}
export type Lease = { id: string; session: string; generation: number };
export type Checkpoint = { done: string; next: string; tests?: string; commit?: string; files?: string };
type Row = Record<string, any>;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS tasks(
  id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', acceptance TEXT NOT NULL DEFAULT '',
  priority TEXT NOT NULL CHECK(priority IN ('P0','P1','P2')), state TEXT NOT NULL,
  owner TEXT, reviewer TEXT, branch TEXT, worktree TEXT, scope TEXT NOT NULL DEFAULT '[]', session_id TEXT, previous_session TEXT,
  generation INTEGER NOT NULL DEFAULT 0, lease_expires_at TEXT, last_seen_at TEXT, commit_sha TEXT,
  blocked_reason TEXT, tests TEXT, cleanup TEXT, next_step TEXT, depends_on TEXT NOT NULL DEFAULT '[]', updated_at TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS sessions(
  id TEXT PRIMARY KEY, provider TEXT NOT NULL, pid INTEGER, pid_start TEXT, boot_id TEXT, started_at TEXT NOT NULL, ended_at TEXT) STRICT;
CREATE TABLE IF NOT EXISTS checkpoints(
  n INTEGER PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), generation INTEGER NOT NULL, session_id TEXT NOT NULL,
  at TEXT NOT NULL, done TEXT NOT NULL, next TEXT NOT NULL, tests TEXT, commit_sha TEXT, files TEXT) STRICT;
CREATE TABLE IF NOT EXISTS implementers(task_id TEXT NOT NULL REFERENCES tasks(id), provider TEXT NOT NULL, PRIMARY KEY(task_id, provider)) STRICT;
CREATE TABLE IF NOT EXISTS reviews(
  n INTEGER PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), reviewer TEXT NOT NULL, commit_sha TEXT NOT NULL,
  p0 INTEGER NOT NULL, p1 INTEGER NOT NULL, p2 INTEGER NOT NULL, summary TEXT NOT NULL, at TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS quotas(provider TEXT PRIMARY KEY, limited INTEGER NOT NULL, reset_at TEXT, source TEXT NOT NULL, at TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS locks(name TEXT PRIMARY KEY, session_id TEXT NOT NULL, token INTEGER NOT NULL, expires_at TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS lock_tokens(name TEXT PRIMARY KEY, token INTEGER NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS gate(id INTEGER PRIMARY KEY CHECK(id=1), held INTEGER NOT NULL, good INTEGER) STRICT;
CREATE TABLE IF NOT EXISTS history(n INTEGER PRIMARY KEY, at TEXT NOT NULL, task_id TEXT, actor TEXT NOT NULL, what TEXT NOT NULL) STRICT;
`;

const bootId = () => { try { return readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim(); } catch { return ""; } };
/** Process start time in clock ticks, so a recycled pid is not mistaken for the old process. */
export function pidStart(pid: number): string | null {
  try {
    const s = readFileSync(`/proc/${pid}/stat`, "utf8");
    const f = s.slice(s.lastIndexOf(")") + 2).split(" ");
    return f[0] === "Z" ? null : f[19]!;
  } catch { return null; }
}
/** Workers run in their own systemd user scope, which no child can leave by setsid or by clearing its environment.
 *  Nothing is started without that scope. The environment marker additionally covers sessions opened by hand. */
export const unitOf = (session: string) => `farmjob-${session.replace(/[^A-Za-z0-9-]/g, "_")}.scope`;
export const MARK = "FARMJOB_SESSION";
export function sessionPids(id: string): number[] {
  const want = `${MARK}=${id}`, unit = unitOf(id);
  return readdirSync("/proc").filter((p) => /^\d+$/.test(p) && Number(p) !== process.pid).filter((p) => {
    try { if (readFileSync(`/proc/${p}/cgroup`, "utf8").split("\n").some((l) => l.endsWith("/" + unit))) return true; } catch { return false; }
    try { return readFileSync(`/proc/${p}/environ`, "utf8").split("\0").includes(want); } catch { return false; }
  }).map(Number);
}
const scopePath = (p: string) => {
  const s = posix.normalize(p).replace(/\/+$/, "");
  if (!p || !s || s === "." || s.startsWith("/") || s.split("/").includes("..")) throw new CoordError("BAD_SCOPE", `invalid scope "${p}"`);
  return s;
};
const overlaps = (a: string[], b: string[]) => a.some((x) => b.some((y) => x === y || x.startsWith(y + "/") || y.startsWith(x + "/")));

export class Store {
  db: DatabaseSync;
  now: () => number;
  constructor(path: string, now: () => number = Date.now) {
    this.now = now;
    const fresh = path !== ":memory:" && !existsSync(path);
    this.db = new DatabaseSync(path);
    if (fresh) chmodSync(path, 0o600);
    this.db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;");
    this.tx(() => {
      this.db.exec(SCHEMA);
      const has = (this.db.prepare("PRAGMA table_info(tasks)").all() as Row[]).some((c) => c.name === "previous_session");
      if (!has) this.db.exec("ALTER TABLE tasks ADD COLUMN previous_session TEXT"); // databases created before ab31053
      // a hand-off recorded before that column was filled still names its session in the last checkpoint
      this.db.exec(`UPDATE tasks SET previous_session=(SELECT session_id FROM checkpoints WHERE task_id=tasks.id ORDER BY n DESC LIMIT 1)
        WHERE state='HANDOFF' AND previous_session IS NULL`);
    });
  }
  close() { this.db.close(); }
  private iso(offsetMs = 0) { return new Date(this.now() + offsetMs).toISOString(); }
  private tx<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try { const r = fn(); this.db.exec("COMMIT"); return r; } catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }
  private log(task: string | null, actor: string, what: string) {
    this.db.prepare("INSERT INTO history(at,task_id,actor,what) VALUES(?,?,?,?)").run(this.iso(), task, actor, what);
  }
  get(id: string): Row {
    const t = this.db.prepare("SELECT * FROM tasks WHERE id=?").get(id) as Row | undefined;
    if (!t) throw new CoordError("NOT_FOUND", `no task ${id}`);
    return t;
  }
  list(): Row[] { return this.db.prepare("SELECT * FROM tasks ORDER BY priority, id").all() as Row[]; }
  checkpoints(id: string): Row[] { return this.db.prepare("SELECT * FROM checkpoints WHERE task_id=? ORDER BY n DESC").all(id) as Row[]; }

  add(t: { id: string; title: string; priority?: string; description?: string; acceptance?: string; reviewer?: string; branch?: string; worktree?: string; scope?: string[]; depends_on?: string[] }) {
    const scope = (t.scope ?? []).map(scopePath);
    return this.tx(() => {
      for (const d of t.depends_on ?? []) this.get(d); // dependencies must exist first, so cycles are impossible
      this.db.prepare(`INSERT INTO tasks(id,title,description,acceptance,priority,state,reviewer,branch,worktree,scope,depends_on,updated_at)
        VALUES(?,?,?,?,?,'TODO',?,?,?,?,?,?)`).run(t.id, t.title, t.description ?? "", t.acceptance ?? "", t.priority ?? "P1", t.reviewer ?? null,
        t.branch ?? null, t.worktree ?? null, JSON.stringify(scope), JSON.stringify(t.depends_on ?? []), this.iso());
      this.log(t.id, "coordinator", "added");
      return this.get(t.id);
    });
  }
  ready(id: string) {
    return this.tx(() => {
      const r = this.db.prepare("UPDATE tasks SET state='READY', updated_at=? WHERE id=? AND state='TODO'").run(this.iso(), id);
      if (!r.changes) throw new CoordError("BAD_STATE", `${id} is ${this.get(id).state}`);
      this.log(id, "coordinator", "ready");
    });
  }

  startSession(id: string, provider: Provider, pid: number | null = null) {
    if (!PROVIDERS.includes(provider)) throw new CoordError("BAD_PROVIDER", provider);
    this.db.prepare("INSERT INTO sessions(id,provider,pid,pid_start,boot_id,started_at) VALUES(?,?,?,?,?,?)")
      .run(id, provider, pid, pid ? pidStart(pid) : null, bootId(), this.iso());
  }
  setSessionPid(id: string, pid: number) { this.db.prepare("UPDATE sessions SET pid=?, pid_start=? WHERE id=?").run(pid, pidStart(pid), id); }
  endSession(id: string) { this.db.prepare("UPDATE sessions SET ended_at=? WHERE id=? AND ended_at IS NULL").run(this.iso(), id); }
  /** true = proven stopped, false = proven running, null = cannot tell */
  sessionStopped(id: string): boolean | null {
    const s = this.db.prepare("SELECT * FROM sessions WHERE id=?").get(id) as Row | undefined;
    if (!s) return null;
    if (s.boot_id && s.boot_id !== bootId()) return true;
    if (sessionPids(id).length) return false;
    if (s.ended_at) return true;
    if (!s.pid || !s.pid_start) return null;
    return pidStart(s.pid) !== s.pid_start;
  }

  /** Take a READY or HANDOFF task, or take over one whose lease expired and whose old session has stopped. */
  claim(id: string, session: string, leaseMinutes = 60, confirmStopped = false): Lease {
    return this.tx(() => {
      const s = this.db.prepare("SELECT * FROM sessions WHERE id=? AND ended_at IS NULL").get(session) as Row | undefined;
      if (!s) throw new CoordError("NO_SESSION", `session ${session} is not active`);
      if (this.isLimited(s.provider)) throw new CoordError("QUOTA_LIMITED", s.provider);
      const t = this.get(id);
      if (!["READY", "HANDOFF"].includes(t.state)) {
        if (!t.session_id || t.state === "DONE" || t.state === "TODO") throw new CoordError("BAD_STATE", `${id} is ${t.state}`);
        if (t.lease_expires_at > this.iso()) throw new CoordError("HELD", `${id} is held by ${t.owner} until ${t.lease_expires_at}`);
        const stopped = this.sessionStopped(t.session_id);
        if (stopped === false) throw new CoordError("OLD_SESSION_ALIVE", `${t.session_id} is still running`);
        if (stopped === null && !confirmStopped) throw new CoordError("OLD_SESSION_UNKNOWN", `confirm that ${t.session_id} has stopped`);
      } else if (t.previous_session && t.previous_session !== session) {
        const stopped = this.sessionStopped(t.previous_session);
        if (stopped === false) throw new CoordError("OLD_SESSION_ALIVE", `${t.previous_session} handed off but is still running`);
        if (stopped === null && !confirmStopped) throw new CoordError("OLD_SESSION_UNKNOWN", `confirm that ${t.previous_session} has stopped`);
      }
      for (const d of JSON.parse(t.depends_on) as string[]) if (this.get(d).state !== "DONE") throw new CoordError("DEPENDENCY", `${id} waits for ${d}`);
      this.assertFree(s.provider, id);
      const scope = JSON.parse(t.scope) as string[];
      for (const o of this.db.prepare(`SELECT id, scope FROM tasks WHERE id<>? AND state IN ${HELD}`).all(id) as Row[])
        if (overlaps(scope, JSON.parse(o.scope))) throw new CoordError("SCOPE_CONFLICT", `${id} overlaps files of ${o.id}`);
      const generation = t.generation + 1;
      this.db.prepare(`UPDATE tasks SET state='RUNNING', owner=?, session_id=?, generation=?, lease_expires_at=?, last_seen_at=?, blocked_reason=NULL, updated_at=? WHERE id=?`)
        .run(s.provider, session, generation, this.iso(leaseMinutes * 60_000), this.iso(), this.iso(), id);
      this.db.prepare("INSERT OR IGNORE INTO implementers VALUES(?,?)").run(id, s.provider);
      this.log(id, s.provider, `claimed generation ${generation}`);
      return { id, session, generation };
    });
  }
  private assertFree(provider: string, except: string) {
    const busy = this.db.prepare(`SELECT id FROM tasks WHERE owner=? AND id<>? AND state IN ('RUNNING','TESTING')`).get(provider, except) as Row | undefined;
    if (busy) throw new CoordError("OWNER_BUSY", `${provider} already implements ${busy.id}`);
  }
  /** Throws unless the caller still owns the task. Call inside the same transaction as the write it protects. */
  private own(l: Lease): Row {
    const t = this.get(l.id);
    if (t.session_id !== l.session || t.generation !== l.generation) throw new CoordError("STALE", `${l.id} moved to generation ${t.generation}`);
    if (t.lease_expires_at <= this.iso()) throw new CoordError("LEASE_EXPIRED", `${l.id} lease ended ${t.lease_expires_at}`);
    if (this.db.prepare("SELECT 1 FROM sessions WHERE id=? AND ended_at IS NOT NULL").get(l.session)) throw new CoordError("SESSION_ENDED", l.session);
    return t;
  }
  verify(l: Lease) { return this.tx(() => this.own(l)); }
  renew(l: Lease, leaseMinutes = 60) {
    this.tx(() => { this.own(l); this.db.prepare("UPDATE tasks SET lease_expires_at=?, last_seen_at=? WHERE id=?").run(this.iso(leaseMinutes * 60_000), this.iso(), l.id); });
  }
  checkpoint(l: Lease, c: Checkpoint) { this.tx(() => { this.own(l); this.writeCheckpoint(l, c); }); }
  private writeCheckpoint(l: Lease, c: Checkpoint) {
    this.db.prepare("INSERT INTO checkpoints(task_id,generation,session_id,at,done,next,tests,commit_sha,files) VALUES(?,?,?,?,?,?,?,?,?)")
      .run(l.id, l.generation, l.session, this.iso(), c.done, c.next, c.tests ?? null, c.commit ?? null, c.files ?? null);
    const t = this.get(l.id), sha = c.commit ?? t.commit_sha;
    const tests = c.tests ?? (sha === t.commit_sha ? t.tests : null); // a new commit needs its own test run
    this.db.prepare("UPDATE tasks SET commit_sha=?, tests=?, next_step=?, last_seen_at=?, updated_at=? WHERE id=?")
      .run(sha, tests, c.next, this.iso(), this.iso(), l.id);
  }
  move(l: Lease, to: State, reason?: string) {
    this.tx(() => {
      const t = this.own(l);
      if (!MOVES[t.state as State]?.includes(to)) throw new CoordError("BAD_MOVE", `${t.state} -> ${to}`);
      if (to === "RUNNING" || to === "TESTING") this.assertFree(t.owner, l.id);
      if (to === "BLOCKED" && !reason) throw new CoordError("REASON_REQUIRED", "BLOCKED needs a reason");
      if ((to === "REVIEW" || to === "WAITING_REVIEW") && !t.commit_sha) throw new CoordError("NO_COMMIT", "checkpoint a commit before review");
      this.db.prepare("UPDATE tasks SET state=?, blocked_reason=?, updated_at=? WHERE id=?").run(to, to === "BLOCKED" ? reason! : null, this.iso(), l.id);
      this.log(l.id, t.owner, `${t.state} -> ${to}`);
    });
  }
  /** limitedUntil marks the owner's provider as limited in the same fenced transaction. */
  handoff(l: Lease, c: Checkpoint, limitedUntil?: string) {
    this.tx(() => {
      const t = this.own(l);
      if (limitedUntil) this.setQuota(t.owner, true, limitedUntil, "cli output; reset time unknown, provisional retry");
      this.writeCheckpoint(l, c);
      this.db.prepare("UPDATE tasks SET state='HANDOFF', previous_session=session_id, session_id=NULL, lease_expires_at=NULL, updated_at=? WHERE id=?").run(this.iso(), l.id);
      this.log(l.id, t.owner, "handoff");
    });
  }
  review(id: string, reviewer: Provider, sha: string, found: { p0: number; p1: number; p2: number }, summary: string) {
    this.tx(() => {
      const t = this.get(id);
      if (!["REVIEW", "WAITING_REVIEW"].includes(t.state)) throw new CoordError("BAD_STATE", `${id} is ${t.state}`);
      if (!PROVIDERS.includes(reviewer)) throw new CoordError("BAD_PROVIDER", reviewer);
      if (this.db.prepare("SELECT 1 FROM implementers WHERE task_id=? AND provider=?").get(id, reviewer)) throw new CoordError("NOT_INDEPENDENT", `${reviewer} worked on ${id}`);
      if (sha !== t.commit_sha) throw new CoordError("STALE_SHA", `review is for ${sha}, task is at ${t.commit_sha}`);
      for (const n of [found.p0, found.p1, found.p2]) if (!Number.isInteger(n) || n < 0) throw new CoordError("BAD_COUNT", "finding counts must be whole numbers");
      this.db.prepare("INSERT INTO reviews(task_id,reviewer,commit_sha,p0,p1,p2,summary,at) VALUES(?,?,?,?,?,?,?,?)").run(id, reviewer, sha, found.p0, found.p1, found.p2, summary, this.iso());
      const state = found.p0 + found.p1 > 0 ? "FIX_REQUIRED" : "REVIEW";
      this.db.prepare("UPDATE tasks SET state=?, reviewer=?, updated_at=? WHERE id=?").run(state, reviewer, this.iso(), id);
      this.log(id, reviewer, `reviewed ${sha}: P0=${found.p0} P1=${found.p1} P2=${found.p2}`);
    });
  }
  done(l: Lease, cleanup: string) {
    this.tx(() => {
      const t = this.own(l);
      if (t.state !== "REVIEW") throw new CoordError("BAD_STATE", `${l.id} is ${t.state}`);
      if (!t.tests) throw new CoordError("NO_TESTS", "no test result recorded");
      if (cleanup !== "CLEAN") throw new CoordError("NOT_CLEAN", cleanup);
      const r = this.db.prepare("SELECT * FROM reviews WHERE task_id=? ORDER BY n DESC LIMIT 1").get(l.id) as Row | undefined;
      if (!r || r.commit_sha !== t.commit_sha || r.p0 + r.p1 > 0) throw new CoordError("NOT_REVIEWED", `no passing review of ${t.commit_sha}`);
      this.db.prepare("UPDATE tasks SET state='DONE', cleanup=?, session_id=NULL, lease_expires_at=NULL, updated_at=? WHERE id=?").run(cleanup, this.iso(), l.id);
      this.log(l.id, t.owner, "done");
    });
  }

  setQuota(provider: Provider, limited: boolean, resetAt: string | null, source: string) {
    this.db.prepare(`INSERT INTO quotas VALUES(?,?,?,?,?) ON CONFLICT(provider) DO UPDATE SET limited=excluded.limited, reset_at=excluded.reset_at, source=excluded.source, at=excluded.at`)
      .run(provider, limited ? 1 : 0, resetAt ? new Date(resetAt).toISOString() : null, source, this.iso());
  }
  isLimited(provider: string) {
    const q = this.db.prepare("SELECT * FROM quotas WHERE provider=?").get(provider) as Row | undefined;
    return !!q?.limited && !(q.reset_at && q.reset_at <= this.iso()); // unknown reset stays limited until someone clears it
  }
  quotas(): Row[] { return this.db.prepare("SELECT * FROM quotas").all() as Row[]; }
  /** Next provider for a task, or null when every one of them is limited. */
  pickProvider(order: Provider[]): Provider | null { return order.find((p) => !this.isLimited(p)) ?? null; }

  /** Resource gate shared by every CLI call, so the two-sample recovery rule survives between processes. */
  gate(u: Usage) {
    return this.tx(() => {
      const g = this.db.prepare("SELECT * FROM gate").get() as Row | undefined;
      const gate = new Gate(!!g?.held, g?.good ?? null), r = gate.sample(u, this.now());
      this.db.prepare("INSERT OR REPLACE INTO gate VALUES(1,?,?)").run(gate.held ? 1 : 0, gate.good);
      return r;
    });
  }

  /** Named machine-wide lock, e.g. "heavy-build". The token only ever grows. */
  lock(name: string, session: string, minutes: number): number {
    return this.tx(() => {
      const cur = this.db.prepare("SELECT * FROM locks WHERE name=?").get(name) as Row | undefined;
      if (cur && cur.session_id !== session && this.sessionStopped(cur.session_id) !== true) throw new CoordError("LOCKED", `${name} held by ${cur.session_id}`);
      const token = (this.db.prepare("INSERT INTO lock_tokens VALUES(?,1) ON CONFLICT(name) DO UPDATE SET token=token+1 RETURNING token").get(name) as Row).token as number;
      this.db.prepare("INSERT OR REPLACE INTO locks VALUES(?,?,?,?)").run(name, session, token, this.iso(minutes * 60_000));
      return token;
    });
  }
  unlock(name: string, session: string, token: number) {
    const r = this.db.prepare("DELETE FROM locks WHERE name=? AND session_id=? AND token=?").run(name, session, token);
    if (!r.changes) throw new CoordError("NOT_HOLDER", name);
  }
}

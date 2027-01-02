import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store, pidStart } from "../store.ts";
import { Gate, readUsage } from "../resources.ts";
import { cleanTmp, createTmp, recordTmp } from "../tmpdir.ts";
import { canIsolate, command, looksLimited, runHeavy, runWorker } from "../runner.ts";

const MIN = 60_000;
// Sandboxes without a user systemd bus skip the tests that start workers; they never pass silently.
const scoped = { skip: canIsolate() ? false : "no user systemd bus" };
function scratch(t: { after(f: () => void): void }) { const d = mkdtempSync(join(tmpdir(), "fjcoord-")); t.after(() => rmSync(d, { recursive: true })); return d; }
function setup() {
  const c = { t: Date.parse("2027-01-02T00:00:00Z") };
  const s = new Store(":memory:", () => c.t);
  s.add({ id: "A", title: "a", scope: ["backend/"] }); s.ready("A");
  s.startSession("s1", "codex"); s.startSession("s2", "gemini"); s.startSession("s3", "claude");
  return { s, c };
}
const code = (c: string) => (e: any) => e.code === c;

test("racing processes: exactly one wins each claim", async (t) => {
  const d = scratch(t), db = join(d, "c.db"), s = new Store(db);
  for (let i = 0; i < 5; i++) { s.add({ id: `T${i}`, title: "x", scope: [`d${i}`] }); s.ready(`T${i}`); }
  const src = `import {Store} from ${JSON.stringify(new URL("../store.ts", import.meta.url).href)};
    const s=new Store(${JSON.stringify(db)}); const me=process.argv[1]; let won=0;
    for(let i=0;i<5;i++){ s.startSession(me+i, ["claude","codex","gemini"][(+me+i)%3]); try{ s.claim("T"+i,me+i); won++ }catch(e){ if(!["HELD","OWNER_BUSY"].includes(e.code)) throw e } }
    console.log(won)`;
  const wins = await Promise.all([...Array(8).keys()].map((n) => new Promise<number>((res, rej) => {
    const p = spawn(process.execPath, ["--input-type=module", "-e", src, String(n)], { stdio: ["ignore", "pipe", "inherit"] }); let o = "";
    p.stdout.on("data", (x) => (o += x)); p.on("exit", (c) => (c ? rej(new Error("exit " + c)) : res(Number(o))));
  })));
  const claimed = s.list().filter((x) => x.state === "RUNNING");
  assert.equal(wins.reduce((a, b) => a + b, 0), claimed.length);
  assert.ok(claimed.length >= 3);
  for (const x of claimed) assert.equal(x.generation, 1);
  s.close();
});

test("takeover needs an expired lease and a stopped session; the old session is then refused everywhere", () => {
  const { s, c } = setup();
  const old = s.claim("A", "s1");
  assert.throws(() => s.claim("A", "s2"), code("HELD"));
  c.t += 61 * MIN;
  assert.throws(() => s.renew(old), code("LEASE_EXPIRED"));
  assert.throws(() => s.claim("A", "s2"), code("OLD_SESSION_UNKNOWN"));
  s.setSessionPid("s1", process.pid);
  assert.throws(() => s.claim("A", "s2", 60, true), code("OLD_SESSION_ALIVE"));
  s.endSession("s1");
  const cur = s.claim("A", "s2");
  assert.equal(cur.generation, 2);
  const cp = { done: "d", next: "n" };
  for (const f of [() => s.renew(old), () => s.checkpoint(old, cp), () => s.move(old, "TESTING"), () => s.handoff(old, cp), () => s.done(old, "CLEAN"), () => s.verify(old)]) assert.throws(f, code("STALE"));
  s.renew(cur);
});

test("a reboot or recycled pid counts as stopped", () => {
  const { s } = setup();
  s.setSessionPid("s1", process.pid);
  assert.equal(s.sessionStopped("s1"), false);
  s.db.prepare("UPDATE sessions SET pid_start='1' WHERE id='s1'").run();
  assert.equal(s.sessionStopped("s1"), true);
  s.db.prepare("UPDATE sessions SET pid_start=?, boot_id='other' WHERE id='s1'").run(pidStart(process.pid));
  assert.equal(s.sessionStopped("s1"), true);
});

test("file scope, dependencies and one implementation per AI", () => {
  const { s } = setup();
  s.claim("A", "s1");
  s.add({ id: "B", title: "b", scope: ["backend/src/app.ts"] }); s.ready("B");
  assert.throws(() => s.claim("B", "s2"), code("SCOPE_CONFLICT"));
  s.add({ id: "C", title: "c", scope: ["backend2"], depends_on: ["A"] }); s.ready("C");
  assert.throws(() => s.claim("C", "s2"), code("DEPENDENCY"));
  s.add({ id: "D", title: "d", scope: ["backend2"] }); s.ready("D");
  assert.throws(() => s.claim("D", "s1"), code("OWNER_BUSY"));
  s.claim("D", "s2");
  assert.throws(() => s.add({ id: "E", title: "e", scope: ["../other"] }), code("BAD_SCOPE"));
  assert.throws(() => s.add({ id: "E", title: "e", scope: ["/etc"] }), code("BAD_SCOPE"));
});

test("DONE needs tests, CLEAN and an independent passing review of the same commit", () => {
  const { s } = setup();
  const l = s.claim("A", "s1");
  assert.throws(() => s.move(l, "REVIEW"), code("NO_COMMIT"));
  s.checkpoint(l, { done: "d", next: "n", commit: "aaa" });
  s.move(l, "REVIEW");
  const ok = { p0: 0, p1: 0, p2: 1 };
  assert.throws(() => s.review("A", "codex", "aaa", ok, "self"), code("NOT_INDEPENDENT"));
  assert.throws(() => s.review("A", "claude", "bbb", ok, "x"), code("STALE_SHA"));
  assert.throws(() => s.review("A", "claude", "aaa", { p0: NaN, p1: 0, p2: 0 }, "x"), code("BAD_COUNT"));
  s.review("A", "claude", "aaa", { p0: 0, p1: 1, p2: 0 }, "bug");
  assert.equal(s.get("A").state, "FIX_REQUIRED");
  s.move(l, "RUNNING"); s.checkpoint(l, { done: "fixed", next: "n", commit: "ccc" }); s.move(l, "REVIEW");
  assert.throws(() => s.done(l, "CLEAN"), code("NO_TESTS"));
  s.checkpoint(l, { done: "t", next: "n", tests: "5 pass" });
  assert.throws(() => s.done(l, "CLEAN"), code("NOT_REVIEWED"));
  s.review("A", "claude", "ccc", ok, "fine");
  assert.throws(() => s.done(l, "CLEANUP_BLOCKED"), code("NOT_CLEAN"));
  s.done(l, "CLEAN");
  assert.equal(s.get("A").state, "DONE");
});

test("quota: fallback order, known reset reopens, unknown reset stays closed", () => {
  const { s, c } = setup();
  const order = ["codex", "gemini", "claude"] as const;
  s.setQuota("codex", true, "2027-01-02T01:00:00Z", "cli");
  assert.throws(() => s.claim("A", "s1"), code("QUOTA_LIMITED"));
  assert.equal(s.pickProvider([...order]), "gemini");
  s.setQuota("gemini", true, null, "cli"); s.setQuota("claude", true, null, "cli");
  assert.equal(s.pickProvider([...order]), null);
  c.t += 61 * MIN;
  assert.equal(s.pickProvider([...order]), "codex");
});

test("handoff keeps the checkpoint for the next owner", () => {
  const { s } = setup();
  s.handoff(s.claim("A", "s1"), { done: "half", next: "finish", commit: "abc" });
  assert.throws(() => s.claim("A", "s2"), code("OLD_SESSION_UNKNOWN"));
  s.endSession("s1");
  assert.equal(s.claim("A", "s2").generation, 2);
  assert.equal(s.checkpoints("A")[0]!.next, "finish");
});

test("build lock: one holder, tokens grow, stale holder cannot unlock", () => {
  const { s, c } = setup();
  const t1 = s.lock("heavy-build", "s1", 10);
  assert.throws(() => s.lock("heavy-build", "s2", 10), code("LOCKED"));
  c.t += 11 * MIN; // expiry alone is not proof that the holder stopped
  assert.throws(() => s.lock("heavy-build", "s2", 10), code("LOCKED"));
  s.endSession("s1");
  const t2 = s.lock("heavy-build", "s2", 10);
  assert.ok(t2 > t1);
  assert.throws(() => s.unlock("heavy-build", "s1", t1), code("NOT_HOLDER"));
  s.unlock("heavy-build", "s2", t2);
});

test("resource gate needs two good samples 60 s apart", () => {
  const g = new Gate(), u = (mem: number) => ({ mem, disk: 10 });
  assert.deepEqual(g.sample(u(85), 0), { allowed: true, warn: true });
  assert.equal(g.sample(u(91), 1).allowed, false);
  assert.equal(g.sample(u(70), 1000).allowed, false);
  assert.equal(g.sample(u(85), 50_000).allowed, false);
  assert.equal(g.sample(u(70), 70_000).allowed, false);
  assert.equal(g.sample(u(70), 130_000).allowed, true);
  assert.equal(g.sample(u(NaN), 130_001).allowed, false);
  const r = readUsage("/"); assert.ok(r.mem > 0 && r.mem < 100 && r.disk > 0 && r.disk <= 100);
});

test("tmp cleanup removes only this session's files", (t) => {
  const d = scratch(t); writeFileSync(join(d, "keep.txt"), "k"); mkdirSync(join(d, "keepdir")); writeFileSync(join(d, "keepdir/x"), "x");
  const a = createTmp(d, "s1"), b = createTmp(d, "s2");
  mkdirSync(join(a, "n")); writeFileSync(join(a, "n/f"), "12345"); symlinkSync(join(d, "keep.txt"), join(a, "l")); symlinkSync(join(d, "keepdir"), join(a, "ld"));
  assert.equal(cleanTmp(a, "s2").status, "CLEANUP_BLOCKED");
  assert.equal(cleanTmp(d, "s1").status, "CLEANUP_BLOCKED");
  assert.deepEqual(cleanTmp(a, "s1").unknown!.sort(), ["l", "ld", "n", "n/f"]);
  recordTmp(a, "s1"); writeFileSync(join(a, "foreign"), "not mine");
  assert.deepEqual(cleanTmp(a, "s1").unknown, ["foreign"]);
  assert.ok(existsSync(join(a, "n/f")) && existsSync(join(a, "foreign")));
  renameSync(join(a, "foreign"), join(d, "foreign")); renameSync(join(a, "n/f"), join(a, "n/old")); writeFileSync(join(a, "n/f"), "replaced"); renameSync(join(a, "n/old"), join(d, "old"));
  assert.deepEqual(cleanTmp(a, "s1").unknown, ["n/f"]);
  writeFileSync(join(a, "n/f"), "12345"); recordTmp(a, "s1");
  assert.deepEqual(cleanTmp(a, "s1"), { created: 3, removed: 3, remaining: 0, bytes: 5, status: "CLEAN" });
  assert.ok(existsSync(b) && existsSync(join(d, "keep.txt")) && existsSync(join(d, "keepdir/x")) && !existsSync(a));
  renameSync(b, b + "x"); mkdirSync(b); writeFileSync(join(b, ".owner.json"), readFileSync(join(b + "x", ".owner.json")));
  assert.equal(cleanTmp(b, "s2").status, "CLEANUP_BLOCKED");
});

test("runner: quota exit hands off with a checkpoint, lost lease stops the worker", scoped, async (t) => {
  const d = scratch(t), s = new Store(join(d, "c.db"));
  execFileSync("git", ["init", "-q", d]);
  s.add({ id: "A", title: "a", scope: ["x"] }); s.ready("A");
  s.startSession("s1", "codex");
  const base = { store: s, worktree: d, prompt: "hi\n" };
  const r = await runWorker({ ...base, lease: s.claim("A", "s1"), provider: "codex", logPath: join(d, "1.log"), argv: ["sh", "-c", "cat; echo \"You've hit your usage limit\"; exit 1"] });
  assert.equal(r.outcome, "handoff");
  assert.equal(s.get("A").state, "HANDOFF");
  assert.ok(s.isLimited("codex"));
  assert.match(readFileSync(join(d, "1.log"), "utf8"), /^hi/);
  s.startSession("s2", "gemini");
  const l = s.claim("A", "s2");
  const p = runWorker({ ...base, lease: l, provider: "gemini", logPath: join(d, "2.log"), argv: ["sh", "-c", "sleep 30"], heartbeatMs: 30 });
  await new Promise((f) => setTimeout(f, 100));
  s.db.prepare("UPDATE tasks SET generation=generation+1").run();
  assert.equal((await p).outcome, "lost");
  assert.equal(s.sessionStopped("s2"), true);
  s.close();
});

test("each CLI gets its prompt the way it accepts it", () => {
  assert.equal(command("codex", "/w", "P").stdin, "P");
  assert.ok(command("gemini", "/w", "P").argv.includes("--print=P"));
  assert.equal(command("claude", "/w", "P").stdin, "P");
});

test("quota detection reads only the CLI's closing message", () => {
  for (const x of ["You've hit your usage limit. Try again later.", "ERROR: You've hit your usage limit", "HTTP 429 Too Many Requests", "Error: RESOURCE_EXHAUSTED: quota", "Individual quota reached", "out of credits", "You're out of credits.", '{"status": "RESOURCE_EXHAUSTED"}', "\x1b[31mClaude usage limit reached\x1b[0m"]) assert.equal(looksLimited(x), true, x);
  for (const x of ["test failed: usage limit label missing", "test failed: RESOURCE_EXHAUSTED label missing", "missing RESOURCE_EXHAUSTED label", "added a rate limiter and tests pass", "assert response 429 Too Many Requests in login test", "You've hit your usage limit\n1\n2\n3\n4"]) assert.equal(looksLimited(x), false, x);
});

test("handoff waits for the old worker; its orphaned children are stopped first", scoped, async (t) => {
  const d = scratch(t), { s } = setup();
  execFileSync("git", ["init", "-q", d]);
  const l = s.claim("A", "s1"); s.setSessionPid("s1", process.pid);
  s.handoff(l, { done: "d", next: "n" });
  assert.throws(() => s.claim("A", "s2"), code("OLD_SESSION_ALIVE"));
  s.endSession("s1");
  const r = await runWorker({ store: s, worktree: d, prompt: "", lease: s.claim("A", "s2"), provider: "gemini", logPath: join(d, "l"), argv: ["sh", "-c", "setsid sleep 30 & env -i sleep 30 & echo $! ; sleep 0.1; exit 1"] });
  assert.equal(r.outcome, "handoff");
  const pid = Number(readFileSync(join(d, "l"), "utf8").trim());
  assert.ok(pid > 1); assert.equal(pidStart(pid), null);
  s.claim("A", "s3");
});

test("a session with surviving children is alive even when its leader is gone", async () => {
  const { s } = setup(); const p = spawn("sleep", ["30"], { env: { ...process.env, FARMJOB_SESSION: "s1" } });
  await new Promise((r) => p.once("spawn", r)); s.endSession("s1");
  assert.equal(s.sessionStopped("s1"), false);
  const gone = new Promise((r) => p.once("exit", r)); p.kill("SIGKILL"); await gone;
  assert.equal(s.sessionStopped("s1"), true);
});

test("ended session is fenced; lost worker cannot change quota", scoped, async (t) => {
  const d = scratch(t), { s } = setup(); execFileSync("git", ["init", "-q", d]);
  const l = s.claim("A", "s1");
  const p = runWorker({ store: s, worktree: d, prompt: "", lease: l, provider: "codex", logPath: join(d, "l"), argv: ["sh", "-c", "sleep 0.2; echo quota exceeded; exit 1"] });
  s.db.prepare("UPDATE tasks SET generation=generation+1").run();
  assert.equal((await p).outcome, "lost");
  assert.equal(s.isLimited("codex"), false);
  s.db.prepare("UPDATE tasks SET generation=generation-1").run();
  assert.throws(() => s.renew(l), code("SESSION_ENDED"));
});

test("worker that cannot start releases the task", async (t) => {
  const d = scratch(t), { s } = setup(); execFileSync("git", ["init", "-q", d]);
  const r = await runWorker({ store: s, worktree: d, prompt: "x".repeat(130_000), lease: s.claim("A", "s2"), provider: "gemini", logPath: join(d, "l") });
  assert.equal(r.outcome, "handoff"); assert.equal(s.get("A").state, "HANDOFF");
  const q = await runWorker({ store: s, worktree: d, prompt: "", lease: s.claim("A", "s1"), provider: "codex", logPath: join(d, "no/such/log") });
  assert.equal(q.outcome, "handoff"); s.claim("A", "s3");
});

test("test evidence belongs to one commit", () => {
  const { s } = setup(); const l = s.claim("A", "s1");
  s.checkpoint(l, { done: "a", next: "n", commit: "aaa", tests: "pass A" });
  s.checkpoint(l, { done: "a2", next: "n" }); assert.equal(s.get("A").tests, "pass A");
  s.checkpoint(l, { done: "b", next: "n", commit: "bbb" }); s.move(l, "REVIEW");
  s.review("A", "claude", "bbb", { p0: 0, p1: 0, p2: 0 }, "ok");
  assert.throws(() => s.done(l, "CLEAN"), code("NO_TESTS"));
});

test("equivalent scopes collide and BLOCKED cannot hide a second implementation", () => {
  const { s } = setup(); const a = s.claim("A", "s1");
  s.add({ id: "B", title: "b", scope: ["./backend//src/../src/x"] }); s.ready("B");
  assert.throws(() => s.claim("B", "s2"), code("SCOPE_CONFLICT"));
  s.move(a, "BLOCKED", "waiting");
  s.add({ id: "C", title: "c", scope: ["other"] }); s.ready("C"); s.claim("C", "s1");
  assert.throws(() => s.move(a, "RUNNING"), code("OWNER_BUSY"));
});

test("gate state survives between processes and heavy work holds the lock", scoped, async () => {
  const { s, c } = setup(), u = (mem: number) => ({ mem, disk: 1 });
  s.gate(u(91)); assert.equal(s.gate(u(85)).allowed, false);
  await assert.rejects(runHeavy(s, "s1", ["true"], u(50)), code("RESOURCES"));
  c.t += MIN; assert.equal(s.gate(u(50)).allowed, true);
  const p = runHeavy(s, "s1", ["sleep", "0.3"], u(50));
  assert.throws(() => s.lock("heavy-build", "s2", 1), code("LOCKED"));
  assert.equal(await p, 0);
  s.lock("heavy-build", "s2", 1);
});

test("CLI rejects malformed values without changing state", (t) => {
  const d = scratch(t), env = { ...process.env, COORDINATOR_DB_PATH: join(d, "c.db") };
  const run = (...a: string[]) => execFileSync(process.execPath, [new URL("../cli.ts", import.meta.url).pathname, ...a], { env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  run("quota", "codex", "--limited", "true", "--source", "test");
  assert.throws(() => run("quota", "codex", "--limited", "tru", "--source", "test"));
  assert.match(run("quotas"), /"limited": 1/);
});

test("heavy lock is not released while a clean-environment child lives", scoped, async () => {
  const { s } = setup();
  await runHeavy(s, "s1", ["sh", "-c", "env -i sleep 31 & sleep 0.1"], { mem: 1, disk: 1 });
  assert.equal(execFileSync("sh", ["-c", "pgrep -fx 'sleep 31' || true"], { encoding: "utf8" }), "");
});

test("a database from the first release is upgraded in place", (t) => {
  const d = scratch(t), db = join(d, "c.db");
  let s = new Store(db); s.add({ id: "A", title: "a", scope: ["x"] }); s.ready("A"); s.startSession("s1", "codex"); const l = s.claim("A", "s1");
  s.db.exec("ALTER TABLE tasks DROP COLUMN previous_session"); s.close();
  s = new Store(db); s.handoff(l, { done: "d", next: "n" });
  assert.equal(s.get("A").state, "HANDOFF"); s.close();
});

test("nothing starts without isolation: the task is handed back and the lock stays free", async (t) => {
  const d = scratch(t), { s } = setup(); execFileSync("git", ["init", "-q", d]);
  const mark = join(d, "ran");
  const r = await runWorker({ store: s, worktree: d, prompt: "", lease: s.claim("A", "s1"), provider: "codex", logPath: join(d, "l"), argv: ["touch", mark], isolated: false });
  assert.equal(r.outcome, "handoff"); assert.match(s.checkpoints("A")[0]!.next, /no user systemd scope/);
  await assert.rejects(runHeavy(s, "s2", ["touch", mark], { mem: 1, disk: 1 }, false), /no user systemd scope/);
  assert.equal(existsSync(mark), false);
  s.lock("heavy-build", "s3", 1);
});

test("a hand-off made before the upgrade still protects its live session", (t) => {
  const d = scratch(t), db = join(d, "c.db");
  let s = new Store(db); s.add({ id: "A", title: "a", scope: ["x"] }); s.ready("A"); s.startSession("s1", "codex", process.pid);
  s.handoff(s.claim("A", "s1"), { done: "d", next: "n" });
  s.db.exec("ALTER TABLE tasks DROP COLUMN previous_session"); s.close();
  s = new Store(db); s.startSession("s2", "gemini");
  assert.throws(() => s.claim("A", "s2"), code("OLD_SESSION_ALIVE")); s.close();
});

import { openLog, openWorkerLog } from "../log.ts";
import { closeSync, ftruncateSync, statSync, writeSync } from "node:fs";
import { spawnSync } from "node:child_process";

test("ticket log rotates only owned files over 10 MiB and retains three", t => {
  const d = scratch(t), file = join(d, "A.log"), size = 10 * 1024 * 1024;
  for (let i = 0; i < 5; i++) {
    const fd = openLog(file);
    ftruncateSync(fd, size);
    closeSync(fd);
    const same = openLog(file);
    assert.equal(statSync(file).size, size);
    writeSync(same, String(i));
    closeSync(same);
  }
  closeSync(openLog(file));
  for (let i = 1; i <= 3; i++) assert.equal(readFileSync(file + "." + i).at(-1), 48 + 5 - i);
  assert(!existsSync(file + ".4"));
  const foreign = join(d, "B.log");
  writeFileSync(foreign, "untouched");
  assert.throws(() => openLog(foreign));
  symlinkSync(foreign, join(d, "link"));
  assert.throws(() => openLog(join(d, "link")));
  symlinkSync(d, join(d, "alias"));
  assert.throws(() => openLog(join(d, "alias", "A.log")));
  const fd = openLog(file);
  ftruncateSync(fd, size + 1);
  closeSync(fd);
  renameSync(file + ".2", join(d, "saved"));
  symlinkSync(foreign, file + ".2");
  assert.throws(() => openLog(file));
  assert.equal(statSync(file).size, size + 1);
  assert.equal(readFileSync(foreign, "utf8"), "untouched");
});

test("crash during RUNNING, restart, expiry and handoff preserve unfinished diff", t => {
  const d = scratch(t), db = join(d, "c.db"), file = join(d, "work.txt");
  let now = Date.now();
  const script = `
    import {Store} from '${new URL("../store.ts", import.meta.url).href}';
    import {writeFileSync} from 'node:fs';
    const s = new Store('c.db', () => ${now});
    s.add({id:'A', title:'a', scope:['work.txt']}); s.ready('A');
    s.startSession('first','codex',process.pid);
    const lease = s.claim('A','first');
    writeFileSync('work.txt','unfinished');
    s.checkpoint(lease,{done:'partial',next:'finish',files:'?? work.txt'});
    process.kill(process.pid,'SIGKILL');
  `;
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {cwd:d});
  assert.equal(result.signal, "SIGKILL", result.stderr.toString());
  const s = new Store(db, () => now);
  try {
    s.startSession("second","gemini");
    assert.throws(() => s.claim("A","second"), code("HELD"));
    now += 61 * MIN;
    const lease = s.claim("A","second");
    assert.equal(lease.generation, 2);
    assert.equal(s.checkpoints("A")[0]!.files, "?? work.txt");
    s.handoff(lease, {done:"partial",next:"finish",files:"?? work.txt"});
    s.endSession("second");
    s.startSession("third","claude");
    assert.equal(s.claim("A","third").generation, 3);
    assert.equal(s.checkpoints("A")[0]!.files, "?? work.txt");
    assert.equal(readFileSync(file,"utf8"), "unfinished");
  } finally { s.close(); }
});

test("worker log preserves raw stdout and stderr, including a standalone PID", t => {
  const d = scratch(t);
  function capture(name: string, script: string) {
    const file = join(d, name);
    const fd = openWorkerLog(file);
    try {
      const child = spawnSync(process.execPath, ["-e", script], { stdio: ["pipe", fd, fd], input: "hi\n" });
      assert.equal(child.status, 0);
      return { pid: child.pid, text: readFileSync(file, "utf8") };
    } finally { closeSync(fd); }
  }
  const quota = capture("1.log", 'process.stdout.write(require("fs").readFileSync(0)); console.error("Usage limit reached")');
  assert.equal(quota.text, "hi\nUsage limit reached\n");
  assert(looksLimited(quota.text));
  const pid = capture("l", "console.log(process.pid)");
  assert(pid.pid > 1);
  assert.equal(Number(pid.text.trim()), pid.pid);
});

test("unmarked ticket logs survive and workers reuse a separate managed log", t => {
  const file = join(scratch(t), "A.log");
  writeFileSync(file, "legacy");
  writeFileSync(file + ".coordinator-1", "foreign");
  for (const text of ["first", "second"]) {
    const fd = openWorkerLog(file);
    try { writeSync(fd, text); } finally { closeSync(fd); }
  }
  assert.equal(readFileSync(file, "utf8"), "legacy");
  assert.equal(readFileSync(file + ".coordinator-1", "utf8"), "foreign");
  assert.equal(readFileSync(file + ".coordinator-2", "utf8"), "firstsecond");
});

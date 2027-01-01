#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { Store, type Provider, type State } from "./store.ts";
import { Gate, readUsage } from "./resources.ts";
import { cleanTmp, createTmp } from "./tmpdir.ts";
import { runWorker } from "./runner.ts";

const ROOT = process.env.FARMJOB_ROOT ?? "/home/hoanguyen/QuanLyPort/FarmJob";
const USAGE = `coordinator <command>
  add ID --title T [--priority P1] [--scope a,b] [--depends X,Y] [--branch B] [--worktree W] [--acceptance A]
  ready ID | show ID | list | quotas | resources
  session PROVIDER [--pid N]                       prints a session id
  claim ID --session S [--confirm-stopped]         prints the generation
  renew|checkpoint|move|handoff|done ID --session S --gen N [--to STATE --reason R] [--done D --next N --tests T --commit SHA] [--cleanup CLEAN]
  review ID --by PROVIDER --commit SHA --p0 0 --p1 0 --p2 0 --summary S
  quota PROVIDER --limited true|false [--reset ISO] --source S
  run ID --order codex,gemini,claude --prompt FILE  start the first available AI on the task
  tmp-create --session S [--worktree W] | tmp-clean DIR --session S`;
const S = { type: "string" } as const;
const { values: v, positionals: [cmd, id] } = parseArgs({ allowPositionals: true, options: {
  title: S, priority: S, scope: S, depends: S, branch: S, worktree: S, acceptance: S, pid: S, session: S, gen: S, to: S, reason: S, done: S, next: S, tests: S,
  commit: S, cleanup: S, by: S, p0: S, p1: S, p2: S, summary: S, limited: S, reset: S, source: S, order: S, prompt: S, "confirm-stopped": { type: "boolean" } } });
const need = (x: string | undefined, name: string) => { if (!x) { console.error(`missing ${name}\n${USAGE}`); process.exit(2); } return x; };
const csv = (x?: string) => (x ? x.split(",").map((y) => y.trim()).filter(Boolean) : []);
const out = (x: unknown) => console.log(typeof x === "string" ? x : JSON.stringify(x, null, 2));

if (!cmd) { out(USAGE); process.exit(2); }
const store = new Store(process.env.COORDINATOR_DB_PATH ?? join(ROOT, ".farmjob/data/coordinator.db"));
const lease = () => ({ id: need(id, "ID"), session: need(v.session, "--session"), generation: Number(need(v.gen, "--gen")) });
const cp = () => ({ done: need(v.done, "--done"), next: need(v.next, "--next"), tests: v.tests, commit: v.commit });
try {
  switch (cmd) {
    case "add": out(store.add({ id: need(id, "ID"), title: need(v.title, "--title"), priority: v.priority, scope: csv(v.scope), depends_on: csv(v.depends), branch: v.branch, worktree: v.worktree, acceptance: v.acceptance })); break;
    case "ready": store.ready(need(id, "ID")); break;
    case "list": for (const t of store.list()) out([t.id, t.priority, t.state, t.owner ?? "-", `gen${t.generation}`, t.commit_sha?.slice(0, 7) ?? "-", t.title].join("\t")); break;
    case "show": out({ ...store.get(need(id, "ID")), checkpoints: store.checkpoints(id!).slice(0, 5) }); break;
    case "session": { const s = randomUUID(); store.startSession(s, need(id, "PROVIDER") as Provider, v.pid ? Number(v.pid) : null); out(s); break; }
    case "claim": out(String(store.claim(need(id, "ID"), need(v.session, "--session"), 60, v["confirm-stopped"]).generation)); break;
    case "renew": store.renew(lease()); break;
    case "checkpoint": store.checkpoint(lease(), cp()); break;
    case "move": store.move(lease(), need(v.to, "--to") as State, v.reason); break;
    case "handoff": store.handoff(lease(), cp()); break;
    case "done": store.done(lease(), need(v.cleanup, "--cleanup")); break;
    case "review": store.review(need(id, "ID"), need(v.by, "--by") as Provider, need(v.commit, "--commit"), { p0: Number(need(v.p0, "--p0")), p1: Number(need(v.p1, "--p1")), p2: Number(need(v.p2, "--p2")) }, need(v.summary, "--summary")); break;
    case "quota": store.setQuota(need(id, "PROVIDER") as Provider, need(v.limited, "--limited") === "true", v.reset ?? null, need(v.source, "--source")); break;
    case "quotas": out(store.quotas()); break;
    case "resources": { const u = readUsage(ROOT); out({ ...u, ...new Gate().sample(u, Date.now()) }); break; }
    case "tmp-create": out(createTmp(v.worktree ?? ROOT, need(v.session, "--session"))); break;
    case "tmp-clean": { const r = cleanTmp(need(id, "DIR"), need(v.session, "--session")); out(r); if (r.status !== "CLEAN") process.exitCode = 1; break; }
    case "run": {
      const task = store.get(need(id, "ID")), worktree = need(task.worktree, "worktree on the task");
      const prompt = readFileSync(need(v.prompt, "--prompt"), "utf8");
      if (!new Gate().sample(readUsage(ROOT), Date.now()).allowed) throw new Error("RESOURCES: RAM or disk is at 90% or more");
      for (const order = csv(v.order) as Provider[]; ;) {
        const provider = store.pickProvider(order);
        if (!provider) { out("All providers are limited. The checkpoint is kept; run again after a quota reset."); process.exitCode = 75; break; }
        const session = randomUUID();
        store.startSession(session, provider, process.pid);
        const l = store.claim(id!, session);
        const last = store.checkpoints(id!)[0];
        const full = last ? `${prompt}\n\nYou are continuing another session. Inspect git status and the diff first. Last checkpoint: ${last.done}. Next: ${last.next}` : prompt;
        const r = await runWorker({ store, lease: l, provider, worktree, prompt: full, logPath: join(ROOT, ".farmjob/logs", `${id}-g${l.generation}-${provider}.log`) });
        out({ provider, generation: l.generation, ...r });
        if (r.outcome !== "handoff" || !store.isLimited(provider)) { if (r.outcome !== "exited") process.exitCode = 1; break; }
      }
      break;
    }
    default: out(USAGE); process.exitCode = 2;
  }
} catch (e) { console.error((e as Error).message); process.exitCode = 1; } finally { store.close(); }

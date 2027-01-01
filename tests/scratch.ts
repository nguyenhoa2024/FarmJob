// Private scratch directory for one test run. Only the files a run is known to create are removed.
import { lstatSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { cleanTmp, createTmp, recordTmp } from "../tools/coordinator/tmpdir.ts";

const KNOWN = /^((load|e2e)\.db(-wal|-shm|-journal)?|farmjob-\d{13}-[0-9a-f-]{36}\.db|\.[0-9a-f-]{36}\.partial(-journal|-wal|-shm)?)$/;
export function scratch() {
  const session = randomUUID(), dir = createTmp(resolve(import.meta.dirname, ".."), session);
  const owned = new Map<string, number>();
  return {
    dir,
    /** Remember which file the backend of this run created; clean() refuses if another one took its place. */
    own(name: string) { const ino = lstatSync(`${dir}/${name}`).ino; if ((owned.get(name) ?? ino) !== ino) throw new Error(`${name} was replaced`); owned.set(name, ino); },
    clean() {
      const odd = readdirSync(dir).filter((n) => n !== ".owner.json" && !(KNOWN.test(n) && lstatSync(`${dir}/${n}`).isFile() && (owned.get(n) ?? lstatSync(`${dir}/${n}`).ino) === lstatSync(`${dir}/${n}`).ino));
      if (odd.length) { console.error(`CLEANUP_BLOCKED ${dir}: unexpected ${odd.join(", ")}`); return "CLEANUP_BLOCKED"; }
      recordTmp(dir, session);
      const r = cleanTmp(dir, session);
      if (r.status !== "CLEAN") console.error(`CLEANUP_BLOCKED ${dir}: ${r.reason}`);
      return r.status;
    },
  };
}
const cleanups = new Set<() => Promise<void>>();
let hooked = false;
/** Run cleanup once, also on Ctrl-C, termination and uncaught errors. The process ends only after the cleanup of every stack. */
export function onExit(fn: () => Promise<void>) {
  let done: Promise<void> | undefined;
  const once = () => (done ??= fn()); cleanups.add(once);
  if (!hooked) {
    hooked = true;
    const all = (code: number) => void Promise.allSettled([...cleanups].map((f) => f())).then((r) => { for (const x of r) if (x.status === "rejected") console.error(x.reason); process.exit(code); });
    for (const s of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.once(s, () => all(130));
    for (const e of ["uncaughtException", "unhandledRejection"] as const) process.once(e, (x) => { console.error(x); all(1); });
  }
  return once;
}

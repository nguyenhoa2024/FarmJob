// Private scratch directory for one test run. Only the files a run is known to create are removed.
import { lstatSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { cleanTmp, createTmp, recordTmp } from "../tools/coordinator/tmpdir.ts";

const KNOWN = /^((load|e2e)\.db(-wal|-shm|-journal)?|farmjob-\d{13}-[0-9a-f-]{36}\.db|\.[0-9a-f-]{36}\.partial(-journal|-wal|-shm)?)$/;
export function scratch() {
  const session = randomUUID(), dir = createTmp(resolve(import.meta.dirname, ".."), session);
  return {
    dir,
    clean() {
      const odd = readdirSync(dir).filter((n) => n !== ".owner.json" && !(KNOWN.test(n) && lstatSync(`${dir}/${n}`).isFile()));
      if (odd.length) { console.error(`CLEANUP_BLOCKED ${dir}: unexpected ${odd.join(", ")}`); return "CLEANUP_BLOCKED"; }
      recordTmp(dir, session);
      const r = cleanTmp(dir, session);
      if (r.status !== "CLEAN") console.error(`CLEANUP_BLOCKED ${dir}: ${r.reason}`);
      return r.status;
    },
  };
}
/** Run cleanup once, also on Ctrl-C, termination and uncaught errors. */
export function onExit(fn: () => Promise<void>) {
  let done: Promise<void> | undefined;
  const once = () => (done ??= fn());
  for (const s of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.once(s, () => void once().finally(() => process.exit(130)));
  for (const e of ["uncaughtException", "unhandledRejection"] as const) process.once(e, (x) => { console.error(x); void once().finally(() => process.exit(1)); });
  return once;
}

// Session scratch directories under .farmjob-tmp.
// recordTmp writes the list of entries the session claims as its own; cleanTmp deletes exactly those
// (same path, inode and device) and refuses to delete anything if an unlisted or replaced entry exists.
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";

const OWNER = ".owner.json";
type Entry = { path: string; ino: number; dir: boolean; size: number };
type Owner = { session: string; ino: number; dev: number; entries: Entry[] };
export type CleanResult = { created: number; removed: number; remaining: number; bytes: number; status: "CLEAN" | "CLEANUP_BLOCKED"; reason?: string; unknown?: string[] };

export function createTmp(worktree: string, session: string): string {
  const base = join(realpathSync(worktree), ".farmjob-tmp");
  if (!existsSync(base)) mkdirSync(base, { mode: 0o700 });
  const b = lstatSync(base);
  if (!b.isDirectory() || b.dev !== lstatSync(worktree).dev || b.uid !== process.getuid!()) throw new Error("unsafe .farmjob-tmp");
  const dir = mkdtempSync(join(base, "s-"));
  const st = lstatSync(dir);
  writeFileSync(join(dir, OWNER), JSON.stringify({ session, ino: st.ino, dev: st.dev, entries: [] } satisfies Owner), { mode: 0o600, flag: "wx" });
  return dir;
}

/** Validates the directory and returns its owner record and current entries, children after parents. */
function inspect(dir: string, session: string): { owner: Owner; found: Entry[] } {
  const st = lstatSync(dir);
  if (!st.isDirectory() || basename(dirname(dir)) !== ".farmjob-tmp" || realpathSync(dir) !== dir) throw new Error("not a session directory");
  const file = join(dir, OWNER);
  if (!existsSync(file) || !lstatSync(file).isFile()) throw new Error("no owner record");
  const owner = JSON.parse(readFileSync(file, "utf8")) as Owner;
  if (owner.session !== session || owner.ino !== st.ino || owner.dev !== st.dev) throw new Error("owner record does not match");
  const found: Entry[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name), s = lstatSync(p);
      if (p === file) continue;
      if (s.dev !== st.dev || s.uid !== st.uid) throw new Error("contains a mount or a file of another user");
      found.push({ path: relative(dir, p), ino: s.ino, dir: s.isDirectory(), size: s.isFile() ? s.size : 0 });
      if (s.isDirectory()) walk(p);
    }
  };
  walk(dir);
  return { owner, found };
}

/** The session confirms these entries are its own. Returns the list so it can be read before cleaning. */
export function recordTmp(dir: string, session: string): string[] {
  const { owner, found } = inspect(dir, session);
  writeFileSync(join(dir, OWNER + ".new"), JSON.stringify({ ...owner, entries: found }), { mode: 0o600, flag: "wx" });
  renameSync(join(dir, OWNER + ".new"), join(dir, OWNER));
  return found.map((e) => e.path);
}

export function cleanTmp(dir: string, session: string): CleanResult {
  let removed = 0, created = 0, bytes = 0;
  const blocked = (reason: string, unknown?: string[]): CleanResult => ({ created, removed, remaining: created - removed, bytes, status: "CLEANUP_BLOCKED", reason, unknown });
  try {
    const { owner, found } = inspect(dir, session);
    const mine = new Map(owner.entries.map((e) => [e.path, e]));
    created = owner.entries.filter((e) => !e.dir).length;
    const unknown = found.filter((e) => { const m = mine.get(e.path); return !m || m.ino !== e.ino || m.dir !== e.dir; }).map((e) => e.path);
    if (unknown.length) return blocked("unlisted or replaced entries; nothing was deleted", unknown);
    removed = created - found.filter((e) => !e.dir).length; // already gone
    for (const e of found.reverse()) {
      const p = join(dir, e.path), s = lstatSync(p); // identity checked again right before removal
      if (s.ino !== e.ino || s.dev !== owner.dev || realpathSync(dirname(p)) !== dirname(p)) return blocked("changed during cleanup", [e.path]);
      if (e.dir) rmdirSync(p); else { unlinkSync(p); removed++; bytes += e.size; } // a symlink itself is removed, never its target
    }
    unlinkSync(join(dir, OWNER));
    rmdirSync(dir);
  } catch (e) { return blocked((e as Error).message); }
  return { created, removed, remaining: 0, bytes, status: "CLEAN" };
}

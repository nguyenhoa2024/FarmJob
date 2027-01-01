// Session scratch directories under .farmjob-tmp. Cleanup removes only entries that are still
// inside the directory this session created: same inode, same device, no symlink followed.
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

const OWNER = ".owner.json";
export type CleanResult = { created: number; removed: number; remaining: number; bytes: number; status: "CLEAN" | "CLEANUP_BLOCKED"; reason?: string };

export function createTmp(worktree: string, session: string): string {
  const base = join(realpathSync(worktree), ".farmjob-tmp");
  if (!existsSync(base)) mkdirSync(base, { mode: 0o700 });
  const b = lstatSync(base);
  if (!b.isDirectory() || b.dev !== lstatSync(worktree).dev || b.uid !== process.getuid!()) throw new Error("unsafe .farmjob-tmp");
  const dir = mkdtempSync(join(base, "s-"));
  const st = lstatSync(dir);
  writeFileSync(join(dir, OWNER), JSON.stringify({ session, ino: st.ino, dev: st.dev }), { mode: 0o600, flag: "wx" });
  return dir;
}

export function cleanTmp(dir: string, session: string): CleanResult {
  const blocked = (reason: string, r = { created: 0, removed: 0, remaining: -1, bytes: 0 }): CleanResult => ({ ...r, status: "CLEANUP_BLOCKED", reason });
  let st, owner;
  try {
    st = lstatSync(dir);
    if (!st.isDirectory() || basename(dirname(dir)) !== ".farmjob-tmp" || realpathSync(dir) !== dir) return blocked("not a session directory");
    if (!lstatSync(join(dir, OWNER)).isFile()) return blocked("no owner record");
    owner = JSON.parse(readFileSync(join(dir, OWNER), "utf8"));
  } catch { return blocked("no owner record"); }
  if (owner.session !== session || owner.ino !== st.ino || owner.dev !== st.dev) return blocked("owner record does not match");
  const files: string[] = [], dirs: string[] = [];
  let bytes = 0;
  const walk = (d: string): boolean => {
    for (const name of readdirSync(d)) {
      const p = join(d, name), s = lstatSync(p);
      if (s.dev !== st.dev || s.uid !== st.uid) return false;
      if (s.isDirectory()) { dirs.push(p); if (!walk(p)) return false; }
      else if (p !== join(dir, OWNER)) { files.push(p); bytes += s.isFile() ? s.size : 0; }
    }
    return true;
  };
  if (!walk(dir)) return blocked("contains a mount or a file of another user");
  let removed = 0;
  try {
    for (const f of files) { unlinkSync(f); removed++; } // unlink removes a symlink itself, never its target
    for (const d of dirs.reverse()) rmdirSync(d);
    unlinkSync(join(dir, OWNER));
    rmdirSync(dir);
  } catch (e) { return blocked((e as Error).message, { created: files.length, removed, remaining: files.length - removed, bytes: 0 }); }
  return { created: files.length, removed, remaining: 0, bytes, status: "CLEAN" };
}

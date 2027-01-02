// Deletes one build directory of farmjobctl, only when every entry in it is known to come from that build.
// node clean-build.mjs DIR INODE STARTED_SECONDS < NUL-separated list of the files taken from the commit
// An entry belongs to the build when it is ours, on the same disk, created after the build started, and either
// a file of the commit or inside a directory that npm or the website build writes. One other entry keeps everything.
import { lstatSync, readdirSync, readFileSync, rmdirSync, unlinkSync } from "node:fs";
import { basename, join } from "node:path";

const [dir, inode, started] = process.argv.slice(2);
const keep = (why, list = []) => {
  console.error(`CLEANUP_BLOCKED ${dir}: ${why}. Nothing else was deleted.`);
  for (const x of list.slice(0, 20)) console.error(`  ${JSON.stringify(x)}`);
  process.exit(1);
};
const top = lstatSync(dir);
if (!basename(dir).startsWith(".build-") || !top.isDirectory() || String(top.ino) !== inode || top.uid !== process.getuid()) keep("not the directory this build made");
const mounts = readFileSync("/proc/self/mounts", "utf8").split("\n").map((l) => l.split(" ")[1] ?? "");
if (mounts.some((m) => m.startsWith(dir + "/"))) keep("something is mounted inside");

const source = new Set(), parents = new Set();
for (const f of readFileSync(0, "utf8").split("\0").filter(Boolean)) {
  source.add(f);
  for (let i = f.indexOf("/"); i > 0; i = f.indexOf("/", i + 1)) parents.add(f.slice(0, i));
}
const generated = /^(backend\/node_modules|frontend\/node_modules|frontend\/dist|web)(\/|$)/;
const entries = [], unknown = [];
const walk = (rel) => {
  for (const name of readdirSync(join(dir, rel))) {
    const path = rel ? `${rel}/${name}` : name, s = lstatSync(join(dir, path));
    const named = generated.test(path) || (s.isDirectory() ? parents.has(path) : source.has(path) || path === "COMMIT");
    const ours = s.uid === top.uid && s.dev === top.dev && s.birthtimeMs >= Number(started) * 1000 && (s.isFile() || s.isDirectory() || s.isSymbolicLink());
    if (!named || !ours) unknown.push(path);
    if (s.isDirectory() && s.dev === top.dev) walk(path);
    entries.push({ path, ino: s.ino, isDir: s.isDirectory() }); // children before their directory
  }
};
walk("");
if (unknown.length) keep(`${unknown.length} entries were not made by this build`, unknown);
// Only the entries checked above. A file that appears now makes its directory non-empty, so it stays.
try {
  for (const e of entries) {
    const p = join(dir, e.path);
    if (lstatSync(p).ino !== e.ino) throw new Error(`${e.path} was replaced`);
    (e.isDir ? rmdirSync : unlinkSync)(p);
  }
  rmdirSync(dir);
} catch (e) {
  console.error(`CLEANUP_BLOCKED ${dir}: changed during cleanup (${e.message}). The rest was kept.`);
  process.exit(1);
}

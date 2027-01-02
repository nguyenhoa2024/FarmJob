import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync, renameSync, writeSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";

class Unowned extends Error {}
const limit = 10 * 1024 * 1024;
const flags = constants.O_NOFOLLOW | constants.O_NONBLOCK;
function marker(fd: number, ticket: string) {
  const s = fstatSync(fd, { bigint: true });
  if (!s.isFile() || s.nlink !== 1n || s.uid !== BigInt(process.getuid!())) throw Error("Unsafe log");
  return Buffer.from(`FarmJob coordinator ${basename(ticket)} ${s.dev}:${s.ino}:${s.birthtimeNs}\n`);
}

function inspect(path: string, ticket: string) {
  const s = lstatSync(path, { throwIfNoEntry: false });
  const sidecar = path + ".owner";
  const owner = lstatSync(sidecar, { throwIfNoEntry: false });
  if (!s && !owner) return;
  if (s?.isSymbolicLink() || owner?.isSymbolicLink()) throw Error("Unsafe log");
  if (!s?.isFile() || !owner?.isFile() || owner.nlink !== 1 || owner.uid !== process.getuid!())
    throw new Unowned("Missing ownership record");
  const fd = openSync(path, flags | constants.O_RDWR | constants.O_APPEND);
  try {
    const expected = marker(fd, ticket);
    const actual = Buffer.alloc(expected.length);
    const proof = openSync(sidecar, flags | constants.O_RDONLY);
    try {
      if (fstatSync(proof).size !== expected.length ||
          readSync(proof, actual, 0, actual.length, 0) !== actual.length || !actual.equals(expected))
        throw new Unowned("Foreign log");
    } finally { closeSync(proof); }
    return fd;
  } catch (error) { closeSync(fd); throw error; }
}

export function openLog(file: string) {
  const path = resolve(file);
  if (realpathSync(dirname(path)) !== dirname(path)) throw Error("Unsafe log directory");
  const current = inspect(path, path);
  if (current !== undefined) {
    if (fstatSync(current).size <= limit) return current;
    closeSync(current);
    // Preflight every destination before moving any history.
    const slots = [path, path + ".1", path + ".2", path + ".3"];
    const used = slots.map(slot => {
      const fd = inspect(slot, path);
      if (fd === undefined) return false;
      closeSync(fd);
      return true;
    });
    for (let i = 2; i >= 0; i--) if (used[i]) {
      renameSync(slots[i]!, slots[i + 1]!);
      renameSync(slots[i] + ".owner", slots[i + 1] + ".owner");
    }
  }
  const fd = openSync(path, flags | constants.O_CREAT | constants.O_EXCL | constants.O_APPEND | constants.O_RDWR, 0o600);
  try {
    const proof = openSync(path + ".owner", flags | constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600);
    try { writeSync(proof, marker(fd, path)); } finally { closeSync(proof); }
    return fd;
  }
  catch (error) { closeSync(fd); throw error; }
}

// Leave legacy and unrelated files in place. Reuse the first available managed sibling.
export function openWorkerLog(file: string) {
  for (let i = 0; ; i++) {
    const candidate = i === 0 ? file : file + ".coordinator-" + i;
    try { return openLog(candidate); }
    catch (error) { if (!(error instanceof Unowned)) throw error; }
  }
}

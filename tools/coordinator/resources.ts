// Resource gate: warn at 80%, block new heavy work at 90%, resume only after two samples under 80% taken 60 s apart.
import { readFileSync, statfsSync } from "node:fs";

export type Usage = { mem: number; disk: number };
export function readUsage(path: string): Usage {
  const m = Object.fromEntries([...readFileSync("/proc/meminfo", "utf8").matchAll(/^(\w+):\s+(\d+)/gm)].map((x) => [x[1], Number(x[2])]));
  const d = statfsSync(path);
  const used = d.blocks - d.bfree;
  return { mem: 100 * (1 - m.MemAvailable! / m.MemTotal!), disk: (100 * used) / (used + d.bavail) };
}
export class Gate {
  held: boolean;
  good: number | null;
  constructor(held = false, good: number | null = null) { this.held = held; this.good = good; }
  /** Feed one sample; returns whether a new heavy build may start and whether to warn. */
  sample(u: Usage, now: number): { allowed: boolean; warn: boolean } {
    const top = Math.max(u.mem, u.disk);
    if (!Number.isFinite(top)) return { allowed: false, warn: true };
    if (top >= 90) { this.held = true; this.good = null; }
    else if (top >= 80) this.good = null;
    else if (this.held) {
      if (this.good === null) this.good = now;
      else if (now - this.good >= 60_000) { this.held = false; this.good = null; }
    }
    return { allowed: !this.held, warn: top >= 80 };
  }
}

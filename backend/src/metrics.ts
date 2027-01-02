import { readFileSync, statfsSync } from 'node:fs'
import { loadavg } from 'node:os'
function ticks() {
  const fields = readFileSync('/proc/stat', 'utf8').split('\n')[0].split(/\s+/).slice(1, 9).map(Number)
  return { total: fields.reduce((a, b) => a + b), idle: fields[3] + fields[4] }
}
export function sampler(path: string) {
  let previous = ticks()
  return () => {
    const current = ticks()
    const cpu_percent = current.total === previous.total ? 0 : Math.max(0, 100 * (1 - (current.idle - previous.idle) / Math.max(1, current.total - previous.total)))
    previous = current
    const mem = Object.fromEntries([...readFileSync('/proc/meminfo', 'utf8').matchAll(/^(\w+):\s+(\d+)/gm)].map(m => [m[1], Number(m[2]) / 1024]))
    const disk = statfsSync(path)
    return { cpu_percent, load1: loadavg()[0], mem_used_mb: Math.round(mem.MemTotal - mem.MemAvailable), mem_total_mb: Math.round(mem.MemTotal), swap_used_mb: Math.round(mem.SwapTotal - mem.SwapFree), disk_used_gb: (disk.blocks - disk.bfree) * disk.bsize / 2 ** 30, disk_total_gb: disk.blocks * disk.bsize / 2 ** 30 }
  }
}

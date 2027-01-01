export function compareDotVersions(a: string, b: string): number {
  const partsA = a.split('.').map((p) => Number.parseInt(p, 10) || 0);
  const partsB = b.split('.').map((p) => Number.parseInt(p, 10) || 0);
  const len = Math.max(partsA.length, partsB.length);
  for (let i = 0; i < len; i++) {
    const va = partsA[i] ?? 0;
    const vb = partsB[i] ?? 0;
    if (va < vb) return -1;
    if (va > vb) return 1;
  }
  return 0;
}

export function isVersionOutdated(
  appVersion: string | null | undefined,
  minAppVersion: string | null | undefined,
): boolean {
  if (!appVersion || !minAppVersion) return false;
  return compareDotVersions(appVersion, minAppVersion) < 0;
}

export function formatBattery(level: number | null | undefined): string {
  if (level === null || level === undefined || Number.isNaN(level)) return '—';
  const pct = level <= 1 ? Math.round(level * 100) : Math.round(level);
  return `${Math.max(0, Math.min(100, pct))}%`;
}

export function batteryToPercent(level: number | null | undefined): number | null {
  if (level === null || level === undefined || Number.isNaN(level)) return null;
  const pct = level <= 1 ? level * 100 : level;
  return Math.max(0, Math.min(100, Math.round(pct * 10) / 10));
}

export function formatDiskMb(mb: number | null | undefined): string {
  if (mb === null || mb === undefined || Number.isNaN(mb)) return '—';
  if (mb >= 1024) {
    return `${(mb / 1024).toFixed(1)} GB`;
  }
  return `${Math.round(mb)} MB`;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) {
    return '—';
  }
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(2)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

export function clampPercent(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(100, val));
}

import type { Alert, SseBatchPatch } from '../types/api.ts';

export interface AlertReconcileResult {
  nextOpenIds: Set<string>;
  nextCount: number;
  newlyOpened: Alert[];
}

export function reconcileAlertBatch(
  prevOpenIds: ReadonlySet<string>,
  prevCount: number,
  patch: Pick<SseBatchPatch, 'alerts' | 'overview'>,
): AlertReconcileResult {
  const nextOpenIds = new Set(prevOpenIds);
  const newlyOpened: Alert[] = [];
  let delta = 0;

  for (const alert of patch.alerts.values()) {
    if (alert.state === 'OPEN') {
      if (!nextOpenIds.has(alert.id)) {
        nextOpenIds.add(alert.id);
        delta += 1;
        newlyOpened.push(alert);
      }
    } else if (nextOpenIds.has(alert.id)) {
      nextOpenIds.delete(alert.id);
      delta -= 1;
    }
  }

  const nextCount =
    patch.overview !== null
      ? Math.max(0, patch.overview.alerts_open)
      : Math.max(0, prevCount + delta);

  return { nextOpenIds, nextCount, newlyOpened };
}

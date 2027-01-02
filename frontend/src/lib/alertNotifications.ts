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

/** What happened while a list of open alerts was on its way: alert id → still open, and whether the server sent a total. */
export interface AlertsSince {
  open: Map<string, boolean>;
  gotTotal: boolean;
}

/** The list may be older than the live events that arrived since it was asked for, so those are applied on top. */
export function applyOpenAlertList(
  list: { items: readonly Pick<Alert, 'id'>[]; total: number },
  since: AlertsSince,
  shown: number, // the count on screen: the server's total with everything after it, once there was one
): { ids: Set<string>; count: number } {
  const ids = new Set(list.items.map((a) => a.id));
  let count = list.total;
  for (const [id, open] of since.open) {
    if (open && !ids.has(id)) {
      ids.add(id);
      count += 1;
    } else if (!open && ids.delete(id)) {
      count -= 1;
    }
  }
  return { ids, count: Math.max(0, since.gotTotal ? shown : count) };
}

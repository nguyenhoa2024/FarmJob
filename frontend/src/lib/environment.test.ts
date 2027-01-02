import { afterEach, describe, expect, it } from 'vitest';
import {
  ENVIRONMENT_STORAGE_KEY,
  formatDocumentTitle,
  getStoredEnvironment,
  persistEnvironment,
  resolveEnvironment,
} from './environment.ts';
import { applyOpenAlertList, reconcileAlertBatch } from './alertNotifications.ts';
import { parseWhole } from './numbers.ts';
import type { Alert, Overview } from '../types/api.ts';

function makeAlert(overrides: Partial<Alert> = {}): Alert {
  return {
    id: 'alt-1',
    type: 'HOST_CPU',
    state: 'OPEN',
    severity: 'critical',
    device_id: null,
    device_name: null,
    value: 95,
    opened_at: '2027-01-02T00:00:00.000Z',
    acked_at: null,
    acked_by: null,
    resolved_at: null,
    ...overrides,
  };
}

describe('environment indicator helpers', () => {
  afterEach(() => {
    delete (globalThis as { window?: unknown }).window;
  });

  it('defaults missing or unknown values to production and recognizes staging', () => {
    expect(resolveEnvironment(undefined)).toBe('production');
    expect(resolveEnvironment(null)).toBe('production');
    expect(resolveEnvironment('')).toBe('production');
    expect(resolveEnvironment('production')).toBe('production');
    expect(resolveEnvironment('dev')).toBe('production');
    expect(resolveEnvironment('staging')).toBe('staging');
  });

  it('prefixes document.title only on staging in VI and EN', () => {
    expect(formatDocumentTitle('FarmJob Console', 'production', 'Test data')).toBe(
      'FarmJob Console',
    );
    expect(formatDocumentTitle('FarmJob Console', 'staging', 'Test data')).toBe(
      '[Test data] FarmJob Console',
    );
    expect(
      formatDocumentTitle('FarmJob Console', 'staging', 'Dữ liệu thử nghiệm'),
    ).toBe('[Dữ liệu thử nghiệm] FarmJob Console');
  });

  it('persists staging across sign-out and clears when returning to production', () => {
    const store = new Map<string, string>();
    (globalThis as unknown as { window: unknown }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
    };

    expect(getStoredEnvironment()).toBe('production');

    persistEnvironment('staging');
    expect(store.get(ENVIRONMENT_STORAGE_KEY)).toBe('staging');
    expect(getStoredEnvironment()).toBe('staging');

    persistEnvironment('production');
    expect(store.has(ENVIRONMENT_STORAGE_KEY)).toBe(false);
    expect(getStoredEnvironment()).toBe('production');
  });
});

describe('in-app alert notifications reconciliation', () => {
  it('detects newly opened alerts, deduplicates repeats, and decrements on ack/resolve', () => {
    const existing = new Set<string>(['alt-old']);
    const fresh = makeAlert({ id: 'alt-new', state: 'OPEN' });
    const repeat = makeAlert({ id: 'alt-old', state: 'OPEN' });

    const r1 = reconcileAlertBatch(existing, 1, {
      alerts: new Map([
        [fresh.id, fresh],
        [repeat.id, repeat],
      ]),
      overview: null,
    });
    expect(r1.nextCount).toBe(2);
    expect(r1.newlyOpened.map((a) => a.id)).toEqual(['alt-new']);
    expect(r1.nextOpenIds.has('alt-new')).toBe(true);

    const acked = makeAlert({ id: 'alt-new', state: 'ACKED' });
    const r2 = reconcileAlertBatch(r1.nextOpenIds, r1.nextCount, {
      alerts: new Map([[acked.id, acked]]),
      overview: null,
    });
    expect(r2.nextCount).toBe(1);
    expect(r2.newlyOpened).toEqual([]);
    expect(r2.nextOpenIds.has('alt-new')).toBe(false);

    const overview: Overview = {
      devices: null,
      alerts_open: 5,
      versions: [],
      events_24h: [],
      metrics: null,
      accounts: { total: 0, authorized: 0, pending: 0, expired: 0, revoked: 0 },
      pages: { total: 0, authorized: 0, pending: 0, expired: 0, revoked: 0 },
      sync_failed_24h: 0,
    };
    const r3 = reconcileAlertBatch(r2.nextOpenIds, r2.nextCount, {
      alerts: new Map(),
      overview,
    });
    expect(r3.nextCount).toBe(5);
  });
});

describe('list of open alerts that was overtaken by live events', () => {
  const list = { items: [{ id: 'a' }, { id: 'b' }], total: 2 };
  it('keeps an alert that opened and drops one that closed meanwhile', () => {
    const r = applyOpenAlertList(list, { open: new Map([['c', true], ['a', false]]), gotTotal: false }, 0);
    expect([[...r.ids].sort(), r.count]).toEqual([['b', 'c'], 2]);
  });
  it('changes nothing when the list already has them', () => {
    const r = applyOpenAlertList(list, { open: new Map([['b', true], ['x', false]]), gotTotal: false }, 0);
    expect([[...r.ids].sort(), r.count]).toEqual([['a', 'b'], 2]);
  });
  it('prefers the total that came later', () => {
    expect(applyOpenAlertList({ items: list.items, total: 140 }, { open: new Map(), gotTotal: true }, 141).count).toBe(141);
  });
  it('total of 5, then one opens, then the old list: 6', () => {
    const five = ['a', 'b', 'c', 'd', 'e'];
    const overview = { alerts_open: 5 } as Overview;
    const one = reconcileAlertBatch(new Set(), 0, { alerts: new Map(), overview });
    const two = reconcileAlertBatch(one.nextOpenIds, one.nextCount, { alerts: new Map([['f', makeAlert({ id: 'f' })]]), overview: null });
    const r = applyOpenAlertList({ items: five.map((id) => ({ id })), total: 5 }, { open: new Map([['f', true]]), gotTotal: true }, two.nextCount);
    expect([r.ids.size, r.count]).toEqual([6, 6]);
  });
});

describe('parseWhole', () => {
  it('never shortens what was typed', () => {
    expect(['100', ' 7 ', '10e1', '1.5', '-9', '', '12abc', '6', '731'].map((v) => parseWhole(v, 7, 730))).toEqual(
      [100, 7, null, null, null, null, null, null, null],
    );
  });
});

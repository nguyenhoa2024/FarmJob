import { describe, expect, it } from 'vitest';
import { ApiClient, ApiError } from './api.ts';
import { SseClient, computeBackoffDelay, type EventSourceLike } from './sse.ts';
import type { SseBatchPatch, SseConnectionState } from '../types/api.ts';

describe('ApiClient CSRF, headers, and 401 handling', () => {
  it('attaches x-csrf-token on non-GET requests and omits Content-Type on bodyless POST', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    let unauthorizedCount = 0;

    const client = new ApiClient({
      baseUrl: '/api/v1',
      onUnauthorized: () => {
        unauthorizedCount += 1;
      },
      fetchFn: async (input, init) => {
        const url = String(input);
        calls.push({ url, init });
        if (url.endsWith('/auth/login')) {
          return new Response(
            JSON.stringify({
              user: {
                id: 'u1',
                username: 'admin',
                role: 'admin',
                disabled: false,
                created_at: '2027-01-02T00:00:00.000Z',
                last_login_at: null,
              },
              csrf_token: 'csrf-tok-999',
              expires_at: '2027-01-02T08:00:00.000Z',
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/devices/dev-01/approve')) {
          return new Response(JSON.stringify({ id: 'dev-01' }), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            error: {
              code: 'UNAUTHORIZED',
              message: 'Expired',
              request_id: 'req-401',
            },
          }),
          { status: 401 },
        );
      },
    });

    await client.login('admin', 'secret');
    expect(client.getCsrfToken()).toBe('csrf-tok-999');

    await client.approveDevice('dev-01');
    const approveHeaders = calls[1]!.init?.headers as Record<string, string>;
    expect(approveHeaders['x-csrf-token']).toBe('csrf-tok-999');
    expect(approveHeaders['Content-Type']).toBeUndefined();

    await expect(client.getOverview()).rejects.toBeInstanceOf(ApiError);
    expect(unauthorizedCount).toBe(1);
    expect(client.getCsrfToken()).toBeNull();
  });
});

class FakeTimerQueue {
  private seq = 1;
  private tasks = new Map<number, { due: number; fn: () => void }>();
  now = 0;

  setTimer = (fn: () => void, ms: number): number => {
    const id = this.seq++;
    this.tasks.set(id, { due: this.now + ms, fn });
    return id;
  };

  clearTimer = (handle: unknown): void => {
    this.tasks.delete(handle as number);
  };

  advanceBy(ms: number): void {
    const target = this.now + ms;
    while (true) {
      let nextId: number | null = null;
      let nextDue = Infinity;
      for (const [id, item] of this.tasks.entries()) {
        if (item.due <= target && item.due < nextDue) {
          nextDue = item.due;
          nextId = id;
        }
      }
      if (nextId === null) break;
      const task = this.tasks.get(nextId)!;
      this.tasks.delete(nextId);
      this.now = task.due;
      task.fn();
    }
    this.now = target;
  }
}

class FakeEventSource implements EventSourceLike {
  onopen: ((ev: Event) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  closed = false;
  private listeners = new Map<string, Array<(ev: MessageEvent) => void>>();

  addEventListener(type: string, listener: (ev: MessageEvent) => void): void {
    const arr = this.listeners.get(type) ?? [];
    arr.push(listener);
    this.listeners.set(type, arr);
  }

  emitNamed(type: string, data: unknown): void {
    const arr = this.listeners.get(type) ?? [];
    const ev = { data: JSON.stringify(data) } as MessageEvent;
    for (const fn of arr) fn(ev);
  }

  close(): void {
    this.closed = true;
  }
}

describe('SseClient reconnect backoff and burst throttling (fake clock)', () => {
  it('throttles bursts into a single batch and refetches after reconnect', () => {
    const clock = new FakeTimerQueue();
    const sources: FakeEventSource[] = [];
    const states: SseConnectionState[] = [];
    const batches: SseBatchPatch[] = [];
    let reconnectCount = 0;

    const client = new SseClient({
      throttleMs: 150,
      baseBackoffMs: 500,
      maxBackoffMs: 4000,
      random: () => 0,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      createEventSource: () => {
        const es = new FakeEventSource();
        sources.push(es);
        return es;
      },
      onStateChange: (s) => states.push(s),
      onBatch: (b) => batches.push(b),
      onReconnected: () => {
        reconnectCount += 1;
      },
    });

    client.start();
    expect(states).toEqual(['connecting']);
    expect(sources).toHaveLength(1);

    sources[0]!.onopen?.(new Event('open'));
    expect(client.getState()).toBe('connected');
    expect(reconnectCount).toBe(0); // First connect is not a reconnect

    // Emit a burst of 10 rapid device updates within 150ms
    for (let i = 0; i < 10; i++) {
      sources[0]!.emitNamed('device.updated', {
        id: 'dev-01',
        name: `Name-${i}`,
      });
    }
    expect(batches).toHaveLength(0);
    clock.advanceBy(150);
    expect(batches).toHaveLength(1);
    expect(batches[0]!.devices.get('dev-01')?.name).toBe('Name-9');

    // Simulate disconnect -> backoff 500ms -> fail -> backoff 1000ms -> reconnect!
    sources[0]!.onerror?.(new Event('error'));
    expect(client.getState()).toBe('reconnecting');

    clock.advanceBy(499);
    expect(sources).toHaveLength(1);
    clock.advanceBy(1);
    expect(sources).toHaveLength(2);

    // Fail second attempt -> next backoff should be 1000ms
    sources[1]!.onerror?.(new Event('error'));
    clock.advanceBy(999);
    expect(sources).toHaveLength(2);
    clock.advanceBy(1);
    expect(sources).toHaveLength(3);

    // Succeed reconnect -> must trigger onReconnected
    sources[2]!.onopen?.(new Event('open'));
    expect(client.getState()).toBe('connected');
    expect(reconnectCount).toBe(1);

    expect(computeBackoffDelay(0, 500, 15_000, 0)).toBe(500);
    expect(computeBackoffDelay(3, 500, 15_000, 0)).toBe(4000);
    client.stop();
    expect(client.getState()).toBe('disconnected');
  });
});

import { describe, expect, it } from 'vitest';
import { ApiClient, ApiError } from './api.ts';
import { SseClient, computeBackoffDelay } from './sse.ts';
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

/** One open stream of a fake server. */
class FakeStream {
  private ctrl!: ReadableStreamDefaultController<Uint8Array>;
  readonly response: Response;
  constructor() {
    const body = new ReadableStream<Uint8Array>({ start: (c) => { this.ctrl = c; } });
    this.response = new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  }
  send(text: string): void {
    this.ctrl.enqueue(new TextEncoder().encode(text));
  }
  drop(): void {
    this.ctrl.close();
  }
}

/** Lets pending promises and stream reads finish. The client itself runs on the fake clock. */
const settle = () => new Promise<void>((r) => setTimeout(r, 5));

function setup(answer: (n: number) => Response | Error) {
  const clock = new FakeTimerQueue();
  const states: SseConnectionState[] = [];
  const batches: SseBatchPatch[] = [];
  const count = { requests: 0, reconnected: 0, polls: 0, unauthorized: 0 };
  const client = new SseClient({
    throttleMs: 150,
    baseBackoffMs: 500,
    maxBackoffMs: 4000,
    rateLimitBaseMs: 15_000,
    fallbackPollMs: 12_000,
    random: () => 0,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    fetchFn: async () => {
      const a = answer(count.requests++);
      if (a instanceof Error) throw a;
      return a;
    },
    onStateChange: (s) => states.push(s),
    onBatch: (b) => batches.push(b),
    onReconnected: () => { count.reconnected += 1; },
    onFallbackPoll: () => { count.polls += 1; },
    onUnauthorized: () => { count.unauthorized += 1; },
  });
  return { clock, states, batches, count, client };
}

describe('SseClient (fake clock)', () => {
  it('throttles bursts, survives split frames, backs off and refetches after reconnect', async () => {
    const first = new FakeStream();
    const last = new FakeStream();
    const { clock, states, batches, count, client } = setup((n) => (n === 0 ? first.response : n === 1 ? new Error('down') : last.response));
    client.start();
    expect(states).toEqual(['connecting']);
    await settle();
    expect(client.getState()).toBe('connected');
    expect(count.reconnected).toBe(0);

    for (let i = 0; i < 10; i++) {
      const frame = `event: device.updated\ndata: {"id":"dev-01","name":"Name-${i}"}\n\n`;
      first.send(frame.slice(0, 20));
      first.send(frame.slice(20));
    }
    await settle();
    expect(batches).toHaveLength(0);
    clock.advanceBy(150);
    expect(batches).toHaveLength(1);
    expect(batches[0]!.devices.get('dev-01')?.name).toBe('Name-9');

    first.drop();
    await settle();
    expect(client.getState()).toBe('reconnecting');
    clock.advanceBy(499);
    expect(count.requests).toBe(1);
    clock.advanceBy(1);
    await settle();
    expect(count.requests).toBe(2); // failed: the next wait is twice as long
    clock.advanceBy(999);
    expect(count.requests).toBe(2);
    clock.advanceBy(1);
    await settle();
    expect(client.getState()).toBe('connected');
    expect(count.reconnected).toBe(1);

    client.stop();
    expect(client.getState()).toBe('disconnected');
    expect(computeBackoffDelay(3, 500, 15_000, 0)).toBe(4000);
  });

  it('answers 429 with a slow retry and normal refetching, never a fast loop', async () => {
    const open = new FakeStream();
    const { clock, count, client } = setup((n) => (n === 0 ? new Response('', { status: 429, headers: { 'retry-after': '20' } }) : open.response));
    client.start();
    await settle();
    expect(client.getState()).toBe('rate_limited');
    clock.advanceBy(19_999);
    await settle();
    expect(count.requests).toBe(1);
    expect(count.polls).toBe(1);
    clock.advanceBy(1);
    await settle();
    expect(client.getState()).toBe('connected');
    expect(count.reconnected).toBe(1); // first success after a refusal: the page may be out of date
    client.stop();
  });

  it('stops for good on 401', async () => {
    const { clock, count, client } = setup(() => new Response('', { status: 401 }));
    client.start();
    await settle();
    clock.advanceBy(60_000);
    await settle();
    expect(count).toMatchObject({ requests: 1, unauthorized: 1 });
    client.stop();
  });

  it('batches and deduplicates data.changed kinds and ignores unknown kinds', async () => {
    const stream = new FakeStream();
    const { clock, batches, client } = setup(() => stream.response);
    client.start();
    await settle();

    stream.send('event: data.changed\ndata: {"kinds":["accounts","unknown_kind"]}\n\n');
    stream.send('event: data.changed\ndata: {"kinds":["accounts","pages","sync"]}\n\n');
    await settle();
    expect(batches).toHaveLength(0);
    clock.advanceBy(150);
    expect(batches).toHaveLength(1);
    expect(Array.from(batches[0]!.dataChanges).sort()).toEqual(['accounts', 'pages', 'sync']);
    client.stop();
  });
});

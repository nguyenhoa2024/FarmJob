import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SharedSse, type ChannelLike, type SharedSseEnv } from './sharedSse.ts';

type Hold = () => Promise<void> | undefined;

function lock() {
  type Waiter = { grant: () => void };
  let holder: { lost: (e: Error) => void } | null = null;
  const queue: Waiter[] = [];
  const next = () => {
    if (!holder) queue.shift()?.grant();
  };
  return (opts: LockOptions, fn: Hold) =>
    new Promise<void>((resolve, reject) => {
      const grant = () => {
        const me = { lost: reject };
        holder = me;
        void Promise.resolve(fn()).then(() => {
          if (holder !== me) return;
          holder = null;
          resolve();
          next();
        });
      };
      if (opts.steal) {
        holder?.lost(new Error('AbortError'));
        grant();
        return;
      }
      const w: Waiter = { grant };
      opts.signal?.addEventListener('abort', () => {
        const i = queue.indexOf(w);
        if (i >= 0) queue.splice(i, 1);
        reject(new Error('AbortError'));
      });
      queue.push(w);
      queueMicrotask(next);
    });
}

/** Web Locks and BroadcastChannel as the browser specifies them. */
function browser() {
  const locks = new Map<string, ReturnType<typeof lock>>();
  const request = (name: string, opts: LockOptions, fn: Hold) => {
    if (!locks.has(name)) locks.set(name, lock());
    return locks.get(name)!(opts, fn);
  };
  const channels = new Map<string, Set<ChannelLike & { deaf?: boolean }>>();
  const openChannel = (name: string) => {
    const all = channels.get(name) ?? new Set();
    channels.set(name, all);
    const me: ChannelLike & { deaf?: boolean } = {
      onmessage: null,
      postMessage: (data) => {
        if (!me.deaf) for (const c of all) if (c !== me && !c.deaf) queueMicrotask(() => c.onmessage?.({ data } as MessageEvent));
      },
      close: () => void all.delete(me),
    };
    all.add(me);
    return me;
  };
  const env = (visible = true, onOpen?: (c: ChannelLike & { deaf?: boolean }) => void): SharedSseEnv => ({
    locks: { request } as unknown as SharedSseEnv['locks'],
    openChannel: (n) => {
      const c = openChannel(n);
      onOpen?.(c);
      return c;
    },
    isVisible: () => visible,
    onVisible: () => () => {},
    answerMs: 3000,
    silenceMs: 40_000,
  });
  return { env };
}

/** A server that counts open streams and can push events. */
function server() {
  const open = new Set<ReadableStreamDefaultController<Uint8Array>>();
  let total = 0;
  const fetchFn = (async (_url: string, init: RequestInit) => {
    total += 1;
    let ctrl!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({
      start: (c) => {
        ctrl = c;
        open.add(c);
      },
    });
    init.signal?.addEventListener('abort', () => {
      if (open.delete(ctrl)) ctrl.error(new Error('aborted'));
    });
    return new Response(body, { status: 200 });
  }) as unknown as typeof fetch;
  const push = (id: number) => {
    const text = `event: activity.created\ndata: ${JSON.stringify({ id, action: 'x' })}\n\n`;
    for (const c of open) c.enqueue(new TextEncoder().encode(text));
  };
  const pushDataChanged = (kinds: string[]) => {
    const text = `event: data.changed\ndata: ${JSON.stringify({ kinds })}\n\n`;
    for (const c of open) c.enqueue(new TextEncoder().encode(text));
  };
  const drop = () => {
    for (const c of open) c.close();
    open.clear();
  };
  return { fetchFn, push, pushDataChanged, drop, count: () => open.size, total: () => total };
}

describe('SharedSse', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const settle = (ms = 400) => vi.advanceTimersByTimeAsync(ms);

  function tabs(n: number, key = 's', b = browser(), srv = server()) {
    const list = Array.from({ length: n }, () => {
      const seen: number[] = [];
      const changed: string[] = [];
      const tab = { seen, changed, state: '', reloads: 0, drops: 0, channel: null as (ChannelLike & { deaf?: boolean }) | null, sse: null as unknown as SharedSse };
      tab.sse = new SharedSse(
        key,
        {
          fetchFn: srv.fetchFn,
          random: () => 0,
          onStateChange: (s) => (tab.state = s),
          onBatch: (p) => {
            seen.push(...p.activities.map((a) => a.id));
            changed.push(...Array.from(p.dataChanges));
          },
          onReconnected: () => (tab.reloads += 1),
          onStreamError: () => (tab.drops += 1),
        },
        b.env(true, (c) => (tab.channel = c)),
      );
      return tab;
    });
    return { list, srv, b };
  }

  it('opens one stream for eight tabs and every tab gets each event once', async () => {
    const { list, srv } = tabs(8);
    for (const t of list) t.sse.start();
    await settle();
    expect(srv.count()).toBe(1);
    expect(list.map((t) => t.state)).toEqual(Array(8).fill('connected'));
    srv.push(1);
    srv.push(2);
    await settle();
    expect(list.map((t) => t.seen)).toEqual(Array(8).fill([1, 2]));
    expect(srv.total()).toBe(1);
    expect(list[0]!.reloads).toBe(0);
    for (const t of list) t.sse.stop();
    await settle();
    expect(srv.count()).toBe(0);
  });

  it('moves the stream when its tab closes, and the others reload what they may have missed', async () => {
    const { list, srv } = tabs(3);
    for (const t of list) t.sse.start();
    await settle();
    const before = list.map((t) => t.reloads);
    list[0]!.sse.stop();
    await settle();
    expect(srv.count()).toBe(1);
    expect(list.slice(1).map((t) => t.state)).toEqual(['connected', 'connected']);
    expect(list.slice(1).every((t, i) => t.reloads > before[i + 1]!)).toBe(true);
    srv.push(3);
    await settle();
    expect(list.map((t) => t.seen)).toEqual([[], [3], [3]]);
  });

  it('tells every tab about a lost connection and its return', async () => {
    const { list, srv } = tabs(3);
    for (const t of list) t.sse.start();
    await settle();
    srv.drop();
    await settle(100);
    expect(list.map((t) => t.state)).toEqual(Array(3).fill('reconnecting'));
    expect(list.map((t) => t.drops)).toEqual([1, 1, 1]);
    await settle(1000);
    expect(list.map((t) => t.state)).toEqual(Array(3).fill('connected'));
    expect(list.every((t) => t.reloads > 0)).toBe(true);
  });

  it('takes over from a suspended tab, which steps back when it wakes up', async () => {
    const { list, srv } = tabs(2);
    for (const t of list) t.sse.start();
    await settle();
    list[0]!.channel!.deaf = true;
    await settle(60_000);
    expect(list[1]!.state).toBe('connected');
    list[0]!.channel!.deaf = false;
    await settle(5000);
    expect(srv.count()).toBe(1);
    srv.push(4);
    await settle();
    expect(list.map((t) => t.seen)).toEqual([[4], [4]]);
  });

  it('reconnects when the connection stays open but goes silent', async () => {
    const { list, srv } = tabs(2);
    for (const t of list) t.sse.start();
    await settle();
    await settle(55_000); // a dead connection: nothing arrives, nothing closes
    expect(srv.total()).toBe(2);
    expect(srv.count()).toBe(1);
    expect(list.map((t) => t.state)).toEqual(['connected', 'connected']);
    expect(list.every((t) => t.reloads > 0)).toBe(true);
    expect(list.map((t) => t.drops)).toEqual([1, 1]); // one failure, handled once
  });

  it('keeps sessions apart', async () => {
    const b = browser();
    const one = tabs(1, 'one', b);
    const two = tabs(1, 'two', b);
    one.list[0]!.sse.start();
    two.list[0]!.sse.start();
    await settle();
    one.srv.push(5);
    await settle();
    expect(one.list[0]!.seen).toEqual([5]);
    expect(two.list[0]!.seen).toEqual([]);
  });

  it('opens its own stream where Web Locks are missing', async () => {
    const srv = server();
    const env = { ...browser().env(), locks: undefined };
    const a = new SharedSse('s', { fetchFn: srv.fetchFn }, env);
    const c = new SharedSse('s', { fetchFn: srv.fetchFn }, env);
    a.start();
    c.start();
    await settle();
    expect(srv.count()).toBe(2);
    a.stop();
    c.stop();
  });

  it('relays data.changed events across all tabs', async () => {
    const { list, srv } = tabs(3);
    for (const t of list) t.sse.start();
    await settle();
    srv.pushDataChanged(['accounts', 'pages']);
    await settle();
    for (const t of list) {
      expect(t.changed.sort()).toEqual(['accounts', 'pages']);
    }
    for (const t of list) t.sse.stop();
  });
});

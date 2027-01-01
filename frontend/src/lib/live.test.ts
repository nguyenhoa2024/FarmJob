import { describe, expect, it } from 'vitest';
import { LiveLoader } from './live.ts';

const settle = () => new Promise<void>((r) => setTimeout(r, 0));

function setup() {
  const waiting: Array<{ signal: AbortSignal; ok: (v: string) => void; fail: (e: unknown) => void }> = [];
  const shown: string[] = [];
  const errors: unknown[] = [];
  const loading: boolean[] = [];
  let timers: Array<() => void> = [];
  const loader = new LiveLoader<string>({
    fetch: (signal) => new Promise((ok, fail) => { waiting.push({ signal, ok, fail }); }),
    apply: (v) => shown.push(v),
    onLoading: (v) => loading.push(v),
    onError: (e) => { if (e) errors.push(e); },
    setTimer: (fn) => { timers.push(fn); return fn; },
    clearTimer: (h) => { timers = timers.filter((f) => f !== h); },
  });
  const tick = () => { const due = timers; timers = []; due.forEach((f) => f()); };
  return { loader, waiting, shown, errors, loading, tick, timers: () => timers.length };
}

describe('LiveLoader', () => {
  it('ignores an older answer or error that arrives after a newer request', async () => {
    const s = setup();
    void s.loader.load();
    void s.loader.load(true);
    expect(s.waiting[0]!.signal.aborted).toBe(true);
    s.waiting[1]!.ok('new');
    await settle();
    s.waiting[0]!.ok('old');
    await settle();
    expect(s.shown).toEqual(['new']);
    expect(s.errors).toEqual([]);
    expect(s.loading.at(-1)).toBe(false);
  });

  it('turns a burst into one request and asks again when events arrive during a request', async () => {
    const s = setup();
    for (let i = 0; i < 50; i++) s.loader.soon(1000);
    s.tick();
    expect(s.waiting).toHaveLength(1);
    s.loader.soon(1000);
    s.tick();
    expect(s.waiting).toHaveLength(1); // still one at a time
    s.waiting[0]!.ok('a');
    await settle();
    s.tick();
    expect(s.waiting).toHaveLength(2);
    s.waiting[1]!.ok('b');
    await settle();
    expect(s.shown).toEqual(['a', 'b']);
    expect(s.timers()).toBe(0);
  });

  it('lets a slow answer arrive while it is polled', async () => {
    const s = setup();
    void s.loader.load();
    for (let i = 0; i < 8; i++) { s.loader.soon(0); s.tick(); }
    expect(s.waiting).toHaveLength(1);
    expect(s.waiting[0]!.signal.aborted).toBe(false);
    s.waiting[0]!.ok('slow');
    await settle();
    expect(s.shown).toEqual(['slow']);
  });

  it('writes nothing after stop', async () => {
    const s = setup();
    void s.loader.load();
    s.loader.soon(10);
    s.loader.stop();
    s.waiting[0]!.ok('late');
    await settle();
    expect(s.timers()).toBe(0);
    expect(s.shown).toEqual([]);
    s.loader.soon(1);
    void s.loader.load();
    expect(s.waiting).toHaveLength(1);
  });
});

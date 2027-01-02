/**
 * Loads one view of server data and keeps it current.
 * Only the newest request may write. Pushed events do not edit lists: they ask for a fresh copy, at most one
 * request at a time, so filters, order, pages and totals are always what the server says.
 */
export interface LiveLoaderOptions<T> {
  fetch: (signal: AbortSignal) => Promise<T>;
  apply: (result: T) => void;
  onLoading: (loading: boolean) => void;
  onError: (err: unknown) => void;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export class LiveLoader<T> {
  private current: AbortController | null = null;
  private again = false;
  private stopped = false;
  private timer: unknown = null;

  private readonly opts: LiveLoaderOptions<T>;

  constructor(opts: LiveLoaderOptions<T>) {
    this.opts = opts;
  }

  /** Starts a request now and drops the one in flight. */
  async load(silent = false): Promise<void> {
    if (this.stopped) return;
    this.current?.abort();
    const ctrl = new AbortController();
    this.current = ctrl;
    this.again = false;
    if (!silent) this.opts.onLoading(true);
    try {
      const result = await this.opts.fetch(ctrl.signal);
      if (this.current !== ctrl) return;
      this.opts.onError(null);
      this.opts.apply(result);
    } catch (err) {
      if (this.current !== ctrl) return;
      this.opts.onError(err);
    } finally {
      if (this.current === ctrl) {
        this.current = null;
        this.opts.onLoading(false);
        if (this.again) this.soon(0);
      }
    }
  }

  /** Asks for a fresh copy within `ms`. Further calls until then are covered by the same request. */
  soon(ms: number): void {
    if (this.stopped || this.timer !== null) return;
    const set = this.opts.setTimer ?? ((fn, t) => globalThis.setTimeout(fn, t));
    this.timer = set(() => {
      this.timer = null;
      if (this.current) this.again = true; // it may have been answered before the change
      else void this.load(true);
    }, ms);
  }

  stop(): void {
    this.stopped = true;
    this.current?.abort();
    this.current = null;
    if (this.timer !== null) {
      (this.opts.clearTimer ?? ((h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>)))(this.timer);
      this.timer = null;
    }
  }
}

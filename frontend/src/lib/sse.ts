import type {
  Activity,
  Alert,
  DataChange,
  Device,
  MetricSample,
  Overview,
  SseBatchPatch,
  SseConnectionState,
} from '../types/api.ts';

export interface SseClientOptions {
  url?: string;
  headers?: Record<string, string>;
  /** The server sends something at least every 15 s. Without it the connection is dead, even if it is open. */
  silenceMs?: number;
  throttleMs?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  rateLimitBaseMs?: number;
  rateLimitMaxMs?: number;
  fallbackPollMs?: number;
  fetchFn?: typeof fetch;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  random?: () => number;
  onStateChange?: (state: SseConnectionState, attempt: number) => void;
  onBatch?: (patch: SseBatchPatch) => void;
  onReconnected?: () => void;
  onFallbackPoll?: () => void;
  onStreamError?: () => void;
  onUnauthorized?: () => void;
  /** Every event as received, and every sign of life in between. */
  onFrame?: (event: string, data: string) => void;
  onAlive?: () => void;
}

const STREAM_EVENT_NAMES = [
  'device.updated',
  'alert.updated',
  'activity.created',
  'metrics.sample',
  'overview.changed',
  'data.changed',
] as const;

const VALID_DATA_CHANGES = new Set<DataChange>([
  'accounts',
  'pages',
  'groups',
  'devices',
  'sync',
  'integrations',
  'jobs',
]);

type StreamEventName = (typeof STREAM_EVENT_NAMES)[number];

export function computeBackoffDelay(
  attempt: number,
  baseMs = 500,
  maxMs = 15_000,
  jitterValue = 0,
): number {
  const exp = Math.min(maxMs, baseMs * Math.pow(2, Math.max(0, attempt)));
  const jitter = Math.round(exp * 0.15 * Math.max(0, Math.min(1, jitterValue)));
  return Math.min(maxMs, exp + jitter);
}

export function parseRetryAfterMs(
  retryAfterHeader: string | null,
  fallbackMs: number,
): number {
  if (!retryAfterHeader) return fallbackMs;
  const seconds = Number.parseFloat(retryAfterHeader);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.max(fallbackMs, Math.round(seconds * 1000));
  }
  return fallbackMs;
}

export class SseClient {
  private readonly url: string;
  private readonly headers: Record<string, string>;
  private readonly silenceMs: number;
  private readonly throttleMs: number;
  private readonly baseBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly rateLimitBaseMs: number;
  private readonly rateLimitMaxMs: number;
  private readonly fallbackPollMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;
  private readonly random: () => number;
  private readonly onStateChange?: (state: SseConnectionState, attempt: number) => void;
  private readonly onBatch?: (patch: SseBatchPatch) => void;
  private readonly onReconnected?: () => void;
  private readonly onFallbackPoll?: () => void;
  private readonly onStreamError?: () => void;
  private readonly onUnauthorized?: () => void;
  private readonly onFrame?: (event: string, data: string) => void;
  private readonly onAlive?: () => void;

  private abortCtrl: AbortController | null = null;
  private connectionGeneration = 0;
  private active = false;
  private hasConnectedOnce = false;
  /** Events may have passed unseen, so the next connection must reload what is shown. */
  private missed = false;
  private attempt = 0;
  private rateLimitAttempt = 0;
  private state: SseConnectionState = 'disconnected';
  private reconnectTimer: unknown = null;
  private flushTimer: unknown = null;
  private pollTimer: unknown = null;
  private silenceTimer: unknown = null;
  private lastByteAt = 0;

  private pendingDevices = new Map<string, Device>();
  private pendingAlerts = new Map<string, Alert>();
  private pendingActivities: Activity[] = [];
  private pendingMetrics: MetricSample | null = null;
  private pendingOverview: Overview | null = null;
  private pendingDataChanges = new Set<DataChange>();

  constructor(opts: SseClientOptions = {}) {
    this.url = opts.url ?? '/api/v1/stream';
    this.headers = opts.headers ?? {};
    this.silenceMs = opts.silenceMs ?? 40_000;
    this.throttleMs = opts.throttleMs ?? 150;
    this.baseBackoffMs = opts.baseBackoffMs ?? 500;
    this.maxBackoffMs = opts.maxBackoffMs ?? 15_000;
    this.rateLimitBaseMs = opts.rateLimitBaseMs ?? 15_000;
    this.rateLimitMaxMs = opts.rateLimitMaxMs ?? 60_000;
    this.fallbackPollMs = opts.fallbackPollMs ?? 12_000;
    this.fetchFn =
      opts.fetchFn ?? ((input, init) => globalThis.fetch(input, init));
    this.setTimer = opts.setTimer ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
    this.clearTimer =
      opts.clearTimer ??
      ((h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>));
    this.random = opts.random ?? (() => Math.random());
    this.onStateChange = opts.onStateChange;
    this.onBatch = opts.onBatch;
    this.onReconnected = opts.onReconnected;
    this.onFallbackPoll = opts.onFallbackPoll;
    this.onStreamError = opts.onStreamError;
    this.onUnauthorized = opts.onUnauthorized;
    this.onFrame = opts.onFrame;
    this.onAlive = opts.onAlive;
  }

  getState(): SseConnectionState {
    return this.state;
  }

  start(): void {
    if (this.active) return;
    this.active = true;
    this.hasConnectedOnce = false;
    this.attempt = 0;
    this.rateLimitAttempt = 0;
    void this.connect();
  }

  stop(): void {
    this.active = false;
    this.connectionGeneration += 1;
    this.clearTimers();
    this.abortCurrent();
    this.clearPending();
    this.setState('disconnected');
  }

  /** Stays ready without a connection of its own. Another tab passes events on through `relay` and `relayState`. */
  follow(missed: boolean): void {
    this.active = true;
    this.connectionGeneration += 1;
    this.clearTimers();
    this.abortCurrent();
    this.missed = missed;
    this.flushPending();
    this.setState(missed ? 'reconnecting' : 'connecting');
  }

  /** Takes over the connection. */
  lead(): void {
    this.active = true;
    void this.connect();
  }

  relay(event: string, data: string): void {
    if (this.active) this.processFrame(event, data);
  }

  relayState(next: SseConnectionState): void {
    if (!this.active || next === this.state) return;
    const dropped = this.state === 'connected';
    this.setState(next);
    if (next !== 'connected') {
      this.missed = true;
      if (dropped) this.onStreamError?.();
      return;
    }
    this.hasConnectedOnce = true;
    if (this.missed) {
      this.missed = false;
      this.onReconnected?.();
    }
  }

  reconnectNow(): void {
    if (!this.active) {
      this.start();
      return;
    }
    if (this.reconnectTimer !== null) {
      this.clearTimer(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.abortCurrent();
    void this.connect();
  }

  private setState(next: SseConnectionState): void {
    this.state = next;
    this.syncFallbackPolling(next);
    this.onStateChange?.(next, this.attempt);
  }

  private syncFallbackPolling(next: SseConnectionState): void {
    const needsFallback = next === 'rate_limited' || next === 'reconnecting';
    if (!needsFallback || !this.active) {
      if (this.pollTimer !== null) {
        this.clearTimer(this.pollTimer);
        this.pollTimer = null;
      }
      return;
    }
    if (this.pollTimer !== null) return;
    const scheduleNextPoll = () => {
      this.pollTimer = this.setTimer(() => {
        this.pollTimer = null;
        if (
          !this.active ||
          (this.state !== 'rate_limited' && this.state !== 'reconnecting')
        ) {
          return;
        }
        this.onFallbackPoll?.();
        scheduleNextPoll();
      }, this.fallbackPollMs);
    };
    scheduleNextPoll();
  }

  private async connect(): Promise<void> {
    if (!this.active) return;
    const gen = ++this.connectionGeneration;
    const ctrl = new AbortController();
    this.abortCtrl = ctrl;

    if (this.state !== 'rate_limited') {
      this.setState(
        this.hasConnectedOnce || this.attempt > 0 ? 'reconnecting' : 'connecting',
      );
    }

    let response: Response;
    try {
      response = await this.fetchFn(this.url, {
        method: 'GET',
        headers: { ...this.headers, Accept: 'text/event-stream' },
        credentials: 'same-origin',
        cache: 'no-store',
        signal: ctrl.signal,
      });
    } catch {
      if (!this.active || gen !== this.connectionGeneration) return;
      this.handleNormalFailure(gen);
      return;
    }

    if (!this.active || gen !== this.connectionGeneration) {
      ctrl.abort();
      return;
    }

    if (response.status === 401) {
      this.onUnauthorized?.();
      this.onStreamError?.();
      return;
    }

    if (response.status === 429) {
      const baseSlowDelay = computeBackoffDelay(
        this.rateLimitAttempt,
        this.rateLimitBaseMs,
        this.rateLimitMaxMs,
        this.random(),
      );
      const retryDelay = Math.min(
        this.rateLimitMaxMs,
        parseRetryAfterMs(response.headers.get('retry-after'), baseSlowDelay),
      );
      this.rateLimitAttempt += 1;
      this.setState('rate_limited');
      this.scheduleReconnect(gen, retryDelay);
      return;
    }

    if (!response.ok || !response.body) {
      this.handleNormalFailure(gen);
      return;
    }

    // also after failed first attempts: changes since the page loaded were missed
    const isReconnect = this.hasConnectedOnce || this.missed || this.attempt > 0 || this.rateLimitAttempt > 0;
    this.missed = false;
    this.hasConnectedOnce = true;
    this.attempt = 0;
    this.rateLimitAttempt = 0;
    this.setState('connected');
    if (isReconnect) {
      this.onReconnected?.();
    }

    this.lastByteAt = Date.now();
    this.watchSilence(gen);
    try {
      await this.consumeStream(response.body, gen);
    } catch {
      // Fall through to reconnect if still active
    }

    if (!this.active || gen !== this.connectionGeneration) return;
    this.handleNormalFailure(gen);
  }

  private async consumeStream(
    stream: ReadableStream<Uint8Array>,
    gen: number,
  ): Promise<void> {
    const reader = stream.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let currentEvent = '';
    let dataLines: string[] = [];

    const dispatchFrame = () => {
      if (dataLines.length === 0) {
        currentEvent = '';
        return;
      }
      const rawData = dataLines.join('\n');
      const evtType = currentEvent || 'message';
      currentEvent = '';
      dataLines = [];
      this.onFrame?.(evtType, rawData);
      this.processFrame(evtType, rawData);
    };

    try {
      while (this.active && gen === this.connectionGeneration) {
        const { value, done } = await reader.read();
        if (done) break;
        this.lastByteAt = Date.now();
        buffer += decoder.decode(value, { stream: true });

        let nlIdx = buffer.indexOf('\n');
        while (nlIdx >= 0) {
          let line = buffer.slice(0, nlIdx);
          buffer = buffer.slice(nlIdx + 1);
          if (line.endsWith('\r')) {
            line = line.slice(0, -1);
          }

          if (line === '') {
            dispatchFrame();
          } else if (line.startsWith(':')) {
            this.onAlive?.();
          } else {
            const colonIdx = line.indexOf(':');
            const field = colonIdx >= 0 ? line.slice(0, colonIdx) : line;
            let val = colonIdx >= 0 ? line.slice(colonIdx + 1) : '';
            if (val.startsWith(' ')) val = val.slice(1);

            if (field === 'event') {
              currentEvent = val;
            } else if (field === 'data') {
              dataLines.push(val);
            }
          }

          nlIdx = buffer.indexOf('\n');
        }
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // Ignore release errors
      }
    }
  }

  private processFrame(evtType: string, rawData: string): void {
    if ((STREAM_EVENT_NAMES as readonly string[]).includes(evtType)) {
      this.ingestRawEvent(evtType as StreamEventName, rawData);
      return;
    }
    if (evtType === 'message') {
      try {
        const parsed = JSON.parse(rawData) as {
          event?: string;
          type?: string;
          data?: unknown;
          payload?: unknown;
        };
        const name = (parsed.event ?? parsed.type) as StreamEventName | undefined;
        const payload = parsed.data ?? parsed.payload;
        if (name && STREAM_EVENT_NAMES.includes(name) && payload !== undefined) {
          this.enqueueEvent(name, payload);
        }
      } catch {
        // Ignore unframed payloads
      }
    }
  }

  private watchSilence(gen: number): void {
    if (this.silenceTimer !== null) this.clearTimer(this.silenceTimer);
    this.silenceTimer = this.setTimer(() => {
      this.silenceTimer = null;
      if (!this.active || gen !== this.connectionGeneration || this.state !== 'connected') return;
      if (Date.now() - this.lastByteAt >= this.silenceMs) this.handleNormalFailure(gen);
      else this.watchSilence(gen);
    }, this.silenceMs / 4);
  }

  private handleNormalFailure(gen: number): void {
    if (!this.active || gen !== this.connectionGeneration) return;
    const next = ++this.connectionGeneration; // the aborted stream reports its end too: once is enough
    this.abortCurrent();
    this.onStreamError?.();
    if (!this.active) return;
    const delay = computeBackoffDelay(
      this.attempt,
      this.baseBackoffMs,
      this.maxBackoffMs,
      this.random(),
    );
    this.attempt += 1;
    this.setState('reconnecting');
    this.scheduleReconnect(next, delay);
  }

  private scheduleReconnect(gen: number, delayMs: number): void {
    if (this.reconnectTimer !== null) {
      this.clearTimer(this.reconnectTimer);
    }
    this.reconnectTimer = this.setTimer(() => {
      this.reconnectTimer = null;
      if (!this.active || gen !== this.connectionGeneration) return;
      void this.connect();
    }, delayMs);
  }

  private ingestRawEvent(eventName: StreamEventName, rawData: string): void {
    try {
      const parsed: unknown = JSON.parse(rawData);
      this.enqueueEvent(eventName, parsed);
    } catch {
      // Ignore malformed JSON frames
    }
  }

  private enqueueEvent(eventName: StreamEventName, payload: unknown): void {
    if (!payload || typeof payload !== 'object') return;
    switch (eventName) {
      case 'device.updated': {
        const dev = payload as Device;
        if (typeof dev.id === 'string') {
          this.pendingDevices.set(dev.id, dev);
        }
        break;
      }
      case 'alert.updated': {
        const alert = payload as Alert;
        if (typeof alert.id === 'string') {
          this.pendingAlerts.set(alert.id, alert);
        }
        break;
      }
      case 'activity.created': {
        const act = payload as Activity;
        if (typeof act.id === 'number') {
          this.pendingActivities.push(act);
        }
        break;
      }
      case 'metrics.sample': {
        this.pendingMetrics = payload as MetricSample;
        break;
      }
      case 'overview.changed': {
        this.pendingOverview = payload as Overview;
        break;
      }
      case 'data.changed': {
        const kinds = (payload as { kinds?: unknown }).kinds;
        if (Array.isArray(kinds)) {
          for (const item of kinds) {
            if (typeof item === 'string' && VALID_DATA_CHANGES.has(item as DataChange)) {
              this.pendingDataChanges.add(item as DataChange);
            }
          }
        }
        break;
      }
    }
    this.scheduleFlush();
  }

  private scheduleFlush(): void {
    if (this.flushTimer !== null) return;
    this.flushTimer = this.setTimer(() => {
      this.flushTimer = null;
      this.flushPending();
    }, this.throttleMs);
  }

  private flushPending(): void {
    if (!this.active) return;
    const hasAny =
      this.pendingDevices.size > 0 ||
      this.pendingAlerts.size > 0 ||
      this.pendingActivities.length > 0 ||
      this.pendingMetrics !== null ||
      this.pendingOverview !== null ||
      this.pendingDataChanges.size > 0;

    if (!hasAny) return;

    const batch: SseBatchPatch = {
      devices: new Map(this.pendingDevices),
      alerts: new Map(this.pendingAlerts),
      activities: [...this.pendingActivities],
      metricsSample: this.pendingMetrics,
      overview: this.pendingOverview,
      dataChanges: new Set(this.pendingDataChanges),
    };
    this.clearPending();
    this.onBatch?.(batch);
  }

  private clearPending(): void {
    this.pendingDevices.clear();
    this.pendingAlerts.clear();
    this.pendingActivities = [];
    this.pendingMetrics = null;
    this.pendingOverview = null;
    this.pendingDataChanges.clear();
  }

  private abortCurrent(): void {
    if (this.abortCtrl) {
      const c = this.abortCtrl;
      this.abortCtrl = null;
      try {
        c.abort();
      } catch {
        // Ignore abort errors
      }
    }
  }

  private clearTimers(): void {
    if (this.silenceTimer !== null) {
      this.clearTimer(this.silenceTimer);
      this.silenceTimer = null;
    }
    if (this.reconnectTimer !== null) {
      this.clearTimer(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.flushTimer !== null) {
      this.clearTimer(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.pollTimer !== null) {
      this.clearTimer(this.pollTimer);
      this.pollTimer = null;
    }
  }
}

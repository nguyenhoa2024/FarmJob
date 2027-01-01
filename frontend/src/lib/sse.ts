import type {
  Activity,
  Alert,
  Device,
  MetricSample,
  Overview,
  SseBatchPatch,
  SseConnectionState,
} from '../types/api.ts';

export interface EventSourceLike {
  onopen: ((ev: Event) => void) | null;
  onerror: ((ev: Event) => void) | null;
  onmessage: ((ev: MessageEvent) => void) | null;
  addEventListener: (type: string, listener: (ev: MessageEvent) => void) => void;
  close: () => void;
}

export interface SseClientOptions {
  url?: string;
  throttleMs?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  createEventSource?: (url: string) => EventSourceLike;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  random?: () => number;
  onStateChange?: (state: SseConnectionState, attempt: number) => void;
  onBatch?: (patch: SseBatchPatch) => void;
  onReconnected?: () => void;
  onStreamError?: () => void;
}

const STREAM_EVENT_NAMES = [
  'device.updated',
  'alert.updated',
  'activity.created',
  'metrics.sample',
  'overview.changed',
] as const;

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

export class SseClient {
  private readonly url: string;
  private readonly throttleMs: number;
  private readonly baseBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly createEventSource: (url: string) => EventSourceLike;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;
  private readonly random: () => number;
  private readonly onStateChange?: (state: SseConnectionState, attempt: number) => void;
  private readonly onBatch?: (patch: SseBatchPatch) => void;
  private readonly onReconnected?: () => void;
  private readonly onStreamError?: () => void;

  private es: EventSourceLike | null = null;
  private active = false;
  private hasConnectedOnce = false;
  private attempt = 0;
  private state: SseConnectionState = 'disconnected';
  private reconnectTimer: unknown = null;
  private flushTimer: unknown = null;

  private pendingDevices = new Map<string, Device>();
  private pendingAlerts = new Map<string, Alert>();
  private pendingActivities: Activity[] = [];
  private pendingMetrics: MetricSample | null = null;
  private pendingOverview: Overview | null = null;

  constructor(opts: SseClientOptions = {}) {
    this.url = opts.url ?? '/api/v1/stream';
    this.throttleMs = opts.throttleMs ?? 150;
    this.baseBackoffMs = opts.baseBackoffMs ?? 500;
    this.maxBackoffMs = opts.maxBackoffMs ?? 15_000;
    this.createEventSource =
      opts.createEventSource ??
      ((url: string) => new EventSource(url, { withCredentials: true }) as unknown as EventSourceLike);
    this.setTimer = opts.setTimer ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
    this.clearTimer =
      opts.clearTimer ?? ((h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>));
    this.random = opts.random ?? (() => Math.random());
    this.onStateChange = opts.onStateChange;
    this.onBatch = opts.onBatch;
    this.onReconnected = opts.onReconnected;
    this.onStreamError = opts.onStreamError;
  }

  getState(): SseConnectionState {
    return this.state;
  }

  start(): void {
    if (this.active) return;
    this.active = true;
    this.hasConnectedOnce = false;
    this.attempt = 0;
    this.connect();
  }

  stop(): void {
    this.active = false;
    this.clearTimers();
    this.closeCurrentSource();
    this.clearPending();
    this.setState('disconnected');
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
    this.closeCurrentSource();
    this.connect();
  }

  private setState(next: SseConnectionState): void {
    this.state = next;
    this.onStateChange?.(next, this.attempt);
  }

  private connect(): void {
    if (!this.active) return;
    this.setState(this.hasConnectedOnce || this.attempt > 0 ? 'reconnecting' : 'connecting');

    const source = this.createEventSource(this.url);
    this.es = source;

    source.onopen = () => {
      if (this.es !== source || !this.active) return;
      const isReconnect = this.hasConnectedOnce;
      this.hasConnectedOnce = true;
      this.attempt = 0;
      this.setState('connected');
      if (isReconnect) {
        this.onReconnected?.();
      }
    };

    source.onerror = () => {
      if (this.es !== source || !this.active) return;
      this.closeCurrentSource();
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
      this.reconnectTimer = this.setTimer(() => {
        this.reconnectTimer = null;
        this.connect();
      }, delay);
    };

    for (const eventName of STREAM_EVENT_NAMES) {
      source.addEventListener(eventName, (ev: MessageEvent) => {
        if (this.es !== source || !this.active) return;
        this.ingestRawEvent(eventName, ev.data);
      });
    }

    source.onmessage = (ev: MessageEvent) => {
      if (this.es !== source || !this.active) return;
      try {
        const parsed = JSON.parse(String(ev.data)) as {
          event?: string;
          type?: string;
          data?: unknown;
          payload?: unknown;
        };
        const evtName = (parsed.event ?? parsed.type) as StreamEventName | undefined;
        const payload = parsed.data ?? parsed.payload;
        if (evtName && STREAM_EVENT_NAMES.includes(evtName) && payload !== undefined) {
          this.enqueueEvent(evtName, payload);
        }
      } catch {
        // Ignore unframed comment/unknown payloads
      }
    };
  }

  private ingestRawEvent(eventName: StreamEventName, rawData: unknown): void {
    try {
      const parsed: unknown =
        typeof rawData === 'string' ? JSON.parse(rawData) : rawData;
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
      this.pendingOverview !== null;

    if (!hasAny) return;

    const batch: SseBatchPatch = {
      devices: new Map(this.pendingDevices),
      alerts: new Map(this.pendingAlerts),
      activities: [...this.pendingActivities],
      metricsSample: this.pendingMetrics,
      overview: this.pendingOverview,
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
  }

  private closeCurrentSource(): void {
    if (this.es) {
      const src = this.es;
      this.es = null;
      src.onopen = null;
      src.onerror = null;
      src.onmessage = null;
      try {
        src.close();
      } catch {
        // Ignore close errors
      }
    }
  }

  private clearTimers(): void {
    if (this.reconnectTimer !== null) {
      this.clearTimer(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.flushTimer !== null) {
      this.clearTimer(this.flushTimer);
      this.flushTimer = null;
    }
  }
}

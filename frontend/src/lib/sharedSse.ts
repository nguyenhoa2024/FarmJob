import type { SseConnectionState } from '../types/api.ts';
import { SseClient, type SseClientOptions } from './sse.ts';

/**
 * One live stream for all tabs of a session. Browsers allow 6 HTTP/1.1 connections per host, so a stream per tab
 * would block every request from the sixth tab on.
 *
 * The tab that holds a Web Lock owns the connection and passes each event on over a BroadcastChannel. The browser
 * frees the lock when that tab closes or crashes, and the next one takes over. A tab that is suspended keeps its lock
 * without working (phones do this), so a visible tab that gets no answer takes the lock away.
 * Web Locks need HTTPS or localhost. Elsewhere each tab opens its own stream, up to the server's limit.
 */
type Message =
  | { t: 'hello' | 'alive' | 'reconnect' }
  | { t: 'state'; state: SseConnectionState }
  | { t: 'frame'; event: string; data: string };

export interface ChannelLike {
  postMessage(msg: unknown): void;
  close(): void;
  onmessage: ((ev: MessageEvent) => unknown) | null;
}
export interface SharedSseEnv {
  locks?: Pick<LockManager, 'request'>;
  openChannel?: (name: string) => ChannelLike;
  isVisible: () => boolean;
  onVisible: (fn: () => void) => () => void;
  answerMs: number;
  /** The server sends something at least every 15 s. */
  silenceMs: number;
}

function browserEnv(): SharedSseEnv {
  return {
    locks: globalThis.navigator?.locks,
    openChannel:
      typeof BroadcastChannel === 'undefined' ? undefined : (name) => new BroadcastChannel(name) as ChannelLike,
    isVisible: () => document.visibilityState === 'visible',
    onVisible: (fn) => {
      const run = () => {
        if (document.visibilityState === 'visible') fn();
      };
      document.addEventListener('visibilitychange', run);
      return () => document.removeEventListener('visibilitychange', run);
    },
    answerMs: 3_000,
    silenceMs: 40_000,
  };
}

export class SharedSse {
  private readonly client: SseClient;
  private readonly env: SharedSseEnv;
  private readonly name: string;
  private channel: ChannelLike | null = null;
  private leading = false;
  private claim: AbortController | null = null;
  private release: (() => void) | null = null;
  private probeTimer: ReturnType<typeof setTimeout> | null = null;
  private watchTimer: ReturnType<typeof setInterval> | null = null;
  private offVisible: (() => void) | null = null;
  private lastHeard = 0;

  /** `key` must differ between sessions: events of one must never reach a tab of another. */
  constructor(key: string, opts: SseClientOptions, env: SharedSseEnv = browserEnv()) {
    this.name = `farmjob-stream:${key}`;
    this.env = env;
    this.client = new SseClient({
      ...opts,
      onStateChange: (state, attempt) => {
        if (this.leading) this.post({ t: 'state', state });
        opts.onStateChange?.(state, attempt);
      },
      onFrame: (event, data) => {
        if (this.leading) this.post({ t: 'frame', event, data });
      },
      onAlive: () => {
        if (this.leading) this.post({ t: 'alive' });
      },
    });
  }

  start(): void {
    if (this.channel) return;
    if (!this.env.locks || !this.env.openChannel) {
      this.client.start();
      return;
    }
    this.channel = this.env.openChannel(this.name);
    this.channel.onmessage = (ev) => this.receive(ev.data as Message);
    this.lastHeard = Date.now();
    this.client.follow(false);
    this.request(false);
    this.probe();
    this.offVisible = this.env.onVisible(() => this.probe());
    this.watchTimer = setInterval(() => {
      if (this.env.isVisible() && Date.now() - this.lastHeard > this.env.silenceMs) this.probe();
    }, this.env.silenceMs / 4);
  }

  stop(): void {
    this.leading = false; // first: the other tabs are not disconnected by this
    this.client.stop();
    this.claim?.abort();
    this.claim = null;
    this.release?.();
    this.release = null;
    this.clearProbe();
    if (this.watchTimer !== null) clearInterval(this.watchTimer);
    this.watchTimer = null;
    this.offVisible?.();
    this.offVisible = null;
    this.channel?.close();
    this.channel = null;
  }

  reconnectNow(): void {
    if (!this.channel || this.leading) {
      this.client.reconnectNow();
      return;
    }
    this.post({ t: 'reconnect' });
    this.probe();
  }

  private post(msg: Message): void {
    this.channel?.postMessage(msg);
  }

  private request(steal: boolean): void {
    this.claim?.abort();
    const claim = new AbortController();
    this.claim = claim;
    const hold = (): Promise<void> | undefined => {
      if (this.claim !== claim) return undefined;
      this.clearProbe();
      this.leading = true;
      this.client.lead();
      return new Promise((resolve) => {
        this.release = resolve;
      });
    };
    void this.env
      .locks!.request(this.name, steal ? { steal: true } : { signal: claim.signal }, hold)
      .catch(() => undefined) // aborted, or taken over by another tab
      .then(() => {
        if (this.claim !== claim) return;
        this.leading = false;
        this.release = null;
        this.client.follow(true);
        this.request(false);
        this.probe();
      });
  }

  /** Asks the owner for its state. Without an answer, a visible tab takes over. */
  private probe(): void {
    if (this.leading || this.probeTimer !== null) return;
    this.post({ t: 'hello' });
    this.probeTimer = setTimeout(() => {
      this.probeTimer = null;
      if (!this.leading && this.env.isVisible()) this.request(true);
    }, this.env.answerMs);
  }

  private clearProbe(): void {
    if (this.probeTimer !== null) clearTimeout(this.probeTimer);
    this.probeTimer = null;
  }

  private receive(msg: Message): void {
    if (this.leading) {
      if (msg.t === 'hello') this.post({ t: 'state', state: this.client.getState() });
      else if (msg.t === 'reconnect') this.client.reconnectNow();
      return;
    }
    if (msg.t === 'hello' || msg.t === 'reconnect') return;
    this.lastHeard = Date.now();
    this.clearProbe();
    if (msg.t === 'state') this.client.relayState(msg.state);
    else if (msg.t === 'frame') this.client.relay(msg.event, msg.data);
  }
}

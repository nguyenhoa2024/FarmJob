import http from 'node:http';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type {
  Activity,
  ActorType,
  AiTask,
  Alert,
  AlertState,
  AlertType,
  AppEnvironment,
  Approval,
  Device,
  DeviceSortField,
  DeviceStatus,
  EnrollmentCode,
  EnrollmentCodeCreated,
  Heartbeat,
  MetricRange,
  MetricSample,
  Overview,
  Role,
  Session,
  Settings,
  SortOrder,
  User,
} from '../src/types/api.ts';
import { compareDotVersions, isVersionOutdated } from '../src/lib/version.ts';

interface StoredUser extends User {
  password: string;
}

interface StoredSession {
  token: string;
  userId: string;
  csrfToken: string;
  expiresAt: string;
}

interface SseSubscriber {
  res: http.ServerResponse;
  sessionToken: string;
  userId: string;
}

export interface MockServerInstance {
  readonly server: http.Server;
  readonly port: number;
  readonly url: string;
  close: () => Promise<void>;
  reset: () => void;
  setAiAvailable: (available: boolean) => void;
  setEnvironment: (env: AppEnvironment) => void;
  bumpSettingsVersionExternally: (patch?: Partial<Settings>) => Settings;
  expireAllSessions: () => void;
  dropSseConnections: () => void;
  emitSseEvent: (eventName: string, payload: unknown) => void;
  updateDeviceAndBroadcast: (id: string, patch: Partial<Device>) => Device | null;
  openAlertAndBroadcast: (partial?: Partial<Alert>) => Alert;
}

function csvCell(val: unknown): string {
  const raw = val === null || val === undefined ? '' : String(val);
  const safe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

async function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return undefined;
  return JSON.parse(raw) as unknown;
}

function pageOf<T>(all: T[], sp: URLSearchParams) {
  const page = Number(sp.get('page') ?? 1);
  const page_size = Number(sp.get('page_size') ?? 25);
  return { items: all.slice((page - 1) * page_size, page * page_size), page, page_size, total: all.length };
}

function hasUnknownKeys(obj: Record<string, unknown>, allowed: readonly string[]): boolean {
  const allowedSet = new Set(allowed);
  return Object.keys(obj).some((k) => !allowedSet.has(k));
}

export async function startMockServer(opts?: {
  environment?: AppEnvironment;
}): Promise<MockServerInstance> {
  const baseNow = Date.now();
  const isoOffset = (deltaMinutes: number) =>
    new Date(baseNow + deltaMinutes * 60_000).toISOString();

  let environment: AppEnvironment = opts?.environment ?? 'production';
  let users: StoredUser[] = [];
  let sessions = new Map<string, StoredSession>();
  let devices: Device[] = [];
  let heartbeatsByDevice = new Map<string, Heartbeat[]>();
  let enrollmentCodes: EnrollmentCode[] = [];
  let plainCodeMap = new Map<string, string>();
  let alerts: Alert[] = [];
  let activities: Activity[] = [];
  let activitySeq = 100;
  const backups: Array<{ name: string; size_bytes: number; created_at: string }> = [];
  let settings!: Settings;
  let aiAvailable = true;
  let aiTasks: AiTask[] = [];
  let metricSamples: MetricSample[] = [];
  const sseClients = new Set<SseSubscriber>();

  const recomputeDevices = () => {
    devices = devices.map((d) => ({
      ...d,
      outdated: isVersionOutdated(d.app_version, settings.min_app_version),
      status:
        d.approval !== 'APPROVED'
          ? 'OFFLINE'
          : d.status,
    }));
  };

  const buildOverview = (): Overview => {
    const active = devices.filter((d) => d.approval !== 'REVOKED');
    const approved = devices.filter((d) => d.approval === 'APPROVED');
    const online = approved.filter((d) => d.status === 'ONLINE').length;
    const offline = approved.filter((d) => d.status === 'OFFLINE').length;
    const pending = devices.filter((d) => d.approval === 'PENDING').length;
    const outdated = active.filter((d) => d.outdated).length;

    const verMap = new Map<string, number>();
    for (const d of active) {
      verMap.set(d.app_version, (verMap.get(d.app_version) ?? 0) + 1);
    }
    const versions = Array.from(verMap.entries())
      .map(([app_version, count]) => ({ app_version, count }))
      .sort((a, b) => compareDotVersions(b.app_version, a.app_version));

    const events_24h = Array.from({ length: 24 }).map((_, idx) => {
      const hourTs = new Date(baseNow - (23 - idx) * 3_600_000);
      hourTs.setUTCMinutes(0, 0, 0);
      return {
        hour: hourTs.toISOString(),
        count: 18 + ((idx * 11 + 7) % 42),
      };
    });

    return {
      devices: {
        total: active.length,
        online,
        offline,
        pending,
        outdated,
      },
      alerts_open: alerts.filter((a) => a.state === 'OPEN').length,
      versions,
      events_24h,
      metrics: metricSamples[metricSamples.length - 1] ?? null,
    };
  };

  const broadcastSse = (eventName: string, payload: unknown) => {
    const frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const sub of sseClients) {
      try {
        sub.res.write(frame);
      } catch {
        sseClients.delete(sub);
      }
    }
  };

  const closeStreamsForUser = (userId: string) => {
    for (const sub of Array.from(sseClients)) {
      if (sub.userId === userId) {
        sseClients.delete(sub);
        try {
          sub.res.end();
        } catch {
          // ignore
        }
      }
    }
  };

  const closeStreamsForSession = (sessionToken: string) => {
    for (const sub of Array.from(sseClients)) {
      if (sub.sessionToken === sessionToken) {
        sseClients.delete(sub);
        try {
          sub.res.end();
        } catch {
          // ignore
        }
      }
    }
  };

  const recordActivity = (entry: {
    actor_type: ActorType;
    actor_id: string | null;
    actor_name: string;
    action: string;
    target_type?: string | null;
    target_id?: string | null;
    device_id?: string | null;
    details?: Record<string, unknown>;
    request_id?: string | null;
  }) => {
    const act: Activity = {
      id: ++activitySeq,
      at: new Date().toISOString(),
      actor_type: entry.actor_type,
      actor_id: entry.actor_id,
      actor_name: entry.actor_name,
      action: entry.action,
      target_type: entry.target_type ?? null,
      target_id: entry.target_id ?? null,
      device_id: entry.device_id ?? null,
      details: entry.details ?? {},
      request_id: entry.request_id ?? null,
    };
    activities.unshift(act);
    broadcastSse('activity.created', act);
    return act;
  };

  const reset = () => {
    sessions = new Map();
    plainCodeMap = new Map();
    aiAvailable = true;
    activitySeq = 100;

    users = [
      {
        id: 'usr-viewer',
        username: 'viewer',
        password: 'viewer-password-123',
        role: 'viewer',
        disabled: false,
        created_at: isoOffset(-10_000),
        last_login_at: null,
      },
      {
        id: 'usr-operator',
        username: 'operator',
        password: 'operator-password-123',
        role: 'operator',
        disabled: false,
        created_at: isoOffset(-15_000),
        last_login_at: isoOffset(-120),
      },
      {
        id: 'usr-admin',
        username: 'admin',
        password: 'admin-password-123',
        role: 'admin',
        disabled: false,
        created_at: isoOffset(-20_000),
        last_login_at: isoOffset(-30),
      },
    ];

    settings = {
      version: 3,
      offline_after_seconds: 180,
      heartbeat_interval_seconds: 60,
      min_app_version: '1.4.0',
      cpu_alert_percent: 90,
      memory_alert_percent: 90,
      disk_alert_percent: 80,
      activity_retention_days: 90,
      updated_at: isoOffset(-240),
    };

    const models = [
      'iPhone 16 Pro',
      'iPhone 15',
      'iPhone 15 Pro',
      'iPhone 14',
      'iPhone 13 mini',
      'iPhone SE (3rd gen)',
    ];
    const versions = ['1.4.2', '1.4.2', '1.4.0', '1.3.8', '1.4.2', '1.3.5'];

    devices = Array.from({ length: 14 }).map((_, i) => {
      const num = String(i + 1).padStart(2, '0');
      const approval: Approval =
        i === 2 || i === 11 ? 'PENDING' : i === 13 ? 'REVOKED' : 'APPROVED';
      const status: DeviceStatus =
        approval === 'APPROVED' && i !== 4 && i !== 9 ? 'ONLINE' : 'OFFLINE';
      const appVersion = versions[i % versions.length]!;
      return {
        id: `dev-${num}`,
        install_id: `00000000-0000-4000-8000-0000000000${num}`,
        name: `Rack-A-iOS-${num}`,
        note: i === 0 ? 'Primary staging verification unit' : i === 4 ? 'Check USB power rail' : '',
        model: models[i % models.length]!,
        os_version: i % 2 === 0 ? '18.2.1' : '17.7.2',
        app_version: appVersion,
        app_build: appVersion === '1.4.2' ? '420' : appVersion === '1.4.0' ? '401' : '385',
        approval,
        status,
        outdated: isVersionOutdated(appVersion, settings.min_app_version),
        battery_level: approval === 'PENDING' ? null : Math.round((0.42 + ((i * 7) % 55) / 100) * 100) / 100,
        free_disk_mb: approval === 'PENDING' ? null : 18_432 + i * 2_048,
        network: approval === 'PENDING' ? null : i % 5 === 0 ? 'cellular' : 'wifi',
        last_ip: approval === 'PENDING' ? null : `10.24.0.${101 + i}`,
        last_seen_at:
          approval === 'PENDING'
            ? null
            : status === 'ONLINE'
              ? isoOffset(-1)
              : isoOffset(-45),
        created_at: isoOffset(-5000 + i * 120),
        updated_at: isoOffset(-10 + i),
      };
    });

    heartbeatsByDevice = new Map();
    for (const dev of devices) {
      if (dev.approval === 'PENDING') {
        heartbeatsByDevice.set(dev.id, []);
        continue;
      }
      const hbs: Heartbeat[] = Array.from({ length: 24 }).map((_, idx) => ({
        received_at: isoOffset(-idx * 2),
        app_version: dev.app_version,
        battery_level: Math.max(
          0.15,
          Math.min(1, (dev.battery_level ?? 0.8) - idx * 0.005),
        ),
        free_disk_mb: Math.max(4096, (dev.free_disk_mb ?? 20_480) + idx * 32),
        network: dev.network ?? 'wifi',
      }));
      heartbeatsByDevice.set(dev.id, hbs);
    }

    enrollmentCodes = [
      {
        id: 'enc-01',
        label: 'Rack A Slot 01 Onboarding',
        created_by: 'admin',
        created_at: isoOffset(-4000),
        expires_at: isoOffset(-3940),
        used_at: isoOffset(-3985),
        device_id: 'dev-01',
      },
      {
        id: 'enc-02',
        label: 'Spare Shelf B Reserve',
        created_by: 'operator',
        created_at: isoOffset(-15),
        expires_at: isoOffset(105),
        used_at: null,
        device_id: null,
      },
    ];

    alerts = [
      {
        id: 'alt-01',
        type: 'DEVICE_OFFLINE',
        state: 'OPEN',
        severity: 'critical',
        device_id: 'dev-05',
        device_name: 'Rack-A-iOS-05',
        value: null,
        opened_at: isoOffset(-42),
        acked_at: null,
        acked_by: null,
        resolved_at: null,
      },
      {
        id: 'alt-02',
        type: 'HOST_DISK',
        state: 'OPEN',
        severity: 'warning',
        device_id: null,
        device_name: null,
        value: 82.4,
        opened_at: isoOffset(-18),
        acked_at: null,
        acked_by: null,
        resolved_at: null,
      },
      {
        id: 'alt-03',
        type: 'DEVICE_OFFLINE',
        state: 'ACKED',
        severity: 'warning',
        device_id: 'dev-10',
        device_name: 'Rack-A-iOS-10',
        value: null,
        opened_at: isoOffset(-95),
        acked_at: isoOffset(-60),
        acked_by: 'operator',
        resolved_at: null,
      },
      {
        id: 'alt-04',
        type: 'HOST_CPU',
        state: 'RESOLVED',
        severity: 'critical',
        device_id: null,
        device_name: null,
        value: 93.1,
        opened_at: isoOffset(-320),
        acked_at: isoOffset(-315),
        acked_by: 'admin',
        resolved_at: isoOffset(-295),
      },
    ];

    activities = [
      {
        id: 98,
        at: isoOffset(-5),
        actor_type: 'device',
        actor_id: 'dev-01',
        actor_name: 'Rack-A-iOS-01',
        action: 'app.updated',
        target_type: 'device',
        target_id: 'dev-01',
        device_id: 'dev-01',
        details: { from_version: '1.4.0', to_version: '1.4.2' },
        request_id: 'req-seed-98',
      },
      {
        id: 97,
        at: isoOffset(-22),
        actor_type: 'user',
        actor_id: 'usr-operator',
        actor_name: 'operator',
        action: 'device.approved',
        target_type: 'device',
        target_id: 'dev-02',
        device_id: 'dev-02',
        details: { approval: 'APPROVED' },
        request_id: 'req-seed-97',
      },
      {
        id: 96,
        at: isoOffset(-42),
        actor_type: 'system',
        actor_id: null,
        actor_name: 'monitor',
        action: 'alert.opened',
        target_type: 'alert',
        target_id: 'alt-01',
        device_id: 'dev-05',
        details: { type: 'DEVICE_OFFLINE' },
        request_id: null,
      },
    ];

    metricSamples = Array.from({ length: 36 }).map((_, idx) => ({
      at: isoOffset(-(35 - idx) * 2),
      cpu_percent: Math.round((24 + Math.sin(idx / 3) * 14 + (idx % 5) * 2) * 10) / 10,
      load1: Math.round((0.85 + Math.cos(idx / 4) * 0.42) * 100) / 100,
      mem_used_mb: 9840 + (idx % 8) * 180,
      mem_total_mb: 32_768,
      swap_used_mb: 128,
      disk_used_gb: Math.round((214.6 + idx * 0.05) * 10) / 10,
      disk_total_gb: 512,
    }));

    aiTasks = [
      {
        id: 'FJ-01',
        title: 'Finalize OpenAPI 3.1 contract and scope definition',
        priority: 'P0',
        state: 'DONE',
        owner: 'Claude',
        reviewer: 'Codex',
        branch: 'feat/fj-01-contract',
        generation: 1,
        lease_expires_at: null,
        last_seen_at: isoOffset(-180),
        commit_sha: 'a81f4429e0c123456789',
        blocked_reason: null,
        depends_on: [],
        updated_at: isoOffset(-180),
      },
      {
        id: 'FJ-02',
        title: 'Implement SQLite backend API and SSE stream',
        priority: 'P0',
        state: 'RUNNING',
        owner: 'Codex',
        reviewer: 'Claude',
        branch: 'feat/fj-02-backend',
        generation: 2,
        lease_expires_at: isoOffset(42),
        last_seen_at: isoOffset(-1),
        commit_sha: 'c42d9910ab8192019200',
        blocked_reason: null,
        depends_on: ['FJ-01'],
        updated_at: isoOffset(-1),
      },
      {
        id: 'FJ-03',
        title: 'Build standalone device management React 19 dashboard',
        priority: 'P0',
        state: 'TESTING',
        owner: 'Gemini',
        reviewer: 'Codex',
        branch: 'feat/fj-03-frontend',
        generation: 1,
        lease_expires_at: isoOffset(50),
        last_seen_at: isoOffset(0),
        commit_sha: 'f90b7712de3310293847',
        blocked_reason: null,
        depends_on: ['FJ-01'],
        updated_at: isoOffset(0),
      },
      {
        id: 'FJ-05',
        title: 'Cross-stack browser E2E and load verification',
        priority: 'P1',
        state: 'BLOCKED',
        owner: 'Claude',
        reviewer: 'Gemini',
        branch: 'feat/fj-05-e2e',
        generation: 1,
        lease_expires_at: isoOffset(30),
        last_seen_at: isoOffset(-4),
        commit_sha: null,
        blocked_reason: 'Waiting for FJ-02 and FJ-03 branch handoff SHAs',
        depends_on: ['FJ-02', 'FJ-03'],
        updated_at: isoOffset(-4),
      },
    ];
  };

  reset();

  const sendJson = (
    res: http.ServerResponse,
    status: number,
    payload: unknown,
    reqId: string,
    extraHeaders?: Record<string, string>,
  ) => {
    const body = JSON.stringify(payload);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'x-request-id': reqId,
      ...extraHeaders,
    });
    res.end(body);
  };

  const sendError = (
    res: http.ServerResponse,
    status: number,
    code: string,
    message: string,
    reqId: string,
  ) => {
    sendJson(res, status, {
      error: {
        code,
        message,
        request_id: reqId,
      },
    }, reqId);
  };

  const toPublicUser = (u: StoredUser): User => ({
    id: u.id,
    username: u.username,
    role: u.role,
    disabled: u.disabled,
    created_at: u.created_at,
    last_login_at: u.last_login_at,
  });

  const toDeviceForRole = (d: Device, role: Role): Device => ({
    ...d,
    last_ip: role === 'viewer' ? null : d.last_ip,
  });

  const server = http.createServer((req, res) => {
    void (async () => {
      const reqId = `req-${crypto.randomUUID().slice(0, 8)}`;
      const method = req.method ?? 'GET';
      const parsedUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
      const pathname = parsedUrl.pathname;
      const sp = parsedUrl.searchParams;

      if (!pathname.startsWith('/api/v1/')) {
        sendError(res, 404, 'NOT_FOUND', 'Route not found', reqId);
        return;
      }

      const subPath = pathname.slice('/api/v1'.length);

      // Health endpoints
      if (method === 'GET' && (subPath === '/health/live' || subPath === '/health/ready')) {
        sendJson(res, 200, { status: 'ok' }, reqId);
        return;
      }

      // Login
      if (method === 'POST' && subPath === '/auth/login') {
        let body: unknown;
        try {
          body = await readJsonBody(req);
        } catch {
          sendError(res, 400, 'VALIDATION', 'Malformed JSON', reqId);
          return;
        }
        if (
          !body ||
          typeof body !== 'object' ||
          hasUnknownKeys(body as Record<string, unknown>, ['username', 'password'])
        ) {
          sendError(res, 400, 'VALIDATION', 'Invalid login payload', reqId);
          return;
        }
        const { username, password } = body as { username?: unknown; password?: unknown };
        if (typeof username !== 'string' || typeof password !== 'string') {
          sendError(res, 400, 'VALIDATION', 'Username and password required', reqId);
          return;
        }
        const found = users.find(
          (u) => u.username === username && u.password === password && !u.disabled,
        );
        if (!found) {
          sendError(res, 401, 'INVALID_CREDENTIALS', 'Invalid username or password', reqId);
          return;
        }

        found.last_login_at = new Date().toISOString();
        const sessionToken = crypto.randomBytes(18).toString('hex');
        const csrfToken = crypto.randomBytes(16).toString('hex');
        const expiresAt = new Date(Date.now() + 8 * 3600_000).toISOString();

        sessions.set(sessionToken, {
          token: sessionToken,
          userId: found.id,
          csrfToken,
          expiresAt,
        });

        const payload: Session = {
          user: toPublicUser(found),
          csrf_token: csrfToken,
          expires_at: expiresAt,
          modules: { devices: true },
          environment,
        };

        sendJson(res, 200, payload, reqId, {
          'Set-Cookie': `fj_session=${sessionToken}; HttpOnly; SameSite=Strict; Path=/`,
        });
        return;
      }

      // Authenticate dashboard session for all remaining endpoints
      const cookies = parseCookies(req.headers.cookie);
      const sessToken = cookies['fj_session'];
      const storedSess = sessToken ? sessions.get(sessToken) : undefined;
      const currentUser = storedSess
        ? users.find((u) => u.id === storedSess.userId && !u.disabled)
        : undefined;

      if (!storedSess || !currentUser) {
        sendError(res, 401, 'UNAUTHORIZED', 'Authentication required', reqId);
        return;
      }

      // Enforce CSRF on every non-GET request
      if (method !== 'GET') {
        const csrfHeader = req.headers['x-csrf-token'];
        if (csrfHeader !== storedSess.csrfToken) {
          sendError(res, 403, 'CSRF_INVALID', 'Missing or invalid CSRF token', reqId);
          return;
        }
      }

      // GET /auth/me
      if (method === 'GET' && subPath === '/auth/me') {
        const payload: Session = {
          user: toPublicUser(currentUser),
          csrf_token: storedSess.csrfToken,
          expires_at: storedSess.expiresAt,
          modules: { devices: true },
          environment,
        };
        sendJson(res, 200, payload, reqId);
        return;
      }

      // POST /auth/logout
      if (method === 'POST' && subPath === '/auth/logout') {
        sessions.delete(storedSess.token);
        closeStreamsForSession(storedSess.token);
        res.writeHead(204, {
          'x-request-id': reqId,
          'Set-Cookie': 'fj_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0',
        });
        res.end();
        return;
      }

      // POST /auth/password
      if (method === 'POST' && subPath === '/auth/password') {
        const body = (await readJsonBody(req)) as Record<string, unknown> | undefined;
        if (
          !body ||
          hasUnknownKeys(body, ['current_password', 'new_password']) ||
          typeof body.current_password !== 'string' ||
          typeof body.new_password !== 'string' ||
          body.new_password.length < 10
        ) {
          sendError(res, 400, 'VALIDATION', 'Invalid password payload', reqId);
          return;
        }
        if (body.current_password !== currentUser.password) {
          sendError(res, 400, 'WRONG_PASSWORD', 'Current password is wrong', reqId);
          return;
        }
        currentUser.password = body.new_password;
        for (const [tok, s] of Array.from(sessions.entries())) {
          if (s.userId === currentUser.id && tok !== storedSess.token) {
            sessions.delete(tok);
            closeStreamsForSession(tok);
          }
        }
        recordActivity({
          actor_type: 'user',
          actor_id: currentUser.id,
          actor_name: currentUser.username,
          action: 'auth.password_changed',
          request_id: reqId,
        });
        res.writeHead(204, { 'x-request-id': reqId });
        res.end();
        return;
      }

      // GET /stream (SSE)
      if (method === 'GET' && subPath === '/stream') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
          'x-request-id': reqId,
        });
        res.write(': connected\n\n');
        const sub: SseSubscriber = {
          res,
          sessionToken: storedSess.token,
          userId: currentUser.id,
        };
        sseClients.add(sub);
        req.on('close', () => {
          sseClients.delete(sub);
        });
        return;
      }

      // /system/backups (admin)
      if (subPath === '/system/backups') {
        if (currentUser.role !== 'admin') {
          sendError(res, 403, 'FORBIDDEN', 'Admin only', reqId);
          return;
        }
        if (method === 'POST') {
          backups.unshift({ name: `farmjob-${backups.length + 1}.db`, size_bytes: 4096, created_at: new Date().toISOString() });
          sendJson(res, 201, backups[0], reqId);
          return;
        }
        sendJson(res, 200, { items: backups }, reqId);
        return;
      }

      // GET /overview
      if (method === 'GET' && subPath === '/overview') {
        sendJson(res, 200, buildOverview(), reqId);
        return;
      }

      // Helper for filtering devices
      const getFilteredSortedDevices = (): Device[] => {
        const q = (sp.get('q') ?? '').trim().toLowerCase();
        const approval = sp.get('approval') as Approval | null;
        const status = sp.get('status') as DeviceStatus | null;
        const outdatedParam = sp.get('outdated');
        const sort = (sp.get('sort') ?? 'created_at') as DeviceSortField;
        const order = (sp.get('order') ?? 'desc') as SortOrder;

        const list = devices.filter((d) => {
          if (q) {
            const hay = `${d.name} ${d.model} ${d.install_id}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          if (approval && d.approval !== approval) return false;
          if (status && d.status !== status) return false;
          if (outdatedParam === 'true' && !d.outdated) return false;
          if (outdatedParam === 'false' && d.outdated) return false;
          return true;
        });

        list.sort((a, b) => {
          let cmp = 0;
          if (sort === 'name') {
            cmp = a.name.localeCompare(b.name);
          } else if (sort === 'app_version') {
            cmp = compareDotVersions(a.app_version, b.app_version);
          } else if (sort === 'battery_level') {
            cmp = (a.battery_level ?? -1) - (b.battery_level ?? -1);
          } else if (sort === 'last_seen_at') {
            cmp = (a.last_seen_at ?? '').localeCompare(b.last_seen_at ?? '');
          } else {
            cmp = a.created_at.localeCompare(b.created_at);
          }
          return order === 'asc' ? cmp : -cmp;
        });

        return list.map((d) => toDeviceForRole(d, currentUser.role));
      };

      // GET /devices
      if (method === 'GET' && subPath === '/devices') {
        const list = getFilteredSortedDevices();
        const page = Math.max(1, Number.parseInt(sp.get('page') ?? '1', 10) || 1);
        const pageSize = Math.min(
          100,
          Math.max(1, Number.parseInt(sp.get('page_size') ?? '25', 10) || 25),
        );
        const start = (page - 1) * pageSize;
        sendJson(
          res,
          200,
          {
            items: list.slice(start, start + pageSize),
            total: list.length,
            page,
            page_size: pageSize,
          },
          reqId,
        );
        return;
      }

      // GET /devices/export.csv (operator+)
      if (method === 'GET' && subPath === '/devices/export.csv') {
        if (currentUser.role === 'viewer') {
          sendError(res, 403, 'FORBIDDEN', 'Operator role required', reqId);
          return;
        }
        const list = getFilteredSortedDevices();
        const header = [
          'id',
          'install_id',
          'name',
          'note',
          'model',
          'os_version',
          'app_version',
          'approval',
          'status',
          'battery_level',
          'free_disk_mb',
          'last_ip',
          'last_seen_at',
        ].join(',');
        const rows = list.map((d) =>
          [
            d.id,
            d.install_id,
            d.name,
            d.note,
            d.model,
            d.os_version,
            d.app_version,
            d.approval,
            d.status,
            d.battery_level,
            d.free_disk_mb,
            d.last_ip,
            d.last_seen_at,
          ]
            .map(csvCell)
            .join(','),
        );
        recordActivity({
          actor_type: 'user',
          actor_id: currentUser.id,
          actor_name: currentUser.username,
          action: 'devices.exported',
          details: { rows: list.length },
          request_id: reqId,
        });
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="devices.csv"',
          'x-request-id': reqId,
        });
        res.end([header, ...rows].join('\n'));
        return;
      }

      // /devices/:id routes
      const devMatch = /^\/devices\/([^/]+)(?:\/(approve|revoke|heartbeats))?$/.exec(
        subPath,
      );
      if (devMatch) {
        const devId = decodeURIComponent(devMatch[1]!);
        const subAction = devMatch[2];
        const idx = devices.findIndex((d) => d.id === devId);
        if (idx < 0) {
          sendError(res, 404, 'NOT_FOUND', 'Device not found', reqId);
          return;
        }
        const dev = devices[idx]!;

        if (!subAction && method === 'GET') {
          sendJson(res, 200, toDeviceForRole(dev, currentUser.role), reqId);
          return;
        }

        if (!subAction && method === 'PATCH') {
          if (currentUser.role === 'viewer') {
            sendError(res, 403, 'FORBIDDEN', 'Operator role required', reqId);
            return;
          }
          const body = (await readJsonBody(req)) as Record<string, unknown> | undefined;
          if (
            !body ||
            hasUnknownKeys(body, ['name', 'note']) ||
            Object.keys(body).length === 0
          ) {
            sendError(res, 400, 'VALIDATION', 'Invalid device patch', reqId);
            return;
          }
          if (
            body.name !== undefined &&
            (typeof body.name !== 'string' || body.name.length < 1 || body.name.length > 80)
          ) {
            sendError(res, 400, 'VALIDATION', 'Invalid device name', reqId);
            return;
          }
          if (
            body.note !== undefined &&
            (typeof body.note !== 'string' || body.note.length > 500)
          ) {
            sendError(res, 400, 'VALIDATION', 'Invalid device note', reqId);
            return;
          }
          const updated: Device = {
            ...dev,
            name: typeof body.name === 'string' ? body.name : dev.name,
            note: typeof body.note === 'string' ? body.note : dev.note,
            updated_at: new Date().toISOString(),
          };
          devices[idx] = updated;
          recordActivity({
            actor_type: 'user',
            actor_id: currentUser.id,
            actor_name: currentUser.username,
            action: 'device.updated',
            target_type: 'device',
            target_id: dev.id,
            device_id: dev.id,
            details: { name: updated.name },
            request_id: reqId,
          });
          broadcastSse('device.updated', updated);
          sendJson(res, 200, toDeviceForRole(updated, currentUser.role), reqId);
          return;
        }

        if (subAction === 'approve' && method === 'POST') {
          if (currentUser.role === 'viewer') {
            sendError(res, 403, 'FORBIDDEN', 'Operator role required', reqId);
            return;
          }
          if (dev.approval !== 'PENDING') {
            sendError(res, 409, 'INVALID_STATE', 'Device is not pending', reqId);
            return;
          }
          const updated: Device = {
            ...dev,
            approval: 'APPROVED',
            updated_at: new Date().toISOString(),
          };
          devices[idx] = updated;
          recordActivity({
            actor_type: 'user',
            actor_id: currentUser.id,
            actor_name: currentUser.username,
            action: 'device.approved',
            target_type: 'device',
            target_id: dev.id,
            device_id: dev.id,
            details: { approval: 'APPROVED' },
            request_id: reqId,
          });
          broadcastSse('device.updated', updated);
          broadcastSse('overview.changed', buildOverview());
          sendJson(res, 200, toDeviceForRole(updated, currentUser.role), reqId);
          return;
        }

        if (subAction === 'revoke' && method === 'POST') {
          if (currentUser.role === 'viewer') {
            sendError(res, 403, 'FORBIDDEN', 'Operator role required', reqId);
            return;
          }
          if (dev.approval === 'REVOKED') {
            sendError(res, 409, 'INVALID_STATE', 'Already revoked', reqId);
            return;
          }
          const nowIso = new Date().toISOString();
          const updated: Device = {
            ...dev,
            approval: 'REVOKED',
            status: 'OFFLINE',
            updated_at: nowIso,
          };
          devices[idx] = updated;
          alerts = alerts.map((al) =>
            al.device_id === dev.id && al.state !== 'RESOLVED'
              ? { ...al, state: 'RESOLVED', resolved_at: nowIso }
              : al,
          );
          recordActivity({
            actor_type: 'user',
            actor_id: currentUser.id,
            actor_name: currentUser.username,
            action: 'device.revoked',
            target_type: 'device',
            target_id: dev.id,
            device_id: dev.id,
            details: { approval: 'REVOKED' },
            request_id: reqId,
          });
          broadcastSse('device.updated', updated);
          broadcastSse('overview.changed', buildOverview());
          sendJson(res, 200, toDeviceForRole(updated, currentUser.role), reqId);
          return;
        }

        if (subAction === 'heartbeats' && method === 'GET') {
          const limit = Math.min(
            500,
            Math.max(1, Number.parseInt(sp.get('limit') ?? '100', 10) || 100),
          );
          const hbs = heartbeatsByDevice.get(dev.id) ?? [];
          sendJson(res, 200, { items: hbs.slice(0, limit) }, reqId);
          return;
        }
      }

      // Enrollment codes (operator+)
      if (subPath === '/enrollment-codes') {
        if (currentUser.role === 'viewer') {
          sendError(res, 403, 'FORBIDDEN', 'Operator role required', reqId);
          return;
        }
        if (method === 'GET') {
          sendJson(res, 200, pageOf(enrollmentCodes, sp), reqId);
          return;
        }
        if (method === 'POST') {
          const body = (await readJsonBody(req)) as Record<string, unknown> | undefined;
          if (
            !body ||
            hasUnknownKeys(body, ['label', 'ttl_minutes']) ||
            typeof body.label !== 'string' ||
            body.label.trim().length < 1 ||
            body.label.length > 80
          ) {
            sendError(res, 400, 'VALIDATION', 'Invalid enrollment code payload', reqId);
            return;
          }
          const ttl =
            body.ttl_minutes === undefined ? 60 : Number(body.ttl_minutes);
          if (!Number.isInteger(ttl) || ttl < 5 || ttl > 1440) {
            sendError(res, 400, 'VALIDATION', 'Invalid ttl_minutes', reqId);
            return;
          }
          const id = `enc-${String(enrollmentCodes.length + 1).padStart(2, '0')}`;
          const plain = `FJ-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
          const now = Date.now();
          const meta: EnrollmentCode = {
            id,
            label: body.label.trim(),
            created_by: currentUser.username,
            created_at: new Date(now).toISOString(),
            expires_at: new Date(now + ttl * 60_000).toISOString(),
            used_at: null,
            device_id: null,
          };
          enrollmentCodes.unshift(meta);
          plainCodeMap.set(plain, id);
          recordActivity({
            actor_type: 'user',
            actor_id: currentUser.id,
            actor_name: currentUser.username,
            action: 'enrollment_code.created',
            target_type: 'enrollment_code',
            target_id: id,
            details: { label: meta.label, ttl_minutes: ttl },
            request_id: reqId,
          });
          const created: EnrollmentCodeCreated = { ...meta, code: plain };
          sendJson(res, 201, created, reqId);
          return;
        }
      }

      // Alerts
      if (method === 'GET' && subPath === '/alerts') {
        const stFilter = sp.get('state') as AlertState | null;
        const typeFilter = sp.get('type') as AlertType | null;
        const page = Math.max(1, Number.parseInt(sp.get('page') ?? '1', 10) || 1);
        const pageSize = Math.min(
          100,
          Math.max(1, Number.parseInt(sp.get('page_size') ?? '25', 10) || 25),
        );
        const filtered = alerts.filter((a) => {
          if (stFilter && a.state !== stFilter) return false;
          if (typeFilter && a.type !== typeFilter) return false;
          return true;
        });
        const start = (page - 1) * pageSize;
        sendJson(
          res,
          200,
          {
            items: filtered.slice(start, start + pageSize),
            total: filtered.length,
            page,
            page_size: pageSize,
          },
          reqId,
        );
        return;
      }

      const alertAckMatch = /^\/alerts\/([^/]+)\/ack$/.exec(subPath);
      if (alertAckMatch && method === 'POST') {
        if (currentUser.role === 'viewer') {
          sendError(res, 403, 'FORBIDDEN', 'Operator role required', reqId);
          return;
        }
        const alertId = decodeURIComponent(alertAckMatch[1]!);
        const idx = alerts.findIndex((a) => a.id === alertId);
        if (idx < 0) {
          sendError(res, 404, 'NOT_FOUND', 'Alert not found', reqId);
          return;
        }
        const al = alerts[idx]!;
        if (al.state !== 'OPEN') {
          sendError(res, 409, 'INVALID_STATE', 'Alert is not OPEN', reqId);
          return;
        }
        const updated: Alert = {
          ...al,
          state: 'ACKED',
          acked_at: new Date().toISOString(),
          acked_by: currentUser.username,
        };
        alerts[idx] = updated;
        recordActivity({
          actor_type: 'user',
          actor_id: currentUser.id,
          actor_name: currentUser.username,
          action: 'alert.acked',
          target_type: 'alert',
          target_id: al.id,
          device_id: al.device_id,
          request_id: reqId,
        });
        broadcastSse('alert.updated', updated);
        broadcastSse('overview.changed', buildOverview());
        sendJson(res, 200, updated, reqId);
        return;
      }

      // Activity helper
      const getFilteredActivities = (): Activity[] => {
        const q = (sp.get('q') ?? '').trim().toLowerCase();
        const actorType = sp.get('actor_type') as ActorType | null;
        const action = (sp.get('action') ?? '').trim().toLowerCase();
        const deviceId = sp.get('device_id');
        const fromIso = sp.get('from');
        const toIso = sp.get('to');
        const fromTs = fromIso ? new Date(fromIso).getTime() : null;
        const toTs = toIso ? new Date(toIso).getTime() : null;

        return activities.filter((act) => {
          if (actorType && act.actor_type !== actorType) return false;
          if (action && !act.action.toLowerCase().includes(action)) return false;
          if (deviceId && act.device_id !== deviceId) return false;
          if (fromTs !== null && !Number.isNaN(fromTs) && new Date(act.at).getTime() < fromTs) {
            return false;
          }
          if (toTs !== null && !Number.isNaN(toTs) && new Date(act.at).getTime() > toTs) {
            return false;
          }
          if (q) {
            const hay = `${act.actor_name} ${act.action} ${act.target_id ?? ''} ${act.device_id ?? ''}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });
      };

      // GET /activity
      if (method === 'GET' && subPath === '/activity') {
        const list = getFilteredActivities();
        const page = Math.max(1, Number.parseInt(sp.get('page') ?? '1', 10) || 1);
        const pageSize = Math.min(
          100,
          Math.max(1, Number.parseInt(sp.get('page_size') ?? '25', 10) || 25),
        );
        const start = (page - 1) * pageSize;
        sendJson(
          res,
          200,
          {
            items: list.slice(start, start + pageSize),
            total: list.length,
            page,
            page_size: pageSize,
          },
          reqId,
        );
        return;
      }

      // GET /activity/export.csv (admin)
      if (method === 'GET' && subPath === '/activity/export.csv') {
        if (currentUser.role !== 'admin') {
          sendError(res, 403, 'FORBIDDEN', 'Admin role required', reqId);
          return;
        }
        const list = getFilteredActivities();
        const header = [
          'id',
          'at',
          'actor_type',
          'actor_name',
          'action',
          'target_type',
          'target_id',
          'device_id',
          'request_id',
        ].join(',');
        const rows = list.map((a) =>
          [
            a.id,
            a.at,
            a.actor_type,
            a.actor_name,
            a.action,
            a.target_type,
            a.target_id,
            a.device_id,
            a.request_id,
          ]
            .map(csvCell)
            .join(','),
        );
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="activity.csv"',
          'x-request-id': reqId,
        });
        res.end([header, ...rows].join('\n'));
        return;
      }

      // GET /system/metrics
      if (method === 'GET' && subPath === '/system/metrics') {
        const range = (sp.get('range') ?? '1h') as MetricRange;
        if (!['1h', '6h', '24h', '7d'].includes(range)) {
          sendError(res, 400, 'VALIDATION', 'Invalid range', reqId);
          return;
        }
        const stepMinutes =
          range === '1h' ? 2 : range === '6h' ? 10 : range === '24h' ? 40 : 280;
        const pts: MetricSample[] = metricSamples.map((s, idx) => ({
          ...s,
          at: isoOffset(-(metricSamples.length - 1 - idx) * stepMinutes),
        }));
        sendJson(
          res,
          200,
          {
            current: pts[pts.length - 1] ?? null,
            items: pts,
          },
          reqId,
        );
        return;
      }

      // /settings
      if (subPath === '/settings') {
        if (method === 'GET') {
          sendJson(res, 200, settings, reqId);
          return;
        }
        if (method === 'PATCH') {
          if (currentUser.role !== 'admin') {
            sendError(res, 403, 'FORBIDDEN', 'Admin role required', reqId);
            return;
          }
          const body = (await readJsonBody(req)) as Record<string, unknown> | undefined;
          if (
            !body ||
            hasUnknownKeys(body, [
              'version',
              'offline_after_seconds',
              'heartbeat_interval_seconds',
              'min_app_version',
              'cpu_alert_percent',
              'memory_alert_percent',
              'disk_alert_percent',
              'activity_retention_days',
            ]) ||
            typeof body.version !== 'number'
          ) {
            sendError(res, 400, 'VALIDATION', 'Invalid settings patch', reqId);
            return;
          }
          if (body.version !== settings.version) {
            sendError(res, 409, 'VERSION_CONFLICT', 'Settings version is stale', reqId);
            return;
          }
          const nextHb =
            typeof body.heartbeat_interval_seconds === 'number'
              ? body.heartbeat_interval_seconds
              : settings.heartbeat_interval_seconds;
          const nextOffline =
            typeof body.offline_after_seconds === 'number'
              ? body.offline_after_seconds
              : settings.offline_after_seconds;
          if (nextOffline < 2 * nextHb) {
            sendError(
              res,
              400,
              'VALIDATION',
              'offline_after_seconds must be at least 2x heartbeat_interval_seconds',
              reqId,
            );
            return;
          }
          if (
            body.min_app_version !== undefined &&
            body.min_app_version !== null &&
            (typeof body.min_app_version !== 'string' ||
              !/^[0-9]+(\.[0-9]+){0,3}$/.test(body.min_app_version))
          ) {
            sendError(res, 400, 'VALIDATION', 'Invalid min_app_version', reqId);
            return;
          }

          settings = {
            version: settings.version + 1,
            heartbeat_interval_seconds: nextHb,
            offline_after_seconds: nextOffline,
            min_app_version:
              body.min_app_version !== undefined
                ? (body.min_app_version as string | null)
                : settings.min_app_version,
            cpu_alert_percent:
              typeof body.cpu_alert_percent === 'number'
                ? body.cpu_alert_percent
                : settings.cpu_alert_percent,
            memory_alert_percent:
              typeof body.memory_alert_percent === 'number'
                ? body.memory_alert_percent
                : settings.memory_alert_percent,
            disk_alert_percent:
              typeof body.disk_alert_percent === 'number'
                ? body.disk_alert_percent
                : settings.disk_alert_percent,
            activity_retention_days:
              typeof body.activity_retention_days === 'number'
                ? body.activity_retention_days
                : settings.activity_retention_days,
            updated_at: new Date().toISOString(),
          };
          recomputeDevices();
          recordActivity({
            actor_type: 'user',
            actor_id: currentUser.id,
            actor_name: currentUser.username,
            action: 'settings.updated',
            details: { version: settings.version },
            request_id: reqId,
          });
          sendJson(res, 200, settings, reqId);
          return;
        }
      }

      // /users (admin)
      if (subPath === '/users') {
        if (currentUser.role !== 'admin') {
          sendError(res, 403, 'FORBIDDEN', 'Admin role required', reqId);
          return;
        }
        if (method === 'GET') {
          sendJson(res, 200, pageOf(users.map(toPublicUser), sp), reqId);
          return;
        }
        if (method === 'POST') {
          const body = (await readJsonBody(req)) as Record<string, unknown> | undefined;
          if (
            !body ||
            hasUnknownKeys(body, ['username', 'password', 'role']) ||
            typeof body.username !== 'string' ||
            !/^[a-z0-9._-]{3,32}$/.test(body.username) ||
            typeof body.password !== 'string' ||
            body.password.length < 10 ||
            !['admin', 'operator', 'viewer'].includes(String(body.role))
          ) {
            sendError(res, 400, 'VALIDATION', 'Invalid user creation payload', reqId);
            return;
          }
          if (users.some((u) => u.username === body.username)) {
            sendError(res, 409, 'USERNAME_TAKEN', 'Username already exists', reqId);
            return;
          }
          const created: StoredUser = {
            id: `usr-${crypto.randomUUID().slice(0, 8)}`,
            username: body.username,
            password: body.password,
            role: body.role as Role,
            disabled: false,
            created_at: new Date().toISOString(),
            last_login_at: null,
          };
          users.unshift(created);
          recordActivity({
            actor_type: 'user',
            actor_id: currentUser.id,
            actor_name: currentUser.username,
            action: 'user.created',
            target_type: 'user',
            target_id: created.id,
            details: { username: created.username, role: created.role },
            request_id: reqId,
          });
          sendJson(res, 201, toPublicUser(created), reqId);
          return;
        }
      }

      const userPatchMatch = /^\/users\/([^/]+)$/.exec(subPath);
      if (userPatchMatch && method === 'PATCH') {
        if (currentUser.role !== 'admin') {
          sendError(res, 403, 'FORBIDDEN', 'Admin role required', reqId);
          return;
        }
        const targetId = decodeURIComponent(userPatchMatch[1]!);
        const target = users.find((u) => u.id === targetId);
        if (!target) {
          sendError(res, 404, 'NOT_FOUND', 'User not found', reqId);
          return;
        }
        const body = (await readJsonBody(req)) as Record<string, unknown> | undefined;
        if (
          !body ||
          hasUnknownKeys(body, ['role', 'disabled', 'password']) ||
          Object.keys(body).length === 0
        ) {
          sendError(res, 400, 'VALIDATION', 'Invalid user patch', reqId);
          return;
        }
        const nextRole =
          body.role !== undefined ? (body.role as Role) : target.role;
        const nextDisabled =
          body.disabled !== undefined ? Boolean(body.disabled) : target.disabled;

        // Check LAST_ADMIN invariant
        const enabledAdminsAfter = users.filter((u) => {
          const r = u.id === target.id ? nextRole : u.role;
          const d = u.id === target.id ? nextDisabled : u.disabled;
          return r === 'admin' && !d;
        }).length;

        if (enabledAdminsAfter === 0) {
          sendError(res, 409, 'LAST_ADMIN', 'Cannot remove last enabled admin', reqId);
          return;
        }

        if (
          body.password !== undefined &&
          (typeof body.password !== 'string' || body.password.length < 10)
        ) {
          sendError(res, 400, 'VALIDATION', 'Password too short', reqId);
          return;
        }

        target.role = nextRole;
        target.disabled = nextDisabled;
        if (typeof body.password === 'string') {
          target.password = body.password;
        }

        // Delete target user's sessions per spec
        for (const [tok, s] of Array.from(sessions.entries())) {
          if (s.userId === target.id) {
            sessions.delete(tok);
          }
        }
        closeStreamsForUser(target.id);

        recordActivity({
          actor_type: 'user',
          actor_id: currentUser.id,
          actor_name: currentUser.username,
          action: 'user.updated',
          target_type: 'user',
          target_id: target.id,
          details: { username: target.username, role: target.role, disabled: target.disabled },
          request_id: reqId,
        });
        sendJson(res, 200, toPublicUser(target), reqId);
        return;
      }

      // GET /ai/tasks
      if (method === 'GET' && subPath === '/ai/tasks') {
        sendJson(
          res,
          200,
          {
            available: aiAvailable,
            items: aiAvailable ? aiTasks : [],
          },
          reqId,
        );
        return;
      }

      sendError(res, 404, 'NOT_FOUND', `Unknown endpoint ${subPath}`, reqId);
    })().catch((err: unknown) => {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          error: {
            code: 'INTERNAL_ERROR',
            message: err instanceof Error ? err.message : 'Server error',
            request_id: 'req-err',
          },
        }),
      );
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const addr = server.address() as AddressInfo;
  const port = addr.port;
  const url = `http://127.0.0.1:${port}`;

  return {
    server,
    port,
    url,
    reset,
    setAiAvailable: (available: boolean) => {
      aiAvailable = available;
    },
    setEnvironment: (env: AppEnvironment) => {
      environment = env;
    },
    bumpSettingsVersionExternally: (patch?: Partial<Settings>) => {
      settings = {
        ...settings,
        ...patch,
        version: settings.version + 1,
        updated_at: new Date().toISOString(),
      };
      recomputeDevices();
      return settings;
    },
    expireAllSessions: () => {
      sessions.clear();
      for (const sub of Array.from(sseClients)) {
        sseClients.delete(sub);
        try {
          sub.res.end();
        } catch {
          // ignore
        }
      }
    },
    dropSseConnections: () => {
      for (const sub of Array.from(sseClients)) {
        sseClients.delete(sub);
        try {
          sub.res.end();
        } catch {
          // ignore
        }
      }
    },
    emitSseEvent: (eventName: string, payload: unknown) => {
      broadcastSse(eventName, payload);
    },
    updateDeviceAndBroadcast: (id: string, patch: Partial<Device>) => {
      const idx = devices.findIndex((d) => d.id === id);
      if (idx < 0) return null;
      const updated: Device = {
        ...devices[idx]!,
        ...patch,
        updated_at: new Date().toISOString(),
      };
      devices[idx] = updated;
      broadcastSse('device.updated', updated);
      return updated;
    },
    openAlertAndBroadcast: (partial?: Partial<Alert>) => {
      const created: Alert = {
        id: `alt-live-${crypto.randomUUID().slice(0, 6)}`,
        type: 'HOST_CPU',
        state: 'OPEN',
        severity: 'critical',
        device_id: null,
        device_name: null,
        value: 96.4,
        opened_at: new Date().toISOString(),
        acked_at: null,
        acked_by: null,
        resolved_at: null,
        ...partial,
      };
      alerts.unshift(created);
      broadcastSse('alert.updated', created);
      broadcastSse('overview.changed', buildOverview());
      return created;
    },
    close: async () => {
      for (const sub of Array.from(sseClients)) {
        sseClients.delete(sub);
        try {
          sub.res.destroy();
        } catch {
          // ignore
        }
      }
      server.closeAllConnections();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    },
  };
}

if (import.meta.main) {
  const srv = await startMockServer();
  console.log(`Mock FarmJob API listening on ${srv.url}`);
}

import http from 'node:http';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type {
  AccessStatus,
  Account,
  AccountSortField,
  Activity,
  ActivityCategory,
  ActorType,
  AiTask,
  Alert,
  AlertState,
  AlertType,
  AppEnvironment,
  Approval,
  Change,
  ChangeEntry,
  Connection,
  DataChange,
  DataKind,
  Device,
  DeviceSortField,
  DeviceStatus,
  DuplicatePolicy,
  EnrollmentCode,
  EnrollmentCodeCreated,
  Group,
  GroupKind,
  Heartbeat,
  ImportFormat,
  ImportResult,
  Integration,
  ManagedPage,
  ManagedPageSortField,
  MetricRange,
  MetricSample,
  Overview,
  Permission,
  Role,
  RowError,
  RunState,
  Session,
  Settings,
  SortOrder,
  Source,
  Stats,
  SyncRun,
  SyncStatus,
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
  setDevicesEnabled: (enabled: boolean) => void;
  setIntegrationsConfigured: (configured: boolean) => void;
  bumpSettingsVersionExternally: (patch?: Partial<Settings>) => Settings;
  expireAllSessions: () => void;
  dropSseConnections: () => void;
  emitSseEvent: (eventName: string, payload: unknown) => void;
  emitDataChanged: (kinds: DataChange[]) => void;
  updateDeviceAndBroadcast: (id: string, patch: Partial<Device>) => Device | null;
  updateAccountAndBroadcast: (id: string, patch: Partial<Account>) => Account | null;
  openAlertAndBroadcast: (partial?: Partial<Alert>) => Alert;
}

const VALID_ACCESS_STATUSES = new Set<AccessStatus>([
  'AUTHORIZED',
  'PENDING',
  'EXPIRED',
  'REVOKED',
]);

const AUDIT_ACTION_PATTERNS = [
  /^auth\./,
  /^user\./,
  /^settings\./,
  /^backup\./,
  /^integration\./,
  /\.exported$/,
  /\.deleted$/,
];

function classifyActivityCategory(action: string): ActivityCategory {
  return AUDIT_ACTION_PATTERNS.some((re) => re.test(action)) ? 'audit' : 'operations';
}

const FORBIDDEN_KEY_RE =
  /^(pass(word|wd)?|pwd|cookie(s)?|c_user|xs|fb_dtsg|session(_id|_token)?|2fa|two_?factor|totp|otp|secret|access_?token|refresh_?token|token|auth_?token|bearer)$/i;

const FORBIDDEN_VALUE_RE =
  /(\bc_user=\d+|\bxs=[^;\s]+|EAAG[A-Za-z0-9]{10,}|EAAB[A-Za-z0-9]{10,}|EAA[A-Za-z0-9]{20,}|eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.|otpauth:\/\/)/i;

const UID_RE = /^[0-9]{5,20}$/;

const PERMISSIONS_MATRIX: Permission[] = [
  { key: 'devices.view', roles: ['admin', 'operator', 'viewer'] },
  { key: 'devices.edit', roles: ['admin', 'operator'] },
  { key: 'devices.export', roles: ['admin', 'operator'] },
  { key: 'enrollment.manage', roles: ['admin', 'operator'] },
  { key: 'groups.manage', roles: ['admin', 'operator'] },
  { key: 'accounts.view', roles: ['admin', 'operator', 'viewer'] },
  { key: 'accounts.edit', roles: ['admin', 'operator'] },
  { key: 'accounts.import', roles: ['admin', 'operator'] },
  { key: 'accounts.export', roles: ['admin', 'operator'] },
  { key: 'accounts.delete', roles: ['admin'] },
  { key: 'pages.view', roles: ['admin', 'operator', 'viewer'] },
  { key: 'pages.edit', roles: ['admin', 'operator'] },
  { key: 'pages.import', roles: ['admin', 'operator'] },
  { key: 'pages.export', roles: ['admin', 'operator'] },
  { key: 'pages.delete', roles: ['admin'] },
  { key: 'sync.view', roles: ['admin', 'operator', 'viewer'] },
  { key: 'integrations.manage', roles: ['admin'] },
  { key: 'alerts.view', roles: ['admin', 'operator', 'viewer'] },
  { key: 'alerts.ack', roles: ['admin', 'operator'] },
  { key: 'activity.view', roles: ['admin', 'operator', 'viewer'] },
  { key: 'activity.export', roles: ['admin'] },
  { key: 'system.view', roles: ['admin', 'operator', 'viewer'] },
  { key: 'settings.view', roles: ['admin', 'operator', 'viewer'] },
  { key: 'settings.edit', roles: ['admin'] },
  { key: 'users.manage', roles: ['admin'] },
  { key: 'backups.manage', roles: ['admin'] },
];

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
  const page = Math.max(1, Number.parseInt(sp.get('page') ?? '1', 10) || 1);
  const page_size = Math.min(
    100,
    Math.max(1, Number.parseInt(sp.get('page_size') ?? '25', 10) || 25),
  );
  return {
    items: all.slice((page - 1) * page_size, page * page_size),
    page,
    page_size,
    total: all.length,
  };
}

function hasUnknownKeys(obj: Record<string, unknown>, allowed: readonly string[]): boolean {
  const allowedSet = new Set(allowed);
  return Object.keys(obj).some((k) => !allowedSet.has(k));
}

function parseCsvRows(content: string): string[][] {
  const firstLine = content.split(/\r?\n/, 1)[0] ?? '';
  const delim =
    firstLine.includes('\t')
      ? '\t'
      : firstLine.includes(';') && !firstLine.includes(',')
        ? ';'
        : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < content.length; i++) {
    const ch = content[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (content[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (content[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => !(r.length === 1 && r[0]!.trim() === ''));
}

function buildOpenApiDoc(): Record<string, unknown> {
  return {
    openapi: '3.1.0',
    info: {
      title: 'FarmJob Console API',
      version: '1.4.0',
      description:
        'Centralized management API for phones, accounts, authorized pages, groups, sync runs, and Meta OAuth integrations.',
    },
    servers: [{ url: '/api/v1' }],
    security: [{ session: [] }],
    paths: {
      '/health/live': {
        get: { security: [], summary: 'Process is up', responses: { '200': { description: 'OK' } } },
      },
      '/health/ready': {
        get: { security: [], summary: 'DB reachable and migrated', responses: { '200': { description: 'OK' } } },
      },
      '/auth/login': {
        post: { security: [], summary: 'Sign in with username and password', responses: { '200': { description: 'Session' } } },
      },
      '/auth/me': {
        get: { summary: 'Current session', responses: { '200': { description: 'Session' } } },
      },
      '/overview': {
        get: { summary: 'Dashboard numbers', responses: { '200': { description: 'Overview' } } },
      },
      '/devices': {
        get: { summary: 'List phones with filters, sorting, and server paging', responses: { '200': { description: 'DeviceList' } } },
      },
      '/devices/bulk': {
        post: { summary: 'Bulk set_group, approve, or revoke phones', responses: { '200': { description: 'BulkResult' } } },
      },
      '/devices/scan': {
        post: { summary: 'Scan LAN for mDNS/Bonjour devices', responses: { '200': { description: 'ScanResult' } } },
      },
      '/devices/{id}/connections': {
        get: { summary: 'Device online connection periods', responses: { '200': { description: 'ConnectionList' } } },
      },
      '/groups': {
        get: { summary: 'List device or account groups', responses: { '200': { description: 'GroupList' } } },
        post: { summary: 'Create group (operator+)', responses: { '201': { description: 'Group' } } },
      },
      '/accounts': {
        get: { summary: 'List managed accounts with server paging', responses: { '200': { description: 'AccountList' } } },
        post: { summary: 'Create account metadata record (operator+)', responses: { '201': { description: 'Account' } } },
      },
      '/accounts/bulk': {
        post: { summary: 'Bulk set_group, set_status, or delete (admin) accounts', responses: { '200': { description: 'BulkResult' } } },
      },
      '/accounts/{id}/history': {
        get: { summary: 'Account change history (old -> new)', responses: { '200': { description: 'ChangeList' } } },
      },
      '/accounts/{id}/pages': {
        get: { summary: 'List pages managed by this account', responses: { '200': { description: 'ManagedPageList' } } },
      },
      '/pages': {
        get: { summary: 'List authorized pages with server paging', responses: { '200': { description: 'ManagedPageList' } } },
        post: { summary: 'Create page metadata record (operator+)', responses: { '201': { description: 'ManagedPage' } } },
      },
      '/pages/bulk': {
        post: { summary: 'Bulk set_account, set_status, or delete (admin) pages', responses: { '200': { description: 'BulkResult' } } },
      },
      '/pages/{id}/history': {
        get: { summary: 'Page change history (old -> new)', responses: { '200': { description: 'ChangeList' } } },
      },
      '/imports': {
        post: { summary: 'Dry-run or apply TXT/CSV/JSON import for accounts or pages', responses: { '200': { description: 'ImportResult' } } },
      },
      '/sync/status': {
        get: { summary: 'Freshness of phones, accounts, pages, and active sync runs', responses: { '200': { description: 'SyncStatus' } } },
      },
      '/sync/runs': {
        get: { summary: 'Import and API sync run history', responses: { '200': { description: 'SyncRunList' } } },
      },
      '/sync/runs/{id}/errors': {
        get: { summary: 'Row-level errors for a sync run', responses: { '200': { description: 'RowErrorList' } } },
      },
      '/integrations': {
        get: { summary: 'Meta OAuth integration configuration and connections (admin)', responses: { '200': { description: 'Integrations' } } },
      },
      '/integrations/meta/authorize': {
        post: { summary: 'Start official Meta OAuth code flow (admin)', responses: { '200': { description: 'Authorize' } } },
      },
      '/stats': {
        get: { summary: 'Aggregated statistics for 7, 30, or 90 UTC days', responses: { '200': { description: 'Stats' } } },
      },
      '/permissions': {
        get: { summary: 'Role permission matrix enforced by the server', responses: { '200': { description: 'PermissionList' } } },
      },
      '/activity': {
        get: { summary: 'Operations and audit log', responses: { '200': { description: 'ActivityList' } } },
      },
      '/alerts': {
        get: { summary: 'Operational alerts', responses: { '200': { description: 'AlertList' } } },
      },
      '/system/metrics': {
        get: { summary: 'Ubuntu host CPU, RAM, disk, load metrics', responses: { '200': { description: 'Metrics' } } },
      },
      '/system/backups': {
        get: { summary: 'List online SQLite backups (admin)', responses: { '200': { description: 'BackupList' } } },
        post: { summary: 'Create verified online backup (admin)', responses: { '201': { description: 'Backup' } } },
      },
      '/settings': {
        get: { summary: 'System settings', responses: { '200': { description: 'Settings' } } },
        patch: { summary: 'Update system settings (admin)', responses: { '200': { description: 'Settings' } } },
      },
      '/users': {
        get: { summary: 'List console users (admin)', responses: { '200': { description: 'UserList' } } },
        post: { summary: 'Create console user (admin)', responses: { '201': { description: 'User' } } },
      },
      '/stream': {
        get: { summary: 'Server-Sent Events live stream', responses: { '200': { description: 'text/event-stream' } } },
      },
    },
    components: {
      schemas: { Health: { type: 'object', properties: { status: { const: 'ok' } } } },
      responses: { Error: { description: 'Error' } },
      parameters: { id: { name: 'id', in: 'path', required: true, schema: { type: 'string' } } },
      securitySchemes: {
        session: { type: 'apiKey', in: 'cookie', name: 'fj_session' },
        device: { type: 'http', scheme: 'bearer' },
      },
    },
  };
}

export async function startMockServer(opts?: {
  environment?: AppEnvironment;
  devicesEnabled?: boolean;
  integrationsConfigured?: boolean;
}): Promise<MockServerInstance> {
  const baseNow = Date.now();
  const isoOffset = (deltaMinutes: number) =>
    new Date(baseNow + deltaMinutes * 60_000).toISOString();

  let environment: AppEnvironment = opts?.environment ?? 'production';
  let devicesEnabled = opts?.devicesEnabled ?? true;
  let integrationsConfigured = opts?.integrationsConfigured ?? false;

  let users: StoredUser[] = [];
  let sessions = new Map<string, StoredSession>();
  let groups: Group[] = [];
  let devices: Device[] = [];
  let heartbeatsByDevice = new Map<string, Heartbeat[]>();
  let connectionsByDevice = new Map<string, Connection[]>();
  let enrollmentCodes: EnrollmentCode[] = [];
  let accounts: Account[] = [];
  let pages: ManagedPage[] = [];
  let accountHistory = new Map<string, Change[]>();
  let pageHistory = new Map<string, Change[]>();
  let syncRuns: SyncRun[] = [];
  let syncRunErrors = new Map<string, RowError[]>();
  let integrations: Integration[] = [];
  let pendingOauthStates = new Map<string, { sessionToken: string; createdAt: number }>();
  let alerts: Alert[] = [];
  let activities: Activity[] = [];
  let activitySeq = 100;
  let changeSeq = 500;
  let backups: Array<{ name: string; size_bytes: number; created_at: string }> = [];
  let settings!: Settings;
  let aiAvailable = true;
  let aiTasks: AiTask[] = [];
  let metricSamples: MetricSample[] = [];
  const sseClients = new Set<SseSubscriber>();

  const recomputeGroupMembers = () => {
    groups = groups.map((g) => ({
      ...g,
      members:
        g.kind === 'device'
          ? devices.filter((d) => d.group_id === g.id).length
          : accounts.filter((a) => a.group_id === g.id).length,
    }));
  };

  const recomputeAccountPageCounts = () => {
    accounts = accounts.map((a) => {
      const owned = pages.filter((p) => p.account_id === a.id);
      return {
        ...a,
        pages_count: owned.length,
        live_count: owned.filter((p) => p.check_status === 'LIVE').length,
        die_count: owned.filter((p) => p.check_status === 'DIE').length,
        unknown_count: owned.filter((p) => !['LIVE', 'DIE'].includes(p.check_status)).length,
      };
    });
  };

  const recomputeDevices = () => {
    devices = devices.map((d) => ({
      ...d,
      outdated: isVersionOutdated(d.app_version, settings.min_app_version),
      status: d.approval !== 'APPROVED' ? 'OFFLINE' : d.status,
    }));
  };

  const countByAccessStatus = (rows: Array<{ status: AccessStatus }>) => ({
    total: rows.length,
    authorized: rows.filter((r) => r.status === 'AUTHORIZED').length,
    pending: rows.filter((r) => r.status === 'PENDING').length,
    expired: rows.filter((r) => r.status === 'EXPIRED').length,
    revoked: rows.filter((r) => r.status === 'REVOKED').length,
  });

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

    const cutoff24h = Date.now() - 24 * 3_600_000;
    const sync_failed_24h = syncRuns.filter(
      (r) => r.state === 'FAILED' && new Date(r.started_at).getTime() >= cutoff24h,
    ).length;

    return {
      devices: devicesEnabled
        ? {
            total: active.length,
            online,
            offline,
            pending,
            outdated,
          }
        : null,
      alerts_open: alerts.filter((a) => a.state === 'OPEN').length,
      versions: devicesEnabled ? versions : [],
      events_24h: devicesEnabled ? events_24h : [],
      metrics: metricSamples[metricSamples.length - 1] ?? null,
      accounts: countByAccessStatus(accounts),
      pages: countByAccessStatus(pages),
      sync_failed_24h,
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

  const broadcastDataChanged = (kinds: DataChange[]) => {
    if (kinds.length === 0) return;
    broadcastSse('data.changed', { kinds: Array.from(new Set(kinds)) });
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

  const addHistory = (
    map: Map<string, Change[]>,
    entityId: string,
    actorName: string,
    action: Change['action'],
    changes: ChangeEntry[],
    runId: string | null = null,
  ) => {
    const list = map.get(entityId) ?? [];
    list.unshift({
      id: ++changeSeq,
      at: new Date().toISOString(),
      actor_name: actorName,
      action,
      run_id: runId,
      changes,
    });
    map.set(entityId, list);
  };

  const reset = () => {
    sessions = new Map();
    pendingOauthStates = new Map();
    aiAvailable = true;
    activitySeq = 100;
    changeSeq = 500;
    backups = [];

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

    groups = [
      {
        id: 'grp-dev-rack-a',
        kind: 'device',
        name: 'Rack A',
        note: 'Primary rack in room 1',
        members: 0,
        created_at: isoOffset(-8000),
        updated_at: isoOffset(-200),
      },
      {
        id: 'grp-dev-rack-b',
        kind: 'device',
        name: 'Rack B',
        note: 'Overflow shelf',
        members: 0,
        created_at: isoOffset(-7000),
        updated_at: isoOffset(-180),
      },
      {
        id: 'grp-acc-brand',
        kind: 'account',
        name: 'Brand Core',
        note: 'Main owned brand profiles',
        members: 0,
        created_at: isoOffset(-6000),
        updated_at: isoOffset(-150),
      },
      {
        id: 'grp-acc-support',
        kind: 'account',
        name: 'Support Ops',
        note: 'Customer service accounts',
        members: 0,
        created_at: isoOffset(-5000),
        updated_at: isoOffset(-120),
      },
    ];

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
      const grp = i < 7 ? groups[0]! : i < 11 ? groups[1]! : null;
      return {
        id: `dev-${num}`,
        install_id: `00000000-0000-4000-8000-0000000000${num}`,
        name: `Rack-A-iOS-${num}`,
        note:
          i === 0
            ? 'Primary staging verification unit'
            : i === 4
              ? 'Check USB power rail'
              : '',
        model: models[i % models.length]!,
        os_version: i % 2 === 0 ? '18.2.1' : '17.7.2',
        app_version: appVersion,
        app_build:
          appVersion === '1.4.2' ? '420' : appVersion === '1.4.0' ? '401' : '385',
        approval,
        status,
        outdated: isVersionOutdated(appVersion, settings.min_app_version),
        battery_level:
          approval === 'PENDING'
            ? null
            : Math.round((0.42 + ((i * 7) % 55) / 100) * 100) / 100,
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
        group_id: grp?.id ?? null,
        group_name: grp?.name ?? null,
        source: 'enrollment' as const,
        deleted_at: null,
        deleted_by: null,
        last_sync_at: i < 5 ? isoOffset(-60 + i * 10) : null,
        sync_page_count: i < 5 ? 3 + i : 0,
        account_uid: i < 5 ? `10000000000${num}` : null,
      };
    });

    heartbeatsByDevice = new Map();
    connectionsByDevice = new Map();
    for (const dev of devices) {
      if (dev.approval === 'PENDING') {
        heartbeatsByDevice.set(dev.id, []);
        connectionsByDevice.set(dev.id, []);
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

      const conns: Connection[] = [
        {
          started_at: isoOffset(-240),
          ended_at: dev.status === 'ONLINE' ? null : isoOffset(-45),
          duration_seconds: dev.status === 'ONLINE' ? 14_400 : 11_700,
          app_version: dev.app_version,
          network: dev.network ?? 'wifi',
        },
        {
          started_at: isoOffset(-960),
          ended_at: isoOffset(-300),
          duration_seconds: 39_600,
          app_version: '1.4.0',
          network: 'wifi',
        },
      ];
      connectionsByDevice.set(dev.id, conns);
    }

    accounts = [
      {
        id: 'acc-01',
        uid: '100001111111111',
        name: 'Minh Brand Owner',
        group_id: 'grp-acc-brand',
        group_name: 'Brand Core',
        device_id: 'dev-01',
        device_name: 'Rack-A-iOS-01',
        pages_count: 2,
        live_count: 2,
        die_count: 0,
        unknown_count: 0,
        status: 'AUTHORIZED',
        note: 'Verified Meta OAuth owner',
        source: 'api',
        synced_at: isoOffset(-20),
        created_at: isoOffset(-4200),
        updated_at: isoOffset(-20),
      },
      {
        id: 'acc-02',
        uid: '100002222222222',
        name: 'Lan Support Desk',
        group_id: 'grp-acc-support',
        group_name: 'Support Ops',
        device_id: 'dev-02',
        device_name: 'Rack-A-iOS-02',
        pages_count: 1,
        live_count: 0,
        die_count: 0,
        unknown_count: 1,
        status: 'EXPIRED',
        note: 'Token expired, needs Meta reconnect',
        source: 'import',
        synced_at: isoOffset(-1500),
        created_at: isoOffset(-3800),
        updated_at: isoOffset(-90),
      },
      {
        id: 'acc-03',
        uid: '100003333333333',
        name: 'Huy Regional Admin',
        group_id: 'grp-acc-brand',
        group_name: 'Brand Core',
        device_id: null,
        device_name: null,
        pages_count: 1,
        live_count: 0,
        die_count: 1,
        unknown_count: 0,
        status: 'PENDING',
        note: 'Waiting authorization confirmation',
        source: 'manual',
        synced_at: null,
        created_at: isoOffset(-1200),
        updated_at: isoOffset(-60),
      },
      {
        id: 'acc-04',
        uid: '100004444444444',
        name: 'Archived Partner',
        group_id: null,
        group_name: null,
        device_id: null,
        device_name: null,
        pages_count: 0,
        live_count: 0,
        die_count: 0,
        unknown_count: 0,
        status: 'REVOKED',
        note: 'Access withdrawn by owner',
        source: 'manual',
        synced_at: isoOffset(-3000),
        created_at: isoOffset(-5000),
        updated_at: isoOffset(-300),
      },
    ];

    pages = [
      {
        id: 'pg-01',
        uid: '200001111111111',
        name: 'FarmJob Official Store',
        account_id: 'acc-01',
        account_uid: '100001111111111',
        account_name: 'Minh Brand Owner',
        avatar: null,
        check_status: 'LIVE' as const,
        permission_status: 'UNKNOWN',
        last_checked_at: isoOffset(-10),
        status: 'AUTHORIZED',
        note: 'Primary storefront page',
        source: 'api',
        synced_at: isoOffset(-20),
        created_at: isoOffset(-4000),
        updated_at: isoOffset(-20),
      },
      {
        id: 'pg-02',
        uid: '200002222222222',
        name: 'FarmJob Community Hub',
        account_id: 'acc-01',
        account_uid: '100001111111111',
        account_name: 'Minh Brand Owner',
        avatar: null,
        check_status: 'LIVE' as const,
        permission_status: 'UNKNOWN',
        last_checked_at: isoOffset(-10),
        status: 'AUTHORIZED',
        note: 'Announcements and updates',
        source: 'api',
        synced_at: isoOffset(-20),
        created_at: isoOffset(-3900),
        updated_at: isoOffset(-25),
      },
      {
        id: 'pg-03',
        uid: '200003333333333',
        name: 'Customer Support Vietnam',
        account_id: 'acc-02',
        account_uid: '100002222222222',
        account_name: 'Lan Support Desk',
        avatar: null,
        check_status: 'UNKNOWN' as const,
        permission_status: 'UNKNOWN',
        last_checked_at: null,
        status: 'EXPIRED',
        note: 'Refresh permission needed',
        source: 'import',
        synced_at: isoOffset(-1500),
        created_at: isoOffset(-3200),
        updated_at: isoOffset(-100),
      },
      {
        id: 'pg-04',
        uid: '200004444444444',
        name: 'Unassigned Promo Page',
        account_id: null,
        account_uid: null,
        account_name: null,
        avatar: null,
        check_status: 'UNKNOWN' as const,
        permission_status: 'UNKNOWN',
        last_checked_at: null,
        status: 'PENDING',
        note: 'Assign managing account',
        source: 'manual',
        synced_at: null,
        created_at: isoOffset(-800),
        updated_at: isoOffset(-45),
      },
      {
        id: 'pg-05',
        uid: '200005555555555',
        name: 'Legacy Campaign Page',
        account_id: 'acc-03',
        account_uid: '100003333333333',
        account_name: 'Huy Regional Admin',
        avatar: null,
        check_status: 'DIE' as const,
        permission_status: 'UNKNOWN',
        last_checked_at: isoOffset(-500),
        status: 'REVOKED',
        note: 'Old page revoked',
        source: 'import',
        synced_at: isoOffset(-2000),
        created_at: isoOffset(-3500),
        updated_at: isoOffset(-210),
      },
    ];

    accountHistory = new Map([
      [
        'acc-01',
        [
          {
            id: 402,
            at: isoOffset(-20),
            actor_name: 'admin',
            action: 'synced',
            run_id: 'run-01',
            changes: [{ field: 'status', old: 'PENDING', new: 'AUTHORIZED' }],
          },
          {
            id: 401,
            at: isoOffset(-4200),
            actor_name: 'admin',
            action: 'created',
            run_id: null,
            changes: [{ field: 'name', old: null, new: 'Minh Brand Owner' }],
          },
        ],
      ],
    ]);

    pageHistory = new Map([
      [
        'pg-01',
        [
          {
            id: 412,
            at: isoOffset(-20),
            actor_name: 'admin',
            action: 'synced',
            run_id: 'run-01',
            changes: [{ field: 'status', old: 'PENDING', new: 'AUTHORIZED' }],
          },
          {
            id: 411,
            at: isoOffset(-4000),
            actor_name: 'operator',
            action: 'created',
            run_id: null,
            changes: [{ field: 'name', old: null, new: 'FarmJob Official Store' }],
          },
        ],
      ],
    ]);

    syncRuns = [
      {
        id: 'run-01',
        source: 'api',
        kind: 'pages',
        state: 'SUCCESS',
        actor_name: 'admin',
        file_name: null,
        integration_id: 'int-01',
        started_at: isoOffset(-21),
        finished_at: isoOffset(-20),
        total: 2,
        created: 0,
        updated: 2,
        unchanged: 0,
        skipped: 0,
        failed: 0,
        error_code: null,
      },
      {
        id: 'run-02',
        source: 'import',
        kind: 'accounts',
        state: 'PARTIAL',
        actor_name: 'operator',
        file_name: 'accounts-batch.csv',
        integration_id: null,
        started_at: isoOffset(-95),
        finished_at: isoOffset(-94),
        total: 4,
        created: 2,
        updated: 1,
        unchanged: 0,
        skipped: 0,
        failed: 1,
        error_code: null,
      },
      {
        id: 'run-03',
        source: 'api',
        kind: 'pages',
        state: 'FAILED',
        actor_name: 'admin',
        file_name: null,
        integration_id: 'int-02',
        started_at: isoOffset(-180),
        finished_at: isoOffset(-179),
        total: 0,
        created: 0,
        updated: 0,
        unchanged: 0,
        skipped: 0,
        failed: 0,
        error_code: 'TOKEN_EXPIRED',
      },
    ];

    syncRunErrors = new Map([
      [
        'run-02',
        [
          { line: 4, uid: 'bad-uid', code: 'INVALID_UID' },
        ],
      ],
    ]);

    integrations = [
      {
        id: 'int-01',
        provider: 'meta',
        external_id: 'asid_987654321001',
        name: 'Minh Meta Business',
        state: 'CONNECTED',
        scopes: ['public_profile', 'pages_show_list'],
        account_id: 'acc-01',
        account_name: 'Minh Brand Owner',
        pages_count: 2,
        connected_at: isoOffset(-4200),
        expires_at: isoOffset(60 * 24 * 45),
        last_sync_at: isoOffset(-20),
        last_error: null,
      },
      {
        id: 'int-02',
        provider: 'meta',
        external_id: 'asid_987654321002',
        name: 'Lan Support Meta',
        state: 'EXPIRED',
        scopes: ['public_profile', 'pages_show_list'],
        account_id: 'acc-02',
        account_name: 'Lan Support Desk',
        pages_count: 1,
        connected_at: isoOffset(-9000),
        expires_at: isoOffset(-180),
        last_sync_at: isoOffset(-1500),
        last_error: 'TOKEN_EXPIRED',
      },
    ];

    recomputeGroupMembers();
    recomputeAccountPageCounts();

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
        id: 99,
        at: isoOffset(-3),
        actor_type: 'user',
        actor_id: 'usr-admin',
        actor_name: 'admin',
        action: 'settings.updated',
        target_type: 'settings',
        target_id: 'global',
        device_id: null,
        details: { fields: ['cpu_alert_percent'] },
        request_id: 'req-seed-99',
      },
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
        details: {},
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
        details: {},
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
        details: {},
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
        id: 'FJ-11',
        title: 'Redesign dashboard around phones, accounts, and authorized pages',
        priority: 'P0',
        state: 'RUNNING',
        owner: 'Gemini',
        reviewer: 'Claude',
        branch: 'feat/fj-11-frontend',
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
    sendJson(
      res,
      status,
      {
        error: {
          code,
          message,
          request_id: reqId,
        },
      },
      reqId,
    );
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

      // Meta OAuth callback (no CSRF, cookie-checked state)
      if (method === 'GET' && subPath === '/integrations/meta/callback') {
        const cookies = parseCookies(req.headers.cookie);
        const sessToken = cookies['fj_session'];
        const state = sp.get('state') ?? '';
        const err = sp.get('error');
        const pending = state ? pendingOauthStates.get(state) : undefined;
        if (pending) pendingOauthStates.delete(state);

        if (err === 'access_denied') {
          res.writeHead(302, { Location: '/#/integrations?result=denied', 'x-request-id': reqId });
          res.end();
          return;
        }
        if (
          !pending ||
          !sessToken ||
          pending.sessionToken !== sessToken ||
          Date.now() - pending.createdAt > 10 * 60_000
        ) {
          res.writeHead(302, { Location: '/#/integrations?result=failed', 'x-request-id': reqId });
          res.end();
          return;
        }
        const nowIso = new Date().toISOString();
        const created: Integration = {
          id: `int-${String(integrations.length + 1).padStart(2, '0')}`,
          provider: 'meta',
          external_id: `asid_${Date.now().toString().slice(-10)}`,
          name: 'Connected Meta Owner',
          state: 'CONNECTED',
          scopes: ['public_profile', 'pages_show_list'],
          account_id: null,
          account_name: null,
          pages_count: 0,
          connected_at: nowIso,
          expires_at: new Date(Date.now() + 60 * 24 * 3600_000).toISOString(),
          last_sync_at: null,
          last_error: null,
        };
        integrations.unshift(created);
        broadcastDataChanged(['integrations']);
        res.writeHead(302, { Location: '/#/integrations?result=connected', 'x-request-id': reqId });
        res.end();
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
          modules: { devices: devicesEnabled },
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
          sendError(res, 403, 'CSRF', 'Missing or invalid CSRF token', reqId);
          return;
        }
      }

      // GET /auth/me
      if (method === 'GET' && subPath === '/auth/me') {
        const payload: Session = {
          user: toPublicUser(currentUser),
          csrf_token: storedSess.csrfToken,
          expires_at: storedSess.expiresAt,
          modules: { devices: devicesEnabled },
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

      // GET /openapi.json
      if (method === 'GET' && subPath === '/openapi.json') {
        sendJson(res, 200, buildOpenApiDoc(), reqId);
        return;
      }

      // GET /stream (SSE)
      if (method === 'GET' && subPath === '/stream') {
        const csrfHeader = req.headers['x-csrf-token'];
        if (csrfHeader !== undefined && csrfHeader !== storedSess.csrfToken) {
          sendError(res, 403, 'CSRF', 'CSRF mismatch on stream', reqId);
          return;
        }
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
          const item = {
            name: `farmjob-${backups.length + 1}.db`,
            size_bytes: 4096,
            created_at: new Date().toISOString(),
          };
          backups.unshift(item);
          recordActivity({
            actor_type: 'user',
            actor_id: currentUser.id,
            actor_name: currentUser.username,
            action: 'backup.created',
            target_type: 'backup',
            target_id: item.name,
            request_id: reqId,
          });
          sendJson(res, 201, item, reqId);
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

      // Optional devices module guard
      if (
        !devicesEnabled &&
        (subPath === '/devices' ||
          subPath.startsWith('/devices/') ||
          subPath === '/enrollment-codes')
      ) {
        sendError(res, 404, 'MODULE_DISABLED', 'Devices module is disabled', reqId);
        return;
      }

      // Helper for filtering devices
      const getFilteredSortedDevices = (): Device[] => {
        const q = (sp.get('q') ?? '').trim().toLowerCase();
        const approval = sp.get('approval') as Approval | null;
        const status = sp.get('status') as DeviceStatus | null;
        const outdatedParam = sp.get('outdated');
        const groupId = sp.get('group_id');
        const idsParam = sp.get('ids');
        const idsSet = idsParam
          ? new Set(idsParam.split(',').map((s) => s.trim()).filter(Boolean))
          : null;
        const sort = (sp.get('sort') ?? 'created_at') as DeviceSortField;
        const order = (sp.get('order') ?? 'desc') as SortOrder;

        const list = devices.filter((d) => {
          if (idsSet && !idsSet.has(d.id)) return false;
          if (q) {
            const hay = `${d.name} ${d.model} ${d.install_id}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          if (approval && d.approval !== approval) return false;
          if (status && d.status !== status) return false;
          if (outdatedParam === 'true' && !d.outdated) return false;
          if (outdatedParam === 'false' && d.outdated) return false;
          if (groupId === 'none' && d.group_id !== null) return false;
          if (groupId && groupId !== 'none' && d.group_id !== groupId) return false;
          return true;
        });

        list.sort((a, b) => {
          let cmp = 0;
          if (sort === 'name') {
            cmp = a.name.localeCompare(b.name);
          } else if (sort === 'app_version') {
            cmp = compareDotVersions(a.app_version, b.app_version);
          } else if (sort === 'os_version') {
            cmp = compareDotVersions(a.os_version, b.os_version);
          } else if (sort === 'model') {
            cmp = a.model.localeCompare(b.model);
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
        sendJson(res, 200, pageOf(getFilteredSortedDevices(), sp), reqId);
        return;
      }

      // POST /devices/scan (operator+)
      if (method === 'POST' && subPath === '/devices/scan') {
        if (currentUser.role === 'viewer') {
          sendError(res, 403, 'FORBIDDEN', 'Operator role required', reqId);
          return;
        }
        sendJson(res, 200, {
          items: [
            { name: 'iPhone-Test', host: 'iPhone-Test.local', ip: '192.168.1.50', port: 8080, service: '_http._tcp', txt: { model: 'iPhone 14' }, already_added: false },
            { name: 'XtouchPR-01', host: 'XtouchPR-01.local', ip: '192.168.1.51', port: 8080, service: '_http._tcp', txt: { model: 'iPhone 12' }, already_added: true },
          ],
          scanned_at: new Date().toISOString(),
        }, reqId);
        return;
      }

      // POST /devices/bulk (operator+)
      if (method === 'POST' && subPath === '/devices/bulk') {
        if (currentUser.role === 'viewer') {
          sendError(res, 403, 'FORBIDDEN', 'Operator role required', reqId);
          return;
        }
        const body = (await readJsonBody(req)) as Record<string, unknown> | undefined;
        if (
          !body ||
          hasUnknownKeys(body, ['ids', 'action', 'group_id']) ||
          !Array.isArray(body.ids) ||
          body.ids.length === 0 ||
          body.ids.length > 500 ||
          !['set_group', 'approve', 'revoke'].includes(String(body.action))
        ) {
          sendError(res, 400, 'VALIDATION', 'Invalid device bulk payload', reqId);
          return;
        }
        const action = body.action as 'set_group' | 'approve' | 'revoke';
        let targetGroup: Group | null = null;
        if (action === 'set_group') {
          if (body.group_id === undefined) {
            sendError(res, 400, 'VALIDATION', 'group_id required for set_group', reqId);
            return;
          }
          if (body.group_id !== null) {
            const g = groups.find((x) => x.id === body.group_id && x.kind === 'device');
            if (!g) {
              sendError(res, 404, 'NOT_FOUND', 'Device group not found', reqId);
              return;
            }
            targetGroup = g;
          }
        }
        const ids = Array.from(new Set(body.ids.map(String)));
        let changed = 0;
        let skipped = 0;
        const nowIso = new Date().toISOString();
        for (const id of ids) {
          const idx = devices.findIndex((d) => d.id === id);
          if (idx < 0) {
            skipped += 1;
            continue;
          }
          const dev = devices[idx]!;
          if (action === 'set_group') {
            const nextId = targetGroup?.id ?? null;
            if (dev.group_id === nextId) {
              skipped += 1;
            } else {
              devices[idx] = {
                ...dev,
                group_id: nextId,
                group_name: targetGroup?.name ?? null,
                updated_at: nowIso,
              };
              changed += 1;
            }
          } else if (action === 'approve') {
            if (dev.approval !== 'PENDING') {
              skipped += 1;
            } else {
              devices[idx] = { ...dev, approval: 'APPROVED', updated_at: nowIso };
              changed += 1;
            }
          } else if (action === 'revoke') {
            if (dev.approval === 'REVOKED') {
              skipped += 1;
            } else {
              devices[idx] = {
                ...dev,
                approval: 'REVOKED',
                status: 'OFFLINE',
                updated_at: nowIso,
              };
              alerts = alerts.map((al) =>
                al.device_id === dev.id && al.state !== 'RESOLVED'
                  ? { ...al, state: 'RESOLVED', resolved_at: nowIso }
                  : al,
              );
              changed += 1;
            }
          }
        }
        recomputeGroupMembers();
        recordActivity({
          actor_type: 'user',
          actor_id: currentUser.id,
          actor_name: currentUser.username,
          action: `devices.bulk_${action}`,
          details: { count: changed },
          request_id: reqId,
        });
        broadcastDataChanged(action === 'set_group' ? ['devices', 'groups'] : ['devices']);
        broadcastSse('overview.changed', buildOverview());
        sendJson(res, 200, { changed, skipped }, reqId);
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
          'group_name',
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
            d.group_name,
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
          details: { count: list.length },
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
      const devMatch =
        /^\/devices\/([^/]+)(?:\/(approve|revoke|heartbeats|connections))?$/.exec(subPath);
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
            hasUnknownKeys(body, ['name', 'note', 'group_id']) ||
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
          let nextGroupId = dev.group_id;
          let nextGroupName = dev.group_name;
          if (body.group_id !== undefined) {
            if (body.group_id === null) {
              nextGroupId = null;
              nextGroupName = null;
            } else {
              const g = groups.find((x) => x.id === body.group_id && x.kind === 'device');
              if (!g) {
                sendError(res, 404, 'NOT_FOUND', 'Device group not found', reqId);
                return;
              }
              nextGroupId = g.id;
              nextGroupName = g.name;
            }
          }
          const updated: Device = {
            ...dev,
            name: typeof body.name === 'string' ? body.name : dev.name,
            note: typeof body.note === 'string' ? body.note : dev.note,
            group_id: nextGroupId,
            group_name: nextGroupName,
            updated_at: new Date().toISOString(),
          };
          devices[idx] = updated;
          recomputeGroupMembers();
          recordActivity({
            actor_type: 'user',
            actor_id: currentUser.id,
            actor_name: currentUser.username,
            action: 'device.updated',
            target_type: 'device',
            target_id: dev.id,
            device_id: dev.id,
            details: { fields: Object.keys(body) },
            request_id: reqId,
          });
          broadcastSse('device.updated', updated);
          broadcastDataChanged(['devices', 'groups']);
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
            details: {},
            request_id: reqId,
          });
          broadcastSse('device.updated', updated);
          broadcastDataChanged(['devices']);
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
            details: {},
            request_id: reqId,
          });
          broadcastSse('device.updated', updated);
          broadcastDataChanged(['devices']);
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

        if (subAction === 'connections' && method === 'GET') {
          const conns = connectionsByDevice.get(dev.id) ?? [];
          sendJson(res, 200, pageOf(conns, sp), reqId);
          return;
        }
      }

      // /groups
      if (subPath === '/groups') {
        if (method === 'GET') {
          const kind = sp.get('kind') as GroupKind | null;
          const filtered = groups
            .filter((g) => (!kind ? true : g.kind === kind))
            .sort((a, b) => a.name.localeCompare(b.name));
          sendJson(res, 200, { items: filtered }, reqId);
          return;
        }
        if (method === 'POST') {
          if (currentUser.role === 'viewer') {
            sendError(res, 403, 'FORBIDDEN', 'Operator role required', reqId);
            return;
          }
          const body = (await readJsonBody(req)) as Record<string, unknown> | undefined;
          if (
            !body ||
            hasUnknownKeys(body, ['kind', 'name', 'note']) ||
            !['device', 'account'].includes(String(body.kind)) ||
            typeof body.name !== 'string' ||
            body.name.trim().length < 1 ||
            body.name.trim().length > 60
          ) {
            sendError(res, 400, 'VALIDATION', 'Invalid group payload', reqId);
            return;
          }
          const kind = body.kind as GroupKind;
          const name = body.name.trim();
          const note = typeof body.note === 'string' ? body.note : '';
          if (note.length > 500) {
            sendError(res, 400, 'VALIDATION', 'Note too long', reqId);
            return;
          }
          if (
            groups.some(
              (g) => g.kind === kind && g.name.toLowerCase() === name.toLowerCase(),
            )
          ) {
            sendError(res, 409, 'NAME_TAKEN', 'Group name already exists', reqId);
            return;
          }
          const nowIso = new Date().toISOString();
          const created: Group = {
            id: `grp-${kind}-${crypto.randomUUID().slice(0, 6)}`,
            kind,
            name,
            note,
            members: 0,
            created_at: nowIso,
            updated_at: nowIso,
          };
          groups.push(created);
          recordActivity({
            actor_type: 'user',
            actor_id: currentUser.id,
            actor_name: currentUser.username,
            action: 'group.created',
            target_type: 'group',
            target_id: created.id,
            request_id: reqId,
          });
          broadcastDataChanged(['groups']);
          sendJson(res, 201, created, reqId);
          return;
        }
      }

      const grpMatch = /^\/groups\/([^/]+)$/.exec(subPath);
      if (grpMatch) {
        if (currentUser.role === 'viewer') {
          sendError(res, 403, 'FORBIDDEN', 'Operator role required', reqId);
          return;
        }
        const gid = decodeURIComponent(grpMatch[1]!);
        const idx = groups.findIndex((g) => g.id === gid);
        if (idx < 0) {
          sendError(res, 404, 'NOT_FOUND', 'Group not found', reqId);
          return;
        }
        const grp = groups[idx]!;
        if (method === 'PATCH') {
          const body = (await readJsonBody(req)) as Record<string, unknown> | undefined;
          if (!body || hasUnknownKeys(body, ['name', 'note']) || Object.keys(body).length === 0) {
            sendError(res, 400, 'VALIDATION', 'Invalid group patch', reqId);
            return;
          }
          const nextName =
            typeof body.name === 'string' ? body.name.trim() : grp.name;
          if (nextName.length < 1 || nextName.length > 60) {
            sendError(res, 400, 'VALIDATION', 'Invalid group name', reqId);
            return;
          }
          if (
            groups.some(
              (g) =>
                g.id !== grp.id &&
                g.kind === grp.kind &&
                g.name.toLowerCase() === nextName.toLowerCase(),
            )
          ) {
            sendError(res, 409, 'NAME_TAKEN', 'Group name already exists', reqId);
            return;
          }
          const nextNote = typeof body.note === 'string' ? body.note : grp.note;
          const updated: Group = {
            ...grp,
            name: nextName,
            note: nextNote,
            updated_at: new Date().toISOString(),
          };
          groups[idx] = updated;
          if (grp.kind === 'device') {
            devices = devices.map((d) =>
              d.group_id === grp.id ? { ...d, group_name: nextName } : d,
            );
          } else {
            accounts = accounts.map((a) =>
              a.group_id === grp.id ? { ...a, group_name: nextName } : a,
            );
          }
          broadcastDataChanged(['groups', grp.kind === 'device' ? 'devices' : 'accounts']);
          sendJson(res, 200, updated, reqId);
          return;
        }
        if (method === 'DELETE') {
          groups.splice(idx, 1);
          if (grp.kind === 'device') {
            devices = devices.map((d) =>
              d.group_id === grp.id ? { ...d, group_id: null, group_name: null } : d,
            );
          } else {
            accounts = accounts.map((a) =>
              a.group_id === grp.id ? { ...a, group_id: null, group_name: null } : a,
            );
          }
          recordActivity({
            actor_type: 'user',
            actor_id: currentUser.id,
            actor_name: currentUser.username,
            action: 'group.deleted',
            target_type: 'group',
            target_id: grp.id,
            request_id: reqId,
          });
          broadcastDataChanged(['groups', grp.kind === 'device' ? 'devices' : 'accounts']);
          res.writeHead(204, { 'x-request-id': reqId });
          res.end();
          return;
        }
      }

      // Accounts helpers & endpoints
      const getFilteredSortedAccounts = (): Account[] => {
        const q = (sp.get('q') ?? '').trim().toLowerCase();
        const status = sp.get('status') as AccessStatus | null;
        const groupId = sp.get('group_id');
        const source = sp.get('source') as Source | null;
        const hasPages = sp.get('has_pages');
        const deviceId = sp.get('device_id');
        const updatedFrom = sp.get('updated_from');
        const updatedTo = sp.get('updated_to');
        const fromTs = updatedFrom ? new Date(updatedFrom).getTime() : null;
        const toTs = updatedTo ? new Date(updatedTo).getTime() : null;
        const idsParam = sp.get('ids');
        const idsSet = idsParam
          ? new Set(idsParam.split(',').map((s) => s.trim()).filter(Boolean))
          : null;
        const sort = (sp.get('sort') ?? 'updated_at') as AccountSortField;
        const order = (sp.get('order') ?? 'desc') as SortOrder;

        const list = accounts.filter((a) => {
          if (idsSet && !idsSet.has(a.id)) return false;
          if (q) {
            const hay = `${a.uid} ${a.name} ${a.note}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          if (status && a.status !== status) return false;
          if (groupId === 'none' && a.group_id !== null) return false;
          if (groupId && groupId !== 'none' && a.group_id !== groupId) return false;
          if (source && a.source !== source) return false;
          if (deviceId && a.device_id !== deviceId) return false;
          if (hasPages === 'true' && a.pages_count === 0) return false;
          if (hasPages === 'false' && a.pages_count > 0) return false;
          if (fromTs !== null && !Number.isNaN(fromTs) && new Date(a.updated_at).getTime() < fromTs) {
            return false;
          }
          if (toTs !== null && !Number.isNaN(toTs) && new Date(a.updated_at).getTime() > toTs) {
            return false;
          }
          return true;
        });

        list.sort((a, b) => {
          let cmp = 0;
          if (sort === 'name') cmp = a.name.localeCompare(b.name);
          else if (sort === 'uid') cmp = a.uid.localeCompare(b.uid);
          else if (sort === 'pages_count') cmp = a.pages_count - b.pages_count;
          else if (sort === 'created_at') cmp = a.created_at.localeCompare(b.created_at);
          else if (sort === 'synced_at') cmp = (a.synced_at ?? '').localeCompare(b.synced_at ?? '');
          else cmp = a.updated_at.localeCompare(b.updated_at);
          return order === 'asc' ? cmp : -cmp;
        });
        return list;
      };

      if (subPath === '/accounts') {
        if (method === 'GET') {
          sendJson(res, 200, pageOf(getFilteredSortedAccounts(), sp), reqId);
          return;
        }
        if (method === 'POST') {
          if (currentUser.role === 'viewer') {
            sendError(res, 403, 'FORBIDDEN', 'Operator role required', reqId);
            return;
          }
          const body = (await readJsonBody(req)) as Record<string, unknown> | undefined;
          if (
            !body ||
            hasUnknownKeys(body, ['uid', 'name', 'group_id', 'status', 'note', 'device_id']) ||
            typeof body.uid !== 'string' ||
            !UID_RE.test(body.uid) ||
            typeof body.name !== 'string' ||
            body.name.trim().length < 1 ||
            body.name.trim().length > 120
          ) {
            sendError(res, 400, 'VALIDATION', 'Invalid account payload', reqId);
            return;
          }
          if (accounts.some((a) => a.uid === body.uid)) {
            sendError(res, 409, 'UID_EXISTS', 'Account UID already exists', reqId);
            return;
          }
          const status: AccessStatus =
            body.status !== undefined ? (body.status as AccessStatus) : 'PENDING';
          if (!VALID_ACCESS_STATUSES.has(status)) {
            sendError(res, 400, 'VALIDATION', 'Invalid status', reqId);
            return;
          }
          let grp: Group | null = null;
          if (body.group_id !== undefined && body.group_id !== null) {
            const found = groups.find(
              (g) => g.id === body.group_id && g.kind === 'account',
            );
            if (!found) {
              sendError(res, 404, 'NOT_FOUND', 'Account group not found', reqId);
              return;
            }
            grp = found;
          }
          const nowIso = new Date().toISOString();
          const devId = typeof body.device_id === 'string' ? body.device_id : null;
          const dev = devId ? devices.find((d) => d.id === devId) : null;
          const created: Account = {
            id: `acc-${crypto.randomUUID().slice(0, 8)}`,
            uid: body.uid,
            name: body.name.trim(),
            group_id: grp?.id ?? null,
            group_name: grp?.name ?? null,
            device_id: dev?.id ?? null,
            device_name: dev?.name ?? null,
            pages_count: 0,
            live_count: 0,
            die_count: 0,
            unknown_count: 0,
            status,
            note: typeof body.note === 'string' ? body.note : '',
            source: 'manual',
            synced_at: null,
            created_at: nowIso,
            updated_at: nowIso,
          };
          accounts.unshift(created);
          recomputeGroupMembers();
          addHistory(accountHistory, created.id, currentUser.username, 'created', [
            { field: 'name', old: null, new: created.name },
            { field: 'status', old: null, new: created.status },
          ]);
          recordActivity({
            actor_type: 'user',
            actor_id: currentUser.id,
            actor_name: currentUser.username,
            action: 'account.created',
            target_type: 'account',
            target_id: created.id,
            request_id: reqId,
          });
          broadcastDataChanged(['accounts', 'groups']);
          broadcastSse('overview.changed', buildOverview());
          sendJson(res, 201, created, reqId);
          return;
        }
      }

      if (method === 'POST' && subPath === '/accounts/bulk') {
        if (currentUser.role === 'viewer') {
          sendError(res, 403, 'FORBIDDEN', 'Operator role required', reqId);
          return;
        }
        const body = (await readJsonBody(req)) as Record<string, unknown> | undefined;
        if (
          !body ||
          hasUnknownKeys(body, ['ids', 'action', 'group_id', 'status']) ||
          !Array.isArray(body.ids) ||
          body.ids.length === 0 ||
          body.ids.length > 500 ||
          !['set_group', 'set_status', 'delete'].includes(String(body.action))
        ) {
          sendError(res, 400, 'VALIDATION', 'Invalid account bulk payload', reqId);
          return;
        }
        const action = body.action as 'set_group' | 'set_status' | 'delete';
        if (action === 'delete' && currentUser.role !== 'admin') {
          sendError(res, 403, 'FORBIDDEN', 'Admin role required to delete', reqId);
          return;
        }
        let targetGroup: Group | null = null;
        if (action === 'set_group' && body.group_id !== null && body.group_id !== undefined) {
          const found = groups.find((g) => g.id === body.group_id && g.kind === 'account');
          if (!found) {
            sendError(res, 404, 'NOT_FOUND', 'Account group not found', reqId);
            return;
          }
          targetGroup = found;
        }
        if (
          action === 'set_status' &&
          !VALID_ACCESS_STATUSES.has(body.status as AccessStatus)
        ) {
          sendError(res, 400, 'VALIDATION', 'Invalid status', reqId);
          return;
        }

        const ids = Array.from(new Set(body.ids.map(String)));
        let changed = 0;
        let skipped = 0;
        const nowIso = new Date().toISOString();

        for (const id of ids) {
          const idx = accounts.findIndex((a) => a.id === id);
          if (idx < 0) {
            skipped += 1;
            continue;
          }
          const acc = accounts[idx]!;
          if (action === 'delete') {
            accounts.splice(idx, 1);
            pages = pages.map((p) =>
              p.account_id === acc.id
                ? { ...p, account_id: null, account_uid: null, account_name: null }
                : p,
            );
            integrations = integrations.map((it) =>
              it.account_id === acc.id
                ? { ...it, account_id: null, account_name: null }
                : it,
            );
            changed += 1;
          } else if (action === 'set_group') {
            const nextId = targetGroup?.id ?? null;
            if (acc.group_id === nextId) {
              skipped += 1;
            } else {
              accounts[idx] = {
                ...acc,
                group_id: nextId,
                group_name: targetGroup?.name ?? null,
                updated_at: nowIso,
              };
              addHistory(accountHistory, acc.id, currentUser.username, 'updated', [
                { field: 'group', old: acc.group_name, new: targetGroup?.name ?? null },
              ]);
              changed += 1;
            }
          } else if (action === 'set_status') {
            const st = body.status as AccessStatus;
            if (acc.status === st) {
              skipped += 1;
            } else {
              accounts[idx] = { ...acc, status: st, updated_at: nowIso };
              addHistory(accountHistory, acc.id, currentUser.username, 'updated', [
                { field: 'status', old: acc.status, new: st },
              ]);
              changed += 1;
            }
          }
        }
        recomputeGroupMembers();
        recordActivity({
          actor_type: 'user',
          actor_id: currentUser.id,
          actor_name: currentUser.username,
          action: action === 'delete' ? 'accounts.deleted' : `accounts.bulk_${action}`,
          details: { count: changed },
          request_id: reqId,
        });
        broadcastDataChanged(
          action === 'delete'
            ? ['accounts', 'pages', 'groups']
            : ['accounts', 'groups'],
        );
        broadcastSse('overview.changed', buildOverview());
        sendJson(res, 200, { changed, skipped }, reqId);
        return;
      }

      if (method === 'GET' && subPath === '/accounts/export.csv') {
        if (currentUser.role === 'viewer') {
          sendError(res, 403, 'FORBIDDEN', 'Operator role required', reqId);
          return;
        }
        const list = getFilteredSortedAccounts();
        const header = ['uid', 'name', 'status', 'group', 'note', 'source', 'updated_at'].join(',');
        const rows = list.map((a) =>
          [a.uid, a.name, a.status, a.group_name ?? '', a.note, a.source, a.updated_at]
            .map(csvCell)
            .join(','),
        );
        recordActivity({
          actor_type: 'user',
          actor_id: currentUser.id,
          actor_name: currentUser.username,
          action: 'accounts.exported',
          details: { count: list.length },
          request_id: reqId,
        });
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="accounts.csv"',
          'x-request-id': reqId,
        });
        res.end([header, ...rows].join('\n'));
        return;
      }

      const accMatch = /^\/accounts\/([^/]+)(?:\/(history|pages))?$/.exec(subPath);
      if (accMatch) {
        const accId = decodeURIComponent(accMatch[1]!);
        const subAction = accMatch[2];
        const idx = accounts.findIndex((a) => a.id === accId);
        if (idx < 0) {
          sendError(res, 404, 'NOT_FOUND', 'Account not found', reqId);
          return;
        }
        const acc = accounts[idx]!;
        if (subAction === 'history' && method === 'GET') {
          sendJson(res, 200, pageOf(accountHistory.get(acc.id) ?? [], sp), reqId);
          return;
        }
        if (subAction === 'pages' && method === 'GET') {
          const accPages = pages.filter((p) => p.account_id === acc.id);
          sendJson(res, 200, pageOf(accPages, sp), reqId);
          return;
        }
        if (!subAction && method === 'GET') {
          sendJson(res, 200, acc, reqId);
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
            hasUnknownKeys(body, ['name', 'group_id', 'status', 'note']) ||
            Object.keys(body).length === 0
          ) {
            sendError(res, 400, 'VALIDATION', 'Invalid account patch', reqId);
            return;
          }
          const diffs: ChangeEntry[] = [];
          let nextName = acc.name;
          if (body.name !== undefined) {
            if (typeof body.name !== 'string' || body.name.trim().length < 1 || body.name.trim().length > 120) {
              sendError(res, 400, 'VALIDATION', 'Invalid name', reqId);
              return;
            }
            nextName = body.name.trim();
            if (nextName !== acc.name) diffs.push({ field: 'name', old: acc.name, new: nextName });
          }
          let nextGroupId = acc.group_id;
          let nextGroupName = acc.group_name;
          if (body.group_id !== undefined) {
            if (body.group_id === null) {
              nextGroupId = null;
              nextGroupName = null;
            } else {
              const g = groups.find((x) => x.id === body.group_id && x.kind === 'account');
              if (!g) {
                sendError(res, 404, 'NOT_FOUND', 'Account group not found', reqId);
                return;
              }
              nextGroupId = g.id;
              nextGroupName = g.name;
            }
            if (nextGroupName !== acc.group_name) {
              diffs.push({ field: 'group', old: acc.group_name, new: nextGroupName });
            }
          }
          let nextStatus = acc.status;
          if (body.status !== undefined) {
            if (!VALID_ACCESS_STATUSES.has(body.status as AccessStatus)) {
              sendError(res, 400, 'VALIDATION', 'Invalid status', reqId);
              return;
            }
            nextStatus = body.status as AccessStatus;
            if (nextStatus !== acc.status) {
              diffs.push({ field: 'status', old: acc.status, new: nextStatus });
            }
          }
          let nextNote = acc.note;
          if (body.note !== undefined) {
            if (typeof body.note !== 'string' || body.note.length > 500) {
              sendError(res, 400, 'VALIDATION', 'Invalid note', reqId);
              return;
            }
            nextNote = body.note;
            if (nextNote !== acc.note) {
              diffs.push({ field: 'note', old: acc.note || null, new: nextNote || null });
            }
          }
          const updated: Account = {
            ...acc,
            name: nextName,
            group_id: nextGroupId,
            group_name: nextGroupName,
            status: nextStatus,
            note: nextNote,
            updated_at: new Date().toISOString(),
          };
          accounts[idx] = updated;
          pages = pages.map((p) =>
            p.account_id === updated.id ? { ...p, account_name: updated.name } : p,
          );
          recomputeGroupMembers();
          if (diffs.length > 0) {
            addHistory(accountHistory, acc.id, currentUser.username, 'updated', diffs);
          }
          recordActivity({
            actor_type: 'user',
            actor_id: currentUser.id,
            actor_name: currentUser.username,
            action: 'account.updated',
            target_type: 'account',
            target_id: acc.id,
            details: { fields: Object.keys(body) },
            request_id: reqId,
          });
          broadcastDataChanged(['accounts', 'groups']);
          broadcastSse('overview.changed', buildOverview());
          sendJson(res, 200, updated, reqId);
          return;
        }
        if (!subAction && method === 'DELETE') {
          if (currentUser.role !== 'admin') {
            sendError(res, 403, 'FORBIDDEN', 'Admin role required', reqId);
            return;
          }
          accounts.splice(idx, 1);
          pages = pages.map((p) =>
            p.account_id === acc.id
              ? { ...p, account_id: null, account_uid: null, account_name: null }
              : p,
          );
          integrations = integrations.map((it) =>
            it.account_id === acc.id ? { ...it, account_id: null, account_name: null } : it,
          );
          recomputeGroupMembers();
          recordActivity({
            actor_type: 'user',
            actor_id: currentUser.id,
            actor_name: currentUser.username,
            action: 'account.deleted',
            target_type: 'account',
            target_id: acc.id,
            request_id: reqId,
          });
          broadcastDataChanged(['accounts', 'pages', 'groups']);
          broadcastSse('overview.changed', buildOverview());
          res.writeHead(204, { 'x-request-id': reqId });
          res.end();
          return;
        }
      }

      // Pages helpers & endpoints
      const getFilteredSortedPages = (): ManagedPage[] => {
        const q = (sp.get('q') ?? '').trim().toLowerCase();
        const status = sp.get('status') as AccessStatus | null;
        const source = sp.get('source') as Source | null;
        const accountId = sp.get('account_id');
        const checkStatus = sp.get('check_status');
        const updatedFrom = sp.get('updated_from');
        const updatedTo = sp.get('updated_to');
        const fromTs = updatedFrom ? new Date(updatedFrom).getTime() : null;
        const toTs = updatedTo ? new Date(updatedTo).getTime() : null;
        const idsParam = sp.get('ids');
        const idsSet = idsParam
          ? new Set(idsParam.split(',').map((s) => s.trim()).filter(Boolean))
          : null;
        const sort = (sp.get('sort') ?? 'updated_at') as ManagedPageSortField;
        const order = (sp.get('order') ?? 'desc') as SortOrder;

        const list = pages.filter((p) => {
          if (idsSet && !idsSet.has(p.id)) return false;
          if (q) {
            const hay = `${p.uid} ${p.name} ${p.note} ${p.account_uid ?? ''} ${p.account_name ?? ''}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          if (status && p.status !== status) return false;
          if (source && p.source !== source) return false;
          if (checkStatus && p.check_status !== checkStatus) return false;
          if (accountId === 'none' && p.account_id !== null) return false;
          if (accountId && accountId !== 'none' && p.account_id !== accountId) return false;
          if (fromTs !== null && !Number.isNaN(fromTs) && new Date(p.updated_at).getTime() < fromTs) {
            return false;
          }
          if (toTs !== null && !Number.isNaN(toTs) && new Date(p.updated_at).getTime() > toTs) {
            return false;
          }
          return true;
        });

        list.sort((a, b) => {
          let cmp = 0;
          if (sort === 'name') cmp = a.name.localeCompare(b.name);
          else if (sort === 'uid') cmp = a.uid.localeCompare(b.uid);
          else if (sort === 'created_at') cmp = a.created_at.localeCompare(b.created_at);
          else if (sort === 'synced_at') cmp = (a.synced_at ?? '').localeCompare(b.synced_at ?? '');
          else cmp = a.updated_at.localeCompare(b.updated_at);
          return order === 'asc' ? cmp : -cmp;
        });
        return list;
      };

      if (subPath === '/pages') {
        if (method === 'GET') {
          sendJson(res, 200, pageOf(getFilteredSortedPages(), sp), reqId);
          return;
        }
        if (method === 'POST') {
          if (currentUser.role === 'viewer') {
            sendError(res, 403, 'FORBIDDEN', 'Operator role required', reqId);
            return;
          }
          const body = (await readJsonBody(req)) as Record<string, unknown> | undefined;
          if (
            !body ||
            hasUnknownKeys(body, ['uid', 'name', 'account_id', 'status', 'note']) ||
            typeof body.uid !== 'string' ||
            !UID_RE.test(body.uid) ||
            typeof body.name !== 'string' ||
            body.name.trim().length < 1 ||
            body.name.trim().length > 120
          ) {
            sendError(res, 400, 'VALIDATION', 'Invalid page payload', reqId);
            return;
          }
          if (pages.some((p) => p.uid === body.uid)) {
            sendError(res, 409, 'UID_EXISTS', 'Page UID already exists', reqId);
            return;
          }
          const status: AccessStatus =
            body.status !== undefined ? (body.status as AccessStatus) : 'PENDING';
          if (!VALID_ACCESS_STATUSES.has(status)) {
            sendError(res, 400, 'VALIDATION', 'Invalid status', reqId);
            return;
          }
          let acc: Account | null = null;
          if (body.account_id !== undefined && body.account_id !== null) {
            const found = accounts.find((a) => a.id === body.account_id);
            if (!found) {
              sendError(res, 404, 'NOT_FOUND', 'Account not found', reqId);
              return;
            }
            acc = found;
          }
          const nowIso = new Date().toISOString();
          const created: ManagedPage = {
            id: `pg-${crypto.randomUUID().slice(0, 8)}`,
            uid: body.uid,
            name: body.name.trim(),
            account_id: acc?.id ?? null,
            account_uid: acc?.uid ?? null,
            account_name: acc?.name ?? null,
            avatar: null,
            check_status: 'UNKNOWN' as const,
            permission_status: 'UNKNOWN',
            last_checked_at: null,
            status,
            note: typeof body.note === 'string' ? body.note : '',
            source: 'manual',
            synced_at: null,
            created_at: nowIso,
            updated_at: nowIso,
          };
          pages.unshift(created);
          recomputeAccountPageCounts();
          addHistory(pageHistory, created.id, currentUser.username, 'created', [
            { field: 'name', old: null, new: created.name },
            { field: 'status', old: null, new: created.status },
          ]);
          recordActivity({
            actor_type: 'user',
            actor_id: currentUser.id,
            actor_name: currentUser.username,
            action: 'page.created',
            target_type: 'page',
            target_id: created.id,
            request_id: reqId,
          });
          broadcastDataChanged(['pages', 'accounts']);
          broadcastSse('overview.changed', buildOverview());
          sendJson(res, 201, created, reqId);
          return;
        }
      }

      if (method === 'POST' && subPath === '/pages/bulk') {
        if (currentUser.role === 'viewer') {
          sendError(res, 403, 'FORBIDDEN', 'Operator role required', reqId);
          return;
        }
        const body = (await readJsonBody(req)) as Record<string, unknown> | undefined;
        if (
          !body ||
          hasUnknownKeys(body, ['ids', 'action', 'account_id', 'status']) ||
          !Array.isArray(body.ids) ||
          body.ids.length === 0 ||
          body.ids.length > 500 ||
          !['set_account', 'set_status', 'delete'].includes(String(body.action))
        ) {
          sendError(res, 400, 'VALIDATION', 'Invalid page bulk payload', reqId);
          return;
        }
        const action = body.action as 'set_account' | 'set_status' | 'delete';
        if (action === 'delete' && currentUser.role !== 'admin') {
          sendError(res, 403, 'FORBIDDEN', 'Admin role required to delete', reqId);
          return;
        }
        let targetAcc: Account | null = null;
        if (action === 'set_account' && body.account_id !== null && body.account_id !== undefined) {
          const found = accounts.find((a) => a.id === body.account_id);
          if (!found) {
            sendError(res, 404, 'NOT_FOUND', 'Account not found', reqId);
            return;
          }
          targetAcc = found;
        }
        if (
          action === 'set_status' &&
          !VALID_ACCESS_STATUSES.has(body.status as AccessStatus)
        ) {
          sendError(res, 400, 'VALIDATION', 'Invalid status', reqId);
          return;
        }

        const ids = Array.from(new Set(body.ids.map(String)));
        let changed = 0;
        let skipped = 0;
        const nowIso = new Date().toISOString();

        for (const id of ids) {
          const idx = pages.findIndex((p) => p.id === id);
          if (idx < 0) {
            skipped += 1;
            continue;
          }
          const pg = pages[idx]!;
          if (action === 'delete') {
            pages.splice(idx, 1);
            changed += 1;
          } else if (action === 'set_account') {
            const nextId = targetAcc?.id ?? null;
            if (pg.account_id === nextId) {
              skipped += 1;
            } else {
              pages[idx] = {
                ...pg,
                account_id: nextId,
                account_uid: targetAcc?.uid ?? null,
                account_name: targetAcc?.name ?? null,
                updated_at: nowIso,
              };
              addHistory(pageHistory, pg.id, currentUser.username, 'updated', [
                { field: 'account', old: pg.account_name, new: targetAcc?.name ?? null },
              ]);
              changed += 1;
            }
          } else if (action === 'set_status') {
            const st = body.status as AccessStatus;
            if (pg.status === st) {
              skipped += 1;
            } else {
              pages[idx] = { ...pg, status: st, updated_at: nowIso };
              addHistory(pageHistory, pg.id, currentUser.username, 'updated', [
                { field: 'status', old: pg.status, new: st },
              ]);
              changed += 1;
            }
          }
        }
        recomputeAccountPageCounts();
        recordActivity({
          actor_type: 'user',
          actor_id: currentUser.id,
          actor_name: currentUser.username,
          action: action === 'delete' ? 'pages.deleted' : `pages.bulk_${action}`,
          details: { count: changed },
          request_id: reqId,
        });
        broadcastDataChanged(['pages', 'accounts']);
        broadcastSse('overview.changed', buildOverview());
        sendJson(res, 200, { changed, skipped }, reqId);
        return;
      }

      if (method === 'GET' && subPath === '/pages/export.csv') {
        if (currentUser.role === 'viewer') {
          sendError(res, 403, 'FORBIDDEN', 'Operator role required', reqId);
          return;
        }
        const list = getFilteredSortedPages();
        const header = [
          'uid',
          'name',
          'status',
          'account_uid',
          'note',
          'source',
          'updated_at',
        ].join(',');
        const rows = list.map((p) =>
          [p.uid, p.name, p.status, p.account_uid ?? '', p.note, p.source, p.updated_at]
            .map(csvCell)
            .join(','),
        );
        recordActivity({
          actor_type: 'user',
          actor_id: currentUser.id,
          actor_name: currentUser.username,
          action: 'pages.exported',
          details: { count: list.length },
          request_id: reqId,
        });
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="pages.csv"',
          'x-request-id': reqId,
        });
        res.end([header, ...rows].join('\n'));
        return;
      }

      const pageMatch = /^\/pages\/([^/]+)(?:\/(history))?$/.exec(subPath);
      if (pageMatch) {
        const pgId = decodeURIComponent(pageMatch[1]!);
        const subAction = pageMatch[2];
        const idx = pages.findIndex((p) => p.id === pgId);
        if (idx < 0) {
          sendError(res, 404, 'NOT_FOUND', 'Page not found', reqId);
          return;
        }
        const pg = pages[idx]!;
        if (subAction === 'history' && method === 'GET') {
          sendJson(res, 200, pageOf(pageHistory.get(pg.id) ?? [], sp), reqId);
          return;
        }
        if (!subAction && method === 'GET') {
          sendJson(res, 200, pg, reqId);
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
            hasUnknownKeys(body, ['name', 'account_id', 'status', 'note']) ||
            Object.keys(body).length === 0
          ) {
            sendError(res, 400, 'VALIDATION', 'Invalid page patch', reqId);
            return;
          }
          const diffs: ChangeEntry[] = [];
          let nextName = pg.name;
          if (body.name !== undefined) {
            if (typeof body.name !== 'string' || body.name.trim().length < 1 || body.name.trim().length > 120) {
              sendError(res, 400, 'VALIDATION', 'Invalid name', reqId);
              return;
            }
            nextName = body.name.trim();
            if (nextName !== pg.name) diffs.push({ field: 'name', old: pg.name, new: nextName });
          }
          let nextAccId = pg.account_id;
          let nextAccUid = pg.account_uid;
          let nextAccName = pg.account_name;
          if (body.account_id !== undefined) {
            if (body.account_id === null) {
              nextAccId = null;
              nextAccUid = null;
              nextAccName = null;
            } else {
              const found = accounts.find((a) => a.id === body.account_id);
              if (!found) {
                sendError(res, 404, 'NOT_FOUND', 'Account not found', reqId);
                return;
              }
              nextAccId = found.id;
              nextAccUid = found.uid;
              nextAccName = found.name;
            }
            if (nextAccName !== pg.account_name) {
              diffs.push({ field: 'account', old: pg.account_name, new: nextAccName });
            }
          }
          let nextStatus = pg.status;
          if (body.status !== undefined) {
            if (!VALID_ACCESS_STATUSES.has(body.status as AccessStatus)) {
              sendError(res, 400, 'VALIDATION', 'Invalid status', reqId);
              return;
            }
            nextStatus = body.status as AccessStatus;
            if (nextStatus !== pg.status) {
              diffs.push({ field: 'status', old: pg.status, new: nextStatus });
            }
          }
          let nextNote = pg.note;
          if (body.note !== undefined) {
            if (typeof body.note !== 'string' || body.note.length > 500) {
              sendError(res, 400, 'VALIDATION', 'Invalid note', reqId);
              return;
            }
            nextNote = body.note;
            if (nextNote !== pg.note) {
              diffs.push({ field: 'note', old: pg.note || null, new: nextNote || null });
            }
          }
          const updated: ManagedPage = {
            ...pg,
            name: nextName,
            account_id: nextAccId,
            account_uid: nextAccUid,
            account_name: nextAccName,
            status: nextStatus,
            note: nextNote,
            updated_at: new Date().toISOString(),
          };
          pages[idx] = updated;
          recomputeAccountPageCounts();
          if (diffs.length > 0) {
            addHistory(pageHistory, pg.id, currentUser.username, 'updated', diffs);
          }
          recordActivity({
            actor_type: 'user',
            actor_id: currentUser.id,
            actor_name: currentUser.username,
            action: 'page.updated',
            target_type: 'page',
            target_id: pg.id,
            details: { fields: Object.keys(body) },
            request_id: reqId,
          });
          broadcastDataChanged(['pages', 'accounts']);
          broadcastSse('overview.changed', buildOverview());
          sendJson(res, 200, updated, reqId);
          return;
        }
        if (!subAction && method === 'DELETE') {
          if (currentUser.role !== 'admin') {
            sendError(res, 403, 'FORBIDDEN', 'Admin role required', reqId);
            return;
          }
          pages.splice(idx, 1);
          recomputeAccountPageCounts();
          recordActivity({
            actor_type: 'user',
            actor_id: currentUser.id,
            actor_name: currentUser.username,
            action: 'page.deleted',
            target_type: 'page',
            target_id: pg.id,
            request_id: reqId,
          });
          broadcastDataChanged(['pages', 'accounts']);
          broadcastSse('overview.changed', buildOverview());
          res.writeHead(204, { 'x-request-id': reqId });
          res.end();
          return;
        }
      }

      // POST /imports (operator+)
      if (method === 'POST' && subPath === '/imports') {
        if (currentUser.role === 'viewer') {
          sendError(res, 403, 'FORBIDDEN', 'Operator role required', reqId);
          return;
        }
        const body = (await readJsonBody(req)) as Record<string, unknown> | undefined;
        if (
          !body ||
          hasUnknownKeys(body, ['kind', 'format', 'file_name', 'content', 'on_duplicate', 'dry_run']) ||
          !['accounts', 'pages'].includes(String(body.kind)) ||
          !['txt', 'csv', 'json'].includes(String(body.format)) ||
          typeof body.file_name !== 'string' ||
          typeof body.content !== 'string' ||
          body.content.length < 1 ||
          !['skip', 'update'].includes(String(body.on_duplicate)) ||
          typeof body.dry_run !== 'boolean'
        ) {
          sendError(res, 400, 'VALIDATION', 'Invalid import request', reqId);
          return;
        }
        const kind = body.kind as DataKind;
        const format = body.format as ImportFormat;
        const fileName = body.file_name;
        const content = body.content;
        const onDuplicate = body.on_duplicate as DuplicatePolicy;
        const dryRun = body.dry_run;

        // Global forbidden value scan (never echo value)
        if (FORBIDDEN_VALUE_RE.test(content)) {
          sendError(
            res,
            400,
            'FORBIDDEN_FIELD',
            'File contains forbidden credential or token data',
            reqId,
          );
          return;
        }

        interface ParsedImportRow {
          line: number;
          uid?: string;
          name?: string;
          status?: string;
          note?: string;
          group?: string;
          account_uid?: string;
          hasStatus: boolean;
          hasNote: boolean;
          hasGroup: boolean;
          hasAccountUid: boolean;
          invalidRow?: boolean;
        }

        const parsedRows: ParsedImportRow[] = [];
        const allowedFields =
          kind === 'accounts'
            ? new Set(['uid', 'name', 'status', 'note', 'group'])
            : new Set(['uid', 'name', 'status', 'note', 'account_uid']);
        const ignoredExportFields = new Set([
          'id',
          'source',
          'updated_at',
          'created_at',
          'synced_at',
          'pages_count',
          'account_name',
          'group_name',
        ]);

        if (format === 'txt') {
          const lines = content.split(/\r?\n/);
          for (let i = 0; i < lines.length; i++) {
            const rawLine = lines[i]!.trim();
            if (!rawLine) continue;
            const parts = rawLine.split('|');
            if (parts.length > 2) {
              parsedRows.push({
                line: i + 1,
                invalidRow: true,
                hasStatus: false,
                hasNote: false,
                hasGroup: false,
                hasAccountUid: false,
              });
              continue;
            }
            const uid = parts[0]!.trim();
            const name = parts[1]?.trim();
            parsedRows.push({
              line: i + 1,
              uid,
              name: name || uid,
              hasStatus: false,
              hasNote: false,
              hasGroup: false,
              hasAccountUid: false,
            });
          }
        } else if (format === 'csv') {
          const rows = parseCsvRows(content);
          if (rows.length === 0) {
            sendError(res, 400, 'UNREADABLE_FILE', 'Empty CSV file', reqId);
            return;
          }
          const headers = rows[0]!.map((h) => h.trim().toLowerCase());
          for (const h of headers) {
            if (FORBIDDEN_KEY_RE.test(h)) {
              sendError(
                res,
                400,
                'FORBIDDEN_FIELD',
                'CSV header contains forbidden field',
                reqId,
              );
              return;
            }
            if (h && !allowedFields.has(h) && !ignoredExportFields.has(h)) {
              sendError(res, 400, 'UNKNOWN_FIELD', `Unknown column: ${h}`, reqId);
              return;
            }
          }
          if (!headers.includes('uid')) {
            sendError(res, 400, 'UNREADABLE_FILE', 'CSV missing uid header', reqId);
            return;
          }
          for (let r = 1; r < rows.length; r++) {
            const cols = rows[r]!;
            const getCol = (key: string) => {
              const idx = headers.indexOf(key);
              return idx >= 0 ? (cols[idx] ?? '').trim() : undefined;
            };
            const uid = getCol('uid') ?? '';
            const name = getCol('name');
            parsedRows.push({
              line: r + 1,
              uid,
              name: name && name.length > 0 ? name : uid,
              status: getCol('status'),
              note: getCol('note'),
              group: getCol('group'),
              account_uid: getCol('account_uid'),
              hasStatus: headers.includes('status'),
              hasNote: headers.includes('note'),
              hasGroup: headers.includes('group'),
              hasAccountUid: headers.includes('account_uid'),
            });
          }
        } else {
          let rawJson: unknown;
          try {
            rawJson = JSON.parse(content) as unknown;
          } catch {
            sendError(res, 400, 'UNREADABLE_FILE', 'Invalid JSON', reqId);
            return;
          }
          if (!Array.isArray(rawJson)) {
            sendError(res, 400, 'UNREADABLE_FILE', 'JSON must be an array of objects', reqId);
            return;
          }
          for (let i = 0; i < rawJson.length; i++) {
            const item = rawJson[i];
            if (!item || typeof item !== 'object' || Array.isArray(item)) {
              parsedRows.push({
                line: i + 1,
                invalidRow: true,
                hasStatus: false,
                hasNote: false,
                hasGroup: false,
                hasAccountUid: false,
              });
              continue;
            }
            const rec = item as Record<string, unknown>;
            for (const key of Object.keys(rec)) {
              const low = key.toLowerCase();
              if (FORBIDDEN_KEY_RE.test(low)) {
                sendError(
                  res,
                  400,
                  'FORBIDDEN_FIELD',
                  'JSON contains forbidden credential field',
                  reqId,
                );
                return;
              }
              if (!allowedFields.has(low) && !ignoredExportFields.has(low)) {
                sendError(res, 400, 'UNKNOWN_FIELD', `Unknown field: ${key}`, reqId);
                return;
              }
            }
            const uid = rec.uid !== undefined && rec.uid !== null ? String(rec.uid).trim() : '';
            const rawName = rec.name !== undefined && rec.name !== null ? String(rec.name).trim() : '';
            parsedRows.push({
              line: i + 1,
              uid,
              name: rawName || uid,
              status: rec.status !== undefined && rec.status !== null ? String(rec.status).trim() : undefined,
              note: rec.note !== undefined && rec.note !== null ? String(rec.note) : undefined,
              group: rec.group !== undefined && rec.group !== null ? String(rec.group).trim() : undefined,
              account_uid:
                rec.account_uid !== undefined && rec.account_uid !== null
                  ? String(rec.account_uid).trim()
                  : undefined,
              hasStatus: 'status' in rec,
              hasNote: 'note' in rec,
              hasGroup: 'group' in rec,
              hasAccountUid: 'account_uid' in rec,
            });
          }
        }

        if (parsedRows.length > 20_000) {
          sendError(res, 400, 'TOO_MANY_ROWS', 'At most 20000 rows allowed', reqId);
          return;
        }

        const seenInFile = new Set<string>();
        const errors: RowError[] = [];
        let createdCount = 0;
        let updatedCount = 0;
        let unchangedCount = 0;
        let skippedCount = 0;
        let failedCount = 0;

        const nowIso = new Date().toISOString();
        const runId = dryRun ? null : `run-${crypto.randomUUID().slice(0, 8)}`;

        const ensureAccountGroup = (name: string): Group => {
          const existing = groups.find(
            (g) => g.kind === 'account' && g.name.toLowerCase() === name.toLowerCase(),
          );
          if (existing) return existing;
          const created: Group = {
            id: `grp-account-${crypto.randomUUID().slice(0, 6)}`,
            kind: 'account',
            name,
            note: '',
            members: 0,
            created_at: nowIso,
            updated_at: nowIso,
          };
          groups.push(created);
          return created;
        };

        for (const row of parsedRows) {
          if (row.invalidRow) {
            failedCount += 1;
            errors.push({ line: row.line, uid: null, code: 'INVALID_ROW' });
            continue;
          }
          const uid = row.uid ?? '';
          if (!UID_RE.test(uid)) {
            failedCount += 1;
            errors.push({ line: row.line, uid: uid || null, code: 'INVALID_UID' });
            continue;
          }
          if (seenInFile.has(uid)) {
            failedCount += 1;
            errors.push({ line: row.line, uid, code: 'DUPLICATE_IN_FILE' });
            continue;
          }
          seenInFile.add(uid);

          const name = (row.name ?? uid).trim();
          if (name.length < 1 || name.length > 120) {
            failedCount += 1;
            errors.push({ line: row.line, uid, code: 'INVALID_NAME' });
            continue;
          }
          let status: AccessStatus | undefined;
          if (row.hasStatus && row.status) {
            const up = row.status.toUpperCase() as AccessStatus;
            if (!VALID_ACCESS_STATUSES.has(up)) {
              failedCount += 1;
              errors.push({ line: row.line, uid, code: 'INVALID_STATUS' });
              continue;
            }
            status = up;
          }
          if (row.hasNote && row.note && row.note.length > 500) {
            failedCount += 1;
            errors.push({ line: row.line, uid, code: 'INVALID_NOTE' });
            continue;
          }

          if (kind === 'accounts') {
            if (row.hasGroup && row.group && row.group.length > 60) {
              failedCount += 1;
              errors.push({ line: row.line, uid, code: 'INVALID_GROUP' });
              continue;
            }
            const existingIdx = accounts.findIndex((a) => a.uid === uid);
            if (existingIdx >= 0) {
              if (onDuplicate === 'skip') {
                skippedCount += 1;
                continue;
              }
              const cur = accounts[existingIdx]!;
              const nextName = name;
              const nextStatus = status ?? cur.status;
              const nextNote = row.hasNote ? (row.note ?? '') : cur.note;
              const nextGroupName = row.hasGroup
                ? row.group || null
                : cur.group_name;
              const changedFields: ChangeEntry[] = [];
              if (nextName !== cur.name) changedFields.push({ field: 'name', old: cur.name, new: nextName });
              if (nextStatus !== cur.status) changedFields.push({ field: 'status', old: cur.status, new: nextStatus });
              if (nextNote !== cur.note) changedFields.push({ field: 'note', old: cur.note || null, new: nextNote || null });
              if (nextGroupName !== cur.group_name) changedFields.push({ field: 'group', old: cur.group_name, new: nextGroupName });
              if (changedFields.length === 0) {
                unchangedCount += 1;
                continue;
              }
              updatedCount += 1;
              if (!dryRun) {
                const grp = nextGroupName ? ensureAccountGroup(nextGroupName) : null;
                accounts[existingIdx] = {
                  ...cur,
                  name: nextName,
                  status: nextStatus,
                  note: nextNote,
                  group_id: grp?.id ?? null,
                  group_name: grp?.name ?? null,
                  source: 'import',
                  synced_at: nowIso,
                  updated_at: nowIso,
                };
                addHistory(accountHistory, cur.id, currentUser.username, 'imported', changedFields, runId);
              }
            } else {
              createdCount += 1;
              if (!dryRun) {
                const grp = row.group ? ensureAccountGroup(row.group) : null;
                const created: Account = {
                  id: `acc-${crypto.randomUUID().slice(0, 8)}`,
                  uid,
                  name,
                  group_id: grp?.id ?? null,
                  group_name: grp?.name ?? null,
                  device_id: null,
                  device_name: null,
                  pages_count: 0,
                  live_count: 0,
                  die_count: 0,
                  unknown_count: 0,
                  status: status ?? 'PENDING',
                  note: row.note ?? '',
                  source: 'import',
                  synced_at: nowIso,
                  created_at: nowIso,
                  updated_at: nowIso,
                };
                accounts.unshift(created);
                addHistory(
                  accountHistory,
                  created.id,
                  currentUser.username,
                  'imported',
                  [{ field: 'name', old: null, new: created.name }],
                  runId,
                );
              }
            }
          } else {
            let linkedAcc: Account | null = null;
            if (row.hasAccountUid && row.account_uid) {
              const found = accounts.find((a) => a.uid === row.account_uid);
              if (!found) {
                failedCount += 1;
                errors.push({ line: row.line, uid, code: 'UNKNOWN_ACCOUNT' });
                continue;
              }
              linkedAcc = found;
            }
            const existingIdx = pages.findIndex((p) => p.uid === uid);
            if (existingIdx >= 0) {
              if (onDuplicate === 'skip') {
                skippedCount += 1;
                continue;
              }
              const cur = pages[existingIdx]!;
              const nextName = name;
              const nextStatus = status ?? cur.status;
              const nextNote = row.hasNote ? (row.note ?? '') : cur.note;
              const nextAccId = row.hasAccountUid ? (linkedAcc?.id ?? null) : cur.account_id;
              const nextAccUid = row.hasAccountUid ? (linkedAcc?.uid ?? null) : cur.account_uid;
              const nextAccName = row.hasAccountUid ? (linkedAcc?.name ?? null) : cur.account_name;
              const changedFields: ChangeEntry[] = [];
              if (nextName !== cur.name) changedFields.push({ field: 'name', old: cur.name, new: nextName });
              if (nextStatus !== cur.status) changedFields.push({ field: 'status', old: cur.status, new: nextStatus });
              if (nextNote !== cur.note) changedFields.push({ field: 'note', old: cur.note || null, new: nextNote || null });
              if (nextAccName !== cur.account_name) changedFields.push({ field: 'account', old: cur.account_name, new: nextAccName });
              if (changedFields.length === 0) {
                unchangedCount += 1;
                continue;
              }
              updatedCount += 1;
              if (!dryRun) {
                pages[existingIdx] = {
                  ...cur,
                  name: nextName,
                  status: nextStatus,
                  note: nextNote,
                  account_id: nextAccId,
                  account_uid: nextAccUid,
                  account_name: nextAccName,
                  source: 'import',
                  synced_at: nowIso,
                  updated_at: nowIso,
                };
                addHistory(pageHistory, cur.id, currentUser.username, 'imported', changedFields, runId);
              }
            } else {
              createdCount += 1;
              if (!dryRun) {
                const created: ManagedPage = {
                  id: `pg-${crypto.randomUUID().slice(0, 8)}`,
                  uid,
                  name,
                  account_id: linkedAcc?.id ?? null,
                  account_uid: linkedAcc?.uid ?? null,
                  account_name: linkedAcc?.name ?? null,
                  avatar: null,
                  check_status: 'UNKNOWN' as const,
                  permission_status: 'UNKNOWN',
                  last_checked_at: null,
                  status: status ?? 'PENDING',
                  note: row.note ?? '',
                  source: 'import',
                  synced_at: nowIso,
                  created_at: nowIso,
                  updated_at: nowIso,
                };
                pages.unshift(created);
                addHistory(
                  pageHistory,
                  created.id,
                  currentUser.username,
                  'imported',
                  [{ field: 'name', old: null, new: created.name }],
                  runId,
                );
              }
            }
          }
        }

        if (!dryRun && runId) {
          recomputeGroupMembers();
          recomputeAccountPageCounts();
          const state: RunState =
            failedCount === 0
              ? 'SUCCESS'
              : createdCount + updatedCount + unchangedCount + skippedCount > 0
                ? 'PARTIAL'
                : 'FAILED';
          const run: SyncRun = {
            id: runId,
            source: 'import',
            kind,
            state,
            actor_name: currentUser.username,
            file_name: fileName,
            integration_id: null,
            started_at: nowIso,
            finished_at: nowIso,
            total: parsedRows.length,
            created: createdCount,
            updated: updatedCount,
            unchanged: unchangedCount,
            skipped: skippedCount,
            failed: failedCount,
            error_code: null,
          };
          syncRuns.unshift(run);
          syncRunErrors.set(runId, errors.slice(0, 1000));
          recordActivity({
            actor_type: 'user',
            actor_id: currentUser.id,
            actor_name: currentUser.username,
            action: `${kind}.imported`,
            details: { run_id: runId, count: createdCount + updatedCount },
            request_id: reqId,
          });
          broadcastDataChanged([kind, 'groups', 'sync']);
          broadcastSse('overview.changed', buildOverview());
        }

        const result: ImportResult = {
          run_id: runId,
          dry_run: dryRun,
          total: parsedRows.length,
          created: createdCount,
          updated: updatedCount,
          unchanged: unchangedCount,
          skipped: skippedCount,
          failed: failedCount,
          errors: errors.slice(0, 100),
        };
        sendJson(res, 200, result, reqId);
        return;
      }

      // GET /sync/status
      if (method === 'GET' && subPath === '/sync/status') {
        const lastSeenDev = devices
          .map((d) => d.last_seen_at)
          .filter((v): v is string => Boolean(v))
          .sort()
          .at(-1) ?? null;
        const lastAccSync = accounts
          .map((a) => a.synced_at)
          .filter((v): v is string => Boolean(v))
          .sort()
          .at(-1) ?? null;
        const lastPageSync = pages
          .map((p) => p.synced_at)
          .filter((v): v is string => Boolean(v))
          .sort()
          .at(-1) ?? null;
        const cutoff24h = Date.now() - 24 * 3_600_000;
        const statusPayload: SyncStatus = {
          devices: devicesEnabled
            ? {
                total: devices.filter((d) => d.approval !== 'REVOKED').length,
                online: devices.filter((d) => d.approval === 'APPROVED' && d.status === 'ONLINE').length,
                offline: devices.filter((d) => d.approval === 'APPROVED' && d.status === 'OFFLINE').length,
                never_seen: devices.filter((d) => d.last_seen_at === null).length,
                last_seen_at: lastSeenDev,
              }
            : null,
          accounts: {
            total: accounts.length,
            never_synced: accounts.filter((a) => a.synced_at === null).length,
            last_synced_at: lastAccSync,
          },
          pages: {
            total: pages.length,
            never_synced: pages.filter((p) => p.synced_at === null).length,
            last_synced_at: lastPageSync,
          },
          running: syncRuns.filter((r) => r.state === 'RUNNING'),
          last_import: syncRuns.find((r) => r.source === 'import') ?? null,
          last_api: syncRuns.find((r) => r.source === 'api') ?? null,
          failed_24h: syncRuns.filter(
            (r) => r.state === 'FAILED' && new Date(r.started_at).getTime() >= cutoff24h,
          ).length,
        };
        sendJson(res, 200, statusPayload, reqId);
        return;
      }

      // GET /sync/runs
      if (method === 'GET' && subPath === '/sync/runs') {
        const source = sp.get('source');
        const kind = sp.get('kind');
        const state = sp.get('state');
        const filtered = syncRuns.filter((r) => {
          if (source && r.source !== source) return false;
          if (kind && r.kind !== kind) return false;
          if (state && r.state !== state) return false;
          return true;
        });
        sendJson(res, 200, pageOf(filtered, sp), reqId);
        return;
      }

      // GET /sync/runs/:id/errors
      const runErrMatch = /^\/sync\/runs\/([^/]+)\/errors$/.exec(subPath);
      if (runErrMatch && method === 'GET') {
        const runId = decodeURIComponent(runErrMatch[1]!);
        if (!syncRuns.some((r) => r.id === runId)) {
          sendError(res, 404, 'NOT_FOUND', 'Sync run not found', reqId);
          return;
        }
        sendJson(res, 200, pageOf(syncRunErrors.get(runId) ?? [], sp), reqId);
        return;
      }

      // GET /sync/page-runs
      if (method === 'GET' && subPath === '/sync/page-runs') {
        sendJson(res, 200, pageOf([], sp), reqId);
        return;
      }

      // GET /sync/page-runs/:id
      const pageSyncRunMatch = /^\/sync\/page-runs\/([^/]+)$/.exec(subPath);
      if (pageSyncRunMatch && method === 'GET') {
        sendError(res, 404, 'NOT_FOUND', 'Page sync run not found', reqId);
        return;
      }

      // GET /jobs
      if (method === 'GET' && subPath === '/jobs') {
        sendJson(res, 200, pageOf([], sp), reqId);
        return;
      }

      // GET /jobs/:id
      const jobIdMatch = /^\/jobs\/([^/]+)$/.exec(subPath);
      if (jobIdMatch && method === 'GET') {
        sendError(res, 404, 'NOT_FOUND', 'Job not found', reqId);
        return;
      }

      // POST /jobs
      if (method === 'POST' && subPath === '/jobs') {
        const body = (await readJsonBody(req)) as { device_id: string; action: string; payload?: Record<string, unknown>; priority?: number };
        sendJson(res, 201, {
          id: crypto.randomUUID(),
          device_id: body.device_id,
          account_uid: null,
          page_uid: null,
          action: body.action,
          payload: body.payload ?? {},
          status: 'CREATED',
          priority: body.priority ?? 0,
          idempotency_key: null,
          retry_count: 0,
          max_retries: 3,
          result_code: null,
          error_code: null,
          created_at: new Date().toISOString(),
          claimed_at: null,
          started_at: null,
          completed_at: null,
          expired_at: null,
        }, reqId);
        return;
      }

      // DELETE /jobs/:id (cancel)
      if (jobIdMatch && method === 'DELETE') {
        sendError(res, 404, 'NOT_FOUND', 'Job not found', reqId);
        return;
      }

      // /integrations (admin)
      if (subPath === '/integrations' || subPath.startsWith('/integrations/')) {
        if (currentUser.role !== 'admin') {
          sendError(res, 403, 'FORBIDDEN', 'Admin role required', reqId);
          return;
        }
        if (method === 'GET' && subPath === '/integrations') {
          sendJson(
            res,
            200,
            {
              configured: integrationsConfigured,
              missing: integrationsConfigured
                ? []
                : ['META_APP_ID', 'META_APP_SECRET', 'INTEGRATION_KEY', 'PUBLIC_URL'],
              redirect_uri: 'https://farmjob.example.com/api/v1/integrations/meta/callback',
              items: integrations,
            },
            reqId,
          );
          return;
        }
        if (method === 'POST' && subPath === '/integrations/meta/authorize') {
          if (!integrationsConfigured) {
            sendError(res, 409, 'NOT_CONFIGURED', 'Meta integration is not configured', reqId);
            return;
          }
          const state = crypto.randomBytes(12).toString('hex');
          pendingOauthStates.set(state, {
            sessionToken: storedSess.token,
            createdAt: Date.now(),
          });
          sendJson(
            res,
            200,
            {
              url: `/api/v1/integrations/meta/callback?code=mock-oauth-code&state=${state}`,
            },
            reqId,
          );
          return;
        }
        const intMatch = /^\/integrations\/([^/]+)(?:\/(sync|disconnect))?$/.exec(subPath);
        if (intMatch) {
          const intId = decodeURIComponent(intMatch[1]!);
          const action = intMatch[2];
          const idx = integrations.findIndex((i) => i.id === intId);
          if (idx < 0) {
            sendError(res, 404, 'NOT_FOUND', 'Integration not found', reqId);
            return;
          }
          const item = integrations[idx]!;
          if (!action && method === 'PATCH') {
            const body = (await readJsonBody(req)) as Record<string, unknown> | undefined;
            if (!body || hasUnknownKeys(body, ['account_id']) || !('account_id' in body)) {
              sendError(res, 400, 'VALIDATION', 'account_id required', reqId);
              return;
            }
            let linked: Account | null = null;
            if (body.account_id !== null) {
              const found = accounts.find((a) => a.id === body.account_id);
              if (!found) {
                sendError(res, 404, 'NOT_FOUND', 'Account not found', reqId);
                return;
              }
              linked = found;
            }
            const updated: Integration = {
              ...item,
              account_id: linked?.id ?? null,
              account_name: linked?.name ?? null,
            };
            integrations[idx] = updated;
            recordActivity({
              actor_type: 'user',
              actor_id: currentUser.id,
              actor_name: currentUser.username,
              action: 'integration.linked',
              target_type: 'integration',
              target_id: item.id,
              request_id: reqId,
            });
            broadcastDataChanged(['integrations']);
            sendJson(res, 200, updated, reqId);
            return;
          }
          if (action === 'sync' && method === 'POST') {
            if (item.state !== 'CONNECTED') {
              sendError(res, 409, 'INVALID_STATE', 'Integration is not connected', reqId);
              return;
            }
            const nowIso = new Date().toISOString();
            const run: SyncRun = {
              id: `run-${crypto.randomUUID().slice(0, 8)}`,
              source: 'api',
              kind: 'pages',
              state: 'SUCCESS',
              actor_name: currentUser.username,
              file_name: null,
              integration_id: item.id,
              started_at: nowIso,
              finished_at: nowIso,
              total: Math.max(1, item.pages_count),
              created: 0,
              updated: Math.max(1, item.pages_count),
              unchanged: 0,
              skipped: 0,
              failed: 0,
              error_code: null,
            };
            syncRuns.unshift(run);
            integrations[idx] = { ...item, last_sync_at: nowIso, last_error: null };
            recordActivity({
              actor_type: 'user',
              actor_id: currentUser.id,
              actor_name: currentUser.username,
              action: 'integration.synced',
              target_type: 'integration',
              target_id: item.id,
              details: { run_id: run.id },
              request_id: reqId,
            });
            broadcastDataChanged(['integrations', 'sync', 'pages']);
            sendJson(res, 202, run, reqId);
            return;
          }
          if (action === 'disconnect' && method === 'POST') {
            const updated: Integration = {
              ...item,
              state: 'DISCONNECTED',
              expires_at: null,
            };
            integrations[idx] = updated;
            recordActivity({
              actor_type: 'user',
              actor_id: currentUser.id,
              actor_name: currentUser.username,
              action: 'integration.disconnected',
              target_type: 'integration',
              target_id: item.id,
              request_id: reqId,
            });
            broadcastDataChanged(['integrations']);
            sendJson(res, 200, updated, reqId);
            return;
          }
        }
      }

      // GET /stats
      if (method === 'GET' && subPath === '/stats') {
        const rawDays = Number.parseInt(sp.get('days') ?? '30', 10);
        if (![7, 30, 90].includes(rawDays)) {
          sendError(res, 400, 'VALIDATION', 'days must be 7, 30, or 90', reqId);
          return;
        }
        const bucketize = (vals: Array<string | null>) => {
          const map = new Map<string | null, number>();
          for (const v of vals) map.set(v, (map.get(v) ?? 0) + 1);
          return Array.from(map.entries()).map(([key, count]) => ({ key, count }));
        };
        const activeDevs = devices.filter((d) => d.approval !== 'REVOKED');
        const days = Array.from({ length: rawDays }).map((_, idx) => {
          const d = new Date(baseNow - (rawDays - 1 - idx) * 86_400_000);
          return {
            day: d.toISOString().slice(0, 10),
            devices_online: devicesEnabled ? Math.min(activeDevs.length, 6 + (idx % 5)) : 0,
            device_events: devicesEnabled ? 40 + ((idx * 13) % 85) : 0,
            account_changes: 2 + (idx % 6),
            page_changes: 3 + ((idx * 3) % 9),
          };
        });
        const stats: Stats = {
          devices: devicesEnabled
            ? {
                by_group: bucketize(activeDevs.map((d) => d.group_name)),
                by_model: bucketize(activeDevs.map((d) => d.model)),
                by_os: bucketize(activeDevs.map((d) => d.os_version)),
                by_app: bucketize(activeDevs.map((d) => d.app_version)),
              }
            : null,
          accounts: {
            by_status: bucketize(accounts.map((a) => a.status)),
            by_group: bucketize(accounts.map((a) => a.group_name)),
          },
          pages: {
            by_status: bucketize(pages.map((p) => p.status)),
            without_account: pages.filter((p) => p.account_id === null).length,
          },
          days,
        };
        sendJson(res, 200, stats, reqId);
        return;
      }

      // GET /permissions
      if (method === 'GET' && subPath === '/permissions') {
        sendJson(res, 200, { items: PERMISSIONS_MATRIX }, reqId);
        return;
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
          const ttl = body.ttl_minutes === undefined ? 60 : Number(body.ttl_minutes);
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
          recordActivity({
            actor_type: 'user',
            actor_id: currentUser.id,
            actor_name: currentUser.username,
            action: 'enrollment_code.created',
            target_type: 'enrollment_code',
            target_id: id,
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
        const filtered = alerts.filter((a) => {
          if (stFilter && a.state !== stFilter) return false;
          if (typeFilter && a.type !== typeFilter) return false;
          return true;
        });
        sendJson(res, 200, pageOf(filtered, sp), reqId);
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
        const category = sp.get('category') as ActivityCategory | null;
        const action = (sp.get('action') ?? '').trim().toLowerCase();
        const deviceId = sp.get('device_id');
        const fromIso = sp.get('from');
        const toIso = sp.get('to');
        const fromTs = fromIso ? new Date(fromIso).getTime() : null;
        const toTs = toIso ? new Date(toIso).getTime() : null;

        return activities.filter((act) => {
          if (category && classifyActivityCategory(act.action) !== category) return false;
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

      if (method === 'GET' && subPath === '/activity') {
        sendJson(res, 200, pageOf(getFilteredActivities(), sp), reqId);
        return;
      }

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
        sendJson(res, 200, { current: pts[pts.length - 1] ?? null, items: pts }, reqId);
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
            details: { fields: Object.keys(body).filter((k) => k !== 'version') },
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
            details: { new_role: created.role },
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

        const oldRole = target.role;
        target.role = nextRole;
        target.disabled = nextDisabled;
        if (typeof body.password === 'string') {
          target.password = body.password;
        }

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
          details: { old_role: oldRole, new_role: target.role, disabled: target.disabled },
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
    setDevicesEnabled: (enabled: boolean) => {
      devicesEnabled = enabled;
    },
    setIntegrationsConfigured: (configured: boolean) => {
      integrationsConfigured = configured;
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
    emitDataChanged: (kinds: DataChange[]) => {
      broadcastDataChanged(kinds);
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
      broadcastDataChanged(['devices']);
      return updated;
    },
    updateAccountAndBroadcast: (id: string, patch: Partial<Account>) => {
      const idx = accounts.findIndex((a) => a.id === id);
      if (idx < 0) return null;
      const updated: Account = {
        ...accounts[idx]!,
        ...patch,
        updated_at: new Date().toISOString(),
      };
      accounts[idx] = updated;
      broadcastDataChanged(['accounts']);
      return updated;
    },
    openAlertAndBroadcast: (partial?: Partial<Alert>) => {
      const al: Alert = {
        id: `alt-${crypto.randomUUID().slice(0, 6)}`,
        type: partial?.type ?? 'HOST_CPU',
        state: 'OPEN',
        severity: partial?.severity ?? 'warning',
        device_id: partial?.device_id ?? null,
        device_name: partial?.device_name ?? null,
        value: partial?.value ?? 92.5,
        opened_at: new Date().toISOString(),
        acked_at: null,
        acked_by: null,
        resolved_at: null,
      };
      alerts.unshift(al);
      broadcastSse('alert.updated', al);
      broadcastSse('overview.changed', buildOverview());
      return al;
    },
    close: async () => {
      for (const sub of Array.from(sseClients)) {
        sseClients.delete(sub);
        try {
          sub.res.end();
        } catch {
          // ignore
        }
      }
      if ('closeAllConnections' in server) {
        server.closeAllConnections();
      }
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    },
  };
}

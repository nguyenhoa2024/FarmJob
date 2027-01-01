import type {
  Activity,
  ActorType,
  AiTasksResponse,
  Alert,
  AlertState,
  AlertType,
  ApiErrorBody,
  Approval,
  Backup,
  Device,
  DeviceSortField,
  DeviceStatus,
  EnrollmentCode,
  EnrollmentCodeCreated,
  Heartbeat,
  ItemsResponse,
  MetricRange,
  Overview,
  PageQuery,
  PaginatedResponse,
  Role,
  Session,
  Settings,
  SettingsPatch,
  SortOrder,
  SystemMetricsResponse,
  User,
} from '../types/api.ts';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly serverMessage: string;
  readonly requestId: string | null;
  readonly details: Array<Record<string, unknown>>;

  constructor(opts: {
    status: number;
    code: string;
    serverMessage: string;
    requestId?: string | null;
    details?: Array<Record<string, unknown>>;
  }) {
    super(`${opts.code}: ${opts.serverMessage}`);
    this.name = 'ApiError';
    this.status = opts.status;
    this.code = opts.code;
    this.serverMessage = opts.serverMessage;
    this.requestId = opts.requestId ?? null;
    this.details = opts.details ?? [];
  }
}

export interface DevicesQuery {
  q?: string;
  approval?: Approval | '';
  status?: DeviceStatus | '';
  outdated?: boolean | '';
  sort?: DeviceSortField;
  order?: SortOrder;
  page?: number;
  page_size?: number;
}

export interface ActivityQuery {
  q?: string;
  actor_type?: ActorType | '';
  action?: string;
  device_id?: string;
  from?: string;
  to?: string;
  page?: number;
  page_size?: number;
}

export interface AlertsQuery {
  state?: AlertState | '';
  type?: AlertType | '';
  page?: number;
  page_size?: number;
}

export interface ApiClientOptions {
  baseUrl?: string;
  fetchFn?: typeof fetch;
  onUnauthorized?: () => void;
}

function fallbackCodeForStatus(status: number): string {
  if (status === 400) return 'VALIDATION';
  if (status === 401) return 'UNAUTHORIZED';
  if (status === 403) return 'FORBIDDEN';
  if (status === 404) return 'NOT_FOUND';
  if (status === 409) return 'INVALID_STATE';
  if (status === 429) return 'RATE_LIMITED';
  if (status === 503) return 'SERVICE_UNAVAILABLE';
  return 'INTERNAL_ERROR';
}

export function buildQueryString(
  params?: Record<string, string | number | boolean | null | undefined>,
): string {
  if (!params) return '';
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    sp.set(k, String(v));
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : '';
}

export class ApiClient {
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;
  private csrfToken: string | null = null;
  private onUnauthorized?: () => void;

  constructor(opts: ApiClientOptions = {}) {
    this.baseUrl = opts.baseUrl ?? '/api/v1';
    this.fetchFn = opts.fetchFn ?? ((input, init) => globalThis.fetch(input, init));
    this.onUnauthorized = opts.onUnauthorized;
  }

  setUnauthorizedHandler(fn: (() => void) | undefined): void {
    this.onUnauthorized = fn;
  }

  setCsrfToken(token: string | null): void {
    this.csrfToken = token;
  }

  getCsrfToken(): string | null {
    return this.csrfToken;
  }

  async request<T>(
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    path: string,
    options: {
      body?: unknown;
      signal?: AbortSignal;
      skipUnauthorizedHook?: boolean;
    } = {},
  ): Promise<T> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (method !== 'GET' && this.csrfToken) {
      headers['x-csrf-token'] = this.csrfToken;
    }
    let serializedBody: string | undefined;
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      serializedBody = JSON.stringify(options.body);
    }

    let response: Response;
    try {
      response = await this.fetchFn(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: serializedBody,
        credentials: 'same-origin',
        signal: options.signal,
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw err;
      }
      throw new ApiError({
        status: 0,
        code: 'NETWORK_ERROR',
        serverMessage: err instanceof Error ? err.message : 'Network failure',
      });
    }

    if (!response.ok) {
      const apiErr = await this.parseErrorResponse(response);
      if (response.status === 401 && !options.skipUnauthorizedHook) {
        this.csrfToken = null;
        this.onUnauthorized?.();
      }
      throw apiErr;
    }

    if (response.status === 204) {
      return undefined as T;
    }

    const data = (await response.json()) as T;
    return data;
  }

  async fetchCsv(path: string): Promise<{ csvText: string; filename: string }> {
    let response: Response;
    try {
      response = await this.fetchFn(`${this.baseUrl}${path}`, {
        method: 'GET',
        headers: { Accept: 'text/csv, application/json' },
        credentials: 'same-origin',
      });
    } catch (err) {
      throw new ApiError({
        status: 0,
        code: 'NETWORK_ERROR',
        serverMessage: err instanceof Error ? err.message : 'Network failure',
      });
    }

    if (!response.ok) {
      const apiErr = await this.parseErrorResponse(response);
      if (response.status === 401) {
        this.csrfToken = null;
        this.onUnauthorized?.();
      }
      throw apiErr;
    }

    const csvText = await response.text();
    const disposition = response.headers.get('content-disposition') ?? '';
    const match = /filename="?([^";]+)"?/i.exec(disposition);
    const filename = match?.[1] ?? 'export.csv';
    return { csvText, filename };
  }

  private async parseErrorResponse(response: Response): Promise<ApiError> {
    const headerReqId = response.headers.get('x-request-id');
    try {
      const parsed = (await response.json()) as Partial<ApiErrorBody>;
      if (parsed && typeof parsed === 'object' && parsed.error) {
        return new ApiError({
          status: response.status,
          code: parsed.error.code || fallbackCodeForStatus(response.status),
          serverMessage: parsed.error.message || response.statusText,
          requestId: parsed.error.request_id || headerReqId,
          details: parsed.error.details,
        });
      }
    } catch {
      // Non-JSON error body
    }
    return new ApiError({
      status: response.status,
      code: fallbackCodeForStatus(response.status),
      serverMessage: response.statusText || 'Request failed',
      requestId: headerReqId,
    });
  }

  // Auth
  async login(username: string, password: string): Promise<Session> {
    const session = await this.request<Session>('POST', '/auth/login', {
      body: { username, password },
      skipUnauthorizedHook: true,
    });
    this.csrfToken = session.csrf_token;
    return session;
  }

  async logout(): Promise<void> {
    await this.request<void>('POST', '/auth/logout', { skipUnauthorizedHook: true });
    this.csrfToken = null;
  }

  async getMe(skipUnauthorizedHook = false): Promise<Session> {
    const session = await this.request<Session>('GET', '/auth/me', {
      skipUnauthorizedHook,
    });
    this.csrfToken = session.csrf_token;
    return session;
  }

  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    await this.request<void>('POST', '/auth/password', {
      body: { current_password: currentPassword, new_password: newPassword },
    });
  }

  // OpenAPI document
  async getOpenApiSpec(signal?: AbortSignal): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>('GET', '/openapi.json', { signal });
  }

  // Backups (Admin)
  async getBackups(signal?: AbortSignal): Promise<ItemsResponse<Backup>> {
    return this.request<ItemsResponse<Backup>>('GET', '/system/backups', { signal });
  }

  async createBackup(): Promise<Backup> {
    return this.request<Backup>('POST', '/system/backups');
  }

  // Overview
  async getOverview(signal?: AbortSignal): Promise<Overview> {
    return this.request<Overview>('GET', '/overview', { signal });
  }

  // Devices
  async getDevices(
    query: DevicesQuery,
    signal?: AbortSignal,
  ): Promise<PaginatedResponse<Device>> {
    const qs = buildQueryString({
      q: query.q,
      approval: query.approval,
      status: query.status,
      outdated: query.outdated === '' ? undefined : query.outdated,
      sort: query.sort,
      order: query.order,
      page: query.page,
      page_size: query.page_size,
    });
    return this.request<PaginatedResponse<Device>>('GET', `/devices${qs}`, { signal });
  }

  async exportDevicesCsv(
    query: Omit<DevicesQuery, 'page' | 'page_size'>,
  ): Promise<{ csvText: string; filename: string }> {
    const qs = buildQueryString({
      q: query.q,
      approval: query.approval,
      status: query.status,
      outdated: query.outdated === '' ? undefined : query.outdated,
      sort: query.sort,
      order: query.order,
    });
    const res = await this.fetchCsv(`/devices/export.csv${qs}`);
    return {
      csvText: res.csvText,
      filename: res.filename === 'export.csv' ? 'devices.csv' : res.filename,
    };
  }

  async getDevice(id: string, signal?: AbortSignal): Promise<Device> {
    return this.request<Device>('GET', `/devices/${encodeURIComponent(id)}`, { signal });
  }

  async patchDevice(
    id: string,
    patch: { name?: string; note?: string },
  ): Promise<Device> {
    return this.request<Device>('PATCH', `/devices/${encodeURIComponent(id)}`, {
      body: patch,
    });
  }

  async approveDevice(id: string): Promise<Device> {
    return this.request<Device>('POST', `/devices/${encodeURIComponent(id)}/approve`);
  }

  async revokeDevice(id: string): Promise<Device> {
    return this.request<Device>('POST', `/devices/${encodeURIComponent(id)}/revoke`);
  }

  async getDeviceHeartbeats(
    id: string,
    limit = 100,
    signal?: AbortSignal,
  ): Promise<ItemsResponse<Heartbeat>> {
    return this.request<ItemsResponse<Heartbeat>>(
      'GET',
      `/devices/${encodeURIComponent(id)}/heartbeats?limit=${limit}`,
      { signal },
    );
  }

  // Enrollment codes
  async getEnrollmentCodes(
    query: PageQuery,
    signal?: AbortSignal,
  ): Promise<PaginatedResponse<EnrollmentCode>> {
    return this.request<PaginatedResponse<EnrollmentCode>>('GET', `/enrollment-codes${buildQueryString({ ...query })}`, {
      signal,
    });
  }

  async createEnrollmentCode(
    label: string,
    ttlMinutes: number,
  ): Promise<EnrollmentCodeCreated> {
    return this.request<EnrollmentCodeCreated>('POST', '/enrollment-codes', {
      body: { label, ttl_minutes: ttlMinutes },
    });
  }

  // Alerts
  async getAlerts(
    query: AlertsQuery,
    signal?: AbortSignal,
  ): Promise<PaginatedResponse<Alert>> {
    const qs = buildQueryString({
      state: query.state,
      type: query.type,
      page: query.page,
      page_size: query.page_size,
    });
    return this.request<PaginatedResponse<Alert>>('GET', `/alerts${qs}`, { signal });
  }

  async ackAlert(id: string): Promise<Alert> {
    return this.request<Alert>('POST', `/alerts/${encodeURIComponent(id)}/ack`);
  }

  // Activity
  async getActivity(
    query: ActivityQuery,
    signal?: AbortSignal,
  ): Promise<PaginatedResponse<Activity>> {
    const qs = buildQueryString({
      q: query.q,
      actor_type: query.actor_type,
      action: query.action,
      device_id: query.device_id,
      from: query.from,
      to: query.to,
      page: query.page,
      page_size: query.page_size,
    });
    return this.request<PaginatedResponse<Activity>>('GET', `/activity${qs}`, {
      signal,
    });
  }

  async exportActivityCsv(
    query: Omit<ActivityQuery, 'page' | 'page_size'>,
  ): Promise<{ csvText: string; filename: string }> {
    const qs = buildQueryString({
      q: query.q,
      actor_type: query.actor_type,
      action: query.action,
      device_id: query.device_id,
      from: query.from,
      to: query.to,
    });
    const res = await this.fetchCsv(`/activity/export.csv${qs}`);
    return {
      csvText: res.csvText,
      filename: res.filename === 'export.csv' ? 'activity.csv' : res.filename,
    };
  }

  // System metrics
  async getSystemMetrics(
    range: MetricRange,
    signal?: AbortSignal,
  ): Promise<SystemMetricsResponse> {
    return this.request<SystemMetricsResponse>(
      'GET',
      `/system/metrics?range=${encodeURIComponent(range)}`,
      { signal },
    );
  }

  // Settings
  async getSettings(signal?: AbortSignal): Promise<Settings> {
    return this.request<Settings>('GET', '/settings', { signal });
  }

  async patchSettings(patch: SettingsPatch): Promise<Settings> {
    return this.request<Settings>('PATCH', '/settings', { body: patch });
  }

  // Users
  async getUsers(query: PageQuery, signal?: AbortSignal): Promise<PaginatedResponse<User>> {
    return this.request<PaginatedResponse<User>>('GET', `/users${buildQueryString({ ...query })}`, { signal });
  }

  async createUser(body: {
    username: string;
    password: string;
    role: Role;
  }): Promise<User> {
    return this.request<User>('POST', '/users', { body });
  }

  async patchUser(
    id: string,
    patch: { role?: Role; disabled?: boolean; password?: string },
  ): Promise<User> {
    return this.request<User>('PATCH', `/users/${encodeURIComponent(id)}`, {
      body: patch,
    });
  }

  // AI coordinator tasks
  async getAiTasks(signal?: AbortSignal): Promise<AiTasksResponse> {
    return this.request<AiTasksResponse>('GET', '/ai/tasks', { signal });
  }
}

export const apiClient = new ApiClient();

export function triggerCsvDownload(csvText: string, filename: string): void {
  if (typeof document === 'undefined') return;
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

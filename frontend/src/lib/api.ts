import type {
  AccessStatus,
  Account,
  AccountBulkRequest,
  AccountCreate,
  AccountPatch,
  AccountSortField,
  Activity,
  ActivityCategory,
  ActorType,
  AiTasksResponse,
  Alert,
  AlertState,
  AlertType,
  ApiErrorBody,
  Approval,
  CheckStatus,
  AuthorizeResponse,
  Backup,
  BulkResult,
  Change,
  Connection,
  DataKind,
  Device,
  DeviceBulkRequest,
  DeviceSortField,
  DeviceStatus,
  EnrollmentCode,
  EnrollmentCodeCreated,
  Group,
  GroupCreate,
  GroupKind,
  GroupPatch,
  Heartbeat,
  ImportRequest,
  ImportResult,
  Integration,
  IntegrationsResponse,
  ItemsResponse,
  Job,
  JobCreate,
  ManagedPage,
  ManagedPageBulkRequest,
  ManagedPageCreate,
  ManagedPagePatch,
  ManagedPageSortField,
  MetricRange,
  Overview,
  PageQuery,
  PageSyncItem,
  PageSyncRun,
  PaginatedResponse,
  Permission,
  Role,
  RowError,
  RunState,
  Session,
  Settings,
  SettingsPatch,
  SortOrder,
  Source,
  Stats,
  StatsDays,
  SyncRun,
  SyncStatus,
  SystemMetricsResponse,
  User,
  Server,
  NvcProfile,
  FetchJobsResult,
  InteractionStatsResponse,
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
  group_id?: string;
  ids?: string;
  sort?: DeviceSortField;
  order?: SortOrder;
  page?: number;
  page_size?: number;
  deleted?: boolean;
}

export interface AccountsQuery {
  q?: string;
  status?: AccessStatus | '';
  group_id?: string;
  device_id?: string;
  source?: Source | '';
  has_pages?: boolean | '';
  updated_from?: string;
  updated_to?: string;
  sort?: AccountSortField;
  order?: SortOrder;
  page?: number;
  page_size?: number;
  ids?: string;
}

export interface PagesQuery {
  q?: string;
  status?: AccessStatus | '';
  check_status?: CheckStatus | '';
  source?: Source | '';
  account_id?: string;
  updated_from?: string;
  updated_to?: string;
  sort?: ManagedPageSortField;
  order?: SortOrder;
  page?: number;
  page_size?: number;
  ids?: string;
}

export interface ActivityQuery {
  q?: string;
  actor_type?: ActorType | '';
  category?: ActivityCategory | '';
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

export interface SyncRunsQuery {
  source?: 'import' | 'api' | '';
  kind?: DataKind | '';
  state?: RunState | '';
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
      group_id: query.group_id,
      ids: query.ids,
      sort: query.sort,
      order: query.order,
      page: query.page,
      page_size: query.page_size,
      deleted: query.deleted || undefined,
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
      group_id: query.group_id,
      ids: query.ids,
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
    patch: { name?: string; note?: string; group_id?: string | null },
  ): Promise<Device> {
    return this.request<Device>('PATCH', `/devices/${encodeURIComponent(id)}`, {
      body: patch,
    });
  }

  async bulkDevices(body: DeviceBulkRequest): Promise<BulkResult> {
    return this.request<BulkResult>('POST', '/devices/bulk', { body });
  }

  async approveDevice(id: string): Promise<Device> {
    return this.request<Device>('POST', `/devices/${encodeURIComponent(id)}/approve`);
  }

  async revokeDevice(id: string): Promise<Device> {
    return this.request<Device>('POST', `/devices/${encodeURIComponent(id)}/revoke`);
  }

  async deleteDevice(id: string): Promise<Device> {
    return this.request<Device>('DELETE', `/devices/${encodeURIComponent(id)}`);
  }

  async restoreDevice(id: string): Promise<Device> {
    return this.request<Device>('POST', `/devices/${encodeURIComponent(id)}/restore`);
  }

  async addManualDevice(body: {
    name: string;
    ip?: string;
    model?: string;
    note?: string;
    group_id?: string | null;
  }): Promise<Device> {
    return this.request<Device>('POST', '/devices', { body });
  }

  async scanLanDevices(timeout = 5000, ipRange?: string): Promise<{
    items: Array<{
      name: string;
      ip: string;
      port: number;
      service: string;
      model: string;
      os_version: string;
      battery: number;
      engine_version: string;
      already_added: boolean;
    }>;
    scanned_at: string;
    total_probed: number;
    subnets: string[];
  }> {
    const body: Record<string, unknown> = { timeout };
    if (ipRange) body.ip_range = ipRange;
    return this.request('POST', '/devices/scan', { body });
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

  async getDeviceConnections(
    id: string,
    query: PageQuery,
    signal?: AbortSignal,
  ): Promise<PaginatedResponse<Connection>> {
    return this.request<PaginatedResponse<Connection>>(
      'GET',
      `/devices/${encodeURIComponent(id)}/connections${buildQueryString({ ...query })}`,
      { signal },
    );
  }

  // Groups
  async getGroups(
    kind?: GroupKind,
    signal?: AbortSignal,
  ): Promise<ItemsResponse<Group>> {
    const qs = buildQueryString({ kind });
    return this.request<ItemsResponse<Group>>('GET', `/groups${qs}`, { signal });
  }

  async createGroup(body: GroupCreate): Promise<Group> {
    return this.request<Group>('POST', '/groups', { body });
  }

  async patchGroup(id: string, body: GroupPatch): Promise<Group> {
    return this.request<Group>('PATCH', `/groups/${encodeURIComponent(id)}`, { body });
  }

  async deleteGroup(id: string): Promise<void> {
    return this.request<void>('DELETE', `/groups/${encodeURIComponent(id)}`);
  }

  // Accounts
  async getAccounts(
    query: AccountsQuery,
    signal?: AbortSignal,
  ): Promise<PaginatedResponse<Account>> {
    const qs = buildQueryString({
      q: query.q,
      status: query.status,
      group_id: query.group_id,
      device_id: query.device_id,
      source: query.source,
      has_pages: query.has_pages === '' ? undefined : query.has_pages,
      updated_from: query.updated_from,
      updated_to: query.updated_to,
      sort: query.sort,
      order: query.order,
      page: query.page,
      page_size: query.page_size,
      ids: query.ids,
    });
    return this.request<PaginatedResponse<Account>>('GET', `/accounts${qs}`, { signal });
  }

  async createAccount(body: AccountCreate): Promise<Account> {
    return this.request<Account>('POST', '/accounts', { body });
  }

  async getAccount(id: string, signal?: AbortSignal): Promise<Account> {
    return this.request<Account>('GET', `/accounts/${encodeURIComponent(id)}`, { signal });
  }

  async patchAccount(id: string, body: AccountPatch): Promise<Account> {
    return this.request<Account>('PATCH', `/accounts/${encodeURIComponent(id)}`, { body });
  }

  async deleteAccount(id: string): Promise<void> {
    return this.request<void>('DELETE', `/accounts/${encodeURIComponent(id)}`);
  }

  async bulkAccounts(body: AccountBulkRequest): Promise<BulkResult> {
    return this.request<BulkResult>('POST', '/accounts/bulk', { body });
  }

  async exportAccountsCsv(
    query: Omit<AccountsQuery, 'page' | 'page_size'>,
  ): Promise<{ csvText: string; filename: string }> {
    const qs = buildQueryString({
      q: query.q,
      status: query.status,
      group_id: query.group_id,
      source: query.source,
      has_pages: query.has_pages === '' ? undefined : query.has_pages,
      updated_from: query.updated_from,
      updated_to: query.updated_to,
      sort: query.sort,
      order: query.order,
      ids: query.ids,
    });
    const res = await this.fetchCsv(`/accounts/export.csv${qs}`);
    return {
      csvText: res.csvText,
      filename: res.filename === 'export.csv' ? 'accounts.csv' : res.filename,
    };
  }

  async getAccountPages(id: string, signal?: AbortSignal): Promise<ItemsResponse<ManagedPage>> {
    return this.request<ItemsResponse<ManagedPage>>('GET', `/accounts/${encodeURIComponent(id)}/pages`, { signal });
  }

  async getAccountHistory(
    id: string,
    query: PageQuery,
    signal?: AbortSignal,
  ): Promise<PaginatedResponse<Change>> {
    return this.request<PaginatedResponse<Change>>(
      'GET',
      `/accounts/${encodeURIComponent(id)}/history${buildQueryString({ ...query })}`,
      { signal },
    );
  }

  // Pages
  async getPages(
    query: PagesQuery,
    signal?: AbortSignal,
  ): Promise<PaginatedResponse<ManagedPage>> {
    const qs = buildQueryString({
      q: query.q,
      status: query.status,
      check_status: query.check_status || undefined,
      source: query.source,
      account_id: query.account_id,
      updated_from: query.updated_from,
      updated_to: query.updated_to,
      sort: query.sort,
      order: query.order,
      page: query.page,
      page_size: query.page_size,
      ids: query.ids,
    });
    return this.request<PaginatedResponse<ManagedPage>>('GET', `/pages${qs}`, { signal });
  }

  async createPage(body: ManagedPageCreate): Promise<ManagedPage> {
    return this.request<ManagedPage>('POST', '/pages', { body });
  }

  async getPage(id: string, signal?: AbortSignal): Promise<ManagedPage> {
    return this.request<ManagedPage>('GET', `/pages/${encodeURIComponent(id)}`, { signal });
  }

  async patchPage(id: string, body: ManagedPagePatch): Promise<ManagedPage> {
    return this.request<ManagedPage>('PATCH', `/pages/${encodeURIComponent(id)}`, { body });
  }

  async deletePage(id: string): Promise<void> {
    return this.request<void>('DELETE', `/pages/${encodeURIComponent(id)}`);
  }

  async bulkPages(body: ManagedPageBulkRequest): Promise<BulkResult> {
    return this.request<BulkResult>('POST', '/pages/bulk', { body });
  }

  async exportPagesCsv(
    query: Omit<PagesQuery, 'page' | 'page_size'>,
  ): Promise<{ csvText: string; filename: string }> {
    const qs = buildQueryString({
      q: query.q,
      status: query.status,
      source: query.source,
      account_id: query.account_id,
      updated_from: query.updated_from,
      updated_to: query.updated_to,
      sort: query.sort,
      order: query.order,
      ids: query.ids,
    });
    const res = await this.fetchCsv(`/pages/export.csv${qs}`);
    return {
      csvText: res.csvText,
      filename: res.filename === 'export.csv' ? 'pages.csv' : res.filename,
    };
  }

  async getPageHistory(
    id: string,
    query: PageQuery,
    signal?: AbortSignal,
  ): Promise<PaginatedResponse<Change>> {
    return this.request<PaginatedResponse<Change>>(
      'GET',
      `/pages/${encodeURIComponent(id)}/history${buildQueryString({ ...query })}`,
      { signal },
    );
  }

  // Imports
  async runImport(body: ImportRequest): Promise<ImportResult> {
    return this.request<ImportResult>('POST', '/imports', { body });
  }

  // Sync
  async getSyncStatus(signal?: AbortSignal): Promise<SyncStatus> {
    return this.request<SyncStatus>('GET', '/sync/status', { signal });
  }

  async getSyncRuns(
    query: SyncRunsQuery,
    signal?: AbortSignal,
  ): Promise<PaginatedResponse<SyncRun>> {
    const qs = buildQueryString({
      source: query.source,
      kind: query.kind,
      state: query.state,
      page: query.page,
      page_size: query.page_size,
    });
    return this.request<PaginatedResponse<SyncRun>>('GET', `/sync/runs${qs}`, { signal });
  }

  async getSyncRunErrors(
    id: string,
    query: PageQuery,
    signal?: AbortSignal,
  ): Promise<PaginatedResponse<RowError>> {
    return this.request<PaginatedResponse<RowError>>(
      'GET',
      `/sync/runs/${encodeURIComponent(id)}/errors${buildQueryString({ ...query })}`,
      { signal },
    );
  }

  // Page Sync Runs (phone sync history)
  async getPageSyncRuns(
    query: { device_id?: string; account_uid?: string; status?: string; page?: number; page_size?: number },
    signal?: AbortSignal,
  ): Promise<PaginatedResponse<PageSyncRun>> {
    const qs = buildQueryString(query);
    return this.request<PaginatedResponse<PageSyncRun>>('GET', `/sync/page-runs${qs}`, { signal });
  }

  async getPageSyncRunDetail(
    id: string,
    signal?: AbortSignal,
  ): Promise<PageSyncRun & { items: PageSyncItem[] }> {
    return this.request('GET', `/sync/page-runs/${encodeURIComponent(id)}`, { signal });
  }

  // Jobs
  async getJobs(
    query: { device_id?: string; account_uid?: string; status?: string; action?: string; page?: number; page_size?: number },
    signal?: AbortSignal,
  ): Promise<PaginatedResponse<Job>> {
    const qs = buildQueryString(query);
    return this.request<PaginatedResponse<Job>>('GET', `/jobs${qs}`, { signal });
  }

  async getJob(id: string, signal?: AbortSignal): Promise<Job> {
    return this.request<Job>('GET', `/jobs/${encodeURIComponent(id)}`, { signal });
  }

  async createJob(body: JobCreate): Promise<Job> {
    return this.request<Job>('POST', '/jobs', { body });
  }

  async cancelJob(id: string): Promise<Job> {
    return this.request<Job>('DELETE', `/jobs/${encodeURIComponent(id)}`);
  }

  async getInteractionStats(signal?: AbortSignal): Promise<InteractionStatsResponse> {
    return this.request<InteractionStatsResponse>('GET', '/jobs/interaction-stats', { signal });
  }

  // Integrations (Admin)
  async getIntegrations(signal?: AbortSignal): Promise<IntegrationsResponse> {
    return this.request<IntegrationsResponse>('GET', '/integrations', { signal });
  }

  async authorizeMetaIntegration(): Promise<AuthorizeResponse> {
    return this.request<AuthorizeResponse>('POST', '/integrations/meta/authorize');
  }

  async patchIntegration(
    id: string,
    body: { account_id: string | null },
  ): Promise<Integration> {
    return this.request<Integration>('PATCH', `/integrations/${encodeURIComponent(id)}`, {
      body,
    });
  }

  async syncIntegration(id: string): Promise<SyncRun> {
    return this.request<SyncRun>('POST', `/integrations/${encodeURIComponent(id)}/sync`);
  }

  async disconnectIntegration(id: string): Promise<Integration> {
    return this.request<Integration>(
      'POST',
      `/integrations/${encodeURIComponent(id)}/disconnect`,
    );
  }

  // Stats
  async getStats(days: StatsDays = 30, signal?: AbortSignal): Promise<Stats> {
    return this.request<Stats>('GET', `/stats?days=${days}`, { signal });
  }

  // Permissions
  async getPermissions(signal?: AbortSignal): Promise<ItemsResponse<Permission>> {
    return this.request<ItemsResponse<Permission>>('GET', '/permissions', { signal });
  }

  // Enrollment codes
  async getEnrollmentCodes(
    query: PageQuery,
    signal?: AbortSignal,
  ): Promise<PaginatedResponse<EnrollmentCode>> {
    return this.request<PaginatedResponse<EnrollmentCode>>(
      'GET',
      `/enrollment-codes${buildQueryString({ ...query })}`,
      { signal },
    );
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
      category: query.category,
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
      category: query.category,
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
    return this.request<PaginatedResponse<User>>(
      'GET',
      `/users${buildQueryString({ ...query })}`,
      { signal },
    );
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

  // Servers (NhiemVuCheo integration)
  async getServers(signal?: AbortSignal): Promise<ItemsResponse<Server>> {
    return this.request<ItemsResponse<Server>>('GET', '/servers', { signal });
  }
  async createServer(body: { name: string; type?: string; base_url?: string; api_key?: string }): Promise<Server> {
    return this.request('POST', '/servers', { body });
  }
  async getServer(id: string, signal?: AbortSignal): Promise<Server> {
    return this.request('GET', `/servers/${encodeURIComponent(id)}`, { signal });
  }
  async patchServer(id: string, patch: { name?: string; base_url?: string; enabled?: boolean; api_key?: string }): Promise<Server> {
    return this.request('PATCH', `/servers/${encodeURIComponent(id)}`, { body: patch });
  }
  async deleteServer(id: string): Promise<void> {
    return this.request('DELETE', `/servers/${encodeURIComponent(id)}`);
  }
  async fetchServerJobs(serverId: string, body: { uid: string; device_id: string; category?: string; limit?: number }): Promise<FetchJobsResult> {
    return this.request('POST', `/servers/${encodeURIComponent(serverId)}/fetch-jobs`, { body });
  }
  async completeServerJob(serverId: string, jobId: string, uid?: string): Promise<unknown> {
    return this.request('POST', `/servers/${encodeURIComponent(serverId)}/complete-job`, { body: { job_id: jobId, uid } });
  }
  async skipServerJob(serverId: string, jobId: string, uid?: string): Promise<unknown> {
    return this.request('POST', `/servers/${encodeURIComponent(serverId)}/skip-job`, { body: { job_id: jobId, uid } });
  }
  async getServerProfile(serverId: string, signal?: AbortSignal): Promise<NvcProfile> {
    return this.request('GET', `/servers/${encodeURIComponent(serverId)}/profile`, { signal });
  }
}

export const apiClient = new ApiClient();

export function triggerFileDownload(
  content: string,
  filename: string,
  mimeType = 'text/csv;charset=utf-8;',
): void {
  if (typeof document === 'undefined') return;
  const blob = new Blob([content], { type: mimeType });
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

export function triggerCsvDownload(csvText: string, filename: string): void {
  triggerFileDownload(csvText, filename, 'text/csv;charset=utf-8;');
}

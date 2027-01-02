export type Role = 'admin' | 'operator' | 'viewer';
export type Approval = 'PENDING' | 'APPROVED' | 'REVOKED';
export type DeviceStatus = 'ONLINE' | 'OFFLINE';
export type AlertState = 'OPEN' | 'ACKED' | 'RESOLVED';
export type AlertType = 'DEVICE_OFFLINE' | 'HOST_CPU' | 'HOST_MEMORY' | 'HOST_DISK';
export type AlertSeverity = 'warning' | 'critical';
export type ActorType = 'user' | 'device' | 'system';
export type ActivityCategory = 'operations' | 'audit';
export type MetricRange = '1h' | '6h' | '24h' | '7d';
export type DeviceSortField =
  | 'name'
  | 'last_seen_at'
  | 'created_at'
  | 'app_version'
  | 'battery_level'
  | 'os_version'
  | 'model';
export type AccountSortField =
  | 'updated_at'
  | 'created_at'
  | 'synced_at'
  | 'name'
  | 'uid'
  | 'pages_count';
export type ManagedPageSortField =
  | 'updated_at'
  | 'created_at'
  | 'synced_at'
  | 'name'
  | 'uid';
export type SortOrder = 'asc' | 'desc';

export type AccessStatus = 'AUTHORIZED' | 'PENDING' | 'EXPIRED' | 'REVOKED';
export type Source = 'manual' | 'import' | 'api';
export type GroupKind = 'device' | 'account';
export type DataKind = 'accounts' | 'pages';
export type DataChange =
  | 'accounts'
  | 'pages'
  | 'groups'
  | 'devices'
  | 'sync'
  | 'integrations'
  | 'jobs';
export type RunState = 'RUNNING' | 'SUCCESS' | 'PARTIAL' | 'FAILED';
export type ImportFormat = 'txt' | 'csv' | 'json';
export type DuplicatePolicy = 'skip' | 'update';
export type RowErrorCode =
  | 'INVALID_UID'
  | 'DUPLICATE_IN_FILE'
  | 'UNKNOWN_ACCOUNT'
  | 'INVALID_NAME'
  | 'INVALID_STATUS'
  | 'INVALID_NOTE'
  | 'INVALID_GROUP'
  | 'INVALID_ROW';

export type IntegrationState = 'CONNECTED' | 'EXPIRED' | 'ERROR' | 'DISCONNECTED';
export type StatsDays = 7 | 30 | 90;

export type PermissionKey =
  | 'devices.view'
  | 'devices.edit'
  | 'devices.export'
  | 'enrollment.manage'
  | 'groups.manage'
  | 'accounts.view'
  | 'accounts.edit'
  | 'accounts.import'
  | 'accounts.export'
  | 'accounts.delete'
  | 'pages.view'
  | 'pages.edit'
  | 'pages.import'
  | 'pages.export'
  | 'pages.delete'
  | 'sync.view'
  | 'integrations.manage'
  | 'alerts.view'
  | 'alerts.ack'
  | 'activity.view'
  | 'activity.export'
  | 'system.view'
  | 'settings.view'
  | 'settings.edit'
  | 'users.manage'
  | 'backups.manage';

export type AiTaskPriority = 'P0' | 'P1' | 'P2';
export type AiTaskState =
  | 'TODO'
  | 'READY'
  | 'RUNNING'
  | 'TESTING'
  | 'REVIEW'
  | 'FIX_REQUIRED'
  | 'HANDOFF'
  | 'WAITING_REVIEW'
  | 'BLOCKED'
  | 'DONE';

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    request_id: string;
    details?: Array<Record<string, unknown>>;
  };
}

export interface User {
  id: string;
  username: string;
  role: Role;
  disabled: boolean;
  created_at: string;
  last_login_at: string | null;
}

export interface SessionModules {
  devices?: boolean;
}

export type AppEnvironment = 'production' | 'staging';

export interface Session {
  user: User;
  csrf_token: string;
  expires_at: string;
  modules?: SessionModules;
  environment?: AppEnvironment;
}

export interface Backup {
  name: string;
  size_bytes: number;
  created_at: string;
}

export interface Device {
  id: string;
  install_id: string;
  name: string;
  note: string;
  model: string;
  os_version: string;
  app_version: string;
  app_build: string;
  approval: Approval;
  status: DeviceStatus;
  outdated: boolean;
  battery_level: number | null;
  free_disk_mb: number | null;
  network: string | null;
  last_ip: string | null;
  last_seen_at: string | null;
  created_at: string;
  updated_at: string;
  group_id: string | null;
  group_name: string | null;
  source: 'enrollment' | 'manual' | 'mdns' | 'lua';
  deleted_at: string | null;
  deleted_by: string | null;
  last_sync_at: string | null;
  sync_page_count: number;
  account_uid: string | null;
}

export interface Connection {
  started_at: string;
  ended_at: string | null;
  duration_seconds: number;
  app_version: string;
  network: string | null;
}

export interface Heartbeat {
  received_at: string;
  app_version: string;
  battery_level: number | null;
  free_disk_mb: number | null;
  network: string | null;
}

export interface EnrollmentCode {
  id: string;
  label: string;
  created_by: string;
  created_at: string;
  expires_at: string;
  used_at: string | null;
  device_id: string | null;
}

export interface EnrollmentCodeCreated extends EnrollmentCode {
  code: string;
}

export interface Activity {
  id: number;
  at: string;
  actor_type: ActorType;
  actor_id: string | null;
  actor_name: string;
  action: string;
  target_type: string | null;
  target_id: string | null;
  device_id: string | null;
  details: Record<string, unknown>;
  request_id: string | null;
}

export interface Alert {
  id: string;
  type: AlertType;
  state: AlertState;
  severity: AlertSeverity;
  device_id: string | null;
  device_name: string | null;
  value: number | null;
  opened_at: string;
  acked_at: string | null;
  acked_by: string | null;
  resolved_at: string | null;
}

export interface MetricSample {
  at: string;
  cpu_percent: number;
  load1: number;
  mem_used_mb: number;
  mem_total_mb: number;
  swap_used_mb: number;
  disk_used_gb: number;
  disk_total_gb: number;
}

export interface Settings {
  version: number;
  offline_after_seconds: number;
  heartbeat_interval_seconds: number;
  min_app_version: string | null;
  cpu_alert_percent: number;
  memory_alert_percent: number;
  disk_alert_percent: number;
  activity_retention_days: number;
  updated_at: string;
}

export interface SettingsPatch {
  version: number;
  offline_after_seconds?: number;
  heartbeat_interval_seconds?: number;
  min_app_version?: string | null;
  cpu_alert_percent?: number;
  memory_alert_percent?: number;
  disk_alert_percent?: number;
  activity_retention_days?: number;
}

export interface VersionBucket {
  app_version: string;
  count: number;
}

export interface EventHourBucket {
  hour: string;
  count: number;
}

export interface OverviewDevicesSummary {
  total: number;
  online: number;
  offline: number;
  pending: number;
  outdated: number;
}

export interface AccessStatusCounts {
  total: number;
  authorized: number;
  pending: number;
  expired: number;
  revoked: number;
}

export interface OverviewInteractions {
  total_jobs: number;
  success_count: number;
  failed_count: number;
  pending_count: number;
  total_reward: number;
  unique_pages: number;
}

export interface Overview {
  devices: OverviewDevicesSummary | null;
  alerts_open: number;
  versions: VersionBucket[];
  events_24h: EventHourBucket[];
  metrics: MetricSample | null;
  accounts: AccessStatusCounts;
  pages: AccessStatusCounts;
  interactions: OverviewInteractions;
  sync_failed_24h: number;
}

export interface Group {
  id: string;
  kind: GroupKind;
  name: string;
  note: string;
  members: number;
  created_at: string;
  updated_at: string;
}

export interface GroupCreate {
  kind: GroupKind;
  name: string;
  note?: string;
}

export interface GroupPatch {
  name?: string;
  note?: string;
}

export interface DeviceBulkRequest {
  ids: string[];
  action: 'set_group' | 'approve' | 'revoke' | 'delete';
  group_id?: string | null;
}

export interface BulkResult {
  changed: number;
  skipped: number;
}

export type CheckStatus = 'LIVE' | 'DIE' | 'UNKNOWN' | 'STALE' | 'PERMISSION_DENIED' | 'RATE_LIMITED' | 'NO_INTERNET' | 'INVALID_UID';

export type JobStatus = 'CREATED' | 'QUEUED' | 'CLAIMED' | 'RUNNING' | 'SUCCESS' | 'FAILED' | 'RETRYING' | 'SKIPPED' | 'CANCELLED' | 'EXPIRED';
export type SyncRunStatus = 'ACCEPTED' | 'DUPLICATE' | 'FAILED';

export interface Account {
  id: string;
  uid: string;
  name: string;
  group_id: string | null;
  group_name: string | null;
  device_id: string | null;
  device_name: string | null;
  pages_count: number;
  live_count: number;
  die_count: number;
  unknown_count: number;
  status: AccessStatus;
  note: string;
  source: Source;
  synced_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AccountCreate {
  uid: string;
  name: string;
  group_id?: string | null;
  device_id?: string | null;
  status?: AccessStatus;
  note?: string;
}

export interface AccountPatch {
  name?: string;
  group_id?: string | null;
  device_id?: string | null;
  status?: AccessStatus;
  note?: string;
}

export interface AccountBulkRequest {
  ids: string[];
  action: 'set_group' | 'set_status' | 'delete';
  group_id?: string | null;
  status?: AccessStatus;
}

export interface ManagedPage {
  id: string;
  uid: string;
  name: string;
  avatar: string | null;
  account_id: string | null;
  account_uid: string | null;
  account_name: string | null;
  status: AccessStatus;
  check_status: CheckStatus;
  permission_status: string;
  note: string;
  note2: string;
  note3: string;
  source: Source;
  synced_at: string | null;
  last_checked_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ManagedPageCreate {
  uid: string;
  name: string;
  account_id?: string | null;
  status?: AccessStatus;
  note?: string;
  note2?: string;
  note3?: string;
}

export interface ManagedPagePatch {
  name?: string;
  account_id?: string | null;
  status?: AccessStatus;
  note?: string;
  note2?: string;
  note3?: string;
}

export interface ManagedPageBulkRequest {
  ids: string[];
  action: 'set_account' | 'set_status' | 'delete';
  account_id?: string | null;
  status?: AccessStatus;
}

export type ChangeField = 'name' | 'group' | 'account' | 'status' | 'note';
export type ChangeAction = 'created' | 'updated' | 'imported' | 'synced';

export interface ChangeEntry {
  field: ChangeField;
  old: string | null;
  new: string | null;
}

export interface Change {
  id: number;
  at: string;
  actor_name: string;
  action: ChangeAction;
  run_id: string | null;
  changes: ChangeEntry[];
}

export interface ImportRequest {
  kind: DataKind;
  format: ImportFormat;
  file_name: string;
  content: string;
  on_duplicate: DuplicatePolicy;
  dry_run: boolean;
}

export interface RowError {
  line: number;
  uid: string | null;
  code: RowErrorCode;
}

export interface ImportResult {
  run_id: string | null;
  dry_run: boolean;
  total: number;
  created: number;
  updated: number;
  unchanged: number;
  skipped: number;
  failed: number;
  errors: RowError[];
}

export interface SyncRun {
  id: string;
  source: 'import' | 'api';
  kind: DataKind;
  state: RunState;
  actor_name: string;
  file_name: string | null;
  integration_id: string | null;
  started_at: string;
  finished_at: string | null;
  total: number;
  created: number;
  updated: number;
  unchanged: number;
  skipped: number;
  failed: number;
  error_code: string | null;
}

export interface Freshness {
  total: number;
  never_synced: number;
  last_synced_at: string | null;
}

export interface SyncStatus {
  devices: {
    total: number;
    online: number;
    offline: number;
    never_seen: number;
    last_seen_at: string | null;
  } | null;
  accounts: Freshness;
  pages: Freshness;
  running: SyncRun[];
  last_import: SyncRun | null;
  last_api: SyncRun | null;
  failed_24h: number;
}

export interface Integration {
  id: string;
  provider: 'meta';
  external_id: string;
  name: string;
  state: IntegrationState;
  scopes: string[];
  account_id: string | null;
  account_name: string | null;
  pages_count: number;
  connected_at: string;
  expires_at: string | null;
  last_sync_at: string | null;
  last_error: string | null;
}

export interface IntegrationsResponse {
  configured: boolean;
  missing: string[];
  redirect_uri: string | null;
  items: Integration[];
}

export interface AuthorizeResponse {
  url: string;
}

export interface KeyCountBucket {
  key: string | null;
  count: number;
}

export interface StatsDayBucket {
  day: string;
  devices_online: number;
  device_events: number;
  account_changes: number;
  page_changes: number;
}

export interface Stats {
  devices: {
    by_group: KeyCountBucket[];
    by_model: KeyCountBucket[];
    by_os: KeyCountBucket[];
    by_app: KeyCountBucket[];
  } | null;
  accounts: {
    by_status: KeyCountBucket[];
    by_group: KeyCountBucket[];
  };
  pages: {
    by_status: KeyCountBucket[];
    without_account: number;
  };
  days: StatsDayBucket[];
}

export interface Permission {
  key: PermissionKey;
  roles: Role[];
}

export interface AiTask {
  id: string;
  title: string;
  priority: AiTaskPriority;
  state: AiTaskState;
  owner: string | null;
  reviewer: string | null;
  branch: string | null;
  generation: number;
  lease_expires_at: string | null;
  last_seen_at: string | null;
  commit_sha: string | null;
  blocked_reason: string | null;
  depends_on: string[];
  updated_at: string;
}

export interface PageQuery {
  page: number;
  page_size: number;
}

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
}

export interface ItemsResponse<T> {
  items: T[];
}

export interface SystemMetricsResponse {
  current: MetricSample | null;
  items: MetricSample[];
}

export interface AiTasksResponse {
  available: boolean;
  items: AiTask[];
}

export interface PageSyncRun {
  id: string;
  device_id: string;
  sync_id: string;
  account_uid: string;
  account_name: string | null;
  schema_version: number;
  app_id: string | null;
  app_version: string | null;
  ios_version: string | null;
  install_id: string | null;
  total_pages: number;
  new_pages: number;
  updated_pages: number;
  removed_pages: number;
  status: SyncRunStatus;
  occurred_at: string | null;
  received_at: string;
}

export interface PageSyncItem {
  id: number;
  run_id: string;
  page_uid: string;
  page_name: string | null;
  avatar_url: string | null;
  status: string | null;
  source: string;
  observed_at: string | null;
  action: 'CREATED' | 'UPDATED' | 'UNCHANGED' | 'REMOVED';
}

export interface Job {
  id: string;
  device_id: string | null;
  account_uid: string | null;
  page_uid: string | null;
  action: string;
  payload: Record<string, unknown>;
  status: JobStatus;
  priority: number;
  idempotency_key: string | null;
  retry_count: number;
  max_retries: number;
  result_code: string | null;
  error_code: string | null;
  created_at: string;
  claimed_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  expired_at: string | null;
  attempts?: JobAttempt[];
}

export interface JobAttempt {
  id: number;
  job_id: string;
  attempt: number;
  status: string;
  started_at: string | null;
  completed_at: string | null;
  result_code: string | null;
  error_code: string | null;
  error_message: string | null;
}

export interface JobCreate {
  device_id: string;
  account_uid?: string;
  page_uid?: string;
  action: string;
  payload?: Record<string, unknown>;
  priority?: number;
  idempotency_key?: string;
  max_retries?: number;
  reward?: number;
}

export interface InteractionStats {
  total_jobs: number;
  success_count: number;
  failed_count: number;
  pending_count: number;
  total_reward: number;
  unique_pages: number;
}

export interface InteractionByAction {
  action: string;
  total: number;
  success: number;
  reward: number;
}

export interface RecentInteraction {
  id: string;
  action: string;
  page_uid: string | null;
  account_uid: string | null;
  status: string;
  reward: number;
  result_code: string | null;
  error_code: string | null;
  completed_at: string | null;
  created_at: string;
  device_id: string | null;
}

export interface InteractionStatsResponse {
  stats: InteractionStats;
  by_action: InteractionByAction[];
  recent: RecentInteraction[];
}

export interface Server {
  id: string;
  name: string;
  type: string;
  base_url: string;
  enabled: number;
  has_api_key: boolean;
  created_at: string;
  updated_at: string;
}

export interface NvcProfile {
  username: string;
  displayName: string;
  walletXu: number;
  lockedXu: number;
  debtXu: number;
}

export interface FetchJobsResult {
  fetched: number;
  created: number;
  stopReason: string | null;
  retryAfterMs: number | null;
}

export type SseConnectionState =
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'rate_limited'
  | 'disconnected';

export interface SseBatchPatch {
  devices: Map<string, Device>;
  alerts: Map<string, Alert>;
  activities: Activity[];
  metricsSample: MetricSample | null;
  overview: Overview | null;
  dataChanges: Set<DataChange>;
}

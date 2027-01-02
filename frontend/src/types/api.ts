export type Role = 'admin' | 'operator' | 'viewer';
export type Approval = 'PENDING' | 'APPROVED' | 'REVOKED';
export type DeviceStatus = 'ONLINE' | 'OFFLINE';
export type AlertState = 'OPEN' | 'ACKED' | 'RESOLVED';
export type AlertType = 'DEVICE_OFFLINE' | 'HOST_CPU' | 'HOST_MEMORY' | 'HOST_DISK';
export type AlertSeverity = 'warning' | 'critical';
export type ActorType = 'user' | 'device' | 'system';
export type MetricRange = '1h' | '6h' | '24h' | '7d';
export type DeviceSortField =
  | 'name'
  | 'last_seen_at'
  | 'created_at'
  | 'app_version'
  | 'battery_level';
export type SortOrder = 'asc' | 'desc';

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

export interface Overview {
  devices: OverviewDevicesSummary | null;
  alerts_open: number;
  versions: VersionBucket[];
  events_24h: EventHourBucket[];
  metrics: MetricSample | null;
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
}

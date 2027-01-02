-- V5.0: Phone sync engine, job queue, page status checks

-- Rename page_managers → account_pages for clarity
ALTER TABLE page_managers RENAME TO account_pages;

-- Track each sync batch from a phone
CREATE TABLE page_sync_runs(
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES devices,
  sync_id TEXT NOT NULL,
  account_uid TEXT NOT NULL,
  account_name TEXT,
  schema_version INTEGER DEFAULT 1,
  app_id TEXT,
  app_version TEXT,
  ios_version TEXT,
  install_id TEXT,
  total_pages INTEGER DEFAULT 0,
  new_pages INTEGER DEFAULT 0,
  updated_pages INTEGER DEFAULT 0,
  removed_pages INTEGER DEFAULT 0,
  status TEXT DEFAULT 'ACCEPTED',
  occurred_at TEXT,
  received_at TEXT,
  UNIQUE(device_id, sync_id)
);
CREATE INDEX sync_runs_device ON page_sync_runs(device_id, received_at);
CREATE INDEX sync_runs_account ON page_sync_runs(account_uid);
CREATE INDEX sync_runs_status ON page_sync_runs(status);

-- Individual page items within a sync
CREATE TABLE page_sync_items(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL REFERENCES page_sync_runs ON DELETE CASCADE,
  page_uid TEXT NOT NULL,
  page_name TEXT,
  avatar_url TEXT,
  status TEXT,
  source TEXT DEFAULT 'farmkit',
  observed_at TEXT,
  action TEXT
);
CREATE INDEX sync_items_run ON page_sync_items(run_id);
CREATE INDEX sync_items_page ON page_sync_items(page_uid);

-- Queue for checking page status
CREATE TABLE page_status_checks(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  page_id TEXT NOT NULL REFERENCES pages,
  page_uid TEXT NOT NULL,
  check_type TEXT DEFAULT 'AUTO',
  status TEXT DEFAULT 'PENDING',
  result TEXT,
  attempt INTEGER DEFAULT 0,
  max_attempts INTEGER DEFAULT 3,
  next_retry_at TEXT,
  started_at TEXT,
  completed_at TEXT,
  error_message TEXT,
  created_at TEXT
);
CREATE INDEX status_checks_page ON page_status_checks(page_id);
CREATE INDEX status_checks_status ON page_status_checks(status, next_retry_at);

-- Job queue
CREATE TABLE jobs(
  id TEXT PRIMARY KEY,
  device_id TEXT REFERENCES devices,
  account_uid TEXT,
  page_uid TEXT,
  action TEXT NOT NULL,
  payload TEXT DEFAULT '{}',
  status TEXT DEFAULT 'CREATED',
  priority INTEGER DEFAULT 0,
  idempotency_key TEXT UNIQUE,
  lease_token TEXT,
  lease_expires_at TEXT,
  retry_count INTEGER DEFAULT 0,
  max_retries INTEGER DEFAULT 3,
  result_code TEXT,
  error_code TEXT,
  created_at TEXT,
  claimed_at TEXT,
  started_at TEXT,
  completed_at TEXT,
  expired_at TEXT
);
CREATE INDEX jobs_device ON jobs(device_id, status);
CREATE INDEX jobs_status ON jobs(status, priority DESC, created_at);
CREATE INDEX jobs_account ON jobs(account_uid);

-- Job attempt history
CREATE TABLE job_attempts(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id TEXT NOT NULL REFERENCES jobs ON DELETE CASCADE,
  attempt INTEGER NOT NULL,
  status TEXT,
  started_at TEXT,
  completed_at TEXT,
  result_code TEXT,
  error_code TEXT,
  error_message TEXT
);
CREATE INDEX job_attempts_job ON job_attempts(job_id);

-- Per-device sync cursors
CREATE TABLE sync_cursors(
  device_id TEXT NOT NULL,
  cursor_type TEXT NOT NULL,
  cursor_value TEXT,
  updated_at TEXT,
  PRIMARY KEY(device_id, cursor_type)
);

-- Add last_sync_at and page_sync_count to devices for quick display
-- @addcolumn
ALTER TABLE devices ADD COLUMN last_sync_at TEXT;
-- @addcolumn
ALTER TABLE devices ADD COLUMN sync_page_count INTEGER DEFAULT 0;
-- @addcolumn
ALTER TABLE devices ADD COLUMN account_uid TEXT;

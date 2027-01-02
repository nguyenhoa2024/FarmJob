-- @addcolumn
ALTER TABLE jobs ADD COLUMN source TEXT DEFAULT 'manual';
-- @addcolumn
ALTER TABLE jobs ADD COLUMN external_job_ref TEXT;

CREATE TABLE IF NOT EXISTS servers(
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('nhiemvucheo')),
  base_url TEXT NOT NULL,
  api_key_cipher BLOB,
  enabled INTEGER DEFAULT 1,
  created_at TEXT,
  updated_at TEXT
);

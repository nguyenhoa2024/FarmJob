ALTER TABLE devices ADD COLUMN deleted_at TEXT;
ALTER TABLE devices ADD COLUMN deleted_by TEXT;
ALTER TABLE devices ADD COLUMN source TEXT DEFAULT 'enrollment';
CREATE INDEX devices_deleted ON devices(deleted_at);

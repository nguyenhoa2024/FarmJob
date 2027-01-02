DROP INDEX devices_deleted;
ALTER TABLE devices DROP COLUMN source;
ALTER TABLE devices DROP COLUMN deleted_by;
ALTER TABLE devices DROP COLUMN deleted_at;

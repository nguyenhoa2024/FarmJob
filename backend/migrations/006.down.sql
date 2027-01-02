DROP TABLE IF EXISTS sync_cursors;
DROP TABLE IF EXISTS job_attempts;
DROP TABLE IF EXISTS jobs;
DROP TABLE IF EXISTS page_status_checks;
DROP TABLE IF EXISTS page_sync_items;
DROP TABLE IF EXISTS page_sync_runs;
ALTER TABLE account_pages RENAME TO page_managers;
-- SQLite cannot drop columns; these ALTER ADDs are not reversible in pure SQL

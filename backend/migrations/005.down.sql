DROP INDEX pm_account;
DROP TABLE page_managers;
DROP INDEX pages_check_status;
ALTER TABLE pages DROP COLUMN last_checked_at;
ALTER TABLE pages DROP COLUMN permission_status;
ALTER TABLE pages DROP COLUMN check_status;
ALTER TABLE pages DROP COLUMN avatar;
DROP INDEX accounts_device;
ALTER TABLE accounts DROP COLUMN device_id;

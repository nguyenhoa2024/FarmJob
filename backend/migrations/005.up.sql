-- V4.5: Enhanced page management

-- Link accounts to devices
ALTER TABLE accounts ADD COLUMN device_id TEXT REFERENCES devices ON DELETE SET NULL;
CREATE INDEX accounts_device ON accounts(device_id);

-- Enhanced page fields
ALTER TABLE pages ADD COLUMN avatar TEXT;
ALTER TABLE pages ADD COLUMN check_status TEXT DEFAULT 'UNKNOWN';
ALTER TABLE pages ADD COLUMN permission_status TEXT DEFAULT 'UNKNOWN';
ALTER TABLE pages ADD COLUMN last_checked_at TEXT;

CREATE INDEX pages_check_status ON pages(check_status);

-- Many-to-many: which accounts manage which pages
CREATE TABLE page_managers(
  page_id TEXT NOT NULL REFERENCES pages ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES accounts ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY(page_id, account_id)
);
CREATE INDEX pm_account ON page_managers(account_id);

-- Seed junction table from existing relationships
INSERT INTO page_managers(page_id, account_id, created_at)
  SELECT id, account_id, created_at FROM pages WHERE account_id IS NOT NULL;

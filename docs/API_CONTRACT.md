# FarmJob — Lua Bridge API Contract

> Phone → Lua (XtouchPR) → FarmKit → FarmJob Server

Base URL: `https://<server>/api/v1`

## Authentication

### Device Bearer Token

All endpoints except `/phone/register` require a device bearer token:

```
Authorization: Bearer <device_token>
```

The token is returned from `/phone/register` upon first registration. Store it securely on the device. The server stores only a SHA-256 hash of the token.

---

## Endpoints

### 1. POST /phone/register

**Auth**: None (public endpoint)

Register a new device. Creates a PENDING device with `source=lua`. If the `install_id` already exists and is not REVOKED, returns `ALREADY_REGISTERED`.

**Request:**
```json
{
  "install_id": "UUID-from-device",
  "name": "iPhone 14 Pro #1",
  "model": "iPhone14,2",
  "ios_version": "17.4",
  "app_version": "1.0.0",
  "app_id": "com.example.xtouchpr"
}
```

Required: `install_id`, `name`

**Response 200:**
```json
{
  "device_id": "d_abc123",
  "device_token": "hex-token-store-this",
  "approval": "PENDING",
  "message": "Device registered, awaiting approval"
}
```

**Lua flow:**
1. Call register on first launch
2. Store `device_token` in Keychain
3. Poll heartbeat — if 403, device is not yet approved or was revoked

---

### 2. POST /phone/heartbeat

**Auth**: Bearer token

Periodic heartbeat to update device info. Call every 60 seconds (or per `heartbeat_interval_seconds` from response).

**Request:**
```json
{
  "ios_version": "17.4",
  "app_version": "1.0.0",
  "app_build": "42",
  "battery_level": 0.85,
  "free_disk_mb": 12800,
  "network": "wifi",
  "account_uid": "100012345678"
}
```

All fields optional.

**Response 200:**
```json
{
  "server_time": "2027-01-02T10:00:00.000Z",
  "heartbeat_interval_seconds": 60,
  "min_app_version": "1.0.0"
}
```

---

### 3. POST /phone/page-sync

**Auth**: Bearer token

Main sync endpoint. Sends all pages for an account in a single batch. Pages missing from the payload (that were previously synced) are marked STALE — never auto-deleted.

**Request:**
```json
{
  "schema_version": 1,
  "sync_id": "unique-uuid-per-sync",
  "install_id": "device-install-id",
  "app_version": "1.0.0",
  "ios_version": "17.4",
  "occurred_at": "2027-01-02T10:00:00.000Z",
  "account": {
    "uid": "100012345678",
    "name": "Farm Account"
  },
  "pages": [
    {
      "uid": "200001",
      "name": "My Page",
      "avatar_url": "https://...",
      "status": "LIVE",
      "source": "farmkit",
      "observed_at": "2027-01-02T10:00:00.000Z"
    }
  ]
}
```

Required: `sync_id`, `account` (with `uid`), `pages`

**Response 200:**
```json
{
  "sync_id": "unique-uuid-per-sync",
  "run_id": "generated-run-id",
  "status": "ACCEPTED",
  "total_pages": 5,
  "new_pages": 2,
  "updated_pages": 2,
  "removed_pages": 1
}
```

**Deduplication:** If the same `sync_id` is sent again, returns `{"status": "DUPLICATE"}` with 200.

**Lua flow:**
1. FarmKit calls back with pages list
2. Lua generates a unique `sync_id` (UUID)
3. Normalize pages into the schema above
4. POST to `/phone/page-sync`
5. On success, store cursor locally

---

### 4. GET /phone/sync-status

**Auth**: Bearer token

Returns sync history for the authenticated device.

**Query params:** `limit` (1-100, default 20)

**Response 200:**
```json
{
  "device_id": "d_abc123",
  "last_sync": "2027-01-02T10:00:00.000Z",
  "recent_syncs": [
    {
      "id": "run-id",
      "sync_id": "uuid",
      "device_id": "d_abc123",
      "account_uid": "100012345678",
      "total_pages": 5,
      "new_pages": 2,
      "updated_pages": 2,
      "removed_pages": 1,
      "received_at": "2027-01-02T10:00:00.000Z"
    }
  ]
}
```

---

### 5. POST /phone/jobs/pull

**Auth**: Bearer token

Pull pending jobs assigned to this device. Claims them with a 5-minute lease. Expired leases are auto-released.

**Request:**
```json
{
  "limit": 5
}
```

`limit`: 1-20, default 5. No other fields allowed.

**Response 200:**
```json
{
  "jobs": [
    {
      "job_id": "j_abc123",
      "action": "check_page",
      "status": "CLAIMED",
      "account_uid": "100012345678",
      "page_uid": "200001",
      "payload": {"key": "value"},
      "lease_token": "uuid",
      "lease_expires_at": "2027-01-02T10:05:00.000Z"
    }
  ],
  "server_time": "2027-01-02T10:00:00.000Z"
}
```

**Lua flow:**
1. Poll every 30-60 seconds
2. For each job, execute the action (e.g., check page status via FarmKit)
3. Report result via `/phone/jobs/report`
4. If lease expires before reporting, job returns to queue

---

### 6. POST /phone/jobs/report

**Auth**: Bearer token

Report the result of a pulled job.

**Request:**
```json
{
  "job_id": "j_abc123",
  "status": "SUCCESS",
  "result_code": "PAGE_LIVE",
  "error_code": null,
  "error_message": null
}
```

Required: `job_id`, `status`

Status values: `SUCCESS`, `FAILED`, `SKIPPED`

**Response 200:**
```json
{
  "job_id": "j_abc123",
  "status": "SUCCESS",
  "acknowledged": true
}
```

**Auto-retry:** On `FAILED`, if under `max_retries` (default 3), the job is re-queued automatically. The Lua client will receive it again on the next `/phone/jobs/pull`.

**409 Conflict:** If the job is no longer in `CLAIMED`/`RUNNING` state (e.g., lease expired and someone else claimed it).

---

## Error Format

All `4XX`/`5XX` responses:
```json
{
  "error": "ERROR_CODE",
  "message": "Human-readable description"
}
```

Common codes:
- `UNAUTHORIZED` (401) — Missing or invalid bearer token
- `FORBIDDEN` (403) — Device not approved or revoked
- `VALIDATION_ERROR` (400) — Schema validation failed
- `ALREADY_REGISTERED` (200) — `install_id` already registered
- `DUPLICATE` (200) — `sync_id` already processed
- `INVALID_STATE` (409) — Job not in expected state

---

## Lua Integration Example

```lua
-- FarmJob Lua Bridge (runs inside XtouchPR via FarmKit)

local BASE = "https://server.example/api/v1"
local TOKEN = Keychain.get("farmjob_token")

-- Register (first launch only)
function register(installId, name, model)
  local res = http.post(BASE .. "/phone/register", {
    install_id = installId,
    name = name,
    model = model,
  })
  if res.status == 200 then
    Keychain.set("farmjob_token", res.body.device_token)
    return res.body
  end
end

-- Heartbeat (every 60s)
function heartbeat()
  local res = http.post(BASE .. "/phone/heartbeat", {
    battery_level = Device.batteryLevel(),
    network = Device.networkType(),
    account_uid = FarmKit.currentAccountUID(),
  }, {Authorization = "Bearer " .. TOKEN})
  return res.body
end

-- Page sync (after FarmKit callback)
function syncPages(accountUid, accountName, pages)
  local payload = {
    sync_id = uuid(),
    account = {uid = accountUid, name = accountName},
    pages = {}
  }
  for _, p in ipairs(pages) do
    table.insert(payload.pages, {
      uid = p.uid,
      name = p.name,
      status = p.status or "UNKNOWN",
    })
  end
  local res = http.post(BASE .. "/phone/page-sync", payload,
    {Authorization = "Bearer " .. TOKEN})
  return res.body
end

-- Job loop (poll + execute + report)
function processJobs()
  local res = http.post(BASE .. "/phone/jobs/pull",
    {limit = 5},
    {Authorization = "Bearer " .. TOKEN})
  for _, job in ipairs(res.body.jobs) do
    local ok, result = pcall(executeJob, job)
    http.post(BASE .. "/phone/jobs/report", {
      job_id = job.job_id,
      status = ok and "SUCCESS" or "FAILED",
      result_code = ok and result or nil,
      error_message = not ok and result or nil,
    }, {Authorization = "Bearer " .. TOKEN})
  end
end
```

---

## Lifecycle

```
Phone boots → register() → store token
              ↓
Operator approves device on website
              ↓
Phone polls → heartbeat() every 60s
              ↓
FarmKit callback → syncPages()
              ↓
Job loop → processJobs() every 30-60s
```

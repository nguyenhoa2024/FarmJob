--[[
  FarmJob Bridge — XXTouch / DCInject Lua script
  Chạy trên phone qua XXTouch engine (port 46960).

  Chức năng:
  1. Đăng ký phone với FarmJob server
  2. Thu thập page FB từ phone, đẩy lên server
  3. Kéo job tương tác từ server
  4. Báo cáo kết quả job

  Cấu hình: sửa CONFIG bên dưới cho đúng IP server.
]]

-- ========== CONFIG ==========
local CONFIG = {
  server_url    = "http://192.168.5.1:8871",  -- IP server FarmJob
  device_name   = "iPhone-Farm-01",            -- Tên thiết bị
  install_id    = "",                          -- Tự sinh nếu rỗng
  heartbeat_sec = 60,                          -- Heartbeat interval
}

-- ========== HELPERS ==========

local json = require("cjson")

local function uuid()
  local t = "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx"
  return t:gsub("[xy]", function(c)
    local v = (c == "x") and math.random(0, 15) or math.random(8, 11)
    return string.format("%x", v)
  end)
end

local function get_install_id()
  local path = "/var/mobile/Library/farmjob_install_id.txt"
  local f = io.open(path, "r")
  if f then
    local id = f:read("*a"):gsub("%s+", "")
    f:close()
    if #id > 0 then return id end
  end
  local id = uuid()
  f = io.open(path, "w")
  if f then f:write(id); f:close() end
  return id
end

local function get_saved_token()
  local path = "/var/mobile/Library/farmjob_device_token.txt"
  local f = io.open(path, "r")
  if f then
    local data = f:read("*a"):gsub("%s+", "")
    f:close()
    if #data > 0 then return data end
  end
  return nil
end

local function save_token(token)
  local path = "/var/mobile/Library/farmjob_device_token.txt"
  local f = io.open(path, "w")
  if f then f:write(token); f:close() end
end

local function http_post(endpoint, body, token)
  local url = CONFIG.server_url .. endpoint
  local headers = {
    ["Content-Type"] = "application/json",
    ["Accept"] = "application/json",
  }
  if token then
    headers["Authorization"] = "Bearer " .. token
  end

  local code, resp_headers, resp_body = http.post(url, json.encode(body), headers)
  if code == nil or code == 0 then
    sys.log("FarmJob: HTTP error -> " .. (resp_body or "no response") .. " url=" .. url)
    return nil, "network_error"
  end

  local ok, data = pcall(json.decode, resp_body)
  if not ok then
    sys.log("FarmJob: JSON parse error -> " .. tostring(resp_body))
    return nil, "json_error"
  end

  if code >= 400 then
    sys.log("FarmJob: API error " .. code .. " -> " .. tostring(resp_body))
    return nil, data.code or ("http_" .. code)
  end

  return data, nil
end

-- ========== 1. REGISTER ==========

local function register_device()
  local saved = get_saved_token()
  if saved then
    sys.log("FarmJob: Đã có token, bỏ qua đăng ký")
    return saved
  end

  local install_id = CONFIG.install_id
  if install_id == "" then
    install_id = get_install_id()
  end

  local info = sys.device_info and sys.device_info() or {}

  local body = {
    name       = CONFIG.device_name,
    install_id = install_id,
    model      = info.model or "Unknown",
    ios_version = info.ios_version or "Unknown",
    app_version = "1.0.0",
    app_id     = "com.farmjob.bridge",
  }

  sys.log("FarmJob: Đang đăng ký thiết bị...")
  local data, err = http_post("/phone/register", body)
  if err then
    sys.log("FarmJob: Đăng ký thất bại -> " .. err)
    return nil
  end

  if data.device_token then
    save_token(data.device_token)
    sys.log("FarmJob: Đăng ký thành công! device_id=" .. tostring(data.device_id) .. " approval=" .. tostring(data.approval))
    return data.device_token
  end

  sys.log("FarmJob: Thiết bị đã đăng ký. approval=" .. tostring(data.approval))
  return nil
end

-- ========== 2. HEARTBEAT ==========

local function heartbeat(token)
  local info = sys.device_info and sys.device_info() or {}
  local body = {
    ios_version   = info.ios_version or "Unknown",
    app_version   = "1.0.0",
    battery_level = info.battery_level,
    free_disk_mb  = info.free_disk_mb,
    network       = info.network or "wifi",
  }
  local data, err = http_post("/phone/heartbeat", body, token)
  if err then
    sys.log("FarmJob: Heartbeat lỗi -> " .. err)
    return false
  end
  return true
end

-- ========== 3. SYNC PAGES ==========
--[[
  Thu thập page từ phone.
  Trả về mảng page có dạng:
  {
    uid        = "123456789",      -- UID page
    name       = "Page Name",     -- Tên page
    note       = "ghi chú 1",    -- Note 1
    note2      = "ghi chú 2",    -- Note 2
    note3      = "ghi chú 3",    -- Note 3
    status     = "LIVE",          -- LIVE / DIE / UNKNOWN
  }

  Hàm collect_pages_from_phone() cần được tùy chỉnh
  theo cách XXTouch đọc dữ liệu FB trên từng phone.
]]

local function collect_pages_from_phone()
  -- ===== TÙY CHỈNH PHẦN NÀY =====
  -- Đọc file CSV/JSON từ phone hoặc gọi API nội bộ
  -- File mẫu: /var/mobile/Library/farmjob_pages.json

  local path = "/var/mobile/Library/farmjob_pages.json"
  local f = io.open(path, "r")
  if not f then
    sys.log("FarmJob: Không tìm thấy file pages -> " .. path)
    return nil, nil
  end

  local raw = f:read("*a")
  f:close()

  local ok, data = pcall(json.decode, raw)
  if not ok then
    sys.log("FarmJob: Lỗi parse pages JSON")
    return nil, nil
  end

  -- data cần có dạng:
  -- {
  --   "account_uid": "100012345678",
  --   "account_name": "Nguyễn Văn A",
  --   "pages": [
  --     {"uid": "111222333", "name": "Page 1", "note": "...", "note2": "...", "note3": "..."},
  --     ...
  --   ]
  -- }

  local account = {
    uid  = tostring(data.account_uid or ""),
    name = tostring(data.account_name or ""),
  }

  local pages = {}
  if data.pages then
    for _, p in ipairs(data.pages) do
      table.insert(pages, {
        uid    = tostring(p.uid or ""),
        name   = tostring(p.name or ""),
        note   = tostring(p.note or ""),
        note2  = tostring(p.note2 or ""),
        note3  = tostring(p.note3 or ""),
        status = p.status or "UNKNOWN",
      })
    end
  end

  return account, pages
end

local function sync_pages(token)
  local account, pages = collect_pages_from_phone()
  if not account or not pages then
    sys.log("FarmJob: Không có dữ liệu pages để sync")
    return false
  end

  if #pages == 0 then
    sys.log("FarmJob: Danh sách pages rỗng, bỏ qua sync")
    return true
  end

  local body = {
    sync_id      = uuid(),
    schema_version = 1,
    app_id       = "com.farmjob.bridge",
    app_version  = "1.0.0",
    account      = account,
    pages        = pages,
  }

  sys.log("FarmJob: Đang sync " .. #pages .. " pages cho account " .. account.uid)
  local data, err = http_post("/phone/page-sync", body, token)
  if err then
    sys.log("FarmJob: Sync thất bại -> " .. err)
    return false
  end

  sys.log(string.format(
    "FarmJob: Sync xong! status=%s total=%s new=%s updated=%s removed=%s",
    tostring(data.status),
    tostring(data.total_pages),
    tostring(data.new_pages),
    tostring(data.updated_pages),
    tostring(data.removed_pages)
  ))
  return true
end

-- ========== 4. PULL JOBS ==========

local function pull_jobs(token, limit)
  limit = limit or 5
  local body = { limit = limit }
  local data, err = http_post("/phone/jobs/pull", body, token)
  if err then
    sys.log("FarmJob: Pull jobs lỗi -> " .. err)
    return {}
  end

  local jobs = data.jobs or {}
  sys.log("FarmJob: Nhận được " .. #jobs .. " jobs")
  return jobs
end

-- ========== 5. EXECUTE JOB ==========
--[[
  Thực hiện 1 job tương tác FB.
  Trả về: status ("SUCCESS" / "FAILED"), result_code, error_code, error_message

  TÙY CHỈNH hàm này theo automation script của từng action.
]]

local function execute_job(job)
  local action = job.action or ""
  local payload = job.payload or {}
  local page_uid = payload.page_uid or ""
  local account_uid = job.account_uid or ""

  sys.log(string.format("FarmJob: Thực hiện job %s -> action=%s page=%s",
    tostring(job.job_id), action, page_uid))

  -- ===== TÙY CHỈNH AUTOMATION =====
  -- Mỗi action cần script riêng tùy theo version XXTouch

  if action == "fb_like" then
    -- TODO: Viết automation like page/post
    -- apputils.open_url("fb://page/" .. page_uid)
    -- sys.msleep(3000)
    -- ... tap like button ...
    sys.log("FarmJob: [fb_like] chưa có automation, giả lập SUCCESS")
    return "SUCCESS", "SIMULATED", nil, nil

  elseif action == "fb_comment" then
    local comment = payload.comment or ""
    sys.log("FarmJob: [fb_comment] comment=" .. comment)
    return "SUCCESS", "SIMULATED", nil, nil

  elseif action == "fb_follow" then
    sys.log("FarmJob: [fb_follow] chưa có automation")
    return "SUCCESS", "SIMULATED", nil, nil

  elseif action == "fb_share" then
    sys.log("FarmJob: [fb_share] chưa có automation")
    return "SUCCESS", "SIMULATED", nil, nil

  elseif action == "fb_reaction" then
    sys.log("FarmJob: [fb_reaction] chưa có automation")
    return "SUCCESS", "SIMULATED", nil, nil

  elseif action == "check_page" then
    sys.log("FarmJob: [check_page] chưa có automation")
    return "SUCCESS", "SIMULATED", nil, nil

  else
    sys.log("FarmJob: Action không xác định -> " .. action)
    return "FAILED", nil, "UNKNOWN_ACTION", "Unknown action: " .. action
  end
end

-- ========== 6. REPORT JOB ==========

local function report_job(token, job_id, status, result_code, error_code, error_message)
  local body = {
    job_id        = job_id,
    status        = status,
    result_code   = result_code,
    error_code    = error_code,
    error_message = error_message,
  }

  local data, err = http_post("/phone/jobs/report", body, token)
  if err then
    sys.log("FarmJob: Report job lỗi -> " .. err)
    return false
  end

  sys.log(string.format("FarmJob: Report job %s -> %s acknowledged=%s",
    job_id, status, tostring(data.acknowledged)))
  return true
end

-- ========== MAIN LOOP ==========

local function main()
  sys.log("==============================")
  sys.log("FarmJob Bridge v1.0 khởi động")
  sys.log("Server: " .. CONFIG.server_url)
  sys.log("==============================")

  -- Bước 1: Đăng ký thiết bị
  local token = register_device()
  if not token then
    sys.log("FarmJob: Không có token! Kiểm tra lại cấu hình.")
    sys.log("FarmJob: Nếu thiết bị mới, cần admin approve trên web.")
    return
  end

  -- Bước 2: Heartbeat đầu tiên
  heartbeat(token)

  -- Bước 3: Sync pages từ phone lên server
  sync_pages(token)

  -- Bước 4: Vòng lặp chính — pull jobs & execute
  local last_heartbeat = os.time()
  local last_sync = os.time()

  while true do
    -- Heartbeat định kỳ
    if os.time() - last_heartbeat >= CONFIG.heartbeat_sec then
      heartbeat(token)
      last_heartbeat = os.time()
    end

    -- Sync pages mỗi 10 phút
    if os.time() - last_sync >= 600 then
      sync_pages(token)
      last_sync = os.time()
    end

    -- Pull & thực hiện jobs
    local jobs = pull_jobs(token, 3)

    if #jobs > 0 then
      for _, job in ipairs(jobs) do
        local status, result_code, error_code, error_message = execute_job(job)
        report_job(token, job.job_id, status, result_code, error_code, error_message)
        sys.msleep(2000)  -- Chờ 2 giây giữa các job
      end
    else
      sys.msleep(10000)  -- Không có job, chờ 10 giây
    end

    sys.msleep(1000)
  end
end

-- ========== RUN ==========
main()

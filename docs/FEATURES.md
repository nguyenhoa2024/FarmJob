# Đối chiếu chức năng

Đối chiếu mã nguồn với [SCOPE](SCOPE.md), [ROADMAP](ROADMAP.md) và [ACCEPTANCE](ACCEPTANCE.md). DONE nghĩa là có mã thật ở mọi phần cần có, có test tự động chạy trên backend thật và đã được AI khác review. Số liệu chạy nằm trong [TEST_REPORT](TEST_REPORT.md).

Trạng thái dùng: DONE, PARTIAL, UI_ONLY, MOCK_ONLY, MISSING, BLOCKED, OUT_OF_SCOPE.

### Hạ tầng và hệ thống

| # | Chức năng | Backend | Giao diện | API | Test làm bằng chứng | Trạng thái |
|---|---|---|---|---|---|---|
| 1 | Dashboard tổng quan | `engine.ts` overview | Tổng quan | `/overview` | flows "pages show the server's real numbers" | DONE |
| 2 | Hợp đồng API (contract 1.4.0, 55 paths, 77 schemas) | `contract.ts` | | mọi thao tác | "response contract", bật và tắt module | DONE |
| 3 | Database, migration (3 migrations, 22 tables) | `store/`, `migrations/` | | | "migration cycle", "parallel SQLite writers" | DONE |
| 4 | Đăng nhập, phiên, đổi mật khẩu | `routes/users.ts` | Đăng nhập, Đổi mật khẩu | `/auth/*` | flows "login…", "own password change" | DONE |
| 5 | Phân quyền Admin, Operator, Viewer | `app.ts` access | ẩn mục không có quyền | mọi thao tác | "RBAC for all operations", flows "roles" | DONE |
| 6 | Quản lý người dùng, phân trang ở server | `routes/users.ts` | Người dùng | `/users` | "users are paged by the server", flows "users…" | DONE |
| 7 | Realtime SSE, nhiều tab, nối lại | `app.ts` stream | mọi trang | `/stream` | flows "eight tabs…", "suspended tab…", "server restart…" | DONE |
| 8 | Giám sát CPU, RAM, đĩa | `metrics.ts` | Giám sát máy chủ | `/system/metrics` | flows "pages show…" | DONE |
| 9 | Cảnh báo và thông báo trong ứng dụng | `engine.ts` alert | Cảnh báo, số trên menu, thông báo nổi | `/alerts*` | flows "live: alerts…" | DONE |
| 10 | Nhật ký hoạt động, xuất CSV | `store/` audit | Nhật ký hoạt động | `/activity*` | "audit field names without free text", flows | DONE |
| 11 | Cấu hình máy chủ, chống ghi đè | `routes/dashboard.ts` | Cấu hình | `/settings` | flows "settings: save, conflict…" | DONE |
| 12 | Backup, phục hồi | `store/backup.ts`, `farmjobctl` | Sao lưu. Phục hồi bằng dòng lệnh | `/system/backups` | "online backup…", diễn tập staging | DONE |
| 13 | Phục hồi sau crash | WAL, systemd, bộ điều phối | tự nối lại | | "SIGKILL and recovery", diễn tập staging | DONE |
| 14 | Log | journald cho server, xoay vòng log AI | | | test xoay vòng trong `coordinator.test.ts` | DONE |
| 15 | Phát hành, rollback, kiểm tra trước khi chạy | `farmjobctl` | | dòng lệnh | `test-farmjobctl.sh`, `test-stage.sh` | DONE |
| 16 | HTTPS qua reverse proxy | | | | `test-proxy.sh` với nginx thật | DONE |
| 17 | Website song ngữ VI/EN, sáng/tối, responsive | | mọi 23 trang | | crawl bố cục (504 lượt) và nút bấm (854 lượt) | DONE |

### Quản lý tài khoản, Page và nhóm (V4.0+)

| # | Chức năng | Backend | Giao diện | API | Test làm bằng chứng | Trạng thái |
|---|---|---|---|---|---|---|
| 18 | Quản lý tài khoản (CRUD, search, filter, paging, sort) | `routes/metadata.ts` | Tài khoản, Chi tiết tài khoản | `/accounts`, `/accounts/{id}`, `/accounts/{id}/history` | flows "accounts: create, search, edit, detail, export" | DONE |
| 19 | Quản lý Page (CRUD, search, filter, linking) | `routes/metadata.ts` | Page, Chi tiết Page | `/pages`, `/pages/{id}`, `/pages/{id}/history` | flows "pages: create, search, detail" | DONE |
| 20 | Nhóm (account + device) | `routes/metadata.ts` | chọn nhóm trong form | `/groups`, `/groups/{id}` | API tests "races, partial patches, history" | DONE |
| 21 | Import (CSV/TXT/JSON, duplicate, forbidden-data, Worker thread) | `store/import-worker.ts` | ImportWizardDialog | `/imports` | flows "accounts: import wizard", API "forbidden files…", "large imports yield…" | DONE |
| 22 | Export CSV (accounts, pages, devices, activity) | `routes/metadata.ts` | nút Export trên danh sách | `/accounts/export.csv`, `/pages/export.csv`, `/devices/export.csv`, `/activity/export.csv` | flows "accounts: …export" | DONE |
| 23 | Bulk operations (delete, change group) | `routes/metadata.ts` | checkbox + nút Bulk | `/accounts/bulk`, `/pages/bulk`, `/devices/bulk` | API "races, partial patches…" | DONE |
| 24 | Lịch sử thay đổi (account, page) | `store/history.ts` | tab Lịch sử trong chi tiết | `/accounts/{id}/history`, `/pages/{id}/history` | API "races, partial patches, history" | DONE |

### Thiết bị (module tùy chọn)

| # | Chức năng | Backend | Giao diện | API | Test làm bằng chứng | Trạng thái |
|---|---|---|---|---|---|---|
| 25 | Thiết bị (list, detail, approve, edit, revoke) | `routes/devices.ts` | Thiết bị, Chi tiết thiết bị | `/devices*`, `/device/*` | flows "device: approve, live update, edit, revoke" | DONE |
| 26 | Nhóm thiết bị | `routes/metadata.ts` | Nhóm thiết bị | `/groups` (kind=device) | flows "devices: search, CSV export, one-time code" | DONE |
| 27 | Mã ghép nối (enrollment codes) | `routes/devices.ts` | Mã ghép nối | `/enrollment-codes` | flows "users and enrollment codes: pages come from the server" | DONE |
| 28 | Tải client mô phỏng 15/50/100 | `device/*` routes | | `/device/events/batch`, `/device/heartbeat` | `load.ts` — 0 mất, 0 trùng ở cả 3 mức | DONE |

### Tích hợp và tài liệu (V4.0+)

| # | Chức năng | Backend | Giao diện | API | Test làm bằng chứng | Trạng thái |
|---|---|---|---|---|---|---|
| 29 | Tích hợp Meta OAuth (giao diện + xử lý khi thiếu credential) | `meta.ts` | Tích hợp | `/integrations*` | flows "integrations: unconfigured state…" | DONE |
| 30 | Đồng bộ và lịch sử sync | `routes/reports.ts` | Trạng thái đồng bộ, Lịch sử đồng bộ | `/sync/status`, `/sync/runs`, `/stats` | flows "sync status and history pages load correctly" | DONE |
| 31 | Ma trận phân quyền | `routes/permissions.ts` | Phân quyền | `/permissions` | flows "sync status…" kiểm tra permissions API | DONE |
| 32 | Tài liệu API (role badge, ví dụ, mã lỗi, copy) | `contract.ts`, `openapi.ts` | Tài liệu API | `/openapi.json` | flows "API document page lists real operations" | DONE |

### Điều phối AI

| # | Chức năng | Backend | Giao diện | API | Test làm bằng chứng | Trạng thái |
|---|---|---|---|---|---|---|
| 33 | Bảng điều phối AI, chỉ đọc | `store/` tasks | Bảng điều phối AI | `/ai/tasks` | "coordinator projection", Playwright | DONE |
| 34 | Giao việc, khóa, hàng đợi build | `tools/coordinator/` | | dòng lệnh | "racing processes…", "build lock…" | DONE |
| 35 | Checkpoint, bàn giao khi hết quota | `tools/coordinator/` | | dòng lệnh | "quota exit hands off…", đã dùng thật với Gemini | DONE |

### Chưa hoàn tất

| # | Chức năng | Backend | Giao diện | API | Test làm bằng chứng | Trạng thái |
|---|---|---|---|---|---|---|
| 36 | Sao lưu ngoài máy | `farmjobctl copy-backups` | | dòng lệnh | `test-farmjobctl.sh`. Nơi nhận thật do chủ máy chọn | PARTIAL |
| 37 | Meta OAuth real test | `meta.ts` | Tích hợp | `/integrations*` | Cần credential thật | BLOCKED |
| 38 | GitHub Actions CI | `.github/workflows/` | | | Thiếu quyền `workflow` trên `gh` CLI | BLOCKED |

Mục 36: lệnh đã chạy thành công với đích cục bộ và ssh giả, chưa chép sang máy khác thật vì chưa có nơi nhận.
Mục 37: cần META_APP_ID, META_APP_SECRET, INTEGRATION_KEY (32-byte base64), PUBLIC_URL (HTTPS domain).
Mục 38: cần vào https://github.com/login/device nhập code OAuth để cấp quyền `workflow`.

**Tổng kết: 35 DONE, 1 PARTIAL, 2 BLOCKED** trên 38 mục (gộp theo chức năng chi tiết).

## Ngoài phạm vi

| Chức năng | Lý do |
|---|---|
| Điều khiển phone, Lua, lịch chạy script, giấy phép ứng dụng | Thuộc XtouchPR |
| FarmKit, phiên Facebook, trao đổi tương tác, farm log, LIVE/DIE, đăng ký tài khoản hàng loạt, danh sách UID hoặc Page | Bị cấm trong SCOPE |
| Gửi cảnh báo ra email, Telegram | Không có trong SCOPE. Cần quyết định mới |
| Client iOS thật | NOT_RUN, không phải điều kiện nghiệm thu |

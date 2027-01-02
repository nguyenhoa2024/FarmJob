# Đối chiếu chức năng

Đối chiếu mã nguồn với [SCOPE](SCOPE.md), [ROADMAP](ROADMAP.md) và [ACCEPTANCE](ACCEPTANCE.md). DONE nghĩa là có mã thật ở mọi phần cần có, có test tự động chạy trên backend thật và đã được AI khác review. Số liệu chạy nằm trong [TEST_REPORT](TEST_REPORT.md).

Trạng thái dùng: DONE, PARTIAL, UI_ONLY, MOCK_ONLY, MISSING, BLOCKED, OUT_OF_SCOPE.

| # | Chức năng | Backend | Giao diện | API | Test làm bằng chứng | Trạng thái |
|---|---|---|---|---|---|---|
| 1 | Dashboard tổng quan | `engine.ts` overview | Tổng quan | `/overview` | flows "pages show the server's real numbers" | DONE |
| 2 | Hợp đồng API | `contract.ts` | | mọi thao tác | "response contract", bật và tắt module | DONE |
| 3 | Database, migration | `store/`, `migrations/` | | | "migration cycle", "parallel SQLite writers" | DONE |
| 4 | Đăng nhập, phiên, đổi mật khẩu | `routes/users.ts` | Đăng nhập, Đổi mật khẩu | `/auth/*` | flows "login…", "own password change" | DONE |
| 5 | Phân quyền Admin, Operator, Viewer | `app.ts` access | ẩn mục không có quyền | mọi thao tác | "RBAC for all operations", flows "roles" | DONE |
| 6 | Quản lý người dùng, phân trang ở server | `routes/users.ts` | Người dùng | `/users` | "users are paged by the server", flows "users…" | DONE |
| 7 | Thiết bị, mã ghép nối (module tùy chọn) | `routes/devices.ts` | Thiết bị, Mã ghép nối | `/devices*`, `/enrollment-codes`, `/device/*` | flows "device…", tải 15, 50, 100 client giả lập | DONE |
| 8 | Realtime, nhiều tab, nối lại | `app.ts` stream | mọi trang | `/stream` | flows "eight tabs…", "suspended tab…", "server restart…" | DONE |
| 9 | Giám sát CPU, RAM, đĩa | `metrics.ts` | Giám sát máy chủ | `/system/metrics` | flows "pages show…" | DONE |
| 10 | Cảnh báo và thông báo trong ứng dụng | `engine.ts` alert | Cảnh báo, số trên menu, thông báo nổi | `/alerts*` | flows "live: alerts…" gồm số trên menu và thông báo nổi với backend thật, Playwright, unit | DONE |
| 11 | Nhật ký hoạt động, xuất CSV | `store/` audit | Nhật ký hoạt động | `/activity*` | "audit field names without free text", flows | DONE |
| 12 | Cấu hình máy chủ, chống ghi đè | `routes/dashboard.ts` | Cấu hình | `/settings` | flows "settings: save, conflict…" | DONE |
| 13 | Backup, phục hồi | `store/backup.ts`, `farmjobctl` | Sao lưu. Phục hồi bằng dòng lệnh | `/system/backups` | "online backup…", diễn tập staging | DONE |
| 14 | Tài liệu API | `contract.ts` | Tài liệu API | `/openapi.json` | flows "API document page…" | DONE |
| 15 | Bảng điều phối AI, chỉ đọc | `store/` tasks | Bảng điều phối AI | `/ai/tasks` | "coordinator projection", Playwright | DONE |
| 16 | Giao việc, khóa, hàng đợi build | `tools/coordinator/` | | dòng lệnh | "racing processes…", "build lock…" | DONE |
| 17 | Checkpoint, bàn giao khi hết quota | `tools/coordinator/` | | dòng lệnh | "quota exit hands off…", đã dùng thật với Gemini | DONE |
| 18 | Phục hồi sau crash | WAL, systemd, bộ điều phối | tự nối lại | | "SIGKILL and recovery", diễn tập staging | DONE |
| 19 | Log | journald cho server, xoay vòng log AI | | | test xoay vòng trong `coordinator.test.ts` | DONE |
| 20 | Phát hành, rollback, kiểm tra trước khi chạy | `farmjobctl` | | dòng lệnh | `test-farmjobctl.sh`, `test-stage.sh` | DONE |
| 21 | HTTPS qua reverse proxy | | | | `test-proxy.sh` với nginx thật | DONE |
| 22 | Sao lưu ngoài máy | `farmjobctl copy-backups` | | dòng lệnh | `test-farmjobctl.sh`. Nơi nhận thật do chủ máy chọn | PARTIAL |
| 23 | GitHub Actions | | | | Workflow đã viết, chưa chạy trên GitHub | BLOCKED |
| 24 | Website song ngữ, sáng/tối, responsive | | mọi trang | | crawl bố cục và nút bấm | DONE |

Mục 22: chưa chép sang máy khác thật vì chưa có nơi nhận. Mục 23: token GitHub trên máy thiếu quyền `workflow`.

## Ngoài phạm vi

| Chức năng | Lý do |
|---|---|
| Điều khiển phone, Lua, lịch chạy script, giấy phép ứng dụng | Thuộc XtouchPR |
| FarmKit, phiên Facebook, trao đổi tương tác, farm log, LIVE/DIE, đăng ký tài khoản hàng loạt, danh sách UID hoặc Page | Bị cấm trong SCOPE |
| Gửi cảnh báo ra email, Telegram | Không có trong SCOPE. Cần quyết định mới |
| Client iOS thật | NOT_RUN, không phải điều kiện nghiệm thu |

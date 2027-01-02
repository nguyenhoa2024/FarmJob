# Trạng thái dự án

Cập nhật 02/01/2027, V5.0 hoàn thành. FarmJob là website và server quản trị độc lập, phạm vi trong [SCOPE](SCOPE.md).

- Mã nằm trên nhánh `feat/device-console`, commit `3a72e9b`. `main` = `335e30a`. PR #1 đang mở.
- Contract API 2.0.0: 65 paths, 85+ schemas, 28 tables, 25 frontend screens.
- Đã có: quản lý tài khoản/Page/nhóm (V4.0), import CSV/TXT/JSON, export CSV, tích hợp Meta OAuth (graceful degradation), tài liệu API với role badge và ví dụ (V4.1), giao diện VI/EN sáng/tối responsive, SSE realtime, thiết bị và mã ghép nối, backup/phục hồi, bộ điều phối AI, công cụ release/rollback, staging, mẫu reverse proxy HTTPS.
- **V4.3**: Soft delete, manual add, restore, bulk delete cho devices.
- **V4.5**: Enhanced page management — device→account link, page_managers junction, status columns, expandable rows.
- **LAN Scan**: mDNS/Bonjour device scanning via avahi-browse.
- **V5.0**: Phone API — register, heartbeat, page-sync, jobs/pull/report. Migration 006 (account_pages, page_sync_runs/items, jobs/attempts, sync_cursors, status_checks). JobsScreen, PageSyncHistoryScreen. Lua bridge contract: [API_CONTRACT](API_CONTRACT.md).
- Kiểm thử: 66+ backend (46 cũ + 20 phone), 44 frontend unit, 26 flow, 504 layout crawl, 854 button crawl, tải 15/50/100 client. Chi tiết: [TEST_REPORT](TEST_REPORT.md).
- Đối chiếu chức năng: [FEATURES](FEATURES.md). Vấn đề còn lại: [KNOWN_ISSUES](KNOWN_ISSUES.md). Triển khai: [DEPLOYMENT](DEPLOYMENT.md).
- Trạng thái ticket: `node tools/coordinator/cli.ts list`.

Chưa làm và cần chủ máy quyết định: gộp vào `main`, cài systemd, mở truy cập ngoài, cung cấp credential Meta OAuth, cấp quyền `workflow` cho GitHub CLI.

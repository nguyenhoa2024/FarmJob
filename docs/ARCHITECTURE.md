# Kiến trúc

```
Trình duyệt ── HTTPS, cookie phiên + CSRF ──┐
                                            ├─ Fastify /api/v1 ── lớp lưu trữ ── SQLite (WAL)
Client ngoài (tùy chọn) ── Bearer token ────┘        │
                                                     └─ SSE ── trình duyệt
Bộ điều phối AI ── coordinator.db ── chỉ đọc ── /ai/tasks
```

- **Lõi** (`backend/`, `frontend/`): không phụ thuộc thiết bị nào. Backend phục vụ luôn bản build của website trên cùng cổng.
- **Module `devices`**: nhóm route `/devices*`, `/enrollment-codes*`, `/device/*`. Khi tắt, các route này trả 404 `MODULE_DISABLED`, không chạy bộ dò mất kết nối và website ẩn các màn hình liên quan. Dữ liệu cũ được giữ nguyên.
- **Lớp lưu trữ**: toàn bộ SQL nằm sau một giao diện hẹp. Hiện dùng SQLite, chỉ cân nhắc PostgreSQL khi số đo cho thấy cần.
- **Realtime**: sự kiện chỉ phát sau khi giao dịch commit. Client tải lại dữ liệu đang xem sau mỗi lần nối lại.
- **Bộ điều phối AI** (`tools/coordinator/`): công cụ phát triển tách khỏi server, không dùng danh tính production.
- **XtouchPR** là dự án riêng, không nằm trong sơ đồ này. Xem [phạm vi](SCOPE.md).

[OpenAPI](openapi.yaml) là hợp đồng chung. Thay đổi phải cập nhật test hợp đồng cùng đợt.

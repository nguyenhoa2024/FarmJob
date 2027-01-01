# Quyết định kỹ thuật

| ID | Quyết định | Lý do | Xem xét lại khi |
|---|---|---|---|
| D01 | Một nguồn tiến độ chính cho mỗi ID | Tránh checkpoint lệch nhau | Thay hệ thống theo dõi |
| D02 | Một người phân công khi chưa có khóa giao dịch | Tránh nhận trùng | Test chuyển chủ đạt |
| D03 | API mới dùng /api/v1, UID kiểu chuỗi | Giữ tương thích và độ chính xác | Thay hợp đồng |
| D04 | Chỉ giữ metadata cấp quyền bên thứ ba | Giảm dữ liệu nhạy cảm | Thay đổi phạm vi được phê duyệt |
| D05 | 2027-01-02: thu hẹp thành quản trị thiết bị độc lập, xem SCOPE.md | Chủ dự án xác nhận, tách khỏi FarmKit | Có quyết định phạm vi mới |
| D06 | 2027-01-02: SQLite (node:sqlite, WAL) thay PostgreSQL | Một máy chủ, tối đa khoảng 100 thiết bị, máy không có PostgreSQL/Docker, không cần sudo | Cần nhiều tiến trình ghi hoặc đo tải không đạt |
| D07 | 2027-01-02: Fastify + TypeScript chạy trực tiếp bằng Node 26, React + Vite + Tailwind | Ít dependency, không cần bước build backend | Node bỏ type stripping |
| D08 | 2027-01-02: SSE cho dashboard, phiên cookie HttpOnly + CSRF | Luồng một chiều, tự kết nối lại | Cần kênh hai chiều |
| D09 | 2027-01-02: FarmJob là website/server độc lập, quản lý thiết bị là module tùy chọn và tắt mặc định | Chủ dự án tách phone sang XtouchPR (V3.2) | Chủ dự án yêu cầu tích hợp |

Khi bổ sung quyết định, ghi ngày UTC, lựa chọn, căn cứ, hệ quả, phương án quay lại và link PR.

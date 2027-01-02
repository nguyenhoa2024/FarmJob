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
| D10 | 2027-01-02: trọng tâm là quản lý điện thoại, tài khoản và Page (V4.0). Thay phần cấm "danh sách UID hoặc Page" của D05. Dữ liệu phiên đăng nhập vẫn bị cấm | Chủ dự án yêu cầu website quản lý tập trung | Chủ dự án đổi phạm vi |
| D11 | 2027-01-02: đồng bộ Page chỉ qua OAuth chính thức của Meta, quyền `public_profile` và `pages_show_list`, token mã hóa AES-256-GCM | Không cần cookie hay mật khẩu, chủ tài khoản thu hồi được bất cứ lúc nào | Meta đổi chính sách |

Khi bổ sung quyết định, ghi ngày UTC, lựa chọn, căn cứ, hệ quả, phương án quay lại và link PR.

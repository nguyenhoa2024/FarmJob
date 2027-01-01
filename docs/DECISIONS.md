# Quyết định kỹ thuật

| ID | Quyết định | Lý do | Xem xét lại khi |
|---|---|---|---|
| D01 | Một nguồn tiến độ chính cho mỗi ID | Tránh checkpoint lệch nhau | Thay hệ thống theo dõi |
| D02 | Một người phân công khi chưa có khóa giao dịch | Tránh nhận trùng | Test chuyển chủ đạt |
| D03 | API mới dùng /api/v1, UID kiểu chuỗi | Giữ tương thích và độ chính xác | Thay hợp đồng |
| D04 | Chỉ giữ metadata cấp quyền bên thứ ba | Giảm dữ liệu nhạy cảm | Thay đổi phạm vi được phê duyệt |

Khi bổ sung quyết định, ghi ngày UTC, lựa chọn, căn cứ, hệ quả, phương án quay lại và link PR.

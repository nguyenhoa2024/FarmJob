# Ranh giới kiến trúc

- TIPA gửi metadata và sự kiện đã lọc qua HTTPS. Backend xác thực thiết bị và phạm vi, ghi sự kiện duy nhất rồi mới ACK. Dashboard nhận thay đổi qua SSE hoặc WebSocket có kiểm tra quyền. Không mở dịch vụ loopback ra ngoài.
- Tách quyền quản trị FarmJob khỏi dữ liệu trạng thái bên thứ ba. Hai adapter bên ngoài chỉ đọc trạng thái được phép. Điều phối nội bộ chỉ phục vụ tác vụ FarmJob.
- Điều phối AI là thành phần phát triển độc lập, không dùng danh tính production, không nhận lệnh tùy ý từ nội dung Issue. Mỗi ticket gắn với phạm vi file, revision, người làm và reviewer.
- OpenAPI version hóa là hợp đồng sau khi FJ-01 chốt. Ghi rõ trường bắt buộc, mã lỗi, ví dụ giả, quyền và quy tắc tương thích. Tách trạng thái tài khoản, lần kiểm tra, kết nối và quyền.

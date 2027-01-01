# Vấn đề đã biết

Chỉ ghi những điểm còn ảnh hưởng. Lỗi đã sửa nằm trong lịch sử Git cùng test hồi quy.

| Mức | Vấn đề | Ảnh hưởng | Xử lý |
|---|---|---|---|
| P2 | `npm audit` báo 2 cảnh báo moderate của `glob`, đi theo `@fastify/static` 11.0.0 | Backend đăng ký plugin với `serve: false`, nên đoạn mã bị cảnh báo không nhận dữ liệu từ bên ngoài | Chưa có bản vá tương thích. Không dùng `--force`. Kiểm tra lại khi `@fastify/static` ra bản mới |
| P2 | Mỗi tài khoản mở được tối đa 4 luồng realtime cùng lúc | Tab thứ năm của cùng tài khoản không cập nhật tức thời | Giới hạn có chủ đích để bảo vệ máy chủ. Trang vẫn dùng được và thử lại chậm |
| P2 | Khi build hỏng, `farmjobctl release` xóa thư mục build tạm của chính nó mà không đối chiếu từng tệp | Chỉ đáng kể nếu chương trình khác ghi vào thư mục tên ngẫu nhiên, quyền 0700, vừa được tạo | Chấp nhận. Công cụ vẫn kiểm tra inode, chủ sở hữu, mount và không đi theo symlink |
| P2 | Trang Người dùng và Mã ghép nối tải toàn bộ danh sách rồi mới chia trang ở trình duyệt | Chỉ đáng kể khi có hàng chục nghìn bản ghi | Chưa đo ở quy mô lớn. Thêm phân trang ở API nếu cần |

## Môi trường máy Ubuntu

Đo ngày 02/01/2027. FarmJob không thay đổi cấu hình hệ thống nào.

- Swap 4 GB đã đầy, nhưng không có hoạt động đọc ghi swap và áp lực bộ nhớ bằng 0. Chưa cần xử lý.
- Giới hạn inotify là 128 instance cho mỗi user, phần lớn do trình soạn thảo và công cụ AI sử dụng. Không chạy chế độ watch khi không cần.

## Chưa kiểm tra

- Điện thoại thật: NOT_RUN. Không thuộc điều kiện hoàn thành của phạm vi hiện tại, xem [SCOPE](SCOPE.md).
- Reverse proxy HTTPS và tên miền thật: NOT_RUN. Chủ máy tự cấu hình.
- Cài systemd unit và khởi động lại máy thật: NOT_RUN. Chủ máy thực hiện theo [DEPLOYMENT](DEPLOYMENT.md).

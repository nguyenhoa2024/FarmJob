# Vấn đề đã biết

Chỉ ghi những điểm còn ảnh hưởng. Lỗi đã sửa nằm trong lịch sử Git cùng test hồi quy.

| Mức | Vấn đề | Ảnh hưởng | Xử lý |
|---|---|---|---|
| P3 | `glob` được ghim lên 15.0.21 bằng `overrides`, trong khi `@fastify/static` 11.0.0 khai báo `^14.0.0` | Không còn cảnh báo bảo mật. Mã dùng `glob` chỉ chạy khi `serve: true`, FarmJob đặt `serve: false` | Bỏ `overrides` khi `@fastify/static` tự nâng lên bản đã vá |
| P3 | Các tab chỉ dùng chung một luồng realtime khi truy cập bằng HTTPS hoặc `localhost`, vì trình duyệt yêu cầu vậy để cấp Web Locks | Qua HTTP bằng IP nội bộ, mỗi tab mở luồng riêng, từ tab thứ năm dữ liệu tự làm mới sau mỗi 12 giây | Dùng HTTPS như hướng dẫn triển khai |

## Môi trường máy Ubuntu

Đo ngày 02/01/2027. FarmJob không thay đổi cấu hình hệ thống nào.

- Swap 4 GB đã đầy, nhưng không có hoạt động đọc ghi swap và áp lực bộ nhớ bằng 0. Chưa cần xử lý.
- Giới hạn inotify là 128 instance cho mỗi user, phần lớn do trình soạn thảo và công cụ AI sử dụng. Không chạy chế độ watch khi không cần.

## Chưa kiểm tra

- Điện thoại thật: NOT_RUN. Không thuộc điều kiện hoàn thành của phạm vi hiện tại, xem [SCOPE](SCOPE.md).
- Reverse proxy HTTPS và tên miền thật: NOT_RUN. Chủ máy tự cấu hình.
- Cài systemd unit và khởi động lại máy thật: NOT_RUN. Chủ máy thực hiện theo [DEPLOYMENT](DEPLOYMENT.md).

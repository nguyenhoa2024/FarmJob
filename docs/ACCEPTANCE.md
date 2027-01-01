# Ma trận nghiệm thu V2

Ghi môi trường, revision, dữ liệu giả, lệnh chạy, kết quả thực và reviewer cho mỗi hàng áp dụng. Dùng NOT_RUN nếu thiếu môi trường. Các mục tiêu hiệu năng dưới đây là đề xuất ban đầu, cần đo trên staging. Không hạ ngưỡng sau khi thấy kết quả để đổi FAIL thành PASS.

| Nhóm | Bài kiểm tra | Điều kiện đạt |
|---|---|---|
| Khóa task | Hai phiên nhận cùng lúc, chuyển chủ, phiên cũ gửi kết quả | Một chủ duy nhất, từ chối mọi ghi chung của phiên cũ |
| Khôi phục | Dừng phiên giữa test, mô phỏng reboot và hết quota trên staging | Khôi phục đúng SHA đã chia sẻ, giữ diff chưa bàn giao, không chạy trùng |
| Đồng bộ | Mất ACK, trùng ID, ID trùng khác payload, lô lỗi một phần, đổi thứ tự | Số ID hợp lệ duy nhất bằng số ghi nhận, không đếm trùng, xung đột được báo riêng |
| Phân quyền | Thu hồi thiết bị, đổi quyền khi đang mở realtime, thử hai vai trò trên fixture | Không đọc chéo dữ liệu, dừng luồng bị thu hồi, không có bí mật trong log và export |
| Trình duyệt | Chạy tự động ở 375×667, 768×1024, 1440×900 với VI/EN và sáng/tối | Menu, lọc, phân trang, reconnect hoạt động, không che nút hoặc tràn trang, không có lỗi JS chưa xử lý |
| iOS | Đưa ứng dụng xuống nền rồi trở lại, mất mạng, đổi cấu hình | Đối soát số liệu trên iPhone thật, STALE không biến thành DIE |
| Dọn dẹp | Thử thoát thường, lỗi, mất phiên và tệp không thuộc phiên trên môi trường giả | Bảo toàn tệp ngoài phạm vi, chỉ CLEAN khi số tệp tạm của phiên còn lại bằng 0 |
| Phát hành | Migration DB mới và nâng cấp, phục hồi backup thử, rollback staging | Dữ liệu mẫu khớp sau phục hồi, có bằng chứng trước khi đề xuất phát hành |

## Kiểm thử tải

Chạy riêng 15, 50 và 100 máy giả lập, một sự kiện mỗi 5 giây trong 15 phút ổn định. Kỳ vọng lần lượt 2.700, 9.000 và 18.000 ID duy nhất. Đo từ cùng đồng hồ của bộ thử. Mục tiêu từng mức là p95 ACK ≤ 500 ms, p99 ACK ≤ 1.500 ms, p95 tới dashboard ≤ 2 giây và tỷ lệ phản hồi 5xx dưới 1% trên yêu cầu hợp lệ. Báo riêng lỗi dự kiến do thử sự cố.

Sau mỗi đợt, tiếp tục tạo sự kiện trong 5 phút ngắt mạng rồi nối lại đồng thời. Mục tiêu xử lý hết phần tồn trong 120 giây trong khi vẫn nhận sự kiện mới. Đối soát ID sau khi hàng đợi ổn định. Không mất sự kiện hợp lệ trong kịch bản, không đếm trùng. Báo CPU, RAM, ổ đĩa và nguyên nhân nếu trượt.

## CI và review

Chạy lint, unit, contract, integration, kiểm thử trình duyệt và test hồi quy theo phạm vi thay đổi. Tách kiểm thử tải khỏi PR thông thường. Đặt timeout theo số liệu, chỉ hủy lượt kiểm tra cũ cùng nhánh khi an toàn. Không tự hủy migration hoặc phát hành đang chạy. Chỉ dùng fixture tổng hợp. Không công khai log thô. Mỗi thay đổi sau review cần xác nhận lại trên SHA mới.

Gặp cùng lỗi lần đầu, tạo ca tái hiện và kiểm tra nguyên nhân. Lần hai, thay giả thuyết dựa trên bằng chứng mới. Lần ba, chuyển người độc lập phân tích, ghi những cách đã thử và tiếp tục phần không phụ thuộc. Chỉ thử tiếp khi có dữ kiện hoặc hướng xử lý mới. Không bỏ test để được PASS.

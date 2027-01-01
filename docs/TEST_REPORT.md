# Báo cáo kiểm thử

Ngày 02/01/2027, máy Ubuntu của dự án, Node v26.15.1, Chromium của Playwright. Dữ liệu đều là dữ liệu giả, database tạm. Mã giao diện `20293c0`, backend `07c3ec7`, bộ điều phối `0226de7`.

| Loại | Kiểm tra | Kết quả |
|---|---|---|
| SERVER | Bộ điều phối AI: `node --test tools/coordinator/test/*.test.ts` | 25/25 |
| SERVER | Công cụ release: `bash tools/ubuntu/test-farmjobctl.sh` | 12/12 |
| SERVER | Diễn tập triển khai: `bash tools/ubuntu/test-stage.sh`. Build, kích hoạt, crash, nâng cấp, rollback, backup, phục hồi | 11/11, RAM cao nhất 89 MB |
| API | Backend trên SQLite thật: `npm test` trong `backend/` | 26/26 |
| UI | Unit: `npm test` trong `frontend/` | 20/20 |
| UI | Playwright với máy chủ giả: `npm run e2e` trong `frontend/` | 5/5 |
| UI | Luồng nghiệp vụ trên backend thật: `node tests/flows.ts` | 17/17 |
| UI | Bố cục: 6 kích thước, VI/EN, sáng/tối, module thiết bị tắt và bật: `node tests/crawl.ts --only layout` | 504 lượt trang, 0 lỗi |
| UI | Bấm nút: 3 vai trò, máy tính và điện thoại: `node tests/crawl.ts --only buttons` | 870 lượt bấm, 0 lỗi |
| SIMULATED CLIENT | Tải 15, 50, 100 client: `node tests/load.ts --devices N --steady 900 --outage 300` | Đạt cả ba mức |
| REAL DEVICE | iPhone thật | NOT_RUN, không thuộc điều kiện hoàn thành |

## Kiểm thử tải

Mỗi mức gồm 15 phút ổn định, ngắt mạng 5 phút, rồi nối lại. Mỗi client gửi một sự kiện và một heartbeat mỗi 5 giây.

| | 15 | 50 | 100 | Ngưỡng |
|---|---|---|---|---|
| Sự kiện giai đoạn ổn định | 2.700 | 9.000 | 18.000 | Đúng bằng kỳ vọng |
| Tổng sự kiện duy nhất | 3.602 | 12.007 | 24.027 | |
| Mất, đếm trùng | 0, 0 | 0, 0 | 0, 0 | 0 |
| ACK p95, p99 (ms) | 10,8, 12,6 | 10,1, 14,5 | 10,3, 15,7 | 500, 1.500 |
| Heartbeat tới client nhận SSE, p95 (ms) | 7,0 | 6,4 | 6,4 | 2.000 |
| Phản hồi lỗi HTTP | 0 | 0 | 0 | 5xx dưới 1% |
| Xử lý hết phần tồn (giây) | 0,31 | 0,58 | 1,2 | 120 |
| CPU, % của một nhân | 1,7 | 4,8 | 8,8 | |
| RAM cao nhất (MB) | 144 | 158 | 173 | |

Thời gian tới SSE được đo bằng client Node, không gồm phần trình duyệt vẽ lại. Phần đó đo riêng trong `tests/flows.ts`: từ lúc gửi heartbeat tới lúc số pin mới hiện trên trang chi tiết thiết bị trong Chromium. Bốn lần chạy, mỗi lần 20 mẫu với một thiết bị, p95 từ 184 đến 216 ms. Chưa đo phần này khi có 100 client.

Giới hạn của phép đo:

- Ba mức chạy cùng lúc trên một máy, mỗi mức có server và database riêng. Các bài thử khác cũng chạy trong thời gian đó.
- Lúc nối lại, ACK p95 của mức 100 là 1.115 ms. Ngưỡng 500 ms áp dụng cho giai đoạn ổn định.
- Client và server ở cùng máy. Chưa đo qua Internet hay reverse proxy.

## Các lần không đạt đã dẫn tới sửa mã

- Bản giao diện đầu tiên trắng trang khi tắt module thiết bị.
- Danh sách không theo đúng bộ lọc khi có cập nhật trực tiếp, câu trả lời đến muộn ghi đè dữ liệu mới, trang không bắt kịp nếu kết nối đầu tiên thất bại. Các test mới hỏng trên bản cũ và đạt trên bản hiện tại.
- Phép đo tải đầu tiên có thể bỏ sót phản hồi chậm. Kết quả của nó đã bị hủy và đo lại.

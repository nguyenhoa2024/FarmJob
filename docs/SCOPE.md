# Phạm vi hiện hành (2027-01-02, V4.0)

Tài liệu này **thay thế** mọi phần mâu thuẫn trong PROMPT_FARMJOB_PLATFORM.md và các tài liệu cũ. Quy tắc an toàn, dọn dẹp, review và bàn giao trong AGENTS.md vẫn giữ nguyên.

FarmJob là **website và server quản lý tập trung**: điện thoại, tài khoản và Page mà chủ dự án có quyền quản lý. Giám sát máy chủ và bảng điều phối AI là phần phụ.

## Phân loại chức năng

| Nhóm | Chức năng | Trạng thái |
|---|---|---|
| Quản lý | Điện thoại, tài khoản, Page, nhóm, trạng thái và lịch sử đồng bộ, import TXT/CSV/JSON, export theo quyền | Trọng tâm |
| Tích hợp | Đăng nhập OAuth chính thức của Meta để đọc danh sách Page được cấp quyền, tài liệu API | Tắt cho tới khi chủ dự án khai báo ứng dụng Meta |
| Hệ thống | Người dùng, phân quyền, cấu hình, sao lưu, giám sát server, audit log, cảnh báo | Luôn bật |
| Module `devices` | Ghép nối, duyệt, heartbeat, lịch sử kết nối | Bật mặc định, tắt bằng `DEVICES_ENABLED=false` |
| Ngoài giao diện vận hành | Bảng tiến độ ba AI | Mở từ trang Cấu hình |
| Trùng với XtouchPR, không làm | Lua Engine, chạy script, điều khiển hoặc chụp màn hình phone, giấy phép ứng dụng | Thuộc XtouchPR |
| Cấm | Cookie, mật khẩu, 2FA, phiên đăng nhập Facebook, token dán tay, FarmKit/AddCookieFb_App, trao đổi tương tác, farm log, LIVE/DIE, đăng ký tài khoản hàng loạt | Không được thêm |

Tài khoản và Page chỉ là bản ghi metadata: UID, tên, nhóm, trạng thái cấp quyền, ghi chú và liên kết. API từ chối cả file nếu có cột hoặc giá trị giống mật khẩu, cookie, token hay mã 2FA. Token duy nhất được lưu là token do chính Meta cấp qua OAuth cho ứng dụng của chủ dự án. Token này được mã hóa, không bao giờ trả ra API, export hay log.

Module `devices` chỉ ghi nhận thông tin một client tự gửi lên. Nó không gửi lệnh xuống thiết bị.

## Ranh giới với XtouchPR

[XtouchPR](https://github.com/nguyenhoa2024/XtouchPR) là dự án iOS riêng. Không sửa source, build TIPA, cài ứng dụng hoặc đổi logic của phone từ dự án này. Ứng dụng bên ngoài chỉ tích hợp qua [OpenAPI](openapi.yaml) khi chủ dự án cấp quyền. Hiện chưa có tích hợp nào.

API từ chối trường ngoài schema. Muốn mở rộng phạm vi cần quyết định mới trong DECISIONS.md.

## Loại kiểm thử

Báo cáo ghi riêng từng loại, không dùng loại này thay cho loại khác.

| Loại | Nội dung | Cần để nghiệm thu |
|---|---|---|
| SERVER TEST | Database, migration, backup, phục hồi sau ngắt, bộ điều phối | Có |
| API TEST | Contract, phân quyền, lỗi, giới hạn tốc độ | Có |
| UI TEST | Trình duyệt thật với backend thật, khi module thiết bị tắt và bật | Có |
| SIMULATED CLIENT TEST | 15, 50, 100 client mô phỏng | Có |
| REAL DEVICE INTEGRATION TEST | Client iOS thật | Không, ghi NOT_RUN |

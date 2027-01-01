# Phạm vi hiện hành (2027-01-02, V3.2)

Tài liệu này **thay thế** mọi phần mâu thuẫn trong PROMPT_FARMJOB_PLATFORM.md và các tài liệu cũ. Quy tắc an toàn, dọn dẹp, review và bàn giao trong AGENTS.md vẫn giữ nguyên.

FarmJob là **website và server độc lập**. Website phải dùng được đầy đủ khi không có iPhone nào kết nối.

## Phân loại chức năng

| Nhóm | Chức năng | Trạng thái |
|---|---|---|
| Lõi server | Đăng nhập, phân quyền Admin/Operator/Viewer, người dùng, cấu hình server, nhật ký hoạt động, giám sát CPU/RAM/đĩa, cảnh báo máy chủ, thống kê, realtime, tài liệu API, backup và restore, bảng tiến độ ba AI | Luôn bật |
| Module tùy chọn `devices` | Mã ghép nối, đăng ký và duyệt thiết bị, heartbeat, sự kiện thiết bị, cảnh báo mất kết nối | Tắt mặc định, bật bằng `DEVICES_ENABLED=true` |
| Trùng với XtouchPR, không làm | Lua Engine, quản lý và lịch chạy script, điều khiển hoặc chụp màn hình phone, giấy phép ứng dụng | Thuộc XtouchPR |
| Ngoài phạm vi, không được thêm | FarmKit/AddCookieFb_App, cookie, token hoặc phiên Facebook, dịch vụ trao đổi tương tác, farm log, LIVE/DIE, đăng ký tài khoản hàng loạt, danh sách UID hoặc Page | Cấm |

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

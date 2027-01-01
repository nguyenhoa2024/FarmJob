# FarmJob trên Ubuntu

Thư mục duy nhất của dự án là `/home/hoanguyen/QuanLyPort/FarmJob`. Đây cũng là gốc Git. Chạy với user hoanguyen, không sudo. Nếu thư mục chưa có, clone repo vào đúng đường dẫn này. Nếu thư mục đã có source, kiểm tra git status và origin, giữ mọi thay đổi local. Không clone lồng, reset hoặc ghi đè. Chỉ cập nhật fast-forward khi cây làm việc sạch trên main đúng remote.

Từ gốc repo chạy `bash tools/ubuntu/init-layout.sh`. Script kiểm tra đường dẫn, Git, quyền và tạo thư mục riêng với mode 0700. Chạy lại được. Không tải dependency, di chuyển dữ liệu, sửa dịch vụ hoặc khởi chạy ứng dụng.

| Đường dẫn tương đối | Mục đích | Quy tắc |
|---|---|---|
| .farmjob/config | Cấu hình riêng, biến môi trường | File 0600, không commit |
| .farmjob/data | DB, upload và hàng đợi bền vững | Không tự xóa |
| .farmjob/backups | Sao lưu tại máy | Không tự xóa, không bảo vệ khỏi hỏng ổ |
| .farmjob/logs | Log vận hành cần giữ | Giới hạn dung lượng và xoay theo chính sách đã duyệt |
| .farmjob/reports | Kết quả nghiệm thu đã lọc | Chỉ giữ bản cần bàn giao |
| .farmjob/run | PID, socket, khóa | Chỉ thu hồi sau khi xác minh phiên đã ngừng |
| .farmjob/worktrees | Worktree theo ticket và phiên | Không tự xóa |
| .farmjob/cache và .farmjob/build | Cache và đầu ra có chủ đích | Tách theo phiên, không dọn hàng loạt |
| .farmjob-tmp | Thử nghiệm, bản nháp, log debug | Mỗi phiên dùng mktemp -d, dọn theo AGENTS.md |

## Khi triển khai dịch vụ

- Chỉ định đường dẫn tuyệt đối cho dữ liệu từng dịch vụ. Với container, dùng bind mount từng thư mục cần thiết. Không mount toàn repo hoặc dùng volume ẩn cho dữ liệu dự án. Không dùng dữ liệu production khi test.
- Chỉ cấu hình TMPDIR, XDG_CACHE_HOME và cache của công cụ trong tiến trình FarmJob. Chuyển đầu ra tạm vào thư mục phiên. Không đổi cấu hình toàn máy, không chuyển thư mục cá nhân của user. Không tạo file nháp ở thư mục cha.
- Từ worktree phụ vẫn dùng gốc dữ liệu trên, không tạo bản sao DB. Tách namespace theo môi trường và ticket. Dùng danh sách file đưa vào gói build, loại .farmjob, .farmjob-tmp, .git và cấu hình riêng khỏi mọi artifact hoặc build context.
- Nếu phát hiện dữ liệu cũ bên ngoài, chỉ lập danh sách đường dẫn và kế hoạch chuyển. Không tự di chuyển hay xóa. Kiểm tra đường dẫn thực, mount và quyền trước mỗi lần ghi. Không xóa khi chưa xác minh quyền sở hữu.
- Sau triển khai, kiểm tra đường dẫn ghi thực tế của từng dịch vụ, git status, dung lượng và khả năng đọc lại dữ liệu sau restart trên staging. Thư mục đã tạo chưa chứng minh dịch vụ dùng đúng nơi. GitHub, nhật ký hệ điều hành và cache do hệ thống quản lý không nằm trong cam kết lưu trữ cục bộ này.

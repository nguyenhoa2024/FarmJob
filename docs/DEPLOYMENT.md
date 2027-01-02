# Cài đặt và vận hành

Mọi lệnh chạy với user `hoanguyen`, không sudo, từ `/home/hoanguyen/QuanLyPort/FarmJob`. Không lệnh nào dưới đây sửa dịch vụ của dự án khác.

## 1. Cấu hình

```bash
bash tools/ubuntu/init-layout.sh
bash tools/ubuntu/install-node.sh
[ -e .farmjob/config/backend.env ] || install -m 600 backend/.env.example .farmjob/config/backend.env
```

Lệnh cuối không ghi đè cấu hình đã có.

Sửa `.farmjob/config/backend.env`. Dùng đường dẫn tuyệt đối:

| Biến | Giá trị gợi ý |
|---|---|
| `HOST`, `PORT` | `127.0.0.1`, `8870`. Kiểm tra cổng trống bằng `ss -ltn` |
| `DB_PATH` | `/home/hoanguyen/QuanLyPort/FarmJob/.farmjob/data/devices.db` |
| `BACKUP_DIR` | `/home/hoanguyen/QuanLyPort/FarmJob/.farmjob/backups` |
| `COORDINATOR_DB_PATH` | `/home/hoanguyen/QuanLyPort/FarmJob/.farmjob/data/coordinator.db` |
| `STATIC_DIR` | `/home/hoanguyen/QuanLyPort/FarmJob/.farmjob/build/state/current/web` |
| `COOKIE_SECURE` | `true` khi truy cập qua HTTPS. Để `true` mà dùng HTTP thì không đăng nhập được |
| `TRUST_PROXY` | IP của reverse proxy, ví dụ `127.0.0.1`. Để trống nếu không có proxy |
| `DEVICES_ENABLED` | `false`. Chỉ bật khi cần module thiết bị |

## 2. Đóng gói và chạy

```bash
tools/ubuntu/farmjobctl release            # đóng gói commit hiện tại, in ra tên bản
tools/ubuntu/farmjobctl activate <tên-bản>
```

Tạo tài khoản quản trị đầu tiên. Mật khẩu đi qua stdin nên không nằm trong lịch sử lệnh:

```bash
( cd .farmjob/build/state/current/backend
  export DB_PATH=/home/hoanguyen/QuanLyPort/FarmJob/.farmjob/data/devices.db
  read -rsp 'Mật khẩu (ít nhất 10 ký tự): ' P; printf '%s\n' "$P" | /home/hoanguyen/QuanLyPort/FarmJob/.farmjob/cache/node/bin/node src/cli.ts create-admin admin )
```

Kiểm tra trước khi chạy. Lệnh này chỉ đọc, `FAIL` là thứ phải sửa:

```bash
tools/ubuntu/farmjobctl check
```

Chạy nền bằng systemd của user. Bước này do chủ máy thực hiện:

```bash
mkdir -p ~/.config/systemd/user
cp tools/ubuntu/systemd/farmjob*.{service,timer} ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now farmjob.service farmjob-backup.timer
loginctl show-user "$USER" -p Linger        # cần Linger=yes để chạy sau khi đăng xuất hoặc reboot
```

### HTTPS qua reverse proxy

Không mở thẳng cổng 8870 ra Internet. Reverse proxy nhận HTTPS rồi chuyển tới `127.0.0.1:8870`.

1. Trỏ tên miền tới máy này và cấp chứng chỉ, ví dụ bằng `certbot`. Caddy tự cấp chứng chỉ.
2. Chép cấu hình mẫu [nginx](../tools/ubuntu/proxy/nginx.conf.example) hoặc [Caddy](../tools/ubuntu/proxy/Caddyfile.example), sửa tên miền và đường dẫn chứng chỉ.
3. Trong `backend.env` đặt `COOKIE_SECURE=true` và `TRUST_PROXY=127.0.0.1`, rồi khởi động lại FarmJob.
4. Kiểm tra: đăng nhập được, góc trên hiện "Trực tuyến" và giữ nguyên sau hơn một phút.

Với proxy khác, kể cả OpenLiteSpeed đang giữ cổng 80 và 443 trên máy này, cần đủ bốn điều kiện:

| Yêu cầu | Lý do |
|---|---|
| Ghi đè `X-Forwarded-For` bằng IP thật của khách | Nếu chuyển tiếp giá trị khách gửi lên, họ né được giới hạn đăng nhập |
| Giữ nguyên `Host`, `Cookie` và `X-CSRF-Token` | Phiên đăng nhập và bảo vệ CSRF |
| Không buffer, không nén `/api/v1/stream` | Cập nhật tức thời |
| Thời gian chờ đọc trên 60 giây | Server gửi tín hiệu mỗi 15 giây |

Mẫu nginx được thử bằng nginx thật: `NGINX=<đường dẫn nginx> bash tools/ubuntu/test-proxy.sh`. Mẫu Caddy và OpenLiteSpeed chưa được thử.

### Bản staging

```bash
tools/ubuntu/staging.sh start     # http://127.0.0.1:8871, dữ liệu giả, tách khỏi database thật
tools/ubuntu/staging.sh stop
```

Lệnh `start` in ra nơi lưu mật khẩu. Để mở từ máy khác: `ssh -L 8871:127.0.0.1:8871 <user>@<máy chủ>` rồi vào `http://localhost:8871`.

## 3. Cập nhật và rollback

```bash
tools/ubuntu/farmjobctl release && tools/ubuntu/farmjobctl activate <tên-bản-mới>
systemctl --user restart farmjob.service
tools/ubuntu/farmjobctl status
```

Nếu build hỏng, bản đang chạy không đổi. Công cụ chỉ xóa thư mục build của chính nó khi mọi tệp bên trong được xác minh là do lần build đó tạo ra. Nếu có tệp lạ, nó giữ nguyên cả thư mục và in `CLEANUP_BLOCKED` kèm tên tệp.

`activate` tự backup trước khi chuyển bản. Nếu chưa có database vì bản cũ chưa từng chạy, thêm `--no-database`. Nếu bản mới lỗi:

```bash
tools/ubuntu/farmjobctl rollback
systemctl --user restart farmjob.service
```

Nếu hai bản dùng migration khác nhau, `rollback` từ chối và không đổi gì, vì bản cũ không đọc được database mới. Khi đó:

1. Dừng dịch vụ: `systemctl --user stop farmjob.service`.
2. Phục hồi file backup mà `activate` đã in ra: `tools/ubuntu/farmjobctl restore <file>`, rồi đặt `DB_PATH` thành đường dẫn vừa in.
3. Chạy `tools/ubuntu/farmjobctl rollback --database-restored` và khởi động lại dịch vụ.

Dữ liệu ghi sau thời điểm backup sẽ không có trong file này.

## 4. Backup và restore

- Backup: nút trong trang Sao lưu cơ sở dữ liệu (Admin), `tools/ubuntu/farmjobctl backup`, hoặc timer hằng ngày trong khoảng 03:20 đến 03:30. File được kiểm tra toàn vẹn trước khi hiện trong danh sách.
- Backup nằm cùng ổ đĩa nên không bảo vệ khi hỏng ổ. Đặt `OFFSITE_DEST` trong `backend.env` để timer tự chép sang ổ hoặc máy khác, ví dụ `/mnt/usb/farmjob` hoặc `user@may-khac:/backup/farmjob`. Với máy khác cần SSH key không hỏi mật khẩu. Lần đầu với ổ gắn ngoài: gắn ổ, kiểm tra bằng `findmnt -T <đường dẫn>`, rồi chạy `tools/ubuntu/farmjobctl copy-backups <đường dẫn> --first-time`. Lệnh đặt file đánh dấu `.farmjob-offsite` lên ổ đó; những lần sau không thấy file này thì báo lỗi, vì ổ chưa được gắn. Chạy thử: `tools/ubuntu/farmjobctl copy-backups`. Lệnh so từng tệp sau khi chép, không ghi đè và không xóa gì ở nơi nhận. Nếu nơi nhận nằm cùng ổ với backup, thường do ổ ngoài chưa được gắn, lệnh báo lỗi và không chép.
- Hệ thống không tự xóa backup cũ, cần theo dõi dung lượng.
- File backup chứa hash mật khẩu và nhật ký. Giữ quyền 0600.

```bash
tools/ubuntu/farmjobctl restore .farmjob/backups/<file>    # kiểm tra và tạo database mới, không đụng bản đang chạy
systemctl --user stop farmjob.service
# đặt DB_PATH trong backend.env thành đường dẫn vừa in ra
systemctl --user start farmjob.service
```

Giữ database cũ cho tới khi đã kiểm tra xong dữ liệu.

## 5. Theo dõi và sự cố

| Dấu hiệu | Kiểm tra |
|---|---|
| Dịch vụ không lên | `journalctl --user -u farmjob -n 50`. `Migration mismatch` nghĩa là database không thuộc bản này |
| Không đăng nhập được, không báo lỗi | `COOKIE_SECURE=true` nhưng đang dùng HTTP |
| Dashboard báo mất kết nối | Reverse proxy đang buffer hoặc cắt `/api/v1/stream` |
| Quên mật khẩu Admin duy nhất | Dừng dịch vụ rồi dùng `create-admin` tạo thêm một Admin khác |
| Log có `Slow query` | Ghi lại tên truy vấn trong log, kiểm tra tải đĩa |

Sẵn sàng: `GET /api/v1/health/ready`. Còn sống: `GET /api/v1/health/live`.

## 6. Bộ điều phối AI

Xem danh sách lệnh bằng `node tools/coordinator/cli.ts`. Chạy một AI theo ticket: `node tools/coordinator/cli.ts run <ID> --order codex,gemini,claude --prompt <file>`. Khi AI hết quota, ticket chuyển sang `HANDOFF` và AI kế tiếp nhận từ checkpoint. Khi cả ba hết quota, lệnh thoát với mã 75, chạy lại sau khi quota reset.

Sau reboot: `list` để xem ticket, `show <ID>` để đọc checkpoint, rồi `run` lại. Ticket cũ chỉ được nhận lại khi hết hạn giữ và phiên cũ đã được xác nhận dừng.

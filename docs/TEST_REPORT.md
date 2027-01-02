# Báo cáo kiểm thử

Ngày 02/01/2027, máy Ubuntu của dự án, Node v26.15.1, Chromium của Playwright. Dữ liệu đều là dữ liệu giả, database tạm.

Commit gốc (hạ tầng và thiết bị): `d4feb36`. V4.0-V4.2 (tài khoản, Page, nhóm, import, tích hợp, tài liệu API, flow tests): `61d120b`. V5.0 (Phone API, page-sync, jobs): `3a72e9b`. Tất cả các bộ test đã chạy lại trên commit cuối.

| Loại | Kiểm tra | Kết quả |
|---|---|---|
| SERVER | Bộ điều phối AI: `node --test tools/coordinator/test/*.test.ts` | 29/29 |
| SERVER | Công cụ release: `bash tools/ubuntu/test-farmjobctl.sh` | 20/20 |
| SERVER | Diễn tập triển khai: `bash tools/ubuntu/test-stage.sh`. Build, kích hoạt, crash, nâng cấp, rollback, backup, phục hồi | 12/12, RAM cao nhất 86 MB |
| SERVER | HTTPS qua nginx thật: `NGINX=<đường dẫn> bash tools/ubuntu/test-proxy.sh` | 7/7 |
| SERVER, UI | Rò rỉ bộ nhớ: `node tests/soak.ts`. 15.912 lần mở luồng, 26.520 lượt đọc danh sách | 2/2. Heap và bộ nhớ ngoài từ 23,7 xuống 22,5 MiB |
| API | Backend trên SQLite thật: `npm test` trong `backend/` | **46/46** |
| API | Phone API (register, heartbeat, page-sync, jobs): `node --test test/phone.test.ts` trong `backend/` | **20/20** |
| UI | Unit vitest: `npx vitest run` trong `frontend/` | **44/44** (8 files) |
| UI | Playwright với máy chủ giả: `npm run e2e` trong `frontend/` | 7/7 |
| UI | Luồng nghiệp vụ trên backend thật: `node tests/flows.ts` | **26/26** |
| UI | Bố cục: 6 kích thước, VI/EN, sáng/tối, module thiết bị tắt và bật: `node tests/crawl.ts --only layout` | 504 lượt trang, 0 lỗi |
| UI | Bấm nút: 3 vai trò, máy tính và điện thoại: `node tests/crawl.ts --only buttons` | 854 lượt bấm, 0 lỗi |
| Bảo mật | `npm audit` trong `backend/` và `frontend/` | 0 cảnh báo |
| SIMULATED CLIENT | Tải 15, 50, 100 client: `node tests/load.ts --devices N --steady 900 --outage 300` | Đạt cả ba mức |
| REAL DEVICE | iPhone thật | NOT_RUN, không thuộc điều kiện hoàn thành |

### Flows V4.0-V4.2 (trong 26/26)

| Flow | Phạm vi |
|---|---|
| accounts: create, search, edit, detail, export | CRUD tài khoản, tìm kiếm `?q=`, chi tiết, sửa ghi chú, export CSV |
| pages: create, search, detail | CRUD Page, tìm kiếm, chi tiết |
| accounts: import wizard has format tabs | Import dialog hiện tab csv/txt/json |
| integrations: unconfigured state shows missing vars, connect disabled | Tích hợp khi thiếu credential: hiện cảnh báo, không cho kết nối |
| sync status and history pages load correctly | API `/sync/status` trả object, `/stats`, `/permissions` trả `{items:[...]}` |

### Phone API V5.0 (trong 20/20)

| Test | Phạm vi |
|---|---|
| register — creates a new device | Đăng ký thiết bị mới, nhận device_token |
| register — validation fails without install_id | Validate required fields |
| register — validation fails without name | Validate required fields |
| register and approve — full flow | Đăng ký → duyệt → heartbeat thành công |
| heartbeat — updates device info | Cập nhật thông tin thiết bị |
| heartbeat — rejected without auth | 401 khi không có bearer token |
| page-sync — syncs pages for an account | Đồng bộ pages, tạo sync run + items |
| page-sync — duplicate sync_id is rejected | Trả DUPLICATE cho sync_id đã xử lý |
| page-sync — missing pages marked STALE | Pages thiếu từ payload bị đánh dấu STALE |
| sync-status — returns recent syncs | Trả lịch sử đồng bộ theo device |
| page-sync — validation fails without sync_id | Validate required fields |
| page-sync — validation fails without account | Validate required fields |
| jobs — create and list via website API | Tạo job từ website, liệt kê jobs |
| jobs — pull pending job from device | Pull job, claim với lease 5 phút |
| jobs — report job result | Báo cáo kết quả SUCCESS |
| jobs — cancel unclaimed job | Hủy job chưa claimed |
| jobs — idempotency key prevents duplicates | Ngăn tạo job trùng |
| website sync/page-runs endpoint | GET /sync/page-runs trả dữ liệu |
| re-registration after revoke | Đăng ký lại sau khi bị thu hồi |

Chức năng, backend, giao diện và công cụ vận hành đều được Codex hoặc Claude review. Người viết không tự nghiệm thu phần của mình.

## Kiểm thử tải

Mỗi mức gồm 15 phút ổn định, ngắt mạng 5 phút, rồi nối lại. Mỗi client gửi một sự kiện và một heartbeat mỗi 5 giây.

| | 15 | 50 | 100 | Ngưỡng |
|---|---|---|---|---|
| Sự kiện giai đoạn ổn định | 2.700 | 9.000 | 18.000 | Đúng bằng kỳ vọng |
| Tổng sự kiện duy nhất | 3.602 | 12.006 | 24.021 | |
| Mất, đếm trùng | 0, 0 | 0, 0 | 0, 0 | 0 |
| ACK p95, p99 (ms) | 10,4, 12,6 | 10,4, 14,9 | 9,9, 15,6 | 500, 1.500 |
| Heartbeat tới client nhận SSE, p95 (ms) | 6,8 | 6,7 | 6,3 | 2.000 |
| Phản hồi lỗi HTTP | 0 | 0 | 0 | 5xx dưới 1% |
| Xử lý hết phần tồn (giây) | 0,34 | 0,55 | 1,03 | 120 |
| CPU, % của một nhân | 1,6 | 4,7 | 8,4 | |
| RAM cao nhất (MiB) | 148 | 161 | 170 | |
| Database sau khi chạy (MiB) | 2,4 | 7,5 | 14,8 | |

Bộ thử cố ý bỏ 41, 169 và 384 câu trả lời ACK để buộc gửi lại. Server báo trùng 100, 287 và 439 lần. Mỗi sự kiện vẫn chỉ được đếm một lần.

Thời gian tới SSE được đo bằng client Node, không gồm phần trình duyệt vẽ lại. Phần đó đo riêng trong `tests/flows.ts`: từ lúc gửi heartbeat tới lúc số pin mới hiện trên trang chi tiết thiết bị trong Chromium. Lần chạy cuối có 20 mẫu với một thiết bị: p50 166 ms, p95 170 ms. Chưa đo phần này khi có 100 client.

Giới hạn của phép đo:

- Ba mức chạy cùng lúc trên một máy, mỗi mức có server và database riêng. Các bài thử khác cũng chạy trong thời gian đó.
- Lúc nối lại, ACK p95 của ba mức là 315, 507 và 891 ms. Ngưỡng 500 ms áp dụng cho giai đoạn ổn định.
- Client và server ở cùng máy. Chưa đo qua Internet hay reverse proxy.

## Các lần không đạt đã dẫn tới sửa mã

- Bản giao diện đầu tiên trắng trang khi tắt module thiết bị.
- Danh sách không theo đúng bộ lọc khi có cập nhật trực tiếp, câu trả lời đến muộn ghi đè dữ liệu mới, trang không bắt kịp nếu kết nối đầu tiên thất bại. Các test mới hỏng trên bản cũ và đạt trên bản hiện tại.
- Phép đo tải đầu tiên có thể bỏ sót phản hồi chậm. Kết quả của nó đã bị hủy và đo lại.

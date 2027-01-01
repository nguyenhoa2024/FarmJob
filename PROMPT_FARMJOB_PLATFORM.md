# FarmJob V2 — Prompt triển khai và nghiệm thu cho Claude, Codex và Gemini

> **Phạm vi đã đổi.** [docs/SCOPE.md](docs/SCOPE.md) là phạm vi hiện hành. Các phần về FarmKit, tài khoản, Page, job, farm log, LIVE/DIE và adapter bên ngoài dưới đây không còn hiệu lực.

**Ubuntu** — Dùng duy nhất `/home/hoanguyen/QuanLyPort/FarmJob` làm gốc dự án và dữ liệu local. Đọc [quy ước lưu trữ](docs/UBUNTU.md) trước khi ghi. Dữ liệu bền vững ở .farmjob/ của gốc chính. Dữ liệu thử theo phiên ở .farmjob-tmp/. Không tự dọn dữ liệu bền vững.

**Bắt buộc đọc [AGENTS.md](AGENTS.md) trước khi bắt đầu hoặc tiếp quản.** Tự tiếp tục từng mốc trong phạm vi được giao. Chỉ nghiệm thu khi đủ bằng chứng kỹ thuật và đã xác minh không còn tệp tạm của phiên. Cấm dọn dự án khác.

## Bắt đầu trong một phiên mới

1. Đọc [trạng thái và thứ tự ưu tiên](docs/PROJECT_STATE.md), [lộ trình](docs/ROADMAP.md) và [quy trình Ubuntu](docs/OPERATIONS.md). Đối chiếu với Git, ticket và lần CI gần nhất. Chỉ đọc phần nguồn liên quan tới ticket. Khi đổi phiên, dùng checkpoint thay cho toàn bộ lịch sử chat.
2. Áp dụng [hướng dẫn theo nhiệm vụ](AGENTS.md#quy-trình-theo-nhiệm-vụ). Mỗi AI giữ tối đa một ticket triển khai tại một thời điểm. Không để hai AI cùng làm một bản sửa. Sau khi bàn giao review, nhận việc độc lập tiếp theo.
3. Các ngưỡng trong V2 là mục tiêu ban đầu. Chỉ công bố số liệu đo được. Bộ điều phối, giám sát, tự khởi động và CI mô tả dưới đây là yêu cầu triển khai, chưa được kích hoạt bằng tài liệu.

## Lệnh khởi động chung cho Claude, Codex và Gemini

Bạn là một trong ba AI của FarmJob. Đọc toàn bộ file này và hướng dẫn của repo trước khi làm. Xác định vai trò của mình, kiểm tra GitHub Issues, PR đang mở, nhánh và commit mới nhất. Tìm việc đang dở cần tiếp quản trước khi tạo việc mới. Chỉ báo cáo AI nào đang hoạt động khi có bằng chứng. Nếu không gọi được AI khác, ghi yêu cầu review và tiếp tục phần độc lập trong phạm vi được giao.

### Phân công mặc định

| AI | Việc chính | Review chéo | Người thay khi vắng |
|---|---|---|---|
| Claude | Điều phối, chốt hợp đồng API, quyền truy cập, tích hợp và review cuối | Backend, migration và đồng bộ của Codex | Codex |
| Codex | Backend, database, client đồng bộ iOS, kiểm thử hợp đồng và tải | Luồng dữ liệu, realtime và kiểm thử UI của Gemini | Gemini |
| Gemini | Dashboard VI/EN, responsive, trạng thái lỗi, kiểm thử đầu cuối | Hợp đồng API của Claude từ góc nhìn client | Claude |

Vai trò có thể thay đổi theo năng lực, quyền truy cập và quota thực tế. Người thay nhận phần ưu tiên cao nhất còn dở. Nếu thiếu công cụ build iOS, làm phần kiểm thử hợp đồng và ghi rõ phần còn cần chạy trên máy thật. Người điều phối quản lý thứ tự tích hợp, không bắt buộc tham gia mọi thay đổi.

### Đợt đầu tiên

| ID | Chủ trì | Đầu ra và điều kiện nghiệm thu | Phụ thuộc |
|---|---|---|---|
| FJ-01 | Claude | Báo cáo hiện trạng, phần chưa xác minh, OpenAPI và mẫu dữ liệu giả cho thiết bị, sự kiện, ACK và lỗi quyền | Khảo sát repo |
| FJ-02 | Codex | Migration và API nhận sự kiện. Gửi lại cùng ID sau mất ACK chỉ tăng bộ đếm một lần | FJ-01 |
| FJ-03 | Gemini | Màn hình thiết bị và log dùng fixture chung. Có trạng thái trống, lỗi, mất kết nối và khôi phục trên PC/mobile | FJ-01 |
| FJ-04 | Codex | Client đồng bộ tách biệt, kiểm thử mất mạng và reconnect. Ghi rõ phiên bản đã chạy thử | FJ-01, kiểm tra tích hợp cần FJ-02 |
| FJ-05 | Gemini | Đối soát số sự kiện từ client tới database và dashboard, thử reconnect, thu hồi quyền, lưu bằng chứng | FJ-02 đến FJ-04 |
| FJ-06 | Claude | Tổng hợp review, phân loại lỗi, xác nhận bản sửa và lập danh sách phần chưa nghiệm thu | FJ-05 |

Trong lúc chờ FJ-01, Codex khảo sát vòng đời iOS và khả năng chạy test, Gemini lập ma trận màn hình và tình huống UI. Sau khi thống nhất hợp đồng, triển khai song song các phần độc lập. Các phase sau tiếp tục chia ticket theo cấu trúc trên. Ưu tiên lỗi mất dữ liệu, sai quyền và lỗi chặn tích hợp trước tối ưu giao diện.

### Cách phối hợp qua GitHub

1. Dùng một Issue cho mỗi ID khi có quyền. Tìm theo ID trước khi tạo. Nếu Issues không khả dụng, dùng một file theo mẫu bên dưới tại docs/tasks/<ID>.md trên nhánh phối hợp chung. Chọn một nơi làm bản ghi chính và liên kết từ PR.
2. Chỉ nhận việc theo quy tắc khóa trong [quy trình Ubuntu](docs/OPERATIONS.md). Issue lưu tiến độ. Việc ghi bình luận rồi đọc lại không bảo đảm độc quyền. Khi chưa có bộ khóa, chỉ một điều phối viên phân công từng ID trên danh sách chung.
3. Dùng nhánh riêng theo mẫu task/FJ-02-codex và worktree riêng nếu dùng chung máy. Mỗi file dùng chung có một người sửa tại một thời điểm. Đề xuất thay đổi schema qua người phụ trách hợp đồng, cập nhật fixture và test tương thích cùng đợt.
4. Mỗi mốc chạy được, lưu commit nhỏ và cập nhật checkpoint. Khi được phép push, đưa nhánh công việc lên GitHub để máy khác tiếp quản. Không force-push, ghi đè thay đổi dở hoặc commit dữ liệu thật. Không tự merge main, phát hành TIPA hay restart production.

### Khi hết quota tuần, giới hạn tạm thời hoặc mất phiên

- Khi nhận việc, đặt hạn giữ việc mặc định 60 phút. Gia hạn khi cập nhật tiến độ, mặc định mỗi 15 phút trong lúc hoạt động. Với test dài, ghi run ID và thời hạn dự kiến trước khi chạy. Hạn này dùng để phối hợp, độc lập với hạn mức nhà cung cấp.
- Khi thấy cảnh báo sắp hết quota, ưu tiên lưu checkpoint trước tác vụ dài. Khi bị giới hạn, ghi HANDOFF và thời điểm reset nếu công cụ có thông báo, nếu chưa biết ghi UNKNOWN. Không suy đoán lịch reset, không đổi tài khoản để né giới hạn.
- Nếu AI ngắt đột ngột, AI còn hoạt động kiểm tra Issue, PR, commit, CI và worktree có thể truy cập. Khi có HANDOFF rõ ràng, tiếp quản ngay. Nếu chỉ im lặng, chờ hết hạn giữ việc và kiểm tra không có cập nhật mới trước khi nhận. Trong lúc chờ, xử lý ticket khác.
- Người tiếp quản lấy quyền sở hữu mới theo quy trình khóa, xác minh mã phiên và thế hệ khóa, tạo nhánh kế tiếp từ SHA đã chia sẻ, chạy lại test gần nhất rồi tiếp tục bước còn thiếu. Nếu commit chỉ nằm trên máy không truy cập được, ghi rõ phần chưa lấy được. Khi AI cũ quay lại, đọc trạng thái mới trước khi sửa, bàn giao diff còn sót cho chủ hiện tại.
- Còn hai AI thì một người triển khai và người kia review. Nếu cả hai đã sửa cùng phần, chờ người độc lập kiểm tra. Còn một AI thì tiếp tục code, test và tự kiểm tra diff, đánh dấu WAITING_REVIEW. Khi cả ba hết quota, tiếp tục từ checkpoint khi một phiên khả dụng trở lại. Prompt không tự khởi chạy phiên khác.
- Nếu thiếu quyền, dữ liệu hoặc thiết bị, ghi BLOCKED kèm điều kiện mở khóa, chuyển sang phần độc lập. Không coi mock là bằng chứng tích hợp thật.

### Mẫu checkpoint bắt buộc

```text
ID / trạng thái / ưu tiên:
Người làm / reviewer / người thay / session_id / generation:
Cập nhật UTC / giữ việc đến UTC / quota reset nếu biết:
Repo / nhánh / base SHA / SHA mới nhất đã chia sẻ / PR:
File đang sửa / thay đổi chưa push:
Đã xong / tiêu chí còn thiếu:
Lệnh test / kết quả / môi trường / link CI:
Lỗi tái hiện / phụ thuộc / quyền còn thiếu:
Dọn tệp tạm (đã tạo / đã dọn / còn lại / trạng thái):
Bước tiếp theo cụ thể:
```

### Review và sửa lỗi

- Tác giả tự kiểm tra diff, chạy test liên quan và gửi SHA cần review. Reviewer đọc diff so với base, kiểm tra tiêu chí nghiệm thu và chạy lại tình huống quan trọng. Ghi mức độ, file và dòng, cách tái hiện, kết quả mong đợi và thực tế.
- P0 gồm lộ dữ liệu, sai quyền hoặc mất dữ liệu. P1 gồm sai chức năng chính, ghi trùng hoặc mất đồng bộ. P2 gồm lỗi nhỏ có thể theo dõi riêng. P0 và P1 chặn nghiệm thu. Tác giả hoặc người tiếp quản sửa, thêm regression test rồi yêu cầu review lại trên SHA mới.
- Claude tổng hợp kết quả cuối khi khả dụng. Nếu Claude trực tiếp sửa code, AI độc lập phải review phần đó. Khi Claude vắng, reviewer độc lập còn lại có thể chốt. Không tự phê duyệt, không ghi tên AI chưa thực sự review.
- Chỉ ghi DONE khi đủ bằng chứng theo tiêu chí ticket, có review độc lập cho bản cuối và không còn P0/P1, dọn dẹp đạt CLEAN. Báo cáo riêng PASS, FAIL, NOT_RUN, MOCK_ONLY, BLOCKED và WAITING_REVIEW. Nêu commit, PR, giới hạn kiểm thử và việc tiếp theo.

## Tích hợp FarmKit hiện có

Giữ ứng dụng iOS hiện tại. Ưu tiên hoàn thành một luồng có thể kiểm chứng từ thiết bị thử nghiệm tới dashboard trước khi mở rộng. Phạm vi đồng bộ gồm thông tin thiết bị, UID và Page được phép quản lý, trạng thái cấp quyền và sự kiện vận hành đã lọc. Chỉ áp dụng điều phối bên dưới cho tác vụ nội bộ như đồng bộ cấu hình và tổng hợp báo cáo. Với hai dịch vụ bên ngoài, chỉ đọc trạng thái qua API được phép. Không tự động tạo tương tác hay chuyển phiên Facebook giữa các thiết bị.

### Mốc đối chiếu trước khi viết code

- [main.m](https://github.com/nguyenhoa2024/AddCookieFb_App/blob/main/farmkit/main.m) là mã Objective-C. Đã thấy NSURLSession và applicationDidBecomeActive. Kiểm tra lại vòng đời và luồng gửi sự kiện ở commit đang dùng. Tách mô-đun đồng bộ khỏi giao diện, tránh chặn main thread. Không đưa cổng loopback 9090 ra LAN hoặc Internet.
- [control](https://github.com/nguyenhoa2024/AddCookieFb_App/blob/main/farmkit/control) ghi 1.0.15. Đối chiếu com.hoaqn.fbfarmkit với CFBundleIdentifier trong bản cài. Đọc CFBundleShortVersionString và CFBundleVersion riêng, giữ dưới dạng chuỗi.
- [CI](https://github.com/nguyenhoa2024/AddCookieFb_App/blob/main/.github/workflows/farmkit.yml) chạy thủ công hoặc khi push thay đổi đúng đường dẫn. Workflow dùng số run để tạo phiên bản, bắt buộc đóng gói TIPA và cho phép bước DEB thất bại. [Tag farmkit](https://github.com/nguyenhoa2024/AddCookieFb_App/releases/tag/farmkit) có thể được cập nhật. Ghi lại SHA nguồn, run ID, tên và SHA-256 từng gói thực sự dùng để test. Không suy ra version thiết bị từ tag.
- FarmJob chứa đặc tả. Nếu thiếu source ứng dụng hoặc tài liệu API trong môi trường triển khai, ghi rõ phần chưa xác minh và dùng fixture tổng hợp. Không tự đẩy thay đổi sang repo ứng dụng hoặc phát hành bản mới.

### Hợp đồng đồng bộ đề xuất

Dùng /api/v1 cho API mới. Nếu phát hiện route cũ đã triển khai, giữ tương thích và thêm contract test trước khi đưa alias vào sử dụng. Xem [kiến trúc](docs/ARCHITECTURE.md) và [điều kiện nghiệm thu](docs/ACCEPTANCE.md).

1. Thiết bị tạo ID cài đặt ngẫu nhiên. Ghép nối bằng mã một lần có hạn, chờ duyệt, lưu khóa riêng của FarmJob trong Keychain. Server xác định thiết bị từ danh tính đã xác thực, kiểm tra quyền trên từng UID và Page. Thu hồi máy phải chặn cả kết nối đang mở.
2. Gửi HTTPS từ iOS lên server. Dashboard nhận SSE hoặc WebSocket từ server. Khi iOS tạm ngưng ứng dụng, hiển thị thời điểm liên lạc cuối và trạng thái STALE. Không suy ra tài khoản DIE từ việc thiếu heartbeat. Khi trở lại foreground, gửi lại phần chưa xác nhận.
3. Đề xuất POST /api/v1/events/batch. Ví dụ một lô thử nghiệm dùng dữ liệu giả.

```json
{
  "schema_version": 1,
  "events": [
    {
      "event_id": "61c14eda-32d9-44de-b668-c9e55207c14a",
      "type": "sync.completed",
      "occurred_at": "2027-01-02T01:00:00Z",
      "sequence": 42,
      "account_uid": "10000000000000001",
      "page_uid": "20000000000000002",
      "duration_ms": 185
    }
  ]
}
```

4. Lưu UID dạng chuỗi để tránh mất chữ số. Tách occurred_at và received_at theo UTC. Ràng buộc duy nhất trên (device_id, event_id). Trong một giao dịch, ghi sự kiện và cập nhật thống kê đúng một lần. Chỉ xác nhận sau commit. Phản hồi từng ID theo accepted, duplicate, retryable hoặc rejected kèm mã lỗi an toàn. Nếu cùng ID khác nội dung, báo xung đột.
5. Trên máy, lưu hàng đợi bền vững có giới hạn dung lượng và tuổi dữ liệu. Xóa phần đã accepted hoặc duplicate. Cách ly rejected để xử lý. Khi mất ACK, gửi lại nguyên ID. Với 429 tuân thủ Retry-After, với lỗi mạng dùng backoff có jitter và giới hạn lần thử. Dừng gửi khi mất quyền. Đếm riêng dữ liệu bị loại khi đầy đĩa.
6. GET /api/v1/sync/changes?cursor=… trả thay đổi, bản ghi đã xóa và next_cursor theo phạm vi máy. Chỉ lưu cursor sau khi áp dụng thành công. Server quyết định quyền và phân công, thiết bị báo quan sát. Bản ghi cũ đến muộn chỉ thêm lịch sử. Trả 409 khi phiên bản cấu hình xung đột. Có phương án tải lại snapshot khi cursor hết hạn.
7. Lọc trường ngay trên thiết bị trước khi ghi hàng đợi. Server từ chối trường ngoài schema. Không chuyển tiếp log thô, nội dung request, phản hồi của bên thứ ba hay ảnh màn hình. Chỉ dùng mã lỗi và mẫu thông báo đã duyệt.

### Nguồn mở tham khảo và kiểm chứng hiệu năng

- [OpenTelemetry Collector exporterhelper](https://github.com/open-telemetry/opentelemetry-collector/blob/main/exporter/exporterhelper/README.md) minh họa hàng đợi có giới hạn, gửi theo lô và retry. Đo độ sâu hàng đợi, tuổi sự kiện cũ nhất và số lần từ chối trước khi điều chỉnh kích thước lô.
- [Sentry Cocoa](https://github.com/getsentry/sentry-cocoa) là nguồn tham khảo cho chẩn đoán lỗi iOS. Tách báo cáo crash khỏi log nghiệp vụ. Kiểm tra tương thích Objective-C, Theos, iOS và giấy phép trước khi thêm thư viện. Mặc định không gửi dữ liệu cho dịch vụ ngoài.
- Đo trên staging với dữ liệu giả ở 15, 50 và 100 máy mô phỏng, mỗi máy gửi một sự kiện mỗi 5 giây trong 15 phút. Sau đó mô phỏng mất mạng 5 phút rồi kết nối lại đồng thời. Ghi cấu hình máy chủ, p50/p95/p99 thời gian ACK, độ trễ lên UI, CPU, RAM, truy vấn chậm và thời gian xử lý hết tồn đọng. So sánh cùng tải trước và sau tối ưu. Đây là kịch bản thử, chưa phải năng lực đã đo.
- Thử mất ACK sau commit, khởi động lại server, gửi sai thứ tự, lô có một phần tử sai, thu hồi máy, hai máy khác quyền và nâng schema. Đối soát số ID hợp lệ duy nhất với DB và dashboard. Yêu cầu không đếm trùng, không mất sự kiện đã xác nhận, không lộ dữ liệu giữa các máy. Báo riêng kết quả giả lập và iPhone thật.

## Vai trò

Bạn là đội ngũ kỹ sư chịu trách nhiệm phân tích, thiết kế và triển khai hệ thống **FarmJob Central Platform** để đồng bộ website với TIPA đang chạy trên các thiết bị iOS.

Hệ thống hiện có các nguồn job như:

- `traodoituongtac`
- `nhiemvucheo`
- Các server job khác sẽ tích hợp qua adapter trong tương lai

Mục tiêu là tạo một nền tảng trung tâm để quản lý thiết bị, account UID, Page UID, trạng thái cấp quyền, job, log farm, trạng thái LIVE/DIE và thống kê realtime.

---

## Nguyên tắc bắt buộc

1. Khảo sát toàn bộ repository, server, API, database và luồng TIPA trước khi code.
2. Không phá hoặc thay đổi logic/API cũ đang hoạt động.
3. Tích hợp server cũ thông qua adapter, không rải logic riêng vào controller.
4. Chỉ dùng cho account, Page, thiết bị và dữ liệu mà người vận hành có quyền quản lý.
5. Không bypass checkpoint, 2FA, captcha, rate limit, giới hạn nền tảng hoặc cơ chế bảo mật.
6. Không xây dựng chức năng spam, chiếm quyền, đánh cắp credential hoặc thao tác trái phép.
7. Bảo vệ bí mật đăng nhập FarmJob bằng kho khóa phù hợp. Không lưu phiên Facebook. Không ghi bí mật vào log.
8. Không hard-code secret trong source, frontend hoặc Git.
9. Mọi thao tác nhạy cảm phải có RBAC và audit log.
10. Không tự merge production, restart production hoặc xóa dữ liệu nếu chưa có yêu cầu rõ ràng.
11. Nếu chưa có quyền/API thật, hãy tạo interface, mock adapter và test trước; không bỏ qua chức năng.
12. Mọi thay đổi phải có test, commit rõ ràng và báo cáo file/commit/kết quả.

---

## Phase 1 — Khảo sát hiện trạng

Trước khi triển khai, hãy kiểm tra:

- Cấu trúc repository.
- Các service và port đang chạy.
- API của `traodoituongtac`.
- API của `nhiemvucheo`.
- Database và schema hiện có.
- Cách TIPA đăng ký thiết bị.
- Cách TIPA nhận job và báo kết quả.
- Định dạng UID, Page UID và metadata cấp quyền được phép.
- Cơ chế retry, timeout, rate limit.
- Log hiện tại.
- Các API có nguy cơ làm lộ credential.
- Các chức năng đã có và chức năng còn thiếu.

Tạo báo cáo trước khi code:

- System map.
- API inventory.
- Database inventory.
- Job flow.
- Data flow giữa TIPA và server.
- Security risk report.
- Kế hoạch triển khai theo phase.
- Danh sách thông tin còn thiếu hoặc cần quyền truy cập.

Không được code mù hoặc tự giả định API chưa kiểm tra.

---

## Phase 2 — Kiến trúc hệ thống

Thiết kế theo mô hình:

```
TIPA iOS devices
        |
        | HTTPS + WebSocket/SSE
        v
FarmJob Central API
        |
        +-- Account/Page service
        +-- Authorization Status
        +-- Job Orchestrator
        +-- Live/Die Check service
        +-- Farm Log service
        +-- Adapter: traodoituongtac
        +-- Adapter: nhiemvucheo
        +-- Statistics/Alert service
        |
        v
Database + Queue + Cache
```

Các thành phần:

### A. Central API

- Authentication.
- User/role management.
- Device management.
- Account management.
- Page management.
- Authorization Status.
- Job orchestration.
- UID status checking.
- Farm logs.
- Realtime events.
- Statistics.
- Alerts.
- Audit logs.

### B. TIPA iOS Client

TIPA cần hỗ trợ:

- Register/approve/revoke device.
- Gửi device ID, iOS version, TIPA version và app build.
- Heartbeat.
- Đồng bộ account được cấp.
- Đồng bộ UID account chính.
- Đồng bộ Page UID.
- Nhận job.
- Báo `started/running/success/failed/skipped`.
- Gửi farm log.
- Retry khi mất mạng.
- Gửi lại event chưa đồng bộ.
- Nhận cấu hình timeout, retry và tốc độ từ server.
- Không ghi cookie/token vào log, screenshot hoặc crash report.
- Không gửi credential qua URL hoặc query string.

### C. Adapter layer

Tạo interface thống nhất:

- `healthCheck()`
- `getJobs()`
- `claimJob()`
- `startJob()`
- `reportJob()`
- `cancelJob()`
- `syncAccount()`
- `syncPage()`
- `getJobStatus()`

Tạo adapter riêng:

- `TraoDoiTuongTacAdapter`
- `NhiemVuCheoAdapter`

Chỉ bật phương thức được tài liệu và quyền của từng nguồn cho phép. Với nguồn chỉ đọc, các phương thức ghi trả UNSUPPORTED và không gửi request.

Mỗi adapter phải có:

- Schema mapping.
- Timeout.
- Retry policy.
- Error mapping.
- Health check.
- Contract test.
- Log đã redact.

---

## Phase 3 — Database

Tạo migration cho tối thiểu các bảng:

- `users`
- `roles`
- `permissions`
- `devices`
- `accounts`
- `pages`
- `authorization_status`
- `servers`
- `jobs`
- `job_attempts`
- `farm_logs`
- `uid_checks`
- `account_page_links`
- `device_account_assignments`
- `alerts`
- `audit_logs`
- `sync_cursors`
- `system_settings`

Yêu cầu:

- Foreign key đầy đủ.
- Unique constraint chống trùng UID.
- Index cho UID, status, device ID, job ID và timestamp.
- Soft delete với dữ liệu quan trọng.
- Migration chạy được trên database trống.
- Seed demo tách biệt production.
- Có backup và restore.
- Không lưu plaintext credential.

---

## Phase 4 — Account Management

Các trường chính:

- account ID nội bộ.
- UID account.
- username/nickname nếu có.
- loại tài khoản.
- trạng thái: `LIVE`, `DIE`, `CHECKPOINT`, `LOCKED`, `UNKNOWN`, `DISABLED`.
- device hiện tại.
- server job hiện tại.
- Trạng thái cấp quyền, nguồn xác nhận và hạn dùng nếu có.
- lần kiểm tra cuối.
- ghi chú.
- created/updated time.

Chức năng:

- Thêm, sửa, xóa mềm.
- Import CSV/TXT/JSON.
- Export theo quyền.
- Gán account cho device.
- Gán account cho server.
- Lọc LIVE/DIE/UNKNOWN.
- Phát hiện UID trùng.
- Lịch sử thay đổi.
- Chỉ hiển thị metadata theo Phase 6. Xác nhận trước khi thu hồi quyền FarmJob.

API tối thiểu:

- `GET /api/v1/accounts`
- `POST /api/v1/accounts`
- `PATCH /api/v1/accounts/:id`
- `DELETE /api/v1/accounts/:id`
- `POST /api/v1/accounts/import`
- `GET /api/v1/accounts/export`
- `POST /api/v1/accounts/:id/sync`

---

## Phase 5 — Page Management

Quản lý:

- Page UID.
- Page name.
- Page status.
- Account quản lý Page.
- Trạng thái cấp quyền Page.
- Last check.
- Job liên quan.
- Ghi chú.
- Lịch sử đồng bộ.

Yêu cầu:

- Một account có thể quản lý nhiều Page.
- Có thể đổi account quản lý Page.
- Phát hiện Page UID trùng.
- Phân biệt lỗi mất quyền, lỗi mạng và Page không tồn tại.
- Không thực hiện thao tác vượt quyền.

API:

- `GET /api/v1/pages`
- `POST /api/v1/pages`
- `PATCH /api/v1/pages/:id`
- `POST /api/v1/pages/:id/check`
- `POST /api/v1/pages/:id/sync`

---

## Phase 6 — Trạng thái cấp quyền

Chỉ đồng bộ trạng thái VALID, EXPIRED, REVOKED hoặc UNKNOWN, thời điểm kiểm tra và hạn dùng nếu nguồn hợp lệ cung cấp. Không thu thập, nhập, xuất, lưu hay phân phối cookie hoặc token Facebook. Khi hết hạn, hướng dẫn chủ tài khoản cấp quyền lại qua luồng chính thức. Tách thông tin đăng nhập FarmJob khỏi thông tin bên thứ ba.

- GET /api/v1/accounts/:id/authorization-status chỉ trả metadata theo quyền.
- POST /api/v1/devices/:id/revoke thu hồi quyền truy cập FarmJob của thiết bị và ghi audit log.
- Kiểm thử bằng chuỗi giả đánh dấu. Xác nhận chuỗi không có trong DB, hàng đợi, bản xuất, log proxy, báo cáo lỗi hoặc dashboard.

---

## Phase 7 — Live/Die Check

Chỉ kết luận DIE khi nguồn có thẩm quyền xác nhận rõ ràng. Kết quả không tìm thấy, thiếu quyền, token hết hạn hoặc lỗi mạng đều không đủ căn cứ. Lưu kết quả lần thử riêng với trạng thái đã xác minh gần nhất và hiển thị tuổi dữ liệu.

Trạng thái chuẩn:

- `LIVE`
- `DIE`
- `UNKNOWN`
- `CHECKPOINT`
- `LOCKED`
- `RATE_LIMITED`
- `NO_INTERNET`
- `INVALID_UID`
- `PERMISSION_DENIED`

Yêu cầu:

- Single check.
- Batch check.
- Queue kiểm tra nền.
- Giới hạn concurrency.
- Timeout.
- Retry có exponential backoff.
- Không retry vô hạn.
- Cache có TTL.
- Lưu HTTP code, provider code, error code và timestamp.
- Phân biệt die thật với lỗi mạng, rate limit và permission error.
- Không ghi credential vào log.

API:

- `POST /api/v1/accounts/check`
- `POST /api/v1/accounts/check-batch`
- `GET /api/v1/accounts/:id/status`
- `GET /api/v1/accounts/check-history`
- `GET /api/v1/accounts/export?status=LIVE`

---

## Phase 8 — Job Orchestrator

Chỉ áp dụng cho tác vụ nội bộ. Ánh xạ started và running sang RUNNING, success sang SUCCESS, failed sang FAILED, skipped sang SKIPPED. Không cho sự kiện đến muộn mở lại trạng thái cuối. Tách số lần thử khỏi kết quả cuối cùng.

Vòng đời job:

- `CREATED`
- `QUEUED`
- `CLAIMED`
- `RUNNING`
- `SUCCESS`
- `FAILED`
- `RETRYING`
- `SKIPPED` (bỏ qua có mã lý do, không tính thành công và không tự thử lại)
- `CANCELLED`
- `EXPIRED`

Mỗi job có:

- job ID.
- source server.
- loại job.
- account UID.
- Page UID nếu có.
- device ID.
- payload đã validate schema.
- idempotency key.
- thời gian tạo/nhận/bắt đầu/kết thúc.
- retry count.
- result code.
- error code.
- error message đã redact.

Bắt buộc:

- Lock/lease chống chạy trùng.
- Không cấp một job cho nhiều device.
- Timeout job.
- Retry policy.
- Dead-letter queue.
- Pause/resume.
- Cancel an toàn.
- Offline recovery.
- Reconcile job sau khi TIPA reconnect.
- Realtime job status.

API:

- `GET /api/v1/jobs`
- `POST /api/v1/jobs`
- `POST /api/v1/jobs/:id/claim`
- `POST /api/v1/jobs/:id/start`
- `POST /api/v1/jobs/:id/report`
- `POST /api/v1/jobs/:id/cancel`
- `POST /api/v1/jobs/:id/retry`

---

## Phase 9 — Farm Logs

Mỗi log gồm:

- log ID.
- device ID.
- account ID.
- account UID.
- Page UID.
- job ID.
- action.
- status.
- started/completed time.
- duration.
- result code.
- error code.
- message đã redact.
- app version.
- server version.
- network status.

Giao diện log:

- Lọc ngày.
- Lọc device.
- Lọc UID.
- Lọc Page.
- Lọc job.
- Lọc server.
- Lọc trạng thái.
- Tìm kiếm realtime.
- Xem chi tiết phiên farm.
- Export CSV/JSON.
- Không sửa log gốc.
- Retention policy.

API:

- `GET /api/v1/farm-logs`
- `GET /api/v1/farm-logs/:id`
- `GET /api/v1/farm-logs/export`

---

## Phase 10 — Device Management

Các trường:

- device ID.
- device name.
- iOS version.
- TIPA version.
- app build.
- IP gần nhất.
- last heartbeat.
- online/offline.
- account đang chạy.
- job đang chạy.
- lỗi gần nhất.
- phiên bản bắt buộc cập nhật.

Chức năng:

- Register device.
- Approve/revoke device.
- Gán account.
- Đồng bộ config.
- Theo dõi heartbeat.
- Xem job đang chạy.
- Gửi lệnh sync.
- Pause/resume.
- Thu hồi quyền.
- Không tự ý xóa dữ liệu trên thiết bị.

API:

- `POST /api/v1/devices/register`
- `GET /api/v1/devices`
- `POST /api/v1/devices/:id/approve`
- `POST /api/v1/devices/:id/revoke`
- `POST /api/v1/devices/:id/heartbeat`
- `POST /api/v1/devices/:id/sync`

---

## Phase 11 — Website Dashboard

Menu:

1. Overview
2. Devices
3. Accounts
4. Pages
5. Authorization Status
6. Jobs
7. Live/Die Check
8. Farm Logs
9. Servers
10. Statistics
11. Alerts
12. Audit Logs
13. Settings

Dashboard hiển thị:

- Tổng account.
- LIVE/DIE/UNKNOWN.
- Tổng Page.
- Device online/offline.
- Job đang chạy.
- Job thành công/thất bại.
- Success rate.
- Lỗi theo server.
- Biểu đồ theo giờ/ngày.
- Quyền sắp hết hạn.
- Device mất heartbeat.
- Rate limit alert.
- Server health.

UI/UX:

- Responsive PC/tablet/mobile.
- Dark/light mode.
- Tiếng Việt/tiếng Anh.
- Bảng có phân trang.
- Bộ lọc lưu được.
- Modal xác nhận thao tác nguy hiểm.
- Toast lỗi/thành công.
- WebSocket hoặc SSE.
- Không reload toàn trang khi realtime update.
- Chỉ hiển thị trạng thái và thời hạn cấp quyền.

---

## Phase 12 — Bảo mật và vận hành

Áp dụng:

- JWT hoặc session an toàn.
- Refresh token rotation.
- RBAC: `admin`, `operator`, `viewer`, `device`.
- Rate limit.
- CORS allowlist.
- CSRF protection nếu dùng cookie session.
- Request schema validation.
- Request ID.
- Idempotency.
- HTTPS production.
- Environment secrets.
- SQL injection protection.
- XSS protection.
- SSRF protection.
- File upload validation.
- Audit log.
- Database backup mã hóa.
- Không trả stack trace production.
- Health/readiness/liveness endpoint.
- Alert khi server/device/job lỗi.
- Không commit `.env`, token, cookie, password hoặc private key.

---

## Phase 13 — Test bắt buộc

Phải viết và chạy:

- Unit test.
- Integration test.
- API contract test.
- Adapter test cho `traodoituongtac`.
- Adapter test cho `nhiemvucheo`.
- TIPA sync test.
- Credential redaction test.
- Authentication/RBAC test.
- Job locking test.
- Retry/timeout test.
- Offline sync test.
- Live/Die classification test.
- WebSocket/SSE test.
- Migration test.
- Security regression test.

Không được báo hoàn thành chỉ vì frontend build thành công. Phải chứng minh:

- TIPA kết nối backend.
- Account đồng bộ được.
- Page UID đồng bộ được.
- Job nhận và báo kết quả được.
- Farm log hiển thị trên website.
- UID check trả trạng thái đúng.
- Device offline/online cập nhật đúng.
- Hai adapter đọc trạng thái được kiểm chứng trên nguồn được phép. Nếu chỉ có fixture, ghi MOCK_ONLY.
- Token/cookie không xuất hiện trong log.
- Job không chạy trùng.

---

## Phase 14 — Triển khai

Tạo đầy đủ:

- `.env.example`
- `Dockerfile`
- `docker-compose.yml`
- Database migrations.
- Seed demo.
- Systemd service nếu chạy Ubuntu.
- Reverse proxy config.
- Health check.
- Backup/restore script.
- Monitoring.
- OpenAPI/Swagger.
- README tiếng Việt.
- Hướng dẫn cài TIPA client.
- Hướng dẫn đăng ký device.
- Hướng dẫn rollback.
- Security report.
- Test report.

---

## Quy trình làm việc bắt buộc

Theo dõi các mốc dưới đây theo thứ tự phụ thuộc. Viết test cùng từng thay đổi và chạy song song các việc đã đủ đầu vào.

1. Khảo sát source và hệ thống hiện tại.
2. Xuất báo cáo hiện trạng.
3. Chốt data model và API contract.
4. Tạo migration.
5. Làm backend core.
6. Làm adapter server cũ.
7. Làm TIPA sync client.
8. Làm job orchestrator.
9. Làm live/die checker.
10. Làm farm logs.
11. Làm dashboard.
12. Viết test.
13. Chạy integration test.
14. Kiểm tra bảo mật.
15. Sửa toàn bộ lỗi.
16. Commit và báo cáo.

Mỗi giai đoạn phải báo:

- Đã làm gì.
- File nào thay đổi.
- API nào thêm.
- Test nào đã chạy.
- Pass/fail.
- Blocker còn lại.
- Quyền hoặc thông tin cần bổ sung.

Kết quả cuối cùng phải bàn giao:

- Backend source.
- Frontend source.
- TIPA sync module.
- Database migrations.
- Adapter `traodoituongtac`.
- Adapter `nhiemvucheo`.
- OpenAPI documentation.
- Test report.
- Security report.
- Deployment guide.
- Backup/restore guide.
- Danh sách endpoint.
- Danh sách biến môi trường.
- Commit hash.

Bắt đầu bằng việc khảo sát repository và xuất báo cáo hiện trạng. Không được bỏ qua bước kiểm tra API, database, quyền truy cập và luồng đồng bộ thực tế.

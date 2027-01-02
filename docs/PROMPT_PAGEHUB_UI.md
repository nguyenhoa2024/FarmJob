# PageHub — Dựng lại giao diện quản lý Page dạng bảng toàn màn hình

Hãy triển khai trực tiếp trên source FarmJob ở nhánh feat/device-console, trong /home/hoanguyen/QuanLyPort/FarmJob. Đọc docs/SCOPE.md, docs/UBUNTU.md và docs/API_CONTRACT.md trước khi sửa. Giữ dữ liệu hiện có, API tương thích, phân quyền, đường dẫn sâu và các tính năng đang hoạt động. Không khôi phục bộ prompt cũ. Không sửa XtouchPR hay các dự án khác.

## Màn hình đích

Mở Quản lý Page là thấy ngay bảng dữ liệu chiếm toàn bộ chiều ngang. Tham chiếu bố cục phần mềm quản lý desktop. Không cần ảnh bên ngoài để thực hiện đặc tả này.

1. Thanh đầu cao khoảng 54 px. Bên trái là logo lớp màu xanh và chữ PageHub. Menu ngang theo thứ tự Tài khoản, Quản lý Page, Thiết bị LAN, Nhật ký, Cấu hình. Tab hiện hành có chữ xanh và gạch chân. Bên phải là trạng thái kết nối có nguồn xác minh và avatar người dùng. Thay sidebar cố định trong frontend/src/components/Layout.tsx. Đưa các mục phụ vào menu con theo quyền, giữ đường dẫn tới các trang cũ. Nếu có liên kết Nhiệm Vụ Chéo, chỉ mở thủ công trong tab riêng, không truyền dữ liệu người dùng.
2. Thanh công cụ cao khoảng 58 px. Trái gồm bộ lọc Tất cả máy và ô Tìm UID, Page, IP… chiếm khoảng trống. Phải gồm + Thêm thiết bị màu xanh, Làm mới, Xuất CSV, Chọn cột. Nút thêm mở luồng ghép nối được cấp quyền hiện có. Không chèn thẻ thống kê hoặc biểu đồ phía trên bảng.
3. Bảng bắt đầu ngay sau thanh công cụ. Nền trắng, đường kẻ mảnh #D8E1ED, header xanh nhạt #E3EFFF, chữ #152238, màu chính #155EEF. Dùng phông hỗ trợ tiếng Việt, chữ 13–14 px, hàng 36–40 px. Căn thẳng số theo cột. Hàng chọn nền #DBEAFF, checkbox xanh. Mục tiêu tại 1774×887 nhìn thấy ít nhất 16 hàng khi đủ dữ liệu.
4. Thanh cuối cố định bên dưới vùng cuộn. Trái hiển thị Đã chọn N và Hiển thị A–B / T Page. Phải có phân trang, kích thước trang và trạng thái kết nối web với server. Phân biệt kết nối của trình duyệt với trạng thái từng iPhone.

## Thứ tự cột mặc định bắt buộc

| Cột | Rộng gợi ý | Nội dung |
|---|---:|---|
| Checkbox | 44 | Chọn từng dòng hoặc cả trang hiện tại |
| STT | 54 | Tính cả offset phân trang |
| iPhone | 120 | Tên máy, mở chi tiết nếu có quyền |
| IP LAN | 130 | IP đã đăng ký hoặc dấu gạch ngang |
| UID chính | 160 | Chuỗi nguyên vẹn, nút sao chép |
| Tên Page | 190 | Avatar tròn nhỏ và tên đậm, mở chi tiết bên phải |
| UID Page | 165 | Chuỗi nguyên vẹn, nút sao chép |
| Note1 | 140 | Ghi chú thứ nhất của Page |
| Note2 | 140 | Ghi chú thứ hai của Page |
| XXTouch | 125 | Trạng thái thực đã xác minh hoặc Chưa xác định |
| Đồng bộ | 115 | HH:mm:ss, xem ngày đầy đủ khi trỏ chuột |
| Nhật ký mới nhất | linh hoạt | Giờ và nội dung đã lọc, mở chi tiết khi bấm |

Giữ đúng chuỗi UID Page → Note1 → Note2 → XXTouch. Ví dụ một dòng minh họa dùng cho test UI gồm Nắng Coffee, Note1 “Chi nhánh 1”, Note2 “Hà Nội”. Không đưa dữ liệu minh họa vào production.

## Ghi chú và dữ liệu

- Kiểm tra frontend/src/screens/PagesScreen.tsx, kiểu dữ liệu, backend/src/routes/metadata.ts và storage trước khi sửa. UI đã tham chiếu note, note2, note3. Ánh xạ Note1 vào note, Note2 vào note2 sau khi xác minh hợp đồng. Giữ note3 trong dữ liệu và form chi tiết, ẩn khỏi bảng mặc định. Không tạo cột trùng hoặc đổi tên làm mất dữ liệu.
- Nhấp đúp hoặc Enter để sửa ô, chạm biểu tượng bút trên mobile. Enter lưu, Esc hủy. Giữ bản nhập khi lỗi, hiển thị lỗi tại ô, ngăn gửi lặp. Chỉ cập nhật trường được sửa. Khi dữ liệu đã đổi ở nơi khác, báo xung đột và cho đối chiếu. Realtime không ghi đè ô đang sửa.
- Cho phép tìm, lọc và sửa ghi chú hàng loạt theo quyền. Hiển thị số bản ghi sẽ đổi. Phân biệt giữ nguyên, đặt giá trị và xóa nội dung. Ghi audit. Đồng bộ Page không làm mất các ghi chú do người dùng nhập.
- Một dòng đại diện một Page. Khi có nhiều liên kết hợp lệ, hiển thị tên hoặc UID đầu cùng số còn lại và cho xem đầy đủ trong chi tiết. Không suy đoán thiết bị từ vị trí dòng hoặc IP. Không nhân đôi số Page khi nối bảng.
- Chỉ thể hiện XXTouch trực tuyến khi có nguồn trạng thái phù hợp. Nếu chỉ có heartbeat của module thiết bị thì ghi rõ Kết nối thiết bị. Không gán nhãn XXTouch cho heartbeat chung. Không giả lập trạng thái. Khi module bị tắt, bảng Page vẫn sử dụng được.
- Không thêm thực thi Lua từ xa, điều phối tương tác tự động, thu thập cookie hoặc token phiên. Không đưa bí mật vào bảng, CSV hoặc nhật ký.

## Tương tác và hiệu năng

- Cố định tiêu đề và cột chọn khi cuộn. Cho kéo rộng, ẩn hiện, khôi phục bố cục mặc định. Lưu tùy chọn riêng theo người dùng, phiên bản hóa cấu hình để Note1 và Note2 hiện đúng khi nâng cấp.
- Lọc, sắp xếp và phân trang phía server, tránh truy vấn riêng từng dòng. Debounce tìm kiếm, bỏ kết quả cũ đến muộn. Giữ bộ lọc khi mở và đóng chi tiết. Khi đổi tập lọc, xóa lựa chọn cũ và báo số dòng hiện chọn. Xuất CSV đúng quyền và phạm vi đã chọn.
- Cập nhật dòng thay đổi qua cơ chế realtime hiện có. Giữ vị trí cuộn, focus và lựa chọn. Có trạng thái tải, rỗng, mất kết nối, lỗi và thử lại.
- Trên màn hình hẹp cho cuộn ngang trong bảng, giữ cột nhận diện, đưa nút phụ vào menu. Không làm cả trang tràn ngang. Hỗ trợ VI/EN, sáng/tối, điều hướng bàn phím và nhãn trạng thái bằng chữ.

## Thực hiện và nghiệm thu

Gemini phụ trách layout và bảng. Codex kiểm tra API, lưu ghi chú, phân trang và dữ liệu liên kết. Claude đối chiếu yêu cầu, điều phối review độc lập và nghiệm thu. Nếu thiếu agent, tiếp tục phần khả thi và ghi đúng tình trạng review.

1. Chạy test hiện có trước và sau thay đổi. Thêm test E2E kiểm tra thứ tự cột, sửa riêng từng note, tải lại, hủy, lỗi lưu, xung đột, sửa hàng loạt, phân quyền, CSV và bảo toàn note3 sau đồng bộ.
2. Thử Page không có máy, nhiều máy, module thiết bị tắt, mất kết nối và cập nhật realtime trong lúc sửa. Kiểm tra UID dài không mất chữ số. Xác minh điều hướng cũ còn truy cập được.
3. Mở trình duyệt tại 1774×887, 1366×768, 768×1024 và 375×667. Chụp ảnh mẫu bảng, sửa note và mobile bằng dữ liệu giả. Lưu ảnh dưới .farmjob/reports/, không commit dữ liệu thật hay ảnh hàng loạt.
4. Chỉ dọn file tạm do phiên tạo. Báo file thay đổi, test PASS/FAIL/NOT_RUN, ảnh, URL staging nếu có và giới hạn còn lại. Không tự merge main, restart production hoặc thay đổi cấu hình toàn máy.

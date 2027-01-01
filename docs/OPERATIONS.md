# Điều phối trên Ubuntu

**Ubuntu** — Dùng duy nhất `/home/hoanguyen/QuanLyPort/FarmJob` làm gốc dự án và dữ liệu local. Đọc [quy ước lưu trữ](UBUNTU.md) trước khi ghi. Dữ liệu bền vững ở .farmjob/ của gốc chính. Dữ liệu thử theo phiên ở .farmjob-tmp/. Không tự dọn dữ liệu bền vững.

## Có thể áp dụng ngay

Khi chưa xác minh có bộ khóa hoạt động, dùng một người phân công duy nhất theo thứ tự Claude, Codex, Gemini. Chuyển vai bằng bàn giao rõ ràng trên bản ghi chung. Nếu không xác định được chủ hiện tại, chỉ làm ticket riêng đã giao hoặc kiểm tra chỉ đọc. Không tự chiếm việc chỉ vì mất heartbeat. Mỗi ticket dùng một nhánh và một worktree riêng. Cô lập thư mục build, cổng test và dữ liệu giả theo phiên. Không tự xóa worktree.

## Hợp đồng cho bộ điều phối cần triển khai

- Dùng một kho trạng thái giao dịch chung. Bảng khóa lưu ticket_id duy nhất, owner, session_id, generation, expires_at, last_seen và trạng thái. Khóa phạm vi file dùng chung trong cùng giao dịch. Issue phản ánh tiến độ. Nếu Issue lệch với kho khóa, dừng ghi và đối soát.
- Nhận task bằng cập nhật có điều kiện kiểm tra phiên bản trước và tình trạng sẵn sàng. Dùng giờ UTC của kho chung. Chỉ giao việc khi giao dịch thành công và trả về đúng một bản ghi. Mỗi lần chuyển chủ tăng generation. Gia hạn và kết thúc phải khớp cả session_id và generation còn hiệu lực.
- Bộ điều phối kiểm tra tín hiệu mỗi 60 giây, lưu checkpoint tối đa cách nhau 15 phút khi có tiến độ và đặt hạn giữ việc 60 phút. Không gọi mô hình chỉ để duy trì heartbeat. Khi không gia hạn được, dừng công bố thay đổi. Không tự chuyển chủ nếu phiên cũ còn ghi vào vùng chung.
- Chỉ bộ phận tích hợp được ghi vào trạng thái chung qua kiểm tra generation trong giao dịch. Mỗi phiên chỉ ghi nhánh riêng, đóng băng nhánh bàn giao. Trước khi tích hợp, kiểm tra lại khóa, SHA đã review và base hiện hành. Từ chối kết quả cũ. Không trao quyền merge hoặc deploy tự động cho worker.
- Khi bị giới hạn quota, ghi thời điểm reset nếu có, ngừng gọi nhà cung cấp đó và chọn AI còn khả dụng đáp ứng quyền và công cụ. Không tự đổi tài khoản. Khi cả ba ngừng, giữ checkpoint bền vững. Nếu chưa triển khai bộ khởi chạy, phiên tiếp theo phải được mở từ bên ngoài.
- Dashboard nội bộ hiển thị ticket, AI, trạng thái, phụ thuộc, lần liên lạc cuối, thời hạn, SHA, CI, reviewer và lý do chặn. Tách WAITING_REVIEW khỏi DONE. Không hiển thị dữ liệu riêng hoặc nội dung hội thoại. Chỉ hiển thị quota có nguồn xác nhận.

## Sau reboot, crash hoặc mất context

1. Xác minh repo, worktree, phiên còn sống, bản ghi khóa và SHA thực tế. Đọc checkpoint, quyết định liên quan và lỗi đang mở. Không suy ra task đã xong từ việc tiến trình dừng.
2. Đối chiếu CI còn chạy và commit đã đẩy. Không chạy lại thao tác có tác dụng phụ khi chưa biết kết quả. Giữ nguyên diff chưa commit và vùng tạm chưa rõ chủ. Thu hồi phiên theo đúng quy tắc bàn giao.
3. Khi đủ quyền sở hữu, chạy lại kiểm thử nhỏ nhất ở mốc cuối và tiếp tục bước kế tiếp. Với dịch vụ điều phối tương lai, dùng user riêng không đặc quyền, giới hạn số lần restart và thử phục hồi trên staging. Không sửa systemd của máy đang vận hành trong bước khảo sát.

## Ngân sách tài nguyên và context

- Đo CPU, MemAvailable, giới hạn cgroup, swap, inode, dung lượng filesystem của worktree và tải nền trước khi cấp việc. Mặc định tối đa ba phiên, một build nặng toàn máy. Dùng khóa build riêng, giải phóng khi kết thúc. Chưa có khóa thì điều phối viên cấp lượt tuần tự.
- Cảnh báo khi RAM sử dụng hoặc dung lượng đĩa đạt 80%. Từ 90% hoãn build mới, vẫn cho phép checkpoint và công việc nhẹ. Chỉ tiếp tục sau hai mẫu liên tiếp dưới 80% cách nhau 60 giây. Nếu thiếu số đo thì không tăng tải. Không dừng tiến trình khác để lấy tài nguyên.
- Đề xuất CPUQuota, MemoryHigh, MemoryMax và TasksMax sau đo đạc. Không áp con số RAM giả định lên server. Tách DEV, STAGING, PRODUCTION bằng danh tính, secret, database, thư mục và cổng riêng. Không cho PR chạy trên máy production.
- Đọc diff và kết quả test có liên quan. Ghi tóm tắt thay cho toàn bộ log. Trước khi rút gọn context, lưu SHA, quyết định, việc còn dở, lệnh test và bước kế. Không gọi cả ba AI để lặp lại cùng một cuộc khảo sát.

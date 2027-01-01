# Quy tắc làm việc chung của FarmJob

**Phạm vi** — Đọc [phạm vi hiện hành](docs/SCOPE.md) trước. Tài liệu đó thay thế các phần mâu thuẫn trong prompt dự án.

**Ubuntu** — Dùng duy nhất `/home/hoanguyen/QuanLyPort/FarmJob` làm gốc dự án và dữ liệu local. Đọc [quy ước lưu trữ](docs/UBUNTU.md) trước khi ghi. Dữ liệu bền vững ở .farmjob/ của gốc chính. Dữ liệu thử theo phiên ở .farmjob-tmp/. Không tự dọn dữ liệu bền vững.

Claude, Codex và Gemini phải đọc [prompt dự án](PROMPT_FARMJOB_PLATFORM.md) trước khi nhận việc. Áp dụng các quy tắc sau cho mọi ticket, kể cả khi tiếp quản giữa chừng.

## Theo việc đến khi nghiệm thu

- Xác định tiêu chí đạt, phần phụ thuộc và cách kiểm chứng trước khi sửa. Chủ động quyết định các bước thông thường, có thể đảo ngược trong phạm vi được giao. Không hỏi lại để chuyển phase, chạy test phù hợp, sửa lỗi hoặc nhận việc tiếp theo đã được giao.
- Lặp lại triển khai, chạy test, đọc lỗi, sửa nguyên nhân, test hồi quy và review trên SHA mới nhất. Khi một cách thất bại, kiểm tra nguyên nhân và thử cách khác trong phạm vi. Không bỏ ngang sau khi lập kế hoạch, build thành công hoặc gửi yêu cầu review.
- Khi có trở ngại, ghi bằng chứng, bước đã thử, điều kiện mở khóa và người tiếp quản. Chuyển ngay sang phần độc lập. Kiểm tra lại ticket bị chặn sau mỗi mốc. Nếu không còn bước khả thi, ghi BLOCKED, HANDOFF hoặc WAITING_REVIEW đúng thực tế. Không tự cấp quyền, bỏ kiểm thử hay đánh dấu hoàn tất để đạt chỉ tiêu.
- Lưu tiến độ ngắn gọn trên ticket hoặc PR theo quy trình bàn giao. Chỉ lưu thông tin được phép chia sẻ, không đăng dữ liệu thật, đường dẫn riêng, bí mật hoặc log thô. Không để bản nháp báo cáo trên máy chủ. Nếu mất phiên, AI tiếp quản đọc checkpoint và đối chiếu commit trước khi tiếp tục.

## Bảo vệ các dự án khác

- Xác minh thư mục gốc thực, remote nguyenhoa2024/FarmJob và worktree được giao. Ghi nhận thay đổi có sẵn, kể cả file chưa theo dõi và file bị Git bỏ qua trong phạm vi sắp dùng. Nếu không xác định được ranh giới thì dừng riêng thao tác ghi hoặc xóa có rủi ro.
- Tuyệt đối không xóa, di chuyển, ghi đè hay dọn dẹp repo khác, thư mục cha, worktree khác, dữ liệu người dùng hoặc tệp của AI khác. Repo tham chiếu chỉ được đọc trong phạm vi được phép.
- Cấm dọn máy chủ diện rộng, git clean, reset cứng, xóa theo đuôi file, wildcard, tuổi file hay trạng thái untracked. Không prune Docker, xóa volume, cache dùng chung, log hệ thống, backup, cơ sở dữ liệu, cấu hình hoặc lịch sử Git. Không chạy script dọn dẹp chưa kiểm tra phạm vi.

## Tự dọn dữ liệu tạm theo phiên

1. Trước khi chạy lệnh sinh file, tạo thư mục riêng bằng mktemp -d dưới .farmjob-tmp/ trong đúng worktree. Kiểm tra thư mục cha không phải liên kết hoặc điểm mount ngoài phạm vi. Dùng quyền riêng, ID phiên duy nhất và danh sách đường dẫn do phiên tạo. Chuyển thư mục tạm, cache riêng, build thử, log debug, ảnh kiểm thử, coverage và file nháp vào đó. Ưu tiên xuất trực tiếp ra console. Không ghi log thô ra nơi lưu lâu dài.
2. Chỉ giữ source, test, cấu hình, tài liệu và sản phẩm bàn giao có chủ đích. Trước khi dọn, lưu kết quả test dạng tóm tắt và bảo toàn mọi phần việc chưa bàn giao. Log nghiệp vụ, audit và dữ liệu vận hành theo chính sách lưu trữ riêng. Không dùng quy tắc dọn file tạm để xóa chúng.
3. Dọn sau mỗi đợt test và trước bàn giao, kể cả khi lỗi hoặc hủy. Với script tự viết, đăng ký xử lý thoát và tín hiệu ngay khi tạo vùng tạm. Chỉ dừng tiến trình con còn xác minh được là của phiên. Kiểm tra lại từng mục với danh sách đã tạo và thư mục thực ngay trước khi xóa. Không đi theo liên kết, vượt mount, xóa đệ quy cả cây hay xóa file đã bị thay thế. Gỡ từng file đã xác minh rồi gỡ thư mục rỗng do phiên tạo.
4. Sau mất điện hoặc ngắt cưỡng bức, phiên tiếp quản chỉ được thu hồi vùng tạm FarmJob khi có hồ sơ chủ sở hữu khớp, xác nhận phiên cũ đã ngừng, được bàn giao đúng ticket và không còn dữ liệu công việc cần giữ. Hết hạn nhận việc không đủ chứng minh tiến trình đã dừng. Nếu không chắc chắn, giữ nguyên và ghi CLEANUP_BLOCKED.
5. So sánh với hiện trạng ban đầu, kiểm tra cả tệp bị ignore trong vùng tạm, tiến trình con và danh sách thay đổi Git. Ghi số file tạm đã tạo, đã dọn và còn lại. Chỉ ghi CLEAN khi không còn rác của phiên và đã xác minh. Không suy rộng kết quả ra toàn máy chủ.

## Điều kiện hoàn tất

Chỉ ghi DONE khi mọi tiêu chí của ticket đều đạt, kiểm thử bắt buộc có kết quả thực, reviewer độc lập đã xác nhận đúng SHA, không còn P0/P1 và trạng thái dọn dẹp là CLEAN. Báo rõ ticket đã đạt trên tổng số, SHA, test, review, số tệp tạm còn lại và blocker. Chỉ công bố 100% khi đối soát đủ toàn bộ phạm vi đã giao.

## Quy trình theo nhiệm vụ

Codex phụ trách backend và client đồng bộ theo phân công trong prompt. Cả ba AI dùng cùng quy tắc. Mở đúng SKILL.md dưới đây nếu môi trường không tự nhận. Đọc [vận hành](docs/OPERATIONS.md) và [nghiệm thu](docs/ACCEPTANCE.md) khi áp dụng. Các file là hướng dẫn, không tự khởi chạy tiến trình.

- [farmjob-coordinator](.agents/skills/farmjob-coordinator/SKILL.md) — Phân công khi bắt đầu đợt việc hoặc có ticket bị chặn.
- [farmjob-task-manager](.agents/skills/farmjob-task-manager/SKILL.md) — Nhận hoặc chuyển trạng thái ticket.
- [farmjob-quota-handoff](.agents/skills/farmjob-quota-handoff/SKILL.md) — Bàn giao khi sắp hết quota hoặc mất phiên.
- [farmjob-context-recovery](.agents/skills/farmjob-context-recovery/SKILL.md) — Khôi phục sau rút gọn hội thoại hoặc reboot.
- [farmjob-cross-review](.agents/skills/farmjob-cross-review/SKILL.md) — Review độc lập trước nghiệm thu.
- [farmjob-safe-cleanup](.agents/skills/farmjob-safe-cleanup/SKILL.md) — Dọn dữ liệu tạm của phiên sau test hoặc khi bàn giao.
- [farmjob-final-verification](.agents/skills/farmjob-final-verification/SKILL.md) — Xác nhận ticket hoặc mốc dự án.

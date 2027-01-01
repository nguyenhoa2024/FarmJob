# Lộ trình và phụ thuộc

1. FJ-01 khảo sát, chốt contract và phạm vi. Xác định chứng cứ hiện có trước khi tạo ticket.
2. FJ-02 đến FJ-04 triển khai lát cắt đồng bộ đầu tiên. FJ-05 kiểm thử, FJ-06 review. Xem bảng phân công trong prompt chính.
3. Hoàn tất các phần còn thiếu của 14 phase. Tách ticket theo module và lập bảng đối chiếu từng yêu cầu với test. FJ-06 chỉ nghiệm thu đợt đầu.
4. Nhánh công việc hạ tầng riêng trên staging gồm OPS-01 đo tải nền, OPS-02 khóa và checkpoint, OPS-03 phục hồi và quota, OPS-04 dashboard tiến độ và cảnh báo, OPS-05 kiểm thử sự cố và dọn dẹp. OPS-02 đi trước OPS-03 và OPS-04. OPS-05 kiểm chứng toàn luồng.
5. Đối chiếu [ma trận nghiệm thu](ACCEPTANCE.md), tổng hợp giới hạn, kế hoạch rollback và báo cáo bàn giao. Tách quyết định phát hành khỏi trạng thái hoàn thành code.

Các ID là kế hoạch. Kiểm tra Issue thật trước khi nhận. Không tự ghi DONE cho phần chưa có bằng chứng.

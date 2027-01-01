---
name: farmjob-task-manager
description: Nhận hoặc chuyển trạng thái ticket trong FarmJob.
---

# Nhận hoặc chuyển trạng thái ticket

Áp dụng [quy tắc chung](../../../AGENTS.md) và [quy trình vận hành](../../../docs/OPERATIONS.md) trong phạm vi ticket được giao.

Kiểm tra phụ thuộc, worktree và file dùng chung. Dùng một người phân công nếu chưa có khóa giao dịch. Khi có khóa, lưu generation và kiểm tra lại trước khi công bố kết quả. Ghi ID, nhánh, chủ, hạn và tiêu chí đạt.

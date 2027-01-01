---
name: farmjob-quota-handoff
description: Bàn giao khi sắp hết quota hoặc mất phiên trong FarmJob.
---

# Bàn giao khi sắp hết quota hoặc mất phiên

Áp dụng [quy tắc chung](../../../AGENTS.md) và [quy trình vận hành](../../../docs/OPERATIONS.md) trong phạm vi ticket được giao.

Chốt phần đã kiểm tra, phân biệt SHA local và SHA đã chia sẻ. Điền mẫu checkpoint của prompt. Dừng ghi sau bàn giao. Người mới nhận khóa rồi chạy lại test cuối. Nếu thiếu commit, bảo toàn diff cũ và ghi rõ phần chưa lấy được.

# Phân công đợt 1

Kho khóa chính: `.farmjob/data/coordinator.db` sau khi OPS-02 chạy. Trước đó Claude là người phân công duy nhất.

| ID | Chủ | Reviewer | Phạm vi file | Phụ thuộc | Tiêu chí |
|---|---|---|---|---|---|
| FJ-01 | Claude | Codex, Gemini | docs/openapi.yaml, docs/SCOPE.md | | Contract dùng được cho hai phía |
| FJ-02 | Codex | Claude | backend/ | FJ-01 | Toàn bộ endpoint, test tích hợp trên SQLite thật |
| FJ-03 | Gemini, Claude làm tiếp khi Gemini hết quota | Codex | frontend/ | FJ-01 | Mọi màn hình chạy với API thật, module thiết bị tắt và bật, VI/EN, sáng/tối, responsive |
| OPS-02 | Claude | Codex | tools/coordinator/ | | Một chủ duy nhất, chặn phiên cũ, checkpoint, handoff |
| FJ-05 | Claude | Codex, thay Gemini vì hết quota | tests/ | FJ-02, FJ-03 | E2E trình duyệt thật, kiểm thử tải, đối soát |
| FJ-06 | Claude | Codex | docs/, tools/ubuntu/ | FJ-05 | Vận hành, backup/restore, rollback, báo cáo |

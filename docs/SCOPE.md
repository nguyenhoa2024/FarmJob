# Phạm vi hiện hành (2027-01-02)

Tài liệu này **thay thế** mọi phần mâu thuẫn trong PROMPT_FARMJOB_PLATFORM.md và các tài liệu cũ. Quy tắc an toàn, dọn dẹp, review và bàn giao trong AGENTS.md vẫn giữ nguyên.

## Trong phạm vi

Website quản trị thiết bị iOS độc lập: ghép nối và duyệt thiết bị, phiên bản ứng dụng, heartbeat, cảnh báo mất kết nối, CPU/RAM/đĩa của Ubuntu, phân quyền Admin/Operator/Viewer, nhật ký hoạt động, dashboard realtime VI/EN và sáng/tối, bộ điều phối ba AI (khóa, checkpoint, bàn giao quota), kiểm thử và dọn dẹp.

## Ngoài phạm vi, không được thêm

- FarmKit/AddCookieFb_App, cookie, token hoặc phiên Facebook.
- Dịch vụ trao đổi tương tác, job tương tác, farm log, kiểm tra LIVE/DIE.
- Đăng ký tài khoản hàng loạt, quản lý danh sách UID hoặc Page.

API từ chối trường ngoài schema, nên các dữ liệu trên không thể gửi kèm qua heartbeat hay sự kiện. Muốn mở rộng phạm vi cần quyết định mới trong DECISIONS.md.

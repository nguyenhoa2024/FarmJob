# Trạng thái dự án

Cập nhật 02/01/2027. FarmJob là website và server quản trị độc lập, phạm vi trong [SCOPE](SCOPE.md).

- Mã nằm trên nhánh tích hợp `feat/device-console`. `main` chưa thay đổi.
- Đã có: giao diện VI/EN, API theo [contract 1.3](openapi.yaml), SQLite, backup và phục hồi, bộ điều phối AI, công cụ release và rollback, staging riêng, mẫu reverse proxy HTTPS. Đối chiếu từng chức năng: [FEATURES](FEATURES.md).
- Kết quả kiểm thử: [TEST_REPORT](TEST_REPORT.md). Vấn đề còn lại: [KNOWN_ISSUES](KNOWN_ISSUES.md). Cách triển khai: [DEPLOYMENT](DEPLOYMENT.md).
- Trạng thái từng ticket nằm trong kho của bộ điều phối: `node tools/coordinator/cli.ts list`.

Chưa làm và cần chủ máy quyết định: gộp vào `main`, cài dịch vụ systemd, mở truy cập từ ngoài.

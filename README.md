# FarmJob

Website và server quản trị độc lập: giám sát máy chủ Ubuntu, cảnh báo, nhật ký hoạt động, phân quyền, backup và bảng tiến độ phát triển. Quản lý thiết bị là module tùy chọn, mặc định tắt. Phạm vi đầy đủ ở [docs/SCOPE.md](docs/SCOPE.md).

| Thư mục | Nội dung |
|---|---|
| `backend/` | API `/api/v1`, SSE, SQLite. Node 26, TypeScript chạy trực tiếp |
| `frontend/` | Website React, tiếng Việt và tiếng Anh |
| `tests/` | Kiểm thử trình duyệt với backend thật và kiểm thử tải |
| `tools/coordinator/` | Bộ điều phối ba AI: khóa ticket, checkpoint, bàn giao khi hết quota |
| `tools/ubuntu/` | Tạo thư mục, đóng gói bản chạy, rollback, backup |
| `docs/` | Hợp đồng API, kiến trúc, vận hành, nghiệm thu |

## Chạy thử trên máy phát triển

```bash
bash tools/ubuntu/init-layout.sh
export PATH=$PWD/.farmjob/cache/node/bin:$PATH        # Node 26
(cd backend && npm ci) && (cd frontend && npm ci && npm run build)
cd backend
export DB_PATH=$PWD/../.farmjob/data/dev.db STATIC_DIR=$PWD/../frontend/dist
node src/cli.ts create-admin admin                    # nhập mật khẩu qua stdin, xem docs/DEPLOYMENT.md
node src/main.ts                                      # http://127.0.0.1:8870
```

## Kiểm thử

```bash
(cd backend && npm run typecheck && npm test)
(cd frontend && npm run build && npm test && npm run e2e)
(cd tools/coordinator && npm test)
node tests/load.ts --devices 100 --steady 40 --outage 10   # bản ngắn
```

Cài đặt, cập nhật, backup và rollback: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). API: [docs/openapi.yaml](docs/openapi.yaml), xem ngay trên website ở mục tài liệu API.

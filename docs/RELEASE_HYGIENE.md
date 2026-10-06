# Release Hygiene & Reproducible Workspace

Core 1.31.3 chuẩn hóa đường đi của source từ Git đến CI, Docker build và production runtime.

## Nguyên nhân permission drift

Git chỉ lưu bit executable cho file thường: `100644` hoặc `100755`. Git không lưu khác biệt giữa `0600` và `0644`.

Vì vậy file mới được tạo bởi editor/tool với quyền `0600` vẫn có thể commit bình thường dưới mode `100644`. Sau `git reset --hard`, Git không nhất thiết sửa lại các bit read của group/other vì chúng không thuộc metadata Git. Đây là lý do một số source/test mới trên production từng còn mode `600` dù Git index là `100644`.

Deploy hiện xử lý ở hai lớp:

- pin `umask 022` để file do checkout tạo mới có mode chuẩn;
- sau mỗi reset/rollback, đối chiếu toàn bộ tracked file với Git index và tự chuẩn hóa `100644 → 0644`, `100755 → 0755`, sau đó verify trước Docker build.

## Bốn môi trường cần phân biệt

### Source checkout

Production source ở `/www/wwwroot/quangit.pro`. Đây là checkout Git, không phải runtime dependency workspace.

`.well-known/` không thuộc Git release và không được deploy script chỉnh sửa.

### Docker build context

Docker build dùng source checkout nhưng `.dockerignore` loại `node_modules`, `.env`, backup, test artifact và dữ liệu addon runtime.

Production image cài dependency bằng:

`npm ci --omit=dev`

nên dependency lấy từ `package-lock.json`, không lấy từ `node_modules` trên host.

### Test workspace

CI và Full CI chạy trên checkout sạch, sau đó dùng `npm ci`. Khi kiểm tra thủ công trên server cũng phải dùng clean container/workspace với volume `node_modules` riêng; không bind host `node_modules` làm nguồn xác nhận release.

### Runtime image

Container app chạy từ image đã build và chạy bằng user `node`, không phải root. Writable runtime data nằm ở volume riêng.

## Release hygiene check

`npm run release:hygiene` kiểm tra:

- mode vật lý của tracked source/test khớp Git index;
- version giữa `package.json` và `package-lock.json` đồng bộ;
- root dependency graph trong lockfile khớp manifest;
- Dockerfile và các workflow CI quan trọng đều dùng `npm ci`;
- Docker build context loại host `node_modules`;
- `.well-known` không bị đưa vào Git release.

`npm run release:check` chạy hygiene check trước các test khác. Fast CI cũng chạy check này cho PR.

## Quy tắc khi debug release

Không dùng kết quả từ host `node_modules` để kết luận dependency production thiếu/thừa. Nguồn chuẩn theo thứ tự là:

1. `package.json` + `package-lock.json`;
2. clean `npm ci` workspace;
3. production Docker image;
4. CI/CD của exact commit đang release.

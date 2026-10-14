# Docker D1 — Inventory chỉ đọc

Epic #58: https://github.com/isbase64/myapp/issues/58. Issue #59: https://github.com/isbase64/myapp/issues/59.

## Scope

Admin → Hệ thống nâng cao → Docker hiển thị và tìm kiếm inventory của VPS1 qua updater SSH. Không mở Docker socket, không thực hiện start/stop/restart/rebuild, không gộp D2–D5. Host offline không được dùng lại snapshot cũ như live. Trạng thái exited(0) của init/permissions là bình thường; health unknown nghĩa là không có healthcheck.

Mỗi lệnh host docker-inventory OFFSET chỉ đọc Docker, trả tối đa 100 container kèm total và nextOffset. Backend tự ghép 20 trang (2.000 mục); nếu vượt, trả hasMore với cảnh báo rõ; không im lặng cắt kết quả. Phân nhóm production/test/one-shot/external chỉ là ước tính phục vụ hiển thị, không dùng làm điều kiện cấp quyền thao tác trong D3. UI tải 10 hàng mỗi đợt cuộn, lọc state/Compose project/search trong snapshot đã lấy.

Contract: {status, host, collectedAt, total, containers, hasMore, nextOffset}. Mỗi container chỉ có containerId, name, image, state, health, status, uptimeSeconds, ports, project, service, group, exitCode. Không trả Config.Env, mounts, toàn bộ labels, secrets hoặc stdout/stderr. Host agent chỉ dùng docker ps -a --no-trunc --format, docker inspect --format State và timeout; SSH transport hiện có kiểm fingerprint và giới hạn đầu ra.

## Quyền và cập nhật trạng thái

- HTTP GET /api/admin/core/docker/inventory cần auth, admin, docker.read; Cache-Control no-store.
- Socket.IO chung: client gửi system:docker-inventory-watch true/false, nhận system:docker-inventory. Server thu thập tối đa mỗi 15 giây khi có watcher; kiểm phiên/quyền trước đăng ký/phát. Cleanup khi disconnect, permissions change và loadPage/unmount; browser không polling AJAX định kỳ.
- Allowlist SSH ở services/systemUpdates.js và dispatcher forced-command ở scripts/update-agent.php chỉ chấp nhận offset số nguyên; file host nghiệp vụ scripts/docker-inventory.php.

## Triển khai (chưa thực hiện bởi PR D1)

1. Sau khi PR duyệt/merge, đồng bộ cùng phiên bản scripts/update-agent.php và scripts/docker-inventory.php tới updater host hiện có theo quy trình DEPLOYMENT.md. Không cấp quyền SSH mới.
2. Deploy app bằng pipeline chính thức, không sửa DB/volume production. Nếu web deploy trước host agent, trang Docker hiển thị offline/unavailable, không giả dữ liệu.
3. Kiểm thử chỉ đọc trên host/test: đối chiếu docker ps -a tổng số và ID, init exited(0), no-health, fixture >30 container; xác nhận API/Socket từ chối tài khoản thiếu quyền. Kiểm tra vi/en, 390px/1280px, dark/light, Back/Forward/loadPage.
4. Ghi chính xác commit SHA, GitHub Fast CI head URL, host agent/runtime version, health/readiness, evidence và giới hạn vào Issue/PR. Chỉ xác nhận DEPLOYED khi có bằng chứng runtime.

## Kiểm thử

- node --test test/unit/docker-inventory.test.js: PHP fixture mô phỏng 135 container, trang 100+35, init exited(0), health unknown, phân nhóm, bí mật bị loại; Node permission, socket và offline.
- php -l scripts/docker-inventory.php; php -l scripts/update-agent.php.
- node scripts/ci-fast.js với base/head của PR (không chạy Full CI).
- Không dùng lệnh Docker ghi trên production để chứng minh test.

## Rollback

Rollback web theo release cũ; host inventory chỉ đọc. Sau khi xác minh rollback, có thể đồng bộ host scripts về đúng bản rollback. Không migration, env, secret hay port mới. Nếu mất kết nối host: hiển thị offline, không tự restart Docker.

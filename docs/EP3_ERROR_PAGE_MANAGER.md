# EP3 — ISMD5 HTTP error page manager

Admin → Website → Trang lỗi HTTP and the HTTP editor in Studio share the same publication service.

## Administration

- New API route: /api/admin/error-pages, GET /:code, POST /:code/save, /:code/publish, /:code/restore, /:code/preview, GET /:code/preview.
- Status allowlist: 400, 401, 403, 403-defense, 404, 429, 500, 502, 503, 504. Invalid status rejected with real 404.
- Settings read and write permissions enforced through the existing Permission Engine and explicit checks. Gateway publication also requires system.write.
- Per-code MongoDB ErrorPage document: draft / published / monotonically incrementing revision / last 20 immutable history snapshots, optimistic CAS; audit events error-pages.save/publish/restore. No migrations.
- Supports VI/EN titles and descriptions, six-digit accent color, enable/disable customized content, responsive preview (390/1280), publication history and restore-to-draft. All values are checked server-side and escaped into EJS and standalone HTML.
- The 400/401/403/404/429/500 Express error handlers consume the published snapshot with bounded 12-second per-process cache. Other HTTP pages keep the EP2 fallback template. API JSON and Ajax error contracts are unchanged; errors remain non-cacheable.
- Editing full HTML and CSS requires `layout.code`. Existing validation and the recent authentication check still apply.

## Trang tĩnh Nginx · 1.168.1 · 27/12/2026

Khi ứng dụng web đã kết nối cơ sở dữ liệu và nạp cấu hình, mỗi lần khởi động sẽ kiểm tra `502.html`, `503.html` và `504.html`. Tiến trình worker và môi trường xem trước bỏ qua bước này. Nếu thiếu tệp, ứng dụng dùng nội dung đã xuất bản cùng bố cục HTTP hoặc mẫu đóng gói trong `deploy/error-pages` nếu chưa xuất bản. Tệp đã có, bản nháp, lịch sử và trạng thái chờ đồng bộ được giữ nguyên. Nhiều tiến trình có thể khởi động cùng lúc. Hệ thống hoàn tất tệp tạm rồi tạo liên kết cứng với tên đích nếu tên đó còn trống.

| Trạng thái | Cách xử lý |
| --- | --- |
| Chưa gắn thư mục hoặc sai đường dẫn | Kiểm tra thư mục máy chủ trùng với nơi Nginx đọc. Tạo lại container qua quy trình triển khai để nhận cấu hình mới. |
| Chỉ đọc | Kiểm tra quyền ghi của riêng thư mục trang lỗi trong cấu hình Docker. |
| Thiếu quyền | Kiểm tra quyền đi vào và ghi thư mục của nhóm 1000. Giữ quyền đọc tệp cho Nginx. |
| Không xác minh được thư mục | Kiểm tra tệp nhận diện và liên kết tượng trưng. Hệ thống giữ nguyên tệp nhận diện sai để tránh ghi nhầm. |
| Chờ đồng bộ | Xem lại nội dung đã xuất bản và chọn đồng bộ sau khi khắc phục lỗi ghi. |

Khi chưa đủ điều kiện xuất bản, người có quyền vẫn lưu nháp và xem trước được. Chỉ thao tác xuất bản hoặc đồng bộ mới có thể thay thế tệp hiện có. Nginx vẫn đọc bản gần nhất khi ứng dụng dừng.

## Installation and recovery

- The managed Production release validates the old and new Compose layouts, then provisions only the app's error page directory. The existing source installer adds the bind through `ops/source-install/compose.yml`. Keep the existing Nginx internal aliases pointed at the site's `error-pages` directory. A separately managed proxy must use the same host path.
- New Standalone plans create a shared directory under `/var/lib` outside the private installation. Only the HTTPS site owned by the installer receives internal error routes. Existing Standalone plans, credentials, signed image updates and already installed virtual hosts retain their original layout.
- The default container target is `/app/nginx-error-pages`. The web app discovers this mount even without `ERROR_PAGES_STATIC_DIR`. A missing `.error-pages-shared` marker is created only on a verified writable mount. Existing explicitly configured directories with the approved name and marker remain supported. The app rejects symbolic links and never creates a substitute directory in its image.
- Manual deployment requires a shared filesystem that supports hard links and atomic rename. For custom paths use an absolute directory named `nginx-error-pages` and verify its identity before placing `ep3-shared-error-pages-v1` in the marker. Avoid recursive permission changes. Adding a bind or changing its mode requires container recreation.
- Only authorized publication and resync replace live files. A failed sync keeps the last working HTML and sets the pending flag. Restarting never clears that flag. Ensure an independent copy of customized pages before migration. Rollback restores the old Compose mode and leaves the HTML intact.

## Verification

Run in an isolated worktree with disposable storage and a test database.

    node --test test/unit/error-pages-ep3.test.js test/unit/http-error-pages-ep2.test.js test/unit/http-error-pages.test.js test/unit/nginx-error-pages.test.js
    CHROME_PATH=/usr/bin/chromium-browser node --test test/browser/error-pages-ep3.browser.test.js
    CHROME_PATH=/usr/bin/chromium-browser node --test test/browser/http-error-pages.browser.test.js
    npm run ci:fast

Verify all 10 entries, vi/en, responsive 320/390/1280, draft/preview without mutating published, optimistic revision conflict, XSS escaping, history restore, static mount gate, SPA navigation cleanup, layout/permissions, JSON API.

## Release and rollback

1. Rebase/check current main after parallel work, review PR and GitHub targeted CI. Merge only after all required checks pass.
2. Deploy through normal validated pipeline; do not use manual git reset/overwrite on VPS1.
3. Check /admin?tab=errorPages only with an authorized Admin; API must be 401/403 for unauthenticated/unauthorized users. Test HTTP errors by browsing unknown page (404), not by stopping Node. Preserve EP1 Nginx fallback.
4. If regression, revert EP3 and redeploy previous combined EP2+CC4 commit. Mongo ErrorPage collection is additive and can be retained without affecting EP2.
5. Check each outage status and API response with an isolated Nginx instance. Compare existing page hashes before and after the release.

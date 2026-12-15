# Full Admin editors — ISMD5 1.64.1

Full Admin is the server-verified `admin` role. Request-local policy removes application content-size/count ceilings from source workspaces and publication batches, custom CSS/JS, safe HTML/layouts/assets, SEO imports/metadata, translations, website/announcement/email/notification text, data-transfer bundles and database document editing. The request context is isolated across users. Delegated accounts retain their previous limits and grants. Admin JSON/form bodies authenticate before the application accepts an unbounded editor payload; CSRF, permissions and recent authentication still apply at the normal routes.

From 1.64.2, settings and workspaces use their original inline layout; only Table-record editors opt into a modal. See [TABLE_RECORD_EDITORS.md](TABLE_RECORD_EDITORS.md). Code Editor keeps its Monaco, files, draft-save, terminal/debug tools and explicit Push GitHub lifecycle.

## Database editing

The owner explicitly authorized direct full-Admin CRUD/restore on application-owned collections, including users, configuration and financial records. Delegated grants do not allow this override. `_id` remains immutable, paths/types must be valid, and previews continue to mask sensitive values while returning full non-sensitive text/arrays. Admin may explicitly patch sensitive fields; masked previews are never automatically written over hidden data.

Every write retains revision CAS, a transactional before-image snapshot and audit. Snapshots expire after 30 days. User-cache/session invalidation and configuration/addon-limit refresh follow relevant direct changes. Direct edits operate on database representations, including encrypted or hashed fields, and can bypass business-service invariants. Keep the independent recovery point and verify affected balances, references and credentials after an intentional edit. MongoDB authorization/system catalog rules and its physical BSON/document size remain storage constraints; the old 64 KiB editor ceiling does not apply to full Admin.

The previous warning incorrectly described every read-only document as oversized. Responses now distinguish protected collections from delegated size limits. Full Admin can edit the transaction collection shown in the report without that warning.

## Boundaries and rollout

No application input quota is a promise of unlimited disk/RAM or third-party service capacity. Syntax, supported formats, safe paths, HTML sanitization, preview/publication checks, secret detection before Git publication and the offline execution sandbox remain. Terminal/debug execution retains its CPU/RAM/process/lifetime/workspace budget; full Admin file import has no separate text-size quota. Full Admin can seed the sandbox with all eligible saved text files that fit the sandbox resources. The application and host apply snapshot quotas only to delegated sessions. Database history/retention and table pagination remain their existing policies.

Apply the versioned `ops/nginx/admin-editors.conf` in the production Nginx server block and validate/reload it; it disables request buffering and proxy body-size quotas on Admin API routes. Retain the File Manager upload location. Synchronize `scripts/update-agent.php`, `scripts/code-editor-publish.php` and `scripts/code-editor-tools.php` with the existing forced-command host bundle; preserve all credentials and signing material. Use normal exact-head CI and deployment. No addon package replacement, new secret, port or volume is required.

Verification covers request-role isolation, large source/HTML/SEO/email inputs, >20 MiB authenticated uploads, protected-document read/update/CAS/restore/audit, delegated denial, full previews and twelve vi/en × light/dark ×320/390/1280 browser layouts. Full CI is not dispatched by this change.

## Tiếng Việt

Chỉ vai trò `admin` được máy chủ xác thực mới bỏ trần dung lượng/số nội dung của các editor. Tài khoản được ủy quyền giữ hạn mức và grant cũ. Từ 1.64.2, các editor cấu hình/workspace hiển thị trực tiếp trong trang; chỉ thao tác chỉnh sửa bản ghi trong Table mở modal. Xem TABLE_RECORD_EDITORS.md.

Admin được tạo/sửa/xóa/phục hồi trực tiếp cả bảng hệ thống và giao dịch theo xác nhận của chủ hệ thống. Không khóa sửa ở 64 KiB, không cắt nội dung xem trước của trường thông thường. Bí mật vẫn được che; muốn đổi trường nhạy cảm phải nhập rõ patch mới. `_id`, định dạng hợp lệ, xác thực gần đây, CSRF, revision, snapshot và audit vẫn được kiểm tra. Sửa trực tiếp dùng biểu diễn lưu trong database và có thể bỏ qua nghiệp vụ, nên kiểm tra tính nhất quán sau thay đổi. Giới hạn vật lý BSON/MongoDB, dung lượng máy chủ và tài nguyên sandbox không phải quota nội dung editor.

Triển khai theo DEPLOYMENT.md, đồng bộ bundle updater và cấu hình Nginx của Admin. Không thay gói addon/khóa/port/volume, không tự chạy Full CI.

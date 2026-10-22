# UI0 — Đối chiếu bảng UI với API (từ mã nguồn)

> **Cập nhật phạm vi/chốt UI0:** xem [UI0_CLOSEOUT.md](UI0_CLOSEOUT.md). UI0 audit đã hoàn tất; phần kiểm thử điện thoại còn lại bỏ qua theo yêu cầu người dùng. Nội dung dưới đây giữ kết quả và giới hạn tại thời điểm kiểm tra, không phải trạng thái mở/đóng UI0 hiện hành.

> Tái tạo từ `node scripts/audit-table-pagination.js --json`. Đây là **source-to-route candidate mapping**, không phải xác nhận production pagination. `endpoints` là URL literal trong cùng file, **chưa chắc** là endpoint bảng.

Kết quả: **37 tệp ứng viên**, tổng **54 dấu hiệu dựng bảng**, **27 file gọi Infinite Table**, **0 lời gọi DataTables trực tiếp**. Một file có thể tạo nhiều bảng; dynamic templates khó nhận diện bằng regex.

| Tệp UI | Dấu hiệu (table / infinite / DataTable) | API path ứng viên | Dấu hiệu query | Xác thực |
| --- | --- | --- | --- | --- |
| `examples/addons/_shared/assets/internet-tools.js` | 2 / 0 / 0 | `/api/addons/internet-tools/` | — | Cần API + browser |
| `examples/addons/_shared/osint-ui.js` | 1 / 1 / 0 | `/api/addons/` | limit, cursor, page, nextCursor, hasMore | Cần API + browser |
| `examples/addons/banking/ui.js` | 1 / 2 / 0 | `/api/addons/banking` | limit, cursor, page, before, nextCursor, hasMore | Cần API + browser |
| `examples/addons/food-order/assets/admin.js` | 1 / 2 / 0 | `/api/addons/food-order` | limit, page, hasMore | Cần API + browser |
| `examples/addons/qr-studio/assets/qr-studio.js` | 2 / 1 / 0 | `/api/addons/qr-studio, /api/addons/qr-studio/assets/assets` | limit, page, before, hasMore | Cần API + browser |
| `examples/addons/telegram-bot/ui.js` | 0 / 4 / 0 | `/api/addons/telegram-bot` | limit, cursor, page, nextCursor, hasMore | Cần API + browser |
| `examples/addons/telegram-bot/views/admin.ejs` | 5 / 0 / 0 | *Không đọc được URL literal* | before | Cần API + browser |
| `public/js/addon-manager.js` | 1 / 1 / 0 | `/api/admin/addons, /api/admin/addons/backups/` | limit, cursor, nextCursor, hasMore | Cần API + browser |
| `public/js/admin-docker.js` | 0 / 1 / 0 | `/api/admin/core/docker/inventory` | hasMore | Cần API + browser |
| `public/js/admin-operations.js` | 0 / 1 / 0 | `/api/admin/backups/offsite/, /api/admin/backups/offsite/list, /api/admin/backups/offsite/prune, /api/admin/backups/offsite/settings` | limit, cursor, nextCursor, hasMore | Cần API + browser |
| `public/js/admin-tracing.js` | 0 / 1 / 0 | `/api/admin/core/tracing` | limit, cursor, hasMore | Cần API + browser |
| `public/js/admin-updates.js` | 1 / 0 / 0 | `/api/admin/system/updates` | cursor | Cần API + browser |
| `public/js/admin.js` | 1 / 0 / 0 | `/api/admin` | page | Cần API + browser |
| `public/js/admin/analytics.js` | 4 / 1 / 0 | `/api/admin/analytics/dashboard, /api/admin/analytics/ips/, /api/admin/analytics/sources, /api/admin/analytics/tracking` | limit, cursor, page, offset, hasMore | Cần API + browser |
| `public/js/admin/android.js` | 4 / 4 / 0 | `/api/admin/android-devices` | cursor, offset, hasMore | Cần API + browser |
| `public/js/admin/automation-batches.js` | 2 / 3 / 0 | `/api/admin/android-automation/batches, /api/admin/android-devices` | cursor, page, hasMore | Cần API + browser |
| `public/js/admin/automation-packages.js` | 1 / 1 / 0 | `/api/admin/android-automation/packages/library` | cursor, page, hasMore | Cần API + browser |
| `public/js/admin/automation-triggers.js` | 1 / 1 / 0 | `/api/admin/android-automation/triggers` | cursor, hasMore | Cần API + browser |
| `public/js/admin/automation.js` | 2 / 1 / 0 | `/api/admin/android-automation, /api/admin/android-devices` | limit, cursor, hasMore | Cần API + browser |
| `public/js/admin/seo.js` | 1 / 0 / 0 | `/api/admin/seo, /api/admin/seo/, /api/admin/seo/export, /api/admin/seo/preview` | — | Cần API + browser |
| `public/js/admin/system.js` | 3 / 3 / 0 | `/api/admin/backups, /api/admin/backups/, /api/admin/backups/disaster-recovery/drill, /api/admin/backups/disaster-recovery/status` | limit, cursor, before, nextCursor, hasMore | Cần API + browser |
| `public/js/admin/users.js` | 1 / 1 / 0 | `/api/admin/permissions, /api/admin/users, /api/admin/users/` | limit, page, hasMore | Cần API + browser |
| `public/js/admin/wallets.js` | 1 / 1 / 0 | `/api/admin/wallets` | limit, page, hasMore | Cần API + browser |
| `public/js/admin/website.js` | 1 / 1 / 0 | `/api/admin/configs, /api/admin/configs/, /api/admin/cron, /api/admin/cron/` | limit, cursor, page, nextCursor, hasMore | Cần API + browser |
| `public/js/api-management.js` | 2 / 2 / 0 | `/api/admin/core/api-management, /api/core/openapi` | limit, page, hasMore | Cần API + browser |
| `public/js/audit-log.js` | 2 / 1 / 0 | `/api/admin/audit` | limit, cursor, before, nextCursor, hasMore | Cần API + browser |
| `public/js/core-platform.js` | 1 / 4 / 0 | `/api/admin/core/cache, /api/admin/core/cache/rebuild, /api/admin/core/database-health, /api/admin/core/events` | limit, cursor, page, hasMore | Cần API + browser |
| `public/js/credentials.js` | 1 / 1 / 0 | `/api/admin/core/credentials` | page, hasMore | Cần API + browser |
| `public/js/data-transfer.js` | 2 / 2 / 0 | `/api/admin/core/data-transfer` | limit, page, offset, before, hasMore | Cần API + browser |
| `public/js/security-defense.js` | 1 / 0 / 0 | `/api/admin/security-defense, /api/admin/security-defense/baseline/reset, /api/admin/security-defense/cloudflare, /api/admin/security-defense/cloudflare/test` | limit | Cần API + browser |
| `public/js/slo-capacity.js` | 2 / 0 / 0 | `/api/admin/system/capacity, /api/admin/system/capacity/settings` | — | Cần API + browser |
| `public/js/trash.js` | 0 / 1 / 0 | `/api/admin/core/trash` | limit, cursor, page, hasMore | Cần API + browser |
| `public/js/wallet.js` | 1 / 1 / 0 | `/api/admin/wallets/, /api/wallet` | limit, cursor, page, before, hasMore | Cần API + browser |
| `public/js/webhooks.js` | 1 / 2 / 0 | `/api/admin/core/webhooks` | limit, cursor, nextCursor, hasMore | Cần API + browser |
| `views/themes/default/account/login-security.ejs` | 1 / 0 / 0 | *Không đọc được URL literal* | — | Cần API + browser |
| `views/themes/default/account/notifications.ejs` | 1 / 0 / 0 | *Không đọc được URL literal* | — | Cần API + browser |
| `views/themes/default/emails/layout.ejs` | 3 / 0 / 0 | *Không đọc được URL literal* | — | Cần API + browser |

## Những cặp UI ↔ API đã được đối chiếu sâu hơn bằng mã + runbook hiện có

| Màn hình | API phân trang tương ứng | Chứng cứ/giới hạn |
| --- | --- | --- |
| Admin Users | `GET /api/admin/users?page=&limit=10&q=` | `public/js/admin/users.js:530`; offset/paging, có `App.infiniteTable`, chưa thử >10 bản ghi production |
| Admin Analytics Visitors | `GET /api/admin/analytics/visitors?days=&page=&limit=25&q=` | `public/js/admin/analytics.js:629`; API phân trang 25, chưa xác nhận scroll 80% ở runtime |
| Admin Website Config | `GET /api/admin/configs?limit=10&cursor=` | `public/js/admin/website.js:264`, `docs/TABLE_PAGINATION_PHASE2.md`; có cursor |
| Admin System Cron | `GET /api/admin/cron?limit=10&cursor=`; `/cron/:id/runs?paged=1&limit=10&cursor=` | `public/js/admin/system.js`; API mới opt-in, legacy vẫn fetch-all |
| Admin Email Outbox | `GET /api/admin/outbox?limit=10&cursor=` | `docs/TABLE_PAGINATION_PHASE2.md`, legacy caller không phân trang |
| Admin Addons | `GET /api/admin/addons?limit=10&cursor=` | `public/js/addon-manager.js`; hiện UI dạng thẻ, không tự nhận là DataTable |
| Webhook Deliveries | `GET /api/admin/core/webhooks/deliveries?paged=1&limit=10&cursor=` | `docs/TABLE_PAGINATION_PHASE2.md`; Endpoints list vẫn fetch-all để cấp filter |
| Wallet & History | `limit=10` + page cho directory; `before` cho history | `docs/TABLE_PAGINATION_PHASE2.md`; legacy defaults 20 |
| SEO Pages | `GET /api/admin/seo` trả draft tổng hợp | `public/js/admin/seo.js` xử lý `draft.pages` local; **chưa chứng minh pagination API**, cần nâng cấp UI3 |
| Food Order (installed 1.10.0) | `page/limit` theo source sample phiên bản mới | Gói cài 1.10.0 **chưa tự nhận** nâng cấp 1.11.0; kiểm browser/cài gói là việc riêng |
| Banking (installed 1.2.0) | transactions `before`; transfers `cursor` trong source 1.3.0 | Gói đang cài 1.2.0 — **không thể chứng nhận** đã có transfer cursor |
| Telegram Bot (installed 1.1.0) | `/deliveries`, `/updates`, `/chats` cursor trong source 1.2→1.4 | Gói production 1.1.0, cần xác nhận workflow nâng cấp; không đọc dữ liệu chat |
| OSINT (installed 1.0.0) | `/scans?limit=10&cursor=` trong source 1.1.0 | Production 1.0.0 cũ; không chứng nhận đã có cursor |

## Chưa nghiệm thu

- Endpoint có pagination trong mã **không chứng minh** API production và addon revision đang cài thực sự dùng đúng contract.
- Phải test riêng hơn 10/25 bản ghi, sort/filter/query generation, thay đổi realtime khi đang cuộn, permission 403, error/retry, cleanup khi rời tab.
- `<table>` dùng làm email layout, notification/cấu hình tĩnh là ngoại lệ DataTables.
- Cần tách từng table/iframe/dialog trong một file khi triển khai UI3; con số 37 là **số file ứng viên**, không phải 37 bảng độc lập.

Generated against current branch; update with `node scripts/audit-ui0-table-api.js --write`.

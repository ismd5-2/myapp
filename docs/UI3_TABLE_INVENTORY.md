# UI3 — Ma trận bảng và phân trang từ mã nguồn

> Tạo tự động với `node scripts/audit-ui3-tables.js --write`. Đây là **danh sách file ứng viên**, không phải báo cáo nghiệm thu mọi bảng/API. Các API tìm thấy bằng regex là URL cùng file, có thể không trực tiếp phục vụ bảng. Android Native, runtime installed Addons, template động cần kiểm tra riêng.

**Snapshot:** 42 file ứng viên; 54 dấu hiệu tạo bảng; 28 file có `App.infiniteTable`; 1 lời gọi DataTables trực tiếp. Không đếm các bảng embedded trong vendor Metronic.

| Source file | Nhóm | Bảng / Infinite / DataTables | API candidate trong cùng file | Trạng thái UI3 |
| --- | --- | ---: | --- | --- |
| `examples/addons/_shared/assets/internet-tools.js` | Addon source (not installed) | 2 / 0 / 0 | `/api/addons/internet-tools/` | Chưa chứng minh remote paging; xét ngoại lệ static |
| `examples/addons/_shared/osint-ui.js` | Addon source (not installed) | 1 / 1 / 0 | `/api/addons/` | Có helper 80%; chưa chứng minh API/lifecycle trong runtime |
| `examples/addons/banking/ui.js` | Addon source (not installed) | 1 / 2 / 0 | `/api/addons/banking` | Có helper 80%; chưa chứng minh API/lifecycle trong runtime |
| `examples/addons/food-order/assets/admin.js` | Addon source (not installed) | 1 / 2 / 0 | `/api/addons/food-order` | Có helper 80%; chưa chứng minh API/lifecycle trong runtime |
| `examples/addons/qr-studio/assets/qr-studio.js` | Addon source (not installed) | 2 / 1 / 0 | `/api/addons/qr-studio/assets/assets`, `/api/addons/qr-studio` | Có helper 80%; chưa chứng minh API/lifecycle trong runtime |
| `examples/addons/telegram-bot/ui.js` | Addon source (not installed) | 0 / 4 / 0 | `/api/addons/telegram-bot` | Có helper 80%; chưa chứng minh API/lifecycle trong runtime |
| `examples/addons/telegram-bot/views/admin.ejs` | Addon source (not installed) | 5 / 0 / 0 | — | Chưa chứng minh remote paging; xét ngoại lệ static |
| `public/js/addon-manager.js` | Core Admin/User | 1 / 1 / 0 | `/api/admin/addons`, `/api/admin/addons/backups/` | Có helper 80%; chưa chứng minh API/lifecycle trong runtime |
| `public/js/admin-docker.js` | Core Admin/User | 0 / 1 / 0 | `/api/admin/core/docker/inventory` | Có helper 80%; chưa chứng minh API/lifecycle trong runtime |
| `public/js/admin-operations.js` | Core Admin/User | 0 / 1 / 0 | `/api/auth/reauth-status`, `/api/auth/reauthenticate`, `/api/admin/backups/offsite/settings`, `/api/admin/backups/offsite/test` | Có helper 80%; chưa chứng minh API/lifecycle trong runtime |
| `public/js/admin-tracing.js` | Core Admin/User | 0 / 1 / 0 | `/api/admin/core/tracing` | Có helper 80%; chưa chứng minh API/lifecycle trong runtime |
| `public/js/admin-updates.js` | Core Admin/User | 1 / 0 / 0 | `/api/admin/system/updates` | Chưa chứng minh remote paging; xét ngoại lệ static |
| `public/js/admin.js` | Core Admin/User | 1 / 0 / 0 | `/api/admin` | Chưa chứng minh remote paging; xét ngoại lệ static |
| `public/js/admin/analytics.js` | Core Admin/User | 4 / 0 / 0 | `/api/admin/analytics/dashboard`, `/api/admin/analytics/tracking`, `/api/admin/analytics/sources`, `/api/admin/analytics/ips/` | UI3 pilot: server-side remote pager, Chromium fixture verified |
| `public/js/admin/android.js` | Core Admin/User | 4 / 4 / 0 | `/api/admin/android-devices` | Có helper 80%; chưa chứng minh API/lifecycle trong runtime |
| `public/js/admin/automation-batches.js` | Core Admin/User | 2 / 3 / 0 | `/api/admin/android-automation/batches`, `/api/admin/android-devices` | Có helper 80%; chưa chứng minh API/lifecycle trong runtime |
| `public/js/admin/automation-packages.js` | Core Admin/User | 1 / 1 / 0 | `/api/admin/android-automation/packages/library` | Có helper 80%; chưa chứng minh API/lifecycle trong runtime |
| `public/js/admin/automation-triggers.js` | Core Admin/User | 1 / 1 / 0 | `/api/admin/android-automation/triggers` | Có helper 80%; chưa chứng minh API/lifecycle trong runtime |
| `public/js/admin/automation.js` | Core Admin/User | 2 / 1 / 0 | `/api/admin/android-automation`, `/api/admin/android-devices` | Có helper 80%; chưa chứng minh API/lifecycle trong runtime |
| `public/js/admin/seo.js` | Core Admin/User | 1 / 0 / 0 | `/api/admin/seo`, `/api/admin/seo/`, `/api/admin/seo/preview`, `/api/admin/seo/export` | Chưa chứng minh remote paging; xét ngoại lệ static |
| `public/js/admin/system.js` | Core Admin/User | 3 / 3 / 0 | `/api/admin/cron/preview`, `/api/admin/cron`, `/api/admin/cron/`, `/api/admin/backups` | Có helper 80%; chưa chứng minh API/lifecycle trong runtime |
| `public/js/admin/users.js` | Core Admin/User | 1 / 0 / 0 | `/api/admin/users`, `/api/admin/users/`, `/api/admin/permissions` | UI3 pilot: server-side remote pager, Chromium fixture verified |
| `public/js/admin/wallets.js` | Core Admin/User | 1 / 0 / 0 | `/api/admin/wallets` | UI3 pilot: server-side remote pager, Chromium fixture verified |
| `public/js/admin/website.js` | Core Admin/User | 1 / 0 / 0 | `/api/admin/configs/`, `/api/admin/configs`, `/api/admin/site-settings`, `/api/admin/site-code` | UI3 pilot: server-side remote pager, Chromium fixture verified |
| `public/js/api-management.js` | Core Admin/User | 2 / 2 / 0 | `/api/admin/core/api-management`, `/api/core/openapi` | Có helper 80%; chưa chứng minh API/lifecycle trong runtime |
| `public/js/audit-log.js` | Core Admin/User | 2 / 1 / 0 | `/api/admin/audit` | Có helper 80%; chưa chứng minh API/lifecycle trong runtime |
| `public/js/core-platform.js` | Core Admin/User | 1 / 4 / 0 | `/api/admin/core/load-balancer/actions`, `/api/admin/core/load-balancer/configuration`, `/api/admin/core/load-balancer`, `/api/admin/core/repair/missing_indexes/run` | Có helper 80%; chưa chứng minh API/lifecycle trong runtime |
| `public/js/credentials.js` | Core Admin/User | 1 / 1 / 0 | `/api/admin/core/credentials` | Có helper 80%; chưa chứng minh API/lifecycle trong runtime |
| `public/js/data-transfer.js` | Core Admin/User | 2 / 2 / 0 | `/api/admin/core/data-transfer` | Có helper 80%; chưa chứng minh API/lifecycle trong runtime |
| `public/js/database-documents.js` | Core Admin/User | 0 / 1 / 0 | `/api/admin/core/database-explorer/` | Có helper 80%; chưa chứng minh API/lifecycle trong runtime |
| `public/js/database-explorer.js` | Core Admin/User | 0 / 2 / 0 | `/api/admin/core/database-explorer/` | Có helper 80%; chưa chứng minh API/lifecycle trong runtime |
| `public/js/database-governance.js` | Core Admin/User | 0 / 1 / 0 | `/api/admin/core/database-explorer/governance/` | Có helper 80%; chưa chứng minh API/lifecycle trong runtime |
| `public/js/database-workbench.js` | Core Admin/User | 0 / 2 / 0 | `/api/admin/core/database-explorer/workbench/`, `/api/admin/core/database-explorer/advisor/` | Có helper 80%; chưa chứng minh API/lifecycle trong runtime |
| `public/js/security-defense.js` | Core Admin/User | 1 / 0 / 0 | `/api/admin/security-defense/quarantine/release`, `/api/admin/security-defense`, `/api/admin/security-defense/settings`, `/api/admin/security-defense/baseline/reset` | Chưa chứng minh remote paging; xét ngoại lệ static |
| `public/js/slo-capacity.js` | Core Admin/User | 2 / 0 / 0 | `/api/admin/system/capacity`, `/api/admin/system/capacity/settings` | Chưa chứng minh remote paging; xét ngoại lệ static |
| `public/js/trash.js` | Core Admin/User | 0 / 1 / 0 | `/api/admin/core/trash` | Có helper 80%; chưa chứng minh API/lifecycle trong runtime |
| `public/js/ui-components.js` | Core Admin/User | 0 / 1 / 1 | — | Có helper 80%; chưa chứng minh API/lifecycle trong runtime |
| `public/js/wallet.js` | Core Admin/User | 1 / 1 / 0 | `/api/admin/wallets/`, `/api/wallet` | Có helper 80%; chưa chứng minh API/lifecycle trong runtime |
| `public/js/webhooks.js` | Core Admin/User | 1 / 2 / 0 | `/api/admin/core/webhooks` | Có helper 80%; chưa chứng minh API/lifecycle trong runtime |
| `views/themes/default/account/login-security.ejs` | Core Admin/User | 1 / 0 / 0 | — | Chưa chứng minh remote paging; xét ngoại lệ static |
| `views/themes/default/account/notifications.ejs` | Core Admin/User | 1 / 0 / 0 | — | Chưa chứng minh remote paging; xét ngoại lệ static |
| `views/themes/default/emails/layout.ejs` | Core Admin/User | 3 / 0 / 0 | — | Chưa chứng minh remote paging; xét ngoại lệ static |

## Các nhóm cần nghiệm thu tiếp

- **Core**: rà soát Admin Users (page/limit), Website Configs (cursor), Analytics Visitors, Cron/Outbox, Core API/credential/audit, Docker, Wallet và database workbench; xác minh từng request khi cuộn, filter, retry/abort.
- **Addons cài thực**: danh sách này chỉ đếm `examples/addons` trong Git; production đang có 18 installed Addons với phiên bản độc lập; phải đọc active package và test browser từng Addon trước khi tuyên bố đạt.
- **Android**: quét riêng RecyclerView/LazyColumn, không dùng giả định DOM Table và JavaScript cho APK.
- **Ngoại lệ**: email template/summary/static settings, bảng menu phức tạp hoặc chiều cao dòng thay đổi; không tự bật virtualization hoặc DataTables paging khi đã dùng Infinite Scroll.
- **Release gate**: Fast CI, browser API có >10 dòng và lỗi/retry, vi/en 320/390/1280, permissions, accessibility, exact commit/deploy. Không Full CI nếu chưa yêu cầu.

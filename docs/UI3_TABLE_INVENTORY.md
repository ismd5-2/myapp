# UI3 — Ma trận bảng và phân trang từ mã nguồn

> Tạo tự động với `node scripts/audit-ui3-tables.js --write`. Đây là **danh sách file ứng viên**, không phải báo cáo nghiệm thu mọi bảng/API. Các API tìm thấy bằng regex là URL cùng file, có thể không trực tiếp phục vụ bảng. Android Native, runtime installed Addons, template động cần kiểm tra riêng.

**Snapshot:** 68 file ứng viên; 83 dấu hiệu tạo bảng; 11 file có `App.infiniteTable`; 9 dấu hiệu tích hợp DataTables. Phạm vi bao gồm mã Admin trong `admin-assets/js` và loại trừ bundle Metronic.

| Source file | Nhóm | Bảng / Infinite / DataTables | API candidate trong cùng file | Trạng thái UI3 |
| --- | --- | ---: | --- | --- |
| `admin-assets/js/addon-manager.js` | Core Admin/User | 1 / 0 / 0 | `/api/admin/addons`, `/api/admin/addons/limit-policies/`, `/api/admin/addons/backups/` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `admin-assets/js/admin-browser-storage.js` | Core Admin/User | 0 / 0 / 0 | `/api/admin/core/operations/browser/diagnostics`, `/api/admin/core/operations/browser/diagnostics/` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `admin-assets/js/admin-docker-build.js` | Core Admin/User | 1 / 0 / 0 | `/api/admin/core/docker/build/jobs/`, `/api/admin/core/docker/build/prepare`, `/api/admin/core/docker/build/approval`, `/api/admin/core/docker/build/jobs` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `admin-assets/js/admin-docker-operations.js` | Core Admin/User | 1 / 0 / 0 | `/api/admin/core/docker/operations/`, `/api/admin/core/docker/operations/preview`, `/api/admin/core/docker/operations/approval`, `/api/admin/core/docker/operations` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `admin-assets/js/admin-docker.js` | Core Admin/User | 1 / 0 / 0 | `/api/admin/core/docker/inventory` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `admin-assets/js/admin-email.js` | Core Admin/User | 0 / 0 / 0 | `/api/admin/email-batches/preview`, `/api/admin/email-batches`, `/api/admin/email-batches/users`, `/api/admin/outbox/` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `admin-assets/js/admin-operations-tools.js` | Core Admin/User | 0 / 0 / 0 | `/api/admin/core/operations` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `admin-assets/js/admin-operations.js` | Core Admin/User | 1 / 0 / 0 | `/api/auth/admin-access/status`, `/api/admin/backups/offsite/settings`, `/api/admin/backups/offsite/test`, `/api/admin/backups/offsite/list` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `admin-assets/js/admin-tracing.js` | Core Admin/User | 1 / 0 / 0 | `/api/admin/core/tracing` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `admin-assets/js/admin-updates.js` | Core Admin/User | 3 / 0 / 0 | `/api/admin/system/updates`, `/api/admin/system/updates/github/config` | Kiểm tra nguồn dữ liệu và phạm vi cục bộ |
| `admin-assets/js/admin.js` | Core Admin/User | 1 / 0 / 0 | `/api/admin/assets/js/admin-operations`, `/api/admin`, `/api/admin/assets/js/admin/overview`, `/api/admin/assets/js/admin/nginx` | Kiểm tra nguồn dữ liệu và phạm vi cục bộ |
| `admin-assets/js/admin/analytics.js` | Core Admin/User | 4 / 0 / 0 | `/api/admin/analytics/dashboard`, `/api/admin/analytics/tracking`, `/api/admin/analytics/sources`, `/api/admin/analytics/ips/` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `admin-assets/js/admin/android.js` | Core Admin/User | 4 / 0 / 0 | `/api/admin/android-devices` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `admin-assets/js/admin/automation-batches.js` | Core Admin/User | 2 / 0 / 0 | `/api/admin/android-automation/batches`, `/api/admin/android-devices` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `admin-assets/js/admin/automation-packages.js` | Core Admin/User | 1 / 0 / 0 | `/api/admin/android-automation/packages/library` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `admin-assets/js/admin/automation-triggers.js` | Core Admin/User | 1 / 0 / 0 | `/api/admin/android-automation/triggers` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `admin-assets/js/admin/automation.js` | Core Admin/User | 2 / 0 / 0 | `/api/admin/android-automation`, `/api/admin/android-devices`, `/api/admin/assets/js/admin/automation-triggers`, `/api/admin/assets/js/admin/automation-packages` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `admin-assets/js/admin/commerce.js` | Core Admin/User | 1 / 0 / 0 | `/api/admin/commerce` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `admin-assets/js/admin/config-center.js` | Core Admin/User | 2 / 0 / 2 | `/api/admin/configs/center`, `/api/admin/configs/` | DataTables pilot `admin.configs`, `admin.config-history` |
| `admin-assets/js/admin/error-pages.js` | Core Admin/User | 1 / 0 / 0 | `/api/admin/error-pages`, `/api/admin/error-pages/`, `/api/admin/assets/js/document-studio-tools` | Kiểm tra nguồn dữ liệu và phạm vi cục bộ |
| `admin-assets/js/admin/nginx.js` | Core Admin/User | 1 / 0 / 0 | `/api/admin/nginx`, `/api/admin/assets/js/nginx-text` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `admin-assets/js/admin/seo.js` | Core Admin/User | 2 / 0 / 0 | `/api/admin/seo`, `/api/admin/seo/`, `/api/admin/seo/preview`, `/api/admin/seo/check` | Kiểm tra nguồn dữ liệu và phạm vi cục bộ |
| `admin-assets/js/admin/system.js` | Core Admin/User | 3 / 0 / 0 | `/api/admin/cron/preview`, `/api/admin/cron`, `/api/admin/cron/`, `/api/admin/backups` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `admin-assets/js/admin/users.js` | Core Admin/User | 1 / 0 / 1 | `/api/admin/assets/js/admin-email`, `/api/admin/users`, `/api/admin/users/`, `/api/admin/permissions` | DataTables pilot `admin.users` |
| `admin-assets/js/admin/wallets.js` | Core Admin/User | 1 / 0 / 0 | `/api/admin/wallets` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `admin-assets/js/api-management.js` | Core Admin/User | 2 / 1 / 0 | `/api/admin/core/api-management`, `/api/core/openapi` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `admin-assets/js/api-monitor.js` | Core Admin/User | 1 / 1 / 0 | `/api/admin/core/api-monitor`, `/api/admin/assets/js/api-management` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `admin-assets/js/audit-log.js` | Core Admin/User | 2 / 0 / 1 | `/api/admin/audit` | DataTables pilot `admin.audit` |
| `admin-assets/js/backup-recovery.js` | Core Admin/User | 1 / 0 / 0 | `/api/admin/backups/recovery`, `/api/admin/backups/recovery/`, `/api/admin/backups/uploads`, `/api/admin/backups/uploads/` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `admin-assets/js/core-platform.js` | Core Admin/User | 1 / 1 / 3 | `/api/admin/assets/js/operation-inspector`, `/api/admin/assets/js/vps-fleet`, `/api/admin/core/load-balancer/actions`, `/api/admin/core/load-balancer/configuration` | DataTables pilot `admin.jobs`, `admin.events`, `admin.incidents` |
| `admin-assets/js/credentials.js` | Core Admin/User | 1 / 0 / 0 | `/api/admin/core/credentials` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `admin-assets/js/data-transfer.js` | Core Admin/User | 2 / 1 / 0 | `/api/admin/core/data-transfer` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `admin-assets/js/database-documents.js` | Core Admin/User | 1 / 0 / 0 | `/api/admin/core/database-explorer/` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `admin-assets/js/database-explorer.js` | Core Admin/User | 1 / 0 / 0 | `/api/admin/core/database-explorer/`, `/api/admin/core/database-explorer/transfer/` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `admin-assets/js/database-governance.js` | Core Admin/User | 2 / 0 / 0 | `/api/admin/core/database-explorer/governance/` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `admin-assets/js/database-workbench.js` | Core Admin/User | 3 / 0 / 0 | `/api/admin/core/database-explorer/workbench/`, `/api/admin/core/database-explorer/advisor/` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `admin-assets/js/keyring-center.js` | Core Admin/User | 1 / 0 / 0 | `/api/admin/core/credentials/keyring` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `admin-assets/js/management.js` | Core Admin/User | 1 / 0 / 0 | `/api/admin/management` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `admin-assets/js/operation-inspector.js` | Core Admin/User | 1 / 0 / 0 | `/api/admin/operation-inspector/` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `admin-assets/js/repair-center.js` | Core Admin/User | 1 / 0 / 0 | `/api/admin/repair-dispatch`, `/api/admin/repair-dispatch/`, `/api/admin/core/repair`, `/api/admin/repair-dispatch/targets` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `admin-assets/js/security-defense.js` | Core Admin/User | 1 / 0 / 0 | `/api/admin/security-defense/quarantine/release`, `/api/admin/security-defense`, `/api/admin/security-defense/settings`, `/api/admin/security-defense/baseline/reset` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `admin-assets/js/slo-capacity.js` | Core Admin/User | 2 / 0 / 0 | `/api/admin/system/capacity`, `/api/admin/system/capacity/settings` | Kiểm tra nguồn dữ liệu và phạm vi cục bộ |
| `admin-assets/js/system-tasks.js` | Core Admin/User | 0 / 0 / 0 | `/api/admin/system/tasks/`, `/api/admin/system/tasks/history`, `/api/admin/system/tasks` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `admin-assets/js/task-center-v2.js` | Core Admin/User | 0 / 0 / 0 | `/api/admin/system/tasks/summary`, `/api/admin/system/tasks/restore-review`, `/api/admin/system/tasks/`, `/api/admin/system/tasks/bulk-actions` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `admin-assets/js/trash.js` | Core Admin/User | 1 / 1 / 0 | `/api/admin/core/trash` | Có helper 80%; đối chiếu API và vòng đời hiển thị |
| `admin-assets/js/vps-fleet.js` | Core Admin/User | 1 / 0 / 0 | `/api/admin/vps` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `admin-assets/js/webhooks.js` | Core Admin/User | 1 / 0 / 0 | `/api/admin/core/webhooks` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `android/native/app/src/main/java/com/ismd5/app/NotificationInbox.kt` | Core Admin/User | 0 / 0 / 0 | — | Kiểm tra nguồn dữ liệu và phạm vi cục bộ |
| `examples/addons/_shared/assets/internet-tools.js` | Addon source (not installed) | 2 / 0 / 0 | `/api/addons/internet-tools/` | Kiểm tra nguồn dữ liệu và phạm vi cục bộ |
| `examples/addons/_shared/assets/share-items.js` | Addon source (not installed) | 0 / 0 / 0 | `/api/addons/` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `examples/addons/_shared/osint-ui.js` | Addon source (not installed) | 1 / 1 / 0 | `/api/addons/` | Có helper 80%; đối chiếu API và vòng đời hiển thị |
| `examples/addons/banking/ui.js` | Addon source (not installed) | 1 / 2 / 0 | `/api/addons/banking` | Có helper 80%; đối chiếu API và vòng đời hiển thị |
| `examples/addons/developer-toolbox/assets/p2-render.js` | Addon source (not installed) | 1 / 0 / 0 | — | Kiểm tra nguồn dữ liệu và phạm vi cục bộ |
| `examples/addons/file-manager/assets/file-manager.js` | Addon source (not installed) | 0 / 0 / 0 | `/api/addons/file-manager/files` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `examples/addons/food-order/assets/admin.js` | Addon source (not installed) | 1 / 2 / 0 | `/api/addons/food-order` | Có helper 80%; đối chiếu API và vòng đời hiển thị |
| `examples/addons/qr-studio/assets/qr-studio.js` | Addon source (not installed) | 2 / 1 / 0 | `/api/addons/qr-studio/assets/assets`, `/api/addons/qr-studio` | Có helper 80%; đối chiếu API và vòng đời hiển thị |
| `examples/addons/telegram-bot/ui.js` | Addon source (not installed) | 0 / 4 / 0 | `/api/addons/telegram-bot` | Có helper 80%; đối chiếu API và vòng đời hiển thị |
| `examples/addons/telegram-bot/views/admin.ejs` | Addon source (not installed) | 5 / 0 / 0 | — | Kiểm tra nguồn dữ liệu và phạm vi cục bộ |
| `public/js/affiliate.js` | Core Admin/User | 0 / 0 / 0 | `/api/admin/affiliate`, `/api/affiliate` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `public/js/deposits.js` | Core Admin/User | 0 / 0 / 0 | `/api/admin/deposits`, `/api/wallet/deposits` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `public/js/profile-activity.js` | Core Admin/User | 0 / 0 / 0 | `/api/auth/activity` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `public/js/shop.js` | Core Admin/User | 0 / 0 / 0 | `/api/shop` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `public/js/support.js` | Core Admin/User | 1 / 0 / 0 | `/api/admin/support`, `/api/support/guest`, `/api/support` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `public/js/ui-components.js` | Core Admin/User | 0 / 1 / 2 | `/api/admin/table-presentation` | Có helper 80%; đối chiếu API và vòng đời hiển thị |
| `public/js/wallet.js` | Core Admin/User | 1 / 0 / 0 | `/api/admin/wallets/`, `/api/wallet` | Có remoteTable; đối chiếu API và nghiệm thu từng module |
| `views/themes/default/account/login-security.ejs` | Core Admin/User | 1 / 0 / 0 | — | Kiểm tra nguồn dữ liệu và phạm vi cục bộ |
| `views/themes/default/account/notifications.ejs` | Core Admin/User | 1 / 0 / 0 | — | Kiểm tra nguồn dữ liệu và phạm vi cục bộ |
| `views/themes/default/emails/layout.ejs` | Core Admin/User | 3 / 0 / 0 | — | Kiểm tra nguồn dữ liệu và phạm vi cục bộ |

## Các nhóm cần nghiệm thu tiếp

- **Core**: thí điểm Người dùng, Cấu hình và Lịch sử cấu hình. Các đợt tiếp theo rà Analytics, Cron/Outbox, API/credential/audit, Docker, Wallet và Database Workbench.
- **Addons cài thực**: danh sách này chỉ đếm `examples/addons` trong Git; mốc 23/10 có 18 installed Addons với phiên bản độc lập; cần kiểm kê lại runtime tại đợt nghiệm thu; phải đọc active package và test browser từng Addon trước khi tuyên bố đạt.
- **Android**: quét riêng RecyclerView/LazyColumn, không dùng giả định DOM Table và JavaScript cho APK.
- **Ngoại lệ**: email template/summary/static settings, bảng menu phức tạp hoặc chiều cao dòng thay đổi; không tự bật virtualization hoặc DataTables paging khi đã dùng Infinite Scroll.
- **Release gate**: Fast CI, browser API có >10 dòng và lỗi/retry, vi/en 320/390/1280, permissions, accessibility, exact commit/deploy. Không Full CI nếu chưa yêu cầu.

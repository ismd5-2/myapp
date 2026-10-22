# Android A3 — Nhật ký kiểm toán Native (0.4.6-A3)

## Phạm vi
Trong **Admin Dashboard → Nhật ký (Audit)**, chỉ người được backend cấp `audit.read` mới xem được danh sách các thao tác quản trị. Android cho phép:
- Lọc **action** (khớp chính xác, tối đa 120 ký tự) và **resource** (khớp chính xác, tối đa 80 ký tự).
- Phân trang **cursor-based** 20 sự kiện mỗi trang. Cursor 24 hex chỉ lấy từ `nextCursor` của phản hồi server; chặn vòng lặp cursor và tối đa 10.000 trang, hỗ trợ trở lại trang trước trong phiên hiện tại.
- Xem chi tiết sự kiện qua `GET /api/admin/audit/:id`, chỉ với ID xuất hiện ở trang hiện tại. Nếu identity/action/resource/createdAt/target đổi so với snapshot thì không hiển thị.
- Hiển thị action, resource, target, createdAt, tên người thao tác và requestId (chỉ trường allowlist). **Không hiển thị** raw JSON, before/after, changes, metadata, actor email, IP, User-Agent, bí mật hoặc token dù chúng có trong kết quả server.

## Phân quyền và bảo mật
GET `/api/admin/audit?limit=20&cursor=...&action=...&resource=...` và GET `/api/admin/audit/:id`, backend là nguồn cấp quyền `audit.read`; không có POST/PATCH/DELETE hay CSRF write. Dữ liệu thiếu, kiểu sai, cursor/ID sai, action/resource quá dài hoặc chứa control chars đều fail-closed.

Filter, trang và chi tiết chỉ lưu RAM; khi refresh hoặc đổi module thì xóa chi tiết/cursor liên quan. HTTP 401/403 tiếp tục cơ chế phiên hệ thống. Các lỗi tải chi tiết chỉ cho phép **thử lại GET**. Không có ghi hoặc sửa audit log.

## Nghiệm thu
- Node targeted, i18n vi/en, permission map, static/release-hygiene, Fast CI; không Full CI.
- TLS MockWebServer kiểm filter URL encoding, pagination cursor, GET-only, giới hạn input, allowlist, detail match, JSON malformed.
- VPS3 Kotlin core tests, Compose compile, `:app:assembleDebug`, `:app:lintDebug`, apksigner v2, APK package `com.ismd5.app`, versionCode 12, versionName `0.4.6-A3`.
- A4 thiết bị thật và Play release signing vẫn chưa nghiệm thu.

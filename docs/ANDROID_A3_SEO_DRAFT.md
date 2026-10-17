# Android A3 — SEO Draft Editor (IsMD5 0.4.2-A3)

## Phạm vi

Android native `com.ismd5.app` bổ sung màn **Admin → Website → SEO** để xem `revision`, `publishedRevision`, xem và chỉnh sửa **tiêu đề/mô tả SEO toàn cục của bản nháp**. Quản trị viên cần `seo.read` để thấy tab và `seo.write` để hiện biểu mẫu lưu bản nháp.

**Không xuất bản SEO từ Android.** Xuất bản ở Website vẫn phải preview, có receipt và recent-auth riêng. Không bổ sung nút publish, restore, crawl/check hoặc thay đổi `robots`, `index/follow`, `redirects`, verification hay schema.

## Kiểm tra và bảo mật

1. GET `/api/admin/seo` trả bản cấu hình đầy đủ. `SeoDraftSummary` (UI) chỉ giữ số revision, title và description; không lưu `verification` hoặc dữ liệu nhạy cảm vào `AdminContent`.
2. Trước khi gửi bản nháp, đọc lại GET `/api/admin/seo`, so sánh revision và các trường hiển thị. Nếu khác, dừng, báo xung đột và tải lại.
3. Đổi đúng `draft.global.title`/ `draft.global.description` trong bản nháp vừa đọc, giữ nguyên tất cả trường SEO khác. POST `/api/admin/seo/save` gồm `revision`, `draft` và `requestId` ngẫu nhiên UUID, dùng cookie/CSRF phiên hiện tại. Backend kiểm `seo.write`, xác thực cấu trúc, kiểm tra revision theo transaction và đảm bảo idempotency bằng requestId.
4. Sau POST, kiểm lại số revision tăng một và giá trị hai trường. Xung đột HTTP 409 báo tải lại, không tự phát lại POST. Kết nối hỏng sau POST có kết quả không chắc chắn: tải lại trước khi lưu mới.
5. Giới hạn chiều dài: tiêu đề 200 ký tự, mô tả 500 ký tự; loại ký tự điều khiển, không tạo HTML/JS/URL từ nội dung; bộ lọc phía server vẫn là nguồn quyết định.

## Nghiệm thu

- Unit Kotlin MockWebServer TLS test: schema fail-closed; whitelist UI; requestId CSRF; giữ nguyên SEO khác; không gọi POST khi stale hoặc validation hỏng.
- Node targeted regression và i18n vi/en; Fast CI, static check và release hygiene. Không chạy Full CI.
- VPS3 build Kotlin `:core:test`, `:app:assembleDebug`, `:app:lintDebug`; kiểm APK package `com.ismd5.app`, versionCode 8, v2 signing và SHA256.
- Chưa có bằng chứng Android A4 trên thiết bị thật: ADB, App Links, CAPTCHA, session và instrumented UI còn pending.

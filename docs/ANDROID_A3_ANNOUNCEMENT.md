# Android A3 — Quản lý thông báo chung (IsMD5 0.4.3-A3)

## Phạm vi

Màn **Admin Dashboard → Website → Cơ bản** có khối **Thông báo chung** khi tài khoản được server cấp quyền `settings.write`. Cho phép quản lý dạng **văn bản**:
- Bật/tắt thông báo cho khách truy cập.
- Sửa tiêu đề tối đa 160 ký tự; nội dung tối đa 5.000 ký tự (hỗ trợ xuống dòng).
- Xác nhận tác động lên Website trước khi lưu.
- Khi đang dùng định dạng `template`, Android chỉ hiển thị trạng thái và hướng người quản trị sửa trên Website; client không nhận dữ liệu template vào model UI và **không chuyển ngầm từ template sang text**.

## Contract và giới hạn

1. GET `/api/admin/site-settings` trả `announcement.{enabled,title,content,format,version}`; `AdminContract` chỉ tạo `SiteAnnouncement` đã kiểm định. Trường thiếu ở server cũ được coi là không hỗ trợ, không dựng form; trường bất hợp lệ fail-closed.
2. UI và ViewModel kiểm `settings.write` và section SITE. Backend tiếp tục kiểm quyền. Việc bật có thể khiến thông báo công khai ngay, vì vậy có hộp xác nhận.
3. Trước PUT, GET kiểm tra snapshot. Nếu title/content/format/enabled/version đã đổi thì dừng, không ghi đè. Đây chỉ là **preflight best-effort**, không phải atomic compare-and-swap.
4. PUT `/api/admin/site-settings` gửi **chỉ các khóa thực sự thay đổi**: `announcementEnabled`, `announcementTitle`, `announcementContent`; CSRF và session cookie như các tính năng native trước. Không gửi `announcementFormat`, `announcementReshow`, maintenance, credentials, login methods, role, wallet hoặc SEO.
5. Lỗi xung đột thông báo cần tải lại. Không retry PUT khi mạng lỗi vì server có thể đã ghi thành công. Backend giữ quyền kiểm tra cuối và audit logs.
6. Tên IsMD5 lấy từ server, **không hardcode**. Giữ package `com.ismd5.app`, versionCode 9, versionName 0.4.3-A3, cùng chứng chỉ debug trước.

## Nghiệm thu

- Node targeted regressions 33/33 PASS trước khi build; Kotlin MockWebServer HTTPS: csrf/cookies, only changed fields, template fail-closed, stale GET no PUT, giới hạn ký tự và response version. Fast CI, project checks, release hygiene.
- Sau khi Kotlin tests + Compose compile PASS, mới build APK debug và chạy lint, apksigner, kiểm exact package/versionCode/hash.
- Tuyệt đối không bật hoặc sửa thông báo trên production trong quá trình kiểm thử; dùng MockWebServer để thử thao tác ghi.
- **A4 vẫn PENDING** đến khi có thiết bị ADB: giao diện, CAPTCHA/2FA, app links, keyboard, foreground/process death, release signing.

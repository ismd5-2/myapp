# QuangIT Mobile – M1 (2026-10-13)

## Scope

Mobile Shell cho website trên điện thoại và Android TWA, sử dụng Bootstrap/Metronic 8.2.1 và chung API hiện tại.
Bổ sung duy nhất SSR GET /app (pageAuth + Metronic), không thêm API, database, package, dependency, container hoặc cổng; mọi endpoint/logic nghiệp vụ hiện tại không đổi.

- Trang `/app` yêu cầu đăng nhập, render Metronic riêng thay vì homepage `/` do addon/profile tùy biến phục vụ;
  guest chuyển về login rồi quay lại `/app`. Bản TWA/WebAPK mở `/app`, không sửa trang `/` public.
- Dưới 992px: mobile brand/header gọn, logo + tên website + lời chào; menu drawer Metronic cũ mở bằng nút đầu trang,
  giữ tìm kiếm, thông báo, đổi light/dark/system và avatar/account menu.
- Khi đăng nhập hợp lệ và không bị yêu cầu đổi mật khẩu, bottom bar 4 tab: Trang chủ `/app` (không thay trang `/` công khai),
  Tiện ích `/addons/manage`, Thông báo (mở trung tâm thông báo Metronic hiện có), Tài khoản `/profile`.
  Guest và tài khoản đang buộc đổi mật khẩu **không hiện** bottom bar.
- Sử dụng `app:page-loaded` (URL event, vì history push sau event), `app:section-loaded`, và `popstate`
  để đồng bộ active/aria-current. Các nút là liên kết nội bộ, hệ thống AJAX trong `public/js/scripts.js`
  xử lý request và lịch sử; không tạo AJAX router/polling mới.
- Safe area viewport-fit=cover, padding bottom cho content, contrast qua token Metronic/Bootstrap.
  CSS giới hạn breakpoint và `data-mobile-shell="true"`; desktop vẫn dùng sidebar/header/footer gốc.
  Theme kế thừa `data-bs-theme` + toggle hiện hữu, không tạo preference mới.
- Text có khóa `mobile.*` song ngữ, chỉnh được trong Admin Ngôn ngữ. Addon không bị sửa logic/permissions.

## Kiểm thử

Chạy:
`node --test test/unit/mobile-shell.test.js test/unit/admin-page.test.js test/unit/frontend-i18n.test.js test/unit/page-loader.test.js`.
Sau đó kiểm tra cú pháp, format, static và Fast CI trên worktree. **Không chạy Full CI** theo yêu cầu.

Checklist trình duyệt Android 390px và 320px, light/dark/system, vi/en:
1. Login: logo + menu drawer, bottom bar và vùng safe-area, không che cuối trang/biểu mẫu.
2. Trang chủ → Tiện ích → Tài khoản qua AJAX, active và aria-current đúng; nút Thông báo mở inbox từ header.
3. Chuyển tab bảo mật/thông báo trong profile, dùng Back/Forward rồi kiểm bottom bar đồng bộ.
4. Mở menu drawer vào Ví/Giỏ hàng/Giới thiệu/Admin, bottom bar không đánh dấu sai.
5. Logout/guest/forced password: bottom bar không còn; responsive desktop >=992px không thay đổi.
6. Kiểm thao tác theme (light/dark/system), link keyboard focus, không reload đột ngột.

M2 sẽ xây trang dashboard theo bản mô phỏng với dữ liệu ví/cart/affiliate thật. M3 tiếp tục giao diện danh sách addon.
M1 không chứng nhận APK ký hoặc thiết bị thật; kiểm thử TWA/OTA phụ thuộc app build và thiết bị thực theo `docs/MOBILE_TWA.md`.

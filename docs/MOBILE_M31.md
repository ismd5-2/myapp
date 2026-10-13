# QuangIT Mobile M3.1 — 2026-10-14

M3.1 khắc phục giao diện Mobile Shell của M1/M2 dựa theo ảnh Android, không sửa backend, database hay API.

## Thay đổi

- Responsive: reset width/margin của các wrapper kt_app_root/page/wrapper/main/content/content_container
  ở viewport dưới 992px, data-mobile-shell=true. Bỏ offset sidebar, giữ gutter 16px và safe-area.
- Icons: sử dụng Font Awesome đóng gói trong Metronic plugins.bundle.css.
  Dashboard hiển thị icon ví/giỏ hàng/affiliate/lối tắt; addon theo
  id và tên (QR, Profile, Crawler, OSINT, TTS, Link, File, Notes).
- Notifications: dùng DOM inbox và API thông báo cũ trong vùng phía trên
  thanh bottom nav. Nhấn tab Notifications lần hai hoặc Escape để đóng.
  Không còn nút Đóng, vẫn dùng các nút read-all/push/phê duyệt.
- User/moderator: 4 tab; role=admin: 5 tab thêm Quản trị.
- Desktop 992px trở lên: tiếp tục nút chuông và dropdown cũ.
- M3.2 (tìm kiếm, lọc, ghim tiện ích) chưa triển khai.

## Kiểm thử
- node --test test/unit/mobile-shell.test.js test/unit/mobile-dashboard.test.js
- Chromium fixture không truy cập dữ liệu production: 320, 390x844, 1280px,
  user/admin. Kiểm width wrapper đúng viewport, không horizontal overflow,
  icon font có glyph, popup dừng phía trên nav và bấm lại toggle, chuông desktop.
- Chạy CI nhanh và PR GitHub, không chạy Full CI theo yêu cầu.
- Nghiệm thu Android thật/TWA APK cần được xác nhận riêng sau khi có APK đã ký.

## Rollback

Dùng Admin System > Updates như phiên bản website hiện có. Web rollback ảnh hưởng
cả website và ứng dụng TWA vì cùng tải nội dung trực tiếp từ server.

# Mobile M3.2 hotfix — Mô tả xuống dòng / Thông báo tự tải (2026-10-14)

## Phạm vi

- Dashboard `/app` > Tiện ích của bạn: giữ toàn bộ mô tả ở dạng textContent,
  bỏ Bootstrap `text-truncate`, dùng `white-space: normal` và
  `overflow-wrap: anywhere`. Icon/tên/mô tả nằm trong flex item có
  `min-width:0`; chuỗi URL dài cũng xuống dòng, không bị tràn ngang.
- Trung tâm thông báo (mobile/desktop): bỏ nút "Xem thêm", giữ
  `GET /api/notifications/inbox?limit=20&before=...` đang dùng.
  Khi người dùng cuộn qua **80% quãng cuộn của danh sách** (scrollTop /
  (scrollHeight - clientHeight) >= 0.8), tự tải thêm trang kế tiếp.
  Không tải nếu đã hết cursor hoặc request đang chạy; trạng thái đang tải
  là văn bản i18n aria-live, không thêm nút mới.
- Không gọi API mới, không thay backend, DB, cơ chế mark-read, login
  approval, Web Push, quyền người dùng hoặc bottom tabs.
- Script `notifications.js` dùng release SHA thay `v=3` để tránh cache
  cũ khi ứng dụng PWA/TWA mở lại.

## Nghiệm thu

1. Chromium fixture 390px và 320px: tên + mô tả addon dài có URL
   không có khoảng trắng xuống nhiều dòng, `scrollWidth <= innerWidth`.
2. Mobile 390x844px: mở tab Thông báo phía trên footer; hiển thị 20 mục;
   cuộn khoảng 81% → tải trang 2 (40 mục); cuộn 84% → trang cuối (45 mục);
   dispatch scroll nhiều lần không tạo request trùng; không có nút Xem thêm;
   bấm lại Thông báo đóng.
3. Desktop 1280px: chuông header/dropdown bình thường và dashboard không
   tràn ngang; auto-load vẫn gắn với scroll list chung.
4. `node --test test/unit/mobile-notification-autoload.test.js test/unit/mobile-dashboard.test.js test/unit/mobile-shell.test.js`.
5. Fast CI + PR GitHub. Không chạy Full CI theo yêu cầu.
6. Nghiệm thu bằng Android TWA thực vẫn cần kiểm tra riêng sau deploy.

Rollback thông qua Admin System > Updates như các bản website trước.

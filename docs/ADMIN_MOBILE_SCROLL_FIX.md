# QuangIT Admin mobile responsive / infinite-scroll 80% (2026-10-14)

## Các sửa đổi

- Admin > Thống kê > Danh sách khách truy cập: bỏ nút tải thủ công
  "Tải thêm". Dùng lại helper `App.infiniteTable` sẵn có, tự gọi
  trang tiếp theo sau 80% tiến độ cuộn, append dữ liệu, không request
  đồng thời và không poll.
- Admin > Người dùng và Admin > Hệ thống > Email: đổi ngưỡng hiện có
  từ 70% thành 80%, giữ API phân trang và hiển thị trạng thái đang tải.
  Các nút **Trước/Sau** trong bảng có phân trang truyền thống vẫn
  hoạt động như cũ; không thay thành auto append ngoài phạm vi.
- Vẫn kiểm soát quyền API /api/admin/*, không đổi backend hay DB.
  Listener cuộn được hủy khi chuyển tab/đóng trang.
- Các thẻ KPI trong Thống kê & Người dùng, icon tìm kiếm user:
  thay KeenIcons có thể thiếu glyph bằng Font Awesome 6 trong bundle
  Metronic sẵn có; đảm bảo light/dark.
- Footer: dropdown ngôn ngữ là dropup, footer có thêm khoảng đệm theo
  safe-area và chiều cao 4/5 nút điều hướng mobile, menu mở phía trên
  footer không bị che.
- Admin > Ứng dụng Android: cảnh báo TWA fingerprint trong
  `mobile-app-verification-badge` xuống nhiều dòng;
  class được giữ nguyên khi bấm Lưu, không gây tràn mobile.

## Xác minh

- `node --test test/unit/admin-mobile-load-more.test.js`
- Chromium fixture 320px / 390px / desktop 1280px:
  full width, nút đổi ngôn ngữ không bị bottom bar che, dropdown
  mở phía **trên** trigger, glyph Font Awesome thật, cảnh báo dài
  xuống 2–4 dòng ở mobile mà không tràn.
- Chromium fake table: tiến độ cuộn 75% không tải; 84% tải 1 lần,
  cuộn liên tiếp không trùng, trang 2 được append và cleanup dừng listener.
- Fast CI theo GitHub bình thường. **Không chạy Full CI**.

## Chú ý

Khi mở lại PWA/Android TWA, các file frontend có version RELEASE_SHA
được cập nhật từ web server. Chỉ kiểm tra với quyền admin.

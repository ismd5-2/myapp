# QuangIT Mobile M2 — 2026-10-13

## Dashboard thật (không thay backend)

`GET /app` tiếp tục dùng Mobile Shell/Metronic của M1. `views/themes/default/mobile/home.ejs`
hiển thị các widget và shortcut; `public/js/mobile-dashboard.js` dùng AJAX `App.request`,
không tạo API, không sửa database:

| Widget | API có sẵn | Thuộc tính |
|---|---|---|
| Ví | GET /api/wallet | balance (VND) |
| Giỏ hàng | GET /api/shop/cart | sum(items[].quantity), total |
| Affiliate | GET /api/affiliate | users, clicks |
| Tiện ích cá nhân | GET /api/addons | chỉ userEnabled=true + href /addons/{id}; 4 tiện ích gần mở nhất |

Không dùng số 0 giả khi API lỗi: widget chỉ hiện — và thông báo không thể tải.
Các request độc lập `Promise.allSettled`, tránh làm dashboard trắng khi một API hỏng.
Không có polling định kỳ; đồng bộ lại khi quay lại màn hình, visibilitychange và sự kiện
`wallet:changed`, `shop:changed`, `affiliate:changed`, `addons:changed`.
Chống render stale khi người dùng điều hướng AJAX đi khỏi `/app`.
Không đưa dữ liệu nhạy cảm vào cache; sử dụng cookie auth hiện tại.

## Thông báo toàn màn hình trên điện thoại

Ở viewport nhỏ hơn 992px, nút chuông ở header bị ẩn (desktop không thay đổi).
Nút Thông báo dưới màn hình mở lớp `role=dialog` bao trùm viewport, có header Đóng.
Hệ thống chuyển **chính DOM dropdown notification hiện có** vào overlay, không nhân bản
hộp thư, không tạo polling hay gọi API thông báo mới. Những chức năng giữ nguyên:
danh sách phân trang, đánh dấu đã đọc, đánh dấu tất cả, login approval, push subscribe.
Khi đóng hoặc đổi sang desktop, đưa dropdown về đúng chỗ trong header.
`Esc`, focus-trap, `inert` cho app/root giúp người dùng bàn phím thao tác an toàn.
Badge trên bottom nav dùng trạng thái của badge thông báo đã có qua MutationObserver.
Popup xác nhận nằm trên lớp overlay. Nút thông báo cũ tiếp tục hoạt động >=992px.

## Kiểm thử/acceptance

- `node --test test/unit/mobile-dashboard.test.js test/unit/mobile-shell.test.js`.
- Fast CI (không Full CI) theo changed files, i18n parity, static và release hygiene.
- Khách chưa đăng nhập: `/app` redirect đến login; không có bottom nav/JS dashboard.
- Người dùng đăng nhập: ví và cart lấy số thực; API lỗi phải hiện "Chưa thể tải", không báo 0 ₫;
  addon ẩn/tắt không xuất hiện, kiểm liên kết hợp lệ.
- 320px, 390px, 768px mobile: header không có chuông; mở Thông báo từ thanh dưới thì fullscreen
  kể cả safe area, scroll danh sách và nút Đóng; tab sau đóng phản ánh URL; desktop >=992px
  vẫn có chuông/dropdown nhỏ như trước.
- Dark/light/system, Back/Forward, refresh AJAX, keyboard Esc/Tab và thao tác login approvals.
- Kiểm trên Android thật/PWA/TWA trước khi phát hành store; APK chưa ký.

M3 sẽ bổ sung giao diện quản lý/tìm kiếm tiện ích nâng cao; M2 không thay đổi quyền truy cập addon.

## OTA và kiểm thử trình duyệt

Các tệp shell/dashboard CSS/JS có query version dựa trên `RELEASE_SHA` do pipeline deploy đặt,
để mở lại PWA/TWA lấy đúng bản asset mới mà không yêu cầu tăng version APK.
Chromium smoke trên fixture read-only qua Docker: 390x844px, 320x700px và 1280px
(PASS: số ví/cart/referral/addon, không tràn ngang, ẩn chuông mobile/hiện desktop, fullscreen inbox, nút Đóng).
Fixture là môi trường mô phỏng, không thay cho QA tài khoản thật hay APK ký trên thiết bị.

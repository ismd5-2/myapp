# QuangIT Mobile M3.2 — 2026-10-14

## Mục tiêu

Trang Tiện ích mobile (`/addons/manage`) sử dụng Metronic 8.2.1:
tìm kiếm tên/mô tả không phân biệt dấu tiếng Việt, danh mục theo ID/tên,
lọc Tất cả / Đã bật / Đã ghim, lối tắt Ghim yêu thích và Mở gần đây.
Hiển thị icon theo loại addon và tương thích light/dark/i18n vi/en.

Desktop từ 992px vẫn giữ giao diện quản lý addon trước đó, không sửa API nghiệp vụ
addon, middleware xác thực, hoặc quy trình cài đặt addon.

## Dữ liệu và phân quyền

- GET /api/addons là nguồn dữ liệu duy nhất, đã lọc quyền role và quyền truy cập
  thương mại trên server. Có thêm `pinned` (boolean) theo từng user từ `UserAddon`.
- POST /api/addons/:id/pinned với body `{pinned: true|false}`, vẫn qua auth và
  rate limit sẵn có. Kiểm tra addon tồn tại, manager.allowed, commerceAccess.enforce,
  và không cho ghim khi chưa bật addon. Trả JSON bằng res.apiSuccess/res.apiError.
- `UserAddon.pinned` boolean mặc định false: MongoDB tự áp dụng default,
  không cần migration và không thêm dependency.
- `lastOpenedAt` được cập nhật **khi người dùng thực sự mở addon**.
  Bật addon không còn ghi đè lịch sử mở.
- Chọn 4 mục ghim ưu tiên trên Dashboard `/app`, sau đó đến tiện ích gần mở
  nhất. Không sử dụng localStorage để tránh lẫn tài khoản và tránh lệch giữa thiết bị.
- Hạn chế link mở nội bộ theo `/addons/{slug}`, mô tả render bằng textContent,
  không inject HTML.
- Khi API ghi thất bại, giao diện không thay đổi trạng thái và hiện lỗi;
  khi thành công phát `addons:changed` để Dashboard đồng bộ.

## Kiểm thử

- Unit: `node --test test/unit/mobile-addons-m32.test.js test/unit/mobile-dashboard.test.js test/unit/mobile-shell.test.js`.
- Browser smoke Chromium (fixture dữ liệu, không ghi production):
  320/390px: không tràn ngang, icon, search không dấu/dấu, lọc nhóm,
  ghim, recent, bật + ghim.
  1280px: ẩn phần mobile, vẫn hiện desktop manager.
- Fast CI và GitHub PR checks. **Không tự chạy Full CI**.
- Nghiệm thu thêm trên Android thực sau triển khai: admin/user
  chỉ nhìn tiện ích mình có quyền, danh sách ghim giữ trạng thái
  giữa các lần đăng nhập/thiết bị, kiểm dark/light và Back/Forward.

## Rollback

Sử dụng System > Updates để rollback bản website được xác minh,
ảnh hưởng web và TWA cùng lúc. Trường pinned mới không phá vỡ bản cũ
vì MongoDB bỏ qua trường không được sử dụng.

# Website → Cơ bản: Hiệu ứng tải trang (2026-10-14)

Hai lựa chọn cho mọi trang sử dụng layout Metronic (Protected, Profile và trang
Public nào dùng chung layout). Trang công khai do addon cung cấp HTML shell
độc lập không bị ghi đè giao diện ngoài ý muốn.

- **Metronic mặc định:** Logo động `site_logo`, `spinner-border text-primary`,
  text Loading được dịch vi/en; dùng lớp `.page-loader` của Metronic.
  Sau 12 giây hiện thẻ cảnh báo máy chủ phản hồi chậm có nút
  **Tải lại trang** (hard reload) và **Chờ thêm** (tiếp tục tải hiện tại,
  đợi 12 giây nữa rồi báo lại).
- **Skeleton cải tiến:** Card KPI + placeholder chi tiết, shimmer nhẹ và
  màu tương thích dark/light. Bố cục co gọn khi dùng điện thoại. Cũng
  có cảnh báo/tùy chọn chờ nếu tải quá 12 giây.
- **Mặc định khi chưa cài đặt:** `skeleton` để giữ nguyên trải nghiệm
  trước khi admin chủ động chuyển.
- Lưu bằng form có sẵn `Admin Dashboard → Website → Cơ bản → Lưu`.
  API `GET/PUT /api/admin/site-settings` thêm trường `pageLoader`,
  lưu `site_page_loader` trong collection `configs`; backend xác
  thực chính xác hai giá trị `metronic` / `skeleton`, các giá trị khác
  bị HTTP 400. Không sửa API công khai hay schema dữ liệu người dùng.
- `services/view.js` truyền `site_page_loader` từ config cache sang
  `container.ejs` tại mỗi render. `body[data-page-loader-mode]`
  quyết định nội dung loader; `App.loadPage` tiếp tục dùng
  `schedulePageLoader` 120ms và tránh nhấp nháy. Local skeleton
  overlays của Addons cũng hiển thị spinner trong chế độ Metronic.
- Khi lưu, mode đang chọn có hiệu lực với những lần chuyển trang AJAX
  tiếp theo trong tab hiện tại, và với lần tải mới ở mọi client.
- Không thay thế/error bypass middleware auth/CSP, không ép chuyển
  layout độc lập qua AJAX. Không chạy Full CI.

## Test

```bash
node --test test/unit/page-loader-modes.test.js test/unit/page-loader.test.js test/unit/loading-ui.test.js test/unit/site-settings.test.js
```

Chromium test `test/browser/page-loader-modes.browser.test.js`: kiểm
sáu tổ hợp mode × viewport (320/390/1280), dark mode, không tràn ngang,
cảnh báo sau timeout, nút Reload/Wait và reset timeout khi nhấn Wait.
Trong trường hợp dự án đang dùng Chromium Docker, chạy test trong image
ứng dụng với `CHROME_PATH=/usr/bin/chromium-browser`.

Lưu ý: UI không thể phát hiện chắc chắn server đã chết chỉ bằng độ dài
thời gian tải, nên cảnh báo dùng thông điệp "máy chủ đang phản hồi chậm".

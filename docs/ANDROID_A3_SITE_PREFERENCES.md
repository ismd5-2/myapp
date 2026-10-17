# Android A3 — cấu hình Website native 0.4.1-A3

## Phạm vi

Trong nhóm Website → Cơ bản, tài khoản có `settings.read` chỉ xem cấu hình và tài khoản có `settings.write` được đổi tên site như A3 trước, cộng thêm chỉnh sửa bốn trường ít rủi ro:

- Mô tả `description` (tối đa 500 ký tự, không ký tự điều khiển).
- Giao diện `theme`: `system` / `light` / `dark`.
- Hiệu ứng tải `pageLoader`: `metronic` / `skeleton` (Metronic 8.2.1 áp dụng cho Website, không biến app thành WebView).
- Ngôn ngữ mặc định `language`: `vi` / `en`.

Giao diện vẫn có nút lưu tên Website riêng, có hộp thoại xác nhận. Các thiết lập mở rộng có hộp thoại xác nhận riêng; lưu một lần theo thay đổi hiện tại.

## Server contract / an toàn

- Dữ liệu ban đầu từ GET `/api/admin/site-settings`, chỉ dựng `SitePreferences` typed và whitelist. Không render JSON raw hay credential.
- PUT `/api/admin/site-settings` cùng cookie phiên + CSRF, body **chỉ chứa trường đã thay đổi**. Backend kiểm `settings.write`, kiểm tra giá trị, audit; không cấp thêm quyền client.
- Trước PUT đọc lại GET và so khớp cấu hình typed: nếu server đã khác với snapshot thì **không gửi PUT** để giảm ghi đè. Đây không phải CAS atomic vì backend cũ chưa hỗ trợ ETag/revision: vẫn có race rất hẹp giữa GET và PUT. Đợt sau cần backend versioned compare-and-swap nếu muốn đảm bảo chống ghi đè tuyệt đối.
- Bản này cố ý không expose `maintenance`, phiên đăng nhập đơn, bắt buộc xác minh email, thông báo, các loại secret, SMTP, ví, hoàn tiền, phân quyền, sao lưu/phục hồi.
- Phạm vi locale vi/en; nếu site được đặt ngôn ngữ mở rộng ngoài vi/en, UI từ chối schema không tương thích thay vì âm thầm thay đổi.
- Khi client gặp mạng lỗi sau khi gửi PUT thì kết quả có thể chưa rõ. Không tự động gửi lại PUT; quản trị viên tải lại cấu hình server trước khi lưu tiếp.
- Tên thương hiệu IsMD5 vẫn đọc từ `GET /api/system/native-status`. Package chính xác `com.ismd5.app`, versionCode **7**, versionName **0.4.1-A3**, giữ nguyên debug keystore; không làm thay đổi TWA cũ `pro.quangit.app` hoặc tên miền kỹ thuật.

## Test và nghiệm thu

- Node regression kiểm API whitelist, permission, CSRF/preflight, i18n và package; Kotlin mock HTTPS tests kiểm stale snapshot không PUT, chỉ field changed, validation, secrets không render.
- VPS3 `:core:test`, `:app:compileDebugKotlin`, sau đó `:app:assembleDebug`, `:app:lintDebug`; kiểm độc lập apksigner, app id, versionCode, SHA256.
- Không chạy Full CI. Không thay đổi thiết lập production thực tế khi kiểm thử (chỉ MockWebServer).
- A4 Android emulator/thiết bị thật, App Links xác nhận thực, CAPTCHA, process lifecycle và Android release vẫn cần bằng chứng riêng.

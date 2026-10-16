# Android native — A3 dashboard bước đầu (Issue #81)

## Phạm vi phát triển 0.3.0-A3

- A2 tinh chỉnh: không hiện lựa chọn ghi nhớ ở đăng nhập; request `remember=true` vẫn sử dụng API /api/auth/login và vault Android Keystore. Không thay server session policy.
- Đăng ký: thanh đo sức mạnh mật khẩu 4 mức, gợi ý ngắn dưới trường Password; chỉ 8–128 ký tự và xác nhận khớp là điều kiện submit hiện hành từ API. Các tiêu chí chữ hoa/chữ thường, số, ký tự đặc biệt chỉ là gợi ý, không tạo chính sách giả.
- Cold start: biểu tượng và Loading; kết nối hỏng mới hiện “Kết nối thất bại” và chỉ “Thử lại”. Nút “Đăng nhập Quản Trị” chỉ hiển thị khi server xác nhận maintenance. Không còn “Xóa phiên khỏi thiết bị này” trên màn kết nối; API xử lý phiên nội bộ vẫn được giữ.
- `GET /api/system/native-status` (không cache, public, cấp CSRF token đúng middleware) trả `maintenance` và `siteName`; client không tự đoán bảo trì qua timeout. Logo/footer chỉ hiện tên từ server, không có URL.
- Sau khi `/api/auth/me` và `/api/admin/permissions` xác nhận quyền, mở Dashboard Compose native với tab đọc: Overview (`GET /api/admin`), Users (`GET /api/admin/users`), Addons (`GET /api/admin/addons`), System (`GET /api/admin/system/monitor`), Audit (`GET /api/admin/audit`). Tab được ẩn theo effective grants từ server; API vẫn kiểm quyền. Chỉ ánh xạ trường hiển thị theo whitelist.
- Khi foreground/reconnect/thu hồi quyền, ẩn dữ liệu riêng tư trước khi kiểm tra lại phiên. Tab có loading/empty/error/retry; 401/403 khóa UI. Không WebView/TWA.

## Phần A3 còn tiếp sau bản MVP

Các màn native **đọc** ở trên không tương đương đầy đủ tính năng quản trị web. Các thao tác viết user/site/addons, SEO, ví/commerce, email, role/security, Docker, backup, migrations, wallet, LB, crawler và mọi module addon HTML-only vẫn chưa có UI native. Không tuyên bố “toàn bộ 276 API đã native”. A4 nghiệm thu Android thật, emulator, App Links/CAPTCHA provider, giao diện nhiều kích cỡ, notification và release signing vẫn chờ.

## Kiểm tra & phát hành

- Không chạy Full CI khi chưa có yêu cầu.
- Source `android/native` được chuyển từ nhánh Git sang builder VPS3; dùng debug keystore đã được bảo tồn. versionCode 4 / versionName 0.3.0-A3; package `pro.quangit.app.native.dev`, không thay package TWA.
- Trước APK: Kotlin `:core:test`, `:app:compileDebugKotlin`, unit regression Node liên quan, Fast CI. Sau đó `:app:assembleDebug`, `:app:lintDebug` + apksigner/package/version kiểm tra trên VPS3.
- Chỉ nghiệm thu bằng thiết bị thật nếu có bằng chứng thực tế; APK debug không phải release ký production.

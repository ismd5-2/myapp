# ISMD5 Native · Giao diện và xác thực 0.8.0

Gói `com.ismd5.app` trong `android/native` dùng Kotlin và Jetpack Compose. Mã phiên bản là 18. Đối chiếu lại với kho phát hành trước khi cấp bản ký. Các ứng dụng Agent, NotifyVN và TWA giữ nguyên.

## Trang chủ và tài khoản

Ứng dụng mở trang chủ. Tên và các liên kết liên hệ lấy từ hồ sơ công khai trên website qua HTTPS không kèm cookie. Chỉ mở SMS, email, Facebook hoặc Zalo khi người dùng bấm vào nút tương ứng. Nếu trang tùy chỉnh không có các mục này thì vẫn có nút mở website. App không chạy mã HTML hoặc JavaScript của trang.

Sau khi đăng nhập, app gọi cùng API tổng quan với trang /app. Có thể xem ví, giao dịch, nạp tiền, sản phẩm, đơn hàng và phiếu hỗ trợ. Các bước thanh toán và tạo giao dịch, quản lý tiện ích, liên kết giới thiệu, tệp đính kèm và tính năng quản trị nâng cao mở trên website. Trình duyệt dùng phiên riêng. Thông báo trong app được làm mới khi đang mở, còn tùy chọn Web Push điều khiển thông báo trên trình duyệt.

Mục Hồ sơ cho phép đổi tên và mật khẩu, quản lý thông báo, xem hoạt động, tạo Passkey, thay đổi yêu cầu phê duyệt và thu hồi phiên khác. Trên thiết bị mới nhập mã email hoặc chờ thiết bị đang đăng nhập xác nhận rồi bấm Kiểm tra phê duyệt. Mở liên kết không tự duyệt. Kiểm tra IP, thiết bị và thời gian trước khi xác nhận. Vị trí ước tính chỉ được tra cứu khi bấm xem và có thể trống. Thiết bị chưa được xác minh quản trị chỉ nhận giao diện người dùng. Nút Quản trị mới mở bước xác minh thiết bị.

## Passkey

Bản 0.8.0 dùng cùng chứng thư với bản thử 0.7.0. Cả ứng dụng và máy chủ lấy vân tay công khai từ trường `nativeSha256` trong `android/native/review-certificate.json`. Không thay chứng thư của các bản trước. Quan hệ mở URL và quyền chia sẻ thông tin đăng nhập được khai báo riêng. Cấu hình tin cậy của bản review cũ vẫn độc lập.

Máy chủ chọn cấu hình bằng APP_URL chính thức, không dùng Host do máy khách gửi. Tên miền production của bản Native bật mặc định với HTTPS. Các cài đặt khác mặc định tắt. Nếu cần ngừng ngay việc cấp và xác minh thử thách cho bản này, đặt `PASSKEY_NATIVE_ENABLED=false` trong môi trường tiến trình ứng dụng và triển khai lại theo quy trình được duyệt. Khi dùng tên miền riêng, chỉ bật sau khi kiểm tra APK, chứng thư và tên miền tương ứng. Không thay đổi danh sách tin cậy bằng dữ liệu trong yêu cầu của máy khách.

Sau triển khai kiểm tra cả hai URL trên tên miền chính. Phản hồi JSON của `/.well-known/assetlinks.json` phải trả 200 trực tiếp. Quyền `common.get_login_creds` chỉ chứa chứng thư đã cho phép. Gọi `/api/auth/native/capabilities` với tiêu đề `X-Native-Passkey: native`. Những máy khách cũ không gửi tiêu đề vẫn dùng cờ review. Kiểm tra đăng ký và đăng nhập bằng khóa màn hình trên điện thoại thật, thử từ chối, sai mã, mất kết nối và đổi tài khoản. Khi cần rollback dùng quy trình triển khai phiên bản trước và duy trì cùng khóa ký APK.

## Những thay đổi người dùng sẽ thấy

- Biểu tượng ISMD5 mới. Màn đăng nhập, tạo tài khoản, khôi phục, xác minh email, phê duyệt, CAPTCHA, phiên và trạng thái kết nối dùng chung bố cục. Nút hình mắt điều khiển hiển thị mật khẩu.
- Dashboard có thanh công cụ cho thông báo, cài đặt và menu tài khoản. Trong menu này có kiểm tra lại phiên và đăng xuất. Nút làm mới nằm bên cạnh tiêu đề từng mục.
- Bốn nhóm điều hướng và 24 mục được lọc theo quyền hiện hành. Khi chỉ có một nhóm, màn hình ẩn thanh chuyển nhóm. Các lối tắt chỉ xuất hiện khi tài khoản có quyền. Số cột thống kê thay đổi theo chiều rộng và cỡ chữ.
- Màn Người dùng có ô tìm kiếm và nút chi tiết từng tài khoản. Nút Quay lại của Android trở về danh sách. Chỉnh sửa tài khoản, Website, thông báo và bản nháp SEO vẫn cần xác nhận.
- Hộp thư có bộ lọc chưa đọc trên các trang đã tải. Số chưa đọc do máy chủ trả về. Người dùng có thể tải thêm, làm mới và tự đánh dấu đã đọc.
- Mở Cài đặt ứng dụng để xem thử chế độ sáng, tối, theo hệ thống và màu tùy chỉnh. Lưu để áp dụng. Đóng để hủy. Màn cập nhật hiển thị phiên bản, ghi chú, tiến độ và số MB. Đóng màn hình vẫn giữ lượt tải nền.

## Xác thực

- Dùng cookie phiên production có tiền tố `__Host-` và hỗ trợ phiên cũ. Dữ liệu phiên đã ghi được bảo vệ bằng Android Keystore. Khi khởi động lại, app chờ máy chủ nhận diện tài khoản qua `/api/auth/me` trước khi dùng bằng chứng thiết bị. Đăng xuất thành công sẽ xóa dữ liệu phiên và bằng chứng trên máy.
- Trạng thái cho phép đăng ký do máy chủ cung cấp. Người đăng ký tự đánh dấu đồng ý chính sách. Mật khẩu mới cần ít nhất 10 ký tự, hai nhóm ký tự và tối đa 72 byte UTF-8. Mật khẩu đăng nhập hiện tại không áp dụng các giới hạn mới này.
- Tài khoản yêu cầu xác minh email có thể mở liên kết từ hộp thư, dán liên kết hoặc đăng nhập để yêu cầu gửi lại. Xác minh email đi trước đổi mật khẩu bắt buộc và tải quyền.
- Kiểm tra thiết bị Admin qua `/api/auth/admin-access/status` trước khi tải quyền. Khi cần xác nhận thao tác, dùng quy trình riêng của máy chủ. Xác nhận xong phải kiểm tra và gửi lại thay đổi. Ứng dụng không tự phát lại lệnh ghi.
- Tên hiển thị ứng dụng là ISMD5. Tên website trong trình quản trị là dữ liệu thật, độc lập với nhãn ứng dụng. Miền API, chứng chỉ tin cậy và cấu hình App Links giữ nguyên.

## Kiểm tra giao diện

Từ thư mục gốc của repo đã cài phụ thuộc theo lockfile, dùng JDK 17, Gradle 8.13 và SDK 36.

```bash
gradle -p android/native --no-daemon --max-workers=2 :core:test :app:testDebugUnitTest :app:lintDebug
node --test test/unit/android-a3-*.test.js test/unit/android-native-*.test.js test/unit/mobile-app.test.js
```

`MorpheComposeTest` kết xuất màn hình bằng Robolectric API 34 và dữ liệu mẫu. Ảnh nằm trong `android/native/app/build/reports/morphe-ui/`. Không đưa các ảnh chứa thông tin tài khoản thực vào Git.

Trên điện thoại, thử cả tiếng Việt và tiếng Anh, cỡ chữ lớn, giao diện ngang, bàn phím, đổi chủ đề, nút Quay lại, xoay màn hình và mất mạng. Thử User, Admin chỉ đọc và Admin có quyền ghi trên tài khoản thử, kiểm tra trường hợp mất quyền khi màn hình đang mở. Kiểm tra riêng chi tiết tác vụ, hủy lưu, đánh dấu đã đọc và xác nhận cập nhật qua Android.

## Phạm vi nghiệm thu

Trước khi đóng [A4](ANDROID_A4_ACCEPTANCE.md), kiểm tra đăng ký mở và đóng, thiết bị mới, khôi phục phiên sau khi khởi động lại, thu hồi quyền, CAPTCHA, email, mã 2FA và Passkey với đúng chứng chỉ và tài khoản kiểm thử. Kết quả mô phỏng không thay thế kiểm thử trực tiếp trên điện thoại.

Nếu cần hoàn tác trước khi phát hành, hoàn tác thay đổi giao diện trên nhánh nguồn. Sau phát hành, dùng lại mã giao diện đã ổn định với mã phiên bản cao hơn và cùng chứng chỉ. Thực hiện [quy trình OTA](MORPHE_OTA_STANDARD.md).

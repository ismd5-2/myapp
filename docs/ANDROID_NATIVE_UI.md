# ISMD5 Native · Giao diện và xác thực 0.7.0

Gói `com.ismd5.app` trong `android/native` dùng Kotlin và Jetpack Compose. Mã phiên bản dự kiến là 17. Đối chiếu lại với kho phát hành trước khi cấp bản ký. Các ứng dụng Agent, NotifyVN và TWA giữ nguyên.

## Những thay đổi người dùng sẽ thấy

- Biểu tượng ISMD5 mới. Màn đăng nhập, tạo tài khoản, khôi phục, xác minh email, phê duyệt, CAPTCHA, phiên và trạng thái kết nối dùng chung bố cục. Nút hình mắt điều khiển hiển thị mật khẩu.
- Dashboard có thanh công cụ cho thông báo, cài đặt và menu tài khoản. Trong menu này có kiểm tra lại phiên và đăng xuất. Nút làm mới nằm bên cạnh tiêu đề từng mục.
- Bốn nhóm điều hướng và 23 mục được lọc theo quyền hiện hành. Khi chỉ có một nhóm, màn hình ẩn thanh chuyển nhóm. Các lối tắt chỉ xuất hiện khi tài khoản có quyền. Số cột thống kê thay đổi theo chiều rộng và cỡ chữ.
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

API và chính sách trên máy chủ giữ nguyên. Trước khi đóng [A4](ANDROID_A4_ACCEPTANCE.md), kiểm tra đăng ký mở và đóng, thiết bị mới, khôi phục phiên sau khi khởi động lại, thu hồi quyền, CAPTCHA, email, mã 2FA và Passkey với đúng chứng chỉ và tài khoản kiểm thử. Kết quả mô phỏng không thay thế kiểm thử trực tiếp trên điện thoại.

Nếu cần hoàn tác trước khi phát hành, hoàn tác thay đổi giao diện trên nhánh nguồn. Sau phát hành, dùng lại mã giao diện đã ổn định với mã phiên bản cao hơn và cùng chứng chỉ. Thực hiện [quy trình OTA](MORPHE_OTA_STANDARD.md).

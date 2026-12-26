# ISMD5 Native · Giao diện Morphe 0.7.0

Gói `com.ismd5.app` trong `android/native` dùng Kotlin và Jetpack Compose. Mã phiên bản dự kiến là 17. Đối chiếu lại với kho phát hành trước khi cấp bản ký. Các ứng dụng Agent, NotifyVN và TWA giữ nguyên.

## Những thay đổi người dùng sẽ thấy

- Biểu tượng ISMD5 mới. Màn đăng nhập, tạo tài khoản, khôi phục, xác minh email, phê duyệt, CAPTCHA, phiên và trạng thái kết nối dùng chung bố cục. Nút hình mắt điều khiển hiển thị mật khẩu.
- Dashboard có thanh công cụ cho thông báo, cài đặt và menu tài khoản. Trong menu này có kiểm tra lại phiên và đăng xuất. Nút làm mới nằm bên cạnh tiêu đề từng mục.
- Bốn nhóm điều hướng và 23 mục được lọc theo quyền hiện hành. Khi chỉ có một nhóm, màn hình ẩn thanh chuyển nhóm. Các lối tắt chỉ xuất hiện khi tài khoản có quyền. Số cột thống kê thay đổi theo chiều rộng và cỡ chữ.
- Màn Người dùng có ô tìm kiếm và nút chi tiết từng tài khoản. Nút Quay lại của Android trở về danh sách. Chỉnh sửa tài khoản, Website, thông báo và bản nháp SEO vẫn cần xác nhận.
- Hộp thư có bộ lọc chưa đọc trên các trang đã tải. Số chưa đọc do máy chủ trả về. Người dùng có thể tải thêm, làm mới và tự đánh dấu đã đọc.
- Mở Cài đặt ứng dụng để xem thử chế độ sáng, tối, theo hệ thống và màu tùy chỉnh. Lưu để áp dụng. Đóng để hủy. Màn cập nhật hiển thị phiên bản, ghi chú, tiến độ và số MB. Đóng màn hình vẫn giữ lượt tải nền.

## Kiểm tra giao diện

Từ thư mục gốc của repo đã cài phụ thuộc theo lockfile, dùng JDK 17, Gradle 8.13 và SDK 36.

```bash
gradle -p android/native --no-daemon --max-workers=2 :core:test :app:testDebugUnitTest :app:lintDebug
node --test test/unit/android-a3-*.test.js test/unit/android-native-*.test.js test/unit/mobile-app.test.js
```

`MorpheComposeTest` kết xuất màn hình bằng Robolectric API 34 và dữ liệu mẫu. Ảnh nằm trong `android/native/app/build/reports/morphe-ui/`. Không đưa các ảnh chứa thông tin tài khoản thực vào Git.

Trên điện thoại, thử cả tiếng Việt và tiếng Anh, cỡ chữ lớn, giao diện ngang, bàn phím, đổi chủ đề, nút Quay lại, xoay màn hình và mất mạng. Thử User, Admin chỉ đọc và Admin có quyền ghi trên tài khoản thử, kiểm tra trường hợp mất quyền khi màn hình đang mở. Kiểm tra riêng chi tiết tác vụ, hủy lưu, đánh dấu đã đọc và xác nhận cập nhật qua Android.

## Phạm vi nghiệm thu

Bản giao diện giữ nguyên API, kho lưu phiên, chính sách quyền và cơ chế tải, xác minh, cài đặt. Trước khi nghiệm thu [A4](ANDROID_A4_ACCEPTANCE.md), cần xử lý riêng các khác biệt về cookie phiên production, đồng ý khi đăng ký, gửi lại email và xác minh thiết bị Admin. Thử lại với đúng chứng chỉ, nhà cung cấp và tài khoản kiểm thử. Chưa xác nhận bản cài trên thiết bị thật.

Nếu cần hoàn tác trước khi phát hành, hoàn tác thay đổi giao diện trên nhánh nguồn. Sau phát hành, dùng lại mã giao diện đã ổn định với mã phiên bản cao hơn và cùng chứng chỉ. Thực hiện [quy trình OTA](MORPHE_OTA_STANDARD.md).

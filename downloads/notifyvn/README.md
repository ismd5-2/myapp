# NotifyVN 0.1.23 · Android 8 trở lên

[Tải NotifyVN 0.1.23](https://raw.githubusercontent.com/ismd5-2/myapp/notifyvn-dist/downloads/notifyvn/NotifyVN-0.1.23.apk) · [SHA-256](SHA256SUMS) · [Mã nguồn](https://github.com/ismd5-2/myapp/tree/ac7e9b593ec9525132fcbb5640d459ab2df71eff/android/notifyvn)

**Bản 0.1.23 dùng khóa ký mới. Hãy xuất cấu hình và chuẩn bị khóa ghép nối trước khi gỡ 0.1.22 rồi cài lại từ tệp APK.** Bản cũ có thể báo lỗi chữ ký khi tự động tải. Để chỉ kiểm tra phiên bản, tắt **Tự động tải phiên bản mới** rồi chọn **Kiểm tra cập nhật ngay**.

Gỡ ứng dụng sẽ xóa lịch sử và mốc đồng bộ trên máy. Sau khi cài, nhập lại cấu hình, cấp quyền đọc thông báo và ghép nối lại nếu có dùng dịch vụ nhận tin từ máy chủ. Để tiếp tục nhận bản mới từ kênh này, vào **Cài đặt → Thay đổi nguồn cập nhật** và dán địa chỉ bên dưới vào ô nguồn cập nhật.

```text
https://raw.githubusercontent.com/ismd5-2/myapp/notifyvn-dist/downloads/notifyvn/latest.json
```

## Thay đổi trong bản 0.1.23

- Bộ đọc tự khởi động lại khi bị treo. Ứng dụng thử kết nối lại khi dịch vụ nhận thông báo bị ngắt và vẫn còn quyền.
- Trang chủ hiển thị trạng thái nhận tin, giọng đọc và số tin chờ. Bạn có thể khởi động lại bộ đọc hoặc xem nhật ký 24 sự kiện gần nhất.
- Giao diện sáng và tối mới. Ứng dụng dừng đọc khi có cuộc gọi hoặc khi ngắt tai nghe ở chế độ chỉ đọc qua tai nghe.

Gói `com.ismd5.notifyvn` có mã phiên bản 24. SHA-256 của chứng chỉ ký là `00e15a8b90b824273eb44d19a1f28cd817122efdd0f99ef1e1e7a9a86ec8c3fb`.

[Bản trước 0.1.22](https://raw.githubusercontent.com/ismd5-2/myapp/notifyvn-dist/downloads/notifyvn/NotifyVN-0.1.22.apk) dùng chứng chỉ ký khác.

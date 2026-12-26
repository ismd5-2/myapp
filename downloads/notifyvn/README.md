# NotifyVN 0.1.24 · Android 8 trở lên

[Tải NotifyVN 0.1.24](https://raw.githubusercontent.com/ismd5-2/myapp/notifyvn-dist/downloads/notifyvn/NotifyVN-0.1.24.apk) · [SHA-256](SHA256SUMS) · [Mã nguồn](https://github.com/ismd5-2/myapp/tree/479743e31ba7984950c675e4b57b62d3398ae8b7/android/notifyvn)

**Từ bản 0.1.23** — Mở **Cài đặt → Kiểm tra cập nhật ngay**, tải bản 0.1.24 và xác nhận cài đặt. Hai bản dùng cùng khóa ký. Giữ nguyên ứng dụng đang cài để giữ dữ liệu.

**Từ bản 0.1.22** — Khóa ký đã đổi từ bản 0.1.23. Xuất cấu hình và chuẩn bị khóa ghép nối trước khi gỡ ứng dụng. Lịch sử và mốc đồng bộ trên máy sẽ bị xóa. Sau khi cài mới, nhập lại cấu hình, cấp quyền đọc thông báo và ghép nối lại nếu dùng dịch vụ nhận tin từ máy chủ.

## Chống đọc lặp

- Bộ lọc kiểm tra trước khi ghi lịch sử và xếp hàng đọc, kể cả khi dịch vụ kết nối lại.
- Ứng dụng dùng thông tin gốc của tin và thời điểm gửi nếu có để phân biệt những tin có câu đọc giống nhau.
- Khi ứng dụng gửi thiếu thông tin phân biệt, hai tin giống hệt nhau đến gần nhau vẫn có thể bị gộp.

Để dùng kênh này, vào **Cài đặt → Thay đổi nguồn cập nhật** và nhập địa chỉ bên dưới.

```text
https://raw.githubusercontent.com/ismd5-2/myapp/notifyvn-dist/downloads/notifyvn/latest.json
```

Gói `com.ismd5.notifyvn` có mã phiên bản 25. SHA-256 của chứng chỉ ký là `00e15a8b90b824273eb44d19a1f28cd817122efdd0f99ef1e1e7a9a86ec8c3fb`.

[Bản 0.1.23](https://raw.githubusercontent.com/ismd5-2/myapp/notifyvn-dist/downloads/notifyvn/NotifyVN-0.1.23.apk) · [Bản 0.1.22](https://raw.githubusercontent.com/ismd5-2/myapp/notifyvn-dist/downloads/notifyvn/NotifyVN-0.1.22.apk)

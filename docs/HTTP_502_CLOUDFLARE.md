# Trang HTML 502 qua Cloudflare

Nginx dùng bản đã xuất từ **Trang lỗi HTTP**. Nếu thiếu bản xuất, dùng bản đóng gói
`deploy/error-pages/502.html`. Trước khi cấu hình ở Cloudflare, kiểm kê hostname
proxy thuộc hệ thống trong từng zone, kiểm tra cấu hình hiện hữu và thử trên
hostname cách ly. Cung cấp mẫu HTML 502 đã xuất qua một URL HTTPS trả HTTP 200 để
Cloudflare lưu thành mẫu. Nếu zone đã có `/.well-known/http-error-502.html`, có
thể dùng URL này.

- **Free.** Dùng `deploy/cloudflare/wrangler.toml` để đóng gói Worker từ cùng tệp
  502. Khi phát hành mẫu tùy chỉnh, tải mẫu HTML 502 đã xuất về một bản sao thư mục
  triển khai và thay tệp `deploy/error-pages/502.html` trong bản sao đó trước
  khi đóng gói. Kiểm tra qua `wrangler deploy --dry-run --config deploy/cloudflare/wrangler.toml`.
  Gắn route cho từng hostname được proxy sau khi thử nghiệm. Đặt chế độ
  `fail open` cho route của Worker chỉ dùng để hiển thị trang lỗi. Kiểm tra
  lưu lượng tài khoản với hạn mức Workers Free trước khi bật. Đối chiếu route
  Worker đã có để xử lý xung đột và giữ bản trước để quay lui.
- **Pro, Business, Enterprise.** Tạo Custom Error Asset từ URL mẫu nói trên.
  Tạo **Custom Error Rule** ở zone, giới hạn hostname thuộc hệ thống, dùng
  biểu thức dưới đây và chọn asset đã nạp. Giữ trống tùy chọn đổi mã HTTP.
  Sau khi xuất mẫu mới, lưu rồi nạp lại asset. Lưu bản rule trước khi bật
  để có thể khôi phục nhanh.

```text
(http.response.code eq 502 and http.request.method in {"GET" "HEAD"} and
 any(http.request.headers["accept"][*] contains "text/html") and
 (not any(http.request.headers.names[*] eq "sec-fetch-dest") or
  any(http.request.headers["sec-fetch-dest"][*] eq "document")) and
 not any(http.request.headers.names[*] eq "upgrade") and
 not (http.request.uri.path eq "/api" or starts_with(http.request.uri.path, "/api/") or
      http.request.uri.path eq "/socket.io" or starts_with(http.request.uri.path, "/socket.io/")))
```

Xác minh trên hostname cách ly với các ca 502, 503, API JSON và WebSocket.
Kiểm tra trang tải được khi origin ngừng phản hồi. Ghi riêng các lỗi phát
sinh trước khi Cloudflare có thể thực thi Worker hoặc rule. Kiểm thử đường
quay lui bằng cách gỡ route của Worker này hoặc vô hiệu hóa rule mới.

[Cloudflare Custom Errors](https://developers.cloudflare.com/rules/custom-errors/) ·
[Cloudflare Workers Routes](https://developers.cloudflare.com/workers/configuration/routing/routes/)

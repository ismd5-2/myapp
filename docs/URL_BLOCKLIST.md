# URL Blocklist

## Sử dụng trong Trung tâm phòng thủ

1. Mở **Trung tâm phòng thủ → Danh sách chặn URL**. Quyền `security.read` cho phép xem, lọc, mô phỏng request và kiểm tra zone đã cấu hình. Quyền `security.write` và xác thực quản trị gần đây áp dụng cho sửa, xóa, khôi phục và thử đồng bộ. Thao tác từ trình duyệt dùng CSRF của Admin.
2. Thêm đường dẫn hoặc URL tuyệt đối thuộc hostname trong `site_url` hoặc `APP_URL`. Chọn phương thức HTTP và các lớp mong muốn. Hệ thống được chọn mặc định. `/xmlrpc.php` xuất hiện dưới dạng bản nháp ở phiên bản 0 khi đã có hostname. Có thể lưu ghi chú hoặc dùng bản nháp để xem trước.
3. Nhập URL và phương thức mẫu để xem lớp Hệ thống theo chính sách mong muốn và bản đang nạp của process hiện tại. Cảnh báo webhook, callback, API và tài nguyên dựa trên hình dạng đường dẫn. Kiểm tra route ứng dụng và cấu hình hạ tầng trước khi bật.
4. Sau khi lưu, xem phiên bản mong muốn và phiên bản đã xác minh trên các node web. Khi Redis gián đoạn, node giữ bản hợp lệ và đọc bản mới từ MongoDB trong tác vụ nền. Dùng **Thử đồng bộ Hệ thống** để kích hoạt cache rebuilder và xem kết quả trong Trung tâm tác vụ.
5. Tắt quy tắc từ menu thao tác hoặc mở lịch sử để khôi phục nội dung cũ thành phiên bản mới. Mỗi lần lưu/xóa/khôi phục tạo snapshot và audit. Lịch sử trong tab hiển thị 30 phiên bản gần nhất cùng bản nháp 0.

Bản này dùng khớp chính xác, phân biệt hoa/thường và giữ dấu `/` cuối. `/xmlrpc.php?foo=bar` khớp với `/xmlrpc.php`. `/XMLRPC.php`, `/xmlrpc.php/` và `/%78mlrpc.php` là các đường dẫn khác. Quy tắc khai báo dùng đoạn ASCII chuẩn, tối đa 512 ký tự, tối đa 250 mục mỗi snapshot. Trang chủ, các namespace Admin/Auth, setup, Socket.IO và health/readiness/CSRF thiết yếu được bảo vệ.

## Nguồn và đường đi

| Đường vào theo cấu hình repository | Chủ sở hữu | Phạm vi |
| --- | --- | --- |
| HTTP(S) trực tiếp tới Node hoặc qua reverse proxy giữ Host | QuangIT, `server.js` và `app.js` | Hệ thống xử lý trước body parsers, cookie, static, auth, request log, API monitor, SLO và Trung tâm phòng thủ. OpenTelemetry bỏ trace mạng vào đối với request đã khớp. |
| `/socket.io/` | Socket.IO/Engine.IO gắn vào listener Node | Transport và upgrade dùng luồng riêng. Đường dẫn được bảo vệ khi tạo quy tắc. |
| Readiness cho Fleet qua socket Unix hoặc loopback của VPS peer | `services/internalReadiness.js` | Listener nội bộ, đọc trạng thái startup MongoDB/Blocklist và các điều kiện readiness từ core. |
| Virtual host theo mẫu `quangit.pro` và các đường Fleet/LB | aaPanel, bộ điều khiển Fleet/LB hoặc Nginx Manager nếu đối tượng được cấp quyền | Tab sinh cấu hình theo hostname. Việc xác nhận virtual host, quyền ghi, thế hệ worker, độ bền qua deploy và rollback thuộc môi trường đang phục vụ. |
| Hostname proxied qua Cloudflare | Zone WAF của Cloudflare | Kiểm tra đọc được zone, hostname, DNS proxy, gói, số rule Custom hiện có và rule Skip. Tab sinh biểu thức theo hostname với tối đa 4.096 ký tự mỗi biểu thức. |

Tệp `deploy/nginx.quangit.conf.example` giữ `Host` khi proxy tới Node. Nginx đọc `$request_uri` và Cloudflare preview dùng `raw.http.request.uri.path` để giữ hợp đồng khớp đường dẫn Express. Nguồn này xác định phạm vi cấu hình trong repository. Việc kiểm kê ingress đang nhận traffic và quyền trên zone cần thực hiện trên host/zone được chọn.

## Tích hợp Nginx trong môi trường quản lý đã xác minh

- Đặt khối `map` ở ngữ cảnh `http` và kiểm tra host trong cấu hình sinh ra trước khi đặt đoạn `return 403` trong virtual host. Dùng `$request_uri` cho điều kiện log để giữ quyết định khi Nginx đi tới `error_page`.
- Gắn điều kiện `if=$...` vào directive `access_log` đang dùng ở cấp `server` và các `location` có cấu hình log riêng, kể cả đích `error_page`. Giữ định dạng và đích log hiện có.
- Nếu Nginx cần lọc cả phản hồi 403 do QuangIT chặn, khai báo `URL_BLOCKLIST_TRUSTED_PROXY_CIDRS` cho địa chỉ socket peer của proxy nội bộ tin cậy. Proxy công khai phải ẩn `X-Origin-URL-Blocklist` trong các location proxy tới QuangIT. Giữ header này giữa các proxy nội bộ có tham gia lọc. Xác minh 403 từ nguồn khác vẫn xuất hiện theo chính sách log hiện có.
- Dùng luồng preview/validate/reload và rollback của bộ quản lý đang sở hữu virtual host. Kiểm tra probe khớp, hàng xóm, access log cuối cùng và sự hiện diện của cấu hình sau khi tái sinh. Giao diện Blocklist cung cấp bản xem trước cấu hình ở giai đoạn này.

## Kiểm thử

- `node --require ./test/helpers/env.js --test test/unit/url-blocklist.test.js` chạy mẫu đường dẫn, middleware sớm, phân quyền, generator và kiểm tra zone qua fixture.
- `test/integration/url-blocklist-mongo-redis.test.js` dùng MongoDB trên loopback với database `url_blocklist_test` và Redis loopback dùng riêng. Truyền `URL_BLOCKLIST_TEST_MONGO` và `URL_BLOCKLIST_TEST_REDIS` tương ứng. Fixture chạy hai tiến trình web, bộ thu trace cục bộ và Redis Monitor.
- Nghiệm thu trên hostname triển khai cần kiểm tra từng ingress, quyền ghi WAF, log qua nhiều proxy và đối chiếu phiên bản từng node. Lựa chọn Nginx/Cloudflare đi cùng Hệ thống hiển thị **Áp dụng một phần** khi lớp biên đang ở chế độ xem trước. Quy tắc chỉ chọn lớp biên có thể lưu nháp.

# Triển khai Production từ trang Cập nhật · 1.188.0

Mở **Admin → Hệ thống → Phát hành → Cập nhật**. Quyền `updates.read` cho phép theo dõi. Kiểm tra phiên bản, triển khai và quay lui cần `updates.write`.

1. Chọn **Kiểm tra cập nhật** để lấy lại thông tin bản đích, CI, khóa và lịch sử. Nếu dữ liệu xác minh đã quá 90 giây, kiểm tra lại. Đối chiếu phiên bản và SHA đang chạy với SHA trên `main`. Dùng **Xem lượt CI** khi có liên kết hợp lệ cho đúng bản đích.
2. Mở **Chi tiết phạm vi cập nhật**. Kiểm tra tình trạng Fleet, tệp thay đổi, migration, dung lượng sao lưu và phương án khôi phục. Khi có khóa hoặc lượt chưa kết thúc, kiểm tra tác vụ đó trước. Lý do chặn nằm cạnh nút triển khai.
3. Chọn **Triển khai ngay**. Đọc lại repository, SHA đích đầy đủ, tác động và thông báo bảo trì trước khi xác nhận và xác thực. Nếu nguồn, bản đang chạy hay phạm vi thay đổi, hãy kiểm tra lại từ đầu. Máy chủ vẫn kiểm tra điều kiện trước khi thực hiện.
4. Theo dõi lượt đang chạy phía trên bộ lọc. Nếu mất kết nối hoặc chưa có mã lượt GitHub, làm mới để đối chiếu trước khi gửi thêm yêu cầu. Bộ lọc lịch sử nhận phần đầu SHA hoặc `#` kèm mã lượt, trạng thái, nguồn và ngày theo múi giờ website. Số đếm chỉ tính các lượt đã kết thúc trong dữ liệu gần đây.
5. Mở **Xem tiến trình** để đọc các bước, nhật ký và biên nhận. Khi biên nhận khớp với lượt chạy, đối chiếu SHA trước triển khai, SHA yêu cầu và SHA máy chủ ghi nhận. Chờ xác minh bản đang chạy, health, readiness và kết quả kiểm tra dịch vụ trước khi kết luận thành công.

Nếu SHA lệch hoặc xác minh thất bại, giữ lại mã lượt và lần thử để tra nhật ký. Kiểm tra bản sao lưu và tính tương thích migration trước khi dùng chức năng quay lui. Quay lui mã nguồn không hoàn tác thay đổi dữ liệu.

# Bảo trì tự động khi triển khai production · 1.157.2

Bước 1 là xác minh bản phát hành. Khi Admin gửi yêu cầu thành công, ứng dụng bật bảo trì ngay. Khi quy trình GitHub bắt đầu xác minh, nó gửi tín hiệu OIDC qua địa chỉ HTTPS trong `ISMD5_PUBLIC_ORIGIN`. Khi chưa đặt biến này, quy trình dùng `https://quangit.pro` theo website production đã cấu hình. Cấu hình này phải trùng với tên miền công khai ứng dụng dùng cho báo cáo CI. Kiểm tra dòng `Production update notice accepted (start)` trong nhật ký. Tín hiệu gắn với kho mã, nhánh main, mã nguồn, lần chạy và hành động. Khi xác minh lỗi hoặc bị hủy, quy trình gửi tín hiệu kết thúc cho đúng lần chạy.

Ứng dụng cũng đọc trạng thái triển khai từ máy chủ quản lý. Nếu không nhận được tín hiệu, thời điểm mở hộp thoại phụ thuộc vào lần đọc trạng thái tiếp theo. Khi máy chủ nhận bàn giao, tệp trạng thái triển khai giữ bảo trì qua lúc thay phiên bản và quay lui. Một thông báo kết thúc đến trễ không thể tắt trạng thái của máy chủ. Bảo trì thủ công vẫn độc lập.

Từ 1.216.3, tài khoản có vai trò `admin` tiếp tục xem tiến trình và đọc dữ liệu trên mọi trang mà không bị hộp thoại “Hệ thống đang cập nhật” che màn hình. Lối đăng nhập quản trị khẩn cấp vẫn mở. Người dùng thường, kể cả người được cấp quyền quản trị riêng lẻ, và khách vẫn thấy hộp thoại. Khi chuyển máy chủ, kết nối có thể gián đoạn tạm thời.

Từ 1.157.2, website và trang standalone nhận `release:update` qua Socket.IO. Khi socket đang kết nối, chuyển tab, trở lại trang hoặc mở hộp thoại cập nhật đều không gọi `/api/system/native-status`. Nếu phản hồi 502, 503 hoặc 504 có `X-Production-Update: 1` đến muộn, trang hỏi lại một lần qua sự kiện `release:status` để tránh khóa trang sau khi cập nhật đã kết thúc.

Chỉ khi mất kết nối, kết nối thất bại hoặc không tải được Socket.IO, tab đang hiển thị mới dùng HTTP. Lần kiểm tra đầu tiên sau 0,5 giây, các lần tiếp theo cách nhau 15, 30 rồi tối đa 60 giây. Khi hộp thoại mở, tab kiểm tra mỗi 4 giây để sớm cho phép nhập liệu trở lại. Tab ẩn tạm dừng kiểm tra. Khi kết nối lại, trình duyệt hủy yêu cầu HTTP đang chờ và nhận trạng thái từ máy chủ qua socket. Lỗi mạng không tự đóng hộp thoại.

Để kiểm tra, tải lại trang sau khi cài bản mới, mở Network và lọc `native-status`. Khi socket hoạt động, bộ lọc phải trống ngay cả khi đổi tab. Trên môi trường thử nghiệm, ngắt socket trong khi vẫn cho phép HTTP và kiểm tra yêu cầu dự phòng. Kết nối lại và xác nhận các yêu cầu dừng hẳn.

- Thư mục dùng chung `locales/runtime` phải được gắn vào các tiến trình web. Tệp tạm `.managed-production-update` được làm mới mỗi 20 giây và thuộc nhóm tệp loại trừ khỏi sao lưu. Khi tiến trình triển khai bị ngắt đột ngột, ứng dụng bỏ qua tín hiệu sau 90 giây kể từ lần làm mới cuối. Kiểm tra khóa triển khai, nhật ký và trạng thái khôi phục trước khi xử lý tệp còn sót.
- Website gửi trạng thái qua Socket.IO khi thay đổi và khi kết nối lại. Giữ nguyên tab để tiếp tục nhập liệu. Hộp thoại không ghi bản nháp vào bộ nhớ trình duyệt và không gửi lại thao tác ghi. Tải lại hoặc đóng tab có thể làm mất nội dung chưa lưu. Tab đã mở từ trước khi cài 1.145.0 cần tải phiên bản hỗ trợ tính năng trước lần cập nhật kế tiếp.
- Mở một tab mới khi triển khai để kiểm tra trang bảo trì HTTP 503. `/api/system/native-status` báo `productionUpdate` cho lần triển khai và `maintenance` cho trạng thái tổng hợp. Health và readiness vẫn phục vụ kiểm tra máy chủ. Các phản hồi 503 có `X-Production-Update: 1` được loại khỏi mẫu so sánh canary, vẫn phải đạt số mẫu thực tế theo chính sách.
- Trong khoảng chuyển container, Nginx Fleet chọn `deploy/error-pages/updating.html` cho lỗi cổng HTML khi tín hiệu còn hạn và đọc được trang tĩnh. API và Socket.IO vẫn nhận JSON. Nginx ngoài Fleet cần áp dụng [cấu hình mẫu](../deploy/nginx-error-pages.conf.example), kiểm tra quyền đọc tệp và chạy `nginx -t` trước khi nạp lại. Nếu ứng dụng và bản dự phòng đều ngừng phục vụ, người dùng phải chờ kết nối lại.

## Giới hạn 90 giây và khởi động lại

Tín hiệu sớm của bước xác minh được ứng dụng xử lý riêng và hết hạn sau 90 giây nếu không được làm mới. Nginx chỉ dùng tín hiệu trên máy chủ. Sau khi bàn giao, cả Node và Nginx chỉ nhận tệp thường có mtime dương. Tuổi tệp phải từ −5.000 ms đến dưới 90.000 ms. Đồng bộ đồng hồ giữa các máy. Khởi động lại vẫn dùng mtime cũ, không tạo thêm 90 giây. SIGKILL có thể để lại tệp. Hết hạn chỉ tắt thông báo cập nhật, không kết luận triển khai thành công, tự gỡ khóa hay xóa trạng thái cần khôi phục.

Node theo dõi thay đổi và đọc lại mỗi 2 giây. Lỗi đọc tạm thời chỉ giữ lần gia hạn đã thấy đến hạn gốc. Bộ hẹn giờ phát trạng thái hết hạn kể cả khi lần đọc tiếp theo chưa trả về. Tab đang mất kết nối chờ trạng thái xác nhận khi nối lại. Bộ triển khai thử lại khi lần ghi nhịp lỗi và chỉ cập nhật tệp đã mở.

## Cài njs khi chuyển VPS hoặc cập nhật

Bộ cài nguồn chạy bằng quyền root, Standalone HTTPS trực tuyến, triển khai AWS và Compose cũ dùng chung `standalone-installer/nginx_update.py`. Bộ cài kiểm tra lại kể cả khi Nginx và Certbot đã có sẵn. Trên máy cài trực tiếp chỉ có Docker, chưa có Nginx, bước này được bỏ qua. Chạy lại bộ cài khi bổ sung Nginx. Máy phụ Fleet không cần cài mô-đun nếu chỉ chạy ứng dụng.

Trên Ubuntu và Debian, APT tính trước các thay đổi, kiểm tra gói `libnginx-mod-http-js` với chính Nginx của máy và cài qua kho đã cấu hình. Từ chối nâng cấp hoặc gỡ Nginx. Nếu kho đã làm mới vẫn không có gói, bộ cài cảnh báo và Fleet trả trang lỗi thường. Đã gặp trường hợp này với kho mặc định của Ubuntu 22.04. Trên máy dùng DNF, bộ cài tìm gói chứa mô-đun qua kho có kiểm tra chữ ký. aaPanel chỉ dùng mô-đun tương thích sẵn có của chính nó. Không dùng gói Nginx hệ thống thay cho bản tùy biến. Cài đặt offline không tải gói từ mạng.

Nếu gặp lỗi, xem thông báo bước chuẩn bị njs, kiểm tra kho gói, quyền và `nginx -t` rồi chạy lại. Không ghi đè script khác nội dung. Bộ cài không sửa vhost tùy biến hay thay đổi quy tắc Cloudflare. Standalone dùng volume riêng và không có tệp của bộ triển khai nguồn. Bước chuẩn bị mô-đun không tự tạo tín hiệu hay bật bảo trì ở đó.

## Điều kiện cho trang dự phòng HTML

1. Xác minh Nginx từng lớp hỗ trợ mô-đun HTTP njs đúng ABI. Bộ cài tự đặt bản đã kiểm tra của `standalone-installer/production-update.mjs` ở `/etc/nginx/ismd5-production-update.mjs`, ngoài thư mục có thể bị thay khi rollback. Mô-đun và script phải do quản trị hệ thống kiểm soát. Dùng đường dẫn cục bộ trên máy chính vì Nginx đọc đồng bộ khi xử lý lỗi HTML. Không dùng mount mạng có thể treo cho đường dẫn này.
2. Với Nginx ngoài Fleet, nạp `ngx_http_js_module.so` một lần ở cấp chính nếu chưa nạp, rồi áp dụng cấu hình mẫu. Giữ các nhánh JSON riêng cho mọi location API và Socket.IO, kể cả location chính xác. Không bật chặn lỗi upstream toàn cục. Nếu không có njs, bỏ hai dòng `js_import`, `js_set` và đặt `set $ismd5_update_active 0;` trong server để dùng trang lỗi thường.
3. Fleet sinh nginx.conf riêng. Mặc định tìm `/usr/lib/nginx/modules/ngx_http_js_module.so` và script ở bước 1. Nếu dùng đường dẫn khác, khai báo cả `productionUpdateNjs.module` và `productionUpdateNjs.script` trong cấu hình máy chính. Thiếu tệp khi sinh cấu hình sẽ dùng trang lỗi thường. Có tệp nhưng sai ABI hoặc sai cú pháp phải dừng ở bước kiểm tra cấu hình. Không nạp lại khi kiểm tra thất bại.
4. Trước khi phát hành, kiểm tra quyền của worker, chạy `nginx -t` cho cả hai cấu hình, xác minh trang cập nhật với nhịp mới và trang lỗi thường khi hết hạn. Không hạ điều kiện canary. Cấu hình cũ đang chạy không tự đổi chỉ vì mẫu trong Git thay đổi. Khi quay về agent cũ, kiểm tra lại quy tắc vì agent đó có thể sinh lại điều kiện chỉ kiểm tra tệp tồn tại.

Kiểm thử riêng trong mạng cách ly bằng tài khoản không đặc quyền với Python 3, PHP CLI, Nginx và njs. Chạy `NJS_MODULE=/duong/dan/ngx_http_js_module.so python3 scripts/verify-production-update.py`. Bộ thử chỉ dùng thư mục tạm, cổng loopback và tiến trình Nginx tự khởi tạo.

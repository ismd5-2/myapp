# URL Blocklist

## Sử dụng trong Trung tâm phòng thủ

1. Mở **Trung tâm phòng thủ → Danh sách chặn URL**. Quyền `security.read` cho phép xem, lọc, mô phỏng request và kiểm tra zone đã cấu hình. Quyền `security.write` và xác thực quản trị gần đây áp dụng cho sửa, xóa, khôi phục và thử đồng bộ. Thao tác từ trình duyệt dùng CSRF của Admin.
2. Thêm đường dẫn hoặc URL tuyệt đối thuộc hostname trong `site_url` hoặc `APP_URL`. Chọn phương thức HTTP và các lớp mong muốn. Hệ thống được chọn mặc định. `/xmlrpc.php` xuất hiện dưới dạng bản nháp ở phiên bản 0 khi đã có hostname. Có thể lưu ghi chú hoặc dùng bản nháp để xem trước.
3. Nhập URL và phương thức mẫu để xem lớp Hệ thống theo chính sách mong muốn và bản đang nạp của process hiện tại. Cảnh báo webhook, callback, API và tài nguyên dựa trên hình dạng đường dẫn. Kiểm tra route ứng dụng và cấu hình hạ tầng trước khi bật.
4. Sau khi lưu, xem phiên bản mong muốn và phiên bản đã xác minh trên các node web. Khi Redis gián đoạn, node giữ bản hợp lệ và đọc bản mới từ MongoDB trong tác vụ nền. Dùng **Thử đồng bộ Hệ thống** để kích hoạt cache rebuilder và xem kết quả trong Trung tâm tác vụ.
5. Tắt quy tắc từ menu thao tác hoặc mở lịch sử để khôi phục nội dung cũ thành phiên bản mới. Mỗi lần lưu/xóa/khôi phục tạo snapshot và audit. Lịch sử trong tab hiển thị 30 phiên bản gần nhất cùng bản nháp 0.
6. Mở **Xem cấu hình lớp biên**, chọn hostname rồi xem trước phiên bản đang bật. Chọn node nếu áp dụng Nginx. Nút **Áp dụng** yêu cầu quyền `security.write`, xác thực gần đây và xác nhận phiên bản. Nginx còn kiểm tra quyền đọc/ghi cấu hình và quyền truy cập node của Nginx Manager. Áp dụng từng đích sau khi sửa, tắt hoặc khôi phục quy tắc. Dùng **Đối soát** để đọc biên nhận hoặc ruleset hiện tại trước khi thử lại.
7. **Tổng quan** mở ngay trong URL Blocklist V2. Chọn hostname để lọc quy tắc, lượt chặn và đồng bộ lớp biên. Chỉ số IP cách ly dùng toàn bộ Trung tâm phòng thủ. Khối **Trạng thái hạ tầng** hiển thị Redis, RAM Matcher, Fleet, trạng thái áp dụng Nginx/Cloudflare và hàng đợi.
8. Mở **Thống kê** hoặc dùng biểu đồ trong **Tổng quan**, chọn 24 giờ hoặc 7 ngày UTC và mở **Xem số liệu theo thời gian** để đọc từng mốc. Nguồn Hệ thống ghi theo lô vào Redis từ lúc bật. Mỗi thẻ nguồn hiện tổng các mốc có số liệu, giá trị mốc hiện tại và số mốc được ghi nhận. Khoảng thời gian chưa quan sát để trống trên biểu đồ. Đề xuất quy tắc nằm trong **Thống kê**.
9. Các tab **Danh sách chặn**, **Ngoại lệ**, **Tự động hóa**, **Đồng bộ lớp biên**, **Lịch sử** và **Cấu hình** chứa bảng quy tắc, biểu mẫu quản trị và bằng chứng đồng bộ tương ứng. Quyền đọc cho phép xem tổng quan. Thao tác sửa tiếp tục theo quyền và xác thực gần đây.

Sau khi nghiệm thu thống kê, bật cờ `url_blocklist.statistics` tại trang **Cờ tính năng** với rollout 100% và phạm vi toàn hệ thống. Tắt cờ để dừng thu thập. Môi trường đã đặt `URL_BLOCKLIST_V2_STATS` dùng giá trị môi trường làm ưu tiên. Biểu đồ cần Redis đang kết nối và mẫu phát sinh từ các lần chặn thật. Cloudflare đọc `firewallEventsAdaptiveByTimeGroups` theo hostname và ID quy tắc Blocklist đang được quản lý. Số đếm là ước tính theo mẫu và có thể mất dữ liệu lịch sử khi Cloudflare cấp ID mới. Token cần Analytics Read. Dữ liệu Cloudflare được lưu đệm 5 phút.

Bản này dùng khớp chính xác, phân biệt hoa/thường và giữ dấu `/` cuối. `/xmlrpc.php?foo=bar` khớp với `/xmlrpc.php`. `/XMLRPC.php`, `/xmlrpc.php/` và `/%78mlrpc.php` là các đường dẫn khác. Quy tắc khai báo dùng đoạn ASCII chuẩn, tối đa 512 ký tự. Trang chủ, các namespace Admin/Auth, setup, Socket.IO và health/readiness/CSRF thiết yếu được bảo vệ.

Hệ thống mặc định bỏ trần tổng số quy tắc. Quản trị viên vẫn có thể đặt hạn mức tổng, theo hostname và theo nguồn tự động trong **Cấu hình**. Để trống trường hạn mức để kế thừa giá trị cấp trên. Giới hạn kích thước mỗi snapshot là 8 MiB và mỗi tệp nhập hoặc xuất là 256 KiB. Nginx giữ giới hạn kích thước include. Cloudflare giữ quota của zone và kích thước biểu thức.

Trước khi xuất bản snapshot trên 250 quy tắc, cấu hình `URL_BLOCKLIST_V2_SERVING_NODE_IDS` bằng danh sách node ID phục vụ đã kiểm kê. Cụm có `CLUSTER_EXPECTED_NODES=1` và không đăng ký thêm node App có thể dùng kiểm kê node cục bộ. Tất cả node phục vụ phải xác nhận cùng revision, digest và capability 5. Khi cần hạ cấp về bản có trần cũ, khôi phục trước một revision có tối đa 250 quy tắc rồi xác nhận Fleet đã nạp revision đó.

## Bộ đếm Nginx

1. Đặt hostname đã chuẩn bị vào `urlBlocklistBootstrap` trong policy Nginx Manager. Triển khai helper cùng bản phát hành. Cài hai mẫu systemd `quangit-url-blocklist-counter.service.example` và `quangit-url-blocklist-counter.socket.example` trong `deploy/`. Chọn nhóm worker Nginx cho `SocketGroup` và khởi động socket trước khi reload TLS. Service dùng thư mục trạng thái Nginx Manager hiện có.
2. Dùng hai chuỗi `counterHttp` và `counterAccessLog` của `services/urlBlocklistEdge.managedNginx` cho hostname đã duyệt. Đặt `counterHttp` trong include thuộc context `http`. Đặt `counterAccessLog` cùng dòng access log có điều kiện của TLS vhost. Đặt `proxy_set_header X-Origin-URL-Blocklist "";` cùng nhóm header của proxy và kiểm tra các location có khai báo đè. Chạy `nginx -t` trước khi reload. Giữ bản sao vhost và include để khôi phục.
3. Đối chiếu đích Nginx trong URL Blocklist để xác nhận revision đang áp dụng. Kiểm thử đường dẫn bị chặn trực tiếp bởi Nginx và một request đối chứng. Bộ đếm loại probe tích hợp và 403 từ origin. Nginx gửi dấu thời gian và mã hostname qua socket cục bộ. Tiến trình thu chỉ lưu tổng theo giờ, cập nhật mỗi 15 giây. Khi thiếu điểm đo, dashboard để trống mốc đó. Số đếm có thể thiếu khi hàng đợi socket đầy hoặc collector bị dừng.
4. Tab **Đồng bộ lớp biên** hiển thị riêng revision của chính sách đã đối chiếu và revision mà worker đang chạy. Hai phiên bản có thể khác khi revision mới sinh cùng tập quy tắc Nginx. Với hostname đã cấu hình bootstrap, dashboard dùng dấu kiểm của include và hai probe HTTPS nội bộ để xác minh trạng thái hiện tại. Sai lệch có bằng chứng được hiển thị là **Sai lệch**, còn helper cũ hoặc probe không đọc được hiển thị **Chờ xác minh**. Kiểm tra này dùng bộ nhớ đệm 30 giây và chỉ đọc. Khi collector thiếu mẫu, các mốc đó vẫn để trống, kể cả khi Nginx đã xác minh và tiếp tục chặn.

## Tự động hóa theo hostname

- Mở **Danh sách chặn URL → Tự động hóa**. Chọn hostname, các VPS Nginx có include/vhost đã chuẩn bị và **Tự đồng bộ rule WAF Cloudflare** nếu zone đã kết nối. Lưu bằng tài khoản có quyền `security.write`, xác thực gần đây và quyền ghi/cấu hình trên những VPS đã chọn. Dùng **Kiểm tra zone Cloudflare** để xác định lỗi proxy, zone, quota hoặc rule Skip. Tài khoản đã phê duyệt cần còn hiệu lực và còn quyền tại thời điểm xử lý.
- Khi tạo hoặc sửa quy tắc, chọn các lớp rồi **Lưu quy tắc**. Nginx tự bật công tắc chỉ báo khi được chọn. Bật, tắt, xóa và khôi phục phiên bản cũng tự đồng bộ. Phần **Xem trước cấu hình lớp biên** cung cấp cấu hình ứng viên, đối soát và thao tác trực tiếp cho các đích thao tác thủ công. Nginx Manager cần tất cả các VPS đang áp dụng được chọn nếu chuyển hostname sang quản lý tự động.
- Xem trạng thái theo từng đích tại danh sách và Trung tâm tác vụ. Một phiên bản WAF đã đọc lại xác nhận cấu hình. Khi đổi lớp cho cùng đường dẫn/phương thức, hệ thống giữ lớp cũ cho đến khi có bằng chứng tại lớp thay thế. Cloudflare cần Security Events có ID rule và phạm vi khớp, cùng quyền đọc Analytics cho token. Khi dữ liệu còn thiếu, mục chuyển lớp tiếp tục chờ. Chọn **Thử đồng bộ lại** sau khi xử lý lỗi. Khi phần dọn cấu hình chưa xong, xem trạng thái phiên bản cũ còn hiệu lực.
- Để tự thêm, bật **Tự thêm đường dẫn nhạy cảm vào danh sách chặn**, chọn ít nhất một lớp và nhập mỗi đường dẫn chính xác đã duyệt trên một dòng. Mặc định tính năng tắt. Chỉ duyệt URL hostname hiện không phục vụ. QuangIT nhận tín hiệu từ middleware chặn dò tìm hoặc khi URL đã duyệt đi tới handler chưa khớp route. Bộ lọc bỏ route chính, đăng nhập, Admin, API, webhook và callback. Tín hiệu theo đường dẫn đã duyệt được gộp trước khi tạo snapshot.
- Mục **Tự động** dùng cùng luồng áp dụng và audit. Tắt công tắc dừng tạo mục mới. Sửa, tắt hoặc xóa mục trong bảng như các mục khác. Tắt hoặc xóa mục tự tạo ghi ngoại lệ cho lần phát hiện sau. Dùng **Gỡ ngoại lệ tự động** trong modal nếu muốn cho phép bổ sung lại. **Tạm dừng tác vụ tự động** dừng việc gửi thay đổi mới ở hostname trong lúc xử lý sự cố.

## Per-host automation

1. Open **URL blocklist → Automation** and select the hostname, its prepared Nginx servers and its Cloudflare WAF connection. Saving requires a current Admin confirmation, `security.write` and the applicable Nginx permissions. The saved actor must remain active and authorized. Use the zone check to diagnose proxy status, quota and rule ordering.
2. Saving, disabling, deleting and restoring rules automatically schedules work for the configured destinations. The Nginx apply indicator follows the Nginx layer checkbox. Inspect each target or retry synchronization from the blocklist. A previously applied target may still be blocking while removal is pending.
3. A transfer of the same path and method retains the old block until replacement evidence is available. Cloudflare traffic verification uses Security Events with a matching owned rule ID and Analytics access. Configuration read-back and traffic verification have separate status.
4. Turn on **Automatically add sensitive paths** for the hostname, select one or more layers. No manual catalog is required: recognized probes already blocked by sensitive-path middleware qualify automatically. Known unused WordPress probe paths and optional exact paths qualify only when they reach the unmatched-route handler. Protected, API, webhook and callback paths remain excluded. The table marks generated entries as **Automatic**. Disabling or deleting a generated entry adds an exclusion. Remove the exclusion in Automation to allow another detection.
5. Use **Pause automation for this hostname** to stop new automatic admissions while diagnosing a failure. Restore an earlier rule snapshot or edit individual rules to publish a deliberate configuration change.

## Nguồn và đường đi

Trung tâm phòng thủ đếm truy cập do bộ dò đường dẫn nhạy cảm nhận diện trên mọi node ứng dụng, kể cả URL đã bị lớp Hệ thống chặn. Khi bật tự động phòng thủ cục bộ, lượt thứ 11 từ một IP trong 10 phút kích hoạt cách ly tại ứng dụng trong 300 phút. IP nội bộ và IP trong danh sách cho phép được miễn. Kiểm tra hạn chặn và lý do ở mục **IP cách ly**. Bộ đếm nhận các request đến ứng dụng.

| Đường vào theo cấu hình repository | Chủ sở hữu | Phạm vi |
| --- | --- | --- |
| HTTP(S) trực tiếp tới Node hoặc qua reverse proxy giữ Host | QuangIT, `server.js` và `app.js` | Hệ thống xử lý trước body parsers, cookie, static, auth và request log. Request đã khớp đường dẫn nhạy cảm vẫn tính vào bộ đếm cách ly. OpenTelemetry bỏ trace mạng vào đối với request đã khớp. |
| `/socket.io/` | Socket.IO/Engine.IO gắn vào listener Node | Transport và upgrade dùng luồng riêng. Đường dẫn được bảo vệ khi tạo quy tắc. |
| Readiness cho Fleet qua socket Unix hoặc loopback của VPS peer | `services/internalReadiness.js` | Listener nội bộ, đọc trạng thái startup MongoDB/Blocklist và các điều kiện readiness từ core. |
| Virtual host theo mẫu `quangit.pro` và các đường Fleet/LB | aaPanel, bộ điều khiển Fleet/LB hoặc Nginx Manager nếu đối tượng được cấp quyền | Node Nginx system đã chuẩn bị include và probe đi qua quy trình kiểm tra, reload và rollback của Nginx Manager. aaPanel và Fleet dùng quy trình riêng của bộ quản lý tương ứng. |
| Hostname proxied qua Cloudflare | Zone WAF của Cloudflare | Xác minh hostname, DNS proxy, quyền API, quota và rule Skip. Tab áp dụng rule được nhận diện theo zone và hostname. Mỗi biểu thức tối đa 4.096 ký tự. |

Tệp `deploy/nginx.quangit.conf.example` giữ `Host` khi proxy tới Node. Nginx đọc `$request_uri` và Cloudflare preview dùng `raw.http.request.uri.path` để giữ hợp đồng khớp đường dẫn Express. Nguồn này xác định phạm vi cấu hình trong repository. Việc kiểm kê ingress đang nhận traffic và quyền trên zone cần thực hiện trên host/zone được chọn.

## Chuẩn bị một node Nginx

1. Trên Nginx system do Nginx Manager quản lý, tạo tệp include riêng trong ngữ cảnh `http` từ **Tệp include khởi tạo Nginx**. Tệp này dành riêng cho Blocklist. Nginx Manager phải thấy nó trong `nginx -T`, có quyền ghi cấu hình hiện tại và có probe HTTPS được chủ host phê duyệt cho hostname qua loopback.
2. Chép dòng nhận diện virtual host, điều kiện `return 403` và hai location probe trong bản xem trước vào virtual host có `server_name <hostname>;`. Hai probe dành riêng có phản hồi 200 kèm phiên bản và 403 cho URL thử khớp. Chúng cho phép helper xác nhận đúng virtual host và thế hệ worker sau reload.
3. Gắn điều kiện `if=$...` vào `access_log` hiện có ở cấp `server` và mọi `location` có log riêng, kể cả đích `error_page`. Giữ định dạng và đích log. Chép `proxy_hide_header X-Origin-URL-Blocklist;` vào các location proxy tới QuangIT. Nếu lọc cả 403 do Hệ thống trả, khai báo `URL_BLOCKLIST_TRUSTED_PROXY_CIDRS` trong môi trường của tiến trình ứng dụng cho socket peer nội bộ tin cậy. Với bản cài tự quản bằng Docker Compose, truyền biến qua cấu hình override riêng của dịch vụ ứng dụng. Giữ dấu qua proxy nội bộ nếu có lọc ở lớp tiếp theo.
4. Quy trình áp dụng kiểm tra digest của include, chạy `nginx -t`, dùng lock triển khai có sẵn và đọc biên nhận Nginx Manager. Nếu reload hoặc probe lỗi, helper khôi phục bản trước và thử lại probe. Nếu file hoặc ràng buộc virtual host thay đổi ngoài quy trình, đối soát lỗi trước khi áp dụng lại. Giữ include và hai location qua deploy hoặc tái sinh cấu hình. aaPanel, Fleet và container thiếu đường áp dụng đã xác minh tiếp tục dùng bản xem trước với bộ quản lý tương ứng.

### Tự nạp lại include khi ứng dụng khởi động

Trên VPS chính đã chuẩn bị virtual host, chủ host có thể thêm `"urlBlocklistBootstrap": "quangit.pro"` vào policy Nginx Manager. Dùng tên tệp `/etc/nginx/conf.d/quangit-url-blocklist-<hostname>.conf` cho include riêng. Lần khởi động đầu tiên có include đã nạp, helper xác minh probe TLS rồi lưu bản sao trên host. Các thao tác áp dụng và khôi phục thành công cập nhật bản sao này.

Mỗi lần container ứng dụng Production khởi động, QuangIT yêu cầu host kiểm tra include qua kết nối quản trị hiện có. Nếu tệp còn tồn tại, helper giữ nguyên nội dung. Nếu tệp thiếu, helper nạp lại bản đã xác minh, chạy `nginx -t`, reload Nginx đang hoạt động và kiểm tra revision qua TLS. Bật tùy chọn này sau bước chuẩn bị virtual host và include đầu tiên. `false` tắt tự nạp. Quá trình này hoạt động nền và ghi trạng thái vào nhật ký ứng dụng.

## Áp dụng trên Cloudflare

- Dùng kết nối Cloudflare của Trung tâm phòng thủ. Token cần quyền đọc zone/DNS và ghi Rulesets theo đúng zone. Phiên bản giữ nhận diện sở hữu riêng theo hostname/zone. Thao tác tạo, sửa và xóa chỉ nhắm các rule Blocklist, giữ các rule thủ công và cách ly IP.
- Kiểm tra quota trước khi ghi. Khi có rule `Skip` đang bật, luồng áp dụng dừng để chủ zone xác minh thứ tự WAF. Khi kết quả ghi chưa rõ, giữ biên bản để đọc lại cấu hình và tiếp tục mà không tạo trùng. HTTP 429 tạm ngừng ghi tới thời hạn `Retry-After`. Khi Cloudflare từ chối xác định sau một phần thay đổi, hệ thống thử khôi phục các rule đã sở hữu và đọc lại kết quả.
- Trạng thái **Ruleset đã đối chiếu** xác nhận cấu hình qua API. Nghiệm thu lưu lượng cần probe tại hostname Cloudflare proxied và bằng chứng WAF xác nhận rule đó chặn. Để thôi chặn, tắt quy tắc rồi áp dụng trên mỗi đích. Nếu đích còn ở phiên bản cũ, trang hiển thị khả năng rule cũ còn hiệu lực.
- Gỡ rule đang quản lý và đối soát trước khi đổi zone, tắt kết nối hoặc xóa token. Nếu hostname rời danh sách vận hành, tắt/xóa quy tắc của hostname đó rồi áp dụng cấu hình rỗng trên các đích đã ghi nhận. Khi chỉ chọn lớp biên, Admin phải xác nhận rằng request có thể đi tiếp trước khi đích áp dụng và xác minh.

## Kiểm thử

- `node --require ./test/helpers/env.js --test test/unit/url-blocklist.test.js` chạy mẫu đường dẫn, middleware sớm, phân quyền, generator và kiểm tra zone qua fixture.
- `test/unit/url-blocklist-delivery.test.js` chạy fixture Cloudflare cho quyền, quota, Skip, drift, timeout, 429, khôi phục và dọn rule. Fixture Nginx kiểm tra binding, preflight, biên nhận và probe host.
- `test/integration/url-blocklist-mongo-redis.test.js` dùng MongoDB trên loopback với database `url_blocklist_test` và Redis loopback dùng riêng. Truyền `URL_BLOCKLIST_TEST_MONGO` và `URL_BLOCKLIST_TEST_REDIS` tương ứng. Fixture chạy hai tiến trình web, bộ thu trace cục bộ và Redis Monitor.
- Nghiệm thu trên hostname triển khai cần kiểm tra từng ingress, quyền ghi WAF, log qua nhiều proxy và đối chiếu phiên bản từng node. Cloudflare vẫn hiển thị **Áp dụng một phần** khi đi cùng Hệ thống và mới kiểm chứng ruleset bằng API. Quy tắc chỉ chọn lớp biên hiển thị **Chờ xác minh lớp biên** cho tới khi có bằng chứng thực thi thích hợp.

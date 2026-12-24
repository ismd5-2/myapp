# Realtime trong core · Vận hành trên một VPS

Phiên bản 1.153.0. Bản cài mới tự chuẩn bị Pusher cho Admin sau khi kiểm tra HTTPS. Các máy đang chạy giữ nguyên chính sách. Website và Socket.IO nội bộ vẫn dùng cấu hình hiện có. Máy chủ khách hàng chỉ định rõ host của Realtime để gửi sự kiện. Trình duyệt dùng WSS. Dữ liệu nghiệp vụ vẫn do website của khách lưu và đồng bộ khi mất kết nối.

## Người dùng

Vào **Pusher → Ứng dụng của tôi**, tạo ứng dụng rồi lưu App Secret trong kho bí mật của máy chủ. Màn hình cấp khóa chỉ hiện bí mật một lần. App ID xác định ứng dụng, App Key dùng cho trình duyệt. Khi mất bí mật, đổi cả bộ khóa và cập nhật cả website lẫn backend.

- Trong **Thông tin kết nối**, dùng ví dụ JavaScript với pusher-js, Node.js với pusher, PHP với pusher/pusher-php-server. Ứng dụng Laravel có thể cấu hình driver pusher, cùng app_id, key, secret và options.host, options.port 443, options.scheme https, options.useTLS true. Dùng transport ws với forceTLS và tắt thống kê ngoài.
- Với kênh private và presence, backend của khách xác minh người đang đăng nhập và quyền vào kênh trước khi ký socket_id, channel_name và dữ liệu thành viên. Bộ lọc Origin chỉ bổ sung giới hạn trình duyệt. Kênh public không dành cho dữ liệu cá nhân.
- Mục **Gửi thử** mở một kênh riêng tạm thời. Nếu có giới hạn Origin, thêm cả gốc HTTPS của Dashboard. Chỉ báo thành công sau khi backend chấp nhận yêu cầu và trình duyệt nhận đúng mã thử.
- Hỗ trợ WebSocket và các lệnh có chữ ký POST `/apps/{id}/events`, GET `/apps/{id}/channels` cho danh sách kênh cơ bản. Chưa hỗ trợ gửi theo lô, API người dùng, webhook tùy chỉnh, client events, cache channels, phát lại, fallback HTTP hoặc đầy đủ API Pusher Cloud.

## Cài mới bằng mã nguồn hoặc Standalone

Dùng root trên VPS Linux có systemd, Docker Compose và một core. Với bộ cài nguồn, truyền `--url https://example.com`. Với Standalone, nhập tên miền web như thường lệ. Mặc định Pusher dùng `rt.example.com`. Nếu cài tại `app.example.com` thì tên mặc định là `rt.app.example.com`. Cài nguồn chỉ với localhost sẽ chạy engine nội bộ.

- Trỏ DNS đến đúng VPS, cho phép TCP 80 và 443. Cổng 26401 chỉ nghe trên loopback. Bộ cài kiểm tra HTTP trước khi xin chứng chỉ bằng Certbot. Nginx hoặc aaPanel phải nạp tệp cấu hình và cho phép proxy tới loopback. Bộ cài giữ nguyên vhost có sẵn hoặc đã bị chỉnh tay.
- Có thể đặt trước `/etc/quangit-pusher.json` thuộc root, quyền 0600. Chọn tên riêng bằng `{"host":"rt.example.com"}` hoặc tắt tính năng ngay từ đầu bằng `{"enabled":false}`. Muốn tự tạo DNS, thêm đối tượng `cloudflare` gồm `zoneId`, `address` là IP công khai của VPS và `token` chỉ có quyền đọc, tạo bản ghi DNS trong zone tương ứng. Giữ token ngoài mã nguồn. Bộ cài chỉ tạo bản ghi mới ở chế độ DNS only, giữ nguyên bản ghi hiện hữu.
- Với bộ cài offline, đặt `fullchain.pem` và `privkey.pem` của tên Pusher tại `/etc/quangit-pusher/tls/` và bảo vệ khóa riêng. Dùng CA được các client tin cậy. Chế độ này không gọi nhà cung cấp DNS hoặc ACME. Có thể dùng chứng chỉ đã có tại `/etc/letsencrypt/live/<tên Pusher>/`. Chủ máy gia hạn chứng chỉ cung cấp riêng.
- `ready` nghĩa là engine đã phản hồi và đường HTTPS đã qua kiểm tra. `pending-dns-or-http` thường do DNS hoặc cổng 80. `pending-local-tls` cần chứng chỉ có sẵn. Khi chờ, kiểm tra `journalctl -u quangit-pusher-sync.service`, DNS và `nginx -t`. Lỗi từ trước khi tạo bộ hẹn giờ cần xử lý nguyên nhân rồi chạy lại bộ cài. Không xóa volume để thử lại.
- Kiểm tra `systemctl status quangit-pusher.service quangit-pusher-sync.timer`, `docker inspect --format '{{.State.Health.Status}}' quangit-pusher-soketi-1` và `curl -fsS http://127.0.0.1:26401/ready`. Trong Admin Dashboard → Hệ thống nâng cao → API & kết nối → Pusher, kiểm tra kết nối rồi bấm **Gửi thử** trong một ứng dụng. Chính sách đã lưu và quyền của tài khoản vẫn được ưu tiên.
- Cứ khoảng hai phút bộ hẹn giờ kiểm tra sức khỏe, phiên bản và TLS. Engine chỉ dùng image ID của app khỏe mạnh, không nhận biến bí mật của app hoặc Docker socket. Khi cập nhật lỗi, hệ thống thử phục hồi image trước, chờ 15 phút rồi thử lại. Dừng thủ công được giữ qua các chu kỳ. Khi quay lui bằng Admin, bấm nâng cấp để theo lại bản hiện tại hoặc chờ app đổi phiên bản.

## Chuẩn bị thủ công cho máy cũ

Chỉ dùng phần dưới với máy chưa có bộ điều khiển tự động. Không chạy hai bộ cài trên cùng cổng.

Chỉ áp dụng cho một core web và một engine. Cần image core của bản này, MongoDB với chỉ mục duy nhất, khóa mã hóa của core và Docker Compose v2. Lưu khóa giải mã tách khỏi dữ liệu sao lưu. Kiểm tra UID và GID 1000 của hai container. Không gắn Docker socket hay cấp thông tin MongoDB cho engine. Bảo vệ thư mục dự án, cấu hình môi trường, image và scripts để chỉ người quản lý VPS có thể sửa.

1. Chọn tên miền riêng trỏ đúng máy. Giữ cookie phiên website ở phạm vi host. Dùng Nginx Manager kiểm tra HTTPS, cấp và gia hạn chứng chỉ cho tên này. Chỉ dùng một vhost cho tên đã chọn. Nếu tên đã có vhost riêng, dừng và đối chiếu cấu hình trước khi cài. Kiểm tra Nginx nạp thư mục conf.d ở cấp http. Cấu hình proxy tin cậy và IP thật nếu có Cloudflare.
2. Chọn chính xác bản nguồn của release đã xác minh. Khi dùng Standalone, lấy cùng bản nguồn để dùng scripts và deploy. Đặt QRT_PROJECT_DIR trỏ tới thư mục chứa compose.json của máy đã cài. Khi dùng bộ cài nguồn, trỏ tới thư mục chứa docker-compose.yml và đặt QRT_COMPOSE_OVERRIDE=ops/source-install/compose.yml. Giữ nguyên tên dự án và override đang chạy. Các biến bên dưới chỉ minh họa, cần thay hostname và đường dẫn.
3. Kiểm tra cổng loopback 26401 chưa được dùng. Xác minh bản nguồn và tài nguyên trống, sao lưu cấu hình trước khi kích hoạt. Lệnh install có thể tạo lại container app. Thực hiện trong cửa sổ bảo trì, sau khi image app đúng bản đã có sẵn.
4. Nếu dùng thao tác từ Dashboard, cài bộ điều khiển tùy chọn ở phần sau **trước** bước install. Khi cập nhật core phải giữ cùng bộ overlay để volume điều khiển và biến môi trường được gắn lại.

```bash
export REALTIME_APPS_HOST=rt.example.com
export QRT_PROJECT_DIR=/opt/site
# Chỉ thêm cho cài đặt nguồn có override do bộ cài sinh ra
export QRT_COMPOSE_OVERRIDE=ops/source-install/compose.yml
bash scripts/realtime-service.sh config
bash scripts/realtime-service.sh install
bash scripts/realtime-service.sh status
python3 -I scripts/realtime-nginx.py install "$REALTIME_APPS_HOST" /path/fullchain.pem /path/privkey.pem
```

Bộ cài dịch vụ quản lý bản dựng theo ID của image. Nginx chỉ mở hai nhóm đường dẫn. Kiểm tra hostname, hạn chứng chỉ trên 24 giờ, xung đột tên và nginx -t trước khi reload. Script giữ bản .bak khi thay đổi và phục hồi nội dung gốc nếu kiểm tra hoặc reload lỗi. Không đưa chuỗi truy vấn xác thực vào log tại proxy, APM, CDN hay báo lỗi. Chặn từ ngoài các đường dẫn ready, metrics và cổng gốc. Kiểm tra lại sau gia hạn.

## Nhóm thử trên AWS

Máy Production dùng duy nhất một tệp Compose cho các dịch vụ chính. Không ghép tệp overlay vào dự án đó. Sau khi phát hành core, chuẩn bị thư mục riêng `/var/lib/quangit-realtime/core` của UID 1000 với quyền 0700 và bộ điều khiển bên dưới. Đặt `QRT_AWS_PILOT=1`, `QRT_PROJECT_DIR=/var/lib/quangit-realtime` và `REALTIME_APPS_HOST=rt.quangit.pro` trong môi trường của bộ điều khiển và khi chạy lệnh cài. Dự án `quangit-realtime` chỉ chạy Soketi, chỉ đọc thư mục socket của core.

Sao lưu tệp Compose đang dùng với quyền 0600. Riêng dịch vụ app nhận `REALTIME_APPS_HOST` và đúng hai mount trong `REALTIME_MOUNTS` của `scripts/ci/production-compose-template.py`. Đối chiếu toàn bộ cấu hình với blueprint trước khi tạo lại app, kiểm tra SHA, health, readiness, mount thực tế và các dịch vụ dữ liệu sau đó. Các lần deploy sau giữ nguyên cấu hình này. Khi gỡ thử nghiệm, tắt chính sách, dừng engine, gỡ đúng hai mount và biến này rồi kiểm tra lại app. Không khôi phục tệp cũ đè lên bản phát hành mới hơn.

## Điều khiển từ Admin

Theo mặc định, nút kiểm tra đo kết nối TLS và tình trạng nhận mẫu. Để thêm điều khiển container, dùng bản mã tin cậy tại /opt/quangit-realtime, đặt tệp /etc/quangit-realtime.env quyền 0600 của root chứa REALTIME_APPS_HOST, QRT_PROJECT_DIR, QRT_OPERATOR=1 và override nếu có. Cài unit deploy/quangit-realtime-operator.service vào systemd, daemon-reload và enable --now unit. Xuất cùng biến QRT_OPERATOR=1 khi chạy lệnh cài. Chỉ app được gắn socket điều khiển. Dịch vụ host nhận các thao tác cố định, chỉ dùng bản đã chuẩn bị tại máy, từ chối đối số lệnh hoặc URL tùy ý.

Vào **Admin Dashboard → Hệ thống nâng cao → API & kết nối → Pusher** (/admin?tab=core&coreTab=pusher). Quyền api.read xem, api.write khóa và đặt giới hạn theo ứng dụng, system.write thay đổi chính sách và điều khiển dịch vụ. Xem tiến trình ở Trung tâm tác vụ. Nếu lỗi, kiểm tra DNS/TLS, trạng thái engine, quyền socket, dung lượng và image đã chuẩn bị trước khi thử lại. Dùng lệnh stage trên host để chuẩn bị bản mới từ nguồn đã rà soát. Sau đó chọn nâng cấp trên Dashboard hoặc dùng lệnh upgrade. Có thể dùng start, stop, status hoặc rollback. Nếu không có bản trước, dừng để kiểm tra thay vì tự chọn image khác.

Đường dẫn quản trị cũ /realtime?admin=1 chuyển về Dashboard sau khi kiểm tra quyền. Chủ ứng dụng tiếp tục dùng /realtime. Chọn ứng dụng trong danh sách đang hiển thị để xem sự kiện, lượt phát theo kênh và lưu lượng theo phút trong một giờ hoặc theo giờ trong 24 giờ hay 7 ngày. Các mốc theo giờ thiết bị. Bảng chi tiết giữ nguyên các nguyên nhân từ chối.

Chỉ bật chính sách sau khi xác nhận SHA, health, ready, đăng nhập và Socket.IO. Thử với hai ứng dụng Admin, sau đó cấu hình cờ realtime.apps theo danh sách người dùng thử, tỷ lệ mặc định bằng 0. Không dùng cờ toàn hệ thống cho đợt thử. Đối chiếu các lượt thu hồi sau phục hồi bản sao lưu. Nếu thiếu chứng cứ, giữ dịch vụ dừng, khóa ứng dụng và cấp lại khóa trước khi mở.

## Giới hạn và kiểm tra

Mặc định 3 ứng dụng mỗi tài khoản. Mỗi ứng dụng có 25 kết nối, 10 lượt phát theo kênh và 5 lượt đọc mỗi giây, 5 kênh mỗi sự kiện và dữ liệu 10 KiB. Khi giảm hạn mức, kiểm tra cả các vị trí đang cấp cho ứng dụng. Mỗi kết nối đăng ký tối đa 50 kênh. Đợt thử giới hạn toàn engine 500 kết nối và 1.000 mã ứng dụng có bộ đếm mỗi lần chạy. Lập kế hoạch khởi động lại trước khi đạt trần. Dùng mức thấp hơn giới hạn này khi chưa đo tải thực. Engine được cấp tối đa 0,5 CPU, 192 MiB và 80 tiến trình.

- Nhịp đối soát là một giây. Khi không còn xác minh được máy chủ, engine từ chối yêu cầu mới và ngắt phiên quá hạn. Khi thay đổi cấu hình, namespace gồm App ID và revision tách phiên cũ khỏi lần cấp mới.
- Một sự kiện hợp lệ đến ba kênh tăng một sự kiện và ba lượt phát. Đỉnh kết nối là đỉnh quan sát. Byte tính theo dữ liệu ở tầng ứng dụng, bỏ qua phần bao TLS và header. Số liệu trong bộ nhớ tính từ lần chạy hiện tại. Lịch sử theo phút, TTL 31 ngày, lấy chênh lệch theo boot và mốc đã ghi. Mất mẫu hoặc dừng đột ngột có thể làm thiếu số liệu. Không dùng làm sổ tính phí.
- Trong lab, pusher-js với backend Node và PHP qua Nginx TLS đã phân tách hai ứng dụng dùng chung tên kênh public, private và presence. Ở các mức 1, 5 và 15 kết nối của ứng dụng A cùng một kết nối của B, 8 sự kiện mỗi mức có độ trễ trung bình lần lượt 13,86 / 15,45 / 20,33 ms. Mức cao nhất quan sát 40,7 ms. Lần đổi khóa đóng phiên cũ sau 1.725 ms, dưới mục tiêu 5 giây. Docker stats lấy mẫu cao nhất 12,20% CPU và 21,27 MiB bộ nhớ trong lượt này. Đây là số liệu thử cục bộ khi đồng thời chạy CI.
- Trước khi mở rộng, thử mất cầu nối, đổi khóa, khóa tài khoản, từ chối nguồn, chữ ký sai, hai lệnh đồng thời, khởi động lại và thử khôi phục từ bản sao lưu. Xác nhận các trang thông thường, thông báo nội bộ và tác vụ vẫn hoạt động. Giám sát độ trễ, mất mẫu, bộ nhớ và tải core theo mốc trước khi bật.
- Nếu có rò dữ liệu hoặc ảnh hưởng core, tắt chính sách và dừng engine ngay. Thực hiện rollback nếu có bản tốt đã biết. Dùng `python3 -I scripts/realtime-nginx.py remove` để gỡ riêng vhost do script quản lý. Bảo toàn dữ liệu, lịch sử và khóa thu hồi. Kiểm tra lại các điều kiện trước khi mở.

[Xem mã nguồn, phụ thuộc và giấy phép của engine](../ops/soketi/README.md).

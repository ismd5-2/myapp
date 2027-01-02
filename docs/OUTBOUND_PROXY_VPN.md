# Kế hoạch và nghiệm thu Proxy & VPN · QuangIT

Bắt đầu ngày 27/12/2026 từ c2919488. Quản trị viên toàn quyền thiết lập đường ra cho các yêu cầu HTTP(S). Cài đặt mới và cập nhật giữ nguyên đường truyền trực tiếp cho tới khi có quy tắc. SSH, quản trị máy chủ, cơ sở dữ liệu, thanh toán và Deploy Production giữ nguyên đường mạng. Không thay tuyến mặc định trên VPS.

## Tự nhận diện dịch vụ và tiện ích · 1.207.0

Vào **Admin Dashboard → Hệ thống nâng cao → Proxy & VPN → Định tuyến**. Dùng tài khoản Admin toàn quyền trên thiết bị tin cậy. Bấm **Chỉnh sửa**, chọn kết nối hoặc nhóm, chọn cách xử lý lỗi và **Lưu**. Thao tác ghi cần xác thực gần đây. Chọn **Kế thừa** để bỏ ghi đè. Nếu cần bảo vệ IP ngay từ lần gọi đầu tiên, hãy đặt tuyến **Mặc định** và thử trước khi chạy dịch vụ mới.

- **Dịch vụ** xuất hiện khi bộ gửi HTTP/HTTPS chung chọn tuyến lần đầu, kể cả khi đi trực tiếp hoặc tuyến nghiêm ngặt đang lỗi. Hệ thống giữ nguyên đường ra và quy tắc hiện hành. Tìm theo tên hiển thị, mã dịch vụ hoặc tên kết nối. Các dịch vụ tích hợp sẵn có thể được cấu hình trước lần gọi đầu.
- **Tiện ích** có quyền `network:outbound` xuất hiện ngay sau khi cài, kể cả khi đang tắt. Dòng hiển thị tên và mã tiện ích. Quy tắc riêng được ưu tiên, sau đó đến **Tiện ích** rồi **Mặc định**. Dùng **Đặt trước theo mã tiện ích** nếu muốn cấu hình trước khi cài. Website Crawler tiếp tục dùng tuyến `crawler`. Gỡ tiện ích hoặc bỏ quyền mạng sẽ ẩn dòng kế thừa. Quy tắc riêng vẫn hiện theo mã để chỉnh sửa, gỡ bỏ hoặc dùng lại khi cài lại.
- **Facebook & Messenger** dùng tuyến `facebook` cho Graph API của Fanpage, tải tệp CDN và phiên âm do máy chủ Node.js gửi. Thông báo webhook vẫn theo **Webhook**. Đăng nhập và cầu nối Messenger cá nhân Python/Go có kết nối riêng. Không dựa vào quy tắc này để ẩn IP của cầu nối.
- **Quản lý Package** dùng tuyến `packages` khi đọc thông tin gói, bản phát hành và kiểm tra bảo mật. npm CLI dừng nếu tuyến hiệu lực cần proxy vì tiến trình riêng này không dùng được HTTP agent của ứng dụng.
- Khi có thông báo thay đổi qua Socket.IO, trang đọc lại dữ liệu theo quyền và giữ biểu mẫu đang sửa. Nếu thiếu mục, xóa bộ lọc, bấm **Làm mới** và kiểm tra quyền mạng hoặc hoạt động của dịch vụ.

### Phạm vi tự nhận diện cho lập trình viên

Trong các mô-đun máy chủ, gọi `cronHttp.runHttp(request)` hoặc `transport.fetchJSON(url, options)` như bình thường. Khi chưa có mã dịch vụ riêng, hệ thống lấy tên tệp hoặc thư mục đầu tiên dưới `services/` hoặc `routers/` từ nơi gọi. Ví dụ, `services/weatherAlerts/client.js` tạo mã `weather-alerts`. Các tệp cùng thư mục dùng chung tuyến. Nếu nhiều mô-đun đã dùng cùng mã ổn định với `transport.agent`, mã đó được nhận diện tự động. Không lấy mã từ người dùng, URL, token hoặc tên tài khoản. Giữ mã ổn định khi đổi tên mô-đun có quy tắc riêng.

Tiện ích JavaScript dùng API mạng của host. Tiện ích native dùng `host.services.outboundAgent`. Danh sách suy ra từ quyền trong manifest, không cấp quyền mới và không nạp mã tiện ích để dò. Các lệnh gọi `fetch`, socket hoặc SDK tự mở kết nối bên ngoài bộ gửi chung không tự đi qua tuyến này. Không thay cấu hình mạng toàn máy.

Sao lưu MongoDB và kho khóa. Nâng cấp đồng bộ web và worker trên Node.js 22 của image hiện hành. Không cần migration hoặc biến môi trường mới. Trước khi hạ bản, tạm dừng dịch vụ bắt buộc đi VPN vì mã cũ có thể chỉ dùng tuyến mặc định.

Web và worker lưu chung mã dịch vụ trong `outboundstate` theo khóa `service:<mã>`. Không lưu địa chỉ đích, tham số, nội dung hay thông tin xác thực. Danh sách này độc lập với 250 sự kiện gần nhất. Phát hiện dịch vụ không tăng phiên bản chính sách hoặc thêm quy tắc trực tiếp. Quy tắc do Admin lưu vẫn được mã hóa trong `outboundroutes`. Nếu không ghi được mã, lần gọi sau sẽ thử ghi lại. Nếu không đọc được chính sách, yêu cầu dừng.

## Quản lý số lượng và kiểm tra kết nối · 1.197.0 · 31/12/2026

Vào **Admin Dashboard → Hệ thống nâng cao → Proxy & VPN** bằng tài khoản Admin toàn quyền. Thao tác ghi dùng cơ chế xác thực gần đây hiện có. Trang **Tổng quan** hiển thị số VPN đang bật, giới hạn, số hồ sơ tự tắt và tối đa năm kết nối đầu tiên. Bấm **Xem tất cả** để mở danh sách.

### Số hồ sơ và số VPN chạy đồng thời

- Có thể lưu thêm Proxy, VPN, nhóm, thành viên hoặc quy tắc mà không có trần số lượng trong ứng dụng. Mỗi dịch vụ hoặc mã tiện ích vẫn chỉ có một quy tắc hiệu lực. Dung lượng lưu trữ, tài nguyên máy chủ, kích thước tối đa của một yêu cầu và kích thước tệp VPN 64 KiB vẫn áp dụng.
- Vào **Tổng quan → Đặt giới hạn**. Nhập số nguyên từ 0 hoặc chọn **Không giới hạn**, rồi lưu. Khi bỏ giới hạn, xác nhận sau khi kiểm tra tài nguyên máy chủ. Giá trị ban đầu là 6. Mỗi WireGuard hoặc OpenVPN đang bật chiếm một chỗ kể cả trong lúc chờ kết nối. Proxy và VPN đã tắt không chiếm chỗ.
- Khi hết chỗ, lưu hồ sơ ở trạng thái tắt hoặc tăng giới hạn. Hãy tắt bớt VPN trước khi giảm giới hạn xuống dưới số đang bật. Giá trị 0 chặn bật VPN. Khi hai Admin cùng bật hồ sơ cuối, thay đổi đến sau sẽ bị từ chối. Làm mới và kiểm tra lại số chỗ.
- **Kết nối** tìm theo tên có dấu hoặc không dấu, loại, địa chỉ máy chủ, cổng, IP đầu ra hoặc ID. Lọc theo trạng thái để xem **Đã tự tắt**. **Nhóm** tìm theo tên, cách chọn hoặc thành viên. **Định tuyến** tìm theo dịch vụ, mã tiện ích hoặc đích. Chọn **Chỉnh sửa** ở dòng tương ứng hoặc **Đặt trước theo mã tiện ích**. Chọn **Kế thừa** để bỏ ghi đè. Tìm đích và thành viên trên toàn bộ danh mục. Ba bảng dùng cấu hình phân trang hoặc tải thêm ở Website → Cài đặt bảng dữ liệu.
- Một trang mặc định có 50 dòng. API quản trị đọc các danh sách qua `GET /api/admin/egress/profiles`, `/groups`, `/rules` và `/choices` dưới cùng đường dẫn, với tham số `q`, `page` từ 1 và `limit` từ 1 đến 100. Trang kết nối nhận thêm `status`. Đường dẫn gốc trả tổng quan, hoạt động gần đây và mẫu hồ sơ. Dùng `/groups/<id>` để lấy đầy đủ thành viên một nhóm. Dữ liệu trả về không có khóa, tệp VPN, token hay mật khẩu.

### Kiểm tra theo lô và tự tắt

**Kiểm tra theo lô** đưa các hồ sơ đang bật vào lịch kiểm tra, kể cả hồ sơ nằm ngoài trang hoặc bộ lọc. Mỗi tiến trình lấy tối đa 12 hồ sơ mỗi lô và chạy tối đa 3 phép đo đồng thời. Các tiến trình dùng quyền kiểm tra có thời hạn trên từng hồ sơ để tránh trùng. Lịch nền xét mỗi phút, ưu tiên hồ sơ đến hạn trước. Một lượt ngừng nhận thêm việc sau 45 giây. Hồ sơ chưa được kiểm tra vẫn nằm trong hàng đợi. Sau khi có kết quả, lần định kỳ tiếp theo cách ít nhất hai phút. Danh mục lớn có thể cần nhiều lượt.

Sau **3 lần kiểm tra định kỳ liên tiếp** không mở được đường hầm hoặc nhận địa chỉ proxy không hợp lệ từ TMProxy, ứng dụng tắt hồ sơ, gửi cảnh báo và ghi `egress.autoDisable` vào nhật ký kiểm toán. Kiểm tra thành công xóa chuỗi lỗi. Kiểm tra thủ công không làm tăng bộ đếm. Hủy khi dừng tiến trình, thời gian chờ đổi IP của TMProxy và lỗi trả dữ liệu của dịch vụ đo IP không cộng lỗi. Hồ sơ đã tắt được bỏ qua khi chọn tuyến, đồng bộ gateway và kiểm tra tiếp theo. Bộ điều phối thu hồi container trong chu kỳ đồng bộ sau.

Mở **Đã tự tắt**, xem lỗi gần nhất và thời điểm đo. Sửa địa chỉ, thông tin xác thực hoặc tệp VPN, bấm **Bật** và **Kiểm tra IP** sau khi gateway sẵn sàng. Không cần tạo lại nhóm hay quy tắc. Nếu hết tuyến nghiêm ngặt, tác vụ dừng. Chỉ quy tắc đã cho phép trực tiếp mới có thể dùng IP thật.

### Chuyển dữ liệu và khôi phục

1. Sao lưu nhất quán MongoDB, kho khóa và cấu hình trước khi nâng cấp. Cập nhật ứng dụng và worker cùng phiên bản trên replica set hiện có. Migration `20261231_001_outbound_catalog` tạo chỉ mục. Lần đọc đầu chuyển cấu hình cũ qua một giao dịch. Giữ nguyên ID, thứ tự, dữ liệu xác thực, quy tắc, tham chiếu Cron và kết quả kiểm tra đúng phiên bản. Nếu giao dịch thất bại, cấu hình cũ vẫn còn. Xác minh khóa và các collection trùng trước khi thử lại.
2. `outboundpolicies` giữ phiên bản, giới hạn và số lượng đã mã hóa. `outboundprofiles` lưu từng hồ sơ cùng bản tóm tắt mã hóa, trạng thái và lịch kiểm tra. `outboundroutes` tách từng nhóm và quy tắc. `outboundstate` giữ nhật ký gần đây. Sao lưu và phục hồi các collection cùng nhau. Khi xoay khóa, đối chiếu cả bản tóm tắt, bí mật và tuyến.
3. Deploy từ mã nguồn cập nhật tệp điều phối đã cài cho đúng dự án Compose và giữ trạng thái timer. Nếu cập nhật thủ công, dùng hướng dẫn cài bộ điều phối bên dưới. Kiểm tra phiên bản ứng dụng, số lượng hồ sơ, số VPN đang bật, quy tắc, trạng thái timer, thử IP và xác minh một Cron trước khi mở tải.
4. Phiên bản cũ chỉ đọc một document. Khi cần quay về bản đó, dừng tác vụ, dùng quy trình khôi phục với mã nguồn, cơ sở dữ liệu và khóa tương ứng trước nâng cấp. Đối chiếu thay đổi phát sinh sau bản sao lưu. Không xóa dấu migration hoặc chỉ hạ image khi dữ liệu đã tách.

## Phạm vi và điều kiện hoàn thành

| Đợt | Công việc | Kiểm tra trước khi bật |
| --- | --- | --- |
| P0 | Lưu hồ sơ có mã hóa, phân quyền, proxy HTTP/HTTPS, SOCKS5 và TMProxy. Quy tắc mặc định, theo dịch vụ, theo công việc. | Thử IP thực, xác thực sai, DNS riêng, chứng chỉ sai, hủy giữa chừng. Xác minh log và phản hồi đã che bí mật. |
| P1 | Tích hợp cron, Google, MyMemory, Lara, webhook, API mạng addon và trình tải HTTP của Website Crawler. | Giữ cache, giới hạn và kiểm tra địa chỉ sau chuyển hướng. Không tự gửi lại POST khi dữ liệu có thể đã đi. Lỗi tuyến bắt buộc phải dừng. |
| P2 | Một container với vùng mạng riêng cho từng Proton/WireGuard và OpenVPN. Tự tạo, thay thế, kết nối lại, dừng khi tắt hồ sơ. Standalone tự cài bộ điều phối. | Không mở cổng công khai hoặc gắn Docker socket vào ứng dụng. Chặn chỉ thị thực thi. Ngắt VPN và thử lại để xác nhận không thoát trực tiếp. |
| P3 | Năm tab quản trị, nhóm dự phòng, luân phiên, ưu tiên độ trễ, bộ đếm, biểu đồ, cảnh báo và hướng dẫn vi/en. | Kiểm tra 320/390/1280 px, quyền, xử lý cấu hình cũ, thông báo và điều hướng. |

## Tự động hóa

- Kiểm tra định kỳ các hồ sơ đang bật. Tách phép thử khỏi số liệu nghiệp vụ. Cảnh báo khi đổi trạng thái, giới hạn tần suất và bỏ qua hồ sơ đã tắt.
- Đồng bộ thời hạn và khoảng chờ của TMProxy theo tài khoản. Không đổi IP để xử lý lỗi hạn mức dịch thuật. Chỉ làm mới khi cần hoặc khi quản trị viên yêu cầu và nhà cung cấp cho phép.
- Khi kết nối lỗi trước khi gửi, xử lý theo chính sách của quy tắc. Nghiêm ngặt dừng, dự phòng chỉ thử thành viên cùng nhóm, cho phép trực tiếp mới được trở về đường mạng VPS. Không tự hạ mức bảo vệ khi thiếu cấu hình.
- Công việc chạy nền phải có giới hạn thời gian, kiểm soát đồng thời và không ảnh hưởng lịch cron khác.

## Phát hành

Chạy kiểm thử trong worktree riêng với khóa và dữ liệu giả. Kiểm tra hướng dẫn quản trị, định dạng, kiểm thử liên quan, Fast CI và các kiểm tra bắt buộc tại đúng SHA. Sau triển khai, kiểm tra SHA, health, readiness và thử nghiệm từng nhà cung cấp có sẵn trước khi bật quy tắc. Chưa có khóa hoặc tệp VPN thật thì giữ hồ sơ chưa bật và ghi rõ phạm vi chưa nghiệm thu.

## Vận hành bản 1.163.0

Vào **Admin Dashboard → Hệ thống nâng cao → Proxy & VPN** bằng tài khoản Admin toàn quyền. Thiết bị phải được tin cậy và các thao tác ghi cần xác thực gần đây. Đặt tên hồ sơ, lưu thông tin xác thực rồi bật khi sẵn sàng kiểm tra. Nút **Kiểm tra IP** gửi một yêu cầu HTTPS qua hồ sơ đến [ipify](https://www.ipify.org/). Nhà cung cấp kiểm tra thấy địa chỉ đầu ra. Dữ liệu nghiệp vụ không đi kèm yêu cầu này. Máy chủ tự đo lại theo lịch kiểm tra từng lô. Cảnh báo sự cố, khôi phục và IP sắp hết hạn được chống trùng theo giờ.

- Proxy HTTP, HTTPS cần hỗ trợ CONNECT tới IP và cổng đích, kể cả cổng 80 nếu dùng HTTP thuần. Proxy HTTPS phải có chứng chỉ hợp lệ. SOCKS5 hỗ trợ tài khoản và mật khẩu. Proxy nhập thủ công phải có địa chỉ công khai. Cả máy chủ proxy và đích đều được kiểm tra địa chỉ khi kết nối. DNS được phân giải tại máy ứng dụng. Ưu tiên IPv4. HTTPS giữ nguyên tên miền và kiểm tra chứng chỉ đích.
- Với [TMProxy API](https://docs.tmproxy.com/tmproxy-apis/get-new-proxy/), chọn HTTP hoặc SOCKS5, mã khu vực và nhà mạng (0 để nhà cung cấp tự chọn). Khóa riêng để trống lúc tạo sẽ dùng khóa TMProxy hệ thống. Một lần đổi IP ảnh hưởng mọi hồ sơ dùng cùng khóa. Dùng một hồ sơ tự làm mới cho mỗi khóa. Cron TMProxy thủ công cũ vẫn độc lập. Không bật cả hai cho cùng khóa.
- [Proton VPN](https://protonvpn.com/support/wireguard-configurations) hỗ trợ xuất tệp .conf. Chọn Linux, một peer, IPv4 và AllowedIPs bao gồm 0.0.0.0/0. Với OpenVPN dùng .ovpn có CA nhúng, máy chủ IPv4 hoặc tên miền, hỗ trợ UDP hoặc TCP. Trình nhập dựng lại cấu hình tối thiểu, dùng remote đầu tiên và loại bỏ chỉ thị không được hỗ trợ. Không dùng đường dẫn khóa bên ngoài. Tệp tối đa 64 KiB. Giới hạn VPN đang bật do Admin quyết định.
- **Thứ tự chọn** gồm kết nối riêng của Cron, quy tắc dịch vụ hoặc mã addon, quy tắc tiện ích chung và mặc định. Bỏ quy tắc để kế thừa. Nhóm chọn theo thứ tự danh sách, luân phiên theo tiến trình hoặc ưu tiên độ trễ. Khi đã gửi dữ liệu, hệ thống không mở lại yêu cầu trên tuyến khác. Chính sách thử lại riêng của hàng đợi vẫn áp dụng. Cơ chế chọn nhà cung cấp dịch và cache bản dịch vẫn độc lập.
- Với tiện ích JavaScript, chỉ API networkRequest đã cấp quyền network:outbound được áp dụng tự động. Tiện ích native cần dùng host.services.outboundAgent. Cập nhật gói mẫu Website Crawler lên 1.5.0 để áp dụng cho tải HTTP và các yêu cầu được chặn và chuyển qua trình tải của Chromium. Không tự ghi đè tiện ích đã cài. Các dịch vụ dùng kết nối riêng như GitHub, Cloudflare, thanh toán không đi qua bộ chọn này.
- Hoạt động lưu tối đa 250 lượt kết nối, biểu đồ 40 lượt. Bộ đếm lấy từ socket ứng dụng, không phải số liệu đối soát cước. Mở lại hoặc làm mới để xem mẫu mới nhất. Không lưu URL, nội dung, tiêu đề hoặc khóa trong nhật ký này.

## Cài đặt VPN tách biệt

Ứng dụng giữ đường ra hiện tại đến khi Admin tạo quy tắc. Cập nhật image và dependency từ lockfile. Không cần cài đặt thêm cho proxy HTTP, HTTPS, SOCKS5 và TMProxy. Giữ nguyên TOTP_ENCRYPTION_KEY và bộ khóa hiện tại khi chuyển máy. Cần cho phép HTTPS tới tmproxy.com khi dùng TMProxy và api.ipify.org khi bật kiểm tra IP.

Trên Docker Linux có systemd, [Standalone](../standalone-installer/ONLINE_INSTALL.md) từ gói 1.166.1 tự cài và kiểm tra bộ điều phối sau khi HTTPS sẵn sàng, kể cả khi cài offline hoặc tiếp tục cài đặt. Đặt `QUANGIT_VPN_ENABLED=0` mỗi lần chạy để bỏ qua. Với `install.sh` từ mã nguồn, đặt `QUANGIT_VPN_ENABLED=1` để cài cùng ứng dụng.

Dịch vụ `quangit-vpn.service` chỉ chạy theo từng lượt. Giữa các lượt, timer vẫn hoạt động và dịch vụ có thể ở trạng thái `inactive` với kết quả `success`. Với máy đã cài, từ checkout của đúng bản phát hành, chạy bằng root lệnh `python3 -I standalone-installer/vpn_host.py install <compose-project>` với tên dự án Compose thực tế. Yêu cầu một app khỏe mạnh thuộc mạng mặc định hoặc frontend của dự án, Docker tại /usr/bin/docker, WireGuard trong kernel hoặc /dev/net/tun cho OpenVPN. Kiểm tra trạng thái bằng systemctl status quangit-vpn.timer và journalctl -u quangit-vpn.service. Bộ điều phối chỉ tạo container khi bật hồ sơ. Chờ tối đa một chu kỳ đồng bộ khoảng 45 giây sau thay đổi và thời gian bắt tay VPN. Khi cập nhật bộ điều phối, chạy lại lệnh cài cùng tên dự án. Không mở cổng 8181 ra ngoài.

Trước khi gỡ, hoàn nguyên quy tắc, dừng tác vụ cần bảo mật IP, tắt hồ sơ và xác minh gateway đã được thu hồi rồi dừng quangit-vpn.timer.

### Một gateway cho mỗi dự án Compose · 1.216.0

- Khi có ít nhất một VPN đang bật, bộ điều phối tạo `<compose-project>-vpn-gateway` bằng đúng image của app khỏe mạnh, có nhãn `pro.quangit.vpn=2`. Tắt VPN cuối cùng sẽ thu hồi gateway vào lần đồng bộ tiếp theo. Proxy HTTP, HTTPS, SOCKS5 và TMProxy vẫn do ứng dụng kết nối trực tiếp tới nhà cung cấp.
- Web và worker gọi `qit-vpn-gateway:8181` trên mạng Docker nội bộ. Bộ tiếp nhận chuyển yêu cầu CONNECT tới socket Unix của đúng ID và phiên bản hồ sơ. Tiến trình VPN kiểm tra token trước khi mở kết nối. Cấu hình cũ, token sai hoặc đường hầm lỗi không thể tự chuyển sang VPN khác. Chính sách dự phòng hay cho phép trực tiếp vẫn do ứng dụng quyết định.
- Mỗi hồ sơ có một vùng mạng Linux, một cặp veth và tường lửa riêng. Đường ra ngoài VPN chỉ dành cho IP, giao thức và cổng của máy chủ VPN. Socket đích buộc vào `wg0` hoặc `tun0`. Dải `198.18.0.0/15` dùng cho liên kết nội bộ trong gateway. Kiểm tra xung đột địa chỉ trước khi cài. Không đổi tuyến VPS hay chia sẻ Docker socket với ứng dụng.
- Gateway cần Docker Linux cho phép `SYS_ADMIN` để tạo vùng mạng và `NET_ADMIN` để thiết lập veth, NAT, định tuyến và tường lửa. Đây là quyền bổ sung trong gateway. Bộ tiếp nhận bỏ cả hai quyền và tiến trình VPN bỏ `SYS_ADMIN` trước khi nhận cấu hình. Giữ hệ thống tệp chỉ đọc, `no-new-privileges`, không dùng `--privileged`. Tệp cấu hình truyền qua stdin và socket nội bộ. Mật khẩu OpenVPN ở tmpfs riêng theo hồ sơ và được dọn khi tiến trình dừng.
- Với N hồ sơ đang bật, trần RAM là 96 + 64 × N MiB, trần CPU là 0,35 × (N + 1) vCPU, tối đa bằng số CPU máy chủ. Đây là giới hạn chung, không phải mức sử dụng thực tế. Khi tăng số VPN, Docker tăng giới hạn tại chỗ. Trần đã tăng được giữ tới khi tạo lại container để tránh ép dừng VPN khác khi hạ giới hạn bộ nhớ. Nếu Docker rootless báo Cgroup Driver là `none`, Docker không thực thi các trần này và bộ điều phối cảnh báo khi cần tăng giới hạn. Theo dõi `docker stats` và giữ giới hạn Admin phù hợp.
- Mỗi tiến trình đang chạy báo trạng thái sau mỗi 5 giây. Quá 20 giây không có tín hiệu, mất thiết bị, OpenVPN dừng hoặc WireGuard quá 90 giây chưa bắt tay lần đầu hay quá 210 giây từ lần bắt tay gần nhất sẽ kích hoạt phục hồi. Thời gian thử lại tăng từ 1 tới 60 giây. Sau 120 giây hoạt động ổn định, thời gian thử lại trở về 1 giây. Quy tắc tự tắt sau ba lần kiểm tra kết nối định kỳ thất bại vẫn áp dụng. Hồ sơ đã tự tắt cần được Admin kiểm tra và bật lại.
- Khi cả container dừng do lỗi, Docker dùng `unless-stopped`. Cấu hình trong RAM sẽ mất và timer nạp lại vào lượt đồng bộ kế tiếp. Nếu kênh điều khiển treo, bộ điều phối khởi động lại gateway và gửi lại danh sách. Tất cả VPN có thể gián đoạn trong thời gian này.

### Bộ nhớ và DNS từ 1.216.2

Dùng `docker top <tên-gateway> -eo pid,comm` để kiểm tra `vpn-launcher`, `vpn-dispatch` và một `vpn-worker` cho mỗi VPN đang bật. Đổi image sẽ tạo lại gateway và các đường hầm cần bắt tay lại. Kiểm tra IP trước khi tiếp tục tác vụ cần VPN.

- Trước lần đồng bộ đầu tiên, gateway tạo `vpn-launcher` để chia sẻ các trang bộ nhớ của Python bằng cơ chế copy-on-write. Tiến trình này chỉ nhận vai trò và đầu kết nối nội bộ. Bộ giám sát gửi cấu hình riêng sau khi từng worker tách mạng và hạ quyền. Nếu bộ khởi tạo lỗi, lần thử tiếp theo dùng trình thông dịch mới, giữ nguyên các worker đang chạy.
- Cứ 5 giây, worker đọc trạng thái hoạt động và địa chỉ IPv4 trực tiếp từ kernel. Ngưỡng bắt tay WireGuard và thời hạn phục hồi giữ nguyên. Khi đo bộ nhớ từng tiến trình, cộng PSS trong `/proc/<pid>/smaps_rollup` để tránh đếm lặp trang dùng chung.
- Các kết nối proxy và VPN cùng chờ phân giải một tên máy và cùng nhóm địa chỉ dùng chung truy vấn DNS đang chạy. Khi có kết quả hoặc lỗi, ứng dụng xóa truy vấn đó. Hủy một yêu cầu không hủy các yêu cầu khác. Tên gateway nội bộ dùng truy vấn IPv4 riêng và vẫn phải trả về đúng một địa chỉ riêng.

### Nâng cấp từ container riêng

1. Sao lưu dữ liệu và khóa, ghi nhận IP từng tuyến, tạm dừng công việc bắt buộc qua VPN. Cập nhật web, worker và bộ điều phối cùng bản. Không cần thay đổi hồ sơ, quy tắc, nhóm hay biến môi trường. Deploy từ mã nguồn giữ nguyên trạng thái timer đã cài. Nếu cài thủ công, chạy lệnh cài ở trên với đúng dự án.
2. Kiểm tra `systemctl is-active quangit-vpn.timer` và `journalctl -u quangit-vpn.service`. Bộ điều phối kiểm tra danh sách đầy đủ trước khi thay đổi Docker. Sau khi gateway xác nhận đã nhận danh sách, bộ điều phối thu hồi các container cũ có tên, nhãn chủ sở hữu và phiên bản hợp lệ. Xác nhận nhận danh sách không bảo đảm từng VPN đã bắt tay.
3. Dùng `docker ps -a --filter label=pro.quangit.vpn.owner=<compose-project>` với tên dự án thực tế và xem `docker logs --tail 50 <compose-project>-vpn-gateway`. Đối chiếu các dòng `VPN retry`, `VPN ready` và **Kiểm tra IP** cho từng VPN. Nếu nhiều hồ sơ lỗi cùng lúc, kiểm tra quyền tạo vùng mạng, veth, iptables, NAT, kernel WireGuard và TUN. Không vô hiệu hóa tường lửa để thử lại.
4. Khi cần hạ về bản dùng container riêng, tạm dừng các tác vụ, giữ bản ghi danh sách đang bật, tắt hết VPN và chờ bộ điều phối hiện tại thu hồi gateway. Xác minh không còn container mang nhãn của dự án, rồi khôi phục web, worker và bộ điều phối cùng phiên bản cũ. Bật lại các hồ sơ đã ghi nhận, đối chiếu quy tắc và IP trước khi chạy lại tác vụ.

## Đối chiếu và quay lui

1. Mở hồ sơ, kiểm tra IP rồi tạo Cron GET đến đích thử thuộc quyền quản trị. Đối chiếu IP đích nhận, không chỉ trạng thái kết nối trên bảng.
2. Thử ngắt đường hầm trong môi trường riêng. Chính sách nghiêm ngặt phải thất bại, nhóm dự phòng phải tới thành viên khác. Đối chiếu số lượt POST ở đích. Kiểm tra SSH, health và readiness trên đường mạng cũ.
3. Đổi từng ghi đè của Cron về kế thừa và hoàn nguyên quy tắc trước khi tắt hồ sơ. Nếu bắt buộc giữ kín IP, tạm dừng tác vụ trước khi bỏ quy tắc. Chờ bộ điều phối thu hồi gateway. Khôi phục phiên bản đã kiểm chứng qua Deploy Production khi cần.
4. Giữ bộ khóa mã hóa của ứng dụng cùng bản sao lưu. Từ 1.197.0, phục hồi đồng bộ outboundpolicies, outboundprofiles, outboundroutes và outboundstate. Sau phục hồi phải xác nhận lại hồ sơ và chính sách trước khi cho phép tác vụ chạy.

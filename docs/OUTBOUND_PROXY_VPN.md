# Kế hoạch và nghiệm thu Proxy & VPN · QuangIT

Bắt đầu ngày 27/12/2026 từ c2919488. Quản trị viên toàn quyền thiết lập đường ra cho các yêu cầu HTTP(S). Cài đặt mới và cập nhật giữ nguyên đường truyền trực tiếp cho tới khi có quy tắc. SSH, quản trị máy chủ, cơ sở dữ liệu, thanh toán và Deploy Production giữ nguyên đường mạng. Không thay tuyến mặc định trên VPS.

## Phạm vi và điều kiện hoàn thành

| Đợt | Công việc | Kiểm tra trước khi bật |
| --- | --- | --- |
| P0 | Lưu hồ sơ có mã hóa, phân quyền, proxy HTTP/HTTPS, SOCKS5 và TMProxy. Quy tắc mặc định, theo dịch vụ, theo công việc. | Thử IP thực, xác thực sai, DNS riêng, chứng chỉ sai, hủy giữa chừng. Xác minh log và phản hồi đã che bí mật. |
| P1 | Tích hợp cron, Google, MyMemory, Lara, webhook, API mạng addon và trình tải HTTP của Website Crawler. | Giữ cache, giới hạn và kiểm tra địa chỉ sau chuyển hướng. Không tự gửi lại POST khi dữ liệu có thể đã đi. Lỗi tuyến bắt buộc phải dừng. |
| P2 | Container riêng cho Proton/WireGuard và OpenVPN. Tự tạo, thay thế, kết nối lại, dừng khi tắt hồ sơ. Standalone tự cài bộ điều phối. | Không mở cổng công khai hoặc gắn Docker socket vào ứng dụng. Chặn chỉ thị thực thi. Ngắt VPN và thử lại để xác nhận không thoát trực tiếp. |
| P3 | Năm tab quản trị, nhóm dự phòng, luân phiên, ưu tiên độ trễ, bộ đếm, biểu đồ, cảnh báo và hướng dẫn vi/en. | Kiểm tra 320/390/1280 px, quyền, xử lý cấu hình cũ, thông báo và điều hướng. |

## Tự động hóa

- Kiểm tra định kỳ các hồ sơ đang bật. Tách phép thử khỏi số liệu nghiệp vụ. Cảnh báo khi đổi trạng thái, giới hạn tần suất và bỏ qua hồ sơ đã tắt.
- Đồng bộ thời hạn và khoảng chờ của TMProxy theo tài khoản. Không đổi IP để xử lý lỗi hạn mức dịch thuật. Chỉ làm mới khi cần hoặc khi quản trị viên yêu cầu và nhà cung cấp cho phép.
- Khi kết nối lỗi trước khi gửi, xử lý theo chính sách của quy tắc. Nghiêm ngặt dừng, dự phòng chỉ thử thành viên cùng nhóm, cho phép trực tiếp mới được trở về đường mạng VPS. Không tự hạ mức bảo vệ khi thiếu cấu hình.
- Công việc chạy nền phải có giới hạn thời gian, kiểm soát đồng thời và không ảnh hưởng lịch cron khác.

## Phát hành

Chạy kiểm thử trong worktree riêng với khóa và dữ liệu giả. Kiểm tra hướng dẫn quản trị, định dạng, kiểm thử liên quan, Fast CI và các kiểm tra bắt buộc tại đúng SHA. Sau triển khai, kiểm tra SHA, health, readiness và thử nghiệm từng nhà cung cấp có sẵn trước khi bật quy tắc. Chưa có khóa hoặc tệp VPN thật thì giữ hồ sơ chưa bật và ghi rõ phạm vi chưa nghiệm thu.

## Vận hành bản 1.163.0

Vào **Admin Dashboard → Hệ thống nâng cao → Proxy & VPN** bằng tài khoản Admin toàn quyền. Thiết bị phải được tin cậy và các thao tác ghi cần xác thực gần đây. Đặt tên hồ sơ, lưu thông tin xác thực rồi bật khi sẵn sàng kiểm tra. Nút **Kiểm tra IP** gửi một yêu cầu HTTPS qua hồ sơ đến [ipify](https://www.ipify.org/). Nhà cung cấp kiểm tra thấy địa chỉ đầu ra. Dữ liệu nghiệp vụ không đi kèm yêu cầu này. Máy chủ tự đo lại khoảng 2–3 phút một lần. Cảnh báo sự cố, khôi phục và IP sắp hết hạn được chống trùng theo giờ.

- Proxy HTTP, HTTPS cần hỗ trợ CONNECT tới IP và cổng đích, kể cả cổng 80 nếu dùng HTTP thuần. Proxy HTTPS phải có chứng chỉ hợp lệ. SOCKS5 hỗ trợ tài khoản và mật khẩu. Proxy nhập thủ công phải có địa chỉ công khai. Cả máy chủ proxy và đích đều được kiểm tra địa chỉ khi kết nối. DNS được phân giải tại máy ứng dụng. Ưu tiên IPv4. HTTPS giữ nguyên tên miền và kiểm tra chứng chỉ đích.
- Với [TMProxy API](https://docs.tmproxy.com/tmproxy-apis/get-new-proxy/), chọn HTTP hoặc SOCKS5, mã khu vực và nhà mạng (0 để nhà cung cấp tự chọn). Khóa riêng để trống lúc tạo sẽ dùng khóa TMProxy hệ thống. Một lần đổi IP ảnh hưởng mọi hồ sơ dùng cùng khóa. Dùng một hồ sơ tự làm mới cho mỗi khóa. Cron TMProxy thủ công cũ vẫn độc lập. Không bật cả hai cho cùng khóa.
- [Proton VPN](https://protonvpn.com/support/wireguard-configurations) hỗ trợ xuất tệp .conf. Chọn Linux, một peer, IPv4 và AllowedIPs bao gồm 0.0.0.0/0. Với OpenVPN dùng .ovpn có CA nhúng, máy chủ IPv4 hoặc tên miền, hỗ trợ UDP hoặc TCP. Trình nhập dựng lại cấu hình tối thiểu, dùng remote đầu tiên và loại bỏ chỉ thị không được hỗ trợ. Không dùng đường dẫn khóa bên ngoài. Tệp tối đa 64 KiB. Tối đa 6 hồ sơ VPN, 32 kết nối tổng cộng, 16 nhóm.
- **Thứ tự chọn** gồm kết nối riêng của Cron, quy tắc dịch vụ hoặc mã addon, quy tắc tiện ích chung và mặc định. Bỏ quy tắc để kế thừa. Nhóm chọn theo thứ tự danh sách, luân phiên theo tiến trình hoặc ưu tiên độ trễ. Khi đã gửi dữ liệu, hệ thống không mở lại yêu cầu trên tuyến khác. Chính sách thử lại riêng của hàng đợi vẫn áp dụng. Cơ chế chọn nhà cung cấp dịch và cache bản dịch vẫn độc lập.
- Với tiện ích JavaScript, chỉ API networkRequest đã cấp quyền network:outbound được áp dụng tự động. Tiện ích native cần dùng host.services.outboundAgent. Cập nhật gói mẫu Website Crawler lên 1.5.0 để áp dụng cho tải HTTP và các yêu cầu được chặn và chuyển qua trình tải của Chromium. Không tự ghi đè tiện ích đã cài. Các dịch vụ dùng kết nối riêng như GitHub, Cloudflare, thanh toán không đi qua bộ chọn này.
- Hoạt động lưu tối đa 250 lượt kết nối, biểu đồ 40 lượt. Bộ đếm lấy từ socket ứng dụng, không phải số liệu đối soát cước. Mở lại hoặc làm mới để xem mẫu mới nhất. Không lưu URL, nội dung, tiêu đề hoặc khóa trong nhật ký này.

## Cài đặt VPN tách biệt

Ứng dụng giữ đường ra hiện tại đến khi Admin tạo quy tắc. Cập nhật image và dependency từ lockfile. Không cần cài đặt thêm cho proxy HTTP, HTTPS, SOCKS5 và TMProxy. Giữ nguyên TOTP_ENCRYPTION_KEY và bộ khóa hiện tại khi chuyển máy. Cần cho phép HTTPS tới tmproxy.com khi dùng TMProxy và api.ipify.org khi bật kiểm tra IP.

Trên Docker Linux có systemd, [Standalone](../standalone-installer/ONLINE_INSTALL.md) từ gói 1.166.1 tự cài và kiểm tra bộ điều phối sau khi HTTPS sẵn sàng, kể cả khi cài offline hoặc tiếp tục cài đặt. Đặt `QUANGIT_VPN_ENABLED=0` mỗi lần chạy để bỏ qua. Với `install.sh` từ mã nguồn, đặt `QUANGIT_VPN_ENABLED=1` để cài cùng ứng dụng.

Dịch vụ `quangit-vpn.service` chỉ chạy theo từng lượt. Giữa các lượt, timer vẫn hoạt động và dịch vụ có thể ở trạng thái `inactive` với kết quả `success`. Với máy đã cài, từ checkout của đúng bản phát hành, chạy bằng root lệnh `python3 -I standalone-installer/vpn_host.py install <compose-project>` với tên dự án Compose thực tế. Yêu cầu một app khỏe mạnh thuộc mạng mặc định hoặc frontend của dự án, Docker tại /usr/bin/docker, WireGuard trong kernel hoặc /dev/net/tun cho OpenVPN. Kiểm tra trạng thái bằng systemctl status quangit-vpn.timer và journalctl -u quangit-vpn.service. Mỗi gateway giới hạn 96 MiB và 0,35 CPU. Bộ điều phối chỉ tạo container khi bật hồ sơ. Chờ tối đa một chu kỳ đồng bộ khoảng 45 giây sau thay đổi và thời gian bắt tay VPN. Khi cập nhật bộ điều phối, chạy lại lệnh cài cùng tên dự án. Không mở cổng 8181 ra ngoài.

Trước khi gỡ, hoàn nguyên quy tắc, dừng tác vụ cần bảo mật IP, tắt hồ sơ và xác minh gateway đã được thu hồi rồi dừng quangit-vpn.timer.

Bộ điều phối máy chủ lấy danh sách VPN đã bật từ ứng dụng khỏe mạnh, khởi động lại container bị dừng hoặc đổi cấu hình và dọn container đã tắt đúng chủ sở hữu. Mỗi gateway dùng chính image của ứng dụng đã triển khai, một mạng Docker riêng với máy chủ và tên nội bộ, không công bố cổng ra Internet. Chỉ container VPN nhận NET_ADMIN. Luồng TCP phía đích bị ràng buộc với thiết bị VPN và tường lửa chặn đường ra khác. Tệp nhập được chuyển qua stdin và tmpfs. Không chạy cấu hình do người dùng tải lên dưới dạng shell.

## Đối chiếu và quay lui

1. Mở hồ sơ, kiểm tra IP rồi tạo Cron GET đến đích thử thuộc quyền quản trị. Đối chiếu IP đích nhận, không chỉ trạng thái kết nối trên bảng.
2. Thử ngắt đường hầm trong môi trường riêng. Chính sách nghiêm ngặt phải thất bại, nhóm dự phòng phải tới thành viên khác. Đối chiếu số lượt POST ở đích. Kiểm tra SSH, health và readiness trên đường mạng cũ.
3. Đổi từng ghi đè của Cron về kế thừa và hoàn nguyên quy tắc trước khi tắt hồ sơ. Nếu bắt buộc giữ kín IP, tạm dừng tác vụ trước khi bỏ quy tắc. Chờ bộ điều phối thu hồi gateway. Khôi phục phiên bản đã kiểm chứng qua Deploy Production khi cần.
4. Giữ bộ khóa mã hóa của ứng dụng cùng bản sao lưu. Cấu hình mã hóa nằm ở outboundpolicies, thông tin trạng thái có thể tái tạo nằm ở outboundstate. Sau phục hồi phải xác nhận lại hồ sơ và chính sách trước khi cho phép tác vụ chạy.

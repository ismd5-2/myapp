# Bật quét tệp gửi đi cho Zalo MCP · 1.203.1

Áp dụng từ 31/12/2026. Cần quyền quản trị máy chủ. Thực hiện trên máy thử trước. Chỉ thực hiện bước AWS sau khi [pipeline chính thức](AWS_SOURCE_RELEASE.md) đã triển khai bản có hỗ trợ cấu hình này. Deploy mã không tự cài ClamAV, không thay đổi quyền của Muse hoặc khởi động lại cơ sở dữ liệu.

## Trước khi bật

1. Kiểm tra `free -h`, `df -h /var/lib`, `nproc`, `docker stats --no-stream` và tải cao điểm. Dành chỗ cho cả MongoDB, ứng dụng, deploy, cập nhật chữ ký và quá trình quét. Với cấu hình mẫu dưới đây nên dự trù riêng khoảng 3 GiB RAM cho clamd và thêm tài nguyên cho FreshClam. Đây là mức khởi đầu để đo trên máy thử. **Không triển khai cùng máy nếu VPS chỉ có 2 GiB RAM**. Nâng cấu hình trước hoặc tạm dùng phản hồi văn bản đã được phép. Không mở cổng 3310, không gửi dữ liệu riêng sang dịch vụ quét công cộng, không bỏ qua bước quét.
2. Kiểm tra dịch vụ hiện có bằng `systemctl status clamav-daemon.service clamav-daemon.socket clamav-freshclam.service`. Nếu đã có người dùng khác, kiểm kê và bảo toàn cấu hình của họ. Không ghi đè bản đang dùng. Sao lưu cấu hình, xác nhận bản sao lưu ứng dụng, chọn cửa sổ bảo trì, tạm ngừng nhận yêu cầu gửi và đối chiếu hàng đợi đang chạy trước khi thay container. Khi đã cấu hình mà mất kết nối thì ảnh chuẩn hóa cũng bị chặn.
3. Trên AWS, lấy GID thực tế bằng `sudo docker exec quangitpro-app-1 id`. Xác minh ánh xạ GID của Docker trên host, kể cả khi dùng user namespace. Dùng nhóm cục bộ tương ứng chỉ khi nhóm đó đáng tin cậy, không mở quyền cho mọi người. Kiểm tra bằng `getent group GID`. Nếu không có nhóm thích hợp, dừng để cấp quyền socket có kiểm soát.

## Cài trên Ubuntu có systemd

Cài bản còn được hỗ trợ từ kho có chữ ký. Giữ daemon cục bộ, chỉ cho phép FreshClam cập nhật từ nguồn ClamAV đã duyệt. Không chạy `freshclam` thủ công đồng thời với daemon cập nhật.

```sh
sudo apt-get update
sudo apt-get install --no-install-recommends clamav-daemon clamav-freshclam
sudo systemctl enable --now clamav-freshclam.service
sudo journalctl -u clamav-freshclam -n 30 --no-pager
sudo clamscan --version
```

Đợi tải xong các cơ sở dữ liệu main, daily và bytecode. Kiểm tra `/etc/clamav/freshclam.conf` dùng `Checks 12` và `NotifyClamd /etc/clamav/clamd.conf`. Khởi động lại FreshClam nếu sửa. Cập nhật gói engine qua kho hệ điều hành. Cảnh báo nếu cập nhật lỗi, chữ ký cũ quá 48 giờ, quét chậm, OOM hoặc dịch vụ ngừng. So sánh phiên bản chữ ký đã nạp bằng `clamdscan --version` với dữ liệu trên đĩa. Khi quá hạn, tạm ngừng gửi tệp đến khi cập nhật và quét thử đạt.

Dùng `sudoedit /etc/clamav/clamd.conf`. Sửa từng dòng hiện có, tránh khai báo trùng. Thay GROUP_NAME bằng tên nhóm đã xác minh. Bỏ mọi dòng bật TCPSocket. Giữ quyền thư mục và hồ sơ AppArmor của gói. Bật kiểm tra giới hạn để tệp nén vượt ngưỡng không được coi là sạch.

```text
User clamav
LocalSocket /run/clamav/clamd.ctl
LocalSocketGroup GROUP_NAME
LocalSocketMode 660
StreamMaxLength 12M
MaxFileSize 12M
MaxScanSize 120M
AlertExceedsMax yes
MaxScanTime 8000
MaxThreads 2
MaxQueue 8
ConcurrentDatabaseReload no
```

Kiểm tra bằng `sudo clamconf -n` tại chỗ, không đăng toàn bộ cấu hình. Nếu có socket activation, kiểm tra `systemctl cat clamav-daemon.socket`. Đặt cùng đường dẫn, nhóm và quyền qua `sudo systemctl edit clamav-daemon.socket`. Xóa danh sách ListenStream kế thừa trước khi đặt giá trị mới.

```ini
[Socket]
ListenStream=
ListenStream=/run/clamav/clamd.ctl
SocketUser=clamav
SocketGroup=GROUP_NAME
SocketMode=0660
```

Giới hạn tài nguyên bằng `sudo systemctl edit clamav-daemon.service`. Tăng RAM nếu đo tải thực tế không đủ. Không hạ mức quét để khắc phục lỗi bộ nhớ.

```ini
[Service]
MemoryHigh=2500M
MemoryMax=3G
CPUQuota=100%
TasksMax=64
```

```sh
sudo systemctl daemon-reload
sudo systemctl stop clamav-daemon.service
# Chỉ chạy dòng kế nếu có unit .socket
sudo systemctl restart clamav-daemon.socket
sudo systemctl enable --now clamav-daemon.service
sudo systemctl is-active clamav-daemon clamav-freshclam
sudo stat -c '%F %U %G %a' /run/clamav/clamd.ctl
sudo ss -ltnp | grep -E 'clamd|:3310'  # không được có kết quả
sudo clamdscan --stream /etc/hosts
```

Xác minh socket thật, mode 660, thư mục cha cho phép nhóm đi qua, không có dịch vụ TCP và quét trả OK. Không cho tài khoản ứng dụng sửa thư mục chứa socket. Nếu systemd tạo lại thư mục sau khi restart, kiểm tra lại từ container vì bind mount có thể trỏ tới thư mục cũ. Khi nạp lại chữ ký, `ConcurrentDatabaseReload no` giảm đỉnh RAM nhưng có thể làm quét tạm thời không sẵn sàng.

## Kết nối vào ứng dụng

Web nhận POST và worker quét lại trước khi gửi. Với máy tách tiến trình, cài dịch vụ tương ứng trên mỗi host, truyền `ZALO_MCP_CLAMD_SOCKET=/run/clamav/clamd.ctl` và mount thư mục `/run/clamav:/run/clamav:ro` vào từng container xử lý Zalo. Chỉ đặt biến trong .env là chưa đủ. Không cấp socket cho container khác. Mount thư mục để theo được socket được tạo lại. Không bật phiên âm chỉ để gửi.

### Riêng AWS quangit.pro

Máy hiện dùng app kết hợp trong project quangitpro. vps-manager là worker Fleet, không cần clamd. Không dùng docker-compose.yml mặc định của repo, không dùng tệp override riêng và không sửa blueprint. Chỉ thêm đúng cặp biến và mount vào app trong tệp riêng của host. Bản phát hành kế tiếp kiểm tra và giữ nguyên cấu hình.

Trong cửa sổ bảo trì, sau khi đối chiếu SHA được duyệt, chạy bằng root trong checkout production sạch. Đặt biến môi trường `UPDATE_GITHUB_REPOSITORY` theo đúng repository đã duyệt trên host. [Công cụ bật quét](../ops/production/enable-zalo-clamd.py) giữ khóa triển khai suốt thao tác. Công cụ kiểm tra cấu hình và thử quét bằng đúng image hiện hành trước khi thay tệp. Chỉ tạo lại app ở nguyên SHA. Nếu kiểm tra sau thay đổi lỗi thì khôi phục cấu hình cũ. Không in tệp Compose hoặc env ra log.

```sh
sudo -i
cd /www/wwwroot/quangit.pro
export UPDATE_GITHUB_REPOSITORY=ismd5-2/myapp
git rev-parse HEAD
curl -fsS http://127.0.0.1:3000/api/system/health
```

Chỉ tiếp tục khi SHA khớp kết quả deploy và phiên bản từ 1.203.1. Nếu là hệ thống nhiều node, điều phối drain theo Fleet trước, không chạy đồng thời với cập nhật khác.

```sh
SHA=$(git rev-parse HEAD)
python3 -IB ops/production/enable-zalo-clamd.py "$SHA"
# Chỉ khi lệnh trên báo PASS, chạy lại với --apply để bật.
python3 -IB ops/production/enable-zalo-clamd.py "$SHA" --apply
exit
```

Nếu bị mất phiên giữa chừng hoặc cần quay lui, dừng nhận yêu cầu, xác minh không có deploy mới, đối chiếu SHA, image và tệp sao lưu đúng giao dịch. Giữ cùng khóa bằng `flock -n /tmp/quangit-deploy.lock bash` trong shell root. Khôi phục tệp Compose 0600 từ bản sao ngay trước thao tác, chỉ khi chưa có thay đổi khác. Nếu đã có thay đổi khác, bỏ riêng cặp biến và mount bằng quy trình duyệt cấu hình. Dùng lệnh dưới để tạo lại app ở đúng image, kiểm tra sức khỏe và thoát shell khóa. Thực hiện trước khi hạ về bản chưa hỗ trợ mount. Tệp bắt buộc quét sẽ tiếp tục bị chặn khi thiếu cấu hình.

```sh
dc() { docker compose -p quangitpro -f /srv/quangit-production-candidate/compose.json --profile cutover --profile worker "$@"; }
dc config --quiet && dc up -d --no-deps --no-build --pull never --wait app
dc exec -T app node scripts/internal-readiness.js "$(git rev-parse HEAD)"
dc exec -T app node scripts/release-smoke.js deploy-check --sha "$(git rev-parse HEAD)"
exit
```

## Nghiệm thu

1. Từ từng container xử lý Zalo chạy `node scripts/check-zalo-clamd.js` bằng tài khoản ứng dụng. Trên AWS dùng `sudo docker exec quangitpro-app-1 node scripts/check-zalo-clamd.js`. Phải qua PING trong 1 giây và INSTREAM 10.485.760 byte trong 10 giây. Kiểm tra health, readiness, SHA, trạng thái máy quét trên Tổng quan của Zalo Bot và `zalo_bot_info.scannerConfigured`. Cờ true chỉ biểu thị đã có biến. Thử tệp kiểm tra chuẩn của nhà cung cấp chống virus trong lab cách ly trước khi cấp quyền. Không gửi mẫu đó qua Zalo.
2. Xác nhận quyền đúng ứng dụng và đồng thuận của người nhận. Chuẩn bị ba tin riêng thử mới từ cùng người nhận, chưa ACK, chưa trả lời. Tải AAC/ADTS, MP3 và PDF theo [giao thức của Muse](MCP_ATTACHMENTS.md#trả-lời-tin-riêng-zalo-bằng-thoại), mỗi tệp dùng một tin khác nhau. Nếu cần thử cả MP3 chuyển thành thoại, dùng tin thứ tư và AAC sau chuyển đổi. Mỗi upload phải trả 201. Xem trước, gửi theo quyền, chờ duyệt nếu cần. Đối chiếu requestId, trạng thái accepted và xác nhận người nhận nghe được thoại, thấy đúng hai tệp. Không ghi token, mã tin, tệp hay đường dẫn socket vào biên bản công khai.
3. Kiểm tra POST 10.485.761 byte trả 413 và MP3 gắn nhãn AAC trả 400 invalid_asset_format. Không gửi tiếp nếu upload trả kết quả khác dự kiến. Không tắt máy quét production để thử lỗi. Lỗi scanner_not_configured cần sửa cấu hình, scanner_unavailable cần kiểm tra dịch vụ, mount, quyền, thời gian chờ và chữ ký. Không tự thử liên tục vì mỗi lần tải đã giữ chỗ đều tính hạn mức.

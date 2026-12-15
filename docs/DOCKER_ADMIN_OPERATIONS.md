# Vận hành Docker trên máy chính

## Theo dõi sự cố Docker trên máy chính · 1.116.0 · 15/12/2026

Tùy chọn này mặc định tắt. Nó dùng Trung tâm sự cố và bản tin nội bộ theo quyền xem sự cố. Không mở thêm quyền Docker, không gửi email riêng và không tự khởi động lại dịch vụ.

1. Sau khi các bước phát hành đạt, đối chiếu bản ứng dụng, update-agent.php, docker-inventory.php và docker-monitor.py với cùng nguồn. Xác minh quy trình cài bộ thu và các giới hạn ở phần giám sát bên dưới trên môi trường cách ly. Không bật chỉ dựa vào việc ứng dụng đã cập nhật.
2. Dùng kênh agent đã xác thực, đối chiếu tên máy từ danh sách Docker và docker-signals với máy chính đã nghiệm thu. Kiểm tra đồng hồ, ít nhất 5 phút thu liên tục, không thiếu trang, không báo mất sự kiện và mẫu mới nhất trong 90 giây.
3. Nếu đã duyệt giám sát vận hành, kiểm tra operations_monitor_enabled đang bật. Trong quản lý cấu hình, đặt docker_incident_host kiểu chuỗi, không công khai, đúng tên máy vừa đối chiếu. Để trống nếu chưa đủ điều kiện. Không dùng địa chỉ máy khác hay khóa kết nối làm giá trị.
4. Quan sát Trung tâm sự cố với tài khoản có quyền. Mỗi phút kiểm tra tối đa một lần trên cùng máy. Hai lần healthcheck thất bại liên tiếp khi trạng thái đã là unhealthy hoặc ba lần khởi động lại trong 5 phút tạo cảnh báo. Từ năm lần, nâng lên mức nghiêm trọng. Sự kiện OOM cần bằng chứng trực tiếp. Mã thoát khác 0 đứng riêng. Tác vụ một lần, máy đang bảo trì, lần triển khai gần đây và thao tác thủ công liên quan được loại trừ.
5. Nếu mất nguồn hoặc không khớp máy thì chỉ có cảnh báo cấp máy. Không xác nhận phục hồi dịch vụ trên dữ liệu cũ, đứt đoạn, quá 500 sự kiện, thiếu trang hoặc còn bản sao chưa khỏe. Chỉ các dịch vụ Compose có đủ định danh được theo dõi. Không tự đóng hồ sơ đang được Admin xử lý. Kiểm tra nguồn 502 và 503 riêng theo hướng dẫn bên dưới.
6. Để tắt, xóa giá trị docker_incident_host và xác minh các tiến trình đã nạp lại cấu hình. Kiểm tra không có lượt mới sau một chu kỳ. Giữ lịch sử sự cố và dữ liệu đo. Nếu cần quay lại bản cũ, tắt tùy chọn trước, dùng quy trình phục hồi phiên bản đã duyệt và xác minh lại danh sách, agent, trạng thái sẵn sàng.

## Đối chiếu 502 và 503 trên máy chính · 1.116.0 · 15/12/2026

Đồng bộ ứng dụng và agent từ cùng bản phát hành. Dữ liệu Docker cần bộ thu thập ở mục dưới. Đối chiếu chỉ chạy khi người quản trị yêu cầu, sau khi kiểm tra quyền Docker, Sự cố và từng nguồn dữ liệu phụ. Áp dụng giới hạn 6 lần mỗi phút cho mỗi tài khoản và 2 lần đồng thời mỗi tiến trình. Không có thao tác tự phục hồi hoặc gửi thông báo từ yêu cầu đọc này.

- Trong Chi tiết Docker, chọn thời điểm theo múi giờ trên trình duyệt và phiên bản Nginx cần xem. Phạm vi gồm 5 phút trước và 5 phút sau, giới hạn ở thời điểm hiện tại. Khi chưa đủ 5 phút sau sự cố, kiểm tra lại sau. Máy và container phải đúng với sự cố đang điều tra.
- Đọc qua kênh chính, lấy tối đa một nguồn truy cập và một nguồn lỗi của Nginx đã chọn. Danh sách có thể thiếu dữ liệu do xoay log, nhiều website, giới hạn đọc hoặc thiếu quyền. Bằng chứng Nginx là tín hiệu cấp máy. Không gán tín hiệu cho một URL chỉ bằng thời điểm. Không gửi dòng log, địa chỉ IP hoặc chuỗi truy vấn về trình duyệt qua màn hình này.
- Đối chiếu tối đa 50 lần triển khai hoặc hoàn tác gần đây, 10 thay đổi cấu hình Nginx thành công trong khoảng và nhịp mới nhất của Worker khớp tên máy nếu có. Nhịp mới nhất không thay thế được lịch sử nhịp. Trong cửa sổ này Docker lọc theo đúng ID và dùng tối đa 100 sự kiện gần nhất của khung thời gian đã đọc.
- Khi nghiệm thu cần đối chiếu với nguồn gốc trên cùng máy. Mã thoát 137 riêng lẻ chưa xác nhận hết bộ nhớ. Ba lượt Restart trong 5 phút có thể do bảo trì. Chức năng đối chiếu chỉ hiển thị các tín hiệu. Bộ theo dõi sự cố định kỳ ở mục trên được bật riêng. Muốn hoàn tác, đưa ứng dụng và helper về bản tương thích trước đó.

## Lịch sử Docker cục bộ · 1.116.0 · 15/12/2026

Triển khai trên máy chính theo luồng phát hành hiện có. Tính năng bổ sung này mặc định tắt. Bảng container, số đo tức thời và log vẫn hoạt động khi thiếu lịch sử. Chưa có cơ chế tự cài timer.

1. Đối chiếu SHA của agent và ứng dụng. Cần Linux, systemd, Docker CLI tại `/usr/bin/docker`, Python 3 có SQLite và dung lượng trống cho dữ liệu cùng nhật ký giao dịch. Dành tối thiểu 400 MiB khi thử. Chỉ tiến trình trên máy chủ dùng Docker. Không cấp thêm quyền cho ứng dụng.
2. Quy trình phát hành mã nguồn trên AWS đồng bộ `docker-inventory.php`, `docker-operation.php`, `docker-monitor.py` và `update-agent.php` từ cùng commit vào `/www/server/app-update/`. Các tệp này nằm trong bản sao khôi phục của lượt triển khai. Trên máy dùng cách cài khác, đồng bộ bốn tệp từ cùng bản phát hành trước khi sử dụng. Giữ khóa ép lệnh và các kiểm tra hiện hành. Tạo `/www/backup/app-updates/docker-monitor` thuộc root, mode 0700. Đặt hai tệp `scripts/docker-monitor.service` và `scripts/docker-monitor.timer` vào `/etc/systemd/system/` dưới quyền root, tránh cho người dùng web ghi vào mã và dữ liệu. Kiểm tra từng đường dẫn theo cấu hình máy.
3. Xác minh hai unit với `systemd-analyze verify`, nạp lại cấu hình systemd, chạy thử service trong môi trường cách ly. Đọc lại một ID hợp lệ qua agent rồi kiểm tra trạng thái, tải máy, độ trễ, khoảng trống và dung lượng SQLite. Chỉ bật timer sau nghiệm thu. Đo ít nhất hai chu kỳ để có tốc độ mạng và đĩa. Không dùng số đo của ID cũ cho container mới.
4. Chu kỳ dự kiến 30 giây, tối đa 256 ID chạy trong một lô. Giữ số liệu gốc 2 giờ, trung bình và đỉnh theo mốc 5 phút trong 24 giờ và 30 phút trong 7 ngày. Có thể giữ thêm một mốc ở biên. Số liệu từ Docker CLI có làm tròn. Tổng dung lượng tệp SQLite giới hạn 192 MiB, tách riêng phần dự phòng cho giao dịch. Khi đầy hoặc bị gián đoạn, cảnh báo dữ liệu cũ, kiểm tra dịch vụ và dung lượng trước khi tăng tải.
5. Đọc sự kiện vòng đời và sức khỏe bằng khoảng thời gian chồng lấn, khử trùng theo ID, thời điểm và hành động. Lần đầu lấy tối đa 60 giây trước đó. Khi phục hồi chỉ đọc lại tối đa 15 phút và còn phụ thuộc bộ đệm Docker. Giữ khoảng 20.000 sự kiện trong 7 ngày. Chi tiết giới hạn 100 sự kiện mới nhất trên một ID và khoảng đã chọn. Không lưu log, biến môi trường hay toàn bộ nhãn. Kiểm tra đồng bộ giờ trên máy.
6. Khi cần hoàn tác, tắt timer, chờ service đang chạy kết thúc rồi đưa ứng dụng và agent về cùng phiên bản trước. Giữ kho số liệu và biên nhận để đối soát. Không dừng Docker, không khởi động lại dịch vụ người dùng.

## Xác minh dịch vụ Docker sau Start và Restart · 1.116.0 · 15/12/2026

Đồng bộ `scripts/docker-operation.php` với agent trên từng máy theo quy trình triển khai hiện có. Giữ quyền, khóa và kho biên nhận cũ. Xác minh mã helper thực tế trước khi mở tính năng. Không cần thêm lệnh SSH, biến môi trường hay quyền Docker. Agent cũ chỉ xác nhận lệnh nên giao diện có thể báo chưa xác minh được dịch vụ.

Lệnh hoàn tất khi đúng container trở về trạng thái mong đợi. Bước kiểm tra sau đó đọc healthcheck Docker của lần khởi động đó. App cần phép thử `/api/system/ready`. VPS Manager cần phép thử `vps-worker-health.js` sau khi qua thời gian hiệu lực của nhịp cũ. Kết quả này chỉ áp dụng cho dịch vụ tại máy đích. Kiểm tra riêng đường dẫn công khai và mã phiên bản khi nghiệm thu Production.

Thời hạn kiểm tra dựa trên healthcheck, trong khoảng 60 đến 600 giây. Mất phản hồi thì đối soát biên nhận trên máy ban đầu, tuyệt đối không gửi lại lệnh. Nếu cần quay lại, dừng mở thao tác mới, đối soát tác vụ đang chờ rồi khôi phục ứng dụng và helper tương thích. Giữ dữ liệu và lịch sử hiện có.

## Máy phụ và tài nguyên Docker · 16/12/2026

Đọc trên bản ứng dụng và agent cùng đợt. Không tự cập nhật máy phụ để lấy số liệu. Sau khi nâng helper qua quy trình Fleet, dùng Kiểm tra máy, kiểm tra đúng node và thời điểm thu. Worker chỉ yêu cầu danh sách trong bước inventory. Agent cũ hoặc sai danh tính không có số liệu. Khi thay máy hoặc đổi revision phải kiểm tra lại. Cần docker.read và loadbalancer.read, hiển thị tối đa 64 máy, 100 container mỗi máy. Nhịp Worker dưới 45 giây, trạng thái tuyến dưới 90 giây và ảnh chụp dưới 5 phút là ba tín hiệu độc lập.

Tài nguyên Docker và Compose chỉ đọc máy chính theo yêu cầu Admin. Đếm thẻ image, không cộng dung lượng các thẻ trùng. Dung lượng trống thuộc hệ thống tệp gốc của Docker, không phải dung lượng có thể dọn. Tối đa 100 dòng mỗi nhóm, bao gồm liên kết container đã dừng. Nếu thiếu dữ liệu, máy đổi trạng thái hoặc quá hạn, làm mới sau khi kiểm tra agent. Không xóa tài nguyên từ báo cáo. Tắt bằng cách khôi phục bản ứng dụng và helper tương thích; trường ảnh chụp tùy chọn không cần xóa.

### Lịch bảo trì và dọn image

Dùng cấu hình nội bộ không công khai docker_maintenance_windows kiểu mảng, mặc định rỗng. Mỗi mục gồm host khớp chính xác máy chính, start và end dạng UTC YYYY-MM-DDTHH:mm:ssZ. Tối đa 32 mục, tối đa 24 giờ/mục. Mở lại báo cáo Tài nguyên để kiểm tra khoảng kế tiếp hoặc khoảng đang diễn ra. Đến giờ chỉ tạm dừng đối soát sự cố Docker, không ngừng thu mẫu, không đặt cả trang vào bảo trì và không thay container. Bản ghi sai định dạng không tắt giám sát. Xóa mục để hủy; kiểm tra lại sau khi nạp cấu hình.

Trên máy phát hành theo AWS, chạy scripts/backup-recovery-image-prune.sh --dry-run để lập danh sách. Mặc định chỉ xem trước. Chỉ người vận hành đã duyệt danh sách mới được dùng --apply trong thời gian bảo trì, khi không có build, chuyển phiên bản hoặc khôi phục. Không thay lịch cũ tự động. Giữ image có tag, digest, nhãn recovery, image được bất kỳ container nào tham chiếu, các image và old_images trong mọi biên nhận phát hành. Không xóa image dưới 72 giờ, volume, mạng, lớp cha hoặc cache. Nếu không đọc đủ trạng thái, dừng và kiểm tra lại. Xóa image không thể hoàn tác nếu không còn nguồn.

### Phục hồi giới hạn, không bật tự động

Trong báo cáo Compose, đối chiếu tên máy, dự án, dịch vụ, chính sách và bộ đếm thực tế của Docker. Không dùng bộ đếm để kết luận nguyên nhân lỗi. Không có lệnh tự khởi động lại trong Dashboard.

Chỉ với dự án crawler độc lập trên AWS, có thể ghép deploy/compose.crawler-retry.yml sau deploy/compose.website-crawler-aws.yml theo quy trình phát hành crawler đã duyệt. Kiểm tra docker compose config trên hai tệp trước và đối chiếu với bản gốc: chỉ chromium.restart được đổi từ unless-stopped sang on-failure:3. Mặc định không ghép. Docker thử lại tối đa ba lần khi tiến trình thoát lỗi; không xử lý chỉ báo unhealthy, không tự chạy lại sau khi daemon khởi động lại như chính sách cũ. Không áp dụng cho app, cơ sở dữ liệu, Fleet, tác vụ một lần hoặc ngay trong bảo trì. Lịch bảo trì giám sát không điều khiển Docker Engine. Cần kiểm tra hàng đợi trống, bản dự phòng và có người duyệt trước khi đổi. Muốn hoàn tác, bỏ tệp bổ sung và triển khai lại cấu hình gốc của crawler, kiểm tra policy, trạng thái và một tác vụ mẫu.

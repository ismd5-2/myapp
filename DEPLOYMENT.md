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

## NotifyVN và Firebase Cloud Messaging · 1.115.0 · 15/12/2026

Kênh FCM là tùy chọn và mặc định tắt. Giữ nguyên Compose, TLS, cổng và quy trình cấp khóa. Với SSE, proxy phải giữ kết nối, cho phép tiêu đề X-API-Key và không đệm luồng sự kiện. Với FCM, cho phép máy chủ kết nối HTTPS đi tới oauth2.googleapis.com và fcm.googleapis.com. Đồng bộ đồng hồ, duy trì khóa mã hóa hiện tại và sao lưu an toàn kho khóa khi chuyển VPS. Các thông tin xác thực dùng AES-256-GCM qua secretCrypto và được đưa vào kiểm kê xoay khóa. Đảm bảo chỉ mục duy nhất có điều kiện trên apikeys.fcm.tokenHash và TTL 30 ngày trên notifyvnfcmlogs.at được tạo trong quy trình tạo chỉ mục của hệ thống.

Trong Admin Dashboard → API & Tích hợp → Firebase Cloud Messaging, dùng secrets.read để xem và secrets.write cùng xác minh quản trị gần đây để thay đổi. Thêm ứng dụng Android com.ismd5.notifyvn vào dự án Firebase và bật Firebase Cloud Messaging API. Chọn google-services.json và tệp JSON của tài khoản dịch vụ chỉ có quyền gửi FCM trong cùng dự án. Không đưa khóa vào Git, APK hay nhật ký. Lưu cấu hình tắt gửi cho tới khi kiểm tra kết nối thành công và bật lại. Kiểm tra gọi OAuth và xác thực yêu cầu gửi bằng validate_only. Chỉ thao tác Gửi thử mới kiểm tra một điện thoại cụ thể. Khi chưa có Firebase, bỏ qua các bước này và dùng SSE.

Cài [NotifyVN](android/notifyvn/README.md#quangit), mỗi máy một khóa notifyvn.read, bật nhận tin nền trên máy và đối chiếu đăng ký. Dùng Gửi thử rồi kiểm tra lịch sử đọc, tiếp theo gửi qua API hoặc MCP để kiểm tra chống trùng. Không dùng dữ liệu thật trong thử nghiệm. Nếu chuyển dự án, kiểm tra đăng ký lại trên điện thoại. Khi có sự cố, tắt FCM, thu hồi khóa dịch vụ cũ tại Google nếu cần và duy trì SSE. Thu hồi khóa API riêng của máy khi mất thiết bị. Quay về bản trước sẽ không gửi FCM. Không xóa bí mật cần cho khôi phục.

## CI/CD và kiểm tra khôi phục GHCR · 1.112.2 · 15/12/2026

Không cần đổi quyền trên VPS. Trên runner, chỉ tệp danh sách migration được gắn đọc bằng `:ro` với quyền `0444` trong thư mục `0700`. Giữ nguyên quyền các tệp môi trường. Xác nhận log `STAGE_C_GHCR_LAB_PASS`, kiểm tra kéo ảnh theo digest và trạng thái riêng của các bước cần ảnh đối chiếu. Một lần dựng thành công chưa đủ chứng nhận khôi phục giữa hai ảnh.

## Quyền tải bản sao lưu và xác thực gần đây · 1.112.1 · 14/12/2026

Giữ nguyên cơ sở dữ liệu và cấu hình hiện tại. Sau khi nâng cấp, chỉ cấp thêm `backups.download` cho vai trò được phép nhận toàn bộ bản sao. Để xem danh sách trên giao diện, tài khoản cần thêm quyền xem. `backups.read` và `backups.write` không tự cấp quyền tải. Quản trị viên hệ thống vẫn có quyền tải. Nếu MongoDB không thể đếm lượt hoặc ghi nhật ký, thao tác tải sẽ dừng.

Thông báo cho người vận hành rằng chủ tài khoản phải tự tạo hoặc xoay khóa API. Phiên cũ thiếu thời điểm xác thực sẽ yêu cầu xác thực lại. Nếu cần quay lui, tạm hạn chế truy cập quản trị và tải bản sao trước khi chuyển về bản cũ vì bản đó áp dụng chính sách quyền cũ. Xem [quyền sao lưu](docs/BACKUP_RECOVERY.md) và [xác thực quản trị](docs/ADMIN_DEVICE_TRUST.md).

## Kiểm thử theo lựa chọn và GHCR · 1.112.0 · 14/12/2026

Cập nhật ứng dụng và trình điều khiển PHP theo [hướng dẫn CI/CD](docs/WORKFLOW_STUDIO.md). Không thay Compose, dữ liệu, cổng, bí mật hay chế độ phát hành Production. GitHub App phải có Actions write và Contents read để tạo lượt unit. Hạ `CI_STUDIO_MODE` xuống `review` hoặc thấp hơn qua cấu hình runtime đã duyệt để khóa gửi lệnh mới.

[Build GHCR](docs/PORTABLE_BUILD_CI.md) dùng Ubuntu 24.04 của GitHub. Kiểm tra từng bước phát hành, chỉ dùng digest có đủ bằng chứng, không chuyển Production sang ảnh GHCR tự động.

## Quản lý CI/CD · 1.111.0 · 14/12/2026

Cài dependency theo lockfile và cập nhật đồng bộ ứng dụng, tài nguyên Admin cùng trình điều khiển cập nhật PHP. Không cần migration hoặc bí mật mới. Ứng dụng mặc định bật `operate` cho Admin. Tùy chọn `CI_STUDIO_MODE` đọc từ môi trường tiến trình ứng dụng. Tệp `.env` dùng để nội suy Compose không tự chuyển biến này vào container. Giữ nguyên Compose đã kiểm định trên Production. Chỉ hạ mức bằng cấu hình runtime được duyệt cho máy chủ đó. Không thu hồi tác vụ GitHub đã nhận. Sau nâng cấp, đối chiếu SHA, health và readiness. Xem [kiểm tra và khôi phục](docs/WORKFLOW_STUDIO.md).

## MCP Server · 1.110.0 · 14/12/2026

Chạy cùng ứng dụng và MongoDB hiện có, không thêm cổng hay khóa dùng chung. Cập nhật theo lockfile. Giữ HTTPS và URL chính xác trong cấu hình website. Proxy cần chuyển tiếp Host, giao thức gốc, Authorization, các header MCP, đường dẫn `/mcp`, `/mcp/oauth/*` và hai địa chỉ metadata trong [hướng dẫn vận hành MCP](docs/MCP_SERVER.md). Tắt bộ nhớ đệm cho MCP. Không ghi nội dung yêu cầu hoặc chuỗi truy vấn OAuth tại proxy. MCP mặc định tắt. Trước phục hồi hoặc hạ phiên bản, ngắt toàn bộ và kiểm tra lại trạng thái sau khi phục hồi, trước khi cho phép truy cập từ ngoài.

## ISMD5 1.109.0 · Nguồn GitHub và nâng cấp máy chủ

[Dùng GitHub App với repo public hoặc private](docs/ISMD5_REPOSITORY.md) là hướng dẫn hiện hành cho CI, triển khai, phát hành và nâng cấp. Tên tài khoản, URL, ID trong dẫn chứng và máy thử cũ chỉ dùng để tra cứu lịch sử.

## Fleet: tải file lớn qua proxy — 12/12/2026

Fleet sinh `proxy_max_temp_file_size 0` cho Nginx trung gian. Phản hồi lớn dùng bộ đệm RAM có giới hạn và backpressure, không ghi tệp tạm vào thư mục proxy dùng chung của Nginx ngoài. Giữ nguyên upstream, phân quyền, giới hạn addon, xác thực, timeout và trang lỗi. Không sửa quyền rộng cho `/var/lib/nginx/proxy`.

Sau khi cập nhật host helper qua pipeline, Fleet đối soát lại cấu hình, chạy `nginx -t` trước reload và giữ cấu hình trước nếu kiểm tra thất bại. Kiểm tra bằng file chia sẻ lớn: số byte tải qua ứng dụng, Fleet và HTTPS phải bằng `Content-Length`; đối chiếu `proxy-error.log` không còn `Permission denied` khi ghi proxy temp. Không dùng HTTP 200 đơn lẻ để xác nhận lượt tải hoàn chỉnh. Khi rollback helper, đối chiếu lại cấu hình Fleet trước khi thử tải file lớn.

## Phát hành Standalone qua hai kênh và gói offline

ISMD5 Standalone dùng chung bản đã ký cho kênh Cloudflare/GitHub và VPS, và có thể đóng gói để cài hoặc cập nhật offline trên Ubuntu 24.04 x86_64. Xem [hai kênh phát hành](standalone-installer/ONLINE_INSTALL.md#hai-kênh-phân-phối) và [gói offline](standalone-installer/DISTRIBUTION.md#cài-từ-gói-offline-đã-ký).

## Lab CI trước phát hành — 07/12/2026

PR chạy đầy đủ Lab trên commit cuối cùng trước merge. Sau merge, CI vẫn kiểm tra đúng SHA main; job điều phối phát hành chờ Fast checks và Assistant contract hoàn tất theo phạm vi, rồi xác minh khả năng dùng lại Lab của PR. [Chính sách và điều kiện bằng chứng](docs/CI_POLICY.md#dùng-lại-lab-ci-của-pr-sau-merge--2026-12-07).

Lab trên quangpro chạy một job tại một thời điểm, với giới hạn 120 phút cho bộ kiểm thử phát hành.

Chỉ dùng lại khi PR đủ quyền trong cùng repository đã merge vào target, Git tree của commit được test trùng target và lượt Lab mới nhất có đúng run ID/attempt, job cùng các bước bắt buộc thành công. Workflow Lab phải giống định nghĩa ở first parent của target. Nếu mã hoặc workflow khác, hoặc thiếu bằng chứng hợp lệ, CI gọi Lab `release` trên đúng main trước deploy. Lượt đầu đưa chính sách này lên main thay đổi workflow nên dự kiến đi qua fallback một lần. Editor App không được mở thêm quyền vào runner; trường hợp không có Lab PR vẫn dùng Lab main.

GitHub API lỗi thì dừng để đối soát hoặc chạy lại CI; không dùng kết quả cũ để tiếp tục. Lượt Lab main đã chạy cho target mà thất bại, bị hủy hoặc chưa hoàn tất không được thay bằng bằng chứng PR. Deploy gate tự xác minh lại main, provenance và bằng chứng Lab; quyết định dùng lại của CI không tự cấp quyền triển khai. Portable GHCR Build tiếp tục gọi cùng gate này.

Giữ tên job `Verify main CI, VPS3 and production release scope` và step `Verify exact commit and tested PR evidence`: verifier trên host và màn hình cập nhật dùng chúng để đối chiếu đúng lượt Deploy. Không cần thêm secret, quyền runner hoặc migration dữ liệu cho cơ chế dùng lại. Build, kiểm tra cấu hình, Fleet, runtime SHA, health/readiness, smoke và rollback tiếp tục theo pipeline hiện có. Full CI chỉ chạy thủ công theo yêu cầu chủ repository.

## GitHub App và hồ sơ production — 1.84.0, 01/12/2026

**URL Blocklist** · Khi tích hợp lọc access log cho phản hồi Hệ thống, kiểm tra proxy socket peer, ẩn header ở ingress công khai và đối chiếu log tại location cuối cùng theo [hướng dẫn URL Blocklist](docs/URL_BLOCKLIST.md).

Admin → Hệ thống nâng cao → GitHub → Cấu hình GitHub → GitHub App cho phép Lưu nháp, Kiểm tra, Áp dụng và Khôi phục. Đọc cần `updates.read`/`secrets.read`; ghi cần `updates.write`/`secrets.write`, CSRF và xác thực gần đây. Không cần sửa tệp bằng SSH. Xem [quy trình và phục hồi](docs/GITHUB_APP_MANAGEMENT.md).

Host tự tạo `/www/server/app-update/production-vault` ở lần lưu đầu, root:root 0700. Bộ App ID, Installation ID, PEM và metadata được lưu nguyên tử trong `github-app-state.json` 0600, có revision, draft và previous. Không sửa hoặc sao chép record này vào container, Git, log hay bản sao lưu công khai. Backup host được bảo vệ cần giữ record và các khóa hiện có. Nếu chưa có record mới, reader vẫn dùng `github-app.json` và `github-app.pem`; hai tệp legacy được giữ để tương thích phục hồi. Sai owner/permission/symlink bị từ chối.

Updater cài thêm `production-app.php`, `production-profiles.php` và bộ `ismd5-profile-cleanup.service/timer`; timer chạy mỗi giờ, sau boot và bù lịch bị lỡ. Dọn chỉ nhóm public đã ghi nhận quản lý, trong environment `ismd5-production-public`; giữ active, candidate hợp lệ, previous 24 giờ và tạm hoãn khi còn workflow chưa kết thúc hoặc chưa đọc đủ metadata. Private secrets không thuộc thao tác này. Rollback về source không có helper sẽ khiến service được bỏ qua nhờ ConditionPathExists; không tự xóa vault hoặc credential.

Thiết lập lặp cùng cấu hình giữ prefix. Kiểm tra kết nối dùng cùng prefix với operation ID riêng và digest của bộ thông tin kết nối; Kích hoạt chỉ nhận bằng chứng đúng lượt. Tạo hồ sơ thay thế tạo ứng viên riêng, không xoay khóa SSH ngầm. Thay PEM GitHub App thực hiện trong form App, không làm tăng nhóm SSH nếu thông tin kết nối không đổi.

### Kiểm tra sơ bộ nguồn phát hành qua GitHub App

Mở danh sách repository trong Repository Production để kiểm tra nguồn Public hoặc Private qua App đang dùng hoặc App nháp của quản trị viên. Host cần đồng bộ update-agent.php và production-app.php qua pipeline hiện có. Kiểm tra sơ bộ hiển thị danh tính và SHA. Khi lưu nháp, máy chủ kiểm tra lại dữ liệu GitHub và ghi bản nháp theo quản trị viên với mode 0600 trong thư mục trạng thái Production. Lượt kiểm tra và lưu nháp chỉ sử dụng quyền đọc GitHub. [Chi tiết thao tác](docs/GITHUB_APP_MANAGEMENT.md#danh-sách-repository-và-kiểm-tra-sơ-bộ)

Mục **Xác minh nguồn đang dùng** đối chiếu cấu hình active với GitHub App và lưu mốc hồ sơ đang chạy. Mốc gồm SHA của main quan sát từ GitHub cùng SHA, run và attempt của kiểm tra kết nối đã ghi nhận. Runtime SHA vẫn được kiểm riêng sau triển khai.

Mục **Kiểm tra chuyển nguồn** cần mốc nguồn đang dùng đã xác minh và bản nháp còn hiệu lực. Host kiểm tra runtime/Fleet và quan hệ lịch sử giữa SHA đang chạy và SHA main của đích. Nếu chưa đọc được lịch sử, main đích đi lùi hoặc lịch sử phân nhánh, xem lại dữ liệu trước khi thực hiện bước kết nối và phát hành.

Mục **Kiểm tra kết nối đích** đối chiếu lại SHA main sau khi kiểm tra lịch sử commit đạt. Repository khác ID cần phê duyệt trên host và deploy key chỉ đọc riêng để xác minh kết nối SSH từ Production tới GitHub. Thao tác tạm hoãn khi còn lượt triển khai hoặc ghi bằng chứng phát hành đang hoạt động ở một trong hai nguồn.

Với repository được chính sách phát hành hiện hành chấp thuận qua App đang dùng, chọn **Kiểm tra hồ sơ nguồn đã xác minh** để gửi lượt kiểm tra hồ sơ. Máy chủ đối chiếu lại bản nháp, App, SHA runtime, main và hồ sơ đang dùng khi tạo ứng viên và trước khi kích hoạt. Nếu bản nháp hoặc mốc xác minh thay đổi, kiểm tra lại trước khi tạo ứng viên mới.

Repository khác ID cần phê duyệt riêng trong vault trên host. Phê duyệt được đối chiếu với danh tính GitHub, App và SHA main đã kiểm tra. Các cổng CI, Lab và triển khai tiếp tục xác minh bằng chứng của bản phát hành. [Định dạng phê duyệt và cách đối chiếu](docs/GITHUB_APP_MANAGEMENT.md#phê-duyệt-nguồn-trên-host)

Sau khi có phê duyệt và kết nối đích đã được kiểm tra, chọn **Chạy kiểm tra Actions tại đích**. Workflow kiểm tra danh tính và SHA của đích trên runner GitHub-hosted. Host lưu biên nhận theo ID repository, SHA, run và attempt sau khi job trả đúng SHA. Với phiếu cũ chưa đủ phạm vi, làm mới kiểm tra để đọc lại lượt đã ghi. Kiểm tra SSH tới máy Production tiếp tục qua workflow riêng.

Mục **Nguồn Production trước** hiện SHA kết nối, lượt kiểm tra và hạn giữ hồ sơ khi có bằng chứng. Với hồ sơ trước cùng repository và chế độ Public/Private, dùng **Kiểm tra hồ sơ trước** khi còn hạn và có cấu hình đã xác minh, sau đó chọn **Kích hoạt** khi lượt kiểm tra mới đạt. Thao tác dùng lại nhóm secrets đã lưu. Rollback phiên bản đang chạy dùng quy trình phục hồi runtime riêng. Đối soát xong mọi lượt kích hoạt đang chờ trước khi dùng bằng chứng nguồn.

Nếu yêu cầu kích hoạt mất phản hồi và Dashboard hiện cần đối soát, xác nhận lại cùng ứng viên. Host đọc lại biến trên GitHub và dùng biên nhận SHA, run và attempt đã lưu nếu GitHub đã ghi đúng prefix. Nhóm secrets được dọn theo ID repository và môi trường đã ghi trong sổ hồ sơ.

Updater và Code Editor đọc ID repository từ hồ sơ Production đã xác minh trên host. Giữ bản ghi provision cùng vault khi sao lưu hoặc chuyển VPS. Biên nhận nguồn mới phải khớp ID, owner, chế độ hiển thị và kết quả kiểm tra kết nối trước khi dùng để tra CI hoặc phát hành.

Workflow kiểm tra kết nối dùng ID và tên repo do GitHub cung cấp rồi đối chiếu với API và SHA của nhánh `main` được bảo vệ trước bước SSH. Biến `ISMD5_PRODUCTION_REPOSITORY_ID` trên bản cũ là tùy chọn. Nếu còn đặt, ID phải khớp. Phê duyệt nguồn và các cổng phát hành được kiểm tra riêng.

Khi kiểm chứng nguồn khác ID, host đọc main được bảo vệ và đối chiếu lượt Deploy theo repository, SHA và lần thử đã chạy gate. Với nguồn Public, host cũng kiểm tra chính sách môi trường riêng. Phiếu chuyển nguồn có thể kiểm lại hồ sơ cũ còn hạn theo đúng revision lưu trữ. Cổng workflow Deploy và thông tin xác thực SSH của nguồn mới vẫn cần nghiệm thu trước khi phát hành.

## Ghi chú cập nhật — 01/12/2026 / core 1.82.0

Dashboard và email lấy tóm tắt từ phần thêm của `CHANGELOG.md` giữa baseline runtime và target main. Nếu không có ghi chú mới, hệ thống dùng tiêu đề commit; thiếu Git object hoặc hai SHA không cùng lịch sử thì hiện chưa có thông tin. Mỗi tóm tắt tối đa 12 mục, mỗi mục tối đa 600 ký tự. Lịch sử chứa 12 commit main theo first-parent, mỗi mục so với cha thứ nhất; đây không phải danh sách semantic tag. Số core nằm ở `package.json`; cập nhật bằng `npm version <version> --no-git-tag-version --ignore-scripts` để đồng bộ lockfile khi phát hành thay đổi người dùng. Git SHA phân biệt những build cùng số phiên bản.

Updater host cần đồng bộ `scripts/update-notes.php` cùng `update-agent.php`. `deploy.sh`, bộ đồng bộ runtime và AWS source pipeline cài helper này vào `/www/server/app-update/`. Không thêm dependency, biến môi trường hay migration. Email vẫn dùng cấu hình Sự cố/SMTP, hàng đợi và receipt hiện hành; bản đã có receipt không tự gửi lại. Thư deploy so sánh `host.baselineSha` đã xác minh với SHA triển khai; nếu không đọc được ghi chú thì vẫn gửi kết quả và ghi rõ thiếu thông tin.

## Nguồn phát hành AWS từ GitHub Public — 2026-11-30

**Deploy Production** kiểm tra định danh do GitHub cấp, nguồn đã kích hoạt, nhánh, SHA và lần chạy. Với repo public, đặt bí mật triển khai trong Environment được giới hạn ở nhánh chính. Với repo private, dùng hồ sơ private của chính repo đó. Xác minh lại kết nối khi đổi chế độ hiển thị.

Quy trình chỉ dùng lại Lab của PR khi đủ bằng chứng trên đúng mã nguồn. Khi cần, chạy Lab cho SHA trên main. Máy chủ đối chiếu lần chạy Deploy, bước kiểm tra CI và SHA trước khi đưa mã vào sử dụng. Sau khi triển khai, đối chiếu health, readiness và SHA đang chạy.

## Kiểm tra và diễn tập khôi phục — 2026-11-28

Trang Sao lưu hiển thị báo cáo gần nhất của bộ điều phối cho image đích,
migration và dung lượng host. Nếu thiếu báo cáo cho đúng bản phát hành, trang
hiển thị dữ liệu chưa xác minh. Bộ điều phối chạy lại các bước kiểm tra khi
thực thi yêu cầu. Sau khôi phục, Trung tâm tác vụ hiển thị các pha của host và
checklist. Xác nhận checklist cần quyền quản trị hệ thống, xác thực gần đây và
lượt quét sạch của cả tác vụ nền lẫn lịch Cron sau mốc khôi phục.

Để diễn tập từ Cloudflare R2, chuẩn bị một bản sao lưu có chữ ký, digest
manifest lưu độc lập, image khớp bản phát hành và MongoDB trống trong môi
trường cách ly. Lệnh diễn tập và phạm vi đo thời gian được mô tả trong
[Backup and recovery](docs/BACKUP_RECOVERY.md#fresh-target-r2-drill).

## AWS backup recovery coordinator — 2026-11-25

The normal gated source-deploy workflow synchronizes the root-private recovery
coordinator from the exact verified SHA after activation and retries the sync when
that SHA is already running. Check the workflow's `recovery_coordinator_synced`
phase and host service health; do not bypass the pipeline for deployment. A pruned
tool image is repaired before inspection. A pruned target image can be rebuilt only
from the canonical CI-verified Git object when an authenticated backup, a successful
root deployment record and matching source inventory also pass. Unsigned legacy
backups cannot authorize that rebuild. MongoDB, Redis and their volumes are not
recreated by recovery. Source-reference preparation can normalize a GitHub archive
only against the installed running release; it is not a deploy, provenance proof,
or historical-source selector. The host independently verifies Git, CI and the actual
image before code activation. See [Backup and recovery](docs/BACKUP_RECOVERY.md).

## GitHub Center and editor source apply — 2026-11-22

Advanced System → GitHub browses the verified production repository and opens the existing Update Management connection, CI and Deploy Production controls. The browser and application continue to use the host identity checked by the existing update agent. GitHub credentials stay in the existing vault or host configuration.

The new editor **Apply** action is supported on the approved AWS source-build target. The action snapshots saved edits, records the optional editor test decision and builds an immutable local Docker image. It shares the AWS deployment lock and verifies backup, protected data services, image, health, readiness and provider smoke. The canonical checkout and external release proof remain bound to GitHub. If a direct release is active, the canonical pipeline requires its edited paths to match the tested incoming release. See [Code Editor publication](docs/CODE_EDITOR_PUBLISH.md).

## Update management and GitHub App credentials — 2026-11-20

The production source pipeline resolves the GitHub App installation and
the selected repository's ID, full name, owner and visibility. Recheck the
installation and activate the verified connection after a transfer.
Deploy Update dispatches the approved workflow for the confirmed main SHA.
For an approved Public source, the Dashboard reads CI readiness for the
exact main SHA before dispatch. The workflow and AWS host verify the
deployment attempt independently. Automatic dispatch uses the same workflow. Dashboard
results show the Actions run/attempt, provider-readiness result and VPS failure
code. Full CI remains explicit and Release Evidence follows its Full CI run.
The AWS source workflow migrates the approved previous SSH origin through the
same pinned alias. The host verifier receives the verified repository explicitly.
Historical source images keep their recorded origin for recovery.

To enable **Thiết lập repository**, install a GitHub App on the approved repository.
Grant Contents read, Actions read/write, Secrets write and Variables write.
Grant Administration write when the App registers the optional SSH deploy key.
Create the VPS directory `/www/server/app-update/production-vault` as root, mode
0700, with root-owned files mode 0600. Place the GitHub App PEM in
`github-app.pem` and its numeric `appId` and `installationId` in
`github-app.json`. Store the approved values in files named `SERVER_HOST`,
`SERVER_USER`, `SERVER_PORT`, and `SERVER_SSH_KEY`. Include
`ISMD5_UPDATE_GITHUB_TOKEN` for a separately authorized host PAT rotation
and `github-deploy.pub` to register the key selected by the VPS SSH alias.
Retain the existing host token for workflow polling and dispatch.

The VPS can generate and authorize an Ed25519 runner key if the root-only
`managed-ssh` file contains `true`. An existing `SERVER_SSH_KEY` is reused
unless the operator has staged a replacement or removed it from this vault.
The managed mode uses the approved AWS host and the existing Ubuntu
`authorized_keys`. The runner checks the destination fingerprint and verifies
the candidate connection without deploying.

Staging writes a new group of prefixed repository secrets with GitHub's
public encryption key. After the exact-main connection check succeeds and
production workflows are idle, activation switches `PRODUCTION_CREDENTIAL_PREFIX`.
Leave this variable unset for the existing unprefixed repository secrets. For
operator recovery, restore the prior prefix or clear it to use the unprefixed
credentials. Retain the previous secret group and authorized SSH key until
rollback is no longer needed. For a different repository ID, review the
release gates, VPS origin and OIDC bindings as a production-source change.
Historical releases retain their recorded source.

### Release scope and verified runtime

The host updater and AWS source release controller use `scripts/release-scope.php` for a direct Git tree comparison. The baseline is the running release verified against the source checkout. Analysis binds the immutable repository ID, baseline, target and policy hash. The Operations CI exception covers reviewed Git blob IDs. Review the artifact and deployment dependencies before extending it. Reviewed GHCR pipeline tooling follows its independent verification and admission workflow without requiring a source application rebuild. The docs and test exclusions require the reviewed Dockerfile and .dockerignore blobs at both ends of the comparison. Review and update the policy when the Docker context changes. Top-level documentation is shipped by Docker, including this assistant runbook. Changes to the shipped assistant runbooks, Compose and Mongo initialization require the corresponding release or data-plane admission.

The updater writes an atomic `release-scope.json` observation under the existing production update state directory. It records remote observation, scope and runtime evidence separately. This addition requires no database migration. It stops granting deployment from incomplete history, runtime or Fleet drift, and expired observations. Existing CI, exact SHA, Compose, backup, provider smoke, Fleet and rollback controls still apply. The AWS rollback journal preserves the previous helpers. An older updater can ignore the new observation file.

In a no-op, the workflow records the analyzed target and the healthy baseline without modifying the application image, container or source checkout. The next run still compares against the running release. The history entry is scoped to its repository, run ID and attempt. If Fleet is still converging after activation, the history remains pending until a newer observation verifies that exact SHA and image. Inspect scopes in Admin → Update Management and check the production workflow receipt and Fleet when the state remains blocked.

### Update Management V2 repository transfer

Open **Admin → System → Updates → Production repository**. The GitHub App
retrieves the selected repository with `GET /repositories/{repository_id}`.
The Dashboard shows the active name and profile alongside GitHub's current
name. Both public and private repositories are eligible.
Both require default branch `main`. The transport refuses redirects. GitHub Center browses the
active configuration and may report a moved repository until activation.
CI and release-evidence endpoints continue to require their configured
source. Previously issued proofs and their URLs keep their original issuer.

Confirm the exact GitHub name and stage a candidate with `updates.write`,
`secrets.write` and recent Admin authentication. When the latest matching
attempt completes, check the pinned SSH step and select **Activate**.
The VPS checks the repository identity, current `main`, remote Git origin,
release workflow activity and candidate age before switching the variable.
Candidates expire after one hour. If `main` advances, verify a new candidate.
Refresh a cancelled or failed workflow after an explicit GitHub rerun to
read its latest attempt, or select **Verify again** for a fresh candidate.
That action starts a new workflow after the prior candidate is confirmed
failed, expired or interrupted before dispatch. **Cancel candidate**
closes the local candidate and retains the previous and candidate secrets.

If dispatch is unconfirmed, refresh and inspect the run identified by the
candidate profile and commit. The updater records its reservation before
sending the request. Refresh and process restart read that same reservation.
If credentials or workflows fail to validate, check the GitHub App
installation and its permissions, the exact workflow name and the
root-only vault. An HTTP 401, 403, 404 or 422 during setup is shown with the
failing step. Use the read-only **Refresh** control after correcting access.

For a Public repository, configure the GitHub environment
`ismd5-production-public` with one branch-type deployment policy for
`main`, and protect `main` with the required CI and VPS3 Lab checks. The
updater provisions an isolated profile with its own managed SSH key and
writes secrets only to this environment. The GitHub App needs environment
secret permissions. The hosted connection check verifies the pinned
Production host using that profile. Activation rechecks the policy and
reads the exact successful connection attempt. The deploy workflow checks
out its own trusted `main` SHA, applies the existing release gate and runs
the AWS step in the protected environment. After confirming isolated
deployment, retire legacy repository-level credential copies under the
normal credential rotation procedure.

The protected `provision.json` remains compatible with existing active and
`checking` records. The updater reads old candidates without trusting the
old completed cache. `connection.json` contains disposable observations.
The provision lock fences competing mutations and an atomic rename commits
each phase. If a restart interrupts validation or provisioning, wait for the
lock to clear and explicitly verify a fresh candidate. For a corrupt record,
retain a protected copy, compare GitHub's active prefix and repository ID
with the last known-good record, and have the host operator restore the
verified record. Creating an empty replacement can lose the active binding.

If GitHub changed the variable and the local commit failed, the Dashboard
shows the pending reconciliation. Confirm **Activate** again for the same
candidate while its evidence is current. The VPS verifies all gates and reads
the GitHub variable before committing. If the candidate has expired, its
SHA has changed, or the variable now holds a different profile, the host
operator must compare both sides and recover the previous verified prefix
under the existing production change procedure. Keep the old credential
group until recovery is verified. The setup timeline and Audit Log correlate
the operation, candidate and run without including credential values.

For a source rollback, use the normal verified AWS production procedure and
the prior healthy release SHA. Check runtime SHA, health, readiness and the
active repository after rollback. Restore a repository profile separately
only when its change is part of the incident.

## Optional management automation roles — draft implementation, 2026-11-15

The default `node server.js` retains combined behavior. On matching source/release and existing application keys/MongoDB, `APP_PROCESS_ROLE=web node server.js` keeps HTTP and legacy host-local services, while `node worker.js` runs automation without HTTP. Set `VPS_NODE_ID` to the stable Fleet identity and `APP_WORKER_NODE_ID` on a web process when its designated worker is on another node. Only set `APP_BACKUP_OWNER=true` on a process with the correct source/runtime files and backup storage. This does not move stored data or bypass the single-node backup constraint.

Pause old automatic recovery during mixed-version rollout; drain leases before switching Redis ownership. Rules are disabled until explicitly configured in Admin. Returning to combined mode requires pausing triggers, draining workers and reconciling Unknown effects first. Preserve keys, backup history and additive migration records. Existing release, provenance, Fleet and readiness gates remain mandatory; deployment retains disabled automation policies until an administrator configures them. See [the complete runbook](docs/ISMD5_MANAGEMENT_AUTOMATION.md).

## Preserve early API errors through Fleet — 1.81.1, 2026-11-14

Production verification after 1.81.0 found a second transport edge case: Node.js
could reject a large unauthenticated request before reading its complete body,
and the forced upstream Connection: close caused an intermittent Nginx 502
Broken pipe. Keep the Upgrade mapping for WebSockets but omit Connection for
ordinary HTTP/1.1 upstream requests. Request streaming and application security
checks remain in place. The real Nginx/Node regression requires twenty early
JSON 401 responses for alternating 256 KiB/2 MiB bodies, plus the original
permission-denied reproduction and preserved application JSON 500 checks.
Exact-head CI and deployed acceptance are recorded separately by the PR/pipeline.

## Fleet request buffering — 1.81.0, 2026-11-14

The managed Fleet proxy now sets proxy_request_buffering off for proxied requests.
Do not share or recursively chown the system Nginx /var/lib/nginx/body directory:
Fleet and edge workers may run as different users. Deploy the versioned primary
helper through the normal pipeline; its controller regenerates and validates
Fleet configuration. App authentication, CSRF and request-size checks remain in
place. A pre-upstream Nginx failure cannot be handled by Node.js JSON middleware.
For diagnosis, Nginx Manager exposes system error.log and the fixed root-owned
Fleet proxy-error.log separately. Empty windows are explicitly shown; choose the
correct source and clear filters before assuming logging is broken.

## NC1–NC15 rollout — 1.80.0 candidate

Retain existing source/provenance, migration, Fleet and readiness release gates.
The web/backend release requires final exact-head CI and lab acceptance. APK work
and physical Android acceptance are deferred by the owner on 2026-11-14. Deploying it does not activate or rotate encryption keys. Preserve
original keys, backups, runtime volumes, static error-page mount and signing keys.

The server owns the durable background import worker and periodic SMTP scheduler.
Uploads have configurable byte/expanded limits (zero means no fixed application
cap) plus capacity/session/metadata guards. Keep Mongo dbStats capacity visibility.
Optional private keyring files require read-only service mounts and retained old
keys; do not remove them on rollback. Versioned ciphertext requires compatible code.

Follow [NC operations](docs/NC_OPERATIONS_RUNBOOK.md), [backup recovery](docs/BACKUP_RECOVERY.md),
[route coverage](docs/NC_ROUTE_COVERAGE.md), [native acceptance](docs/NC_NATIVE_FEATURE_MATRIX.md)
and [candidate progress](docs/NC_UPGRADE_PROGRESS.md). Portable inner restoration
returns activationAuthorized=false; normal trusted-image activation remains separate.
New backups do not carry Task Center history; database recovery retains live task
history and flags projections for review. Maintenance does not guarantee worker or
external-effect isolation. Use safe read-only rollout smoke; do not rotate keys or
restore business data as smoke.

## Nginx editing and syntax checks — 1.79.0

Nginx Manager moved to Advanced System → Infrastructure. Draft syntax checks require
util-linux unshare/mount and root mount-namespace support. Validation runs inside a
private namespace with no live configuration replacement or service reload; unsupported
namespace capability returns unavailable. Deploy installs the exact helper and marker,
then automatically provisions the authorized root policy. See docs/NGINX_MANAGER.md.

## Automatic Nginx host permissions — 1.79.0 (2026-11-13)

No manual helper installation or policy activation is required after deployment.
AWS source release installs the helper and release marker, then invokes its root-only
--provision entry point inside the existing release transaction. Successful legacy
deploy.sh also invokes provisioning after release verification. The policy is root-owned
0600 at /www/server/app-update/nginx-manager.json. Initial defaults enable service,
config, existingConfig and packages on accepted system Nginx adapters. The process
does not start/reload Nginx or install/upgrade packages.

Trusted directories actually discovered by nginx -T are adopted up to the existing
four-root budget, including migrated system vhosts. Domain probes prefer health,
readiness and static assets using TLS verification plus local --resolve. Cached exact
APT recovery packages are indexed automatically; absent artifacts still block upgrades.
Existing false permissions and custom probes/upstreams are preserved. autoProvision:false
freezes automatic policy updates. aaPanel/controller binaries and unsupported OS retain
their existing owner and do not acquire system permissions.

AWS release snapshots/restores the policy with helper files; a failed transaction restores
the prior bytes/mode or removes a newly created policy. Root-only provisioning is not
exposed through HTTP or the SSH action allowlist. Admin grants, recent auth, preview,
audit, locks and rollback remain enforced. Details: docs/NGINX_MANAGER.md.

## Nginx operations activation — 1.78.0 (2026-11-13)

Deployment installs the versioned helper automatically. Host writes require a private,
root-owned /www/server/app-update/nginx-manager.json (0600) outside the checkout.
Enable service/config/packages for the operations authorized on that host; add
existingConfig:true to edit all discovered system Nginx files under /etc/nginx.
For migrated includes, explicitly adopt their trusted directory with configRoots.
System Nginx is recognized by its systemd binary, not a leftover panel directory.
Configure origin probes before active-file editing, and retain exact signed old
packages for upgrades. Deploy preserves policy and existing Nginx configuration.
Full editing workflow, permissions, draft/preview, rollback and probe schema:
[NGINX_MANAGER.md](docs/NGINX_MANAGER.md). aaPanel/Fleet retain their controller.

## Repair Center 1.76.0 operational note — 2026-11-12

The existing startup migration controller applies additive
`20261112_003_repair_center` indexes. No new production dependency, port, secret,
external service, writable mount or scheduler is required. Keep the existing
backup/release/readiness gates and deploy the tested main commit normally.
Repair.write mutations require recent authentication, valid CSRF and a reviewed
five-minute plan; legacy bare POST no longer executes. Unknown interrupted work
is retained and never replayed. History TTL is 90 days. Rollback leaves the
additive evidence collection in place. See [Repair Center](docs/REPAIR_TOOLS.md)
for tools, permissions, irreversible operations and verification/recovery steps.

## Cleanup/Cron upgrade — 1.75.1, 2026-11-12

Use the normal gated release pipeline. Migration 20261112_002_cleanup_cron adds
evidence/lookup indexes without rewriting policies or schedules. No new secret,
environment variable, service or public port is required. Keep current enabled
state and retention values; do not enable extra cleanup jobs during rollout.
Inspect System → Tasks & schedules → Automatic cleanup and Cron after deployment.
Verify health/readiness and exact runtime SHA; use synthetic read-only Cron smoke
only. Manual cleanup is permanent and is not a release smoke action.
See [Data Retention and Cron](docs/DATA_RETENTION.md) for recovery and rollback.

## Dashboard recovery host — 1.74.0, 2026-11-12

After the normal source pipeline has verified and activated this release, install
its frozen root coordinator on the approved AWS host:

```sh
sudo python3 /www/wwwroot/quangit.pro/scripts/backup-recovery-host.py --install
sudo systemctl status ismd5-backup-recovery.service --no-pager
```

The Dashboard refuses to queue recovery without a recent host heartbeat. Preserve
/var/lib/quangit-release/backup-recovery, original encryption keys, all backup
volumes and immutable images referenced by recovery points. Reinstall after host
coordinator changes. No app container receives Docker/root sockets or keys.
The worker shares the existing deployment lock and all source release/Fleet/
migration checks. MongoDB/Redis containers and their volume/mount contracts stay
unchanged. A failed/interrupted recovery leaves a durable deployment fence and
maintenance; use the explicit SSH rescue command in
[Backup recovery](docs/BACKUP_RECOVERY.md), never delete journals to bypass it.
Since 1.103.3, install the coordinator and host verifiers from the same release
through the pipeline. The active GitHub App needs read access to the exact
target's CI and, for public or scoped repositories, Production deployment evidence.
If Fleet is configured, it rechecks the fenced runtime before restoring routing.
Code-only restores require compatible current migrations; full restores verify
the recovered migration history before starting the selected code. After success
or rollback, sign in through /login?admin=1, validate business data/files and only
then deliberately disable maintenance.

## Incident Center startup correction — 2026-11-12

The original `20261112_001_incident_center` file is unchanged. Its exact SHA-256
is reviewed in the existing index-only compatibility registry, so normal
startup can apply its additive indexes. A modified migration remains unknown
or checksum-drifted and blocked; no migration/readiness gate is bypassed.
Source rollback continues to require compatible actual migration history; an
applied migration does not become automatically rollback-safe. Keep the verified
pre-release backup and use the existing guarded migration/forward-recovery flow
if a later release phase fails. Never delete migration history to force readiness.

## Incident Center SC1–SC5 operations — 2026-11-12

Migration `20261112_001_incident_center` only adds history, attempt, TTL and
filter indexes. Its rollback retains evidence; no old incident or production
volume is rewritten. Deploy through the normal exact-main/Fleet source pipeline,
which installs the verified `admin-operations-agent.php` helper. No new key,
port, Docker socket or general shell command is exposed.

The incident UI offers global/per-cache-policy pause for the existing module
recovery loop; pause affects future automatic work. Redis/config/permission
rules retain two observations, five-minute cooldown, three failures/30 minutes
and a 30-minute circuit. Manual execution requires incidents.write plus the
owning component grant, recent auth and a fresh 90-second preview. Interruption
is Unknown: inspect actual state before further action. No arbitrary replay.

Nginx host remediation is manual and restricted to primary Ubuntu system Nginx,
www-data and the exact owned `/etc/nginx/conf.d/ismd5-edge-temp.conf` template.
Other OS/aaPanel/custom configurations are reported unsupported. It uses the
source-deploy flock and capacity fence; config writes are atomic, retained
backup and rollback are required. It never changes Fleet routing or readiness.
Disk cleanup keeps the existing candidate protection and capacity checks; no
volume, user upload, database, Redis, backup or tagged rollback image is deleted.

Incidents require MongoDB availability to persist; this does not replace an
external observer during a full database/app outage. Occurrence samples are
bounded to one per minute/group and evidence is redacted with 90-day retention.

## Email verification access — 2026-11-12

`POST /api/auth/email/verification/send` now requires an authenticated browser
session and sends only to that account. Login has no anonymous resend control.
A required-verification account may complete login but cannot use protected
features until email confirmation; it is redirected to `/auth/verify-email`.
No data migration, new secret, SMTP configuration or deployment flag is needed.

## Host CI credentials and GHCR after an ownership transfer

Check the new installation and the repository ID returned by GitHub. Existing host
credentials may be scoped to the previous owner. Verify read access before activation.
Retain the previous connection and package for rollback. See
[transfer and recovery](docs/ISMD5_REPOSITORY.md) for the current workflow and
[the historical transfer report](docs/GITHUB_OWNER_TRANSFER.md) for prior evidence.

## GHCR retention log decoding — 2026-11-10

GitHub CLI rejects Actions logs containing terminal color escapes, including when stdout is captured. The receipt reader enables `--allow-escape-sequences` only for the authenticated hosted retention log download, then parses the bytes privately; it never prints or strips the log. Exact timestamped receipt, source/run/attempt/job identity, asset hash/schema and inactive-production checks stay enforced. ANSI-prefixed or malformed receipt records remain invalid. No verifier permissions change; AWS remains in source deployment mode.

## Deployment gate diagnostics and lab VM cleanup — 2026-11-10

## Read-only GHCR evidence receipt — 2026-11-10

Private draft evidence can be read through the authenticated hosted retention receipt without changing read-only verifier or Docker builder permissions. Keep exact-main/run/attempt/job/asset-hash/schema and activation=false checks; see docs/PORTABLE_BUILD_CI.md. This change does not switch production away from source mode.

AWS source releases distinguish CI admission failures from Fleet admission
failures. Only known error codes are reported, including a paused auto-update,
incomplete rollout, active operation or unavailable policy. Raw PHP output,
private details and command arguments remain hidden. Nonzero exits still block
before image build or source activation; no Fleet policy is changed or bypassed.
Unknown/malformed/oversized output retains a generic failure for that gate.

The portable GHCR lane also retains its small build/independent/preactivation/
admission manifests in private Draft Releases when Actions storage is exhausted.
A separate Ubuntu 24.04 hosted job has Contents write only for that retention;
Docker builders and read-only certificate jobs keep their previous permissions.
Readers bind the canonical private repo ID, workflow, current main, run/attempt,
all mandatory producer checks and the API asset SHA-256 before parsing JSON.
Historical successful Actions artifacts remain readable. No publication gate,
rollback check, activation restriction or production permission is waived.

The owner explicitly authorized removing the retained OS test VMs after lab
acceptance: 25 cold disks, six base images and 39 seeds (80.63 GiB). Native users,
nine volumes, Phase16 data, host/publisher/SSH keys, signed releases and all logs,
receipts, screenshots and backup evidence are retained. The former cold VM
images are intentionally unavailable for restoration. The standalone public
channel remains signed b86/core 1.72.3 and is not rebuilt by this change.

## Standalone 1.72.3 Ubuntu lab delivery — 2026-11-10

The public `lab.quangit.pro/install.sh` channel serves existing signed source
`b86cf76334dcf05e128007b7035eeab832ebba88` / core 1.72.3; unrelated later main
changes do not rebuild or replace that artifact. Exact-source runtime passes
155 Node/385 Python; main CI/quangpro and signed release 42842399773 pass.
Owner-selected acceptance is Ubuntu 24.04 LTS x86_64 with clean system Nginx on
quangpro only, not a new multi-OS/aaPanel matrix.

Actual HTTPS failure/retry, normal public curl → bash, existing web `/setup`,
backup/isolated restore, corruption controls, restart and two-signed-image
rollback pass. Original 6c66 recovery through the new public client preserves
account/secrets/nine volumes/DB starts. Browser observer failures, real form/201
and separate Chrome postflight evidence are retained explicitly. Native lab's
two users/nine volumes/ingress and Phase16 volumes/DB starts are unchanged.
No manual production/Fleet/LB change or Full CI; the b86 production attempt
stopped at its Fleet gate without bypass. [Measured evidence](standalone-installer/LAB_ACCEPTANCE_2026-11-10.md).

## 1.73.0 — AI Assistant endpoint và model nội bộ, 2026-11-10

## AWS production source mode — 2026-11-10

AWS uses the existing active `/srv/quangit-production-candidate/compose.json` contract and the CI-gated App/Manager-only source controller. Do not apply the repository default Compose to this migrated stack. MongoDB 7.0.45, Redis, eight volumes and nofile 65536 remain intact. Use SERVER_USER=ubuntu and the verified ECDSA fingerprint. Fleet gate, exact-main CI, verified Lab evidence under the [PR reuse policy](docs/CI_POLICY.md#dùng-lại-lab-ci-của-pr-sau-merge--2026-12-07), backup/checksum, provider smoke and migration-aware rollback remain required. See [AWS source release and recovery](docs/AWS_SOURCE_RELEASE.md).

AWS deploy dùng Repository secret SERVER_USER=ubuntu và khóa đăng nhập ubuntu. Root SSH đang bị ràng buộc lệnh; sudo -n bash của ubuntu đã được xác minh. Các tham số release/host/app-dir được truyền qua positional arguments vào sudo, không phụ thuộc giữ biến môi trường và không thực thi nội dung tham số.

SSH client drone-ssh 1.8.0 (x/crypto 0.29) ưu tiên ECDSA. Pin được đối chiếu với public key trực tiếp trên AWS và probe Ubuntu trước xác thực; test kiểm tra SHA256 của ops/production/aws-host-ecdsa.pub. Không đổi khóa riêng hoặc cấu hình SSH server.

AWS production là ip-172-31-31-107 (54.251.95.15), SSH ECDSA P-256 pin đã đối chiếu trực tiếp. Pipeline kiểm tra đích trước SSH và kiểm tra Compose/image/mount/nofile chỉ đọc trước thay đổi source. Runtime sau di chuyển vẫn khác Compose repository; issue #356 còn giữ Fleet auto-update tạm dừng. Không tự bật lại Fleet, thay Compose hoặc khởi động DB. Quyền GitHub Actions Secrets/Variables hiện trả 403; cần cấu hình/handshake AWS được chứng nhận trước phát hành. CI trợ lý dùng một Ubuntu 24.04; không bổ sung ma trận OS hoặc chạy Full CI.

Không tự bật AI, chuyển hồ sơ mặc định hoặc cài model khi deploy. Giữ TOTP_ENCRYPTION_KEY và Mongo để đọc key legacy/profile AES-GCM. Collection mới profiles/usage/snapshots/runs dùng schema/index TTL hiện có của app, không migration phá hủy; rollback source giữ dữ liệu. Public endpoint yêu cầu HTTPS/DNS được kiểm tra/không redirect; private HTTP chỉ khi admin chọn đích tin cậy cụ thể và recent-auth. Model nội bộ nên ở node riêng; localhost trong Docker là container app. Không mở port public hoặc thay firewall tự động.

Ngân sách theo admin/profile/ngày UTC, dự trù bảo thủ khi thiếu usage; giá USD/triệu token do admin nhập. Probe tính vào hạn mức. Chỉ chứng nhận kết nối sau probe đúng model/endpoint. Phát hành qua exact-head Fast CI + AI Assistant CI, Quangpro lab, merge và pipeline production hiện có; giữ toàn bộ host/source-image/provenance/readiness/migration gates. Không chạy Full CI hoặc kích hoạt standalone tự động. [Runbook](docs/ADMIN_AI_ASSISTANT_V2.md).

## 1.72.3 — durable recovered readiness, 2026-11-10

Recovery now records the first successful compatible-readiness checkpoint before
HTTPS is attempted again, including installations that originally stopped before
local readiness. Subsequent retries require every original data volume instead
of treating an already recovered app as an incomplete first startup. A completed
HTTPS rerun also promotes a stale checkpoint; existing healthy checkpoints keep
their original bytes and timestamps. Missing volumes still block recovery.

Five regression cases cover HTTPS interruption, stopped-app recovery, missing
volumes, completed reruns and idempotence. Neutral y/n confirmation, browser
`/setup`, original signed release, secrets and database continuity are preserved.
Exact-head CI, signed publication and new-source lab acceptance remain mandatory
before channel activation; historical `afee1cc7` observations remain separate.

## 1.72.2 — private evidence transport, 2026-11-10

The manually approved standalone release can retain its digest-bound seven-file
evidence ZIP in a private GitHub Draft Release when Actions Artifact storage is
exhausted. The default Actions transport remains available. Freshly provisioned
Docker and system Nginx are enabled for boot so the installed app survives a
server restart; existing operator-managed services are reused without changing
their startup policy. Exact-main/hosted-run
identity, canonical repository ID/private visibility, external permit, Sigstore,
publisher signing, OCI and runtime/migration acceptance remain mandatory.
The draft is never published or used to activate a channel automatically; no
account budget or historical evidence is changed. See the
[private release guide](standalone-installer/GITHUB_PRIVATE_RELEASE.md).

## 1.72.1 — terminal confirmation, browser setup and owned recovery, 2026-11-10

The standalone installer uses neutral display text and a single y/n confirmation,
without the JSON plan or a copied domain/SHA phrase. First-admin creation now uses
the existing HTTPS `/setup` page; no account, email or password is collected in
terminal. Readiness, compatible migrations and signed app/ZIP provenance remain
mandatory.

Rerunning a recognized failed installation authenticates its original release,
checks private ownership/configuration and retains accounts, secrets and named
volumes. Healthy databases stay running while HTTPS is retried. Certificate,
renewal-unit and SELinux-policy recovery requires exact ownership/content checks;
missing data volumes are never silently recreated empty. Unknown installs, Fleet
and unrelated sites remain blocked. No shared-package uninstall or volume prune
is performed. New behavior must pass CI and actual signed-release acceptance
before public-channel activation; historical 6c66c04 evidence remains separate.

[Recovery and terminal instructions](standalone-installer/RECOVERY.md).

## Database selective transfer — 2026-11-06

Admin Database Explorer now supports data-only JSON import/export with collection
and top-level field selection. See docs/DATABASE_TRANSFER.md. Requires the existing
MongoDB replica set, no new ports/volumes/services. The preview metadata model has
a TTL expiry index initialized by the first preview. New POST preview/apply routes
accept at most 20 MiB at HTTP parsing and enforce a 16 MiB service payload cap.
Use managed backup/restore for indexes, Redis, files and disaster recovery; this
insert-only transfer does not replace full backup. Keep a backup before import.

## 1.71.1 — standalone online lab delivery, 2026-11-05

Signed installer/app source `6c66c04131e47418558fd332eb4d623d71fd25a8` completed
all twelve fresh Ubuntu/Debian/AlmaLinux system-Nginx/real-aaPanel cases, the
additional normal public-command case and the preserving native-lab upgrade.
https://lab.quangit.pro now runs that exact source with compatible migrations,
both existing users and the same nine named volumes. Private backup/isolated
restore, admin access, session/file persistence and two-signed-release rollback
passed. Phase 16 volumes/database starts and unrelated sites remain preserved.

PR #326 fixes Mongo backup passwords beginning with `-` using attached option
values and a real regression in CI. Runtime 42019127585 passed 152 Node/337 Python;
Fast/Native 42019135708, main CI 42020151542 and signed release 42020747856 passed.
The lab channel uses the actual tested source even after documentation-only merges.

Run in a root shell on a new supported server with its own new app hostname:

```bash
curl -fsS https://lab.quangit.pro/install.sh -o ismd5-install.sh && bash ismd5-install.sh --distribution-host lab.quangit.pro
```

No GitHub login/source checkout is required. Existing/partial projects require
explicit recovery; the fresh installer never replaces their data. The private
GitHub variable is already enabled; signing/identity/readiness/migration gates
remain required. ismd52 stays under maintenance. The normal `6c66c04` production
attempt is separately blocked by `fleet_rollout_incomplete`; no manual Fleet or
Load Balance repair was performed and no production certification is claimed.

[Measured delivery](standalone-installer/LAB_ACCEPTANCE_2026-11-05.md) · [Install guide](standalone-installer/ONLINE_INSTALL.md) · [GitHub setup](standalone-installer/GITHUB_PRIVATE_RELEASE.md).

Earlier entries preserve prior source states and superseded blockers.

## 1.71.1 — historical GitHub transfer, 2026-11-05

The transfer kept the repository ID. Retain the original issuer in historical
proofs, the approved publisher key and pinned infrastructure image digests.

## Standalone long hostnames — 2026-11-05

When Nginx has no explicit server_names_hash_bucket_size and a long hostname
needs more than its default64 bucket, the installer sizes that hash in its
new owned vhost. The same directive stays present through ACME and final TLS.
It never edits an existing global/aaPanel hash setting. If an explicitly set
bucket is insufficient, increase that operator-owned setting before installation;
nginx -t must pass and existing sites must be preserved. Failed owned-vhost
setup keeps app/database volumes and its private recovery state.

## Standalone SELinux module build — 2026-11-05

AlmaLinux Enforcing uses the dedicated `ismd5_standalone` SELinux module for
only the chosen app listener. Its policy artifacts use the same module basename
required by checkmodule. The runtime CI compiles/packages the actual module
without installing it on the runner. No global httpd networking boolean or
SELinux disable is used; existing policy/port ownership still blocks takeover.

## Standalone Docker RPM pins — 2026-11-05

The public installer selects matching Docker CE/CLI versions from one verified
official catalog. RPM epochs differ (CE3, CLI1); do not reuse the engine epoch
for CLI. Low-level `os_provision.py` DNF plans must supply both `--engine-version`
and `--cli-version` with the same version-release. Both pins are bound to the
approval digest. Missing/mismatched pins stop before repository/package writes.
The public terminal flow selects these automatically. A failed provisioning
journal still requires explicit recovery; do not rerun over partial ownership.

## Docker RPM metadata compatibility — 2026-11-05

Docker's current CentOS 9 stable repository uses `primary.xml.zst`. Fresh
AlmaLinux 9 provisioning now accepts gzip or zstd only under the fixed official
repository, verifies compressed metadata checksum and caps expansion at 32 MiB.
The zstd codec comes from root-owned system `libzstd.so.1` in standard distro
library directories; no pip/native payload is fetched. AlmaLinux's signed base
already provides this library. Missing/untrusted codecs and checksum, path or
size failures stop before Docker installation. GPG, SELinux Enforcing and all
application readiness/migration gates remain unchanged.

## Standalone acceptance follow-up — 2026-11-05

The signed installer completed a real source-free Ubuntu 24.04 cold install at
`20a9f957`, including official Docker provisioning, first-admin setup and verified
HTTPS. The lab forwarding proxy needed verification depth 3 for the actual
four-certificate Let's Encrypt chain; TLS verification stayed enabled. The first
failed guest disk and volumes remain archived. Acceptance now handles the real
generated command arrays and requires exact-SHA, compatible-migration readiness
on both local and public routes. Full OS/aaPanel, restore and app rollback evidence
remain separate gates; do not turn an HTTP 200 into complete acceptance.

## 1.71.0 — Registration policy — 2026-11-04

Use normal related/Fast CI, verified merge and the existing deployment pipeline. No dependency, secret, public port or manual index migration is added. Missing `registration_enabled` defaults to true; only an authorized Website settings save closes registration. Every newly created public account requires boolean `privacyConsent: true`; the server stores `User.registrationConsent` with its timestamp, statement version and password/Google/Facebook source. Existing users remain unchanged. Include the User collection and configuration in backups as usual. Roll back only with awareness that older source does not enforce this policy.

Website/Admin is this release's requested scope. The Native APK interface remains unchanged; older clients that cannot ask for and submit consent should direct new members to `/auth/register`. Existing account sign-in and first-admin setup remain available. Verify closed/reopened signup, direct API requests and an independent existing-account login before calling rollout complete. [Runbook](docs/REGISTRATION_POLICY.md).

## Admin trusted-device isolation repair — 1.70.2, 2026-11-04

Use the existing related/Fast CI → verified merge → production pipeline for all app nodes. Account login and the Admin status GET no longer enroll unfamiliar browsers; explicit Admin password/2FA or Passkey verification creates `admintrusteddevices.verificationVersion: 1`. Legacy records lack evidence of explicit enrollment and are rejected, so each browser must verify once after rollout. Keep account sessions, cookies, collections and backup data; no manual database deletion, new secret, service or index migration is required. Confirm two independent browsers on the same account/IP/UA: trusting one must not unlock the other, and the familiar browser must survive ordinary logout/login. Older-source rollback restores implicit enrollment. See [ADMIN_DEVICE_TRUST.md](docs/ADMIN_DEVICE_TRUST.md).

## Private standalone release configuration — 2026-11-04

Lab acceptance compares official MongoDB/Redis Docker Hub references using Docker's
equivalent familiar names (`mongo@sha256:…`, `redis@sha256:…`). The full immutable
digest is required; other registries/namespaces and app mirror names remain exact.

The pinned cosign 3.1.4 emits an in-toto Statement v0.1 envelope for SLSA v1
provenance. The verifier accepts that standard envelope and Statement v1 while
retaining all cryptographic, source, purpose, digest and transparency checks.
Failed identity preflight retains only public proof/predicate/gate metadata for
independent diagnostics; it never enables image publication after failure.

The standalone manual release lane supports both visibilities and uses a pinned
external Ed25519 publication permit and public Sigstore provenance, replacing
private-repository Required reviewers/attestation APIs unavailable on Free,
Pro and Team. Source SHA, immutable images, permit expiry and selected mirror
host are checked before registry login. Real keyless identity must pass before
image publication; separate image/ZIP proofs are mandatory before payload code.
Repository/workflow/SHA/digest metadata is recorded in public transparency logs;
the source repository retains the visibility chosen by its owner. Read
[GitHub setup](standalone-installer/GITHUB_PRIVATE_RELEASE.md) before enabling
the repository variable or running a release. The private key stays on quangpro.

During ismd52 maintenance, the approved `lab.quangit.pro` distribution host can
serve signed files and digest-identical app images. Bootstrap/client host
selection is restricted to the two reviewed domains. An optional owned Nginx
integration forwards only installer/registry routes to the loopback read-only
8788 service; app routes remain intact. Default app installations do not enable
this distribution listener. Active-channel readiness, signatures, provenance,
migrations and ownership gates remain mandatory.

## Complete standalone session candidate — 2026-11-04

After Nginx reload, the installer waits at most 30 seconds for the owned ACME
route and again for public HTTPS readiness. Old workers can briefly return 404
before the new vhost is active. This wait still requires the exact challenge
token, valid certificate, expected app SHA and compatible migrations/healthy
subsystems; it never follows redirects or accepts an unrelated response.

The source now connects the public bootstrap to Docker provisioning, private
first-admin creation and create-only Nginx/aaPanel HTTPS with certificate renewal.
See [ONLINE_INSTALL.md](standalone-installer/ONLINE_INSTALL.md). The active
`test.quangit.pro` channel remains unavailable until the signed release and real
acceptance are complete; code/fixture PASS is not a successful installation.

Installer and image GitHub provenance are checked before importing package code;
the public installer uses exported cryptographic bundles and a checksum-pinned
temporary verifier. A narrowly scoped, read-only app registry under
`test.quangit.pro/v2/ismd5-standalone/` serves only registered immutable blobs,
retaining the exact original GHCR image digest. It cannot push/list tags or
expose account files. Existing Build Center catalog/account/upload/download/OTA
routes retain their authentication and behavior.

The first administrator is prompted locally; its password is neither a command
argument nor written to a receipt. Setup runs over loopback with normal CSRF and
origin checks before an app proxy is created. The temporary HTTP vhost serves
only ACME challenges and returns 503 for application paths. Certbot uses webroot,
never its Nginx rewrite mode. New renewal units and the vhost are create-only;
failed HTTPS removes only the unchanged owned vhost and retains app volumes.
SELinux Enforcing remains enabled; labels affect only the new private install
tree and a dedicated proxy port policy. Firewall settings remain unchanged.

Publisher profile initialized privately on quangpro:
`/var/lib/ismd5-standalone-publisher/publisher.json`; the Ed25519 private key
stays outside source, CI, packages and public directories. DER SPKI pin:
`d4e94f7f9171b5f7a90fcd4be8784ea4e49e8122963afaae2eaa588288b45448`.
The initial signer healthcheck is not a release or independent acceptance.

Release attempt #41835860604 was skipped by the existing enable gate. Current
integration reads/writes of Variables/Environment administration return HTTP 403.
The environment exists but has not yet been observed with required reviewers
and main-only policy. Never bypass those gates or borrow production credentials.

## Public standalone terminal entry — 2026-11-04

The owner requests a public command-line install entry at
`https://test.quangit.pro/install.sh`, without manual source download or login.
See [ONLINE_INSTALL.md](standalone-installer/ONLINE_INSTALL.md) for commands,
deployment and recovery scope. The public handler serves only the installer
bootstrap/client/channel and five named release files from a separate directory;
existing Build Center accounts, APKs, catalog, uploads and private downloads
retain their authentication. No Nginx/TLS rewrite is needed.

The current signed release and independently approved publisher pin are pending:
`--check` and install stop explicitly before host changes. Do not substitute the
source-preview ZIP. Real app install remains experimental lab-only and retains
the existing private marker, exact domain/commit confirmation, immutable image
and readiness/migrations gates. Automatic OS provisioning, ingress and `ipssl`
are not enabled by this entry point.

## Standalone rollout authorization update — 2026-11-04

The owner has authorized PR #310 merge and the normal production pipeline after
exact-head CI, and requested a standalone test endpoint at `test.quangit.pro`.
Earlier Draft-only/no-merge notes are historical approval boundaries. The domain
currently serves the authenticated Build Center on VPS2, not a standalone app;
preserve its accounts, APK/feed endpoints and external signing material. Prepare
and review routing/rollback with verified lab/test-host access before changing
that vhost. Signed image/bundle verification and actual lab/OS acceptance gates
remain mandatory; merge approval does not certify those results.

## Standalone Draft PR #310 — runtime validation follow-up (2026-11-04)

The standalone candidate remains separate from production deployment. Its generated Redis ACL must explicitly grant `&ismd5-standalone:realtime:cluster` after `resetchannels`; key access `~*` alone does not permit Redis 7+ Pub/Sub. Keep the default user disabled and the rate limiter fail-closed. The independent apply validator must match this exact policy and the Mongo keyfile generator's 128-character standard Base64 format. Do not rewrite existing lab secrets or restart the retained Phase 16 database project as part of a source change.

Preserve the generated normal frontend bridge and the internal DB backend; forcing the frontend internal suppresses loopback publishing. The Draft-only preview validates that network regression, real Pub/Sub/shared rate-limit counters and exact-SHA HTTP 200 readiness on a disposable GitHub runner. Redirects, non-boolean readiness, incompatible migrations, missing gates and wrong release identity fail acceptance. See [standalone CI runtime evidence](standalone-installer/CI_RUNTIME_SMOKE.md) and PR #310 for the current run outcome. This is not approval to publish an image or install the application on a VPS; keep `qit-phase16-db-lab` and its three data volumes unchanged.

## ISMD5 Standalone Phase 14 — offline backup/restore evidence audit (2026-11-04; Draft PR #310)

A read-only `standalone-installer/backup_rehearsal.py` can validate SHA-256 of preexisting synthetic lab Mongo archive/Redis RDB, source and restored Mongo/Redis logical fingerprints, isolated project and volume IDs, and operator rollback assertions without invoking Docker or database commands. The code **does not create backups, restore Mongo/Redis, test a real lab, prove operator assertions, or authorize production**. Actual restore scripts/snapshot collectors, independently confirmed registry images and a new authorized disposable VPS are still required. No use of VPS 3 (deleted) or production VPS1/2; keep PR #310 Draft. See `standalone-installer/BACKUP_REHEARSAL.md`.

## ISMD5 Standalone Phase 13 — Independent signed lab evidence matrix (2026-11-04; Draft PR #310)

A new offline `standalone-installer/certification_matrix.py` defines 12 Ubuntu/Debian/AlmaLinux clean/aaPanel lab scenarios and audits their separately signed Ed25519 evidence packets with strict file inventory, SHA-256, Phase 5 readiness/HTTPS reports and independent backup/restore/rollback assertions. A signed packet does **not** prove tests happened; `productionCertified=false`, `readyToDeploy=false`, `manualAcceptanceRequired=true` are unconditional. No real VPS or live Docker tests happened in Phase 13. VPS3 is deleted, VPS1/2 and Fleet/Load Balance untouched; no GitHub releases, merge or deployment. See `standalone-installer/CERTIFICATION_MATRIX.md`.

## ISMD5 Standalone Phase 11 — local signed release publication candidate (2026-11-04)

`standalone-installer/release_publisher.py` connects the Phase 10 image receipt, an independently verified release ZIP and a clean Git source checkout into a signed/immutable **local** release directory. It binds `standalone-installer/Dockerfile.release` and all required source checksums, requires an external Ed25519 signature with independently pinned public-key fingerprint, and can reverify app GHCR attestation through `gh`. The saved OCI receipt alone is untrusted. It **never** uploads ZIP, creates a GitHub Release or changes Docker, Nginx, aaPanel, Fleet, VPS 1/2 or the deleted VPS 3. MongoDB/Redis upstream provenance and real Docker/TLS/backup-restore acceptance remain pending, so public release/production readiness is always false. See `standalone-installer/PUBLISHER.md`. Keep PR #310 Draft.

## ISMD5 Standalone Phase 10 — manually approved OCI image release lane (2026-11-04)

The Draft-only `.github/workflows/standalone-image-release.yml` can **in principle**, only after separate protected environment/repository configuration and owner approval, build and push a digest-addressed ISMD5 Standalone application image to GHCR from the exact approved `main` commit, with Buildx SBOM/provenance and GitHub OIDC/Sigstore attestation. `standalone-installer/oci_release.py` validates immutable Node/Mongo/Redis pins, exact Git origin/clean HEAD, source hashes and verifies GitHub attestation signature/identity/source-ref/commit for the app before emitting an immutable-digest receipt. The workflow does not start/restart VPS, touch Fleet/Load Balance, change Nginx, publish ZIP/signing key, run deployment or certify production. **No image has actually been built or published**; private-repo attestations/environment reviewers depend on plan and admin settings. The current repository auto-deploys after merging to main, so PR #310 remains Draft and unmerged. VPS 3 was deleted; VPS 1/2 remain untouched. See `standalone-installer/OCI_RELEASE.md`.

## ISMD5 Standalone Phase 9 — signed release evidence verification (2026-11-04, Draft PR #310)

The separate `standalone-installer/release_candidate.py` now supports preparing canonical, signable evidence for a clean exact-source-commit Git checkout, full release ZIP hash and all three digest-pinned app/Mongo/Redis OCI references, and **verifying a real Ed25519 signature** against an independently approved public-key DER SHA-256. This is **not** actual publication/build provenance, GitHub CI acceptance, registry digest verification or production install; `readyToDeploy=false` and `productionCertified=false` remain explicit. There is no signing key, signed release or public installer URL published by this PR. VPS 3 is deleted, VPS 1/2 and Fleet remain untouched. Keep PR Draft and do not run deploy actions. See `standalone-installer/RELEASE_EVIDENCE.md`.

## ISMD5 Standalone Docker dependency provisioning — lab-only (2026-11-04)

On the separate Draft PR #310 branch, a new `standalone-installer/os_provision.py`
can install missing Docker/Compose *only on an explicitly approved disposable
lab VPS* running the approved Ubuntu, Debian or AlmaLinux profile. It requires
root-owned marker, exact Docker version and independent key SHA, verified
Docker GPG fingerprint, reviewed plan digest, own repository paths, collision
protection and failure journal. It never reinstalls or replaces an existing
Docker Engine and does not alter Fleet, Load Balance, aaPanel/Nginx, SELinux,
firewall, application data or production. Full real-host installation acceptance
is **not** complete, and VPS 3 was not provisioned because Docker exists.
See `standalone-installer/PROVISION_ENGINE.md` for safe usage.

## ISMD5 Standalone OS adapters — Ubuntu, Debian, AlmaLinux (2026-11-04; Draft PR #310)

Standalone Installer preflight profiles now cover Ubuntu 22.04/24.04/26.04,
Debian 12/13, AlmaLinux 9.x (x86_64). The installer detects apt/dnf, Docker
Compose plugin, SELinux and Apache/aaPanel/Nginx conflicts while blocking
Fleet ownership takeover. The read-only `os_dependencies.py --dry-run`
provides package repository setup instructions but does not install Docker.
Phase 4 experimental lab apply may use an already configured Docker Engine.
VPS 3 AlmaLinux 9.8 passed read-only preflight and real Docker Compose
`config --quiet` against a synthetic preview; no image was pulled and no
container started. Production and aaPanel/TLS/restore acceptance remain pending.
See `standalone-installer/OS_SUPPORT.md`; do not merge Draft PR #310.

## ISMD5 Standalone Phase 5 — lab acceptance harness preview (2026-11-03)

`standalone-installer/lab_acceptance.py` performs **read-only checks only on an explicitly marked disposable lab installation**: matching standalone owner/commit/domain, Docker Compose container ownership/health, digest-pinned images, authenticated MongoDB replica-set/Redis checks and local readiness. Optional static aaPanel/Nginx site review and optional certificate-verified HTTPS GET do not modify configs or issue certificates. Neither real Docker/aaPanel lab verification nor independent database/volumes backup/restore has been completed; these are **pending** and production certification is always false. Draft PR #310 must not merge/deploy; no VPS Fleet/Load Balance linkage. See `standalone-installer/LAB_ACCEPTANCE.md`.

## ISMD5 Standalone Docker Apply Engine — lab preview (2026-11-03, Draft PR #310)

The independent standalone-installer/apply_engine.py now supports a **strictly lab-only opt-in** initial Docker Compose execution on a disposable Docker-ready Ubuntu test host. An exact domain/commit confirmation, private root-owned marker, lock, validated digest-pinned stage, trusted prepared config, dual port/aaPanel preflight, standalone-only Docker resource inventory, atomic no-overwrite filesystem publication and recovery journal are required. On failure it stops only named standalone services and retains volumes/data. It does NOT install Docker, modify aaPanel/Nginx, issue HTTPS, invoke Load Balance/Fleet helpers or certify production. This PR stays Draft; no production deployment was performed. See standalone-installer/APPLY_ENGINE.md for lab use and pending real Docker/aaPanel/backup/TLS acceptance.

## ISMD5 Standalone Docker Engine v0.3 preview — 2026-11-03

Standalone standalone-installer/deploy_engine.py adds a **read-only deployment plan** and an optional **private configuration staging output**. It re-verifies a staged release and pinned image digests, rechecks aaPanel/Nginx/port ownership, then generates a separate Compose JSON, MongoDB/Redis candidate secrets/config, review-only reverse-proxy block and rollback notes. Neither --apply nor host changes are implemented. This change is confined to Draft PR #310 and does not use Fleet/Load Balance deploy/bootstrap agents. See standalone-installer/DEPLOY_ENGINE.md. Existing production deployment instructions below remain unchanged.

## ISMD5 Standalone distribution preview (2026-11-03, Draft PR #310)

The independent `standalone-installer/launcher.sh` now supports authenticated online HTTPS ZIP (independent SHA-256 pin), offline ZIP and GitHub exact-commit source *verification/staging only*. `standalone-installer/package.py` produces deterministic ZIP artifacts, with optional Docker image archives and OCI digest-pinned metadata. This is **not** a deployment tool yet: no release is published, no `--apply`, no Docker/Nginx modifications, no aaPanel site writes, and no VPS Fleet connection. For usage, limitations and tests see `standalone-installer/DISTRIBUTION.md`. Leave this PR Draft to prevent the repo's automatic deploy pipeline.

## ISMD5 Standalone Installer — preflight/dry-run (2026-11-03)

A separate, read-only Phase 1 planner lives in `standalone-installer/` (`bash standalone-installer/install.sh --dry-run --mode docker --domain new.example.com`). It detects aaPanel/Nginx and conflicts but **never installs services or modifies a VPS**. It is NOT `scripts/vps-bootstrap.sh`, does not enroll VPS Fleet/Load Balance nodes, and does not call the production `deploy.sh`. Native/apply mode is deliberately disabled. See `standalone-installer/README.md`; retain the existing production deployment instructions below.

## ISMD5 1.70.1 — Security Defense repair (2026-11-04)

Deploy via the normal exact-head CI/main pipeline; no dependency/env changes. Existing defense/Cloudflare enable flags stay unchanged. Additive quarantine defaults retain revision, zone and provider intent for recovery. All serving workers must run this version before certifying distributed quarantine behavior. Resolve pending edge/Under Attack operations before disabling integration, changing zone, clearing token or downgrading. Redis invalidation plus five-second server reconciliation converges quarantine caches; process RPS is not a cluster total. See [Security Defense repair](docs/SECURITY_DEFENSE_REPAIR.md). Real Cloudflare activation/enforcement is a separate administrator action.

## ISMD5 1.69.6 — Cold VPS readiness (2026-11-03)

Each managed node now binds its own root-owned-node-directory package cache at `/app/addon-data/packages`, over the shared addon-data parent. The cache is owned by application UID1000, rejects symlink roots and is disposable during exact node cleanup. Existing replica hydration verifies trusted archives/digests from Mongo; mutable addon data/native files stay shared on NFS. This avoids full-package verification over NFS making the15-second addon readiness lease stale.

The enrollment/rebuild readiness budget is ten minutes. VPS3's real cold addon scan over NFS took about 333 seconds before listening; the previous two-minute budget falsely blocked an otherwise healthy startup. Lease renewal and cancellation checks continue during the bounded wait; all shared-state, private-listener and routing admission checks remain mandatory. No new environment variable or migration. Use the normal exact-head CI/deployment pipeline.

## ISMD5 1.69.5 — SELinux SSH service launch (2026-11-03)

Deploy through the existing exact-head CI/main pipeline. The managed helper starts SSH through `/bin/sh` with positional arguments and `exec`, both in its systemd probe and the persistent link unit. On AlmaLinux 9 Enforcing, this uses the normal `initrc_t` service transition instead of the denied direct `init_t → ssh_exec_t` execution. Keep SELinux Enforcing and the standard `ssh_exec_t` binary label; no boolean, custom allow policy or global relabel is required. The unit escapes the literal dollar sign for systemd and does not evaluate SSH argument values as shell code.

Existing blocked enrollment can use its normal Retry after the approved image/helper is available. Preserve managed credentials/checkpoints; no database or environment migration. Preflight failures retain a unique transient-unit name and a bounded journal. Transfer events report actual stream bytes and the separately named image size; Docker's image Size is not the archive's total length. See [VPS lifecycle](docs/VPS_LIFECYCLE_AUTOMATION.md).

## ISMD5 1.69.3 — Retained network diagnostics (2026-11-02)

No dependency, environment or database migration change. Removal captures a bounded redacted network snapshot as a primitive text field accepted by the event journal and retains it on the node after credentials are purged. Historical null snapshots cannot be reconstructed automatically. Normal exact-head CI/deployment gates apply.

## ISMD5 1.69.2 — Small helper artifacts (2026-11-02)

Old-node cleanup upgrades use a small helper-only Docker image derived by the primary from the fixed two PHP files in its current CI-verified running image. Docker and GNU tar are required on the primary (already present in the supported profile). The receipt binds source image ID, release SHA, layer/config digests and file hashes. Only that derived image is exported for helper-only requests; no app is deployed by removal. General app image streams negotiate SSH compression on dedicated connections and retain raw-byte progress. Existing normal CI/deploy/capacity guards remain required; do not bypass them on a slow link. No new environment variables or database migration.

## ISMD5 1.69.1 — VPS network recovery (2026-11-02)

Use the existing exact-head CI/main deployment pipeline. Enrollment/resume/rebuild now import the verified image and update its fixed helper before configuring SSH/NFS; persisted incomplete plans are reordered without losing successful checkpoints. Removal may import the approved image solely to upgrade an older cleanup helper. Reserve image-transfer disk/RAM as for enrollment; no application is deployed by removal. Keep managed and receipt keys until cleanup completes. Tunnel failures include the owned service state, loopback listeners and bounded SSH journal; mount failures preserve the resource and underlying code. Only outbound SSH to the primary is needed; do not expose Mongo/Redis/NFS ports. An empty, never-mounted installation needs no working NFS link for cleanup, while actual kernel mount inventory, local file/symlink and consumer checks still apply. Stale revision jobs cancel without touching current membership. A first-attempt unsupported-OS/architecture rejection may prove that an original host was never provisioned; unknown/partial histories retain normal cleanup. No new environment variables or data migration. See [VPS lifecycle](docs/VPS_LIFECYCLE_AUTOMATION.md).

## ISMD5 1.69.0 — Managed VPS fleet (2026-11-02)

Since 1.96.1, the primary Fleet and release readiness checks read an app-owned Unix socket through `docker exec`. Peer rebuilds reserve `127.0.0.1:39081` on the peer for readiness and add it to the existing pinned SSH key's allowed destinations. The SSH service forwards that destination to a mode-0600 Unix socket on the primary. Public ingress still uses the original HTTP upstream. Keep the Compose health gate and release verification in place.

Existing peers use the previous HTTP probe until their normal rebuild and join. A peer using the private probe is removed from routing if its socket or SSH link fails. A rollback can select the previous probe for the previous verified image. No public port or Compose change is required. For diagnosis, read `nodes.*.readinessReason` in the Fleet status or the `fleet.readiness` transition in the watcher journal. The private listener is recreated after app restart.

Use the existing exact-head CI → merge → Deploy Production pipeline. `deploy.sh` installs the fixed VPS host helpers and starts a separate `vps-manager` container using the verified app image. The web app and manager receive no Docker socket. The manager retains its own Mongo lease and progress journal across web restarts; host mutations go through pinned, fixed-command SSH helpers. No production topology is enabled simply by deploying this release.

In Advanced System → Infrastructure & defense → VPS & Load Balance, supply the new VPS address/SSH port, root or sudo account, password or private key and a confirmed SSH fingerprint. The tool installs missing dependencies, creates managed access, inherits runtime configuration and verifies shared state before admission. Bootstrap credentials expire after24hours and are purged as soon as managed access works. SSH first-contact observation is explicitly TOFU. See [VPS_LIFECYCLE_AUTOMATION.md](docs/VPS_LIFECYCLE_AUTOMATION.md) for the supported profile and acceptance evidence.

The initial profile uses x86_64 Linux, shared Mongo/Redis via private SSH loopback forwards, and NFSv4.1 exports of the primary's persistent upload/custom/addon/backup/locale paths. DB, Redis, storage and node HTTP ports remain private; only the existing SSH port must be reachable between hosts. Never expose these management ports or copy primary application SSH keys to replicas. Replicas receive a restricted node control identity; primary Admin/code-editor requests remain on the primary. A missing share prevents node startup. The primary ingress profile recognizes the existing aaPanel domain proxy to127.0.0.1:3000 and validates/reloads Nginx while preserving unrelated directives. Unsupported origin/network/TLS/SRV/storage profiles block admission with diagnostics.

Automatic updates follow approved GitHub main using the existing deploy workflow. The host token needs Actions read for exact-commit CI checks and Actions write for catch-up workflow dispatch when resuming a paused/outdated release. Existing CI-triggered deployment remains the normal path. The primary release hook runs only after runtime/provider checks pass; then peers receive the same pinned image, one candidate at a time. Failed candidates pause later nodes. Rollback is conditional on migration compatibility. Keep current/previous images and verified checkpoints; no global prune is performed. Disable the dashboard policy to pause automatic deployment. An active lifecycle operation blocks concurrent source checkout/build.

Removal withdraws routing, drains work, checks unique data and other consumers, and removes only owned node resources. An unreachable host remains cleanup_pending and retains a separate cleanup transport. Receipt-based confirmation handles loss of the final SSH response. Provider VM/subscription deletion is outside this action. Primary/shared infrastructure is still a single point of failure, and the existing single-node backup/restore gate remains; infrastructure HA/PITR is not certified by fleet admission.

## ISMD5 1.68.0 — Admin Operations / Studio (2026-11-01)

Use exact-head related/Fast CI and the existing main deployment pipeline. Preserve the verified recovery checkpoint and previous application image. This release adds no business-data migration; the new Mongo collections/history are additive. Recovery/PITR and R8/HA remain separately blocked/paused. See [ADMIN_OPERATIONS.md](docs/ADMIN_OPERATIONS.md) and [LAYOUT_STUDIO_PRO.md](docs/LAYOUT_STUDIO_PRO.md).

Docker now compiles both Monaco and self-hosted CKEditor5 (`npm run build:editor && npm run build:studio`) with the committed lockfile. Non-Docker deployments must run both after `npm ci`. CKEditor uses GPL mode by default; an existing commercial entitlement can be configured with `CKEDITOR_LICENSE_KEY` or the `studio_ckeditor_license_key` setting. Assets stay behind the Admin/trusted-device/layout permission gate, without a CDN or new public port. Retain writable upload/custom/backup/addon/runtime-locale paths. Docker no longer recursively chowns all node_modules into a duplicate image layer.

`deploy.sh` installs `admin-operations-agent.php`, `admin-operations-source.php` and trusted `admin-staging-runtime.cjs` outside the writable checkout in `/www/server/app-update/`. It reserves 2 GiB of host disk for a deploy build, plus the independent safety reserve, before starting Docker build; it releases the lease on exit. Insufficient capacity is a failed preflight. It does not prune all Docker images/cache. Capacity Center cleanup requires an exact-object preview and selection; preserve runtime/rollback images, volumes and backups.

Redis preflight reads the full Compose service inventory before matching Redis, then requires `redis-cli ping` to return `PONG`. An inventory command failure blocks deployment; only a successful inventory with no Redis service permits the legacy-source skip. This avoids intermittent false skips from an early-closed pipe under `pipefail`.

Primary-host reads reuse the existing fixed-command update SSH bridge. Register additional hosts in Capacity Center with independently verified SSH fingerprints and generated public keys. Install the fixed forced-command helper and root-owned config/reaper on each host using the runbook. Never copy an application private SSH key into a host config or expose the Docker socket to the app. `ADMIN_OPERATIONS_ENABLED=false` pauses the new central/host collectors; existing Health/SLO tools remain available.

Private staging is opt-in per host. It requires a root-configured repository, pinned application image and dependency-graph pin, locally available Mongo7/Redis8 images, at least 1 GiB reserved disk/960 MiB promised RAM plus safety reserves, and the independent expiry timer. It uses an internal Docker network without published ports, separate tmpfs data/public/addon volumes, an immutable Git snapshot and fresh generated credentials. Access through an operator's SSH tunnel; no production data/credential import. Keep the prior runtime image pinned until all consumers/leases are gone. Explicit full-service restore/PITR evidence is not supplied by staging.

<!-- Admin navigation 1.66.0: frontend-only grouping; no new env, host helper or data migration. Preserve verified checkpoint and previous app image; deploy via exact-head CI and existing pipeline. -->
## ISMD5 1.65.0 — Admin device trust / Docker / Tracing (2026-10-29)

Preserve a verified recovery checkpoint and previous image, then use exact-head related/Fast CI and the existing merge/deploy pipeline. Docker moves to Advanced System with legacy bookmark redirects. Admin verifies unknown devices at entry; existing unverified sessions will verify once. Password plus enabled 2FA or enrolled Passkey is supported, and account login alone does not enroll an unfamiliar browser (superseded by the isolation repair above). Secure account-specific cookies and the additive `admintrusteddevices` collection/session fields retain trust for 90 days of active use. Include that collection in consistent backup/migration; security changes, revocation and Forget trusted devices reset trust. No new env/helper/addon upgrade is required. Runbook, checks and rollback behavior: [ADMIN_DEVICE_TRUST.md](docs/ADMIN_DEVICE_TRUST.md). Full CI only on explicit owner request.

## ISMD5 1.64.2 — Table record modals (2026-10-29)

Preserve a complete verified recovery point and the current image, then use exact-head related/Fast CI and the existing merge/deploy pipeline. This UI patch restores inline settings/workspaces and reserves editor modals for Table-record actions. Existing addon markup/API calls render inline through the compatibility controller; no package upgrade, data/schema rewrite or Nginx change is required. Keep the Admin parser, limits and proxy configuration from 1.64.1. Verify runtime SHA, readiness/provider smoke, inline profile/SEO/layout/language/addon forms and an actual Table record edit. See docs/TABLE_RECORD_EDITORS.md. No Full CI is dispatched.

Older rollback images can be retained as verified compressed Docker archives under the host release directory; load an archive with `gzip -dc <archive.tar.gz> | docker image load` before selecting it for recovery. Keep the current and immediately previous image ready locally.

## ISMD5 1.64.1 — full Admin editors (2026-10-29)

Retain a complete pre-release recovery point and the previous image. Full Admin direct database editing now includes application-owned/account/financial collections, per the owner's explicit authorization; snapshots/CAS/audit remain. See docs/ADMIN_EDITOR_POLICY.md. No data rewrite or addon upgrade is required.

After exact-head CI and deployment, install `ops/nginx/admin-editors.conf` as `/www/server/panel/vhost/nginx/proxy/quangit.pro/ismd5-admin-editors.conf`, keeping the File Manager upload snippet. Test `/www/server/nginx/sbin/nginx -t` before reload. The app authenticates full Admin before unlimited JSON/form allocation; other roles retain bounded parsers. Keep idle/header timeouts and operational monitoring.

Synchronize the verified `scripts/update-agent.php`, `scripts/code-editor-publish.php` and `scripts/code-editor-tools.php` with `/www/server/app-update/` using the existing host bundle update path. The publisher accepts the server-supplied Admin policy; delegated publication limits and all path/secret/CI checks remain. Preserve credentials, SSH restrictions and deployment locking. Verify runtime SHA, local/public readiness/provider evidence, inline Code Editor, protected-document edits on controlled verification records and removal of verification accounts/workspaces. No Full CI is dispatched.

## ISMD5 1.64 — File Manager, addon limits and modal rollout (2026-10-29)

1. Take and inspect a complete MongoDB + runtime/addon backup before the change and retain the old application image. Confirm the backup gate drains writers. GridFS `.files`/`.chunks` collections are part of the standard Mongo EJSON backup; never exclude them when moving servers.
2. Run relevant tests and exact-head Fast CI, merge using branch protection, deploy the verified main SHA through the existing pipeline, then verify health/readiness/runtime SHA/provider smoke. No Full CI is dispatched by this release.
3. Nginx must permit the upload size **on the File Manager upload route**. Include `ops/nginx/file-manager-upload.conf` inside the application's `server {}` block; adjust its loopback upstream port if needed. It sets `client_max_body_size 0`, disables proxy request buffering and keeps idle/upstream timeouts. Other routes retain their limits. On the current aaPanel installation place the snippet in `/www/server/panel/vhost/nginx/proxy/quangit.pro/ismd5-file-manager-upload.conf`, test with `/www/server/nginx/sbin/nginx -t`, then reload with `/www/server/nginx/sbin/nginx -s reload`. Keep a copy of any replaced snippet and restore it if validation fails. A CDN/load balancer in front must also accept the intended request size.
4. `server.js` configures finite header/idle timeouts and retains a five-minute total body deadline for ordinary requests. Authenticated File Manager octet-stream uploads are exempt from that total deadline; account quota and the addon runtime policy still apply. Raw upload remains a stream rather than a JSON/form allocation.
5. Preview the installed-package plan: `docker compose exec -T app node scripts/ismd5-addon-limits-release.js`. Apply with `--apply --expected-release <full-running-SHA>`. This host-operator helper requires the exact release, official installed packages, matching reviewed versions, audit intent and normal trusted installation/snapshots. It permits only the reviewed File Manager cron permission plus the version-1 → version-2 transitions for File Manager, Notes and URL Shortener; unexpected capability changes or custom packages stop the rollout for source review. It preserves enabled/access/homepage/settings/presentation, registers as a background writer and never installs missing addons. Rerunning current versions is a no-op.
6. Verify installed versions/digests, health/readiness and a real authenticated large upload/download through the public proxy, then remove the verification data. Admin File Manager defaults have no application file/total/item/runtime quota; standard defaults remain 10 MiB/file, 100 MiB/account and 200 items. Quota zero means unlimited, blank inherits; policy persists separately in `addonlimitpolicies`. Other execution modes and SDK-specific limits are documented in [docs/ADDON_LIMITS_AND_MODALS.md](docs/ADDON_LIMITS_AND_MODALS.md).
7. File Manager/Notes/URL Shortener dataVersion 2 reads legacy data. Older packages may not read GridFS and can truncate indexes, so code-only package rollback to dataVersion 1 is refused. For recovery to old core/packages, restore their matching complete pre-release database/runtime backup and old image, or roll forward with a fix. Writes after that backup require their own recovery decision; an earlier snapshot does not include them. Never restore only metadata while keeping a mismatched GridFS chunk set.

## ISMD5 audit release completion — 2026-10-28

Monaco 0.57.0 is rebuilt from its published ESM sources using pinned esbuild 0.28.2 and DOMPurify 3.4.17. The resolver replaces Monaco's embedded sanitizer source before compilation; the npm override aligns dependency metadata with the actual browser build. Original min/dev/ESM npm trees are never served. JavaScript/JSON/CSS/HTML/editor workers and linked license notices are included. `npm audit` reports zero vulnerabilities at this release.

Docker runs `npm run build:editor` after copying source. Artifacts live under `node_modules/.code-editor-vendor`, outside writable user data; a receipt ties source/lockfile, installed versions and every artifact hash together. Non-Docker installs also run the command after `npm ci`. Missing/stale artifacts are prepared before authorized vendor reads and fail closed if compilation fails. Preserve the protected asset route and the existing self/blob worker CSP; no CDN or new public port is needed.

After deploying the verified main SHA, preview `docker compose exec -T app node scripts/ismd5-audit-addons.js`. Apply using `--apply --expected-release <full-running-SHA>`. The helper targets only installed File Manager, Website Inspector and five legacy inspector components, is restricted to operators with container-exec access, records a system actor instead of impersonating a user, rejects unexpected capabilities/data migrations, records audit intent and uses normal trusted lifecycle/owner leases and snapshots. It preserves enabled/access/settings/owner data; rerunning current versions is a no-op. It registers as a background writer to coordinate with backup. Verify the running app reconciles the resulting digests and stays ready. Retain the pre-release database/files recovery point and old application image for rollback.

Production topology was checked as one application node. The single-node backup boundary remains enforced. Distributed backup/PITR is outside this in-app snapshot contract; do not claim a multi-node recovery guarantee from the current release.

## ISMD5 1.63.3 — 2026-10-28

Use the committed npm 10-compatible lockfile with `npm ci`; `proper-lockfile` is a new runtime dependency. No new public port or writable production mount is required. This source change does not certify deployment.

- Backup/restore explicitly supports one application node (`CLUSTER_EXPECTED_NODES=1`). It drains registered business jobs/timers and fails busy rather than taking a snapshot while they are running. This is not a multi-node or point-in-time database backup. Preserve normal operational backups.
- A crashed background worker may leave an `operationlocks` record with `kind=background-writer`, `status=running`. Stop/verify the owning worker and all possible writers, inspect its node/process/run token, then remove only the confirmed orphan by exact `_id` and `runToken`. Never delete a live writer or bulk-clear locks to force backup. Records deliberately have no automatic expiry because a handler may ignore cancellation.
- Translation edits use directory locks `.write-lock-v2` with five-minute stale recovery. An old `.write-lock` from a previous release blocks writes: verify all old writers are stopped before removing that confirmed orphan. Do not remove a live lock.
- New passwords, including new share passwords, must fit 72 UTF-8 bytes. Existing passwords still authenticate normally; do not bulk-reset users. Users delegated `users.write` cannot change Admin credentials; sensitive account actions now require recent authentication.
- SSH requires an independently verified OpenSSH `SHA256:` fingerprint (43 base64 characters); add the correct pin to existing client settings before connecting. Never obtain trust by disabling host verification.
- Core/model-owned collections are read-only in generic Database Workbench CRUD. Use the owning business workflow for account, ledger, session and addon state; custom unmodeled collections retain CRUD under existing permissions.
- Existing installed addon packages are immutable. Upgrade File Manager to 1.3.2, Website Inspector to 2.0.2 and the five patched inspector component packages through the normal trusted administrator upgrade process. A core deploy alone does not replace installed packages. Do not edit package directories in place.
- The completion build below replaces the embedded DOMPurify source before compilation and closes the previous two dependency warnings; do not restore upstream prebuilt bundles.

## GitHub repository — 2026-10-28

Both VPS Git remotes must point to the selected repository and have access. The host updater GitHub token must have access to this repository and Actions read/write; pull request creation also requires pull requests write. Keep the token in `/www/server/app-update/github-token`, outside Git. Host copies of the updater PHP scripts must be synchronized through the established release procedure.

## Code editor publication — 2026-10-27

The existing deploy/updater host sync also installs code-editor-publish.php. Reuse the fingerprint-pinned update SSH key and host-only GitHub token; permit repository Contents write, Pull requests write, Actions read and protected merge where configured. No GitHub token is sent to the app. Draft baseline and receipts persist in addons_data; host job receipts persist in /www/backup/app-updates/code-editor. Reserve disk for a temporary worktree and test runner. See docs/CODE_EDITOR_PUBLISH.md for limits, isolation, migration and recovery. A successful PR push does not certify production; compare merged SHA, CI/deploy and health/readiness.

## Code editor v1 — 2026-10-27

The npm lockfile now pins monaco-editor 0.57.0. Standard npm ci/image build installs it; the authenticated editor router serves only its min assets locally. No CDN, new port or additional Compose volume is needed. Drafts and history default to /app/addon-data/code-editor/<account-id> inside the existing addons_data volume and are included in runtime backups. Preserve that volume/ownership on upgrades, migration and rollback. Do not expose it through a static web root.

Only a single app node is supported for draft writes in v1. layout.code is required even to read editor APIs/assets. Writes need a recent session and CSRF. Saving a draft does not publish/deploy or modify the running source. Initial Copy system source is a scoped source copy, not a full Git/deployment archive; see docs/CODE_EDITOR_V1.md.

After an abrupt process failure, stop all writers, back up the affected workspace and inspect its .lock and .staging directories; remove stale state only after verifying no task remains. PHP highlighting/editing work without PHP; server PHP lint reports unavailable in the standard Node image. Detailed operation/limits/recovery: docs/CODE_EDITOR_V1.md and the contextual vi/en System guide.

## Native A4 fresh-install identity — 2026-10-24

The owner accepts a clean native installation. Deploy the additive Morphe DAL fingerprint through the normal verified-main pipeline; preserve original A3 and TWA bindings. After deployment compare the public /.well-known/assetlinks.json with android/native/review-certificate.json, then run pm verify-app-links --re-verify com.ismd5.app on the test device and read pm get-app-links. Do not force user selections to manufacture verification. Old-A3 in-place upgrade remains unsupported; fresh install deletes only local native app data. Keep the Morphe signer stable for subsequent updates. See docs/ANDROID_A4_ACCEPTANCE.md. No APK runtime/version change in this tooling/DAL patch.

## Native A3 builder restored on VPS2 — 2026-10-23

The current native project is com.ismd5.app; use the repository selected in the GitHub App. Use the existing VPS2 Java17/Gradle8.13/SDK36 toolchain through scripts/android-native-vps2.sh doctor/build with the explicit review profile while the original A3 private key is unavailable. The default a3 profile fails closed. Preserve /opt/ismd5/signing/native-review and its local backup outside Git; a same-host copy is not offsite recovery. Original A3/TWA/Agent keys are distinct. Current procedures, source/signing receipts, restoration and limits: [ANDROID_A3_RECOVERY.md](docs/ANDROID_A3_RECOVERY.md).

## Native APK update feed — 2026-10-23

The VPS2 Build Center service can serve native APK updates using the versioned source in `ops/build-center/server.js`. See [ANDROID_NATIVE_MORPHE.md](docs/ANDROID_NATIVE_MORPHE.md) for the exact allowlist, verification and rollback. Keep the existing auth database, uploads, APK artifacts and signing-key backup when moving hosts. The original native A3 key is currently unavailable; do not change `android/native/debug-certificate.json` or assetlinks to conceal that mismatch.

## Android Agent0.6.5 / protected Build Center — 2026-10-21

The build verifies upstream libadb3.1.1 AAR SHA-256 e6fcb495a20a507ca4a125afc9c554e838a84b3a15fbcc29f7deafd0f88bbb58, removes exactly its AdbConnection and nested Builder classes and compiles the patched source. Do not restore the upstream class alongside it. OPEN waits use acknowledgement state and a10s deadline; license notices remain in APK assets.

Build/test in /opt/ismd5/worktrees/agent-adb-stream-eof on VPS2 ismd502 with Java17, SDK35/Build Tools35.0.0 and Gradle8.9. Preserve the existing private signing certificate, compare it against0.6.3/0.6.4, verify package com.ismd5.agent/version0.6.5/code12 and SHA-256. The interactive shell remains open only through the bounded Binder attachment wait and closes in finally; the detached bridge uses the same fixed command and no extra permission.

After exact-head CI gates, place the signed APK directly under /opt/ismd5/artifacts/ and run ismd5-publish-apks.service. Verify /srv/ismd5-build-center/public/builds.json and downloads file checksums; anonymous HTTPS APK download must remain401. New APKs belong to https://test.quangit.pro, not production /custom/. Keep Build Center credentials and signing files outside Git/output.

Install the same-certificate update over0.6.4 without clearing data. Enable Wireless debugging and press Start server. Pair only if Android revoked the stored identity. Record physical initial start, stop/start, both select popups and UI control separately; automated protocol/UI fixtures do not certify phone behavior. No Full CI.

## Android Agent0.6.4 / VPS2 — 2026-10-21

Build and native tests run on ismd502 in /opt/ismd5/worktrees/agent-pair-start using Java17, SDK35/Build Tools35.0.0 and Gradle8.9. Private Agent signing files stay under /opt/ismd5/signing/android-agent with directory0700/files0600, outside Git. Preserve this certificate for APK updates; compare it against0.6.3 before publishing. APK delivery has moved to the authenticated https://test.quangit.pro Build Center; the old /custom/ flow is historical.

The Android11+ system starter uses nohup/setsid before the fixed app_process entrypoint. No new Android permissions or external Shizuku installation is required. Install0.6.4 over0.6.3, retaining data and Android paired-device entry. Re-enable Wireless debugging if Android turned it off, then Start server. Pair again only for revoked/lost identity. Notification warning/settings use the existing channel and respect user/OEM settings; OEM-only popup switches are not fully observable.

## Android Automation S7 / VPS2 development — 2026-10-21

Test/build host: ismd502 (VPS2), use the selected source checkout and isolated worktrees /opt/ismd5/worktrees. Production stays on VPS1. Use disposable Mongo bound to loopback and test-only keys; never restore production data into acceptance fixtures. Java17, Android SDK35/Build Tools35.0.0 and Gradle8.9 are available on VPS2. Keep Agent signing identity outside Git.

S7 initializes AndroidAutomationBatch indexes with application startup. Active batches have no TTL; terminal batches retain metadata for seven days. Live session/grants/script revision and renewable leases fence each execution. Graceful shutdown cancels supervised workers; an expired in-flight job lease becomes UNKNOWN and is never replayed. Continuous operation requires an available server/device, valid authorization and Android control. Restart from a new explicit batch after resolving unknown outcomes. Rollback stops S7 scheduling; retained batch receipts must not be deleted to force a retry. See docs/ANDROID_AUTOMATION_S7.md. No new env variables or public ports.

## Android Agent 0.4.0 notifications and signing — 2026-10-20

Deploy backend through existing CI/pipeline. AndroidNotification is additive with unique device/eventId, device/_id cursor and7-day expiresAt TTL indexes; text uses existing TOTP_ENCRYPTION_KEY AES-GCM, so retain this key with database backups. No new environment variable, port or writable server volume. Multi-app network packageNames is additive. Roll back via normal pipeline after stopping phone forwarding/capture.

Agent0.2/0.3 temporary debug signing key was lost; export old config before uninstalling and installing0.4, then import/regrant permissions. Preserve VPS1 `/opt/android-agent-signing/` privately (700directory/600files), outside Git, for all future Agent APKs and builder migrations. Certificate and verification procedure: docs/ANDROID_DEVICE_AGENT.md. This is separate from account-app signing. Physical-phone acceptance remains pending.

## Android A2 auth and development signing — 2026-10-16

Deploy backend through the existing CI/deploy pipeline. A2 adds NativeCaptcha hash/state records with unique idHash and TTL expiresAt; no user-schema migration, new secret/env, port or production writable volume. Error responses add messageKey for known i18n keys while keeping the existing envelope. HTTPS assetlinks merges a separate native development certificate with existing TWA bindings; verify the public response after deploy. No host updater-script synchronization is needed.

On the Android builder, preserve /opt/ismd5-android/debug-home/debug.keystore (directory700/key600), separate from the existing release key. Native builds compare the resulting APK certificate with android/native/debug-certificate.json and fail on mismatch. Restore the preserved native-dev key when moving builders; do not generate over the release key or claim TWA update compatibility. App versionCode2/package pro.quangit.app.native.dev is development-only; release variant remains disabled.

Rollback to the prior backend/source through the usual verified pipeline; retain DB/signing data. The old backend ignores NativeCaptcha records and a new client must fail closed if handoff endpoints are absent. Production reCAPTCHA v2 stays enabled; doubles are not live-provider evidence. Android Keystore, verified App Links and physical-phone acceptance are A4 gates. See docs/ANDROID_A2_AUTH.md and docs/ANDROID_NATIVE_BUILDER.md. No Full CI.

## Docker D4 build jobs — 2026-10-15 (NOT DEPLOYED)

After explicit D4 PR approval/merge, sync `scripts/update-agent.php` and `scripts/docker-build-agent.php` to forced-command host `/www/server/app-update` in same release. Preserve existing D1–D3 scripts/SSH key fingerprint and `/tmp/quangit-deploy.lock`; no added ports/env/production volumes. Policy `/www/backup/app-updates/docker-build/policy.json` is **absent by default**, so no target may build/update. Review only supported git-clean Compose sources with exact image refs and healthchecks; application release deployments still require `deploy.sh` and CI gates. Host persists receipts/log independently of app restart; rollback image is not database rollback. See docs/DOCKER_ADMIN_D4.md for staged rollout, data limitations, emergency host log/status path. Full CI only by explicit owner request.

## Docker D3 host operations — 2026-10-15 (NOT DEPLOYED)

After explicit PR acceptance and merge, sync scripts/update-agent.php and **scripts/docker-operation.php** together to the existing forced-command SSH host; preserve D1 inventory and D2 observe scripts, release/SSH controls and /tmp/quangit-deploy.lock. Policy at /www/backup/app-updates/docker-operations/policy.json must be host-owned, mode 0600 and explicitly contain immutable full IDs; **missing policy denies all operations**. Do not automatically populate production policy or restart app/database/cache for acceptance. History and receipts are host-persisted to recover after app restart. Source PR does not deploy agent or enable operations; see docs/DOCKER_ADMIN_D3.md for rollout/rollback and isolation limits. Full CI only by owner request.

## Docker D2 read-only details/log viewer — 2026-10-15 (NOT DEPLOYED)

After D2 PR review/merge, sync scripts/update-agent.php and **new** scripts/docker-observe.php to the configured SSH forced-command updater on the Docker host before web deploy. Preserve D1 docker-inventory.php and SSH fingerprint/key permissions. No socket mount, env, port, volume or data migration. Details/log routes remain unavailable until agent scripts match; verify correct runtime SHA, permission gates and health/readiness, then read-only test only. Roll back web and host bundle consistently if needed. See docs/DOCKER_ADMIN_D2.md. No Full CI without owner request.

## Docker D1 read-only inventory — 2026-10-15 (NOT DEPLOYED)

Agent bundle now adds scripts/docker-inventory.php and dispatcher allowlist in scripts/update-agent.php. Deploy these two host scripts **together** after PR review/merge via the existing forced-command updater synchronization. Web deployed before agent reports offline; never synthesize live data. No Docker socket mount, new SSH access, env, volume, migration or port. Check exact host/web SHA, docker ps -a count, role denial and health/readiness with only read commands. Rollback/web-only remains safe; see docs/DOCKER_ADMIN_D1.md.
## Native addon revision — core 1.63.2, 2026-10-13

Deploy core bình thường, không cần env/dependency/port/migration hoặc cập nhật lại Website Crawler 1.1.0. Canonical metadata revision loại reload giả giữa Mongoose và lean snapshot; thay đổi digest/settings/trust thật vẫn reload. Giữ ZIP/data/khóa hiện có.

## Website Crawler 1.1.0 — core 1.63.1, 2026-10-13

Sau deploy core, cập nhật gói Website Crawler lên 1.1.0 qua kho tiện ích; không thêm dependency/env/port/migration. Giữ collection/file/khóa như 1.63.0; ZIP cũ giữ nguyên. Jobs mới bỏ giới hạn số tài nguyên, chỉ tải cùng origin và giữ tên/path gốc; budget byte/time/page vẫn hiện có.

## Website Crawler — 1.63.0, 2026-10-13

Rebuild image bằng package-lock mới (htmlparser2/dom-serializer/postcss-value-parser/es-module-lexer). Không thêm env/port/service/migration. Cài/bật Website Crawler từ /addons/examples; giữ TOTP_ENCRYPTION_KEY và addon Mongo/file data hiện có. Mutable file retention 24h cần addon đang bật để cleanup; shared-storage rule R8 giữ nguyên. Tắt addon trước rollback core dưới 1.63.0. Hướng dẫn [docs/WEBSITE_CRAWLER.md](docs/WEBSITE_CRAWLER.md).

## SEO manager — 1.62.0, 2026-10-13

Sau nâng cấp, vào Admin → Website → SEO; tính năng mặc định OFF, metadata công khai giữ nguyên cho tới khi quản trị xuất bản. Cấp seo.read/seo.write cho người được ủy quyền. Giữ collection siteseos và auditlogs trong backup Mongo, cùng JWT_SECRET hiện có; không cần env/dependency/port/migration mới. Mongo replica set transaction hiện tại được sử dụng. Lưu nháp/xem trước/xuất bản và rollback được mô tả tại [docs/SEO_MANAGEMENT.md](docs/SEO_MANAGEMENT.md). CI/runtime evidence đúng SHA ghi tại PR phát hành.

## Google indexing 1.61.0 — 2026-10-13

Dùng site_url (nếu có) hoặc APP_URL hiện tại làm origin canonical/sitemap; không lấy Host từ request. Giữ URL HTTPS chính thức chính xác. robots.txt và sitemap.xml đăng ký trước guards; sitemap trả 503 khi chưa setup/origin hợp lệ. Không thêm env/service/port/migration. Google Search Console: URL-prefix HTTPS, tệp HTML do Google cấp có thể phục vụ qua config google_search_console_verification (string chỉ tên google<hex>.html), giữ config này qua backup/update để duy trì xác minh. Chưa có token thì không tạo chứng nhận giả. Gửi /sitemap.xml và inspect trang chủ trên tài khoản đã xác minh; Google tự quyết định index. Runbook [docs/GOOGLE_INDEXING.md](docs/GOOGLE_INDEXING.md). Full CI chỉ theo yêu cầu.

## Thống kê 1.60.0 — 2026-10-12

Không thêm env/service/port/dependency hay migration; giữ cookie visitor/session và cấu hình bật/tắt thống kê hiện có. Các trường source/knownUserIds/lastVisitAt là additive; dữ liệu cũ chỉ suy ra nguồn từ referrer có bằng chứng, không gán ngược danh tính. Backup/restore giữ visits, visitors, sessions như hiện có. Deploy bằng CI/pipeline chuẩn, kiểm exact runtime SHA và health/readiness; Full CI chỉ theo yêu cầu. Hướng dẫn đối chiếu nhận diện/nguồn và giới hạn direct: [docs/ANALYTICS_ATTRIBUTION.md](docs/ANALYTICS_ATTRIBUTION.md).

## Affiliate M4 — 1.59.0, 2026-10-12

Giữ Mongo replica/volume/khóa của M1–M3, không thêm env/service/port/dependency. Chương trình mặc định OFF, chính sách hoa hồng sản phẩm Off; Admin đặt chính sách thật trước khi dùng. Backup thêm toàn bộ affiliate collections cùng ví/đơn/audit/notice/migration. Migration M4 khai báo backward-compatible và tự tạo index; gate chặn downgrade về M3 không biết clawback/debt/refund. Giữ file/checksum migration M3 đã apply; cài mới từ trước M3 cần maintenance CLI như [docs/AFFILIATE_M4.md](docs/AFFILIATE_M4.md). Phục hồi bằng forward M4 hoặc checkpoint đồng bộ, không xóa marker/ledger hoặc reset debt. Pipeline exact SHA, health/readiness/provider smoke vẫn giữ; Full CI chỉ theo yêu cầu.

## Cửa hàng M3 — core 1.58.0, 2026-10-12

Giữ replica app-rs/volume/khóa M1–M2; không thêm env/port/dependency. Cửa hàng bắt đầu không có sản phẩm, không tự đặt giá hoặc chuyển tiện ích miễn phí sang thu phí. Admin > Sản phẩm và đơn hàng tạo sản phẩm, nhập giá/nội dung/quyền lợi rồi bật Đang bán. Tiện ích phải đã cài và phù hợp quyền vai trò; bật Yêu cầu mua trước khi dùng là thay đổi quyền truy cập rõ ràng. Không bán tiện ích chạy công khai/homepage trong M3. Backup bao gồm commerceproducts, commercecarts, commerceorders, commerceentitlements, commerceaddonpolicies, useraddons và các collection ví/audit/notification. Migration 20261012_001_commerce_access tạo index policy/grant và được ghi trong lịch sử migration. Gate chuẩn chặn rollback về artifact M2 thiếu marker vì M2 không biết enforcement; dừng ứng dụng hoặc duy trì bản sửa gate, đối soát/refund và xử lý policy theo runbook trước khi phục hồi. Không xóa sổ tiền/đơn hoặc cộng bù thủ công lặp khoản đã refund. Runbook [docs/COMMERCE_M3.md](docs/COMMERCE_M3.md). Full CI vẫn chỉ theo yêu cầu.

## Nạp tiền M2 — core 1.57.0, 2026-10-12

Giữ MongoDB replica app-rs và volume hiện có của M1. Không thêm port, secret hay dependency. Sau deploy, Admin > Yêu cầu nạp tiền cấu hình hướng dẫn thanh toán thật, min/max và thời hạn rồi bật nạp tiền. Mặc định OFF, không tự nhập dữ liệu ngân hàng từ app cũ. Snapshot yêu cầu cũ không đổi khi sửa cấu hình. Backup phải bao gồm walletdeposits cùng wallets, wallettransactions, auditlogs, notifications và configs. Khi rollback về M1, giữ dữ liệu và replica; yêu cầu nạp tạm không có giao diện/API, không xóa giao dịch source=deposit hoặc index sourceId. Khôi phục M2 trên cùng dữ liệu để tiếp tục; không cộng tay lại một khoản đã duyệt. Hướng dẫn [docs/WALLET_M2.md](docs/WALLET_M2.md); Full CI chỉ theo yêu cầu.

## Ví M1 — core 1.56.0, 2026-10-12

Compose MongoDB chạy replica set một node app-rs, vẫn giữ volume mongodb_data. Healthcheck mount deploy/mongo-init.js, tự initiate duy nhất khi chưa có config và chờ writable primary. Không thêm port public/secret/dependency. Backup database trước recreate Mongo; giữ cả số dư và ledger khi backup/restore. URI nội bộ hiện có tự phát hiện replica; Mongo ngoài Compose cần replica set/mongos trước ghi ví. Đây không phải HA. Có reconnect ngắn khi chuyển standalone; rollback giữ volume/collection, không xóa oplog/local. Chi tiết API/đối soát/kiểm thử: [docs/WALLET_M1.md](docs/WALLET_M1.md). Full CI vẫn chỉ theo yêu cầu.

## Admin Full CI realtime — 1.55.1, 2026-10-12

Nút Chạy Full CI dùng host token Actions read/write và SSH updater hiện có; không cần vào GitHub. Full CI thêm id-token:write để gửi log kiểm thử đã lọc qua OIDC, không cần thêm secret. Callback audience phải khớp APP_URL HTTPS của app với CI_LIVE_AUDIENCE ở workflow. Các scope repo/workflow/main/SHA đã pin, đổi repo/domain cần cập nhật đồng bộ; log có TTL 24 giờ và chỉ updates.read xem được. Runbook [docs/ADMIN_FULL_CI.md](docs/ADMIN_FULL_CI.md). Telemetry không thay chứng nhận GitHub CI/recorder.

## AI sửa mã — core 1.55.0, 2026-10-11

Pipeline đồng bộ scripts/admin-assistant-patch.php vào host agent. Không thêm port,
Docker socket hoặc secret vào app. Worker root chỉ quản lý Git/Docker theo command
cố định; generated code chạy sandbox không mạng và không secret, user không root.
VPS cần >=3 GiB trống trước nhận job, Git/Docker/PHP CLI/timeout, mạng ra registry/npm
khi build trusted test runner. Một job một lúc, test không song song với deploy.

Legacy host token /www/server/app-update/github-token for the selected repository needs Contents read,
Actions read/write và thêm Pull requests read/write nếu muốn tự mở PR; file mode600.
Push vẫn dùng khóa Deploy key VPS→GitHub. Không sao chép/in token. Token thiếu quyền
PR giữ nhánh đã kiểm thử và trả compare link để tạo PR thủ công, không bypass CI.
OpenAI key có số dư cần thiết để tạo bản sửa thật; subscription ChatGPT không thay API.
Giữ Mongo AdminAssistantPatch và /www/backup/app-updates/assistant-patches khi backup/
rollback. Không tự xóa host receipt/log hoặc worktree thất bại. Xem runbook.

## Hồ sơ tiến độ trợ lý quản trị — core 1.54.0, 2026-10-11

AdminAssistantBrief bổ sung revision/progress, không thêm dependency/port/service.
Giữ Mongo collection khi backup/rollback. Hồ sơ cũ thiếu revision xem như 0,
TTL không gia hạn khi ghi tiến độ. Các trạng thái do admin tự báo và không thay
gate CI, runtime SHA hay certification của pipeline. Xem docs/ADMIN_AI_ASSISTANT.md.

## Chuyển repository — 2026-10-11, core 1.53.1

Ở lần chuyển này, 226 nhánh được sao chép theo SHA. Git không sao chép issues, thảo luận PR, lượt chạy Actions, bí mật và cấu hình bảo vệ nhánh. Giữ remote cũ để tra cứu lịch sử. Đối chiếu quyền truy cập của GitHub App trước khi kích hoạt nguồn mới. Dữ liệu CI thiếu danh tính hoặc thuộc repo khác không được dùng để xác nhận kết quả hay giữ chỗ.

Nếu muốn deploy tự động, cấu hình SERVER_HOST, SERVER_USER, SERVER_PORT và
SERVER_SSH_KEY tại Actions secrets repository mới theo phần 7.1. Secret cũ không thể
đọc ngược bằng API để copy; nhập lại giá trị từ nguồn quản trị hoặc dùng khóa mới.
Khóa Actions → VPS phải khác khóa Deploy key VPS → GitHub.

Giữ gate: Fast CI exact PR head → merge → main CI exact merged SHA → pipeline/deploy.sh
→ runtime/health/readiness và provider smoke exact SHA. Thiếu token/secrets thì ghi
BLOCKED/PENDING, không bypass. Kiểm lại branch protection theo gói tài khoản mới.

## Trợ lý quản trị giai đoạn 3 foundation — 1.53.0 / 2026-10-11

Hỗ trợ phát triển dùng được khi AI tắt hoặc không có API key. Deploy bằng pipeline
hiện có; không service/port/dependency mới. Giữ collection AdminAssistantBrief
(owner/TTL 30 ngày) cùng dữ liệu trợ lý khi backup/rollback; rollback không xóa
hồ sơ. Baseline capture không thay chứng nhận release exact-SHA. Live AI hiện
PENDING vì provider quota; không tự Full CI. Xem docs/ADMIN_AI_ASSISTANT.md.

## Trợ lý AI giai đoạn 2 — 1.52.0 / 2026-10-11

Deploy đồng bộ admin-assistant-actions.php/status.php/update-agent.php qua pipeline. Không thêm dependency, service, Docker socket hoặc public port. Giữ Mongo AdminAssistantAction (TTL 30 ngày), history/settings và root-only receipts /www/backup/app-updates/assistant-actions khi backup/rollback. Host restart chỉ TTS cố định, kiểm release/container ID và receipt chống replay. Preview 10 phút, execute cần recent-auth 5 phút và xác nhận admin; unknown không tự chạy lại. Xem [docs/ADMIN_AI_ASSISTANT.md](docs/ADMIN_AI_ASSISTANT.md). Giai đoạn 3 chờ yêu cầu tiếp tục; không tự Full CI.

## Trợ lý AI giai đoạn 1 — 1.51.0 / 2026-10-11

Cấu hình tại /admin?tab=core&coreTab=assistant, mặc định tắt. API key mã hóa bằng TOTP_ENCRYPTION_KEY hiện có; giữ khóa này và Mongo khi chuyển VPS/restore. Không cần Docker socket, service mới hoặc public port. Deploy đồng bộ admin-assistant-status.php và update-agent.php vào forced-command host agent; assistant-status chỉ đọc tên/image/trạng thái 30 container, timeout 6s. Chỉ gửi dữ liệu chẩn đoán đã chọn; OpenAI API cần key/model access/billing. Xem docs/ADMIN_AI_ASSISTANT.md.

## TTS cùng máy ISMD5 — 2026-10-11

Theo yêu cầu chuyển TTS từ VPS2 sang VPS1, dùng Compose riêng tại /opt/ismd5-tts trên VPS1; giữ core 1.50.10 / addon 1.2.1. URL app giữ http://host.docker.internal:18988 nhưng đích là container local bind Docker gateway, thay SSH tunnel. Hướng dẫn tài nguyên, chuyển queue nhất quán và rollback: [docs/TTS_VPS1.md](docs/TTS_VPS1.md). R8/HA giữ PAUSED; không Full CI.

## API Key cho addon và Kokoro 1.1.0 — core 1.50.8, 2026-10-11

Addon gateway dùng chung API Key hash sẵn có, scope addons.invoke; không thêm bảng DB hoặc env. Chỉ mở native externalApi khi addon bật và chủ key cũng bật. Không quota theo key cho đường /api/core/v1/addons, giữ chống quá tải chung. Update Kokoro VPS2 từ ops/kokoro-vi/api.py bằng Docker Compose riêng và nâng AI Voice Studio từ 1.0.0 lên ZIP 1.1.0 qua addon manager; không sửa package immutable. Rollback doc + smoke: [docs/ADDON_EXTERNAL_API.md](docs/ADDON_EXTERNAL_API.md). Không Full CI; giữ R8.

## Kokoro-Vietnamese / AI Voice Studio — core 1.50.7, 2026-10-11

TTS chạy riêng bằng Docker trên VPS2 (CPU/ONNX, private loopback 8888). Khi cài addon AI Voice Studio, cấu hình KOKORO_VI_URL/KOKORO_VI_TOKEN trong .env của ISMD5, dùng SSH tunnel từ VPS1; giữ token, model cache và known_hosts khi chuyển máy. Xem [docs/KOKORO_TTS_VPS2.md](docs/KOKORO_TTS_VPS2.md) về cài mới, rollback, private bridge và smoke. Không công khai API 8888. Chưa bật addon production khi chưa đủ Fast CI, bridge/health và exact-SHA. Không chạy Full CI, R8 không liên quan.

## Thông báo template / dịch tự động — core 1.50.3, 2026-10-10

Không thêm dependency/env/service/volume hoặc schema migration. Dùng Config private, credential encryption hiện có, locales/runtime và CoreJob. Giữ TOTP_ENCRYPTION_KEY/locale runtime khi backup hoặc chuyển VPS. Cấu hình Google Cloud API key và MyMemory email/provider tại Quản lý ngôn ngữ → Dịch tự động; auto mặc định dùng MyMemory nếu chưa có Google key. Quota pause tiếp tục sau 24 giờ; không backfill các ngôn ngữ cũ khi deploy. Template chỉ dành admin tin cậy, context/process giới hạn và iframe allow-scripts; không hạ CSP. [Hướng dẫn và giới hạn](docs/ANNOUNCEMENT_TEMPLATE_I18N.md). Deploy exact-SHA/health/readiness/provider smoke theo pipeline; không tự Full CI.

## Trình soạn thông báo — core 1.50.2, 2026-10-10

Không thêm env/service/volume/dependency hoặc migration. Giữ Config/Notification hiện có. Chỉnh chữ thông báo chung giữ thời gian ẩn của khách; reshow/bật lại đổi version, client nhận ở lần tải cấu hình kế tiếp. API gửi cũ mặc định messages; system dùng preferences hệ thống và tên/logo website. Xem [docs/NOTIFICATION_COMPOSER.md](docs/NOTIFICATION_COMPOSER.md). Deploy exact-SHA/health/readiness/provider smoke theo pipeline; không tự chạy Full CI.

## R8 LB-B staging — 2026-10-10, baseline core 1.50.0

[LB_B_MULTI_VPS.md](docs/LB_B_MULTI_VPS.md) documents the separate two-VPS profile, verified NFS writable paths, SSH-only database/app forwards, exact per-daemon image selection and test cleanup. Optional node dockerHost/envFile/composeFile belong to the fixed host manifest; Admin inventory does not provision them. Keep production Compose/data/manifest unchanged until its own rollout is requested and exact-SHA gates pass. Two app nodes do not provide HA for the shared Mongo/Redis/NFS/proxy. Full CI remains explicit-request only.

## OSINT workers — 1.50.0, 2026-10-10

Optional OSINT CLI containers are deployed separately from core, with no public ports or Docker socket. See [docs/OSINT_ADDONS.md](docs/OSINT_ADDONS.md) for key/network/resource configuration and Epieos API limitations. Preserve the worker key when moving VPS; addon encrypted credentials still need the core TOTP_ENCRYPTION_KEY. Workers and the four upstream tools have their own licenses; source URLs/version pins are in ops/osint/Dockerfile.*.

# Cài đặt và chuyển ISMD5 sang VPS mới

## R8 LB-A — core 1.48.0

Dùng [LB_A_ROLLING_DEPLOYMENT.md](docs/LB_A_ROLLING_DEPLOYMENT.md) cho profile riêng, proxy trust, admission, drain, immutable images và rollback. Production hiện vẫn một node và pipeline deploy.sh hiện có; không trộn staging compose với production hoặc tự chuyển dữ liệu/volume. TRUST_PROXY mặc định 1 giữ topology một proxy; LB-A cần CIDR gateway thực. Readiness addon có thể chặn node thiếu/busy/stale; kiểm ready và SHA sau deploy. Full CI vẫn owner-request only.


## Full CI chỉ theo yêu cầu — 2026-10-09

Quyết định mới của chủ repository thay thế quy tắc Full CI tuần/labeled PR/thay đổi lớn trước đây: chỉ dispatch khi có yêu cầu rõ hoặc thao tác bấm nút của chủ repository. Fast CI, test liên quan và deploy checks vẫn giữ. Lịch sử R4/R5 ghi nhận kiểm thử đã thực hiện theo quy tắc cũ, không phải chỉ dẫn để tự chạy lại.

## Phát triển và kiểm thử tại VPS — 2026-10-09, core 1.45.0

Mặc định dùng branch/worktree riêng trên VPS để sửa và chạy test trước khi commit/push lên GitHub. Test phải có container/database/volume/khóa riêng, cổng loopback; không mount writable dữ liệu production. Kiểm tài nguyên, chạy tuần tự và không chạy test nặng cùng build/deploy. VPS hiện tại khoảng 2 GB RAM: Full CI chỉ chạy khi chủ repository yêu cầu rõ, kể cả khi local không đủ tài nguyên theo [CI_POLICY.md](docs/CI_POLICY.md).

Chỉ deploy source đã lưu Git và qua CI bắt buộc bằng pipeline/deploy.sh hiện có; local PASS không bypass gate SHA. Không sửa thử tại `/www/wwwroot/quangit.pro`. Quy trình đầy đủ được lưu trong `AGENTS.md`; không cần env/volume/key production mới hoặc cài self-hosted runner.

## R5 browser/CSP — core 1.45.0, 2026-10-08

Deploy đầy đủ source và assets mới `public/js/profile-*.js`; không chép riêng template Hồ sơ. Không cần env/volume/key mới. Giữ CSP_MODE=enforce và CSP_PUBLIC_REPORT_ONLY=on: profile/admin/auth chặt, public/share/addon vẫn đo candidate trước khi enforce thêm. X-Requested-Page qua proxy cần giữ X-App-CSP-Scope để frontend tải document mới khi đổi nhóm CSP; không strip header này. R5 đã chạy Full CI theo quy tắc cũ; từ 2026-10-09 Full CI chỉ chạy khi chủ repository yêu cầu rõ; mỗi deploy kiểm health/readiness/SHA và provider smoke hiện có. Chi tiết phạm vi/test: [END_TO_END_QUALITY.md](docs/END_TO_END_QUALITY.md).

## R4 observability — đối chiếu core 1.44.0, 2026-10-08

Compose thêm CLUSTER_EXPECTED_NODES (mặc định 1, 1..64) và CLUSTER_NODE_LABEL (không chứa bí mật). Giữ một node production hiện tại; chỉ đặt 2 khi rollout R8 có gate. Mongo tạo ba collection ClusterCapacityNode/Sample/Coordinator với unique instance/bucket và TTL 24 giờ/30 ngày cho node/history; không drop/change index lịch sử cũ. Xem [CLUSTER_OBSERVABILITY.md](docs/CLUSTER_OBSERVABILITY.md) về heartbeat, histogram, budget và outage/resync.


## Frontend i18n — core 1.43.0

Bản dịch JS frontend lấy từ từ điển được quản lý tại locales/runtime; giữ volume này khi deploy/chuyển VPS. Không cần token hoặc biến môi trường mới. Sau lưu tại Quản lý ngôn ngữ, mở lại trang hoặc tải lại để áp dụng lên các thành phần đang mở; nội dung mới dựng dùng dictionary được refresh. Hướng dẫn: [FRONTEND_I18N.md](docs/FRONTEND_I18N.md).


## Nút Full CI trong quản trị — core 1.42.2

Hướng dẫn cấu hình token và sử dụng nút: [CAUHINHFULLCI.MD](docs/CAUHINHFULLCI.MD).

Khi Full CI FAIL, thẻ CI hiển thị job và bước thất bại, lý do thất bại/hết thời gian/hủy và link log của job. Chi tiết gắn đúng lượt chạy và lần chạy lại (attempt), không mượn lỗi cũ. Nếu GitHub chưa trả được bước lỗi, giữ kết quả FAIL và hướng dẫn mở log. Nội dung exception và stack trace đầy đủ xem trong log GitHub; không tải raw log vào ứng dụng.

Hệ thống nâng cao → Quản lý cập nhật → Chạy Full CI kiểm SHA đang chạy, không deploy. Cần updater SSH theo phần 7 và GitHub App hoặc token của host cấp cho repo đã chọn, quyền Actions đọc/ghi (Contents đọc để updater kiểm version). Dùng trình soạn thảo lưu token tại /www/server/app-update/github-token, chmod 600; không nhập token vào shell history, Git hoặc .env của container. Nếu đang dùng UPDATE_GITHUB_TOKEN_FILE, giữ đường dẫn đó trong môi trường host forced-command.

Thiếu token thì nút báo chưa cấu hình; link Mở GitHub Actions vẫn dùng được khi đăng nhập GitHub. Chỉ token Actions đọc không đủ để dispatch. Trạng thái Requested/Unknown/Skipped không phải PASS; chứng nhận release phải qua recorder xác minh đúng SHA. deploy.sh đồng bộ system-ci.php và verify-release-evidence.php vào host runtime; không mount Docker socket hoặc GitHub token vào app. Trạng thái tự đẩy qua Socket.IO khi CI đang chạy và trang đang mở; có nút cập nhật thủ công.

## CI cadence — 2026-10-09

- Mỗi thay đổi: test liên quan và Fast CI trên commit mới nhất trước merge.
- Mỗi deploy: health/readiness, kiểm đúng runtime SHA và smoke provider hiện có.
- Full CI chỉ chạy khi chủ repository yêu cầu rõ “chạy Full CI” hoặc “test toàn bộ”, hoặc chủ động bấm Chạy Full CI/Run workflow. Không tự chạy theo lịch, PR, nhãn, deploy hoặc độ lớn/rủi ro thay đổi. “Tiếp tục”, “triển khai”, “test liên quan” không phải yêu cầu Full CI.
- Chỉ gắn nhãn full-ci-required khi chủ repository yêu cầu Full CI trước merge. Nhãn chỉ chặn merge chờ kết quả, không dispatch workflow. Dispatch trên main với sha=head đầy đủ và production=false; kiểm completed/success cho đúng SHA đã checkout. Nếu yêu cầu mới đến sau Fast CI, agent kiểm kết quả rồi merge bằng công cụ hiện có; callback manual không tự merge. Không coi skipped là PASS.
- Full CI pre-merge kiểm source trên môi trường riêng, không ghi certification cho SHA chưa deploy.
- Full CI thủ công trên main: SHA đầy đủ hoặc để trống lấy main hiện tại; production=true kiểm browser production và ghi evidence. SHA chưa deploy dùng production=false.
- Deploy thường không gọi Full CI. Health/readiness có thể PASS khi certification awaiting_evidence; không mượn evidence SHA cũ. Không có lịch Full CI tự động.


Đây là hướng dẫn cài **hệ thống lõi ISMD5** từ repository đã chọn. Có thể dùng bộ cài Standalone đã ký để cài độc lập mà không cần kết nối GitHub App. Addon được cài riêng sau khi hệ thống hoạt động.

**Đối chiếu R3 recovery operations và CI cadence:** 2026-10-08, core **1.42.2** (các bước nền giữ cấu hình Node/Mongo/Redis hiện có). Cấu hình chuẩn: Node.js 22 trong Docker, MongoDB 8, Redis 8, Docker Compose v2 và Nginx/aaPanel phía trước ứng dụng.

> Nếu chuyển hệ thống đang chạy, đọc [phần chuyển VPS](#8-chuyển-hệ-thống-đang-chạy-sang-vps-mới) trước. Giữ dữ liệu và khóa cũ; không tạo tài khoản admin hoặc khóa mã hóa mới trên VPS đích.

- **Cài mới:** làm phần 1–6, sau đó kiểm tra phần 9.
- **Chuyển VPS:** làm phần 8; chuẩn bị Docker/Git/HTTPS theo phần 2, 3 và 6.1.
- **Cập nhật sau này:** dùng phần 7; phục hồi/rollback ở phần 10.

## R0: cập nhật ownership của tác vụ nền

Không có env/key mới. Lease 120 giây, heartbeat 20 giây; đồng bộ đồng hồ host. Migration chỉ thêm index, không reset công việc đang chạy. Giữ graceful SIGTERM/Compose stop grace hiện có. SystemTask và OperationLock là trạng thái thực thi hiện tại, giữ ngoài backup/restore; CoreJob vẫn được sao lưu.

Trước rollback source cũ, dừng/drain worker và kiểm job đang chạy; không chạy mixed-version nhiều node vì source cũ còn global startup reset. R0 chưa tự bật load balancing. Xem [ASYNC_OWNERSHIP.md](docs/ASYNC_OWNERSHIP.md).

## Cài từ mã nguồn bằng một lệnh

Sau khi clone repository hoặc giải nén **Download ZIP** từ GitHub, mở thư mục chứa `install.sh` trên VPS Ubuntu 22.04/24.04 x86_64 có AVX và chạy:

```bash
sudo bash install.sh
```

Bộ cài dùng Docker, Buildx và Compose có sẵn hoặc cài chúng từ kho Docker chính thức. Nó tạo `.env` và khóa riêng cho lần cài đầu, build ứng dụng từ lockfile, khởi chạy MongoDB và Redis nội bộ rồi xác minh Redis, health và readiness. Node.js, Chromium, PHP và các phụ thuộc ứng dụng nằm trong image. Nếu tài khoản đã có quyền Docker và đủ công cụ, chạy `bash install.sh` trực tiếp. Bộ cài cần Docker Compose từ 2.24.4.

- **Thiết lập từ xa.** App mặc định ở `127.0.0.1:3000`. Từ máy cá nhân, chạy `ssh -L 3000:127.0.0.1:3000 user@vps` rồi mở `http://localhost:3000/setup` để tạo tài khoản quản trị đầu tiên. Đổi cổng bằng `--port 3100` khi cài mới và dùng cổng tương ứng cho đường hầm.
- **Tên miền.** Với reverse proxy HTTPS đã cấu hình, chạy `sudo bash install.sh --url https://app.example.com` và trỏ upstream tới cổng loopback. Phần 6 hướng dẫn thiết lập reverse proxy và HTTPS.
- **Lệnh Docker Compose.** Cấu hình cổng của bộ cài nằm trong `ops/source-install/compose.yml`. Khi chạy lệnh Compose thủ công, dùng `docker compose -f docker-compose.yml -f ops/source-install/compose.yml` để lấy đúng cấu hình, kể cả với bản cài đã tạo trước đây.
- **Chạy lại.** Giữ thư mục cài và tệp `.env` hiện tại để dùng đúng khóa và volume. Sau khi sửa lỗi tải gói hoặc cổng bận, chạy lại cùng lệnh để tiếp tục với image đã build. Cài từ Git ghi commit vào image. Với ZIP nguồn, release identity mặc định là `unknown`.

Quy trình này dành cho bản cài mới từ source. Với VPS đang chuyển dữ liệu, dùng phần 8. Với các cụm production đã triển khai qua CI, dùng quy trình cập nhật ở phần 7.

## 1. Cần chuẩn bị

| Hạng mục | Chuẩn bị |
| --- | --- |
| VPS | Khuyến nghị Ubuntu 24.04 LTS hoặc 22.04 LTS, x86_64 có AVX đáp ứng yêu cầu MongoDB 8, 2 vCPU, RAM 4 GB, SSD 30 GB trở lên. Đây là mức khởi điểm, tăng theo dữ liệu/lưu lượng; cần thêm dung lượng để giữ backup và build image. |
| Quyền máy chủ | SSH bằng root hoặc tài khoản sudo; biết cổng SSH thực tế. |
| Tên miền | Ví dụ `quangit.pro`, quyền chỉnh DNS và cấp chứng chỉ HTTPS. |
| GitHub | Quyền đọc repo được chọn. Với repo private, xác thực Git bằng khóa triển khai hoặc cơ chế được cấp quyền. Quyền quản lý Actions secrets nếu bật triển khai tự động. |
| Email | SMTP và địa chỉ gửi nếu dùng xác minh email, quên mật khẩu hoặc mã phê duyệt đăng nhập. |
| Khi chuyển VPS | Backup MongoDB, các volume file, `.env` cũ, commit đang chạy và phương án quay lại VPS cũ. |

Các lệnh bên dưới chạy trong **Bash với quyền root**; dùng `sudo -i` nếu đăng nhập bằng tài khoản sudo. Thay tên miền/IP/email minh họa bằng thông tin thật.

Kiểm tra đồng bộ thời gian bằng `timedatectl status`; 2FA/TOTP và lịch cron cần đồng hồ máy chủ đúng.

Giữ đường dẫn ứng dụng **`/www/wwwroot/quangit.pro`**, kể cả khi dùng tên miền khác: `deploy.sh`, `scripts/update-agent.php` và workflow GitHub đang dùng đường dẫn này cố định. Nếu đổi đường dẫn, phải sửa đồng bộ ba nơi đó và tài liệu này.

Chỉ mở ra Internet cổng HTTP 80, HTTPS 443 và cổng SSH cần dùng. Nếu dùng aaPanel, giới hạn cổng quản trị theo IP của bạn. Compose đã giới hạn app ở `127.0.0.1:3000` và không công khai MongoDB hoặc Redis; giữ nguyên cấu hình này.

## 2. Cài Docker trên Ubuntu

Nếu VPS đã có Docker Engine và plugin `docker compose`, kiểm tra phiên bản rồi bỏ qua bước cài. Nếu dùng aaPanel, dùng Docker có sẵn hoặc cài Engine bên dưới; không cài thêm Nginx hệ thống cạnh Nginx của aaPanel.

```bash
apt-get update
apt-get install -y ca-certificates curl git openssh-client openssl python3 nano util-linux

install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc

cat > /etc/apt/sources.list.d/docker.sources <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: $(. /etc/os-release && echo "$VERSION_CODENAME")
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF

apt-get update
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
systemctl enable --now docker
docker version
docker compose version
```

Đây là quy trình cho **Ubuntu mới**. Nếu có gói Docker cũ/xung đột hoặc dùng hệ điều hành khác, theo [hướng dẫn Docker chính thức](https://docs.docker.com/engine/install/ubuntu/). Không cần cài Node.js, npm, MongoDB hoặc PM2 trực tiếp trên VPS.

## 3. Lấy mã nguồn từ GitHub

Repository riêng tư cần xác thực. Cách đề xuất: tạo **Deploy key chỉ đọc**, riêng cho VPS này.

```bash
install -d -m 0700 /root/.ssh
ssh-keygen -t ed25519 -C "ismd5-vps-github" -f /root/.ssh/ismd5_github -N ""
cat /root/.ssh/ismd5_github.pub
```

Chạy bước tạo khóa một lần; nếu file đã tồn tại, kiểm tra và dùng khóa hiện có thay vì ghi đè. Thêm **khóa công khai** vừa in vào GitHub → repository → **Settings → Deploy keys → Add deploy key**, không chọn quyền ghi.

Mở `nano /root/.ssh/config`, thêm cấu hình SSH sau và giữ các cấu hình khác nếu đã có:

```sshconfig
Host github-ismd5
    HostName github.com
    User git
    IdentityFile /root/.ssh/ismd5_github
    IdentitiesOnly yes
```

```bash
chmod 600 /root/.ssh/config
ssh -T git@github-ismd5
```

Lần đầu kết nối, đối chiếu fingerprint với [khóa SSH GitHub chính thức](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/githubs-ssh-key-fingerprints). Thông báo “successfully authenticated, but GitHub does not provide shell access” là thành công; lệnh này có thể trả mã thoát 1.

```bash
install -d -m 0755 /www/wwwroot
# GITHUB_REPOSITORY là tên đầy đủ do GitHub trả về khi chọn repo.
git clone "git@github-ismd5:${GITHUB_REPOSITORY:?Chưa chọn repository}.git" /www/wwwroot/quangit.pro
cd /www/wwwroot/quangit.pro
git switch main
git rev-parse HEAD
```

Chọn commit/tag của thay đổi đã qua CI. Git là nguồn mã chuẩn; không dùng ZIP cũ để thay cho mã hiện tại.

## 4. Tạo cấu hình cho cài mới

**Chỉ làm phần này khi cài mới.** Chuyển VPS thì dùng `.env` của máy cũ theo phần 8.

```bash
cd /www/wwwroot/quangit.pro
umask 077
cp .env.example .env
chmod 600 .env

python3 - <<'PY'
from pathlib import Path
import secrets

path = Path(".env")
content = path.read_text()
content = content.replace("replace-with-a-long-random-secret", secrets.token_hex(48))
content = content.replace("replace-with-64-hex-characters", secrets.token_hex(32))
content = content.replace(
    "UPDATE_SSH_KEY_PATH=/www/server/app-update/id_ed25519",
    "UPDATE_SSH_KEY_PATH=/www/server/app-update/disabled_key",
)
path.write_text(content)
path.chmod(0o600)
PY

nano .env
```

Các giá trị phải đúng:

| Biến | Giá trị/cách dùng |
| --- | --- |
| `MONGO_URI` | Giữ `mongodb://mongodb:27017/app` khi dùng MongoDB trong Compose. `mongodb` là tên service, không dùng `localhost` trong container app. |
| `APP_NAME` | Tên hệ thống, ví dụ `ISMD5`. |
| `APP_URL` | URL HTTPS chính xác sẽ truy cập, ví dụ `https://quangit.pro`; không thêm đường dẫn. Origin này dùng cho passkey và liên kết hệ thống. |
| `JWT_SECRET` | Khóa ngẫu nhiên riêng của hệ thống, tối thiểu 32 ký tự; đoạn Python đã sinh 48 byte dưới dạng hex. |
| `TOTP_ENCRYPTION_KEY` | Đúng 64 ký tự hex (32 byte); đoạn Python đã sinh. Lưu bản sao an toàn cùng backup. |
| `CACHE_DRIVER` | Production Compose mặc định `redis`. Có thể đặt `memory` để tạm chạy một instance không dùng Redis. |
| `REDIS_COMMAND_TIMEOUT_MS` | Core 1.67: deadline mỗi lệnh cache Redis, mặc định 1500ms, hợp lệ 100–10000ms. Timeout bỏ kết nối, fallback L1; phục hồi phải resync L1 trước khi Redis báo ready. Không cần đổi cấu hình sẵn có. |
| `REDIS_URL` | Giữ `redis://redis:6379` khi dùng Redis trong Compose. Không dùng `localhost` trong container app. |
| `REDIS_PREFIX` | Prefix key Redis; mặc định `app`. Nhiều deployment dùng chung Redis phải dùng prefix khác nhau. |
| `MODULE_AUTO_RECOVERY_ENABLED` | Mặc định `true`. Chỉ cho phép các Repair Tool low-risk, non-destructive và `autoSafe` chạy tự động; đặt `false` để tắt toàn bộ automatic repair. |
| `UPDATE_SSH_KEY_PATH` | Khi chưa bật cập nhật trong Admin, dùng `/www/server/app-update/disabled_key` theo bước dưới. |
| `UPDATE_SSH_FINGERPRINT` | Để trống khi chưa bật updater nội bộ. |

Các biến Telegram, TMProxy, Pusher để trống nếu chưa dùng. SMTP nên cấu hình trong **Admin → Website → SMTP**: Compose hiện không chuyển các biến `SMTP_*` từ `.env` vào app.

### File mount cho updater khi chưa bật

Compose luôn mount `UPDATE_SSH_KEY_PATH` vào container. Trên VPS mới, cần tạo **file thường** cho đường dẫn đó, tránh Docker tạo nhầm một thư mục.

```bash
install -d -m 0755 /www/server/app-update
install -m 0644 /dev/null /www/server/app-update/disabled_key
docker compose config --quiet
```

File này rỗng, không phải khóa SSH. Hệ thống lõi vẫn chạy; nút cập nhật trong Admin chỉ hoạt động sau khi cấu hình phần 7.2.

Cấu hình tích hợp Google Search Console tại [Trung tâm cấu hình Admin](docs/ADMIN_ROADMAP_COMPLETION.md). Docker dùng cấu hình đã mã hóa trong MongoDB. Cài đặt native có thể cấp hai biến tiến trình mô tả trong hướng dẫn.

Không commit `.env` hay khóa riêng vào GitHub. Không đổi `TOTP_ENCRYPTION_KEY` tùy ý khi đã có dữ liệu: khóa này dùng cho 2FA và các bí mật được mã hóa bằng cơ chế chung của hệ thống.

## 5. Kiểm tra và khởi động ứng dụng

### 5.1. Chạy kiểm tra phát hành trên đầy đủ mã nguồn

CI của thay đổi phải thành công trước khi triển khai. Khi cài thủ công, chạy thêm `release:check` bằng Node.js 22 trong container tạm, không cần cài Node trên host:

```bash
cd /www/wwwroot/quangit.pro
docker run --rm \
  --mount "type=bind,src=$(pwd),dst=/workspace" \
  --workdir /workspace \
  --env NODE_ENV=test \
  --env MONGO_URI=mongodb://127.0.0.1:27017/ismd5_release_check \
  --env JWT_SECRET="$(openssl rand -hex 48)" \
  --env TOTP_ENCRYPTION_KEY="$(openssl rand -hex 32)" \
  --env APP_NAME="ISMD5 release check" \
  --env APP_URL=http://localhost:3000 \
  node:22 sh -ec 'npm ci --ignore-scripts && npm run release:check'
```

Khóa trong lệnh này chỉ dùng cho kiểm tra, không thay khóa production. `release:check` gồm static/format/unit/E2E và kiểm tra phát hành. Workflow **Full CI** còn chạy integration với MongoDB riêng và kiểm thử trình duyệt/passkey bằng Chromium; không chạy các bộ đó trên database production.

Image production loại `test/` và `docs/` theo `.dockerignore`, vì vậy không dùng `docker compose exec app npm run release:check` thay cho kiểm tra trên source đầy đủ. Dừng triển khai nếu kiểm tra thất bại.

### 5.2. Build và chạy

```bash
docker compose build --pull
docker compose up -d app
docker compose ps -a
docker compose logs --tail=100 app mongodb redis
docker compose exec -T redis redis-cli ping
curl -fsS http://127.0.0.1:3000/api/system/health
curl -fsS http://127.0.0.1:3000/api/system/ready
```

Chờ MongoDB, Redis và app báo `healthy`; `redis-cli ping` phải trả `PONG`. Nếu Redis tạm mất kết nối, Core Cache tự fallback về memory và Module Registry báo degraded, nhưng cần sửa Redis để lấy lại đồng bộ cache nhiều instance. Service `addon-permissions` chạy một lần để tạo thư mục/sửa quyền ghi volume; trạng thái `Exited (0)` của service này là bình thường và không cài addon nào.

Hai endpoint phải trả HTTP 200. Trước khi có admin, trang chính chuyển tới `/setup` là bình thường. Cài mới dùng `docker compose up`; `deploy.sh` có thể thoát “Already up to date” khi commit chưa đổi, nên không dùng nó thay bước khởi động đầu tiên.

## 6. Cấu hình tên miền, HTTPS và admin đầu tiên

### 6.1. DNS và Nginx

- Trỏ bản ghi A tới IP VPS; chỉ giữ AAAA nếu IPv6 cũng trỏ đúng VPS.
- Reverse proxy tới `http://127.0.0.1:3000`, giữ Host, forwarded headers và WebSocket upgrade cho Socket.IO.
- Cấu hình hiện tại tin đúng một lớp reverse proxy (Nginx); nếu thêm CDN/proxy khác, phải đối chiếu lại chuỗi proxy/IP client.
- **Giới hạn truy cập theo IP của bạn cho tới khi tạo xong admin đầu tiên**, vì `/setup` trên database rỗng cho phép tạo chủ hệ thống.

**Nếu dùng aaPanel:** tạo website cho tên miền, cấp SSL và bật chuyển HTTP sang HTTPS. Thêm reverse proxy theo [mẫu Nginx](deploy/nginx.ismd5.conf.example) vào vhost aaPanel. Thêm `client_max_body_size 20m;` ở cấp `server` nếu cần tải nội dung ảnh; thêm tạm `allow IP_CUA_BAN; deny all;` trong location proxy. Kiểm tra và reload Nginx bằng aaPanel.

**Nếu dùng Nginx độc lập trên Ubuntu:** bỏ qua phần này khi đã dùng Nginx aaPanel.

```bash
apt-get install -y nginx certbot python3-certbot-nginx
nano /etc/nginx/sites-available/ismd5
```

Mẫu HTTP ban đầu; thay tên miền và `203.0.113.20` bằng IP công khai của máy bạn đang dùng để truy cập:

```nginx
server {
    listen 80;
    server_name quangit.pro;
    client_max_body_size 20m;

    location / {
        allow 203.0.113.20;
        deny all;
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 60s;
        proxy_send_timeout 60s;
    }
}
```

```bash
ln -s /etc/nginx/sites-available/ismd5 /etc/nginx/sites-enabled/ismd5
nginx -t
systemctl reload nginx
certbot --nginx -d quangit.pro --redirect
certbot renew --dry-run
```

Nhập email nhận thông báo chứng chỉ khi Certbot hỏi. Kiểm tra cơ chế gia hạn SSL của aaPanel/Certbot. Cổng 80 phải nhận được challenge cấp SSL khi dùng HTTP-01.

### 6.2. Khởi tạo tài khoản và cấu hình lõi

1. Mở `https://quangit.pro/setup` từ IP được phép.
2. Nhập họ tên, username từ 3 ký tự, email và mật khẩu từ **12 ký tự**; điền mô tả/từ khóa nếu cần.
3. Hoàn tất cài đặt và đăng nhập admin. Không có tài khoản/mật khẩu admin mặc định.
4. Trong **Admin → Website**, kiểm tra tên website, cấu hình SMTP, gửi email thử. Chỉ bật bắt buộc xác minh email sau khi SMTP hoạt động.
5. Bật 2FA trong Hồ sơ → Bảo mật, lưu mã khôi phục. Thêm passkey theo [hướng dẫn passkey](docs/PASSKEYS.md).
6. Tạo thử backup trong Admin và kiểm tra bản backup có thể khôi phục.
7. Xóa hai dòng `allow`/`deny all` tạm khỏi location proxy, kiểm tra và reload Nginx để mở truy cập.

Passkey cần HTTPS và `APP_URL` đúng origin (scheme/host/port). HTTPS qua Nginx vào app HTTP nội bộ là cấu hình bình thường. Không đăng nhập production trực tiếp bằng IP hoặc HTTP.

## 7. Cập nhật hệ thống sau khi cài

### 7.1. GitHub Actions triển khai tự động

Workflow [CI](.github/workflows/ci.yml) chạy kiểm tra nhanh: PR kiểm tra cú pháp/static và unit test liên quan tới file thay đổi; commit trên `main` chạy `check:deploy` và static. CI của commit mới nhất trong PR phải thành công trước khi merge. Workflow [Auto Merge](.github/workflows/auto-merge.yml) tự merge PR ứng dụng đủ điều kiện; thay đổi hạ tầng CI/deploy cần được merge qua quy trình quản trị repository.

Workflow [Deploy Production](.github/workflows/deploy.yml) đợi CI nhanh trên commit vừa push vào `main` thành công, triển khai đúng SHA và bỏ qua lượt chạy cũ nếu `main` đã tiến thêm. Trên VPS, script chạy `npm run check:deploy`, sau đó kiểm tra MongoDB, health và readiness; khi khởi động/health lỗi, script thử rollback code/app.

Sau deploy giữ health/readiness và runtime/provider checks. Full CI chạy theo [CI_POLICY.md](docs/CI_POLICY.md): chỉ khi chủ repository yêu cầu rõ hoặc chủ động bấm nút chạy. GitHub → Actions → Full CI → Run workflow nhận SHA cụ thể (để trống lấy main); production=true kiểm browser production và ghi certification, production=false dành cho SHA chưa deploy. Full CI lỗi không tự rollback VPS.

Trong GitHub → repository → **Settings → Secrets and variables → Actions**, cấu hình:

| Secret | Nội dung |
| --- | --- |
| `SERVER_HOST` | IP/hostname SSH của VPS đang phục vụ production. |
| `SERVER_USER` | Tài khoản SSH có quyền chạy Git và Docker tại đường dẫn ứng dụng; quy trình này dùng root. |
| `SERVER_SSH_KEY` | Nội dung khóa riêng dùng cho kết nối **GitHub Actions → VPS**. Khóa công khai tương ứng phải có trong `authorized_keys` của tài khoản trên VPS. |
| `SERVER_PORT` | Cổng SSH thực tế, ví dụ `22`. |

Dùng khóa riêng dành cho triển khai, khác khóa **VPS → GitHub** ở phần 3 và khóa updater nội bộ ở phần 7.2. Tạo khóa bằng `ssh-keygen` ở vị trí quản trị an toàn, thêm khóa công khai vào VPS, nhập khóa riêng trực tiếp vào Actions secret; không lưu trong source/`.env`. Khóa triển khai cần chạy được script shell, Git và Docker nên không dùng khóa forced-command của updater.

VPS phải đọc được repository bằng khóa phần 3. Runner GitHub phải kết nối được cổng SSH; điều chỉnh firewall/allowlist nếu cần. Workflow không thực hiện các bước cài Docker, khởi tạo `.env`, khôi phục dữ liệu hoặc cấp SSL.

Khi chuyển VPS, chỉ đổi `SERVER_HOST`/user/port/key sang máy mới sau khi máy mới đã được kiểm tra. Tránh hợp nhất code trong lúc đang sao lưu/chuyển máy để workflow không khởi động lại app cũ.

### 7.2. Bật cập nhật/rollback ngay trong Admin (tùy chọn)

Bỏ qua nếu chỉ cập nhật qua GitHub Actions hoặc SSH. Tính năng lõi này cần PHP CLI trên **host**, SSH từ container tới host và một khóa riêng bị giới hạn lệnh.

Các bước dưới dành cho VPS mới chưa có updater:

```bash
apt-get install -y php-cli openssh-server
systemctl enable --now ssh
install -d -m 0755 /www/server/app-update
install -d -m 0700 /www/backup/app-updates
install -m 0600 scripts/update-notes.php /www/server/app-update/update-notes.php
install -m 0600 scripts/update-agent.php /www/server/app-update/update-agent.php
install -m 0600 scripts/verify-release-ci.php /www/server/app-update/verify-release-ci.php
for helper in vps-host-common.php vps-primary-state.php vps-primary-agent.php; do
  install -m 0600 "scripts/$helper" "/www/server/app-update/$helper"
done
install -m 0600 deploy/Dockerfile.fleet-storage /www/server/app-update/fleet-storage.Dockerfile
install -m 0700 deploy.sh /www/server/app-update/deploy.sh

ssh-keygen -t ed25519 -C "ismd5-internal-updater" \
  -f /www/server/app-update/id_ed25519 -N ""

install -d -m 0700 /root/.ssh
touch /root/.ssh/authorized_keys
chmod 600 /root/.ssh/authorized_keys
printf 'restrict,command="/usr/bin/php /www/server/app-update/update-agent.php" ' \
  >> /root/.ssh/authorized_keys
cat /www/server/app-update/id_ed25519.pub >> /root/.ssh/authorized_keys

# Container app chạy bằng user node, UID/GID 1000 trong image hiện tại.
chown 1000:1000 /www/server/app-update/id_ed25519
chmod 0400 /www/server/app-update/id_ed25519

ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub -E sha256
```

Cập nhật/rollback thủ công còn cần kiểm tra workflow **CI** (`ci.yml`, hiện là kiểm tra nhanh) cho đúng commit trong repository đã chọn. Ưu tiên GitHub App. Nếu dùng kết nối cũ trên host thì cấp token cho chính repository này với quyền **Actions: read** và **Contents: read**; lưu bằng trình soạn thảo vào `/www/server/app-update/github-token`, rồi `chmod 600 /www/server/app-update/github-token`. Token nằm trên host, không mount vào container app, không đưa vào `.env`, shell history hoặc Git. Giữ token còn hiệu lực; agent chặn cập nhật nếu thiếu token, GitHub không truy cập được hoặc CI chưa pass. GitHub Actions tự động truyền SHA đã được xác nhận nên không cần token host này. Có thể đổi đường dẫn bằng `UPDATE_GITHUB_TOKEN_FILE` trong môi trường **host agent**.

Không tạo lại/ghi đè khóa nếu đã có updater. Nếu PHP ở đường dẫn khác `/usr/bin/php`, sửa đường dẫn forced-command cho đúng.

Khi cài kênh quan sát CI qua GitHub App, chờ pipeline Production cài broker và bộ cài SSH của đúng commit vào `/www/server/app-update`. Thêm `setup-ci-observer-ssh.py ensure` vào quy trình provisioning sau khi có SSH quản trị đã xác thực cho hai máy. Bước này tạo và cài khóa scheduler nếu thiếu, kiểm tra kết nối rồi lưu cấu hình. Thêm `--https-domain lab.quangit.pro` khi dùng virtual host HTTPS hiện có để nhận webhook. Xem [hướng dẫn observer](docs/CI_OBSERVER_BROKER.md) để cấu hình địa chỉ nội bộ, đóng gói theo source SHA, giữ snapshot SQLite nhất quán và chuyển hoặc khôi phục drop-in systemd.

Sửa `.env`:

```dotenv
UPDATE_SSH_HOST=host.docker.internal
UPDATE_SSH_PORT=22
UPDATE_SSH_USER=root
UPDATE_SSH_KEY_PATH=/www/server/app-update/id_ed25519
UPDATE_SSH_FINGERPRINT=SHA256:THAY_BANG_FINGERPRINT_HOST_MOI
```

`UPDATE_SSH_FINGERPRINT` là trường `SHA256:...` của **khóa host SSH** ở lệnh trên, không phải fingerprint của khóa client updater. Điều chỉnh cổng SSH nếu khác 22. Host phải cho phép tài khoản này đăng nhập bằng public key và Docker bridge phải truy cập được SSH; chỉ mở cho subnet Docker cần dùng nếu firewall đang chặn.

```bash
docker compose config --quiet
docker compose up -d app
```

Mở **Admin → Hệ thống → Cập nhật** và thử **Kiểm tra cập nhật**. Agent chỉ nhận `check`, `status`, `history`, `deploy` và `rollback <commit SHA>`; giữ nguyên hạn chế forced-command. Kết quả kiểm tra có trạng thái CI của commit đích; nút triển khai bị vô hiệu hóa nếu CI chưa pass. Không mount Docker socket hoặc khóa SSH quản trị chung vào app.

### 7.3. Cập nhật thủ công qua SSH

1. Tạo backup v2 và tải một bản ra ngoài VPS; sao lưu file/volume liên quan nếu thay đổi cần chúng.
2. Bật bảo trì tại **Admin → Website → Cơ bản**; ghi lại commit đang chạy.
3. Xác nhận thay đổi mục tiêu đã qua CI đầy đủ. Nếu kiểm tra thủ công, dùng checkout/worktree riêng và lệnh phần 5.1; không chạy integration trên DB production.
4. Chạy script triển khai hiện tại từ `origin/main`:

```bash
cd /www/wwwroot/quangit.pro
git status --short
git rev-parse HEAD
git fetch origin main

(
  set -e
  ISMD5_DEPLOY_SCRIPT="$(mktemp /tmp/ismd5-deploy.XXXXXX)"
  trap 'rm -f "$ISMD5_DEPLOY_SCRIPT"' EXIT
  git show origin/main:deploy.sh > "$ISMD5_DEPLOY_SCRIPT"
  bash "$ISMD5_DEPLOY_SCRIPT"
)
```

Script reset source về `origin/main`, build image, chạy `npm run check:deploy` trong image, chờ MongoDB, khởi động app rồi kiểm tra health/readiness. Đây là kiểm tra cú pháp tại host triển khai, **không thay thế `release:check` và Full CI trên source đầy đủ**. Lưu thay đổi source đang làm dở trước khi chạy vì script dùng `git reset --hard`.

Sau triển khai, kiểm tra phần 9 rồi tắt bảo trì. `.env`, volume và cấu hình Nginx không tự được cập nhật bằng Git; áp dụng thay đổi cấu hình theo hướng dẫn của release.

Nếu bật updater nội bộ và cập nhật qua SSH/GitHub, bảo đảm ba tệp runtime đã được đồng bộ; `deploy.sh` hiện tự thực hiện bước này khi thư mục updater tồn tại:

```bash
install -m 0600 scripts/update-notes.php /www/server/app-update/update-notes.php
install -m 0600 scripts/update-agent.php /www/server/app-update/update-agent.php
install -m 0600 scripts/verify-release-ci.php /www/server/app-update/verify-release-ci.php
for helper in vps-host-common.php vps-primary-state.php vps-primary-agent.php; do
  install -m 0600 "scripts/$helper" "/www/server/app-update/$helper"
done
install -m 0600 deploy/Dockerfile.fleet-storage /www/server/app-update/fleet-storage.Dockerfile
install -m 0700 deploy.sh /www/server/app-update/deploy.sh
```

## 8. Chuyển hệ thống đang chạy sang VPS mới

### 8.1. Những dữ liệu phải giữ

| Volume/cấu hình | Nội dung | Cách chuyển bên dưới |
| --- | --- | --- |
| `mongodb_data` → `/data/db` | Tài khoản, cấu hình, quyền, 2FA, passkey, phiên và dữ liệu nghiệp vụ. | `mongodump`/`mongorestore` gồm dữ liệu và index; không copy thô DB đang chạy. |
| `backups_data` → `/app/backups` | Lịch sử backup v2. | Gộp trong `files.tar.gz`. |
| `avatars_data` → `/app/public/uploads/avatars` | Avatar. | Gộp trong `files.tar.gz`. |
| `site_uploads_data` → `/app/public/uploads/site` | Ảnh/logo/file website. | Gộp trong `files.tar.gz`. |
| `custom_code_data` → `/app/public/custom` | CSS/JS tùy chỉnh. | Gộp trong `files.tar.gz`. |
| `addons_data` → `/app/addon-data` | Gói addon đã cài, staging/backup và file addon nếu có. | Gộp trong `files.tar.gz`; không bắt buộc cài thêm addon. |
| `.env` | Khóa, URL và cấu hình runtime. | Copy riêng qua SSH; giữ quyền 600. |
| Nginx/SSL/SSH | Vhost, chứng chỉ/gia hạn, quyền đọc GitHub, quyền triển khai. | Cấu hình lại trên host mới; không nằm trong volume ứng dụng. |

Tên volume thật có tiền tố của Compose project. Các lệnh dùng mount của service, không đoán tên volume để copy.

**Giữ nguyên `TOTP_ENCRYPTION_KEY`** để đọc 2FA và dữ liệu mã hóa, gồm thư bảo mật trong outbox. Nếu dùng khóa riêng `BACKUP_ENCRYPTION_KEY`, giữ cả khóa này để tải/giải mã các backup ngoài VPS; nếu để trống, backup ngoài VPS dùng `TOTP_ENCRYPTION_KEY`. Giữ `JWT_SECRET` nếu muốn giữ khả năng xác thực cookie cũ; đổi khóa này sẽ làm cookie cũ mất hiệu lực. Passkey giữ được khi chuyển DB và giữ nguyên hostname/origin. Nếu đổi hostname, người dùng dùng mật khẩu rồi đăng ký passkey mới.

Backup mới tải trong Admin gồm MongoDB EJSON, `source.tar.gz` và `files.tar.gz` chứa `public/uploads` cùng `public/custom`, có checksum. Khôi phục trong Admin cho chọn **chỉ DB** hoặc **DB và tệp lõi**. Source, `.env`, gói và volume addon vẫn phải chuyển bằng quy trình dưới đây; không tự giải nén source lên ứng dụng đang chạy.

### 8.2. Chuẩn bị và sao lưu trên VPS cũ

1. Cài Docker/lấy source trên máy mới theo phần 2–3; chuẩn bị Nginx/SSL. Chưa chạy app hay tạo admin mới.
2. Hạ TTL DNS trước lịch chuyển. Ngừng cập nhật/deploy trong thời gian chuyển.
3. Bật bảo trì, tạo/kiểm tra backup v2 trong Admin và giữ một bản ngoài VPS.
4. Dừng app cũ để dừng request, cron và tác vụ nền; để MongoDB chạy cho `mongodump`. Đảm bảo không có app/worker khác đang ghi cùng DB.

Các lệnh giả định DB tên **`app`** như `.env.example`. Nếu đang dùng DB ngoài hoặc tên khác, điều chỉnh URI/tên namespace theo hệ thống thật trước khi chạy. Các khối sao lưu/khôi phục dùng `set -euo pipefail` để dừng khi một lệnh lỗi; xử lý lỗi trước khi tiếp tục.

```bash
set -euo pipefail
cd /www/wwwroot/quangit.pro
umask 077
ISMD5_BACKUP_DIR="/root/ismd5-migration-$(date -u +%Y%m%d-%H%M%S)"
install -d -m 0700 "$ISMD5_BACKUP_DIR"
git rev-parse HEAD > "$ISMD5_BACKUP_DIR/source-commit.txt"
cp .env "$ISMD5_BACKUP_DIR/.env"
chmod 600 "$ISMD5_BACKUP_DIR/.env"

docker compose stop app
docker compose exec -T mongodb mongodump \
  --db app --archive --gzip > "$ISMD5_BACKUP_DIR/mongodb.archive.gz"

docker compose run --rm -T --no-deps --user 0 --entrypoint tar app \
  -czf - -C /app backups public/uploads/avatars public/uploads/site \
  public/custom addon-data > "$ISMD5_BACKUP_DIR/files.tar.gz"

(
  cd "$ISMD5_BACKUP_DIR"
  sha256sum .env source-commit.txt mongodb.archive.gz files.tar.gz > SHA256SUMS
  sha256sum -c SHA256SUMS
)
```

Chỉ tiếp tục nếu tất cả lệnh sao lưu thành công; không dùng archive rỗng/dở dang. Thư mục này chứa dữ liệu và `.env` thật, không đưa vào GitHub.

Chuyển thư mục qua SSH, thay địa chỉ VPS mới:

```bash
ISMD5_NEW_VPS="root@203.0.113.10"
scp -r "$ISMD5_BACKUP_DIR" "$ISMD5_NEW_VPS:/root/"
```

Dùng `scp -P CONG_SSH` nếu cổng khác 22. Để app cũ dừng trong suốt quá trình chuyển; chạy đồng thời hai bản app trên hai DB riêng có thể tạo dữ liệu lệch và tác vụ trùng.

Nếu máy cũ không có quyền SSH trực tiếp sang máy mới, dùng máy quản trị làm trung gian để tải rồi chuyển cả thư mục; giữ file ẩn `.env` và kiểm tra checksum sau khi nhận.

### 8.3. Khôi phục trên VPS mới

Đổi đường dẫn bên dưới thành thư mục vừa nhận. **Chỉ khôi phục vào VPS/DB đích dành cho lần chuyển này**; `mongorestore --drop` thay thế các collection tương ứng tại đích.

```bash
set -euo pipefail
cd /www/wwwroot/quangit.pro
ISMD5_BACKUP_DIR="/root/ismd5-migration-YYYYMMDD-HHMMSS"
(
  cd "$ISMD5_BACKUP_DIR"
  sha256sum -c SHA256SUMS
)

git fetch origin main --tags
ISMD5_SOURCE_COMMIT="$(cat "$ISMD5_BACKUP_DIR/source-commit.txt")"
git checkout --detach "$ISMD5_SOURCE_COMMIT"
install -m 0600 "$ISMD5_BACKUP_DIR/.env" .env
nano .env
```

Khôi phục cùng commit đã chạy trên máy cũ trước, nâng cấp code sau khi chuyển thành công. Nếu repo chưa có commit đó, fetch đầy đủ lịch sử rồi kiểm tra lại; không tự đổi sang commit mới hơn để chữa lỗi checkout.

Trong `.env`:

- Giữ khóa JWT/TOTP và các cấu hình ứng dụng cũ.
- Kiểm tra `MONGO_URI`, `APP_URL`. Cùng tên miền thì giữ URL cũ.
- Tạm đặt `UPDATE_SSH_KEY_PATH=/www/server/app-update/disabled_key` và để trống `UPDATE_SSH_FINGERPRINT`; cấu hình updater với khóa/fingerprint host mới theo phần 7.2 sau khi chuyển.

```bash
install -d -m 0755 /www/server/app-update
install -m 0644 /dev/null /www/server/app-update/disabled_key
docker compose config --quiet

# Kiểm tra source đầy đủ theo phần 5.1 trước khi build.
docker compose build --pull
docker compose up -d --wait --wait-timeout 120 mongodb
docker compose ps mongodb
docker compose exec -T mongodb mongosh --quiet --eval 'db.adminCommand({ping:1}).ok'
```

Chờ MongoDB `healthy` và lệnh ping trả `1` rồi khôi phục. Luồng này dùng MongoDB 8 ở cả hai đầu; nếu đang nâng cấp MongoDB từ phiên bản khác, theo quy trình tương thích của MongoDB riêng, không gộp với chuyển VPS.

```bash
docker compose exec -T mongodb mongorestore \
  --archive --gzip --drop --nsInclude='app.*' \
  < "$ISMD5_BACKUP_DIR/mongodb.archive.gz"

docker compose run --rm -T --no-deps --user 0 --entrypoint tar app \
  -xzf - -C /app < "$ISMD5_BACKUP_DIR/files.tar.gz"

# Sửa quyền ghi file bằng service có sẵn rồi mới chạy app.
docker compose run --rm --no-deps addon-permissions
docker compose up -d app
docker compose ps -a
curl -fsS http://127.0.0.1:3000/api/system/ready
```

Không cần vào `/setup`: tài khoản admin cũ nằm trong MongoDB vừa khôi phục. Nếu lại thấy wizard cài mới, kiểm tra DB/namespace/`MONGO_URI`, không tạo admin mới để bỏ qua lỗi khôi phục.

### 8.4. Kiểm tra trước khi đổi DNS và chuyển phục vụ

- Chuẩn bị SSL hợp lệ trên máy mới. Khi DNS còn trỏ máy cũ, có thể cấp bằng DNS-01 hoặc chuyển chứng chỉ hiện có qua kênh an toàn rồi cấu hình gia hạn; HTTP-01 cần DNS/challenge trỏ đúng nơi cấp.
- Dùng bản ghi hosts trên máy kiểm tra để tên miền thật trỏ IP mới. Với curl có thể kiểm tra riêng mà giữ hostname và xác minh TLS:

```bash
curl --resolve quangit.pro:443:203.0.113.10 \
  -fsS https://quangit.pro/api/system/health
curl --resolve quangit.pro:443:203.0.113.10 \
  -fsS https://quangit.pro/api/system/ready
```

- Khi bảo trì đang bật, admin đăng nhập bằng `https://quangit.pro/login?admin=1`. Kiểm tra mật khẩu/2FA/passkey, SMTP, ảnh, custom CSS/JS và dữ liệu theo phần 9.
- Đổi DNS A/AAAA sang VPS mới; xác nhận HTTPS và ứng dụng qua tên miền công khai.
- Đổi Actions secrets sang VPS mới, cấu hình updater nếu cần; cập nhật webhook/allowlist IP của các dịch vụ ngoài đang sử dụng.
- Tắt bảo trì trên VPS mới khi kiểm tra xong. Giữ VPS cũ dừng và backup cho tới khi chắc chắn hệ thống ổn định.

Nếu chuyển thất bại **trước khi máy mới nhận dữ liệu mới**, có thể trỏ DNS lại và chạy `docker compose up -d app` trên máy cũ. Nếu máy mới đã nhận ghi mới, phải sao lưu/đối chiếu và chuyển dữ liệu đó trước; quay lại DB cũ ngay sẽ mất phần phát sinh.

## 9. Kiểm tra sau cài đặt hoặc chuyển VPS

- [ ] `docker compose ps -a`: app/MongoDB/Redis healthy; `addon-permissions` kết thúc mã 0; `docker compose exec -T redis redis-cli ping` trả `PONG`.
- [ ] `/api/system/health` và `/api/system/ready` trả HTTP 200 cả localhost và HTTPS công khai.
- [ ] HTTPS hợp lệ, HTTP chuyển HTTPS, cơ chế gia hạn chứng chỉ hoạt động.
- [ ] Đăng nhập admin bằng mật khẩu; 2FA/mã khôi phục và passkey hoạt động nếu đã bật.
- [ ] `/setup` không còn cho tạo admin sau khi cài/khôi phục.
- [ ] Admin → Website → SMTP gửi được thư thử; luồng quên mật khẩu/phê duyệt email dùng được.
- [ ] Avatar, logo, file, CSS/JS tùy chỉnh và dữ liệu MongoDB còn đủ sau chuyển.
- [ ] Socket.IO hoạt động: thay đổi/nhận thông báo cập nhật trực tiếp, không lỗi proxy/WebSocket.
- [ ] Cron/tác vụ nền chạy trên một VPS phục vụ; kiểm tra lịch sử chạy trong Admin.
- [ ] Tạo và kiểm tra một backup v2 mới; lưu thêm bản sao ngoài VPS.
- [ ] Nếu đã bật: GitHub Actions trỏ đúng VPS; Admin kiểm tra cập nhật kết nối được host.
- [ ] Tắt bảo trì sau khi hoàn tất các kiểm tra.

## 10. Backup, phục hồi và rollback

**Vận hành thường ngày:** tạo backup trong Admin, kiểm tra định dạng v2 có thể khôi phục, tải bản sao ra ngoài VPS. `BACKUP_RETENTION_COUNT` mặc định giữ 14 bản, là **số bản**, không phải số ngày. Backup cùng VPS không thay thế bản sao ngoài máy. Giữ `.env` và volume file cùng mốc dữ liệu khi cần phục hồi toàn hệ thống.

**Khôi phục DB hoặc DB và tệp lõi trong Admin:**

1. Bật bảo trì.
2. Kiểm tra backup và trạng thái có thể khôi phục; bản v2 dùng `mongodb-ejson`, bản mới có checksum SHA-256.
3. Nhập đúng `RESTORE <backup-id>`, chọn phạm vi và xác thực lại nếu phiên đăng nhập đã quá 5 phút; Hủy không gửi lệnh phục hồi. Bản cũ thiếu archive tệp chỉ phục hồi được DB.
4. Hệ thống kiểm tra backup, chặn ghi mới, chờ yêu cầu/cron/email đang xử lý và tạo checkpoint gồm tệp trước khi phục hồi; nếu lỗi, cố phục hồi checkpoint. Một DB lease dùng chung chặn backup/phục hồi chồng nhau, kể cả lúc thay DB.
5. Tất cả phiên đăng nhập bị thu hồi; đăng nhập lại bằng tài khoản trong backup. Bảo trì vẫn bật sau phục hồi; kiểm tra app rồi tắt thủ công. Backup JSON cũ trước v2 chỉ dùng xem/đối chiếu, không dùng khôi phục phá hủy.

Phạm vi tệp gồm `public/uploads` và `public/custom`; không phục hồi source, `.env` hay volume addon. Để chuyển toàn hệ thống, dùng phần 8. Trình sửa giao diện và lịch sử nằm trong DB, cũng được phục hồi theo DB.

**Rollback code:** dùng commit đã qua kiểm tra/được ghi nhận trước cập nhật. `deploy.sh --target <40-character-commit-SHA>` chỉ nhận commit thuộc lịch sử `origin/main` và đã có CI thành công cho **đúng SHA**. Commit cũ chưa từng chạy CI cần chạy CI trên commit đó trước; không dùng biến xác nhận CI để bỏ qua kiểm tra trong triển khai thủ công. Script triển khai sẽ thử quay code/app lại khi khởi động hoặc kiểm tra health thất bại; không tự quay DB hoặc volume về thời điểm trước.

Khi rollback qua Admin, updater tạo backup dữ liệu trước khi chạy. Kiểm tra tương thích DB với phiên bản code đích; nếu DB đã thay đổi không tương thích, phục hồi backup tương ứng. Không giả định rollback code cũng rollback dữ liệu.

Updater ghi yêu cầu đã xác nhận vào audit trước khi bắt đầu hoàn tác. Nhật ký giữ SHA đang chạy trước thao tác, SHA đích, mã sao lưu và SHA quan sát sau khi triển khai. Hoàn tác báo thành công khi cả checkout và bản đang chạy khớp SHA đích. Kết quả cũ thiếu SHA runtime hiển thị cần xác minh ở phần tiến trình.

Với SHA cũ chưa có lượt workflow **CI** thành công, updater hiện không cho rollback. CI chỉ chạy push trên `main`; tạo nhánh `ci/verify-rollback-*` không còn kích hoạt kiểm tra. Full CI thủ công hiện kiểm tra `main`, không xác nhận một SHA lịch sử khác cho gate của updater. Chọn commit thuộc lịch sử `origin/main` đã có CI thành công cho đúng SHA; muốn hỗ trợ thêm SHA cũ, cần bổ sung quy trình xác minh SHA đó trước khi dùng updater.

**Giữ nguyên volume.** `docker compose down` giữ named volumes; `docker compose down -v` xóa chúng. Không dùng `down -v`, `docker volume prune` hay `docker system prune --volumes` để xử lý lỗi cài đặt/cập nhật.

### Sao lưu ngoài VPS và kiểm tra phục hồi

- Mở **Admin → Hệ thống → Sao lưu → Backup ngoài VPS**, nhập endpoint HTTPS của S3/R2/MinIO, region, bucket, prefix và access/secret key. Với AWS S3 có thể để endpoint trống. Credential cần `ListBucket`, `GetObject`, `PutObject` trên bucket/prefix đã chọn. Thử kết nối rồi bật lưu ngoài VPS; mỗi backup mới được tự tải lên. Lỗi tải lên không xóa bản local và được ghi/cảnh báo riêng.
- Archive ngoài VPS dùng AES-256-GCM, mã hóa trước khi truyền. `BACKUP_ENCRYPTION_KEY` tùy chọn phải là **64 ký tự hex**; nếu bỏ trống dùng `TOTP_ENCRYPTION_KEY`. Giữ bản sao khóa ngoài VPS. Đổi khóa khiến các archive dùng khóa cũ không thể nhập lại bằng khóa mới.
- Có thể cấu hình credential qua `.env`: `BACKUP_S3_ENDPOINT`, `BACKUP_S3_REGION`, `BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY`, `BACKUP_S3_SECRET_KEY`; cấu hình lưu trong Admin được ưu tiên. Sửa `.env` cần tạo lại container. Không commit giá trị thật.
- Danh sách ngoài VPS cho tải/nhập về kho local, kiểm tra archive/checksum rồi phục hồi như trên. Tên trùng không bị ghi đè. Retention local không xóa object ngoài VPS; thiết lập lifecycle của bucket theo nhu cầu giữ bản sao.
- Thao tác **Kiểm tra phục hồi** thực sự nhập EJSON vào DB tạm `app_verify_<uuid>`, so số bản ghi rồi xóa DB tạm. Tài khoản MongoDB cần quyền tạo/ghi/xóa các DB với prefix này. Compose mặc định đáp ứng; nếu MongoDB ngoài chỉ cấp quyền trên `app`, cần cấp thêm quyền kiểm tra hoặc thao tác sẽ báo lỗi.
- Tạo cron task **Kiểm tra phục hồi backup (`backup_verify`)** để kiểm tra định kỳ bản local mới nhất. Đây là kiểm tra dữ liệu DB; checksum archive tệp được kiểm tra riêng, không khởi chạy source của backup.

### Kiểm tra cấu hình, email và cảnh báo vận hành

```bash
docker compose exec app npm run preflight -- --json
# Xuất JSON đã bỏ giá trị bí mật vào volume backup:
docker compose exec app npm run preflight -- --json --output=/app/backups/preflight.json
```

`preflight` kiểm tra Node, biến bắt buộc, HTTPS/passkey, quyền ghi thư mục, MongoDB, setup, updater và SMTP. Mã thoát 1 khi có FAIL; `--strict` coi WARN là lỗi. WARN updater là bình thường nếu chưa dùng updater. Bản JSON không chứa khóa, mật khẩu hoặc URI kết nối; không dùng nó thay bản sao `.env`.

Preflight độc lập cũng nhận biết cấu hình SMTP đã lưu trong MongoDB, không yêu cầu nhập lại vào biến môi trường. Kiểm tra này xác nhận đã có cấu hình host; vào **Admin → Website → SMTP** để kiểm tra kết nối hoặc gửi thư thử thực tế.

Trong **Admin → Hệ thống → Vận hành** có preflight, tải chẩn đoán và cấu hình cảnh báo. Theo dõi mặc định tắt; bật để kiểm tra mỗi 5 phút các ngưỡng dung lượng/RAM, backup quá hạn, offsite quá hạn, SSL sắp hết hạn và thư gửi thất bại. Cảnh báo dùng email quản trị hiện có với thời gian chờ chống gửi lặp; cần SMTP và email nhận cảnh báo đã cấu hình.

**Admin → Email → Hàng đợi** hiển thị trạng thái/thử lại/hủy. Thư quên mật khẩu được xếp hàng dù SMTP gián đoạn, phản hồi người yêu cầu luôn trung tính. Worker chạy mỗi 15 giây, tối đa 5 lần gửi với thời gian chờ tăng dần; link reset hết hạn sau 30 phút. Nội dung outbox được mã hóa bằng khóa chung; trạng thái sent/cancelled/expired xóa payload, failed giữ payload tới hết hạn để có thể thử lại. Email có thể gửi trùng nếu tiến trình mất kết nối sau khi SMTP đã nhận thư; dùng message-id ổn định, không cam kết gửi đúng một lần.

Setup bị ngắt có lease 5 phút và tự thu hồi khi hết hạn, **chỉ khi chưa có người dùng**; không xóa cờ setup trên DB đã có tài khoản để chạy lại bộ cài.

### Trình sửa giao diện và phân quyền

**Admin → Website → Giao diện** mở Studio: HTML đầy đủ, CSS/JS/head, thiết kế, menu, trang `/p/<slug>`, tài nguyên, nhập/xuất JSON và lịch sử. Admin có toàn quyền; muốn giao việc chọn grant trong Người dùng. `layout.write` sửa nội dung an toàn, `layout.code` cho mã tùy ý khi kèm quyền ghi; chỉ người có quyền code được xuất bản thay đổi mã. Đổi role/grant cần xác thực gần đây, sẽ thu hồi các phiên bị đổi quyền.

Studio giới hạn từng trường HTML, CSS hoặc JavaScript ở 16 MiB UTF-8. Trình duyệt gửi bản nháp lớn theo từng phần qua `/api/admin/studio-transfer`, với giới hạn 128 MiB JSON cho toàn bộ thao tác và khoảng 1 MiB cho mỗi request tải phần. `STUDIO_BODY_LIMIT` vẫn áp dụng cho các request JSON Studio thông thường. JavaScript của giao diện chạy trong trình duyệt và trình định dạng chỉ kiểm tra mã trên máy chủ. Các domain asset ngoài được cấu hình trong Studio và áp dụng khi xuất bản. Trang Admin và xác thực vẫn có giao diện gốc để sửa khi mã tùy chỉnh gặp lỗi.

Hệ thống ghi phần mã vào collection `studiosnapshotchunks` và chỉ xác nhận tham chiếu cùng bản nháp hoặc bản xuất bản qua giao dịch MongoDB replica set. Backup xuất collection này sau các bản ghi Studio. Collection `studiotransfers` giữ dữ liệu tải lên tạm trong 15 phút và được bỏ khỏi backup. Khi hạ cấp về phiên bản chỉ đọc mã trực tiếp trong BSON, khôi phục bản sao lưu trước đợt nâng cấp.

Hồ sơ → Bảo mật có quản lý API key theo scope, hạn dùng, xoay khóa và thu hồi. API lõi/OpenAPI ở `/api/core/v1` và `/api/core/openapi.json`; dùng header `X-API-Key`, không đưa khóa vào query/link. Xem [hướng dẫn Studio và API](docs/CORE_STUDIO.md).

## 11. Lỗi thường gặp

| Hiện tượng | Kiểm tra/xử lý |
| --- | --- |
| App không khởi động | Xem `docker compose logs --tail=100 app`; kiểm tra đủ biến bắt buộc, JWT không còn placeholder, TOTP đúng 64 ký tự hex. |
| Không kết nối MongoDB | Dùng `MONGO_URI=mongodb://mongodb:27017/app` trong Compose; xem trạng thái/log MongoDB. |
| Redis unavailable / Core Cache fallback | Dùng `REDIS_URL=redis://redis:6379`, kiểm tra `docker compose ps redis`, `docker compose exec -T redis redis-cli ping` và log app. App vẫn phục vụ bằng L1 memory nhưng không có distributed invalidation cho tới khi Redis phục hồi. |
| Lỗi mount updater, đường dẫn thành thư mục | Kiểm tra `UPDATE_SSH_KEY_PATH` trỏ file thường đã có; chưa bật updater thì dùng file rỗng phần 4. Không ghi đè khóa thật. |
| 502 từ Nginx | Kiểm tra app healthy và `curl http://127.0.0.1:3000/api/system/ready`; xem upstream trong vhost. |
| Tải ảnh/request bị 413 | Đối chiếu `client_max_body_size` của Nginx và `JSON_BODY_LIMIT`/`FOOD_MENU_BODY_LIMIT`/`STUDIO_BODY_LIMIT`/`FORM_BODY_LIMIT` của app; không chỉ tăng một lớp. |
| Passkey báo origin/RP ID sai | Dùng đúng HTTPS và hostname/port trong `APP_URL`; đổi hostname thì đăng ký passkey mới bằng tài khoản cũ. |
| Không nhận thư | Cấu hình SMTP trong Admin, kiểm tra tài khoản/cổng/TLS và kết nối outbound của VPS; các biến SMTP trong `.env` không tự đi qua Compose. |
| Admin không vào khi bảo trì | Dùng `/login?admin=1` và tài khoản admin cũ; vẫn cần 2FA/phê duyệt nếu tài khoản bật. |
| Updater không sẵn sàng | Kiểm tra file khóa đọc được bởi UID 1000, host fingerprint mới, SSH host/cổng/firewall, PHP CLI, forced-command và Git trên host. |
| Thiếu file sau khi chuyển | Đã chuyển đủ năm volume file cùng DB chưa? Khôi phục DB trong Admin không tự khôi phục file. |
| Hết dung lượng build/backup | Kiểm tra `df -h`, `df -i`, `docker system df`; giữ backup ngoài máy, dọn cache/image không dùng, không xóa volume dữ liệu. |

## 12. Giữ hướng dẫn luôn đúng với mã nguồn

Khi thay đổi yêu cầu cài đặt, cập nhật **file này trong cùng PR/commit**, đồng thời cập nhật ngày/phiên bản đã đối chiếu và `CHANGELOG.md` nếu ảnh hưởng vận hành. Quy tắc này được lưu trong [AGENTS.md](AGENTS.md), áp dụng cho những lần làm việc tiếp theo trong repository.

Các nguồn phải đối chiếu:

- [docker-compose.yml](docker-compose.yml): service, port, volume, biến môi trường, healthcheck.
- [Dockerfile](Dockerfile), [package.json](package.json), [package-lock.json](package-lock.json): runtime, dependency và lệnh kiểm tra.
- [.env.example](.env.example), [kiểm tra env](services/env.js): cấu hình bắt buộc và định dạng khóa.
- [setup](services/setup.js), [backup/restore](services/backup.js), [passkey](docs/PASSKEYS.md): khởi tạo, dữ liệu và yêu cầu xác thực.
- [deploy.sh](deploy.sh), [update-agent.php](scripts/update-agent.php), [workflow triển khai](.github/workflows/deploy.yml), [CI nhanh](.github/workflows/ci.yml), [Full CI](.github/workflows/full-ci.yml): cập nhật, rollback và kiểm tra bắt buộc.
- [mẫu Nginx](deploy/nginx.ismd5.conf.example), [RELEASE.md](RELEASE.md): proxy và quy trình phát hành.

Không đưa cấu hình bí mật thực tế vào tài liệu. Các hướng dẫn phase/migration cũ là lịch sử; dùng file này làm điểm bắt đầu cho cài VPS mới.

## 11. Webhook Platform (core 1.20.0)

- Quản lý tại Admin → Hệ Thống Nâng Cao → Webhooks; cấp grant `webhooks.read/write` cho tài khoản được giao việc.
- Không thêm dependency, port hay biến môi trường. Giữ `TOTP_ENCRYPTION_KEY` khi chuyển VPS vì secret ký lưu mã hóa trong MongoDB. Backup DB gồm endpoint, delivery và job; bảo vệ khóa mã hóa cùng backup cấu hình.
- VPS cần DNS và outbound HTTP/HTTPS đến endpoint công khai. Không dùng localhost, IP riêng, URL credential/query/fragment. Không mở cổng nhận webhook mới.
- Giới hạn mỗi request: 30 giây, envelope 8 KiB, response 1 MiB; mặc định 5 lần thử. Bên nhận xác minh HMAC/raw body và chống xử lý trùng theo event ID.
- Backend phục hồi fanout pending và delivery chưa được xếp job khi khởi động/mỗi 5 giây. UI chỉ dùng Socket.IO theo quyền. Module Registry báo thiếu worker nếu `webhook.deliver` chưa đăng ký.
- Retention `webhookDeliveries` mặc định 30 ngày cho delivery đã kết thúc; cấu hình và chạy cleanup bằng Data Retention Manager.
- Sau deploy kiểm tra readiness, tab Webhooks, Module Registry, Fast CI; Full CI theo docs/CI_POLICY.md. Xem [WEBHOOKS.md](docs/WEBHOOKS.md) cho API, header chữ ký và các trạng thái.

## Database & Index Health (1.21.0)

Dashboard lấy mẫu metadata mỗi 5 phút, lưu một mẫu/giờ trong DatabaseHealthSample có TTL 30 ngày. Giữ collection này khi chuyển VPS để giữ lịch sử tăng trưởng; chưa đủ 24 giờ sẽ chưa hiện tăng trưởng. Không thêm biến môi trường hoặc port.

Quyền ứng dụng: database.read cho xem, repair.write cho sửa index qua Repair Tools. MongoDB cần dbStats/listCollections/collStats/listIndexes; serverStatus là quyền giám sát instance tùy chọn. Thiếu quyền serverStatus được báo permission_denied, không tự cấp quyền root hoặc bật profiler. Không tự xóa index dư. Xem [DATABASE_HEALTH.md](docs/DATABASE_HEALTH.md).

## API Management Center (1.22.0)

Key hiện có vẫn dùng được, quota mặc định 120 request/phút theo key. Bộ đếm quota luôn dùng MongoDB dù RATE_LIMIT_STORE của giới hạn IP chung là memory; không cần biến môi trường mới. MongoDB không sẵn sàng thì core API trả 503, không bỏ qua quota. IP chung vẫn tối đa 360 request/phút. Model ApiUsageHour có unique key/hour và TTL 30 ngày; RateLimitHit TTL tự xóa bộ đếm hết hạn. Khi chuyển VPS/backup giữ ApiKey, ApiUsageHour và RateLimitHit cùng database. Key được xoay giữ cùng ID/quota/history; key bị thu hồi giữ metadata và không thể kích hoạt lại. Xem [API Management](docs/API_MANAGEMENT.md).

## Thùng rác (1.23.0)

Không cần replica set hay biến môi trường mới: tombstone nằm trong bản ghi gốc và các thao tác đổi trạng thái dùng MongoDB atomic trên cùng document. TrashResource giữ registry bền vững. Startup đăng ký core.features và index _trash.id unique/sparse, _trash.deletedAt để truy vấn/dọn. Feature Flags giữ unique key kể cả khi đã xóa mềm. Giữ toàn bộ database gồm TrashResource và collection nguồn khi backup/chuyển VPS. Không tự xóa các field _trash.

Nhóm retention trash mặc định 30 ngày, dùng cron retention_cleanup (mặc định bật, 04:20 Asia/Ho_Chi_Minh). Admin có thể đổi ngày giữ và chạy dọn tại Lưu giữ dữ liệu. Auto purge xóa vĩnh viễn nguồn đã quá hạn, gồm addon đang tắt; batch tối đa 10000/resource/lượt. Addon tắt vẫn thấy metadata thùng rác của chủ dữ liệu; cần bật lại để khôi phục. Xem [TRASH.md](docs/TRASH.md).

## Data Import / Export Center (1.24.0)

Admin → Hệ Thống Nâng Cao → Nhập / Xuất dữ liệu. Gói JSON tối đa 2 MiB/500 mục, bắt buộc preview; cần transfer.read/write và quyền resource. Xem [DATA_TRANSFER.md](docs/DATA_TRANSFER.md) cho allowlist, format và API.

Không có dependency/env mới. Collection datatransferplans có TTL expiresAt=0 và index actor/createdAt. Preview 10 phút, nội dung xóa sau apply hoặc khi app nhận diện import bị gián đoạn; metadata 24 giờ. SystemTask/Audit dùng retention hiện có. Import dùng shared lease với backup/restore, giữ nguyên source khác và không tự publish layout.

Đây là chuyển cấu hình chọn lọc, không thay backup/restore khi chuyển VPS. Không nhập secret chưa mã hóa, executable/full-mode layout hoặc config tùy ý. Nếu task failed/gián đoạn, kiểm tra số đã áp dụng và xuất hiện trạng trước preview mới; không tự rollback toàn gói. Startup không tự apply lại plan.

## Secrets / Credentials Center (1.25.0)

Admin → Hệ Thống Nâng Cao → Secrets / Credentials. Cấp secrets.read để xem metadata hoặc secrets.write để cập nhật/thay credential, mã hóa legacy và kiểm tra; quyền quản lý độc lập với module. Các tab lõi cũ cũng chuyển vào Hệ Thống Nâng Cao; /admin?tab=core giữ nguyên.

Không thêm dependency/env/port. Khóa TOTP_ENCRYPTION_KEY hiện có mã hóa Config credential SMTP/Cloudflare/Telegram/TMProxy/S3/Pusher trên mọi lần ghi mới; consumer runtime giải mã và vẫn đọc config legacy. Giữ nguyên khóa này và toàn bộ database gồm Config/CredentialCheck khi backup/chuyển máy. Không đổi master key trong dashboard: khóa cũng bảo vệ TOTP/push/webhook/outbox. Deploy không tự xoay hoặc mã hóa hàng loạt credential production.

Inventory chỉ fixed mask/presence; nhập credential mới do provider cấp hoặc chọn Mã hóa bản ghi cũ để giữ giá trị đang dùng. Credential từ môi trường có thể được override bằng Config; root JWT/encryption/backup override/Mongo URI chỉ xem metadata. Webhook/VAPID dùng lifecycle module. Kiểm tra Cục bộ chỉ xác nhận đọc/định dạng; SMTP/Cloudflare user token/Telegram gọi provider, timeout 5 giây, 3 lần/phút/tài khoản/credential. Kiểm tra S3 bucket trong phần Backup ngoài VPS.

Sau khi mã hóa Config, rollback về consumer trước 1.25.0 có thể không giải mã được các key mới: dùng app tương thích hoặc khôi phục database + khóa từ backup trước thay đổi. Không chép secret vào log/tài liệu để rollback. Xem [CREDENTIALS.md](docs/CREDENTIALS.md).


## Google/Facebook, OTP Telegram và CAPTCHA (1.26.0)

Addon **Bot Telegram 1.1.0** dùng token/webhook/collection riêng và cần core >=1.19.0. Sau deploy source, cập nhật addon đang cài qua **Admin → Addon → Tiện ích mẫu**; giữ database và volume `addons_data`. Không thêm dependency/port/env. `APP_URL` HTTPS vẫn cần để đăng ký webhook mở rộng, và mỗi bot chỉ có một webhook nên chọn token riêng với OTP Telegram của core. Cập nhật addon không tự đăng ký lại webhook hay gửi tin. Xem [TELEGRAM_BOT.md](docs/TELEGRAM_BOT.md) cho quyền nhóm/kênh, chủ bot và nhật ký.

Cấu hình tại **Admin Dashboard → Website → Đăng nhập và CAPTCHA**. Tất cả mặc định tắt; nhập khóa nhà cung cấp trước khi bật. Không thêm dependency, port hoặc env bắt buộc. Dùng TOTP_ENCRYPTION_KEY hiện có để mã hóa client/app/CAPTCHA secret và Telegram webhook secret. Giữ khóa, JWT_SECRET và database khi chuyển VPS.

- Google: tạo Web OAuth Client, cấu hình consent screen, nhập Client ID/Secret và callback đúng URL hiển thị (ví dụ https://quangit.pro/api/auth/social/google/callback).
- Facebook: cấu hình Facebook Login, email/public_profile, App ID/Secret và callback https://quangit.pro/api/auth/social/facebook/callback; Graph API v24.0. Chuẩn bị quyền/chế độ ứng dụng tại Meta cho người dùng thực tế.
- Telegram: nhập Bot Token/Webhook Secret 16–256 chữ/số/_/-, lưu, bật và bấm Cài webhook. Bot chỉ có một webhook; nút cài thay webhook cũ sau xác nhận. Chọn bot riêng nếu addon khác đang dùng bot đó. User liên kết trong Hồ sơ → Bảo mật rồi đăng nhập bằng OTP 5 phút.
- CAPTCHA: dùng reCAPTCHA v2 Checkbox, cấu hình hostname, nhập Site/Secret Key. Khi bật, đăng ký/social start cần CAPTCHA; mật khẩu sai 4 lần/15 phút thì lần sau bắt buộc. Máy chủ kiểm tra hostname/thời hạn qua siteverify. CSP trang auth và widget mobile được xử lý tự động.

Các collection LoginFlow/LoginAttempt có TTL, SocialIdentity có unique indices; User có unique Telegram chat ID dạng partial index. Không cần chạy migration dữ liệu cũ; field mới giữ đăng nhập hiện tại tương thích. Rollback trước 1.26.0 làm các phương thức mới không khả dụng; giữ mật khẩu/passkey và giữ database/khóa, không đổi secret để rollback. Webhook trước 1.26.0 không đọc được secret Config mới đã mã hóa nếu app cũ không hỗ trợ khóa này; dùng backup trước thay đổi hoặc bản hỗ trợ giải mã.

Sau khi bật bằng khóa thật, kiểm tra một tài khoản thử với từng provider, OTP của user đã liên kết, Hủy liên kết không gọi API, yêu cầu CAPTCHA sau ngưỡng sai, health/readiness và CI/CD commit mới nhất. Chi tiết: [AUTH_METHODS.md](docs/AUTH_METHODS.md).

## Object Storage (core 1.27.0)

Mặc định local; Admin → Hệ Thống Nâng Cao → Storage cấu hình S3/R2/MinIO và kiểm tra đọc/ghi/xóa trước chuyển driver. Xem [docs/OBJECT_STORAGE.md](docs/OBJECT_STORAGE.md) cho endpoint, quyền bucket, copy/checksum và giới hạn. Không thêm dependency/env/port bắt buộc. Giữ TOTP_ENCRYPTION_KEY, Config MongoDB, bucket/prefix và local fallback khi chuyển VPS. Core backup không chứa object remote; cần backup bucket riêng. Source trước 1.27.0 chỉ chạy sau khi phục hồi toàn bộ media về local và đổi driver local. UI chặn đổi target khi S3 hoạt động.

## R1 distributed migration — core 1.40.1, đối chiếu 2026-10-08

Startup chờ Mongo migration lease tối đa 180s, kiểm toàn bộ checksum/schema trước khi listen hoặc chạy job/cron/addon. Running hết lease thành INTERRUPTED; failed/interrupted không tự apply lại. Không có env/key mới; OperationLock/CoreMigration lease 120s, heartbeat 20s. Readiness thêm checks.migrations.

Release đầu R1 phải dừng instance cũ trước khi chạy runner mới; không chạy mixed-version với source trước R1. Chưa bật LB. Migration lịch sử giữ nguyên checksum; metadata compatibility được phân loại trong manager. Migration mới cần backward-compatible/destructive; destructive/unknown chỉ chạy trong maintenance đã đối soát.

Khi startup bị chặn, dừng worker/traffic ở mọi node, giữ Mongo/Redis, kiểm checkpoint và side effect rồi dùng image/env hiện tại với `docker compose run --rm --no-deps app node scripts/migrations.js list`. Apply/recovery/rollback chỉ theo [docs/DISTRIBUTED_MIGRATIONS.md](docs/DISTRIBUTED_MIGRATIONS.md), không sửa checksum để bỏ qua drift hoặc tự replay failed hook. Sau rollback về artifact cũ phải đối chiếu schema và health/readiness; không chạy restore song song migration. CoreMigration backup cùng schema; OperationLock/SystemTask giữ ngoài restore.


R1 core 1.40.1 bổ sung gate tự động rollback: dừng app mới rồi kiểm Mongo history với manifest migration từ OLD_COMMIT trước khi reset/build/start source cũ. Gate chạy read-only bằng image mới; failed/running/interrupted, drift, newer schema, target pending hoặc DB không truy cập được sẽ chặn rollback, giữ worker dừng và yêu cầu operator làm runbook. Không tự rollback dữ liệu. Deploy health/readiness chờ tối đa 6 phút; không chạy mixed-version hoặc thêm node khi các gate LB chưa hoàn tất.

## Bản dịch quản trị — core 1.40.3, 2026-10-08

Chỉnh sửa Ngôn ngữ lưu tại `locales/runtime/managed.json` (languages theo mã và keys cho khóa tự thêm); `locales/vi.json` và `en.json` là fallback gốc của release. Compose bind-mount `./locales/runtime` và cấp quyền node qua addon-permissions. File này không đưa vào Git/image và không bị deploy ghi đè; sao lưu runtime đã bao gồm thư mục này. Chuyển VPS phải mang theo thư mục và quyền ghi.

Khi startup/cache config refresh, dữ liệu `language_vi`, `language_en`, `language_keys` và các mã khác được nhập vào file trước khi xóa đúng bản ghi DB đã đọc. File có sẵn được ưu tiên; retry không ghi đè chỉnh sửa mới. Config chung từ chối các key này; `site_language` vẫn là lựa chọn ngôn ngữ mặc định.

Writer dùng exclusive file lock + atomic rename/fsync; lỗi ghi không xóa dữ liệu DB. Nếu process bị kill khi đang ghi và để lại `.write-lock`, dừng mọi writer/app node, giữ bản sao managed.json, kiểm JSON rồi xóa lock và restart. Không xóa lock khi còn writer sống. Các node LB cần mount cùng filesystem hỗ trợ exclusive create/atomic rename; thư mục riêng từng VPS chưa đồng bộ. Không dùng file cấu hình ngôn ngữ trong database nữa.

Rollback về core trước 1.40.2 không đọc managed.json: cần khôi phục các Config language_* từ backup trước chuyển đổi trong maintenance, giữ bản sao locales/runtime; không tự rollback và xóa file dịch. LOCALES_RUNTIME_DIR chỉ dùng cho test/môi trường tự quản lý; khi đổi đường dẫn phải tự mount và sao lưu tương ứng.

Backup runtime loại .write-lock và .managed-* để không khôi phục khóa hoặc bản ghi chưa commit.

## R2 — Bằng chứng release tự động (1.41.0)

Deploy Production chạy live provider smoke bên trong container sau health/readiness và đối chiếu runtime SHA. Full CI kiểm exact checkout cùng production public browser; Release Evidence xác minh run/jobs thật qua GitHub API rồi ghi ProviderSmoke cho SHA/version/environment đó. Không cần cài thêm Chromium trên host; secret provider tiếp tục ở VPS. Token GitHub ngắn hạn của workflow chỉ có Actions read, không lưu vào file.

Deploy success của runtime chưa đồng nghĩa release ready. Kiểm cuối bằng `docker compose exec -T app node scripts/release-smoke.js gate --sha <full-sha>`; FAIL/STALE/UNKNOWN tạo Incident và không trả success. Manual browser PASS không đủ để ready. Health/readiness công khai trả release identity an toàn và vẫn mô tả khả năng phục vụ ứng dụng.

Deploy thường không yêu cầu Full CI hoặc Actions write token. Updater vẫn cần token Actions read để xác minh Fast CI đúng SHA theo phần 7. Chỉ yêu cầu Full CI thủ công qua PHP mới cần host Actions read/write token (UPDATE_GITHUB_TOKEN_FILE); thiếu quyền thì dispatch đó báo lỗi. Có thể retry Release Evidence bằng run_id đã completed; server xác minh run/jobs thật, không nhận PASS thủ công.

Lỗi provider sau startup giữ app healthy đang chạy, không tự rollback schema/data. Sửa provider hoặc dùng fallback đã cấu hình rồi chạy lại gate; rollback source vẫn phải qua compatibility gate R1. Hướng dẫn chi tiết và giới hạn: [AUTOMATED_RELEASE_EVIDENCE.md](docs/AUTOMATED_RELEASE_EVIDENCE.md), [PROVIDER_RELEASE_SMOKE.md](docs/PROVIDER_RELEASE_SMOKE.md).

**Follow-up 1.41.1:** Full CI dùng Actions write để dispatch Release Evidence ở bước cuối `always()`. Bộ ghi ở VPS chờ run completed (tối đa 60 giây) rồi xác minh GitHub API bằng token Actions read. Cách này chạy được trong chuỗi auto-merge/CI/deploy sử dụng workflow_dispatch, tránh giới hạn workflow_run quá sâu. Không dùng outcome đang in-progress làm PASS.


## R3 recovery operations — checked 2026-10-08, core 1.42.0

Before changing backup/drill schedules, run:
```sh
docker compose exec -T app node scripts/dr-operations.js report
docker compose exec -T app node scripts/dr-operations.js drill --source local
```

A successful isolated drill measures data/file/credential verification, not full-service RTO. Offsite disabled is BLOCKED; local key availability does not prove external escrow. Keep JWT_SECRET, TOTP_ENCRYPTION_KEY and a separate BACKUP_ENCRYPTION_KEY outside this VPS, then test independent retrieval on a clean host. No secret is included in evidence.

New recovery points include exact release identity and locales/runtime. Older recovery points remain inspectable but do not contain changes made after their creation. Daily backup and retention are independent policies; age cleanup can remove a point before the next weekly drill. Do not call the newest backup verified until its exact ID/manifest digest has a fresh version-2 drill.

Existing administrator schedules are preserved. Newly seeded/enabled-by-env drill only starts eligible with a fresh valid point and resource preflight; scheduled runs recheck. Capacity reservation is an estimate (at least 512 MiB or ten times compressed size, 128 MiB free host memory), not a cgroup or expansion guarantee.

Offsite/escrow setup, isolation evidence and clean-host exercise: [docs/VERIFIED_RECOVERY_OPERATIONS.md](docs/VERIFIED_RECOVERY_OPERATIONS.md). R3 full disaster-recovery readiness remains BLOCKED until those real operational checks complete.


## R6 addon package/node readiness — core 1.46.0, 2026-10-08

Immutable ZIP archives now persist in Mongo AddonPackage as well as local addon-data; include this collection in database backups. New nodes hydrate an exact registry digest and fail closed for missing/mismatched/untrusted packages. Do not purge archives referenced by current/history/backup revisions. The backend reports AddonNode state every 5 seconds; 20-second-old reports are stale. Admin Addons compatibility report exposes missing nodes and package state.

Single-node addon-data volumes remain unchanged. For CLUSTER_EXPECTED_NODES > 1, existing trusted in-process native addons are blocked unless actual mutable storage is shared and ADDON_SHARED_STORAGE=true is explicitly supplied in the deployment environment. This flag asserts operator configuration; it does not provision or verify shared storage. A Compose named volume on one VPS is not shared with another VPS. Keep expected nodes at 1 until shared storage and R8 balancing are separately verified.

Process JSON prototype is opt-in and never installed automatically; no blanket native containment guarantee. Recovery backup downloads remain node-local. See [ADDON_COMPATIBILITY_CONTAINMENT.md](docs/ADDON_COMPATIBILITY_CONTAINMENT.md) for limits, archive retention and targeted VPS evidence. Full CI remains manual only on owner request.


## R7 Storage Lifecycle — core 1.47.0, 2026-10-09

Hướng dẫn chuẩn: [docs/STORAGE_LIFECYCLE.md](docs/STORAGE_LIFECYCLE.md). Không thêm service/port/dependency. Save settings không chuyển driver/active S3 target; dùng Prepare target → Copy / resume → Activate verified target. URL giữ nguyên; source không tự xóa. Gián đoạn cutover/rollback chặn mutation đến khi retry đúng manifest; chờ lease cũ hết hạn, không xóa record để bypass.

Sau cutover, Config non-public storage_active_target (key mã hóa bằng TOTP_ENCRYPTION_KEY) là nguồn chuẩn; giữ Mongo/private files/manifests, khóa và toàn bộ uploads gồm hidden .r7 generations khi chuyển máy. Xoay key active tại Storage; Credential Center phản ánh metadata đúng key và chặn sửa legacy key. Local backup lưu uploads tree; remote bucket vẫn cần backup riêng.

STORAGE_SHARED_LOCAL=false và CUSTOM_ASSETS_SHARED=false được truyền từ Compose theo mặc định. CLUSTER_EXPECTED_NODES > 1 chặn media local nếu chưa xác nhận filesystem thật dùng chung; addon-data cần ADDON_SHARED_STORAGE=true theo R6. Flags chỉ xác nhận hạ tầng operator; named Docker volumes trên nhiều VPS không dùng chung. Không tăng số node trước khi kiểm storage xuyên host và R8.

Purge chỉ dùng manifest từ hai dry-run scans cách nhau ít nhất 24 giờ, xác nhận UUID/hash và recheck từng file; có thể dừng sau một phần, không tạo transaction rollback cho file đã xóa. Dừng sửa reference/publish và không sửa filesystem/bucket bên ngoài app trong lúc purge/migration. Remote purge cần conditional Delete If-Match; lỗi provider dừng thao tác. Legacy Repair orphan cleanup bị chặn.

Rollback nhanh yêu cầu source/target giữ nguyên manifest; có upload mới thì chuẩn bị reverse migration mới. Rollback code trước 1.47.0 cần phục hồi cấu hình/media tương thích trước, vì code cũ không đọc active generation pointer. File Manager example 1.3.1 yêu cầu core >=1.47.0 và thêm thời điểm hết hạn link; cập nhật riêng addon nếu cần UI expiry, không bulk-update installed addons.

Phát triển/kiểm trên worktree và Mongo/container riêng ở VPS, Fast CI trước merge, deploy/health/readiness/provider smoke theo exact SHA. Full CI chỉ khi chủ repository yêu cầu; R7 không tự dispatch.

## R7 job fencing — 1.47.1

Storage jobs inherit the Job Queue abort signal and lease assertions through awaited I/O. Timeout, lease loss or worker shutdown stops subsequent copies/deletes and pointer publication; open checksum/media bodies are closed. An already sent provider request can finish. Retained source bytes and immutable manifests allow explicit resume with checksum/reference/age verification. An aborted transition intent remains fenced until the same transition is recovered. This does not add cancellation of an already running job through the Admin API (queue cancellation remains queued/retry only).

Validation: isolated Mongo/S3 fixture tests exercise abort after first PUT, stopped activation between saved intent and pointer write, abort during first DELETE and explicit resume; unit tests interrupt a stalled body and check independent concurrent contexts and both leases. No Full CI was dispatched.

## Admin Load Balancing — 1.49.0, 2026-10-09

Hệ thống nâng cao → Load Balancing. Deploy đồng bộ scripts/load-balancer-agent.php và lb-a.php vào forced-command runtime; không mở Docker socket cho app. Host binding cố định /www/server/app-update/load-balancer.json phải thuộc root, chmod 600; manifest dùng controller profile riêng đã chạy, supervised watch/proxy và private ports. Chưa có manifest thì Admin báo chưa cấu hình và từ chối bật. Inventory không tự tạo node/proxy/volume hoặc đăng ký multi-VPS. Xem docs/ADMIN_LOAD_BALANCING.md và docs/LB_A_ROLLING_DEPLOYMENT.md; cần acceptance topology thực trước chuyển domain.

## OSINT hợp nhất — core 1.50.1, 2026-10-10

Catalog dùng một gói osint thay năm gói riêng. Worker/key/network không đổi. Sau deploy exact-SHA trên hệ thống đã có năm gói, chờ hoặc hủy scan cũ, rồi docker compose exec -T app node scripts/consolidate-osint.js --sha FULL_MERGED_SHA. Migration giữ lịch sử/owner/ciphertext và menu, uninstall legacy giữ data/ZIP backup; xem docs/OSINT_ADDONS.md về checkpoint/rollback. Cài mới chỉ cài osint và cấu hình trong từng tab. Không bulk-update addon khác.


## TTS async — core 1.50.10 / addon 1.2.1, 2026-10-11

Issue #241: queue/checkpoint/TTL/private streaming, mount jobs volume và runbook cập nhật riêng addon/provider tại [TTS_ASYNC_JOBS.md](docs/TTS_ASYNC_JOBS.md). API đồng bộ giữ 20.000 ký tự; async tối đa 200.000/request, không quota theo tài khoản; bảo vệ CPU/đĩa/concurrency vẫn áp dụng.

### Release Evidence CLI shutdown — 2026-10-12

Release smoke/evidence commands close their Redis cache and realtime clients before exit, including an incident emitted by a failed gate. The SSH workflow keeps its 3-minute timeout and exact-SHA gates. After deploying this patch through the normal pipeline, dispatch the explicitly requested Full CI for the deployed SHA with production=true and verify both Full CI and Release Evidence. A successful deploy/readiness check alone does not certify the new Full CI.


## Android TWA / PWA và OTA

Không thêm service/port/env/bí mật cho backend. Admin → Hệ thống nâng cao → Ứng dụng Android
quản lý fingerprint của chữ ký Android trong configs (key mobile_android_twa);
site public cung cấp `/.well-known/assetlinks.json` và `/api/mobile/version` không cache.
Thực hiện build/sign trên máy riêng; chỉ thay web qua pipeline hiện có.
Chi tiết: [docs/MOBILE_TWA.md](docs/MOBILE_TWA.md).

## Mobile Shell M1

Mobile UI là EJS/CSS/JS tĩnh: `views/themes/default/mobile/nav.ejs`, `public/css/mobile-shell.css`,
`public/js/mobile-shell.js`. Không cần biến môi trường, migration hay Docker service mới.
Áp dụng bằng luồng CI/deploy website hiện tại; kiểm mobile <992px và desktop sau deploy.
Hướng dẫn nghiệm thu: [docs/MOBILE_LAYOUT_M1.md](docs/MOBILE_LAYOUT_M1.md).

## Mobile app launch route

`/app` là trang home authenticated Metronic; app manifest TWA/PWA dùng `start_url: /app`.
Khách chưa đăng nhập được redirect đến `/auth/login?redirect=/app`. Home public `/`
vẫn giữ nguyên (có thể do addon/profile tùy biến). CSP protected và SEO noindex áp dụng `/app`.

## Mobile Dashboard M2

Thêm `public/js/mobile-dashboard.js` và sửa `public/css/mobile-shell.css`, template /app,
mobile nav/header notification và i18n. Dữ liệu từ 4 API user hiện hữu, không migration/port/env.
Sau deploy kiểm redirect guest `/app`, home khi đã login, modal thông báo fullscreen trên điện thoại,
center dropdown desktop và chức năng dark/light. Chi tiết `docs/MOBILE_DASHBOARD_M2.md`.

## Mobile M3.1

Chỉ thay các file EJS/CSS/JS/i18n. Không migration, không server package hay port.
/app giữ JWT cookie; footer 5 tab chỉ khi role=admin.
docs/MOBILE_M31.md ghi acceptance, desktop regression và rollback.

## Mobile M3.2

MongoDB UserAddon thêm field `pinned` default false (Mongoose tự áp dụng, không migration).
API có POST /api/addons/:id/pinned với auth và checks quyền addon có sẵn; không cần env, port hay dependency mới.
Trang /addons/manage hiển thị mobile explorer ở <992px, desktop vẫn dùng addon-manage cũ.
Runbook và kiểm thử: docs/MOBILE_M32.md.

## Mobile notifications infinite scroll hotfix

Frontend-only EJS/CSS/JS và locale vi/en, không migration/service/port.
`notifications.js` dùng RELEASE_SHA query cho cache. Xem `docs/MOBILE_NOTIFICATION_SCROLL_WRAP.md`.

## M4 Android TWA readiness

Nginx aaPanel SW cache bypass: copy `ops/mobile/nginx-sw.conf` to `/www/server/panel/vhost/nginx/extension/quangit.pro/mobile-sw.conf`; `nginx -t` then reload. Verify `/sw.js` is no-store, `node scripts/mobile-twa-check.js --live`. See `docs/MOBILE_M4.md`.

## Android SDK fix & keystore setup

GitHub manual workflow setup-android@v4 installs platform-tools only, not removed legacy tools. Push button is next to Read all (mobile compact). Follow docs/ANDROID_SIGNING_KEY_SETUP.md for fixed keystore + secrets; avoid storing key on production.

## Admin mobile infinite scroll 80%

Chỉ cập nhật CSS/JS/EJS front-end. Không sửa API/backend/database/env. Admin Thống kê Visitors/Users/Email dùng App.infiniteTable ở mốc 80%, dọn listener khi rời tab. CSS ngôn ngữ/tổng quan trong mobile-shell.css. Xem docs/ADMIN_MOBILE_SCROLL_FIX.md.

## Android QA Bubblewrap config hotfix

Github Actions first-run Bubblewrap config seeded by `scripts/mobile-bubblewrap-config.js` (no interactive JDK install prompt). Docs: `docs/ANDROID_KEYSTORE_VPS3.md`. Does not deploy native APK automatically, no backend changes.

## Android QA Debug #4

TWA minSdkVersion changed from 23 to 24 for Android Browser Helper 2.7.4, without changing the backend or other native app identity. Run GitHub Android TWA Package manually with `qa_debug` on updated main to validate APK artifact.

## Android release_signed build #6

Bubblewrap only regenerates Android project. `scripts/android-twa-release-sign.sh` invokes Gradle assembleRelease/bundleRelease, signs APK with apksigner and AAB with jarsigner, validates secrets via keytool and checks signatures. No backend or secret name change; docs/MOBILE_M4.md details QA #6. Android workflow remains manual.

## Global AJAX navigation

`App.navigate(url)` is central for same-origin page navigation. HTML anchors auto-intercept via `scripts.js`; native-only routes, GET downloads, OAuth, auth and language stay full reload. Route script version uses RELEASE_SHA; no migrations/ports/env changes. See docs/GLOBAL_AJAX_NAVIGATION.md.

## loadPage visual overlay scope

Ajax route loading uses app-route-loader CSS anchored to #kt_app_content, keeping Metronic header/sidebar/mobile footer visible. css/custom.css cache bust via RELEASE_SHA. Full-screen skeleton remains on first document load. CSP/standalone pages still use native navigation; see docs/GLOBAL_AJAX_NAVIGATION.md.

## Admin selectable page loaders

`site_page_loader` is stored in the existing configs collection (`metronic` or `skeleton`), defaulting to skeleton when unset. EJS `body[data-page-loader-mode]` controls the same global `.page-loader`; AJAX routes use the same selection. No migration or new ports/env vars. See docs/PAGE_LOADER_MODES.md.

## Android native builder tạm trên VPS3 — 2026-10-16

Chuẩn bị builder headless Kotlin/Compose bằng Docker JDK 17, SDK API 36 và Gradle 8.13; script setup/smoke, giới hạn RAM/CPU, swap, khóa ký cần giữ và chuyển sang VPS2: [docs/ANDROID_NATIVE_BUILDER.md](docs/ANDROID_NATIVE_BUILDER.md). Không thêm port/backend env/migration, không thay pipeline TWA hoặc triển khai app native tự động.

## Android A1 native development — 2026-10-16

Project android/native uses the existing VPS3 builder: run bash scripts/android-native-builder.sh native for Kotlin tests/debug APK/lint; native-probe explicitly runs read-only public/me401 requests to quangit.pro. Debug applicationId pro.quangit.app.native.dev, release variant disabled. No backend/env/DB/port/migration change. Contract, API inventory, signing/package and browser handoff gates: [docs/ANDROID_A1_CONTRACT.md](docs/ANDROID_A1_CONTRACT.md).

CI now runs Native contract tests (JDK17/Gradle8.13, core:test) before Fast checks; existing manual-main continuation and workflow_run deployment remain behind both checks. No Full CI or live-probe dispatch added.

## Android Agent device control (2026-10-20)

Optional separate APK `com.ismd5.agent`, Android11+, Shizuku ADB mode. Existing HTTPS/Socket.IO reverse proxy must allow `/socket.io` websocket upgrades. No extra public port or inbound ADB required. AndroidDevice and AndroidCommand are additive Mongo collections with normal automatic indexes; existing Mongo backups include them. `android.read`/`android.write` control Dashboard access. Per-device enrollment tokens are displayed once, stored hashed and individually revocable. See docs/ANDROID_DEVICE_AGENT.md for phone setup, keyboard selection, foreground-service/reboot limits, command UNKNOWN handling and rollback. This first transport requires one application process; do not enable multi-node routing until agent relay/fencing exists. Frames/UI snapshots are memory-only.


## Android Automation S2 runtime — 2026-10-21

The npm lockfile now includes quickjs-emscripten 0.32.0 and its packaged WASM modules; the normal Docker npm ci build installs them. No extra service, port, secret, Docker socket or environment variable is required. Each interpreter has a fixed 16 MiB WASM memory ceiling, 32 MiB worker V8 heap limit and at most two concurrent workers per app process. Script catalog/run/lease Mongo collections are additive and use existing application database access; run receipts have seven-day TTL. APK baseline remains Agent 0.6.1/code8 without rebuilding it. Rollback restores the prior app image/source; retain additive collections for later recovery. Never replay an unknown device operation after restart. See docs/ANDROID_AUTOMATION_S2_SERVER.md for API and failure semantics.


## Android Automation S5 (2026-10-21)

The app process starts/stops the trigger scheduler with normal server lifecycle; no new public port, systemd service or environment variable is required. Existing TOTP_ENCRYPTION_KEY protects webhook secrets and must be preserved with DB backups. Startup creates AndroidAutomationTrigger owner/due/uniqueness indexes and AndroidAutomationTriggerReceipt unique ID/24h TTL index. New triggers are disabled; deploying this code does not enroll devices or arm schedules. Public POST /api/android-automation/hooks/:id uses exact-byte HMAC with timestamp/nonce instead of cookie auth/CSRF, with a dedicated 64KiB parser and rate limit. Management stays authenticated/recent-auth/CSRF.

Schedules are bound to the owner login session and pinned script revision; logout/expiry/revocation/script changes require review and rearming. Existing single-process Android transport remains a limitation; this does not enable HA dispatch. During drain, stop new claims and abort local runs; unknown outcomes keep S2 leases. Roll back through the existing release pipeline: the older app ignores trigger collections and runs no S5 worker; preserve encrypted DB data/key and do not manually replay pending/unknown occurrences after restoring the newer version. See docs/ANDROID_AUTOMATION_S5.md for both language runbooks.


## Android Agent 0.6.3 (2026-10-21)

Install the signed APK over 0.6.2 with the existing Agent signing certificate; preserve app data, encrypted adb_identity_v2 and the Android paired-device entry. No server key/environment/port/migration change. Open Wireless debugging opens Settings only; Start server reuses pairing and discovers the current port. Pair again only after actual revocation/data loss. Stop invalidates any pending startup nonce. Verify initial pairing/start and stop/restart without another code, then record actual S4 visual workflow and S5 signed-webhook results. Keep unknown receipts/leases; never replay uncertain device actions. Rollback uses the existing signed APK/server release pipeline; do not clear app storage to roll back.


## Android Automation S6 (2026-10-21)

Additive AndroidAutomationPackage collection with owner/recipient cursor indexes stores versioned source bundles and explicit share IDs. No new service, port, environment or key. Existing Mongo backups/access control apply; packages include source and revocation cannot erase downloaded copies. Rollback via existing server pipeline; old code ignores the collection. Use docs/ANDROID_AUTOMATION_S6.md; new imports stay disabled and copy no triggers/credentials.

Host candidate checks use bounded executable tmpfs scratch (512 MiB workspace, 128 MiB temporary files) with a 1 GiB memory ceiling. The repository fixtures create executable mock commands; the container still has no network, no credentials/socket, no capabilities and a read-only base image. Preserve at most 256 KiB of private check output for failure diagnosis. This is test tooling; it does not build an Android APK.

Code editor quick start: [CODE_EDITOR.md](CODE_EDITOR.md). Save drafts first, then submit all intended saved changes with one Push GitHub. Approve Contents and Pull requests read/write plus Actions read for the production GitHub App installation. The existing host vault holds its configuration and key. Push GitHub checks the App scope before building or creating a branch. See [Code Editor Publish](docs/CODE_EDITOR_PUBLISH.md).

Editor publication status is verified against the exact merged commit in both production readiness and health. A skipped deployment caused by replaced main CI is pending evidence; wait for the replacement deployment.

## Code Editor developer tools (2026-10-27)

The image includes Bash, Git, nano, Python 3 and PHP CLI for isolated editor workspaces. Deploy syncs scripts/code-editor-tools.php alongside the publisher to /www/server/app-update using the existing forced SSH key/fingerprint. Preserve the addons_data drafts volume; do not mount Docker or credentials into editor containers. No new public port or secret is needed. Tools use the running app image, non-root/offline/readonly Docker limits and private temporary source staging. Operations, explicit import and recovery: docs/CODE_EDITOR_TOOLS.md. Drafts and terminal files require explicit Push GitHub before production changes.

Code Editor publication branches are merged only by the dedicated editor worker after its PR CI gate; the general Fast CI auto-merger skips these branches. See [CODE_EDITOR.md](CODE_EDITOR.md) for terminal use.

Package replica hydration stages beside its final immutable-cache directory so atomic rename never crosses the shared-data/cache mount boundary. No NFS staging write is required for replica hydration.

The isolated real NFS regression reproduced EPERM with the old capability set and with CHOWN alone. Adding only FOWNER permits UID1000 create, chmod, rename and remove. The owned storage-service contract hashes its capability list so prepare recreates an old container; export IDs, anonymous UID/GID and shared data are retained.

To rerun the isolated storage regression as a host operator: `bash scripts/test-vps-nfs-write.sh`. It requires a locally built fleet-storage image, root, Docker, kernel NFS4 support and free loopback47949. It creates only temporary exports/mounts and compares legacy EPERM with the current helper capability list; no production data or secret is mounted.

A prepared fleet profile follows each successful primary deploy even before first ingress activation. The end hook still checks exact CI and readiness; it does not start the proxy or ingress for a prepared-only cluster. This prevents the first automatic rollout from selecting an old prepared release.

## Managed VPS in Admin Operations Overview — 1.69.7

Adding a managed VPS automatically adds it to Overview's environment-scoped node selector. No second host registration or key installation is needed. Initial telemetry can be unavailable until bootstrap and the approved helper update complete; ongoing samples use the shared60-second host collector, not viewer polling. Registration/name/removal events invalidate the Overview catalog for the next shared5-second update. Completed deregistration removes the row; pending cleanup is not reported as removal.

The existing pinned managed SSH transport accepts a bounded read-only `ismd5-fleet snapshot` action outside the provisioning fence. The approved helper artifact now includes `admin-operations-agent.php` and reuses its sanitized host collector with heavy attribution disabled. This does not expose capacity/cleanup/source mutations through the fleet key. Manual Capacity Center credentials, actions and fixed history slots retain their existing contract; automatically discovered VPS rows do not consume or overwrite those slots.

Only the primary/standalone host starts the fleet host collector; managed app peers do not duplicate SSH telemetry. Collector ticks coalesce into one run, preserving the two-connection bound even if a fleet pass exceeds its interval.

Managed helper upgrades use two idempotent passes under the same artifact SHA/config/fence: the installed helper updates the entrypoint, then the freshly installed helper reconciles its complete companion manifest. This delivers telemetry to previously enrolled nodes without a manual helper copy or second rebuild. Artifact integrity, cancellation and admission guards remain unchanged.

## ISMD5 Standalone Phase 12 publication audit — 2026-11-04

The Draft PR includes a read-only offline Ed25519 sealed release verifier and opt-in online GHCR/Docker Hub digest+linux/amd64 inspection. No URL, GitHub Release, Docker image build or VPS changes; not production-certified. VPS3 deleted, VPS1/2/Fleet untouched. See standalone-installer/PUBLICATION_AUDIT.md.
## Standalone Installer Draft follow-up — 2026-11-04

The generated Redis wrapper sets ownership/mode on the owned `/data` directory
before dropping privileges. Redis 8 skips its automatic permission repair if
the ACL file is present; restored root-owned directories can otherwise allow
reads while failing snapshot writes and graceful shutdown. No recursive data
ownership rewrite, volume deletion or live VPS repair is performed by this PR.

Draft PR #310 remains separate from production deployment. Its preview now
audits patched npm dependencies and rehearses synthetic authenticated Mongo/Redis
backup/restore on new disposable CI source/target projects, preserving volumes.
It never installs on a VPS or publishes an image. The protected release lane
checks main through a step-token-authenticated API request after credentialless
checkout; its manual approval/source-ref restrictions remain unchanged.
See [remaining standalone acceptance](standalone-installer/REMAINING_ACCEPTANCE.md)
before any signed publication, `quangpro` installation or real restore/rollback.
Keep `qit-phase16-db-lab` and its three database volumes unchanged.


### Admin email batches — 1.70.0 (2026-11-03)

SMTP configuration is unchanged. New batches reuse the shared Mongo EmailOutbox and worker; no new ports/services or credentials. Creation/fanout initialize unique request and parent/recipient indexes without dropping existing indexes/data. Keep email.write + users.read for composition and email.read for inspection. Namespaced batch states keep old rolling-update workers from claiming them. New batches expire after7days and purge after14days; normal mail retention is unchanged. Rolling back pauses new batches until a compatible release returns. Check actual SMTP/readiness and a dedicated test recipient when verifying inbox delivery; never send a production campaign as a deployment smoke test. Runbook: docs/ADMIN_EMAIL_BATCHES.md.

## Nginx Manager

Deploy installs the fixed-action Python helper and exact Git marker. Root policy enables
capabilities separately. See [activation and rescue](docs/NGINX_MANAGER.md).
Retain pinned SSH, CI, Fleet, migration and runtime provenance gates.

Tab **HTTPS** sử dụng Certbot tại `/usr/bin/certbot` trên VPS chạy Nginx hệ thống.
Mở cổng 80 và 443 cho tên miền được cấp, giữ DNS trỏ đúng VPS và sao lưu
lineage cùng timer riêng khi chuyển máy. [Cấp và gia hạn chứng chỉ](docs/NGINX_MANAGER.md#chứng-chỉ-https-cho-tên-miền-riêng).


The AWS source release controller also installs nginx-manager-host.py and the exact
Git release marker atomically as private root files; both are journaled and restored
or removed during rollback. A mismatched source checkout blocks helper installation.

## Vá bảo mật sau review 2026-11-15

Đợt vá này **không phá vỡ tương thích** với deployment hiện có: mọi thay đổi đều fail-safe và
có đường lùi bằng biến môi trường. Bốn điểm cần biết trước khi deploy:

**1. Chính sách mật khẩu mới (bắt buộc).** `services/passwordPolicy.js` giờ áp dụng cho *mọi*
đường tạo/đổi mật khẩu, kể cả `POST /api/setup` và `POST /api/admin/users/:id/password`:

- tối thiểu **10 ký tự**, tối đa 72 byte UTF-8 (giới hạn bcrypt);
- ít nhất **2 nhóm** ký tự (chữ thường / chữ hoa / số / ký tự đặc biệt);
- không nằm trong danh sách mật khẩu phổ biến, không phải chuỗi lặp một ký tự;
- không chứa username, email hoặc họ tên của chính tài khoản.

Không có cơ chế "grandfather" cho mật khẩu cũ: mật khẩu đã đặt vẫn đăng nhập được, chỉ
chặn khi tạo mới. Nếu đang chạy script tạo user với mật khẩu ngắn, cập nhật script trước khi deploy.

**2. `TRUST_PROXY` giờ nghiêm ngặt ở production.** Nếu `NODE_ENV=production` mà `TRUST_PROXY`
trống, ứng dụng **không tin** `X-Forwarded-For` (trước đây mặc định là 1 hop). Deployment chuẩn
qua nginx phải đặt tường minh, ví dụ `TRUST_PROXY=1` hoặc tốt hơn là CIDR của proxy:

```
TRUST_PROXY=172.30.88.1/32   # hoặc số hop nếu proxy đổi IP
```

Nếu quên, log sẽ có cảnh báo `config.trust_proxy_defaulted_off` và rate limit theo IP sẽ đếm
theo IP của proxy. Đây là chủ ý: thà sai theo hướng chặt còn hơn cho client tự khai IP.

**3. Cookie phiên đổi tên thành `__Host-auth_token` ở production.** Tiền tố `__Host-` buộc
cookie phải `Secure`, `Path=/` và không có `Domain`, nên subdomain bị chiếm không thể ghi đè
phiên. Trong thời gian chuyển đổi, ứng dụng **vẫn đọc** cả tên cũ `auth_token` tới khi phiên
hết hạn/đăng xuất; cookie mới chỉ được phát hành khi người dùng đăng nhập lại.
Không có chuyển đổi tự động ở mỗi request; nên khuyến khích admin đăng xuất và đăng nhập lại.

**4. Kill-switch SSH ở tầng ứng dụng (chưa phải cô lập bí mật).**
`UPDATE_SSH_ENABLED=false` chặn luồng updater/VPS-worker mở SSH qua
`services/systemUpdates.js` và `services/vpsWorker.js`, nhưng **không tự tháo private key**
khỏi container. Cấu hình Compose hiện hành vẫn bind-mount key vào `app` và không chuyển
`UPDATE_SSH_ENABLED` từ file `.env` vào môi trường container. Chỉ đặt biến trong
`.env` **không kích hoạt được kill-switch** ở cấu hình Compose mặc định.

Muốn giảm blast radius RCE thực sự, cần một thay đổi Compose đã được duyệt riêng:
truyền `UPDATE_SSH_ENABLED=false` cho `app`, **tháo mount**
`/run/secrets/system_update_key` khỏi riêng service `app`, giữ key cho worker,
rồi kiểm tra `docker inspect` và smoke test vận hành. PR bảo mật này không thay đổi
`docker-compose.yml` để không vượt qua gate migration của production.

Ngoài ra `/api/auth/login/2fa` giới hạn 5 lần thử/challenge/5 phút. Google JWKS
có cache theo URL và `kid`, TTL mặc định 1 giờ (HTTP cache headers chưa được đọc).

### Admin Dashboard browser assets

Proxy /api/admin/assets/ to the application with the original session cookies
and bypass CDN and reverse proxy caches for this prefix. Keep the private,
no-store response header. The application includes admin-assets/ outside of
public/. Keep that directory outside the file root of Nginx or any other proxy.

When upgrading from a release that served Admin scripts from /js/ and /css/,
purge the old URLs from shared caches. Verify that an unauthenticated request to
/api/admin/assets/js/admin.js returns 401 and that former public URLs such as
/js/admin.js and /js/admin/users.js return 404. If rollback requires the
previous image, keep the removed public Admin paths denied at the reverse
proxy and roll forward to a fixed Dashboard build to restore Admin access.

## Build cục bộ và vận hành khi GitHub gián đoạn

Dùng [hướng dẫn tự sửa mã và phát hành](docs/LOCAL_DEVELOPMENT_RELEASE.md) để
kiểm tra một commit trên lab, ký và chuyển image Docker, hoặc chẩn đoán dự án
Compose qua SSH. Code Editor lấy cây Git từ updater qua các phần ZIP đã
xác minh trên kết nối SSH hiện có. Luồng Áp dụng Docker chạy kiểm thử bắt buộc
trên bản nháp đã xác nhận trước khi build và qua cổng xác minh cho primary.
Tệp chỉ dùng cho GitHub Actions, Android hoặc cấu hình host chờ quy trình
phát hành tương ứng. Gói cục bộ có quy trình xác minh riêng trước khi nhập
image; Fleet vẫn phát hành theo quy trình đã cấp quyền cho cụm.
## GitHub App và danh tính CI — 01/12/2026

Hệ thống nâng cao → GitHub → Cấu hình GitHub → GitHub App áp dụng cấu hình vault và đồng bộ biến repository `ISMD5_EDITOR_APP_IDENTITY` chứa App ID, bot ID/login, repository ID và revision công khai. Workflows lấy biến từ `vars`; không đặt nó từ PR input. Không có biến thì dùng bot legacy đã ghim, biến không hợp lệ chặn App PR. Không sửa biến để bỏ qua xác minh. Mất phản hồi khi áp dụng/khôi phục giữ dấu tác vụ trong vault và chặn dùng credential cho tới khi form tiếp tục đúng operation ID và xác minh lại biến. Giữ nguyên các gate CI, Lab, Fleet và Production. Chi tiết: `docs/GITHUB_APP_MANAGEMENT.md`.

## Nhật ký bổ sung của Trung tâm tác vụ

Xem cấu hình vùng lưu trữ, khóa ký và kiểm tra biên nhận ghi tại [Trung tâm tác vụ](docs/unified-task-center/architecture.md#durable-journal-trust-boundary). Trên AWS source runtime, hợp đồng Compose chấp nhận cấu hình này cho cả `app` và `vps-manager`. Mount `/var/lib/ismd5-task-journal/events` vào `/run/ismd5-task-journal` ở chế độ đọc/ghi. Mount tệp khóa riêng `/var/lib/ismd5-task-journal/hmac-key` ở chế độ chỉ đọc tại `/run/secrets/task_journal_hmac_key`. Ba biến môi trường tương ứng là `TASK_JOURNAL_PATH=/run/ismd5-task-journal/intents.ndjson`, `TASK_JOURNAL_HMAC_KEY_FILE=/run/secrets/task_journal_hmac_key` và `TASK_JOURNAL_EXTERNAL_VOLUME=true`. Tạo thư mục dữ liệu 0700 với UID của runtime và khóa ngẫu nhiên đọc được bởi runtime trước khi gắn. Lưu bản Compose trước khi áp dụng. Sau khi phiên bản hỗ trợ đã qua các cổng phát hành, xác minh hợp đồng và chỉ tái tạo hai dịch vụ ghi bằng đúng image đang chạy. Kiểm tra readiness và biên nhận nhật ký. Nếu khôi phục cấu hình, giữ lại nhật ký và khóa ký trên host.


## Website Crawler Chromium

Addon Website Crawler 1.3.0 có chế độ render Chromium tùy chọn. HTTP là mặc định và chạy với cấu hình hiện hành. Dùng [overlay Compose](deploy/compose.website-crawler.yml) trên một node app chạy vai trò `combined` trong lab. Yêu cầu Docker/host hỗ trợ Chromium sandbox có user namespaces, ít nhất 1,25 GiB RAM khả dụng trước crawl và ít nhất hai slot Core Jobs trên node.

1. Lấy `utils/docker/seccomp_profile.json` từ bản Playwright `v1.64.1` chính thức. Tạo profile worker bằng `python3 deploy/website-crawler/prepare-seccomp.py /path/playwright-seccomp.json > /path/crawler-seccomp.json`. Script xác minh checksum và cho phép lệnh `chroot` mà Chromium dùng trong user namespace. Chỉ định đường dẫn tuyệt đối của profile đã tạo trong `WEBSITE_CRAWLER_CHROMIUM_SECCOMP`. Worker chạy với Chromium sandbox, mạng `none` và toàn bộ Linux capability của container bị loại bỏ.
2. Đặt `WEBSITE_CRAWLER_CHROMIUM_USERS` thành danh sách ObjectId tài khoản được thử, cách nhau bằng dấu phẩy. Quyền addon của từng tài khoản vẫn được kiểm tra. `WEBSITE_CRAWLER_CHROMIUM_NODE` có thể ghim vào `VPS_NODE_ID` hiện có. Để trống sẽ dùng định danh Core Jobs của chính node gắn socket.
3. Thêm `-f deploy/compose.website-crawler.yml` vào lệnh Docker Compose vốn dùng để dựng node lab. Chạy `docker compose -f docker-compose.yml -f deploy/compose.website-crawler.yml config --quiet`, sau đó dùng cùng cặp tệp để build và khởi động service `website-crawler-chromium` và `app`. Kiểm tra cấu hình Docker thực tế có `NetworkMode=none`, sandbox hoạt động và app mở được socket Unix do worker tạo.
4. Cài hoặc nâng cấp gói Website Crawler lên 1.3.0. Chạy fixture Chromium thật và kiểm quyền, hủy, ZIP offline, cách ly egress và tác động lên HTTP. Xem [phạm vi kiểm thử](docs/WEBSITE_CRAWLER.md#chromium-thử-nghiệm).
5. Để tắt tiếp nhận pilot, bỏ danh sách tài khoản và áp dụng lại cấu hình app. Để gỡ worker, dừng service Chromium và khởi động lại app với bộ Compose ban đầu. Giữ dữ liệu addon để người dùng tải ZIP đã hoàn tất đến khi hết hạn thông thường.

## Code Editor Live Preview

**Xem trước trực tiếp** luôn hiện trong Code Editor. Nếu tài khoản chưa có cấu hình, nút mở hộp thoại **Tự cấu hình** và **Hướng dẫn thủ công**. Luồng tự cấu hình dành cho Production `https://quangit.pro`. Cần zone Cloudflare `quangit.pro` đã bật DNS Write, Nginx nạp `conf.d`, và `certbot.timer` đang hoạt động. Tác vụ tạo CNAME `preview.quangit.pro` theo chế độ proxy của apex, xác minh đường dẫn HTTP-01, cấp chứng chỉ riêng qua Certbot, cài gateway và timer dọn phiên. Sau khi kiểm HTTPS và phản hồi từ chối truy cập ẩn danh, tác vụ chỉ cấp quyền cho Admin đã yêu cầu. Bấm lại nút để kiểm tra kết quả. Giữ đường dẫn HTTP-01 truy cập được và cache CDN tắt cho vhost xem trước.

Tác vụ từ chối bản ghi DNS hoặc tệp cấu hình đang thuộc quy trình khác. Hộp thoại cập nhật theo từng bước và đóng sau khi máy chủ xác nhận tài khoản đã có quyền mở phiên. Khi một bước thất bại, xem bước được đánh dấu lỗi trước khi thử lại. Kiểm tra HTTPS thử lại các lỗi kết nối ngắn khi Nginx hoặc gateway vừa nạp cấu hình. Với cài đặt tự động, các tài khoản được cấp lưu ở `/www/backup/app-updates/admin-operations/editor-preview-managed.json`. Để ngừng cấp phiên mới, bỏ tài khoản khỏi tệp này sau khi đã dừng phiên; giữ nguyên cấu hình DNS và chứng chỉ nếu còn người dùng.

Tính năng mặc định tắt. Triển khai mã qua CI/CD, VPS Lab, Fleet và Production như các thay đổi core khác. Sau nghiệm thu Lab, chuẩn bị một vhost HTTPS riêng và cài mẫu `deploy/ismd5-code-editor-preview-gateway.service.example` cùng `deploy/nginx.code-editor-preview.conf.example`. Cổng gateway chỉ lắng nghe `127.0.0.1:3417`, gọi app chính qua cổng loopback 3000. Giữ cổng Docker của preview trong mạng riêng.

Trong cấu hình environment của app chính, đặt `CODE_EDITOR_PREVIEW_ORIGIN` là origin preview, và dùng cùng giá trị `editorPreviewOrigin` ở cấu hình host. Cấu hình môi trường systemd tại `/etc/ismd5/code-editor-preview.env` với `EDITOR_PREVIEW_ORIGIN` trùng origin preview và `EDITOR_PREVIEW_ADMIN_ORIGIN` là origin Admin chính. Gateway code được cài cùng nhóm helper, systemd đọc entrypoint qua LoadCredential để tránh mở quyền thư mục host. Tắt cache CDN cho vhost preview. Cài hai mẫu `deploy/ismd5-code-editor-preview-reaper.*.example` nếu host chưa có timer Private Staging. Dùng một timer cho cùng reaper; chạy `nginx -t`, kiểm thử dọn lease hết hạn và từ chối người truy cập chưa có vé trước khi bật `editorPreviewEnabled` cho tài khoản thử.

Khi đóng tính năng, dừng các phiên đang dùng từ Code Editor, tắt `editorPreviewEnabled` và dừng gateway, rồi gỡ vhost xem trước theo quy trình quản trị Nginx. Reaper dọn lease hết hạn theo nhãn. Với lỗi phát hành core, dùng quy trình rollback bản đã xác minh đang có.

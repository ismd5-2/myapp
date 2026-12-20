# Điều phối phát hành production · 1.135.0

Trong **Hệ thống → Phát hành → Cập nhật**, mở **Điều phối và thống kê phát hành**. Quyền xem là `updates.read`. Lưu chính sách cần `updates.write`, xác thực gần đây, đúng thế hệ nguồn GitHub, đúng revision và audit thành công. Nếu có người khác thay đổi nguồn hay chính sách, mở lại màn hình. AI chỉ dành cho admin đã xác thực lại và chỉ trả lời khi được yêu cầu.

## Trước khi bật tính năng

Bản đầu sử dụng luồng GitHub Actions và cách chuyển phiên bản tiêu chuẩn. Mặc định tắt tự quay lui, thông báo bổ sung, banner và tải trước GHCR. Tách biệt cấu hình từng repository và từng thế hệ cài đặt GitHub App. Chính sách, trạng thái điều phối và biên nhận tổng hợp dùng tài liệu riêng trong collection vận hành `taskcentersettings` đã được giữ lại khi phục hồi. Không sửa tài liệu cấu hình mặc định của Task Center.

### 01 · Đo lường

Biên nhận liên kết repository, run, attempt, SHA và trạng thái runtime. Thời gian mỗi bước dựa trên các mốc máy chủ. ETA dựa trên tối đa 10 lần triển khai thành công có bằng chứng. Ghi đỉnh CPU và RAM, tổng I/O thiết bị, số bước Docker dùng cache và số bước đã chạy. Đầu dò HTTPS trên loopback qua virtual host production cách nhau khoảng hai giây, bắt đầu tính sau HTTP 200 đầu tiên. Thời gian dò lỗi là ước tính từ máy chủ. Vẫn phải kiểm tra ngoài mạng, gồm cả readiness.

### 02 · Sao lưu và phục hồi

Mỗi lần chuyển bản cần một bản sao đầy đủ. MongoDB ghi EJSON theo lô 256 KiB, vẫn giữ nguyên thứ tự, kiểu BSON, chỉ mục và checksum. Dùng một luồng gzip cấp 1 cho checkpoint phát hành. Ghi số byte và số collection đã xử lý. Đo dung lượng tiết kiệm bằng kích thước tar sau giải nén trừ kích thước gzip. Số liệu này khác với dung lượng thực có thể thu hồi trên Docker.

Mỗi thao tác tự đọc và xác minh SHA-256. Chỉ tái sử dụng kết quả trong cùng lần thao tác khi dev, inode, size, mtime và ctime nanosecond còn khớp. Không dùng chuỗi incremental vì mỗi điểm quay lui cần tự phục hồi độc lập. Giữ kiểm tra CRC, chữ ký, dự phòng dung lượng, lease, xuất bản nguyên tử và kiểm tra lại sau xuất bản. Checkpoint chạy bằng ứng dụng **đang hoạt động**, nên bản triển khai đầu tiên còn dùng cách sao lưu cũ.

### 03 · Cache và GHCR

Phân loại từng thay đổi thành giao diện, backend, phụ thuộc, phiên bản, hạ tầng, migration hoặc ngoài runtime. Phân loại này chỉ bổ sung thông tin cho cổng kiểm tra hiện hành. Xem trước số ảnh đang dùng hoặc được bảo vệ bởi lịch sử, số ảnh dangling còn lại và giới hạn trên nếu xóa. Không tự prune. Lớp dùng chung làm cho số byte thực thu hồi có thể thấp hơn.

Tải trước là bước tùy chọn trên máy được quản lý. Đặt biến GitHub `ISMD5_GHCR_ATTEST=true` để ký digest đã vượt các bài kiểm tra. Chờ build, kiểm tra độc lập và chứng nhận preactivation cho đúng main. Trong bản checkout đáng tin cậy, dùng GitHub CLI có hỗ trợ xác minh attestations, jq và Docker. Cung cấp `GITHUB_REPOSITORY`, `GITHUB_REPOSITORY_ID`, `TARGET_SHA`, `GHCR_ADMISSION_EXPECTED_CERT_RUN_ID` và `GH_TOKEN` đọc bằng cơ chế bí mật hiện có. Chạy `bash scripts/ci/ghcr-prefetch.sh <github-login>` với token ngắn hạn chỉ đọc package qua stdin. Nếu bất kỳ bằng chứng nào thiếu, dừng. Tệp overlay nằm trong thư mục riêng tạm thời và bị hủy sau khi kiểm tra. Không sửa marker hoặc chạy container. Điều kiện chuyển hẳn sang registry vẫn theo [quy trình GHCR](GHCR_PRODUCTION_MIGRATION.md).

### 04–06 · Blue-Green, kết nối và phục hồi nhanh

1. Chỉ chọn Blue-Green khi ingress Fleet đang phục vụ, các máy dùng cùng Redis và kho chia sẻ, tất cả đều chạy bản đã hỗ trợ checkpoint nhiều máy. Kiểm tra trước tài nguyên, Compose, migration và nguồn. Các thay đổi hạ tầng hoặc migration cần quy trình riêng. Nếu thiếu điều kiện, chuyển lại chiến lược tiêu chuẩn trước lần triển khai thích hợp. Không bỏ qua điều kiện sao lưu.
2. Trong lúc giữ khóa backup, các máy chờ request ghi, cron và outbox kết thúc, xác nhận cùng lease. Đối chiếu đúng danh sách tiến trình và SHA trước khi ghi, kiểm tra lại trước khi xuất bản. Máy phụ tạm nhường việc nhận job, cron và gửi email cho primary. Marker tự hết hạn sau tối đa bốn giờ khi controller gặp sự cố. Khôi phục dữ liệu thủ công vẫn giới hạn một máy.
3. Blue là nhóm máy phụ chạy bản cũ. Chỉ dừng primary sau khi đã kiểm tra đường phục vụ của Blue và drain. Primary là Green. Xác minh Docker image, SHA, readiness, MongoDB, Redis, addon, phương thức đăng nhập, CSRF, quyền khách, static asset, bắt tay Engine.IO và provider. Các đường quản trị riêng vẫn gắn với primary. Kết nối mới dùng cùng khóa định tuyến cho HTTP và Socket.IO. Một số kết nối cũ có thể phải kết nối lại. Tác vụ ghi có thể bị từ chối trong lúc tạo checkpoint.
4. Nginx kiểm tra cấu hình, reload và xác minh membership. Khi lỗi, chuyển lưu lượng thông thường về máy phụ trước khi controller phục hồi image và helper theo nhật ký. Đọc `promotion.json` ở thư mục trạng thái Fleet để đối chiếu thời gian chuyển hoặc quay lại. Sau 100%, chỉ nhận lại peer đã cập nhật đúng SHA. Nếu thiếu bằng chứng, giữ trạng thái cần kiểm tra. Mục tiêu thời gian chuyển dưới 30 giây cần đo trên hạ tầng thật.

### 07 · Lịch và quyền điều phối

Chế độ mặc định do GitHub điều phối. Để chuyển sang thủ công, theo lịch hoặc chỉ bản vá, lưu chính sách trong Admin rồi đặt biến repository `ISMD5_RELEASE_OWNER=admin` trước khi có commit mới. Khi quay về tự động mặc định, chọn GitHub Actions và bỏ biến trên trước lần merge sau. Không đổi chủ điều phối khi CI hoặc deploy đang chạy. Chế độ thủ công không tự hủy workflow đã gửi.

Lịch áp dụng từ lần CI xác nhận bước **Delegate exact release to Admin** thành công cho main tương ứng. Vẫn phải qua bộ kiểm tra release và xác minh lại khi gửi. Ngày 1 là thứ hai, 7 là chủ nhật. Giờ kết thúc không bao gồm phút cuối, hai giờ giống nhau cho phép cả ngày. Khoảng qua nửa đêm tính theo ngày bắt đầu. Ngày cấm tính theo lịch địa phương. Không tự chạy khi quá 24 giờ kể từ lúc phát hiện, vượt ngưỡng online, đang bận, thiếu tài nguyên, CI chưa đạt, thay đổi phụ thuộc, migration hoặc hạ tầng. Bản vá phải cùng major và minor, patch tăng. Đích đã gửi hoặc bị khóa cần đối soát thủ công. Phiên bản mới thay thế đích cũ khi đánh giá lại.

### 08–09 · Theo dõi và cảnh báo

- Quan sát mỗi 30 giây trong 5, 10, 15 hoặc 30 phút. Mặc định cảnh báo khi lỗi 5xx trên 2% hoặc P95 tăng hơn 50% so với bản trước với ít nhất 50 yêu cầu API. Quan sát tối đa 20.000 yêu cầu mỗi khoảng trên primary. Theo dõi cả ba lần quá tải CPU/RAM trên 90%, ba lần mất readiness hoặc heartbeat và ba lần khởi động lại trong năm phút. Khi thiếu mẫu quá 90 giây, chuyển sang kiểm tra thủ công.
- Chỉ yêu cầu quay lui mã một lần khi được bật, đã khóa bản lỗi, còn đúng SHA và lần chạy, CI và bằng chứng rollback còn hợp lệ, migration tương thích, không thay đổi migration, không có thao tác xung đột và đã ghi audit. Giữ nguyên dữ liệu nghiệp vụ. Nếu mất hẳn tiến trình, sử dụng controller phục hồi và nhật ký trên máy chủ. Bộ giám sát trong ứng dụng cần tiến trình hoạt động.
- Tùy chọn thông báo dùng kênh hệ thống của quản trị viên, email và Web Push phụ thuộc tùy chọn nhận. Telegram yêu cầu liên kết bot và bật kênh. Thiết bị Android cần có kênh push tương thích. Banner song ngữ nhắc lưu biểu mẫu, không ép tải lại. Đếm ngược trước yêu cầu theo lịch, tự hết hạn nếu mất kết nối.

### 10–12 · Canary, tư vấn và thống kê

Canary đi từ nhóm quản trị đến 5%, 10%, 25%, 50% và 100%. Tùy chọn nhóm thử nghiệm dùng cookie `qvps_preview=1` chỉ để định tuyến. Mỗi bước chờ 10–180 giây. Cần đủ mẫu cả hai nhóm trước 100%, sau đó cần đủ mẫu Green. Dừng khi Green vượt 2% lỗi, cao hơn Blue quá 1 điểm phần trăm hoặc P95 vượt cả 250 ms và 1,5 lần Blue. Thiếu mẫu cũng dừng. Log tạm chỉ ghi mã nhóm, HTTP status và thời gian, tối đa 4 MiB được đọc mỗi bước.

Điểm rủi ro là quy tắc phân loại cục bộ. AI chỉ nhận nhóm thay đổi, mã lỗi được phép và số liệu tổng hợp sau khi admin xác nhận. Giữ hạn mức, nhật ký và cấu hình nhà cung cấp hiện có. Không gửi nội dung request, log thô hoặc khóa. Không dùng lời khuyên AI để cấp quyền triển khai.

Bảng thống kê xem 7, 30, 90 ngày hoặc khoảng ngày UTC. Lưu tối đa 365 lần chạy có bằng chứng trên mỗi thế hệ nguồn, biểu đồ tối đa 30 lần. So sánh hai lần chạy theo SHA, thời gian, cache, đĩa, CPU, RAM, P95, 5xx và downtime. Dấu gạch ngang biểu thị chưa có phép đo. MTTR chỉ tính các lần xác minh phục hồi thành công có mốc thời gian phục hồi.

## Kiểm tra trước khi mở rộng

- Chạy Fast CI, kiểm thử giao diện `test/browser/ui6-update-management.browser.test.js`, thử khôi phục MongoDB riêng theo fixture backup roundtrip và task boundary.
- Dùng `python3 test/integration/release-traffic-lab.py` với PHP và nginx cục bộ, hoặc chỉ định đường dẫn bằng `NGINX_BIN`. Bài thử dùng hai origin giả lập, kiểm tra chuyển tải, giữ nhóm và quay lại. Nghiệm thu phiên đăng nhập người dùng, kết nối WebSocket dài, hàng đợi, provider và kênh thông báo cần môi trường có quyền tương ứng.
- Kiểm tra biên nhận GitHub, SHA, `/api/system/health`, `/api/system/ready` và trạng thái Fleet sau deploy. Chỉ mở rộng khi có bằng chứng phù hợp.

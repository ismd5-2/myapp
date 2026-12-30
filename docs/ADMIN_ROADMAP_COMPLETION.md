# Admin Dashboard và bằng chứng vận hành

## Sự cố

Trong **Hệ thống → Giám sát & sự cố → Sự cố**, năm thẻ lọc nhanh đếm hồ sơ đang hoạt động trên toàn hệ thống. Các thẻ có thể trùng nhau. Ví dụ, một hồ sơ nghiêm trọng đã quá hạn xuất hiện ở cả hai thẻ. Chọn một thẻ để thay bộ lọc hiện tại. Chọn lại để bỏ lọc nhanh. **Xóa bộ lọc** cũng đặt lại thứ tự. Khi xem một nhóm, mở **Tất cả nhóm** để trở về danh sách chung.

Ở chế độ **Theo nhóm**, tổng hồ sơ bao gồm mọi thành viên khớp điều kiện. Chọn số hồ sơ để xem từng người phụ trách và hạn xử lý. Chuyển sang **Từng hồ sơ** để chọn riêng từng mục. **Chọn toàn bộ kết quả** gồm mọi hồ sơ khớp bộ lọc trên các trang, kể cả trong nhóm. Kiểm tra số lượng và nội dung đề xuất trước khi cập nhật hoặc chuyển hồ sơ đã giải quyết vào Thùng rác.

Với quyền `incidents.write`, chọn **Nhận xử lý** trên hồ sơ chưa giao, xác nhận và xác thực lại nếu cần. Máy chủ lấy người nhận từ phiên hiện tại và giữ nguyên hạn, trạng thái. Nếu hồ sơ đã đóng hoặc được nhận ở phiên khác, hệ thống từ chối thao tác. Mở **Việc của tôi** để kiểm tra. Để trả lại hồ sơ, mở **Chỉnh phân công**, chọn **Chưa phân công** rồi lưu. Các thay đổi được ghi vào Diễn biến và nhật ký kiểm toán.

Mở tên sự cố để xem nguồn, mã lỗi và các mốc thời gian. Biểu tượng sao chép ở đầu bảng chi tiết lấy liên kết đến đúng hồ sơ. Người mở cần quyền `incidents.read`. Với `system.read`, có thể theo Request ID sang nhật ký hoặc Trace ID sang truy vết khi có mã hợp lệ. Hãy kiểm tra thực tế trước khi đóng sự cố.

Nhóm đã duyệt có thể tạm im email trong 15, 60, 240 hoặc 1.440 phút. Thay đổi dùng revision, xác thực lại và nhật ký kiểm toán. Bản ghi sự cố, log, số lượt phát sinh và hành động khắc phục vẫn tiếp tục. Nếu truy vấn chính sách MongoDB thất bại, luồng gửi email tiếp tục theo cấu hình hiện hành.

Một hồ sơ mở lại ghi lần tái phát, thời điểm giải quyết trước đó và SHA được quan sát. Dòng thời gian hiển thị mốc deploy trùng SHA khi có dữ liệu, log và kiểm toán trùng request ID, cùng thay đổi cấu hình gần thời điểm trên cùng SHA. Các mốc cấu hình gần nhau phục vụ điều tra. Danh sách hỗ trợ sắp theo lượt tái phát hoặc thời gian tồn đọng và lưu bộ lọc theo tài khoản.

## Website và Search Console

**Website → SEO → Sửa hàng loạt** cho chọn URL và các trường cần chỉnh. Chuyển hướng nhập mỗi dòng theo dạng nguồn, đích, mã HTTP. Xem từng thay đổi cùng bản xem trước metadata rồi lưu vào bản nháp theo revision. Từ bản nháp, dùng quy trình xem trước, xác thực lại và xuất bản hiện có. Có thể chọn bản đã xuất bản trong Lịch sử để tạo bản nháp phục hồi.

Sau deploy, kiểm tra trang chủ, lô URL đầu tiên theo danh mục SEO, robots.txt và sitemap.xml. Trước và sau khi đo, readiness công khai phải báo đúng SHA. Tổng quan báo lỗi mới trên đường dẫn có mốc đối chiếu. Mốc đo đầu tiên tạo đường cơ sở theo origin, môi trường và SHA.

Search Console dùng quyền đọc. Cấp tài khoản dịch vụ quyền đọc trên thuộc tính Google Search Console đã xác minh. Trong **Admin → Hệ thống → Cấu hình → Cấu hình theo khóa**, tìm hai khóa `seo_search_console_property` và `seo_search_console_service_account_credential`. Nhập thuộc tính theo URL gốc có dấu / cuối hoặc dạng sc-domain, và JSON tài khoản dịch vụ dưới dạng base64 vào trường bí mật. Xem trước và áp dụng cả hai thay đổi. ISMD5 mã hóa thông tin xác thực trước khi lưu. Tài khoản cấu hình cần quyền settings.write và seo.write. Cài đặt native có thể cấp `SEARCH_CONSOLE_PROPERTY` và `SEARCH_CONSOLE_SERVICE_ACCOUNT_B64` cho tiến trình khi chưa lưu hai khóa trên.

Trong tab **Search Console**, xem lượt nhấp, hiển thị, CTR, vị trí và các trang/truy vấn hàng đầu Google trả về cho 7, 28 hoặc 90 ngày. Kiểm tra chỉ mục hiển thị trạng thái phiên bản Google đã thu thập. Giao diện phân biệt chưa kết nối, thiếu quyền, thiếu dữ liệu và dữ liệu cũ. [Search Analytics](https://developers.google.com/webmaster-tools/v1/searchanalytics/query) · [URL Inspection](https://developers.google.com/webmaster-tools/v1/urlInspection.index/inspect)

## Vận hành, quyền và Cửa hàng

- **Tổng quan** có hồ sơ SHA đang chạy, lịch sử deploy và quay lui theo dữ liệu có sẵn, biên nhận trình soạn mã của chính người xem và lối mở log. Trạng thái nhà cung cấp, SMTP, TLS, kho sao lưu và đường triển khai dùng các nguồn kiểm tra hiện có. Việc cần xử lý hiển thị tên sự cố theo ngôn ngữ và quyền của người xem. Mở **Trung tâm tác vụ → Quản lý Worker** để xem trạng thái và công việc của các tiến trình hàng đợi. Người có quyền đọc VPS Fleet cũng thấy worker Fleet. Tiến trình mất nhịp trên 30 giây hiện là mất kết nối, còn bản ghi được giữ 24 giờ để đối chiếu.
- **Máy chủ và tự động hóa** xem quy tắc, máy mục tiêu, việc chờ và việc đang chạy trước khi đổi trạng thái tạm dừng. Biên nhận gắn tài khoản, phiên, revision, cấu hình và thời hạn. Lịch sử ghi lý do và trạng thái đích.
- **Người dùng** có hồ sơ liên quan của phiên, ticket, đơn, giao dịch ví và quyền Addon theo quyền đọc. Xem nguồn quyền hiệu lực và các quyền thêm hoặc bỏ trước khi lưu.
- **Trung tâm cấu hình** hiển thị giá trị trước/sau đã che theo quy tắc hiện có. Khôi phục cả bản thay đổi qua quy trình xem trước và so sánh revision.
- **Cửa hàng → Đối soát** đọc từng trang đơn cùng sổ ví và quyền từ một ảnh chụp MongoDB. Đối chiếu ID, số tiền, loại giao dịch và trạng thái cấp quyền. Kết quả dẫn đến hồ sơ đơn gốc.
- **Feature Flags** có kiểm tra tài khoản thuộc phạm vi bật thử và liên kết đến các sự cố của SHA đang chạy. Tổng quan lưu góc làm việc theo tài khoản và giới hạn lối tắt theo quyền.

## Diễn tập phục hồi

Bài kiểm thử test/integration/admin-roadmap-recovery.test.js dùng MongoDB replica set, thư mục sao lưu tạm, Redis, khóa và tài khoản giả lập trên loopback. Nó tạo bản sao, kiểm checksum, phục hồi vào cơ sở trống, giải nén mã nguồn và runtime, khởi động ứng dụng, đăng nhập và xác nhận worker xử lý việc đã phục hồi. Thời gian đo bắt đầu sau khi tạo bản sao. Bằng chứng này tách biệt với DNS/TLS public, khóa lưu độc lập và gói sao lưu production cụ thể.

Từ 1.126.0, bài diễn tập còn kiểm tra hàng đợi bị giữ qua khôi phục và chặn tắt bảo trì sớm. Lab xác nhận kết quả quét CoreJob và CronRun, đối chiếu tác vụ thử duy nhất, duyệt xử lý hàng đợi rồi mới tắt bảo trì. Xem [cách đối soát và ký biên nhận dịch vụ](RECOVERY_CENTER.md).

Để chạy lại trên lab, dùng hai MongoDB replica set trống ở 127.0.0.1:37317 và 127.0.0.1:37318, Redis ở 127.0.0.1:37338 và để trống cổng 37339 cho ứng dụng. Đặt giới hạn tệp mở MongoDB tối thiểu 65.536 như Compose production. Dùng khóa JWT và TOTP giả lập, BACKUP_ROOT từ `mktemp -d /tmp/qit-admin-full-recovery.XXXXXX`, APP_URL=http://127.0.0.1:37339 và MONGO_URI=mongodb://127.0.0.1:37317/app_ci_roadmap_recovery_source. Đặt RELEASE_SHA theo checkout và ADMIN_ROADMAP_RECOVERY_LAB=1. Chạy `node --require ./test/helpers/env.js --test --test-force-exit test/integration/admin-roadmap-recovery.test.js` rồi lấy dòng RESTORE_EVIDENCE làm biên nhận lab.

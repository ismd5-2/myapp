# Database & Index Health

Core 1.21.0. Mở Admin → Hệ Thống Nâng Cao → Database & Index Health.

## Chỉ số
- Kết nối ứng dụng với MongoDB và độ trễ ping.
- Document count, data size, allocated storage size và index size của database/collection; kích thước từng index.
- Index thiếu, TTL drift, option conflict, index dư: dùng lại Repair Tools cho model đã đăng ký trong runtime core/addon đang hoạt động. Dashboard không require thêm model chưa nạp, tránh side effect auto-create/auto-index của Mongoose.
- serverStatus: số kết nối và operation counters/rate trung bình giữa hai mẫu. Đây là số liệu toàn MongoDB instance, không phải riêng database QuangIT.
- Không thu thập nội dung document, query text hoặc profiler. Không bật MongoDB profiling và không tự kill operation.
- Collection count là thống kê metadata MongoDB; không phải full count scan. Storage/data/index size là các đại lượng khác nhau, không thay thế cho dung lượng trống ổ đĩa VPS.

## Lấy mẫu và lưu giữ
- Server lấy mẫu mỗi 5 phút, độc lập với trình duyệt; start/stop theo lifecycle.
- HTTP tải ban đầu/làm mới/kết nối lại. Socket.IO shared App.socket chuyển snapshot tới người có database.read. Không AJAX polling.
- Coalesce request đồng thời, cache 60 giây; force refresh có khoảng cách tối thiểu 10 giây.
- DatabaseHealthSample lưu một mẫu đầu tiên mỗi giờ; unique bucket và TTL expiresAt 30 ngày. Mẫu tổng dung lượng được giữ sau restart.
- Growth so với mẫu gần nhất ở hoặc trước thời điểm 24 giờ trước; chưa đủ lịch sử thì hiện chờ, không giả định tăng trưởng bằng 0. Bảng dùng mẫu cuối theo ngày, giờ hiển thị theo trình duyệt.
- Số collection kiểm tra tối đa 500, mỗi lệnh metadata maxTimeMS 2500 ms; quét collection/index có ngân sách khoảng 20 giây. Phần chưa quét hoặc không đủ quyền phải báo thiếu số liệu, không hiện 0 thay cho dữ liệu không có.
- Rate chỉ xuất hiện sau hai mẫu có counters hợp lệ và được reset khi uptime/counters giảm.

## Quyền và sửa chữa
- database.read cho xem metrics. Tài khoản chỉ có quyền này có thể mở Hệ Thống Nâng Cao nhưng không chạy repair.
- Sau sửa index, xóa cache databaseHealth để lần đọc kế tiếp có số liệu mới.
- repair.write cho sửa index, dùng POST /api/admin/core/repair/missing_indexes/run, App.confirm, SystemTask và Audit hiện có.
- Không syncIndexes, không drop index dư, không sửa xung đột unique/sparse/partialFilter/collation.
- TTL drift đi kèm option conflict được báo conflict và bỏ qua sửa TTL.

## MongoDB privileges
dbStats, listCollections, collStats/listIndexes cần quyền database tương ứng. serverStatus cần quyền giám sát instance; tài khoản bị thiếu quyền vẫn xem được metrics database có sẵn và nhận permission_denied cho metrics instance. Không tự thay đổi MongoDB role hoặc dùng tài khoản root thay thế.

API: GET /api/admin/core/database-health (tùy chọn force=1).
Socket event: core:database-health, lọc người nhận bằng Permission Engine và hiệu lực session.

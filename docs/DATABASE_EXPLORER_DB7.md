# DB7 · Thư viện truy vấn và phân trang

Trong Quản lý Database, chọn database và collection rồi mở Truy vấn. Hộp gợi ý lấy tên và kiểu từ các trường đã được trả về. Chọn điều kiện Hôm nay theo ngày trên thiết bị hoặc cửa sổ 24 giờ, 7 ngày hay 30 ngày liên tục. Thời điểm chốt và múi giờ giữ nguyên khi chuyển trang và xuất. Mỗi lần bấm Chạy sẽ tính thời điểm mới.

## Mẫu và lịch sử

1. Ví dụ, đặt điều kiện `status eq error` và `time` trong 24 giờ qua. Thử chạy, đặt cột và thứ tự.
2. Mở Thư viện truy vấn và chọn Lưu thành mẫu. Đặt tên “Lỗi VPS 24 giờ qua”. Không đưa thông tin riêng tư vào tên mẫu.
3. Mẫu mới ở chế độ riêng tư. Chủ sở hữu có thể đổi tên, chia sẻ, dừng chia sẻ hoặc xóa. Tài khoản khác chỉ có thể mở, đánh dấu yêu thích hoặc tạo bản sao riêng của mẫu được chia sẻ. Lịch sử của mỗi tài khoản tự hết hạn sau 30 ngày.
4. Khi mở lại, điền các tham số và chạy. Mẫu lưu cấu trúc, điều kiện có mặt hoặc thiếu, khoảng thời gian tương đối và một số mã trạng thái thông dụng. Giá trị nhập tự do, từ khóa tìm ID và mốc giờ cũ không được lưu. Mẫu của tài khoản khác không cấp quyền truy cập dữ liệu.

`database.query.read` kiểm soát truy vấn và truy cập thư viện theo tài khoản, database và collection. Chia sẻ cần `database.query.share`. Lệnh thay đổi thư viện kiểm tra phiên xác thực gần đây và ghi nhật ký. Máy chủ kiểm tra lại quyền mỗi lần mở mẫu, chạy hoặc xuất. Collection nội bộ `databasequerytemplates` được loại khỏi Explorer và luồng chuyển dữ liệu.

## Kết quả

- Thông tin sau truy vấn cho biết số dòng của lần tải, thời gian đọc phía máy chủ và trạng thái giới hạn. Chế độ số trang vẫn dùng vị trí với tổng số tối đa 100.000 bản ghi. Cuộn theo nhiều cột dùng hướng từng khóa và `_id` để phân biệt khóa trùng. Giá trị null và trường thiếu được xếp chung. Không bảo đảm ảnh chụp nhất quán nếu dữ liệu thay đổi giữa các lần đọc.
- Máy chủ mã hóa và xác thực con trỏ 15 phút theo tài khoản, môi trường, truy vấn, phép chiếu, thứ tự và kích thước lô. Nếu gặp đường dẫn mảng, kiểm tra đa khóa vượt thời gian, con trỏ quá lớn hoặc dịch vụ chưa có khóa phù hợp, hệ thống dùng phân trang theo vị trí. Khi con trỏ hết hạn, chạy lại từ đầu.
- Xuất kết quả JSON yêu cầu cả quyền truy vấn, `database.export` và phiên xác thực gần đây. Lệnh xuất chạy lại bộ lọc, cột và ô tìm ID đã áp dụng. Dữ liệu đã che theo quy tắc hiển thị, tối đa 1.000 bản ghi và 2 MiB. Vượt giới hạn sẽ từ chối toàn bộ tệp. Nhật ký lưu số dòng và kích thước.

## Xác minh và quay lui

Kiểm thử với replica set DB3 riêng trong các bài `database-library` và `database-workbench-mongo`. So sánh ID theo thứ tự với MongoDB trên dữ liệu cố định. Trước khi quay lui về DB6, dừng thao tác thư viện và giữ nguyên quy tắc ẩn collection nội bộ ở bản quay lui hoặc cách ly collection này. Vô hiệu hóa quyền chia sẻ không còn dùng. Dữ liệu nghiệp vụ không cần chuyển đổi.

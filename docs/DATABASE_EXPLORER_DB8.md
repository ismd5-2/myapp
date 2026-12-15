# DB8 · Phân tích cấu trúc collection

Mở Documents → Cấu trúc collection. Chọn số lượng rồi bấm Lấy mẫu. Cần `database.documents.read` ngay cả khi đọc lại lịch sử. Tên chỉ mục chỉ hiển thị cho người có `database.index.read`. Cảnh báo khác kiểu dựa trên model Mongoose đã nạp cho đúng database. Không suy ra quan hệ từ nội dung bản ghi.

## Đọc kết quả

- Máy chủ đọc theo ID tăng dần, mặc định 100, tối đa 500 bản ghi. Mỗi lượt có ngân sách 2 giây và 8 MiB BSON. Số dòng đã đọc, thời gian lấy mẫu và lý do dừng đi kèm báo cáo. Mẫu thiên về các ID đầu tiên.
- Hiện diện tính cả null. Với 85 chuỗi, 5 null và 10 bản thiếu trường trên 100 bản ghi, cột Hiện diện là 90%, cột thiếu là 10. Mỗi kiểu được đếm một lần trên mỗi bản ghi cho từng đường dẫn. Một mảng có thể góp nhiều kiểu. Với `items[].price`, một bản ghi có nhiều giá vẫn chỉ tính hiện diện một lần.
- Giới hạn 300 đường dẫn, độ sâu 6, 50 phần tử mỗi mảng và 8.000 lượt duyệt mỗi bản ghi. Nếu duyệt chưa hết, số thiếu không xác định. Chỉ các trường an toàn được gửi vào gợi ý. Trường mô hình có `ref` được hiển thị theo khai báo.
- Lịch sử giữ thống kê tổng hợp 30 ngày. Chọn một trong 20 lần lấy mẫu gần nhất rồi lấy mẫu lần nữa để so sánh. Chênh lệch giữa hai mẫu cần được kiểm tra lại trên dữ liệu liên quan trước khi sửa.

## Dữ liệu cho phân tích chỉ mục

Lần mở trang đầu Advisor, không lọc tên, ghi nhận collection cần theo dõi. Bộ thu dùng lịch Database Health mỗi 5 phút, ghi nhiều nhất một mẫu mỗi giờ và mỗi collection. Tối đa 64 collection mở gần nhất trong 30 ngày, ngân sách 5 giây mỗi lượt ngoài thời gian hoàn thành lệnh đang chạy. Mẫu hết hạn sau 31 ngày. Lưu mã băm tên nút, tên và khóa chỉ mục đã lọc, số lượt truy cập, mốc bắt đầu và dung lượng nếu có quyền. Không lưu điều kiện lọc chỉ mục hoặc tài liệu nguồn. Khoảng bị thiếu hoặc không có quyền phải được xem là chưa quan sát.

Khi quay lui, giữ hai collection thống kê nội bộ ngoài Explorer cũ hoặc cách ly trước. Dừng bộ thu bằng bản ứng dụng đã xác minh trước DB8. Bản ghi nghiệp vụ không thay đổi. Thử lại bằng nhóm kiểm thử `database-profile` trên replica set DB3 riêng.

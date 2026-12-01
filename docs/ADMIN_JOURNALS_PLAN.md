# Rà soát và nâng cấp nhật ký quản trị QuangIT

Đối chiếu ngày 01/12/2026 với `ismd5-2/myapp` tại `8c17e72`. Phạm vi gồm hai mục trong Admin → Hệ thống → Nhật ký.

| Ưu tiên | Hiện trạng trên main | Thay đổi và tiêu chí nghiệm thu |
| --- | --- | --- |
| P0 | Nhật ký hệ thống chỉ giữ 50 dòng trên giao diện. Hai sự kiện giống nhau trong cùng mili giây có thể bị gộp dù có ID riêng. Tải HTTP thành công cũng bật chấm realtime. | Phân trang phía máy chủ, giữ mỗi ID riêng, xem được trang cũ và trang cuối. Chấm realtime phản ánh socket. Giao diện phân biệt sự kiện realtime chưa lưu với lịch sử trong MongoDB. |
| P0 | Audit tự vẽ lại khi nhận sự kiện mới, làm gián đoạn đọc chi tiết và có thể hủy truy vấn đang chạy. Danh sách truyền cả diff và metadata. | Tóm tắt theo trang, đọc chi tiết theo ID khi mở. Báo dữ liệu mới qua nút Làm mới, giữ trang và chi tiết đang đọc cho tới khi người vận hành làm mới. Hủy yêu cầu chi tiết khi đóng hoặc rời màn hình. |
| P1 | Nhật ký hệ thống thiếu tìm kiếm toàn bộ lịch sử và lọc theo mã tương quan. Tìm kiếm audit bỏ qua email, username và IP đã lưu. Thời gian hệ thống hiện UTC dù bộ lọc nhập theo giờ trình duyệt. | Tìm theo thông điệp, đường dẫn và mã tương quan. Tra cứu chéo hai nhật ký theo Request ID khi có quyền đọc cả hai. Lọc nhật ký hệ thống theo Trace ID. Mốc hiển thị khớp múi giờ trình duyệt; JSON chi tiết giữ timestamp nguồn. |
| P1 | Dữ liệu audit cũ có thể mang giá trị nhạy cảm trong các dòng diff đã lưu theo cấu trúc cũ. | Áp dụng che dữ liệu ở API trả về, giữ tên trường và bằng chứng thay đổi. Kiểm thử dữ liệu cũ, quyền HTTP/socket, phân trang, mobile và điều hướng tới bản ghi liên quan. |

Giữ tương thích API danh sách/cursor đang dùng và quy trình lưu trữ hiện tại. Nghiệm thu bằng MongoDB/Chromium cách ly, kiểm tra hướng dẫn Việt/Anh và Fast CI. Bản ghi thực tế và trạng thái phát hành được xác minh riêng theo SHA.

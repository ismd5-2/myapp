# Hành trình người dùng

Trong trang quản trị, mở **Giám sát & Quản lý API** rồi chọn **Hành trình người dùng**. Tính năng có từ phiên bản 1.142.0.

## Kiểm tra một lượt

1. Đọc tên chế độ trên màn hình. **Chỉ đọc** kiểm tra trang đăng nhập và tình trạng dịch vụ trên máy phục vụ. Kết quả này chưa xác nhận đăng nhập, tải tệp hoặc đường truyền từ thiết bị của khách.
2. Chọn **Chạy thử** nếu có quyền thao tác. Sau khi lượt thử kết thúc, xem thời gian của từng bước. Nếu có lỗi, xem tên bước và mã lỗi để biết cần kiểm tra ở đâu.
3. Xem lại tối đa 20 lượt gần nhất của chế độ đang dùng. **Đã phục hồi** cho biết lượt thử đã đạt sau một lượt lỗi. Các lần lặp của cùng lỗi được gộp trong Trung tâm sự cố.

Ở **Môi trường thử**, hành trình còn đăng nhập bằng tài khoản thử, mở hồ sơ, gọi API, tải một tệp mẫu lên và xuống, so sánh nội dung, dọn tệp và đăng xuất. Nếu xuất hiện cảnh báo về tệp còn lại, lượt sau sẽ kiểm tra tệp đó trước khi tạo tệp mới.

## Bật và dừng lịch

Lịch mặc định tắt. Chọn **Bật lịch 5 phút** và xác nhận để kiểm tra định kỳ. Chọn **Dừng lịch** để ngừng các lượt tiếp theo. Lượt đang chạy sẽ hoàn tất và dọn tài nguyên thử.

Nếu có thông báo trạng thái đã thay đổi, chọn **Làm mới** và kiểm tra trạng thái hiện tại trước khi thao tác lại.

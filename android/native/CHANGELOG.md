# ISMD5 Native

## Chưa phát hành

- Soạn thông báo cho một tài khoản, chọn nhóm và mức độ, xem trước rồi xác nhận gửi ngay hoặc hẹn giờ. Kiểm tra lại người nhận trước khi xếp hàng.
- Chọn khoảng ngày trong thống kê website, xem khách trực tuyến, xu hướng từng ngày, loại thiết bị và phân bố theo trình duyệt hoặc hệ điều hành. Chỉ hiển thị số liệu tổng hợp.
- Xem tiến độ lô thư, tìm lượt gửi theo địa chỉ, lọc theo trạng thái, thử lại một lượt lỗi hoặc hủy một lượt đang chờ. Đọc lại trước khi ghi, yêu cầu email.write và xác nhận, không thử lại kết quả chưa rõ.
- Xem trạng thái bảo vệ, mẫu lưu lượng, hạn mức hiện hành so với mặc định, thời hạn dừng đăng ký hoặc tải tệp và thay đổi tỷ lệ lỗi quanh mốc triển khai, cập nhật chính sách. Chỉ đọc và không lưu cấu hình nhạy cảm trong giao diện.
- Xem tổng hợp webhook trong 24 giờ, xu hướng trong 7 hoặc 30 ngày, lọc lượt gửi theo 24 giờ hoặc điểm nhận và kiểm tra từng lần thử. Giới hạn thông tin lịch sử ở thời gian và mã HTTP. Không hiển thị URL, nội dung, lỗi thô hoặc phản hồi từ điểm nhận.
- Soạn một bản dịch hoặc chọn gợi ý trên cùng trang để tạo nháp riêng. Xem lại, xuất bản hoặc hủy bản nháp sau khi xác nhận. Không ghi đè nháp có sẵn. Chặn xuất bản khi nguồn, mã nháp hoặc phiên bản đã đổi.
- Tra cứu bản dịch theo bộ lọc, đối chiếu nguồn và gợi ý, ẩn hoặc hiện ngôn ngữ, chọn chế độ dịch, tạm dừng hoặc tiếp tục dịch. Chặn ẩn ngôn ngữ mặc định hoặc cuối cùng và xác nhận các thao tác có thể phát sinh phí.
- Xem thống kê Cron, lọc theo tác vụ và trạng thái, xem chi tiết lịch, dự báo 5 mốc chạy tiếp theo và tìm lịch sử theo nguồn hoặc từ khóa. Chỉ gửi thiết lập thời gian cho API dự báo. Không chạy tác vụ hoặc gửi cấu hình HTTP.
- Tạo bản nháp sản phẩm ẩn, sửa mô tả, thay nội dung bàn giao cho đơn mới, đưa sản phẩm ẩn chưa bán hoặc danh mục trống vào thùng rác. Kiểm tra phiên bản khi sửa, xác nhận trước khi gửi và yêu cầu cả commerce.write lẫn trash.write khi đưa vào thùng rác. Không xóa vĩnh viễn.
## Android 0.11.0 · Mã phiên bản 21 · 31/12/2026

- Trong Hồ sơ, bật thông báo trên điện thoại rồi chọn Thông báo thời gian thực. Kết nối trực tiếp nhận tín hiệu từ máy chủ và kiểm tra lại hộp thư. Có nút dừng trên thông báo thường trực và lịch kiểm tra định kỳ dự phòng.
- Quản trị có thể tìm và lọc sự cố, xem mức độ, người phụ trách và hạn xử lý. Có thể nhận sự cố chưa phân công hoặc trả lại sự cố mình đang phụ trách.
- Hàng đợi có bộ lọc trạng thái, xác nhận chạy lại hoặc hủy tác vụ theo quyền. Không hỗ trợ lệnh cho tác vụ database.process.
- Người dùng và quản trị có thể tìm phiếu hỗ trợ theo trạng thái. Quản trị có thêm bộ lọc người phụ trách. Xem [hướng dẫn](../../docs/ANDROID_NATIVE_UI.md).

## Android 0.10.0 · Mã phiên bản 20 · 31/12/2026

- [ISMD5 Native 0.10.0](../../docs/ANDROID_NATIVE_UI.md) thêm tùy chọn nhận thông báo định kỳ khi ứng dụng ở nền. Hộp thư tìm theo từ khóa, nhóm và trạng thái trên máy chủ. Lệnh đánh dấu tất cả đã đọc có bước xác nhận.
- Xử lý văn bản, JSON, Base64, URL, mã định danh, thời gian và QR ngay trên điện thoại khi tiện ích được bật và tài khoản có quyền.
- Lưu mã QR dạng PNG vào thư viện từ Android 10. Lọc lịch sử đơn hàng theo trạng thái. Kết hợp loại sản phẩm với từ khóa trong Quản trị.
- Bổ sung quyền kiểm tra trạng thái mạng cho tác vụ nền trên Android 14 trở lên.
- Quản trị có thể tìm và chỉnh sửa sản phẩm, lọc đơn, xem chi tiết và xác nhận hoàn đơn VND đủ điều kiện vào ví. Ứng dụng kiểm tra lại dữ liệu trước khi ghi.
- Hiển thị đúng đơn vị XTR trên đơn Telegram Stars và giới hạn thao tác hoàn ví ở đơn VND.

## Android 0.9.0 · Mã phiên bản 19 · 27/12/2026

- [ISMD5 Native 0.9.0](../../docs/ANDROID_NATIVE_UI.md) cho phép tìm sản phẩm, sửa giỏ, kiểm tra báo giá, thanh toán bằng ví, xem đơn hàng và quyền sử dụng đã mua. Nếu cần xác minh lại, người mua phải xem lại giỏ và xác nhận lần nữa.
- Xem số dư sau giao dịch, tạo yêu cầu nạp tiền, xem hướng dẫn chuyển khoản, chia sẻ liên kết giới thiệu và chuyển hoa hồng về ví. Bật, tắt và ghim tiện ích ngay trong ứng dụng.
- Tạo, trả lời, mở lại và đánh giá phiếu hỗ trợ. Chọn tối đa năm ảnh cho mỗi lần gửi. Có thể đổi tên và gỡ Passkey trong Hồ sơ.
- Quản trị có thể duyệt hoặc từ chối yêu cầu nạp tiền và hoa hồng theo quyền hiện tại. Khi duyệt nạp tiền, cần xác nhận đã đối soát khoản nhận.

## Android 0.8.0 · Máy chủ 1.160.0 · 26/12/2026

- [ISMD5 Native 0.8.0](../../docs/ANDROID_NATIVE_UI.md) mở trang chủ cho khách và tài khoản đã đăng nhập. Thêm hồ sơ, tùy chọn thông báo, phiên thiết bị, phê duyệt đăng nhập, lịch sử ví, cửa hàng và phiếu hỗ trợ.
- Đồng bộ sáu ô OTP với website. Dùng cùng nhận diện thiết bị khi đăng nhập và theo dõi phê duyệt. Mất kết nối theo dõi vẫn cho phép kiểm tra bằng HTTPS.
- Giữ các chứng thư App Links trước đây và thêm chứng thư của APK 0.7.0. Cho phép Passkey trên ứng dụng ký bằng khóa này tại tên miền production. Xem [cách kiểm tra và tắt](../../docs/ANDROID_NATIVE_UI.md#passkey).
- Quản trị có thể trả lời phiếu hỗ trợ và lưu ghi chú theo quyền. Sửa phân trang đơn hàng và yêu cầu nạp tiền.

Xem [hướng dẫn kiểm tra và triển khai](../../docs/ANDROID_NATIVE_UI.md#passkey) để đối chiếu cấu hình Passkey, tên miền và chứng thư.

# Banking 1.1.0

Yêu cầu core **1.12.3+**, MongoDB và `TOTP_ENCRYPTION_KEY` hợp lệ (64 ký tự hex). Techcombank và Vietcombank gọi trực tiếp giao thức ngân hàng theo app cũ; không cấu hình connector. MB chưa được triển khai.

## Phạm vi

| Ngân hàng | Đăng nhập | Số dư / lịch sử | Chuyển khoản |
| --- | --- | --- | --- |
| Techcombank | Chromium, xác nhận trên ứng dụng khi được yêu cầu | API trực tiếp, refresh token | Chưa hỗ trợ trong app cũ |
| Vietcombank | CAPTCHA rồi Smart OTP nếu ngân hàng yêu cầu | API trực tiếp; kiểm tra phiên bằng số dư | Nội bộ VCB và nhanh NAPAS, Smart OTP |
| MB | Chưa hỗ trợ | Lịch sử đã lưu vẫn xem được | Chưa hỗ trợ |

Đây là adapter theo giao thức web trong mã nguồn app cũ năm 2023, chưa xác minh bằng tài khoản ngân hàng thật. Ngân hàng có thể thay đổi endpoint, cấu trúc dữ liệu hoặc khóa công khai; kiểm thử giả lập không chứng minh khả năng đăng nhập thực tế. Không có API tra cứu trạng thái chuyển khoản trong mã nguồn cũ.

## Cài đặt và nâng cấp

1. Admin → Thư viện Tiện ích → Banking → Cài đặt hoặc Cập nhật **1.1.0** → Bật.
2. Cấu hình chỉ có bật/tắt từng ngân hàng và khóa **công khai** Vietcombank. Khóa mặc định lấy từ app cũ; chỉ thay khi có khóa công khai ngân hàng mới. Không nhập khóa riêng.
3. Thêm tài khoản TCB/VCB bằng tên đăng nhập, số tài khoản và mật khẩu. Đăng nhập qua menu tài khoản; nhập CAPTCHA/Smart OTP trong phần Xác thực. TCB yêu cầu xác nhận trên ứng dụng thì bấm “Tôi đã xác nhận” sau khi chấp thuận.
4. Lấy số dư hoặc đồng bộ lịch sử theo khoảng ngày, tối đa 180 ngày. Nếu còn trang, đồng bộ tiếp với cùng khoảng ngày. VCB lấy 20 dòng/trang; TCB tối đa 200.
5. Hai switch tự làm mới/tự đồng bộ mặc định tắt, khoảng chạy 60–86400 giây. Tác vụ nền không tự đăng nhập, nhập OTP hoặc chuyển khoản.

Nâng cấp giữ tài khoản, mật khẩu mã hóa, lịch sử và lệnh đã lưu; xóa cấu hình URL/khóa connector cùng phiên/cursor cũ. Đăng nhập lại TCB/VCB. Bản nháp cũ chưa gửi xác nhận bị hủy; lệnh đang xác nhận được chuyển sang chưa rõ kết quả. MB dừng đồng bộ nền, dữ liệu đã lưu vẫn được giữ. Migration chạy lại không xóa phiên API mới.

## Chuyển khoản và đối soát

Chỉ chọn tài khoản VCB đã kết nối. Nhập BIN ngân hàng nhận (VCB: 970436), số tài khoản, tên người nhận, số tiền VND nguyên dương và nội dung. Adapter yêu cầu dữ liệu người nhận/số tiền do ngân hàng trả về khớp trước khi tạo yêu cầu OTP. Kiểm tra thông tin đã lưu, nhập Smart OTP rồi xác nhận hộp thoại.

Xác nhận thanh toán chỉ gửi một lần, không tự thử lại khi lỗi mạng hoặc phản hồi không rõ kết quả. Lệnh chưa gửi OTP có thể hủy **bản nháp tại ứng dụng**; thao tác này không gọi API hủy tại ngân hàng. Kết quả chưa rõ chặn tạo lệnh khác trên tài khoản để tránh chuyển trùng.

Với lệnh chưa rõ, kiểm tra giao dịch trong ứng dụng ngân hàng trước, rồi chọn **Đối soát thủ công**: ghi kết quả, mã giao dịch nếu thành công và ghi chú. Bản ghi được đánh dấu đối soát thủ công; đây không phải kết quả truy vấn ngân hàng. Thao tác có xác nhận và audit, chỉ chủ tài khoản được thực hiện.

## Vận hành

Docker image cài Chromium; `BANKING_CHROMIUM_PATH` mặc định là `/usr/bin/chromium-browser`. Chạy ngoài Docker cần cài Chromium và đặt biến này tới executable tương ứng. TCB mở trình duyệt riêng cho từng đăng nhập, tối đa ba phiên đồng thời, tự đóng sau ba phút hoặc khi hủy/hoàn tất/tắt addon. Chromium cần thêm bộ nhớ khi đăng nhập.

Request API chỉ dùng HTTPS tới origin cố định của ngân hàng, kiểm tra TLS, không theo redirect hoặc tự retry, timeout 20 giây, request tối đa 256 KiB và response tối đa 1 MiB. Khóa client RSA được tạo mới cho mỗi đăng nhập VCB, không dùng khóa riêng từ app cũ. Mật khẩu, token/cookie, phiên và context OTP được mã hóa khi lưu, không trả qua API công khai.

Tắt/gỡ addon dừng timer, request đang chờ và trình duyệt TCB. Xóa tài khoản lưu trữ bản ghi, xóa bí mật và giữ lịch sử/lệnh. Chọn xóa dữ liệu khi gỡ xóa toàn bộ năm collection của addon. Không nhập tự động dữ liệu SQL hoặc bí mật từ app cũ.

## Kiểm thử

Unit test dùng phản hồi ngân hàng giả lập, kiểm tra mã hóa thật, CAPTCHA → OTP, tài khoản/người nhận đúng, ID xác nhận riêng, giới hạn origin và không retry. Integration MongoDB kiểm tra migration, mã hóa dữ liệu, cách ly người dùng, lịch sử chống trùng, bản nháp/OTP, chống gửi lại, đối soát thủ công, scheduler và dừng/xóa dữ liệu. Các kiểm thử không đăng nhập ngân hàng hoặc chuyển tiền thật.

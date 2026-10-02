# Banking 1.0.0

Yêu cầu core **1.12.2+**, MongoDB và `TOTP_ENCRYPTION_KEY` hợp lệ (64 ký tự hex). Addon quản lý Techcombank (`tcb`), MB (`mb`) và Vietcombank (`vcb`) qua **connector do quản trị viên cung cấp**. Chưa có adapter đăng nhập trực tiếp vào website/API nội bộ của ngân hàng. Connector cần thực hiện hợp đồng dưới đây và có quyền kết nối ngân hàng phù hợp.

## Cài đặt và giao diện

1. Admin → Thư viện Tiện ích → Banking → Cài đặt → Bật. Có thể giới hạn vai trò bằng quyền addon hiện có.
2. Mở Banking, nhập URL, khóa API và bật connector riêng cho từng ngân hàng. Ô khóa trống giữ khóa hiện tại; đổi URL phải nhập khóa mới. Bấm Kiểm tra kết nối để đọc capabilities.
3. Thêm tài khoản bằng form: ngân hàng, tên hiển thị, tên đăng nhập, số tài khoản, mật khẩu nếu connector cần. Sau khi thêm, thông tin định danh không thay đổi; sửa tên, mật khẩu và tùy chọn đồng bộ được phép. Mật khẩu trống khi sửa giữ giá trị hiện tại.
4. Menu tài khoản có đăng nhập, làm mới phiên, số dư, đồng bộ, lịch sử và xóa. Đăng nhập có thể tạo yêu cầu OTP/captcha/xác nhận trong phần Xác thực. Mỗi yêu cầu hết hạn sau 5 phút.
5. Lịch sử lọc theo tài khoản/ngày, tối đa 180 ngày một khoảng. Đồng bộ lấy một trang, tối đa 500 giao dịch trả về; nếu còn trang, bấm đồng bộ tiếp với cùng khoảng ngày. Tác vụ nền tiếp tục cursor ở lần chạy tiếp theo.
6. Chuyển khoản: chọn tài khoản nguồn đã kết nối, nhập ngân hàng nhận (mã/BIN do connector hỗ trợ), số tài khoản, tên người nhận, số tiền VND nguyên dương và nội dung. Tạo lệnh trước, kiểm tra thông tin trong phần Xác thực, nhập OTP và xác nhận hộp thoại. Dữ liệu gửi cuối cùng lấy từ lệnh đã lưu ở server. Có thể hủy lệnh chờ OTP qua connector; kết quả chưa xác định cần Đối soát trước khi tạo lệnh khác.

Mỗi người dùng chỉ truy cập dữ liệu của mình; cấu hình connector chỉ Admin được đọc/sửa. Không có endpoint public, API key banking cũ hay job OTP công khai. Lưu mật khẩu/khóa/phiên/context OTP có mã hóa; API không trả các trường đó. Xóa tài khoản là lưu trữ, xóa bí mật và ngừng đồng bộ, vẫn giữ lịch sử/lệnh phục vụ đối soát. Tắt/gỡ addon dừng timer, hủy request connector đang chờ và tháo model/router. Chọn xóa dữ liệu khi gỡ sẽ xóa 5 collection của addon.

Hai switch Tự làm mới phiên/Tự đồng bộ mặc định tắt, khoảng chạy 60–86400 giây, mặc định 300. Bộ lập lịch kiểm tra mỗi 15 giây, xử lý một tài khoản đến hạn, chỉ gọi refresh/balance/transactions; không tự đăng nhập, OTP hoặc chuyển khoản. Thu hồi quyền addon/khóa tài khoản người dùng cũng chặn tác vụ nền.

## Hợp đồng connector Banking v1

Đây là hợp đồng của addon, **không phải endpoint chính thức của ba ngân hàng**. JSON dưới đây dành cho người triển khai connector; người dùng addon thao tác hoàn toàn bằng form.

Mọi operation: `POST {baseURL}/v1/banking/{tcb|mb|vcb}/{operation}`. Header `Authorization: Bearer <khóa API>`, `Content-Type: application/json`. Operation liên quan chuyển khoản còn có `Idempotency-Key` cố định cho một lệnh. Connector phải xử lý khóa này bền vững, không tạo/gửi hai giao dịch khi nhận lại cùng khóa.

Request chứa `accountId`, `ownerId`, `accountNumber`, `username` (capabilities không chứa thông tin tài khoản). Kết quả HTTP 200: `{ "ok": true, "data": { ... } }`. Khi từ chối chắc chắn và **không thực hiện tác dụng tài chính**, trả HTTP 4xx `{ "ok": false }`. Lỗi 5xx, mất kết nối, redirect hoặc payload sai là kết quả chưa chắc chắn; addon không gửi lại chuyển khoản tự động. Không dùng HTTP 200/ok:false cho kết quả đã/chưa biết thực hiện giao dịch: phải báo lỗi 5xx và cho phép tra cứu bằng idempotency key.

| Operation | Request bổ sung | `data` thành công |
| --- | --- | --- |
| capabilities | Không | `operations: string[]` |
| login | `password`, `captcha` (tùy chọn) | `state: authenticated`, `session: object`, `balance` tùy chọn, `accountNumber` tùy chọn; hoặc `state: otp_required`, `session`, `challenge` |
| login-otp | `password`, `session`, `challenge`, `code` | Kết quả authenticated như login |
| refresh | `session` | Kết quả authenticated với session mới |
| balance | `session` | `balance: string` (VND) |
| transactions | `session`, `from`, `to` (YYYY-MM-DD), `cursor`, `limit: 200` | `transactions: array`, `nextCursor: string` hoặc rỗng |
| transfer-prepare | `session`, `transfer` | `state: otp_required`, `reference`, `transfer` đã xác minh, `challenge`, `session` tùy chọn |
| transfer-confirm | `session`, `challenge`, `code`, `reference`, `transfer` | `state: confirmed`, `receipt` không rỗng |
| transfer-status | `reference`, `transfer` | `state: confirmed|failed|awaiting_otp|unknown|cancelled`, `receipt` nếu confirmed |
| transfer-cancel | `reference` | `state: cancelled`; phải hủy tại connector/ngân hàng trước khi trả thành công |

`session` là object opaque tối đa 64 KiB; addon chỉ lưu mã hóa và gửi lại. `challenge`: `{type: "otp"|"captcha"|"approval", prompt?: string, image?: "data:image/png;base64,...", ...}`. Các trường opaque khác được gửi lại trong challenge. Ảnh chỉ chấp nhận PNG/JPEG/WebP data URL, tối đa 128 KiB. Approval có thể gửi code rỗng, connector phải kiểm tra việc phê duyệt thực tế.

`transfer`: `{bankCode, accountNumber, accountName, amount, description, currency: "VND"}`. Connector phải xác minh số tài khoản/tên người nhận với ngân hàng và echo chính xác các trường chuẩn hóa từ request. Nếu không khớp, từ chối; addon không cho xác nhận thông tin bị thay đổi. `transfer-prepare` chỉ chuẩn bị, không thực hiện chuyển tiền. `transfer-confirm` mới được thực hiện giao dịch; OTP sai trả 4xx chắc chắn chưa chuyển tiền để người dùng nhập lại. Khi kết quả chưa chắc chắn, `transfer-status` phải tra cứu cả bằng Idempotency-Key, kể cả khi prepare chưa trả reference. Addon không phục hồi unknown thành chờ OTP; phải đối soát đến trạng thái cuối cùng.

Giao dịch lịch sử: `{transactionId, amount, direction: "credit"|"debit", description, occurredAt: ISO8601}`; tiền là chuỗi thập phân, tối đa 15 chữ số và 2 số lẻ. TransactionId ổn định, duy nhất trong một tài khoản; bản ghi nhận lại được bỏ qua. Currency hiện chỉ VND.

HTTPS và IP public là mặc định. Connector private/local chỉ được phép khi người vận hành khai báo **đúng origin** trong biến môi trường `BANKING_CONNECTOR_ORIGINS` (danh sách phân cách dấu phẩy); không khai báo qua giao diện. Biến này cho phép HTTP tại origin chỉ định nếu cần nội bộ. DNS được kiểm tra/pin cho mỗi request, không theo redirect. Timeout tổng 20 giây, request tối đa 256 KiB và response tối đa 1 MiB.

## Đối chiếu app cũ và kiểm thử

Đã rà soát model banks_account/banks_transactions, router/cron Techcombank, module MB/Vietcombank và job OTP. Techcombank cũ dùng web login/Puppeteer; MB có phần sao chép Vietcombank chưa hoàn chỉnh. Theo lựa chọn của chủ repository, chuyển các luồng nghiệp vụ sang connector thống nhất, không giữ khóa captcha/RSA, cookie/token plaintext hoặc private web protocol. Các endpoint job OTP cũ là stub 403; addon mới có job được xác thực và ràng buộc chủ tài khoản.

Không tự nhập dữ liệu SQL, mật khẩu hoặc phiên của app cũ. Tạo lại tài khoản qua form và đăng nhập qua connector. Kiểm thử dùng connector giả lập, không thực hiện đăng nhập ngân hàng hay giao dịch thật. Unit test kiểm tra dữ liệu/URL/IP/redirect/stop; integration MongoDB trong CI kiểm tra cả ba ngân hàng, OTP, cách ly người dùng, mã hóa, lịch sử chống trùng, xác nhận dữ liệu bất biến, chống gửi lại, hủy/đối soát và dừng/xóa dữ liệu.

# Trung tâm Telegram Bot API

Quản trị viên sở hữu bot vào **Hệ thống nâng cao → API & kết nối → Telegram Bot**, chọn bot Core rồi mở **Trung tâm API**. Mở trang chỉ đọc danh mục cục bộ. Cài bản này không gọi Telegram, đăng ký lại webhook, đổi token hoặc đăng ký thêm sự kiện. Không tác động đến bot đăng nhập, addon độc lập và quyền MCP.

## Lần đầu sử dụng

1. Chọn **Thao tác nhanh → getMe → Xem trước → Thực hiện** để xác nhận tên bot và khả năng hiện tại. Kiểm tra quyền ở nhóm đích với `getChatMember` và ID của bot.
2. Muốn sửa lệnh tiếng Việt, chọn `getMyCommands`, bật ngôn ngữ `vi` và chọn phạm vi. Sau khi đọc, dùng **Chỉnh sửa** hoặc **Dùng các lệnh Core đã bật**. So sánh giá trị cũ và mới. Công bố với `setMyCommands`. Kiểm tra lại cùng ngôn ngữ và phạm vi. Công bố lệnh trên Telegram không cấp thêm quyền thực hiện lệnh trong Core.
3. Dùng `getChatMenuButton` để xem menu. Với `setChatMenuButton`, chọn MenuButtonCommands hoặc MenuButtonWebApp, đặt nhãn và URL HTTPS của Mini App. Có thể chỉnh riêng cho một cuộc trò chuyện.
4. Để gửi ảnh, tìm `sendPhoto`, chọn một đích đã xác nhận hoặc điền ID, chọn tệp và thêm chú thích. Với album, chọn `sendMediaGroup`, thêm 2–10 mục và chọn loại cho từng mục.
5. Mỗi mẫu vận hành, cửa hàng, quản trị nhóm và chăm sóc khách hàng có hai bản nháp độc lập. `setMySettings` thay đổi khả năng bot. `setWebhook` thay thế danh sách sự kiện tùy chọn. Kiểm tra quyền của bot và xác nhận riêng từng thao tác. Không cần áp dụng mẫu để tiếp tục dùng bot cũ.

## Soạn tin cho người nhận đã ghép

Vào **Telegram Bot → Người nhận → Gửi từ Admin** trên đúng cuộc trò chuyện hoặc chủ đề. Chủ bot cần `telegram.read`, `telegram.write`, `telegram.groups.send`, xác thực theo chính sách Admin và bot đang hoạt động. Bản xem trước chưa gửi tin. Biểu mẫu này dùng hàng đợi Core và giới hạn gửi của bot. Các biểu mẫu phương thức trong Trung tâm API vẫn dùng quy trình xem trước và phiếu xác nhận riêng.

- Chọn đoạn chữ rồi bấm **B**, **I**, **U** hoặc **S** để in đậm, in nghiêng, gạch dưới hoặc gạch ngang. Nếu bỏ chọn, kiểu áp dụng cho cả tin. **Tx** xóa kiểu. HTML nhận `b`, `strong`, `i`, `em`, `u`, `s`, `del`, `strike`, `p` và `div` không có thuộc tính. Core gửi chữ đã kiểm tra và vị trí UTF-16 qua `entities` hoặc `caption_entities`. Tối đa 2.000 ký tự đầu vào, 32 đoạn định dạng và 100 kiểu cộng dồn. Liên kết và thông tin nhạy cảm vẫn bị chặn.
- Chọn ảnh tĩnh JPG, PNG hoặc WebP tối đa 10 MiB. Kiểm tra bản xem trước rồi xác nhận hoặc gỡ tệp. Máy chủ nhận dạng theo dữ liệu, xoay theo hướng máy ảnh, thu cạnh dài về tối đa 2.560 px, mã hóa lại và bỏ metadata. Ảnh WebP được chuyển sang JPEG. Chú thích giữ định dạng, tối đa 1.024 ký tự sau khi bỏ thẻ.
- Tệp OGG Opus dùng `sendVoice`. AAC dùng `sendDocument`. Giới hạn của hai định dạng này là 16 MiB, các tài liệu được phép khác là 50 MiB. Cần clamd cho thư viện, tệp gửi theo phần và các định dạng tệp mới. Ảnh trong trình soạn tin được xử lý riêng. Sticker chỉ gửi một mình bằng mã tệp.
- Chọn **Gửi ảnh trước, tin chữ riêng sau** để gửi hai tin với một lần xác nhận. Mỗi tin tính một lượt. Core lưu biên nhận ảnh rồi mới kiểm tra lại quyền, đích và hạn mức để gửi chữ. Khi chạm giới hạn phút, tin chữ có thể chờ lượt tiếp theo trong thời hạn năm phút của yêu cầu.
- Trong **Duyệt và nhật ký**, đối chiếu mã yêu cầu và mốc nhận ảnh. Nếu chỉ ảnh đến, kiểm tra Telegram trước khi gửi lại riêng phần chữ còn thiếu. Tránh gửi lại cả cặp khi mất phản hồi. Trước khi quay lui phiên bản, dừng tạo yêu cầu mới và xử lý hết các yêu cầu `photoThenText` đang chờ.

## Theo dõi và tự động hóa

- Webhook luôn giữ message và my_chat_member. Bot cửa hàng còn cần callback_query và pre_checkout_query. URL và mã bí mật lấy từ bot đang quản lý, không nhận từ biểu mẫu. Số kết nối cho máy chủ Telegram từ 1 đến 100. Không hủy tin đang chờ. Lấy cập nhật trực tiếp, đăng xuất và đóng kết nối chỉ dùng sau khi ngừng bot và kiểm tra trạng thái webhook.
- Mặc định hộp thư tắt. Khi bật, chỉ giữ trường đã chọn của sự kiện đã đăng ký trong 24 giờ. Nội dung nhận diện là bí mật bị loại bỏ. Không lưu toàn bộ webhook. Hãy cân nhắc dữ liệu cá nhân trong văn bản trước khi bật. Tắt sẽ xóa hộp thư.
- Tối đa 20 quy tắc. Khớp theo loại sự kiện và văn bản chính xác, không phân biệt hoa thường. Quy tắc đầu tiên khớp sẽ đánh dấu, gửi thông báo tĩnh hoặc trả lời. Trả lời chỉ áp dụng cho tin của người dùng tại đích đã ghép chính xác của bot vận hành. Hàng đợi cũ tiếp tục áp hạn mức, thêm giới hạn 10 lần tự động mỗi phút mỗi bot. Không dùng quy tắc để duyệt thanh toán.
- Trong cửa hàng, nút ở bản thử chỉ xác nhận đã bấm. Mua hàng, duyệt thanh toán và hoàn tiền đi qua luồng đơn hàng hiện có. Đối soát Stars theo từng trang 100 giao dịch, có thể chọn vị trí bắt đầu. Bot cửa hàng giữ callback mặc định và không bật chủ đề riêng.

## Phạm vi và giới hạn

Danh mục trong [schema.json](../services/telegramBot/api/schema.json) đối chiếu [Telegram Bot API 10.5](https://core.telegram.org/bots/api). Gồm 194 phương thức, 997 tham số cấp đầu và 29 loại cập nhật. Biểu mẫu được sinh từ 184 kiểu dữ liệu đầu vào. Các nhánh tùy chọn cần bật để gửi giá trị. Tên trường gốc và liên kết tài liệu giúp kiểm tra điều kiện riêng của Telegram. Có biểu mẫu không đồng nghĩa với việc mọi bot đều có quyền hoặc mọi tổ hợp tham số đều hợp lệ.

- Trình duyệt không nhập URL API, token của bot Core, chứng chỉ webhook hoặc địa chỉ IP thay thế. Một số thao tác cần quyền quản trị Telegram, Stars, Telegram Business, Mini App, tài khoản quản lý bot hoặc cấu hình ngoài Core. Chỉ thực hiện với đích có quyền sử dụng.
- Phiếu xem trước dùng một lần trong 90 giây, gắn với tài khoản, phiên, bot, phiên bản, tham số và tệp. Cần xác thực gần đây. Thao tác quản trị, tài chính và truy cập yêu cầu nhập lại tên. Không tự động gửi lại khi mất phản hồi. Đối chiếu trước khi thử lại, nhất là các giao dịch.
- Mẫu lưu tối đa 40 tên mỗi bot trong 180 ngày, không chứa tệp tải lên hay trường thanh toán và khóa. Dùng ID đích nhập tay cho mẫu. Bản khôi phục giữ giá trị đọc được gần nhất cho mỗi thao tác hồ sơ, lệnh, menu, quyền mặc định, cài đặt khả dụng và webhook trong 30 ngày. Kiểm tra lại khi có nhiều ngôn ngữ hoặc phạm vi. Không khôi phục ảnh đã xóa, giao dịch hoặc các giá trị Telegram không trả về.
- Nhật ký API chỉ ghi phương thức, trạng thái và thời gian trong 30 ngày. Dữ liệu hộp thư, mẫu, phần tệp và bản khôi phục được mã hóa. Phần tệp tạm hết hạn sau 15 phút. Tải lên tối đa 20 tệp với tổng dung lượng 50 MiB, tải xuống tối đa 20 MiB. Telegram có thể giới hạn thấp hơn. Giới hạn phản hồi JSON từ Telegram là 1 MiB.
- Khi còn yêu cầu xác minh webhook, xem `getWebhookInfo` và đối chiếu sự kiện. Sau một phút có thể gửi lại cấu hình mong muốn cho đúng URL đã lưu. Không giành quyền của webhook lạ.

## Kiểm tra khi cập nhật danh mục

So sánh phương thức, tham số bắt buộc, kiểu lồng nhau và Update với tài liệu, rà lại quyền và rủi ro trước khi thêm mục. Trong schema, `!` là bắt buộc, `[]` là danh sách, `|` là các lựa chọn kiểu, `=` là giá trị cố định, `#` chỉ độ dài và hậu tố `b` đếm byte. Cập nhật nhãn hai ngôn ngữ, số liệu kiểm thử và các ngoại lệ của luồng cửa hàng.

Chạy kiểm thử đơn vị Telegram và Zalo, kiểm thử HTTP telegram-core-mongo với MongoDB replica set riêng và các kịch bản Chromium telegram-api-browser, telegram-store-browser, telegram-roles-browser. Các kịch bản dùng dữ liệu giả lập, không cần token Telegram thật.

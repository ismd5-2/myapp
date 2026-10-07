# Bot Telegram 1.1.0

Addon `telegram-bot` quản trị bot từ `/addons/telegram-bot`, chỉ dành cho Admin. Gói yêu cầu core **1.19.0 trở lên**, dùng Metronic, toast và Socket.IO chung. Các model, router và dữ liệu thuộc addon; chỉ nạp khi addon được bật.

## Cập nhật và kết nối

1. Sau khi triển khai source mới, mở **Admin → Addon → Tiện ích mẫu → Bot Telegram → Cập nhật**. Deploy core chỉ cập nhật gói trong thư viện; addon đã cài giữ revision đang chạy cho đến khi cập nhật.
2. Mở addon, lưu Bot Token từ `@BotFather` và Chat ID mặc định nếu cần. Ô token trống giữ token hiện tại. Bản cập nhật giữ token, secret webhook, lệnh, dữ liệu và trạng thái bật/tắt.
3. Người nhận mở bot trước khi gửi tin riêng. Với nhóm/kênh, thêm bot và cấp quyền quản trị phù hợp. Chọn **Kiểm tra bot** và **Kiểm tra quyền chat** để xem quyền thực tế.
4. `APP_URL` phải là origin HTTPS của website. Chọn **Bật webhook** để đăng ký các loại cập nhật mới. Telegram chỉ có một webhook cho mỗi bot; dùng bot riêng với OTP Telegram của core hoặc chủ động chuyển webhook khi cần.
5. Nhập Telegram User ID của chủ bot vào **Chủ bot**. Lệnh `/id` trả Chat ID và User ID hiện tại; User ID của người gửi mới dùng để xác thực chủ bot. Không dùng ID nhóm thay cho User ID.

Không tự gửi tin, đồng bộ lệnh, sửa hồ sơ hoặc đăng ký webhook khi cài/cập nhật addon.

## Gửi nội dung và lệnh tương tác

- Gửi văn bản, ảnh, video, tài liệu, audio, voice, animation, bình chọn, xúc xắc, vị trí và liên hệ. Media dùng URL HTTPS hoặc Telegram `file_id`; addon không tải file từ máy chủ website.
- Chọn định dạng văn bản thường, HTML hoặc MarkdownV2; nội dung phải tuân theo cú pháp Telegram. Tin nhắn hỗ trợ gửi im lặng, bảo vệ nội dung, trả lời Message ID và nút inline mở URL hoặc chạy lệnh đã lưu.
- Mỗi lệnh có tên, mô tả, nội dung, định dạng, nút và tùy chọn chỉ dành cho chủ bot. Tên lệnh dùng chữ thường/số/gạch dưới, tối đa 32 ký tự; tối đa 100 lệnh. **Lưu**, sau đó **Đồng bộ lệnh** để cập nhật menu Telegram.
- Lệnh `/id` có sẵn; `/bot_status` dành cho chủ bot. Hai tên này được dành riêng cho lệnh hệ thống. Cấu hình lời chào thành viên mới và công tắc tự trả lời. Tin gửi tới `@botkhac` không kích hoạt lệnh của bot này; bài đăng kênh chỉ được ghi nhận, không kích hoạt trả lời lệnh.
- Gửi nhiều chat dùng danh sách đích do Admin chọn rõ ràng, tối đa 20 chat/lượt. Kết quả ghi riêng từng đích, bao gồm lỗi một phần; không tự gửi lại các đích đã thành công. Khi kết nối bị gián đoạn sau khi Telegram nhận tin, kiểm tra chat trước khi gửi lại.

## Quyền quản trị Telegram

**Đề xuất đầy đủ quyền quản trị** gọi `setMyDefaultAdministratorRights` riêng cho nhóm và kênh. Đây là quyền đề xuất khi thêm bot; quản trị viên Telegram vẫn phải cấp quyền. Nút này không nâng quyền bot trong các chat đang tồn tại.

Màn hình chat dùng `getChat`, `getChatMember` và `getChatMemberCount` để kiểm tra trạng thái/quyền thật. Các thao tác gồm ghim/bỏ ghim/xóa tin, ban/unban, mute/unmute, promote/demote, chấp nhận/từ chối yêu cầu tham gia, tạo link mời, đổi tên/mô tả và rời chat. Máy chủ kiểm tra quyền bot trước thao tác; Telegram tiếp tục kiểm tra quyền trên đối tượng cụ thể, thời hạn tin và quyền mà bot được phép ủy quyền.

Bot có quyền quản trị nhóm nhận được phạm vi tin nhắn tương ứng. Khi cần nhận thêm tin nhóm qua Privacy Mode, dùng `@BotFather → /setprivacy` và làm theo hướng dẫn Telegram; việc đổi chế độ có thể cần thêm lại bot. Bot chỉ quản lý các chat mà Telegram cho phép truy cập, không được cấp quyền đọc toàn bộ tài khoản Telegram của chủ bot.

## Dữ liệu, nhật ký và vòng đời

Chat được ghi nhận từ webhook đã xác thực; bot không có API liệt kê toàn bộ lịch sử chat. Dùng nút làm mới hoặc sự kiện Socket.IO `telegram-bot:changed` để đồng bộ danh sách chat và nhật ký. Sự kiện chỉ gửi metadata vào kênh Admin; nội dung tải qua API được xác thực, không dùng polling nền.

Webhook là `POST /share/telegram-bot/webhook`, kiểm tra header `X-Telegram-Bot-Api-Secret-Token` bằng so sánh thời gian cố định và chống update trùng bằng ID duy nhất. Update được ghi nhận trước khi gọi Telegram; sau khi đã ghi nhận, webhook xác nhận nhận kể cả khi phản hồi thất bại để tránh gửi trùng khi kết quả mạng không rõ. Kiểm tra trạng thái thất bại trong nhật ký và chủ động gửi lại nếu cần.

Nhật ký nhận/gửi giữ 7 ngày bằng TTL MongoDB. Bản ghi mới được cách ly theo thế hệ secret webhook; webhook đang chạy với token cũ không ghi đè hoặc xuất hiện trong dữ liệu bot mới. Cập nhật token xoay secret và xóa dữ liệu theo bot cũ; không tự đăng ký webhook cho token mới. Tắt/gỡ addon chặn router và dỡ model. Gỡ mặc định giữ dữ liệu; gỡ kèm xóa dữ liệu xóa các collection của addon.

Giữ database MongoDB và volume `addons_data` khi sao lưu/chuyển VPS. Không thêm dependency, port hay biến môi trường bắt buộc. Không dùng token addon trong tài liệu, audit, Socket.IO hoặc API trả về trình duyệt.

## Kiểm thử

`test/unit/telegram-addon.test.js` chạy router HTTP thật với model trong bộ nhớ và Bot API giả lập: phân quyền, kiểm tra dữ liệu, gửi nội dung, lỗi một phần, quyền quản trị, webhook, nút callback và lệnh chủ bot. Không gửi tin hoặc sửa bot thật trong kiểm thử tự động.

Tài liệu API: [Telegram Bot API](https://core.telegram.org/bots/api).

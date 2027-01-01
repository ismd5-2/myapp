# Trung tâm API và quyền đa phương tiện · 1.209.0

## Phạm vi theo kênh

| Nâng cấp đã đối chiếu | Telegram Bot | Zalo Bot | Messenger Fanpage | Facebook cá nhân |
| --- | --- | --- | --- | --- |
| #801, #789, #811 · Quản trị | Dùng bảng quản trị hiện có | Dùng bảng quản trị hiện có | Mỗi Page có quyền riêng | Công cụ fbchat-v2 của chủ tài khoản tách khỏi MCP |
| #809 · Soạn tin | Ảnh tĩnh, đậm, nghiêng, gạch dưới, gạch ngang, HTML giới hạn, gửi ảnh rồi chữ | Giữ đầy đủ kiểu chữ và màu Zalo | Xem trước, chuẩn hóa ảnh, trả lời một lần bằng ảnh hoặc chữ | Xem trước và chuẩn hóa ảnh tĩnh khi tải lên hoặc gửi qua Go và E2EE |
| #776, #778, #785, #790, #802 · MCP | Quyền riêng cho nhóm, chủ đề và hội thoại riêng. Đọc tệp trước ACK, tải lên, thư viện, ghi âm, sticker, trạng thái đang nhập | Giữ chính sách từng đích và thông tin liên kết do người gửi cung cấp | Đọc ảnh, audio, tài liệu trước ACK và trả lời bằng ảnh khi cấp quyền | Hộp thư MCP chỉ có văn bản. Không chia sẻ phiên cá nhân, tệp hay công cụ chủ tài khoản cho AI |
| #783, #792, #795 · Chờ tin | Chờ nhóm và riêng độc lập | Chờ nhóm và riêng độc lập | Chờ tin riêng | Chờ tin riêng |
| #797 · Trung tâm API | [Danh mục Telegram](TELEGRAM_API.md) | 12 phương thức tùy quyền và trạng thái bot | Tối đa 9 phương thức | Tối đa 4 phương thức có phạm vi hội thoại |

## Xem trước và xác nhận

Trong **Admin → API & kết nối**, mở [Zalo Bot](/admin?tab=core&coreTab=zalo) hoặc [Facebook & Messenger](/admin?tab=core&coreTab=facebook). Chọn đúng bot hoặc tài khoản rồi mở **Trung tâm API**. Chỉ chủ kết nối có quyền quản trị tương ứng mới thực hiện được. Hệ thống áp dụng xác thực lại và ghi nhật ký thao tác.

1. Chọn phương thức đang khả dụng. Với Zalo, chọn một đích đang hoạt động theo bí danh. Với Messenger, chạy `messages`, chọn một tin chưa được trả lời rồi chọn phương thức phản hồi.
2. Điền biểu mẫu và **Xem trước**. Tại bước này máy chủ chỉ kiểm tra dữ liệu cục bộ. Ảnh JPG, PNG, WebP được nhận diện và mã hóa lại. Biểu mẫu API nhận tối đa 2 MiB sau khi trình duyệt xử lý. Tài liệu và giọng nói Zalo cần clamd. Dùng trình soạn tin riêng của bot cho tệp lớn hơn.
3. Đối chiếu đích, nội dung và phương thức. Có thể sửa hoặc hủy. Mã xác nhận dùng một lần trong 90 giây, gắn với phiên, tài khoản, phiên bản cấu hình, đích và tham số. Khi quyền hoặc đích thay đổi, hãy mở lại biểu mẫu.
4. Xác nhận thực hiện. `queued` nghĩa là đã xếp hàng. Đối chiếu nhật ký và phản hồi thực tế trước khi thao tác lại nếu kết quả `unknown`. Máy chủ không tự phát lại yêu cầu chưa rõ kết quả.
5. Lịch sử theo tài khoản lưu tên phương thức, thời gian và trạng thái trong 30 ngày. Mỗi tài khoản có thể lưu tối đa 40 mẫu văn bản. Nội dung mẫu được mã hóa và hết hạn sau 180 ngày kể từ lần lưu gần nhất. Tránh đưa bí mật hoặc thông tin cá nhân vào tên mẫu.

## Zalo Bot

- `getMe`, `getWebhookInfo` trả về thông tin nhận dạng và trạng thái khớp webhook. `testWebhook`, `setWebhook` dùng đúng địa chỉ của hệ thống. Nếu bot còn trỏ đến nơi khác, dừng và kiểm tra trước khi chuyển.
- `deleteWebhook` cần quyền quản lý bí mật, chỉ gỡ webhook của hệ thống, tắt bot và hủy hàng đợi. `getUpdates` cần thêm quyền đọc tin, bot đã dừng và webhook trống. Chỉ trả về loại sự kiện mẫu. Việc lấy mẫu có thể tiêu thụ bản cập nhật.
- `sendMessage`, `sendPhoto`, `sendFile`, `sendVoice`, `sendSticker`, `sendChatAction` yêu cầu bot đã xác minh và quyền gửi. Máy chủ tra địa chỉ từ liên kết hiện có. Trạng thái đang nhập có thời hạn ngắn.

## Facebook và Messenger

- `connection` cho biết trạng thái liên kết MCP và quyền hiện có. Với Fanpage, `getPage` đối chiếu ID của token. `getSubscribedApps` tìm đúng Meta App ID đã cấu hình qua từng trang kết quả và chỉ xác nhận khi ứng dụng đó đăng ký `messages`. Cần kiểm tra thêm chữ ký webhook và quyền thực tế.
- `getPageInbox` trả tổng số tin chưa đọc và chưa xem do Meta cung cấp cho Trang. Thiếu số liệu hiển thị **Chưa xác định**. Muốn biết ai đang chờ trả lời cần kiểm tra riêng từng cuộc.
- Với quyền `context` và `pageHistory`, chạy `messages` rồi chọn `pageConversationMessages` và một hội thoại. Để trống số tin để lấy tối đa 10, hoặc nhập số nguyên dương. Chọn **Xem trước**, xác nhận rồi xem `returnedCount` và `partial`. Nếu có trang tiếp, chọn đọc tiếp để xem tin cũ hơn. [Quy tắc đọc và duyệt](FACEBOOK_MESSENGER.md#lịch-sử-fanpage-cho-muse) áp dụng cho cả Admin và MCP.
- `messages`, `replyText`, `deliveryStatus` dùng hộp thư và quyền OAuth hiện hành. `replyPhoto` chỉ có khi Page đã cấp cả quyền gửi và quyền ảnh. Thông báo trước việc xử lý bằng AI. Người nhắn có thể dừng bằng `/ai off` và bật lại bằng `/ai on`. Mỗi tin có một lượt trả lời dùng chung với ứng dụng AI. Khi cấp `pageHistory`, phản hồi cần duyệt tại **AI Agent & MCP**.
- Không có ô nhập token, URL, ID người nhận bên ngoài hoặc lệnh Graph tùy ý. Công cụ cá nhân do chủ tài khoản xác nhận vẫn ở [khu vực riêng](FACEBOOK_MESSENGER.md#công-cụ-facebook-của-chủ-tài-khoản). Khả năng Go và E2EE phụ thuộc vào phiên kết nối.

## Vận hành và quay lui

Đồng bộ web và worker. Kiểm tra khóa mã hóa và chỉ mục TTL của `ChannelApiRecord`, các phần tệp Telegram và hộp thư Messenger. Giữ nguyên Compose đã duyệt. Quyền media mới mặc định tắt. Khi thêm quyền, đăng ký hoặc cấp lại OAuth đúng phạm vi và chỉ thử với tài khoản đã đồng ý.

- [Telegram Bot](TELEGRAM_BOT.md#cấp-quyền-mcp-hai-chiều) dùng `TELEGRAM_MCP_CLAMD_SOCKET` cho thư viện và tệp đi cần quét. `TELEGRAM_TRANSCRIBE_URL` là dịch vụ HTTPS tùy chọn nhận Ogg Opus qua trường `file` và trả JSON có trường `text`. `TELEGRAM_TRANSCRIBE_KEY` là khóa Bearer tùy chọn. Chỉ cấu hình dịch vụ được phép nhận dữ liệu thoại. Zalo dùng các biến tương ứng có tiền tố `ZALO_`.
- [Messenger](FACEBOOK_MESSENGER.md#tệp-và-ảnh-fanpage-qua-mcp) chỉ tải tệp đến từ CDN Meta được phép. Máy chủ không tự mở nội dung tài liệu hay làm theo chỉ dẫn trong tệp. Mọi tệp đến đều chưa quét. Cô lập dữ liệu trong ứng dụng nhận.
- Với các tuyến `/mcp/{telegram,zalo,facebook}/assets`, kiểm tra giới hạn thân yêu cầu của proxy theo kênh. Không ghi Bearer, URL tải, tệp, nội dung chat hoặc khóa vào nhật ký. Khi quay lui, dừng lượt chờ, thu hồi quyền mới, chờ xử lý hoặc hủy hàng đợi và đối chiếu các lần gửi chưa rõ kết quả trước khi phục hồi đồng thời web và worker.

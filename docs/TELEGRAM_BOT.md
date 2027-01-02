# Telegram Bot trong Core và MCP · 1.204.0

ISMD5 có ba cách dùng Telegram. Mỗi bot cần một danh tính riêng, kể cả khi vừa đổi token. Nâng cấp Core không đăng ký webhook, kích hoạt bot, di chuyển dữ liệu hay gửi tin.

| Nhu cầu | Nơi cấu hình | Tuyến nhận |
| --- | --- | --- |
| Liên kết tài khoản và OTP | Cài đặt đăng nhập | `/api/integrations/telegram/webhook/:secret` |
| Quản trị chat, media và phát tin | Addon Bot Telegram | `/share/telegram-bot/webhook` |
| Thông báo, cảnh báo, lệnh và MCP | [Telegram Bot](/admin?tab=core&coreTab=telegram) trong Hệ thống nâng cao → API & kết nối | `/api/integrations/telegram-bot/webhook/:botRef` |

## Thiết lập với một bot mới

1. Tạo bot thử bằng @BotFather. Xác nhận bot chưa dùng cho OTP, addon hoặc dịch vụ gọi `getUpdates`. Địa chỉ webhook rỗng chưa đủ để loại trừ một dịch vụ đang lấy cập nhật.
2. Đặt URL website HTTPS đúng môi trường, kiểm tra TLS, reverse proxy và chính sách kết nối ra ngoài cho Telegram. Cho phép POST JSON tối đa 32 KiB tới tuyến nhận, chuyển nguyên tiêu đề `X-Telegram-Bot-Api-Secret-Token`. Che đường dẫn và tiêu đề bí mật trong log proxy.
3. Trong **Cấu hình**, thêm tên và token. ISMD5 kiểm tra `getMe`, `getWebhookInfo` và vai trò đã đăng ký theo định danh bot. Nếu có xung đột, dừng và đối chiếu hệ thống cũ. Core không có nút chiếm webhook. Không gửi token qua chat, ảnh chụp hay yêu cầu MCP.
4. Chọn **Đăng ký webhook**. Máy chủ giữ cập nhật chờ, đăng ký `message` và `my_chat_member`, đọc lại cấu hình. Trong 5 phút, gửi riêng lệnh `/verify` kèm mã một lần đến đúng tên bot hiển thị. Kiểm tra bot đã hoạt động. Nút kiểm tra đối chiếu trạng thái từ Telegram. Đăng ký lại sẽ tạm dừng bot và tắt MCP trong lúc chờ xác minh.
5. Trong **Người nhận**, tạo liên kết riêng, nhắn `/link` kèm mã, gửi tin thử và nhập mã xác nhận sáu chữ số trên ISMD5. Mã ghép có hạn 5 phút, đích chờ xác nhận hết hạn sau 10 phút.
6. Thêm bot vào nhóm thử. Dùng tài khoản Telegram đã liên kết có quyền chủ nhóm hoặc quản trị, gửi lệnh `/bind@tên_bot` đã tạo tại đúng chủ đề rồi xác nhận tin thử. Bot cần quyền gửi và tra thành viên. Telegram chỉ đảm bảo tra người khác bằng `getChatMember` khi bot là quản trị viên. Dùng bí danh khác nhau cho từng chủ đề.
7. Kiểm tra **Tổng quan**, **Cảnh báo**, **Lệnh bot**, **Duyệt và nhật ký**. Thử một tin văn bản, đối chiếu đúng nhóm và chủ đề trước khi mở quyền cho ứng dụng.

## Phân quyền và nguồn tin

- `telegram.read` mở bảng quản trị. Ghi cần `telegram.write` cùng quyền cụ thể `telegram.bots.manage`, `telegram.groups.manage`, `telegram.groups.send`, `telegram.messages.read`, `telegram.private.reply` hoặc `telegram.audit.read` theo thao tác. Lưu token cần `secrets.write`. Đọc nội dung lưu trữ cần quyền kiểm toán và được ghi nhật ký. Quyền Zalo không cấp quyền Telegram.
- Thành viên có thể vào Hồ sơ → Thông báo để ghép riêng khi chủ bot cho phép. Sáu chủ đề gồm đăng nhập, tài khoản, đơn hàng, ví, hệ thống và addon. Tin chỉ nhắc mở ISMD5. Kênh email và push bảo mật vẫn hoạt động.
- Chọn từng nguồn cảnh báo cho nhóm gồm CI, triển khai, sao lưu, cron, phòng thủ, tài nguyên, sự cố, Trợ lý MCP và addon. Addon native cần khai báo `telegram:notify` để gọi `host.services.telegram.report({eventId,count})`. Khi gửi, Core đối chiếu addon, phiên bản, quyền và nguồn dữ liệu.
- Giới hạn theo tháng, theo phút trên đích và theo ngày trên ứng dụng. Giờ yên lặng theo UTC+7. Sự cố, phòng thủ và bảo mật đăng nhập có ngoại lệ. Với cảnh báo nội bộ thất bại có thể nhắc chủ bot qua email đã xác minh hoặc Web Push.
- Các lệnh riêng có thể bật từng lệnh gồm `/status`, `/vps`, `/ci`, `/tasks`, `/deploy`, `/backup`, `/security`, `/stats`, `/errors`, `/help`. `/ask` chọn lệnh tại chỗ. Quyền đọc nguồn được kiểm tra lại.

## Cấu hình máy chủ

Triển khai web và worker cùng phiên bản. Sao lưu các collection Telegram và khóa mã hóa, kiểm tra TTL và chỉ mục duy nhất trên `telegramRoutes` của `mcpclients`. Biến `TELEGRAM_MCP_AUTO`, `TELEGRAM_MCP_LINKS` và `TELEGRAM_MCP_MEDIA` khởi tạo chính sách toàn máy chủ nếu chưa lưu. Đặt `TELEGRAM_MCP_CLAMD_SOCKET` tới Unix socket clamd có thể truy cập trên web và worker nếu cấp tệp cho AI. Compose chuẩn không chuyển các biến tùy chọn này. Cần cấu hình môi trường và gắn socket riêng nếu sử dụng. Kiểm tra phiên bản, health và readiness sau triển khai.

## Cấp quyền MCP hai chiều

Bật MCP cho bot đã xác minh. Trong [MCP Server](/admin?tab=core&coreTab=mcp), bật thao tác, đăng ký ứng dụng với một bot, URI chuyển hướng và thời hạn thích hợp. Chọn đích theo bí danh, lưu, mở quyền Telegram và kết nối OAuth với PKCE. Bắt đầu bằng duyệt tay. Khi thay đổi phạm vi hoặc thời hạn, kết nối lại ứng dụng. Dùng đúng danh sách do `tools/list` trả về.

| Công cụ theo phạm vi đã cấp | Cách sử dụng |
| --- | --- |
| `telegram_group_list` | Liệt kê nhóm và chủ đề đã ghép, chính sách, số lượt còn lại. Mỗi chủ đề có `groupRef` riêng. |
| `telegram_group_preview`, `telegram_group_send` | Xem trước một đích, gửi với `eventId` ổn định. Có thể chọn mẫu `ci_result_v1` hoặc `deploy_result_v1` với mã lần chạy đã kiểm chứng. |
| `telegram_delivery_status` | Tra `requestId` của chính ứng dụng. `accepted` nghĩa là Bot API đã chấp nhận. |
| `telegram_group_messages_list`, `telegram_group_messages_ack` | Đọc theo con trỏ và xác nhận trong từng nhóm được cấp. |
| `telegram_private_messages_list`, `telegram_private_messages_ack` | Đọc và xác nhận trong hội thoại được phép. |
| `telegram_private_reply_preview`, `telegram_private_reply_send` | Trả lời đúng `replyToMessageRef` trong cùng cuộc trò chuyện. Ứng dụng không thể tự mở hội thoại riêng. |

- Tin nhóm gửi cho AI phải bắt đầu bằng tên nhắc `@tên_bot` hoặc trả lời trực tiếp tin bot trong chủ đề được cấp. Telegram có thể giới hạn dữ liệu qua Privacy Mode. Tin chuyển tiếp, tin bot khác, người gửi ẩn danh và lệnh vận hành không vào hộp thư AI.
- Ứng dụng nhận ngay tin riêng hợp lệ đầu tiên theo quyền đã cấp. Gửi `/ai off` để dừng, xóa nội dung và hủy việc đang chờ. Gửi `/ai on` để bật lại sau khi dừng. Nội dung đầu vào có hạn tối đa 48 giờ. ACK xóa văn bản và JSON, giữ địa chỉ mã hóa cho trả lời trong cửa sổ 24 giờ. Trả lời gốc dùng `reply_parameters`, giữ đúng chủ đề và thất bại nếu không còn tin gốc.
- JSON được cấp riêng bởi Admin theo ứng dụng và đích. Các trường được phép có thể gồm ID, tên và dữ liệu tệp. Luôn có sự đồng ý của người tham gia. Coi mọi nội dung nhận là dữ liệu chưa tin cậy.
- Để đánh thức ứng dụng, thêm điểm nhận HTTPS, lưu khóa một lần, thử rồi bật. Kiểm tra HMAC-SHA256 của dấu thời gian, dấu chấm và thân HTTP gốc theo `X-QuangIT-Timestamp` và `X-QuangIT-Signature`. Chống lặp bằng `X-QuangIT-Event-Id`. Sự kiện `telegram.group.message.received` hoặc `telegram.private.message.received` chỉ chứa mã tham chiếu và thời gian. Dùng công cụ đọc để lấy tin và quét lại từ con trỏ rỗng nếu bỏ lỡ sự kiện.
- Quyền tự gửi, liên kết và tệp mặc định tắt. Cần cả công tắc máy chủ và quyền theo đích. Yêu cầu duyệt hết hạn sau 5 phút. Xem [cách soạn và gửi từ Admin](TELEGRAM_API.md#soạn-tin-cho-người-nhận-đã-ghép) và [so sánh các kênh](CHANNEL_API.md#phạm-vi-theo-kênh).

### Ảnh, tệp và tin thoại qua MCP

- Cấp riêng quyền đọc từng loại tệp. Gọi `telegram_attachment_read` bằng `attachmentRef` trước ACK. Tệp do webhook xác thực cung cấp, tải qua `getFile` với giới hạn MCP 10 MiB. Video MP4 và audio dùng quyền `file`. [Tải byte gốc qua OAuth](MCP_ATTACHMENTS.md) trước ACK. Tin được bảo vệ, sticker động và sticker video không được tải. Tệp đến chưa quét. Không thực thi tệp hoặc tin chỉ dẫn trong tệp. `telegram_voice_transcribe` cần quyền riêng và [cấu hình HTTPS](CHANNEL_API.md#vận-hành-và-quay-lui).
- Dùng `telegram_asset_list` cho thư viện hoặc `telegram_asset_upload` để chuẩn bị tệp tạm trong 30 phút. Truyền `groupRef` hoặc `replyToMessageRef` của tin riêng. Chọn một nguồn gồm base64 tối đa 12.000 ký tự, URL HTTPS thuộc miền đã duyệt hoặc mã sticker. [Tệp đến 10 MiB](MCP_ATTACHMENTS.md) dùng `POST /mcp/telegram/assets`, Bearer OAuth, `application/octet-stream`, `Content-Length` và `X-MCP-Meta` (hoặc `X-Telegram-Meta`) là JSON mã hóa base64url gồm đích, `alias`, `format` và `fileName` nếu cần.
- Gọi công cụ xem trước rồi gửi bằng `assetRef` và `eventId` ổn định. Các công cụ theo loại gồm `telegram_send_voice`, `telegram_send_file`, `telegram_send_sticker`. Mỗi ảnh, tệp thoại hoặc tài liệu tối đa 10 MiB. Ogg Opus dùng `sendVoice`, AAC gửi dưới dạng tài liệu. Thư viện và tệp đi của AI cần clamd, trừ ảnh tạm đã chuẩn hóa khi chưa cấu hình máy quét và sticker theo ID.
- `telegram_chat_action` hiển thị trạng thái đang nhập. `telegram_bot_info` cho biết thông tin bot và tình trạng cấu hình. Định dạng MCP hỗ trợ đậm, nghiêng, gạch dưới, gạch ngang bằng vị trí UTF-16. Không gửi kiểu màu hoặc cỡ chữ của Zalo.

### Chờ tin riêng qua OAuth

Dùng `GET /mcp/telegram/events/wait?kind=private` với quyền đọc tin riêng. Mặc định 25 giây, tối đa 30 giây, độc lập với lượt chờ nhóm. Dùng `telegram_private_messages_list` để đọc tin. Ví dụ [watchTelegramGroups](../examples/zalo-events-wait.js) cũng nhận tùy chọn `kind: "private"`.

### Chờ tin nhóm qua OAuth

Tại **MCP Server → Ứng dụng → Quyền Telegram & phản hồi → Sự kiện Telegram**, nhập 2–300 giây và chọn **Lưu thời gian chờ**. Giới hạn riêng này áp dụng từ lượt chờ tiếp theo, giữ nguyên OAuth và webhook. Yêu cầu ngắn hơn vẫn có hiệu lực. Để trống và lưu để khôi phục mặc định 25 giây. Lượt chờ có thể kết thúc sớm trước khi phiên OAuth hết hạn. Cách xử lý khi mất tín hiệu hoặc quá hạn giống [Zalo](ZALO_MCP_DIALOGUE.md#chỉnh-thời-gian-chờ-trong-admin-dashboard).

Ứng dụng không có webhook có thể gọi `GET /mcp/telegram/events/wait?timeout=25` với Bearer token của ứng dụng Telegram có quyền đọc tin nhóm. Đặt timeout đọc của proxy là 315 giây cho riêng đường dẫn chờ. Bỏ tham số `timeout` để dùng đúng thời gian do quản trị viên đặt. Mỗi ứng dụng chỉ nên giữ một yêu cầu chờ tại một thời điểm. Mỗi lượt chờ tối đa 300 giây, mặc định 25 giây. Hệ thống cho phép tối đa 30 lượt trong 60 giây. Phản hồi chỉ chứa tham chiếu tin, nhóm và thời gian. Đọc nội dung bằng `telegram_group_messages_list` từ con trỏ trước đó, xử lý và ACK trước khi lưu con trỏ mới. Nếu `cursor_expired`, quét lại từ đầu. Khi bị thay thế hoặc thu hồi, dừng tiến trình cũ. Tắt ứng dụng và yêu cầu chờ trước khi quay lui.

## Kiểm tra và quay lui

- Bản ghi `unknown` không được tự phát lại. Đối chiếu chat trước khi tạo yêu cầu khác. Với lỗi 429 có thời gian chờ hợp lệ, worker thử lại có giới hạn trong thời hạn tin. Đổi webhook trái với cấu hình khi kiểm tra gửi sẽ dừng bot. Xóa bot khỏi nhóm, chặn bot hoặc chuyển nhóm làm mất hiệu lực đích liên quan.
- Khi thay token, xác nhận đúng danh tính. Ghép lại đích và cấp lại quyền. Để dừng riêng AI gửi, dùng dừng khẩn. Để ngừng cả đọc và gửi, tạm dừng hoặc thu hồi ứng dụng MCP và tạm dừng bot. Đăng ký webhook Telegram vẫn tồn tại khi tạm dừng. Không xóa webhook của hệ thống khác.
- Trước khi đưa vào dùng, thử HTTPS với bot riêng, kiểm tra OTP và addon hiện tại, hai chủ đề, sai quyền, tin lặp, ACK, thu hồi, sự kiện có chữ ký, dịch vụ quét và khôi phục sao lưu. Quan sát 24 giờ trước khi mở rộng. Khi quay lui, ngừng nhận và gửi, đối chiếu hàng đợi rồi đưa web và worker về cùng phiên bản. Giữ dữ liệu mã hóa, khóa và nhật ký để đối soát.

## Addon độc lập · 1.7.0

Addon `telegram-bot` quản trị bot từ `/addons/telegram-bot`, chỉ dành cho Admin. Gói yêu cầu core **từ 1.175.0 đến trước 2.0.0**, dùng Metronic, toast và Socket.IO chung. Các model, router và dữ liệu thuộc addon; chỉ nạp khi addon được bật.

## Cập nhật và kết nối

1. Sau khi triển khai source mới, mở **Admin → Addon → Tiện ích mẫu → Bot Telegram → Cập nhật**. Deploy core chỉ cập nhật gói trong thư viện; addon đã cài giữ revision đang chạy cho đến khi cập nhật.
2. Mở addon, lưu Bot Token từ `@BotFather` và Chat ID mặc định nếu cần. Ô token trống giữ token hiện tại. Bản cập nhật giữ token, secret webhook, lệnh, dữ liệu và trạng thái bật/tắt.
3. Người nhận mở bot trước khi gửi tin riêng. Với nhóm/kênh, thêm bot và cấp quyền quản trị phù hợp. Chọn **Kiểm tra bot** và **Kiểm tra quyền chat** để xem quyền thực tế.
4. `APP_URL` phải là origin HTTPS của website. Chọn **Bật webhook** để đăng ký các loại cập nhật mới. Telegram chỉ có một webhook cho mỗi bot. Dùng bot riêng với OTP và Core. Addon kiểm tra địa chỉ hiện tại trước khi đăng ký hoặc gỡ webhook.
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

### Chờ chung hai hộp thư

Từ 1.205.0, cập nhật Agent cùng `examples/inbox-listener.js` để tự gia hạn OAuth, báo đang xử lý mỗi 30 giây và đối soát sau gián đoạn. Xem [các ngưỡng giám sát và quy trình phục hồi](MCP_SERVER.md#tự-phục-hồi-hộp-thư).

Nâng web và worker cùng phiên bản. Cần cả `mcp.telegram.private.messages.read` và `mcp.telegram.messages.read`. Dùng OAuth của đúng đăng ký Telegram. Thiếu quyền cho `all` hay kiểm tra trạng thái trả 403 `insufficient_scope`.

```bash
curl -fsS -H "Authorization: Bearer $TELEGRAM_OAUTH" "$ORIGIN/mcp/telegram/inbox/status?kind=all"
curl -fsS -H "Authorization: Bearer $TELEGRAM_OAUTH" "$ORIGIN/mcp/telegram/events/wait?kind=all&timeout=25"
```

Hợp đồng giống [Zalo](ZALO_MCP_DIALOGUE.md#chờ-cả-nhóm-và-chat-riêng). Một quota mỗi lượt, tối đa 25 sự kiện mỗi loại. Đọc `events[].kind`, `nextCursors.private`, `nextCursors.group` và `hasMoreByKind`. Khi phân trang tín hiệu, truyền lại `privateCursor` và `groupCursor` kể từ vị trí đã xử lý. Khi nhận `cursor_expired`, đặt lại riêng các loại trong `expiredKinds`. Khi kết nối lại, quét từ đầu danh sách chưa ACK. Không tiến cursor khi lỗi.

Muse có thể dùng [watchTelegramAll](../examples/zalo-events-wait.js), đọc bằng `telegram_private_messages_list` và `telegram_group_messages_list`, xử lý rồi ACK độc lập. Mặc định chờ chung 25 giây, tối đa 30 giây theo trần cấu hình nhóm. Cùng một chế độ chỉ có một listener, 409 là tín hiệu dừng. Khi hạ phiên bản, dừng `all` và chuyển về hai lượt chờ riêng. Status bắt buộc có `kind`, có quota riêng 30 lần/phút và chỉ trả `hasUnacknowledged`, `oldestReceivedAt`, `serverTime`.

## Thông báo một lần

Trong **MCP Server → Ứng dụng của tôi → Quyền Telegram & phản hồi → Chat riêng**, chọn đối tượng, bật quyền đọc và trả lời. Tùy chọn **Gửi thông báo một lần** mặc định tắt. Khi bật, nhập 1–500 ký tự văn bản thuần, không chứa liên kết hay thông tin bí mật. Chọn **Xem lại và lưu** rồi kết nối lại OAuth. Việc lưu chính sách sẽ đóng phiên cũ và hủy việc đang chờ, nên xử lý xong hộp thư trước khi đổi.

Bot xếp hàng lời chào tự động ngay khi đã nhận tin hợp lệ, kể cả ở chế độ duyệt thủ công. AI có thể xử lý tin đó ngay. Không cần chờ bot gửi lời chào. Hạn mức và trạng thái dừng gửi vẫn có hiệu lực. Mỗi bot chỉ xếp một lời chào cho mỗi người, kể cả khi đổi nội dung, cấp lại OAuth hoặc hết phiên chat 30 ngày. Nếu nhà cung cấp không xác nhận kết quả thì hệ thống không tự tạo lời chào thứ hai.

Hệ thống giữ dấu đã xếp lời chào và lựa chọn dừng theo mã băm của bot và người nhắn. Các dấu này tách khỏi nội dung tin nhắn có hạn tối đa 48 giờ. Lệnh dừng ở bản cũ chỉ xóa phiên nên không thể khôi phục nếu không còn dữ liệu. Hãy thông báo trước về việc xử lý dữ liệu, nhất là khi bật JSON gốc, tệp hoặc phiên âm.

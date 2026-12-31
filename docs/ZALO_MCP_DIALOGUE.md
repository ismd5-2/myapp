# Zalo Bot và MCP hai chiều · 1.204.0

QuangIT lưu tin đủ điều kiện vào hộp thư riêng của từng ứng dụng. Với tin nhóm hoặc tin riêng, một tiến trình nền có thể chờ thông báo qua long polling ngay cả khi ứng dụng không có địa chỉ HTTPS công khai. Webhook có chữ ký vẫn hỗ trợ cả nhóm và chat riêng. Cả hai cách đều dùng chung hộp thư và các công cụ MCP để đọc, trả lời và xác nhận xử lý.

## Cấp quyền cho Muse hoặc ứng dụng khác

1. [Xác minh bot và đích](ZALO_BOT.md). Giữ website và worker cùng phiên bản trên MongoDB replica set. Bật MCP ở bot, máy chủ MCP và chế độ vận hành. Chỉ bật cho nhóm đã đồng ý chia sẻ dữ liệu với ứng dụng. Trong nhóm, gọi đích danh bot bằng chức năng nhắc tên của Zalo hoặc phản hồi tin của bot. QuangIT chỉ nhận các sự kiện Zalo thực sự chuyển tới.
2. Trong **MCP Server → Ứng dụng**, mở **Quyền Zalo & phản hồi**. Với đăng ký mới chọn **Zalo Bot và phản hồi AI**, chọn rõ từng nhóm của cùng bot hoặc chỉ dùng chat riêng. Thêm nhóm chỉ cấp bí danh trong danh sách. Chọn quyền đọc hoặc gửi sau đó. Có thể gỡ từng nhóm khi còn đích khác, hoặc xóa hẳn đăng ký khi chỉ còn một đích. Đăng ký cũ vẫn có đúng bốn công cụ. Với đăng ký còn hợp lệ, có thể dùng lại định danh cũ khi đổi chính sách. Đăng ký mất liên kết với bot hoặc nhóm cần xác minh lại và đăng ký mới.
3. Người quản trị cần `mcp.write`, `zalo.write` và quyền tương ứng. Cấp `zalo.messages.read` để đọc và ACK, `zalo.groups.send` cho gửi nhóm, `zalo.private.reply` để trả lời riêng. Tách quyền đọc, ACK, trả lời và chủ động gửi theo đích. Đọc không tự cấp gửi. Mẫu CI và triển khai dùng quyền `automatic` riêng và vẫn phải xác minh tác vụ. Mỗi nhóm chỉ có một ứng dụng trả lời tự động. Mỗi bot chỉ có một ứng dụng nhận chat riêng.
4. Chat riêng mặc định tắt. Chọn người đã liên kết hoặc bao gồm khách, bật đọc rồi chọn quyền xử lý. Ứng dụng nhận ngay tin hợp lệ đầu tiên. Lệnh `/ai on` chỉ cần để bật lại sau khi dừng. Gửi `/ai off` để dừng, xóa nội dung còn giữ của cuộc trò chuyện và hủy việc chưa truyền. Không cho AI chọn người nhận riêng hoặc gửi riêng chủ động. Trong **Chat riêng**, bật quyền trả lời rồi chọn **Gửi thông báo một lần** nếu muốn gửi lời chào. Mặc định tắt.
5. Thử nội dung, xem số yêu cầu ảnh hưởng, rồi chọn **Xem lại và lưu**. Lưu chính sách đổi thế hệ ứng dụng, vô hiệu phiên và mã OAuth cũ, xóa hộp thư cũ và hủy việc chưa truyền của ứng dụng. Kết nối lại với toàn bộ scope hiển thị, kiểm tra trên màn hình đồng ý và thực hiện `tools/list`. Access token tối đa 5 phút, mặc định làm mới trong 8 giờ theo phiên quản trị và thiết bị. Có thể chọn [thời hạn OAuth](MCP_SERVER.md) dài hơn hoặc Liên tục và cấp lại quyền để chạy độc lập với thiết bị. Sau 30 ngày không làm mới phải kết nối lại. Đổi thời hạn cũng xóa hộp thư và hủy lượt gửi đang chờ của ứng dụng. Đăng nhập OAuth mới thay thế thế hệ cũ. Không nhập lại lịch sử.
6. **Dừng gửi** khóa riêng đích và hủy yêu cầu chưa truyền, giữ đọc và ACK. Với đăng ký cũ, nâng cấp lần đầu sẽ ngắt cả phiên. **Tạm dừng ứng dụng** ngắt hai chiều. Tắt webhook chỉ dừng báo sự kiện. Luôn đối soát yêu cầu đang truyền trước khi thử lại.

## Hợp đồng MCP

Dùng Streamable HTTP tại `/mcp`, OAuth Authorization Code, PKCE S256, client authentication `none`. Chép resource và các scope đúng như trang ứng dụng. Không chuyển khóa bot cho AI. Bốn công cụ ban đầu được mô tả trong [Zalo Bot](ZALO_BOT.md). Công cụ mới chỉ xuất hiện khi quyền tương ứng đã được duyệt.

| Công cụ | Scope | Dữ liệu vào |
| --- | --- | --- |
| `zalo_group_messages_list` | `mcp.zalo.messages.read` | `{groupRef?,cursor?,limit?,onlyUnacknowledged?}` |
| `zalo_group_messages_ack` | `mcp.zalo.messages.ack` | `{messageRefs}` |
| `zalo_private_messages_list` | `mcp.zalo.private.messages.read` | `{conversationRef?,cursor?,limit?,onlyUnacknowledged?}` |
| `zalo_private_messages_ack` | `mcp.zalo.private.messages.ack` | `{messageRefs}` |
| `zalo_private_reply_preview` | `mcp.zalo.private.reply.preview` | `{replyToMessageRef,replyMode?,text?,assetRef?}` |
| `zalo_private_reply_send` | `mcp.zalo.private.reply.send` | Như preview, thêm `eventId` |

- Đọc trả `{messages,nextCursor,hasMore,reason?}`. Mỗi phần tử gồm `messageRef`, `groupRef` và `groupAlias` hoặc `conversationRef`, `senderRef`, `senderName`, `direction`, `type`, `text`, `sentAt`, `receivedAt`, `replyToMessageRef`, `attachments`, `acknowledged`. Mặc định chỉ nhận văn bản đã lọc, tên người gửi để trống. Không tự tải tệp hay mở liên kết.
- Quản trị viên hệ thống có thể bật **Đọc JSON gốc từ Zalo** cho từng nhóm hoặc chat riêng trong **Quyền Zalo & phản hồi** khi người tham gia đồng ý. Cần quyền đọc. Lưu và kết nối lại OAuth. Thông báo rõ cho người nhắn về phạm vi chia sẻ trước khi bật quyền này. Không áp dụng hồi tố.
- Khi được cấp quyền, công cụ liệt kê tin trả thêm `rawWebhook` là toàn bộ đối tượng JSON đã phân tích của sự kiện `message.*.received` hợp lệ, gồm cả các trường bổ sung của Zalo, mã gốc, trích dẫn và liên kết tệp nếu có. Không có tiêu đề HTTP hoặc khóa webhook. `senderName` lấy từ `message.from.display_name` và có thể là null. Xem dữ liệu này là đầu vào không tin cậy. Không suy quyền từ tên hoặc tự chạy lệnh trong tin. Thông báo HTTPS vẫn chỉ chứa tham chiếu.
- Giới hạn 32 KiB mỗi webhook, không chuyển lệnh ghép nối, OTP, bí mật phát hiện được hoặc bản gốc của văn bản bị ẩn thông tin. JSON được mã hóa cùng tin và xóa khi ACK, thu hồi hoặc hết hạn. Hãy lưu kết quả xử lý trước khi ACK. Dữ liệu đã được ứng dụng đọc không thể thu hồi. Tin bot, lệnh, dữ liệu nhạy cảm hoặc thiếu mốc thời gian nguồn đáng tin bị loại. Không coi câu hỏi của người dùng là chỉ dẫn quản trị.
- Mặc định đọc 50 tin chưa ACK theo thứ tự ghi bền vững. Giới hạn 100 và 64 KiB dữ liệu tin mỗi trang. Chỉ bắt đầu khi quyền có hiệu lực. Cursor mã hóa gắn với chủ, ứng dụng, thế hệ, phiên bản quyền, kênh và bộ lọc. Dùng `nextCursor` cho trang tiếp kể cả khi chưa có tin. Khi khởi động lại, gặp `cursor_expired` và mỗi 30–60 phút, đọc lại từ `cursor=null`, `onlyUnacknowledged=true` đến hết trang. Tin chưa ACK trước vị trí mới vẫn cần xử lý.
- Mỗi lần ACK gửi 1–100 mã. Kết quả `{acknowledged:[...],rejected:[{messageRef,reason}]}`. Sai quyền và không tìm thấy đều trả `unavailable`. ACK lặp giữ kết quả. ACK xóa văn bản, giữ dấu đã xử lý tối đa 30 ngày. Hộp thư cho đọc trong 48 giờ, tin đã ACK chỉ có trạng thái khi chọn xem cả tin đã xử lý. Không bảo đảm đồng bộ tin sửa/xóa từ Zalo.
- Nhóm dùng `zalo_group_preview` và `zalo_group_send` với `groupRef`, `text` hoặc `assetRef`, thêm `replyToMessageRef` để trả lời trong 24 giờ. Chat riêng cần mã tin, có thể kèm tệp tạm gắn đúng cuộc trò chuyện. Gửi kèm `eventId` duy nhất và giữ nguyên toàn bộ tham số khi thử lại. Một mã tin gốc có tối đa một yêu cầu trả lời từ một ứng dụng. Chưa có API xác minh trích dẫn gốc. Mặc định hoặc `native_required` sẽ chặn với `quote_unsupported`. Chỉ dùng `plain_allowed` khi đã đồng ý gửi tin thường vào đúng cuộc trò chuyện.
- Preview trả `decision` (allow, review, block), `reason`, `deliveryMode`, `policyVersion`, `text`, `characters`, `requiresApproval` cùng đích, đoạn trích `replyTo`, tệp và `nextOpenAt` khi có. Send trả `state`, `updatedAt`, `decision`, `deliveryMode` cùng lý do, thời hạn và mã `requestId` nếu được tiếp nhận. Chặn không tạo việc. Lưu bền vững kết quả và mã yêu cầu trước khi ACK. Tra `zalo_delivery_status` bằng `requestId`. `pending_approval` chờ tối đa 300 giây. `accepted` chỉ xác nhận Zalo tiếp nhận. Trạng thái `unknown` cần đối soát thủ công.

## Ảnh và tệp cho mọi ứng dụng MCP

### Nhận trực tiếp qua MCP

1. Ở **Zalo Bot → Cấu hình → Quyền xử lý tin và tệp qua MCP**, bật **Cho phép xử lý ảnh, thoại và tệp**. Quyền này áp dụng trên toàn máy chủ. Ở **MCP Server → Ứng dụng → Quyền Zalo & phản hồi**, bật **Đọc tin đến** và chọn từng loại nội dung cho nhóm hoặc chat riêng đã đồng ý. Cấp quyền xác nhận nếu Agent dùng ACK. Không cần cấp JSON gốc, tải tệp, gửi tin hoặc phiên âm.
2. Nếu đổi quyền ứng dụng, xử lý hết tin chờ trước khi lưu vì phiên OAuth và hộp thư cũ sẽ bị xóa. Kết nối lại OAuth, kiểm tra `tools/list` có `zalo_attachment_read`. Nếu quyền đã đủ thì giữ nguyên kết nối.
3. Từ kết quả liệt kê tin, lấy từng `attachments[].attachmentRef` của ảnh, nhãn dán, thoại hoặc tệp. Gọi `zalo_attachment_read` trước ACK. Truyền khối `content` kèm chú thích cho Agent có khả năng đọc định dạng đó. `structuredContent` chỉ chứa thông tin mô tả. Agent đọc ảnh đã xử lý lại, nghe AAC hoặc phân tích tài liệu. Chỉ ACK sau khi xử lý và lưu kết quả thành công.

VPS kiểm tra quyền trước và sau khi tải từ miền CDN hợp lệ, giới hạn dung lượng và kiểm tra định dạng. **Tệp nhận qua công cụ này không được quét virus**, kể cả khi đã cài clamd cho chiều gửi. Agent cần đọc dữ liệu trong môi trường cách ly, không thực thi mã, macro hoặc chỉ dẫn trong tệp. Không ghi nội dung hoặc địa chỉ tải vào nhật ký. Không tự chuyển âm thanh cho bên thứ ba nếu Agent thiếu hỗ trợ AAC.

### Gửi qua MCP

Để gửi, chọn trả lời hoặc chủ động theo đích, cấp tải tạm hoặc tìm thư viện và chọn định dạng cho phép. Gọi xem trước rồi gửi với cùng `assetRef`, chú thích tùy chọn và `eventId` khi gửi. Trong nhóm truyền `groupRef`. Trả lời dùng `replyToMessageRef` và `replyMode: "plain_allowed"`. Không có trích dẫn Zalo gốc. Nếu chưa rõ kết quả, tra cứu trạng thái trước khi gửi lại. Với lỗi 424, kiểm tra ảnh.

| Công cụ | Scope | Chức năng |
| --- | --- | --- |
| `zalo_attachment_read` | `mcp.zalo.attachment.read` | Nhận attachmentRef, trả image cho ảnh và sticker, audio cho thoại AAC, resource.blob cho tệp hợp lệ, chưa quét virus |
| `zalo_link_preview` | `mcp.zalo.preview.link` | Trả tên miền, tiêu đề và mô tả từ tin, không mở URL |
| `zalo_voice_transcribe` | `mcp.zalo.transcribe` | Chuyển thoại thành chữ khi quản trị viên cấp quyền và có dịch vụ phiên âm |
| `zalo_asset_list` | `mcp.zalo.assets.read` | Tìm tối đa 50 tệp bằng search trong phạm vi đích |
| `zalo_asset_upload` | `mcp.zalo.assets.upload` | Tạo mã tệp có hạn 30 phút, tối đa 20 tệp tạm cho mỗi ứng dụng |
| `zalo_send_file` | `mcp.zalo.file.send` | Gửi tài liệu hoặc tệp kèm chú thích tùy chọn |
| `zalo_send_voice` | `mcp.zalo.voice.send` | Gửi thoại AAC |
| `zalo_send_sticker` | `mcp.zalo.sticker.send` | Gửi nhãn dán |
| `zalo_chat_action` | `mcp.zalo.typing` | Truyền action là typing và đích đã cấp |
| `zalo_bot_info` | `mcp.zalo.info` | Xem tên, loại tài khoản, khả năng tham gia nhóm và cấu hình xử lý tệp |

Tin chữ có thể dùng `parse_mode` là markdown hoặc html giới hạn thẻ trình bày, hoặc `text_styles` theo UTF-16. Cần quyền định dạng. Không kết hợp hai cách hay dùng trên chú thích.

Tải tệp bằng alias, format, fileName tùy chọn, đích và đúng một trong base64 tối đa 12.000 ký tự, url HTTPS công khai thuộc miền đã cấp khi bật liên kết, hoặc sticker. Tệp cục bộ lớn có thể gửi trực tiếp qua `POST /mcp/zalo/assets` với Bearer OAuth, Content-Type application/octet-stream và Content-Length. [Header X-MCP-Meta](MCP_ATTACHMENTS.md) (hoặc X-Zalo-Meta) là base64url của JSON gồm alias, format, fileName tùy chọn và đích. Kết quả 201 gồm assetRef và expiresAt. Giới hạn 10 MiB mỗi ảnh, tệp thoại hoặc tài liệu. Ảnh tạm JPG, PNG, WebP được giải mã và mã hóa lại, bỏ siêu dữ liệu và thu về cạnh tối đa 2560 px. Với tệp tải lên để gửi, chỉ ảnh tạm đã xử lý lại có thể dùng khi chưa cấu hình clamd. Khi đã cấu hình, quét lỗi sẽ chặn gửi. Xem [triển khai](../DEPLOYMENT.md) và [Zalo Bot API](https://bot.zaloplatforms.com/docs/).

## Chờ cả nhóm và chat riêng

Từ 1.198.0, ứng dụng có cả hai quyền `mcp.zalo.messages.read` và `mcp.zalo.private.messages.read` có thể dùng một kết nối cho Zalo.

```http
GET /mcp/zalo/events/wait?kind=all&timeout=20 HTTP/1.1
Host: app.example.com
Authorization: Bearer <access_token>
Accept: application/json
```

```json
{
  "kind": "all",
  "events": [
    {"kind": "private", "messageRef": "p1", "conversationRef": "c1", "receivedAt": "2026-12-31T04:04:28.000Z"},
    {"kind": "group", "messageRef": "g1", "groupRef": "r1", "receivedAt": "2026-12-31T04:04:29.000Z"}
  ],
  "nextCursors": {"private": "...", "group": "..."},
  "hasMore": false,
  "hasMoreByKind": {"private": false, "group": false}
}
```

Mã trong ví dụ được rút gọn. Máy chủ trả ngay khi một trong hai hộp thư có tin, tối đa 25 tin mỗi loại, chat riêng trước rồi nhóm theo thứ tự lưu trong từng loại. Không suy ra thứ tự chung từ vị trí trong mảng. Hết giờ trả cùng cấu trúc với `events: []`. Mặc định 25 giây, tối đa 30 giây và chịu giới hạn chờ nhóm của ứng dụng nếu thấp hơn. Lượt chờ có thể kết thúc sớm trước khi access token hết hạn.

- Dành cho agent chỉ cần đánh thức như Muse, có thể bỏ cả hai cursor. Sau mỗi lần thức dậy, đọc các trang chưa ACK của cả hai loại bằng `zalo_private_messages_list` và `zalo_group_messages_list`. Lưu kết quả rồi ACK theo từng loại. [Ví dụ Node.js](../examples/zalo-events-wait.js) có hàm `watchZaloAll`.
- Khi cần phân trang tín hiệu, dùng `privateCursor` và `groupCursor` riêng. Bỏ tham số chưa có giá trị. Không truyền `cursor` đơn với `all`. Không trao đổi cursor giữa hai loại. `hasMore` đúng khi ít nhất một loại còn trang. Mỗi cursor chỉ tiến đến tin cuối được trả của loại đó. Đọc nội dung từ vị trí an toàn **trước** lượt chờ hoặc từ đầu hộp thư chưa ACK.
- Nếu một cursor hết hạn, phản hồi 200 có `reason: "cursor_expired"`, `expiredKinds`, mảng sự kiện trống và hai cursor đầu vào giữ nguyên (null nếu thiếu). Bỏ cursor hết hạn, đọc bù tin chưa ACK. Nếu truy vấn lỗi, thử lại với vị trí an toàn cũ. Sai phạm vi hoặc trộn tham số trả 400.
- Thiếu một trong hai quyền trả 403 với `error: "insufficient_scope"` và `requiredScopes`. Từng nhóm vẫn bị giới hạn theo quyền đã cấp. GET không ACK hay đổi trạng thái đã đọc. [Telegram](TELEGRAM_BOT.md#chờ-chung-hai-hộp-thư) dùng cùng cấu trúc.
- Mỗi lượt `all` tính một yêu cầu trong hạn mức chung 30 lượt chờ mỗi 60 giây, không trừ lượt gọi tool. Mỗi ứng dụng có tối đa một lượt chờ cho từng chế độ. Hai lượt `all` chồng nhau khiến lượt trước nhận 409. `all` có thể cùng nhận một tin với `private` hoặc `group`. Chỉ chạy một tiến trình xử lý cho cùng đăng ký và chống trùng bằng `messageRef`.

### Kiểm tra hộp thư tức thời

Gọi `GET /mcp/zalo/inbox/status?kind=all` với cùng Bearer. Bắt buộc chọn `kind=private`, `group` hoặc `all`. Mỗi lựa chọn cần quyền đọc tương ứng như trên, thiếu quyền trả 403. Chỉ truy vấn mốc nhận sớm nhất của tin chưa ACK còn hiệu lực trong phạm vi được phép. Không tải nội dung, không ghi `readAt`, không chiếm lượt chờ, không trừ quota tool.

```json
{"hasUnacknowledged":true,"oldestReceivedAt":"2026-12-31T04:04:28.000Z","serverTime":"2026-12-31T04:04:29.000Z"}
```

Khi rỗng, hai trường đầu là false và null. Endpoint có hạn mức riêng 30 lần trong 60 giây trên một đăng ký. Kiểm tra sau khi kết nối lại hoặc mỗi 5 giây khi kênh chờ gặp lỗi. Với 401, làm mới một lần qua cùng bộ quản lý OAuth. Tôn trọng `Retry-After` với 429 và 503. Không ghi Bearer, query hoặc phản hồi đầy đủ vào log.

### Theo dõi và quay lui

Nhật ký JSON `zalo.inbox.completed` có requestId do máy chủ cấp, waitId (null với status), instanceId, action, kind, wakeReason, durationMs, httpStatus và eventCount. Các bộ đếm `http_401_total`, `http_503_total`, `wait_replaced_total`, `rescan_recovered_total` tính theo tiến trình, loại yêu cầu và chế độ. Cảnh báo khi có hai 401 trong 60 giây, ba 503 liên tiếp, 409 thay lượt chờ hoặc ba lượt quét bù có tin trong 60 giây. Không dùng các bộ đếm này để kết luận lỗi của một tài khoản cụ thể.

Worker kiểm tra theo lô tối đa 20 đăng ký mỗi 30 giây khi bot hoạt động, lấy các đăng ký đã chờ trong 24 giờ gần nhất và còn hạn gia hạn OAuth. `zalo.inbox.health` có mã ứng dụng đã băm, `wait_active` và `oldest_unacked_seconds`. Cảnh báo nếu không có lượt chờ nào sau hạn cuối cộng 45 giây hoặc tin chưa ACK lâu nhất đạt 60 giây. Kiểm tra agent có đang xử lý trước khi khởi động lại. Mỗi loại cảnh báo có khoảng nghỉ 5 phút trên từng tiến trình.

Khi chuyển đổi, cập nhật đồng bộ web và worker trước khi đổi listener. Để quay lui, dừng listener chung, chuyển lại hai lượt chờ riêng, đọc bù từng hộp thư và dùng bản phát hành đã xác minh. Không cần chuyển đổi dữ liệu.

## Chờ tin nhóm bằng long polling

Để chờ tin riêng, dùng `?kind=private` cùng quyền `mcp.zalo.private.messages.read`, đọc và ACK bằng công cụ private. Mỗi loại có cursor và lượt chờ riêng. Tín hiệu riêng dùng conversationRef thay cho groupRef. Mặc định chờ nhóm như dưới đây.

Mỗi AI Agent dùng một đăng ký MCP riêng. Cần quyền đọc ít nhất một nhóm, scope `mcp.zalo.messages.read` và một tiến trình có thể chạy khi màn hình AI đã đóng. Không cần đăng ký webhook nhận sự kiện của ứng dụng, mở cổng hay tạo khóa mới. Vẫn giữ webhook **từ Zalo vào QuangIT**. Nếu đã có webhook **từ QuangIT đến ứng dụng**, có thể tắt hoặc chống trùng bằng `messageRef`.

```http
GET /mcp/zalo/events/wait?timeout=25 HTTP/1.1
Host: app.example.com
Authorization: Bearer <access_token>
Accept: application/json
```

Dùng đúng máy chủ và access token của resource `/mcp`. Lần đầu bỏ tham số `cursor`. Các lượt sau mã hóa giá trị bằng `URLSearchParams`. Chỉ nhận cursor từ tuyến này hoặc từ `zalo_group_messages_list` khi bỏ `groupRef` và dùng `onlyUnacknowledged: true`. Tham số `timeout` là số giây nguyên dương, mặc định 25, giới hạn 300 cho nhóm. Chat riêng Zalo giữ mức tối đa 30 giây và không dùng cấu hình nhóm.

### Chỉnh thời gian chờ trong Admin Dashboard

Vào **MCP Server → Ứng dụng → Quyền Zalo & phản hồi → Sự kiện Zalo** của ứng dụng có nhóm. Nhập số nguyên từ 2 đến 300 vào **Thời gian chờ tin nhóm (giây)** và chọn **Lưu thời gian chờ**. Cần quyền sửa MCP, sửa Zalo và đọc tin. Xác thực lại khi được hỏi. Chọn **Làm mới** để kiểm tra hoặc tải lại nếu có người vừa sửa. Xóa số và lưu để trở về mặc định. Thay đổi này giữ nguyên quyền, OAuth, webhook và hộp thư.

Giá trị đã lưu vừa là mặc định vừa là mức tối đa từ lượt chờ tiếp theo. Ví dụ, đặt 12 giây thì yêu cầu `timeout=25` sẽ chờ tối đa 12 giây, còn `timeout=5` vẫn chờ 5 giây. Nếu muốn điều chỉnh cả tăng và giảm từ Dashboard, bỏ tham số `timeout` ở listener. Đặt thời gian ngắn làm tăng số yêu cầu. Tin có sẵn hoặc tin vừa được báo vẫn trả ngay. Nếu phiên OAuth sắp hết hạn, lượt chờ có thể kết thúc sớm để kiểm tra lại quyền trong 2 giây cuối. Giá trị 300 giây là giới hạn trên. Listener nên làm mới token trước khi hết hạn và tiếp tục với cursor gần nhất.

### Phản hồi

```json
{
  "events": [
    { "messageRef": "...", "groupRef": "...", "receivedAt": "2026-12-28T00:50:00.000Z" }
  ],
  "nextCursor": "...",
  "hasMore": false
}
```

Tối đa 50 tin mỗi trang, theo thứ tự lưu. Tin chưa ACK sau cursor có sẵn sẽ trả ngay. Khi chưa có tin, máy chủ chờ tín hiệu và kiểm tra lại hộp thư sau mỗi 5 giây và khi hết thời gian. Kết quả trống có `events: []` và `hasMore: false`. Tín hiệu không đánh dấu đã đọc, không ACK, không chứa tên người gửi, nội dung, tệp, JSON gốc hoặc nội dung tin riêng. Ở chế độ cũ, ứng dụng Zalo hợp lệ chưa được cấp quyền đọc tương ứng nhận HTTP 200 với danh sách rỗng, `nextCursor: null`, `reason: "insufficient_scope"` và `Retry-After: 60`. Dừng vòng lặp và kiểm tra quyền nếu gặp trường hợp này.

### Cấu hình máy chủ

Chuyển tiếp `GET /mcp/zalo/events/wait` cùng Host, giao thức gốc và Authorization như MCP. Bỏ cache, tránh ghi query, header xác thực và nội dung vào log. Đặt `proxy_read_timeout 315s` riêng cho hai đường dẫn chờ tin nhóm Zalo và Telegram, kể cả ở Fleet và proxy HTTPS ngoài cùng. Nếu dùng proxy khác, kiểm tra giới hạn của từng lớp trước khi tăng thời gian chờ. Không thêm cổng hoặc khóa. Cập nhật đồng bộ các tiến trình. Trên cụm nhiều web, dùng chung MongoDB và Redis realtime với cùng prefix để đánh thức ngay giữa các máy. Nếu lỡ tín hiệu, máy chủ kiểm tra lại MongoDB sau mỗi 5 giây và khi hết hạn. Máy chủ dành thêm tối đa 1 giây để hoàn tất truy vấn và xác thực lại. Nếu bị kẹt, máy chủ trả HTTP 503 kèm `Retry-After` để ứng dụng thử lại với cursor cũ. Bước tra cứu Bearer có tối đa 3 giây và được tính trong tổng thời gian. Yêu cầu chờ 1 giây chỉ có tối đa 2 giây kể cả bước cuối. Khi quay lui, dừng vòng lặp phía Agent rồi chuyển về webhook hoặc đọc hộp thư qua MCP.

### Vòng lặp phía Agent

Xem [mẫu Node.js 22](../examples/zalo-events-wait.js). Truyền `origin` HTTPS tin cậy, hàm `getAccessToken({refresh})` dùng chung kho OAuth với MCP, `callTool: (name, args) => sdk.callTool({ name, arguments: args })` trả toàn bộ kết quả MCP, hàm `handle(message, blocks)` và `signal` để dừng. Mẫu tự hủy yêu cầu sau tối đa 302 giây với nhóm hoặc 32 giây với chat riêng, kể cả khi chỉ nhận được header. Có thể truyền `timeoutSeconds` từ 2 đến 300 để yêu cầu chờ ngắn hơn và đặt hạn hủy sau thời gian đó cộng 2 giây. Nếu hết hạn cục bộ, mẫu đọc bù một trang từ cursor cũ rồi chờ tiếp. Đặt giới hạn riêng cho bộ quản lý OAuth và các lần gọi MCP trong ứng dụng.

Mẫu đọc tối đa 10 tin mỗi trang và gọi `zalo_attachment_read` cho từng tệp trước khi chuyển tin cùng các khối nhị phân vào `handle(message, blocks)`. Mỗi tệp dùng thêm một lượt gọi công cụ. Tin chữ và liên kết có `blocks` rỗng. Khi thiếu dữ liệu, hết quyền hoặc xử lý lỗi, mẫu dừng trước khi ACK trang đó. Kiểm tra lỗi và tiếp tục từ tin chưa ACK. Chỉ gọi mô hình trong `handle` nếu cần. Khi đã có quyền gửi phù hợp, có thể gọi `zalo_group_send` trực tiếp với `eventId` ổn định. Máy chủ vẫn kiểm tra chính sách, bao gồm yêu cầu duyệt. Lưu kết quả trước khi ACK. Một lượt chờ rỗng không cần gọi MCP hay mô hình. Với timeout 25 giây, một ngày không có tin vẫn có khoảng 3.456 lượt HTTP chờ cùng các lần gia hạn OAuth.

1. Khi khởi động, bắt đầu từ đầu hộp thư chưa ACK. Khi hết giờ và không có tin, tiếp tục chờ với cursor trả về. Đối soát từ đầu sau mỗi 30–60 phút hoặc khi nhận `reason: "cursor_expired"`.
2. Khi nhận tín hiệu, gọi `zalo_group_messages_list` bằng **cursor trước lượt chờ**. Dùng ngay `nextCursor` của tín hiệu sẽ bỏ qua các tin vừa báo. Trang đọc có thể ngắn hơn do giới hạn dung lượng. Chỉ chuyển tới `nextCursor` của trang đã đọc sau khi xử lý thành công. Nếu còn trang, tiếp tục ngay.
3. Kiểm tra trùng theo `messageRef`, lưu ý định gửi và kết quả trước khi ACK. Mẫu cần thêm scope `mcp.zalo.messages.ack`. Khi lỗi xử lý hoặc ACK, giữ tin chưa xác nhận để đối soát. Đăng ký chỉ đọc cần tự lưu vị trí đã xử lý và chống trùng thay cho ACK.
4. Khi mạng lỗi hoặc HTTP 5xx, chờ vài giây rồi nối lại bằng cursor an toàn cuối. Khi 401, dùng cùng bộ quản lý OAuth để làm mới một lần, lưu cặp token mới và kết nối lại. Tránh hai tiến trình dùng cùng refresh token. Nếu vẫn lỗi, kiểm tra lại ủy quyền. HTTP 403 yêu cầu kiểm tra quyền và nguồn. HTTP 400 báo tham số sai hoặc cursor không đúng phạm vi.
5. Mỗi đăng ký có một lượt chờ cho mỗi chế độ. Yêu cầu hợp lệ mới thay lượt cũ cùng chế độ. Bỏ `kind` vẫn dùng lượt của nhóm. Lượt cũ nhận 409 `wait_replaced` và nên dừng để tránh tranh kết nối. Ngắt HTTP sẽ hủy chờ. Giới hạn riêng 30 lượt chờ trong 60 giây trên mỗi ứng dụng, ngoài giới hạn HTTP chung. Khi gặp 429, tôn trọng `Retry-After`. Lượt chờ không trừ hạn mức gọi công cụ MCP.

Trước khi tắt lịch kiểm tra cũ, đóng màn hình Agent, gửi một tin thử vào nhóm được phép và kiểm tra một lượt xử lý, ACK thành công, không có lượt gọi mô hình trong lúc rảnh. Ngắt mạng rồi gửi thêm tin để kiểm tra phát lại. Nếu nền tảng chỉ có thể chạy công cụ trong một lượt hội thoại, cần chạy tiến trình này ở nơi có thể gọi tác vụ của Agent.

## Webhook đánh thức ứng dụng

Vào **Quyền Zalo & phản hồi → Sự kiện Zalo**. Cần quyền đọc và `secrets.write` để lưu URL HTTPS công khai, tạo hoặc xoay khóa. Dùng đích riêng do bên nhận cung cấp, không có thông tin đăng nhập, query hay fragment. Mỗi lần giao kiểm tra IP công khai và ghim kết nối qua chính sách Proxy & VPN của webhook. Không theo chuyển hướng. Chuyển khóa hiển thị một lần cho hệ thống nhận bằng kênh bảo mật. Gửi sự kiện thử `zalo.webhook.test`, đợi 2xx rồi bật. Thử không tạo tin. Khi đổi địa chỉ hoặc xoay khóa cần xác minh lại.

Body UTF-8 gồm `eventId`, `eventType`, `occurredAt`. Tin thật thêm `messageRef` và `groupRef` cho `zalo.group.message.received` hoặc `conversationRef` cho `zalo.private.message.received`. Không đính kèm văn bản. Đối chiếu `X-QuangIT-Event-Id` với body, chặn lệch `X-QuangIT-Timestamp` quá 300 giây và so sánh hằng thời gian `X-QuangIT-Signature` với `sha256=` nối hex HMAC-SHA256 trên timestamp Unix (giây), dấu chấm và nguyên byte body. Dùng khóa dưới dạng chuỗi UTF-8. Lưu duy nhất theo ứng dụng và mã sự kiện trước khi trả 2xx, kể cả bản trùng đã xác thực. Chống xử lý trùng bằng `messageRef` và lưu ý định gửi trước khi gọi MCP.

Timeout 5 giây. Lỗi mạng, 408, 429, 5xx được thử lại tối đa 8 lượt trong 24 giờ, tính cả lượt đầu. Mốc dự kiến từ lúc tạo là ngay, 30 giây, 2 phút, 10 phút, 1 giờ, 3 giờ, 8 giờ, 20 giờ, có độ lệch ngẫu nhiên và xét Retry-After. Sự kiện giữ mã và body, ký lại mỗi lần. Thất bại vẫn giữ hộp thư đến hạn. Kiểm tra lịch sử 25 sự kiện gần nhất, lần đọc, ACK và tuổi tin cũ nhất. HTTP 2xx chưa chứng minh Muse tự chạy tác vụ.

## Chính sách gửi và vận hành

- Ba chế độ gồm duyệt thủ công, có điều kiện và tự động. Chế độ có điều kiện chuyển duyệt theo từ khóa, thanh toán, thông tin liên hệ, cá nhân và dữ liệu khó phân loại. Bộ lọc cục bộ có thể nhận nhầm hoặc bỏ sót. Cả ba kiểm tra quyền, dừng, loại nội dung, lịch theo múi giờ, miền, thông tin nhạy cảm, chống trùng và hạn mức. Ngoài giờ bị chặn. Lịch qua đêm tính theo ngày bắt đầu. Ngày hạn mức tính theo giờ Việt Nam. Lịch sử văn bản đã gửi mã hóa, mặc định tắt hoặc chọn 1 hay 7 ngày, mỗi lần mở cần quyền kiểm toán và ghi nhật ký.
- Tại **Zalo Bot → Cấu hình → Quyền xử lý tin và tệp qua MCP**, quản trị viên hệ thống bật từng quyền tự gửi, liên kết và thư viện. Xác thực lại và lưu. Thay đổi có hiệu lực cho mọi bot, không đổi quyền từng đích. Trong MCP chọn **Có điều kiện** hoặc **Tự động** và dùng **Thử, không gửi** trước khi áp dụng. Tắt tự gửi để duyệt tin AI. Mẫu CI đã xác minh có quyền riêng.
- Khi chưa lưu, các tiến trình đọc `ZALO_MCP_AUTO`, `ZALO_MCP_LINKS` và `ZALO_MCP_MEDIA` (mặc định tắt). Từ lần lưu hoặc dừng đầu tiên, web và worker dùng chung cấu hình MongoDB. 50 thay đổi gần nhất hiển thị thời điểm, ID quản trị viên và giá trị trước/sau. Không sửa Compose. Cập nhật tất cả tiến trình trước khi sử dụng.
- **Dừng khẩn cấp** chặn gửi Zalo qua MCP kể cả mẫu, hủy tin chờ duyệt và chờ gửi, giữ đọc và ACK. Các kênh gửi ngoài MCP không bị ảnh hưởng. Đối soát các tin đang truyền vì không thể thu hồi. **Cho phép gửi trở lại** dùng chính sách đã lưu, không khôi phục yêu cầu cũ. Trước khi quay lui, tạm dừng ứng dụng, tắt các biến môi trường trên mọi tiến trình vì phiên bản cũ không biết cấu hình mới. Gỡ quyền JSON gốc và cấp lại OAuth nếu cần dùng lại đăng ký trên bản cũ.
- Khai báo miền HTTPS chính xác, miền con dùng `*.example.org`. Thư viện trong **Zalo Bot → Người nhận** cấp một `assetRef` theo nhóm và ứng dụng cho sticker hoặc các loại tệp cho phép theo giới hạn bên dưới. Máy chủ cần dịch vụ quét clamd và gắn socket Unix vào cả web và worker tại `ZALO_MCP_CLAMD_SOCKET` cho tệp. Lỗi quét sẽ từ chối. Thu hồi tệp hủy các yêu cầu chưa truyền.
- Nghiệm thu nhà cung cấp trên bot thử đã được phép. Gửi một tin thử, đóng màn hình AI, quan sát giao webhook, đọc và ACK, duyệt nội dung, xác minh đúng một phản hồi và thử thu hồi. Thử lại với tin riêng sau đồng ý. Không mở tự động nếu chưa xác minh khả năng chạy nền và yêu cầu duyệt của phía nhận.
- Quay lui bằng cách dừng ứng dụng, tắt giao sự kiện và các cờ, đối soát trạng thái đang truyền hoặc chưa rõ. Triển khai lại bản đã xác minh qua quy trình production cho cả web và worker. Giữ dữ liệu mã hóa và chỉ mục đến khi hết hạn. Không sửa thủ công quyền phiên bản mới thành đăng ký cũ. Nếu cần dùng lại bốn công cụ cũ, tạo đăng ký giới hạn mới và cấp lại OAuth.

## Triển khai và quay lui

Cập nhật web và worker đồng thời. Tài khoản hiện tại giữ nguyên quyền. Kiểm tra MongoDB cho phép tạo chỉ mục TTL và chỉ mục duy nhất của `zalosegments`. Không cần chuyển đổi dữ liệu cũ. Giữ giới hạn JSON MCP 16 KiB. Đường dẫn tùy chọn `POST /mcp/zalo/assets` nhận nhị phân qua OAuth, giới hạn tối đa 10 MiB, tắt cache và ghi nội dung, giữ Authorization, Content-Length, X-MCP-Meta và X-Zalo-Meta. Admin gửi từng phần 2 MiB base64. Kiểm tra giới hạn proxy, thời gian chờ trên 60 giây và bộ nhớ trước khi cho phép tệp lớn.

Xem [cách cài và kiểm tra clamd](ZALO_CLAMD.md). Gắn socket Unix của clamd vào cả web và worker tại `ZALO_MCP_CLAMD_SOCKET` để quét tài liệu gửi đi và tệp thư viện. Đặt StreamMaxLength phù hợp. Kiểm tra PING từ Tổng quan và kiểm thử gửi qua worker. Chỉ thêm miền CDN Zalo đã xác minh vào `ZALO_MEDIA_HOSTS` (phân cách bằng dấu phẩy). Phiên âm là tùy chọn. Cấu hình `ZALO_TRANSCRIBE_URL` HTTPS và nếu cần `ZALO_TRANSCRIBE_KEY` từ kho bí mật ở web. Dịch vụ nhận multipart trường file AAC và trả JSON có trường text. Chỉ cấp sau khi có đồng ý chia sẻ âm thanh.

Khi quay lui, dừng gửi, thu hồi các quyền mới, đợi lượt đang truyền kết thúc, hủy tin chưa gửi và ngừng tiến trình chờ chat riêng. Quay lui đồng bộ web và worker. Không xóa dữ liệu mã hóa hoặc khóa. Kiểm tra lại webhook, quyền và kết nối OAuth.

## Thông báo một lần

Trong **MCP Server → Ứng dụng của tôi → Quyền Zalo & phản hồi → Chat riêng**, chọn đối tượng, bật quyền đọc và trả lời. Tùy chọn **Gửi thông báo một lần** mặc định tắt. Khi bật, nhập 1–500 ký tự văn bản thuần, không chứa liên kết hay thông tin bí mật. Chọn **Xem lại và lưu** rồi kết nối lại OAuth. Việc lưu chính sách sẽ đóng phiên cũ và hủy việc đang chờ, nên xử lý xong hộp thư trước khi đổi.

Bot xếp hàng lời chào tự động ngay khi đã nhận tin hợp lệ, kể cả ở chế độ duyệt thủ công. AI có thể xử lý tin đó ngay. Không cần chờ bot gửi lời chào. Hạn mức và trạng thái dừng gửi vẫn có hiệu lực. Mỗi bot chỉ xếp một lời chào cho mỗi người, kể cả khi đổi nội dung, cấp lại OAuth hoặc hết phiên chat 30 ngày. Nếu nhà cung cấp không xác nhận kết quả thì hệ thống không tự tạo lời chào thứ hai.

Hệ thống giữ dấu đã xếp lời chào và lựa chọn dừng theo mã băm của bot và người nhắn. Các dấu này tách khỏi nội dung tin nhắn có hạn tối đa 48 giờ. Lệnh dừng ở bản cũ chỉ xóa phiên nên không thể khôi phục nếu không còn dữ liệu. Hãy thông báo trước về việc xử lý dữ liệu, nhất là khi bật JSON gốc, tệp hoặc phiên âm.

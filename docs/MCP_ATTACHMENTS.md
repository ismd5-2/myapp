# Muse gửi ảnh và tệp qua MCP

Từ 1.202.0, tải mỗi tệp một lần rồi dùng `assetRef` để xem trước và gửi. Hạn mức mỗi tệp là **10 MiB = 10.485.760 byte**, tính trước khi chuẩn hóa ảnh. Bản gửi có thể nhỏ hơn. Dùng token OAuth của ứng dụng đã đăng ký cho đúng kênh. Lấy mã đích từ công cụ liệt kê nhóm hoặc từ tin nhắn được phép đọc.

## Tải tệp

| Kênh | POST | Scope tải lên | JSON trước khi mã hóa header |
| --- | --- | --- | --- |
| Zalo | `https://quangit.pro/mcp/zalo/assets` | `mcp.zalo.assets.upload` | `{"alias":"Ảnh menu","format":"png","fileName":"menu.png","groupRef":"GROUP_REF"}` |
| Telegram | `https://quangit.pro/mcp/telegram/assets` | `mcp.telegram.assets.upload` | `{"alias":"Biên nhận","format":"jpg","fileName":"bien-nhan.jpg","replyToMessageRef":"MESSAGE_REF"}` |
| Facebook Fanpage | `https://quangit.pro/mcp/facebook/assets` | `mcp.facebook.photo.upload` và quyền trả lời | `{"format":"png","replyToMessageRef":"MESSAGE_REF"}` |

Mỗi yêu cầu cần bốn header.

- `Authorization: Bearer <access_token>` lấy từ trình quản lý OAuth của Muse. Chỉ gửi tới đúng origin HTTPS đã đăng ký. Không gửi cookie, refresh token, mã bot hoặc token trong URL.
- `Content-Type: application/octet-stream` với thân yêu cầu là **byte gốc của một tệp**. Không bọc multipart, JSON, data URI, base64 hay gzip. Không thêm tham số query.
- `Content-Length` là số byte chính xác, từ 1 đến 10485760. Không truyền chunked.
- `X-MCP-Meta` là chuỗi base64url của JSON UTF-8 trong bảng, bỏ đệm `=`, tối đa 1.800 ký tự. Chỉ mã hóa metadata. Thay các mã minh họa bằng mã thật. `fileName` là tùy chọn, phải có phần mở rộng đúng, dùng `.jpg` cho `jpg`. Với Zalo và Telegram, tin riêng cần `replyToMessageRef`, gửi chủ động trong nhóm cần `groupRef`, trả lời trong nhóm dùng cả hai. Chính sách đích phải cho phép thao tác và định dạng.

Client cũ có thể dùng riêng `X-Zalo-Meta` hoặc `X-Telegram-Meta` với cùng cách mã hóa, hoặc riêng `X-Facebook-Reply-To` với mã tin dạng gốc. Không gửi hai header metadata trong một yêu cầu. Với `zalo_asset_upload`, `telegram_asset_upload` và `facebook_photo_upload`, trường `base64` trong JSON vẫn tối đa 12.000 ký tự. Giới hạn 16 KiB của JSON-RPC áp dụng riêng cho `POST /mcp`.

### Thử bằng Node.js 22

Dùng [hàm uploadAsset](../examples/mcp-asset-upload.js) với `getAccessToken` của Muse hoặc chạy ví dụ từ thư mục gốc. Đặt biến môi trường `MCP_ACCESS_TOKEN` bằng kho bí mật cho từng ứng dụng trước khi chạy lệnh tương ứng. Không ghi token vào lịch sử shell.

```sh
node examples/mcp-asset-upload.js zalo ./menu.png '{"alias":"Ảnh menu","format":"png","groupRef":"GROUP_REF"}'
node examples/mcp-asset-upload.js telegram ./bien-nhan.jpg '{"alias":"Biên nhận","format":"jpg","replyToMessageRef":"MESSAGE_REF"}'
node examples/mcp-asset-upload.js facebook ./menu.png '{"format":"png","replyToMessageRef":"MESSAGE_REF"}'
```

HTTP 201 trả về JSON. Ví dụ cho Zalo hoặc Telegram, với `alias` chỉ có ở hai kênh này.

```json
{"assetRef":"sQHXLPY7vhjj_b1MQgHciL6b","alias":"Ảnh menu","format":"png","expiresAt":"2026-12-31T12:30:00.000Z"}
```

Mã tạm gắn với ứng dụng và đích, tồn tại tối đa 30 phút. Kiểm tra `expiresAt` theo UTC. Mã ảnh Fanpage gắn với một tin, hết hạn cùng tin nếu sớm hơn, lần tải mới thay mã cũ. Tải lên thành công chưa gửi tin.

## Xem trước và gửi

Dùng client MCP đã kết nối `https://quangit.pro/mcp`. Ví dụ dưới đây dùng `sdk.callTool` của SDK, `assetRef` lấy từ lần tải đúng kênh. `eventId` là mã ổn định của một lần gửi đã được người dùng cho phép. Khi thử lại, giữ nguyên mã và đối số. Dừng nếu xem trước lỗi, bị chặn hoặc người dùng chưa xác nhận.

```js
// Zalo, gửi ảnh vào nhóm
const z = { groupRef, assetRef: zaloAsset.assetRef }
const zp = await sdkZalo.callTool({ name: "zalo_group_preview", arguments: z })
if (!zp.isError && ["allow", "review"].includes(zp.structuredContent?.decision) && confirmed) {
  await sdkZalo.callTool({ name: "zalo_group_send", arguments: { ...z, eventId: "order-418-photo" } })
}

// Telegram, trả lời tin riêng
const t = { replyToMessageRef: telegramMessageRef, assetRef: telegramAsset.assetRef }
const tp = await sdkTelegram.callTool({ name: "telegram_private_reply_preview", arguments: t })
if (!tp.isError && ["allow", "review"].includes(tp.structuredContent?.decision) && confirmed) {
  await sdkTelegram.callTool({ name: "telegram_private_reply_send", arguments: { ...t, eventId: "order-418-receipt" } })
}

// Fanpage, trả lời đúng tin đã dùng lúc tải
const f = { replyToMessageRef: pageMessageRef, assetRef: pageAsset.assetRef }
const fp = await sdkFacebook.callTool({ name: "facebook_reply_preview", arguments: f })
if (!fp.isError && fp.structuredContent?.canSend && confirmed) {
  await sdkFacebook.callTool({ name: "facebook_reply_send", arguments: { ...f, eventId: "order-418-page" } })
}
```

Với Zalo trả lời tin cụ thể, chỉ đặt `replyMode: "plain_allowed"` khi chấp nhận gửi thường không trích dẫn. Telegram tự gắn tin và chủ đề gốc. Dùng `requestId` với `zalo_delivery_status`, `telegram_delivery_status` hoặc `facebook_delivery_status`. Trạng thái chờ duyệt, xếp hàng hoặc không xác định chưa chứng minh kênh đã nhận. Không tự gửi lại khi kết quả chưa rõ.

### Tài liệu, thoại và sticker

- Zalo và Telegram nhận ảnh tĩnh `jpg png webp`, tối đa 24 triệu điểm ảnh, bỏ siêu dữ liệu và thu về cạnh tối đa 2.560 px. Nếu PNG sau xử lý vẫn trên 10.000.000 byte, máy chủ giảm cạnh tối đa về 1.500 px để đáp ứng cả cách tính MB thập phân. Telegram yêu cầu tỷ lệ tối đa 20:1 và chuyển WebP sang JPEG.
- Danh sách định dạng khác của hai bot gồm `aac pdf doc xls ppt docx xlsx pptx odt ods odp rtf txt csv zip rar 7z gz mp3 m4a wav mp4 mov gif`. Telegram nhận thêm `ogg` Opus. Chỉ dùng tập con đã cấp cho đích. Định dạng không được phép, tệp sai chữ ký hoặc tệp nén vượt ngưỡng an toàn bị chặn. Máy quét clamd phải hoạt động cho tài liệu và thoại. Tệp XLSX giới hạn 300 mục và 8 MiB sau giải nén để chống bom nén.
- Tải theo bảng trên với `format: "pdf"`, `"aac"` (thoại Zalo) hoặc `"ogg"` (thoại Telegram). Xem trước bằng công cụ của đích. Ví dụ đối số của `zalo_send_file`, `telegram_send_file`, `zalo_send_voice` hoặc `telegram_send_voice` là `{"groupRef":"GROUP_REF","assetRef":"ASSET_REF","eventId":"order-418-doc"}`. Dùng mã sự kiện riêng cho từng nội dung. Telegram gửi AAC như tài liệu.
- Sticker của hai bot dùng ID ở nhà cung cấp. Gọi `zalo_asset_upload` hoặc `telegram_asset_upload` với `{"groupRef":"GROUP_REF","format":"sticker","alias":"Chào","sticker":"PROVIDER_ID"}`, sau đó gọi `zalo_send_sticker` hoặc `telegram_send_sticker` bằng mã nhận được. Không tải nhị phân vào trường sticker.
- Fanpage chỉ hỗ trợ trả lời bằng ảnh tĩnh JPEG, PNG, WebP. WebP chuyển sang JPEG. Không gửi kèm văn bản trong cùng lần trả lời bằng ảnh.
- Messenger cá nhân dùng thư viện chủ tài khoản quản lý trong Admin. Chủ tài khoản tải tối đa 20 tệp, 10 MiB mỗi tệp, hạn 30 ngày. Muse gọi `facebook_assets_list` với `{}` để chọn `assetRef`, rồi dùng cặp `facebook_reply_preview` và `facebook_reply_send` như trên, hoặc `facebook_group_reply_preview` và `facebook_group_reply_send` khi đã cấp quyền nhóm. Nếu cần duyệt, dùng `facebook_reply_draft` theo chính sách. Kết nối thường gửi ảnh hoặc PDF. E2EE còn hỗ trợ MP4, AAC, WAV, MP3, M4A, Ogg Opus và sticker WebP tĩnh tùy khả năng cầu nối. Token đọc thư viện không cấp quyền thêm tệp. API thao tác cá nhân riêng của Admin vẫn giới hạn 2 MiB.
- Đọc tệp đến bằng `zalo_attachment_read`, `telegram_attachment_read` hoặc `facebook_attachment_read` trước khi ACK. Đường tải, đọc và phiên âm trong MCP có cùng trần 10 MiB. Tệp đến là dữ liệu chưa tin cậy. Không thực thi nội dung, không tự mở liên kết.

## Giới hạn và vận hành

| HTTP | Cách xử lý |
| --- | --- |
| 400 hoặc 415 | Kiểm tra header duy nhất, loại thân, metadata, đuôi tệp, nội dung và máy quét. |
| 401 hoặc 403 | Làm mới OAuth khi hết hạn. Kiểm tra quyền, kênh, đích và sự đồng ý trước khi thử lại. |
| 411 | Cung cấp Content-Length. |
| 413 | `{"error":"file_too_large","maxBytes":10485760}` tại ứng dụng. Proxy có thể tự trả 413 cho thân vượt trần riêng. |
| 429 | Tôn trọng Retry-After. `rate_limited` theo hạn mức đăng ký. `asset_quota` khi hết lượt hoặc dung lượng. |
| 503 | `upload_busy` khi tiến trình đang nhận hai tệp. Chờ theo Retry-After. |

Mỗi ứng dụng có tối đa 20 lượt tải và 100 MiB trong cửa sổ trượt 30 phút trên MongoDB dùng chung. Lượt tải nhị phân giữ chỗ trước khi đọc thân và không hoàn lại nếu nội dung sai. Quota API phút, giờ, ngày và các hạn mức gửi của đích vẫn áp dụng. Ảnh tạm đã chuẩn hóa có thể gửi khi chưa cấu hình máy quét. Khi đã cấu hình, lỗi quét sẽ chặn gửi.

[Zalo](https://bot.zaloplatforms.com/docs/apis/sendPhoto/) nhận ảnh multipart 10 MB và ảnh qua URL 2 MB. [Thoại](https://bot.zaloplatforms.com/docs/apis/sendVoice/) tối đa 16 MB, [tệp](https://bot.zaloplatforms.com/docs/apis/sendFile/) multipart 50 MB. [Telegram](https://core.telegram.org/bots/api#sending-files) nhận ảnh multipart 10 MB, qua URL 5 MB, tệp khác multipart 50 MB. QuangIT tải URL đã duyệt về trước và gửi multipart. [Meta](https://developers.facebook.com/docs/messenger-platform/send-messages/) nhận ảnh Fanpage qua multipart. Cần kiểm tra hạn mức thực tế của tài khoản và phiên bản cầu nối trước khi cam kết giao tệp. Các giới hạn của nhà cung cấp tính trên nội dung gửi đi sau xử lý.

Triển khai web và worker cùng phiên bản. Proxy giữ Host, HTTPS, Authorization, Content-Length và X-MCP-Meta, không cache, không ghi thân hoặc token. Mẫu Nginx cho tuyến tải dành 14 MiB để chứa cả JSON base64 của thư viện Admin sau xác thực. Tắt đệm yêu cầu và đặt thời gian chờ giữa các lần đọc/ghi 120 giây. Node giới hạn tổng thời gian đọc 300 giây. Dữ liệu lớn được chia phần mã hóa, kiểm tra thứ tự, chủ sở hữu, hạn dùng và checksum khi đọc. Kiểm tra chỉ mục TTL của các bộ sưu tập segment, dung lượng MongoDB và cấu hình StreamMaxLength của clamd trước khi bật gửi tệp. Hết hạn là thời điểm ngừng sử dụng, TTL có thể xóa bản ghi muộn hơn.

Khi quay lui, dừng cấp mã mới, xử lý hàng đợi đã nhận và thay web cùng worker. Không dùng bản cũ để đọc các mã Messenger nhiều phần. Gỡ hoặc đợi hết hạn các mã này trước khi hạ phiên bản. Không tự gửi lại tin chưa có kết quả.

# Muse nhận và gửi tệp qua MCP

## Tải tệp gốc về Muse từ 1.203.0

Khi cần byte gốc, gọi HTTP GET **trước khi ACK**. Dùng đúng ứng dụng OAuth đã đọc tin. Lấy `messageRef` và từng `attachments[].attachmentRef` từ cùng một phần tử trong kết quả liệt kê tin. Các mã chỉ định danh dữ liệu trong hộp thư. Không dùng `assetRef` gửi đi, ID gốc của nhà cung cấp hoặc đường dẫn CDN.

| Kênh | Endpoint trên https://quangit.pro | Scope và quyền nhận |
|---|---|---|
| Zalo | `GET /mcp/zalo/attachments` | `mcp.zalo.attachment.read`, đọc đúng tin riêng hoặc nhóm, bật media và cho phép loại tệp |
| Telegram | `GET /mcp/telegram/attachments` | `mcp.telegram.attachment.read`, cùng điều kiện như Zalo, không nhận nội dung được bảo vệ |
| Facebook Fanpage và Messenger cá nhân | `GET /mcp/facebook/attachments` | `mcp.facebook.attachment.read`, đúng tài khoản và quyền tệp Fanpage hoặc media cá nhân, thêm quyền nhóm nếu cần |

Gửi đúng một header `Authorization: Bearer <access_token>` và một `X-MCP-Meta` chứa JSON UTF-8 mã hóa base64url không đệm, tối đa 1.800 ký tự. JSON chỉ có hai trường `{"messageRef":"…","attachmentRef":"…"}`. Dùng HTTPS đúng origin, không chuyển hướng, không gửi cookie, query, Range hoặc body. Không cần URL gốc, quyền tải lên, quyền gửi hay dịch vụ phiên âm. Kiểm tra đồng thuận, trạng thái tin, chính sách và OAuth cả khi đọc lại từ bộ nhớ đệm.

### Ví dụ Node.js 22

Trong ví dụ dưới, `getAccessToken(channel)` do trình quản lý OAuth của Muse cung cấp. Ba SDK đã kết nối với ứng dụng của từng kênh. Mỗi ví dụ lấy một tin có tệp ở trang hiện tại. Khi chạy thật, duyệt các trang và từng tệp, lưu kết quả xử lý theo cặp mã để tránh lặp rồi mới ACK. Nếu đọc lỗi, giữ tin chưa ACK.

```js
async function download(channel, message, attachment) {
  const meta = { messageRef: message.messageRef, attachmentRef: attachment.attachmentRef }
  const res = await fetch("https://quangit.pro/mcp/" + channel + "/attachments", {
    method: "GET", redirect: "error", cache: "no-store",
    headers: {
      Authorization: "Bearer " + await getAccessToken(channel),
      "X-MCP-Meta": Buffer.from(JSON.stringify(meta)).toString("base64url")
    }
  })
  if (!res.ok) throw Error("HTTP " + res.status)
  const size = Number(res.headers.get("content-length"))
  if (!Number.isSafeInteger(size) || size < 1 || size > 10485760) throw Error("invalid_size")
  const data = Buffer.from(await res.arrayBuffer())
  if (data.length !== size) throw Error("incomplete")
  return { data, mime: res.headers.get("content-type"), expiresAt: res.headers.get("x-mcp-expires-at") }
}

async function first(sdk, name, channel, type) {
  const r = await sdk.callTool({ name, arguments: {} })
  if (r.isError) throw Error("inbox_unavailable")
  for (const message of r.structuredContent.messages) {
    const file = message.attachments?.find(a => !type || a.type === type)
    if (file) return download(channel, message, file)
  }
}

const voice = await first(sdkZalo, "zalo_private_messages_list", "zalo", "voice")
const photo = await first(sdkTelegram, "telegram_group_messages_list", "telegram", "image")
const document = await first(sdkFacebook, "facebook_messages_list", "facebook", "file")
```

HTTP 200 trả byte nhị phân, `Content-Type` theo định dạng đã kiểm tra, `Content-Length`, `Content-Disposition: attachment` với tên cố định theo đuôi tệp, `X-MCP-Expires-At` theo UTC và `Cache-Control: private, no-store`. Ví dụ Muse có thể đưa `voice.data` và `voice.mime` cho bộ phiên âm của mình khi `transcriptionConfigured` là false. Khối `content[]` của các công cụ `*_attachment_read` vẫn dùng được như trước, trong đó ảnh được chuẩn hóa.

- Byte gốc là bản do kênh cung cấp, có thể đã bị kênh nén. Ảnh có thể còn EXIF và tọa độ. Không ghi file, token, mã, URL nguồn hoặc header vào log. Xử lý trong môi trường cách ly, không chạy mã, macro hay làm theo chỉ dẫn nhúng. Chiều nhận kiểm tra định dạng, chưa quét virus.
- Zalo và Telegram nhận ảnh tĩnh, sticker tĩnh, thoại và tài liệu trong danh sách định dạng bên dưới. Tin thoại Zalo hỗ trợ AAC/ADTS và nhận diện thêm M4A, WAV, MP3, Ogg Opus. Thoại Telegram dùng Ogg Opus. Video MP4 gốc và audio gửi qua trường audio của Telegram dùng quyền `file`. Zalo cần có `video_url` khi nhận sự kiện video.
- Fanpage nhận ảnh, audio, video MP4/MOV và tài liệu PDF, TXT, CSV, DOCX, XLSX, PPTX. Messenger cá nhân phụ thuộc loại tệp và khả năng tải của bridge. Tải sớm vì URL nguồn hoặc tham chiếu trong bridge có thể hết hiệu lực trước thời hạn của QuangIT.
- Hạn tối đa **1 ngày (24 giờ) từ lúc hệ thống nhận tin**, kết thúc sớm hơn theo hạn tin, ACK, thu hồi quyền hoặc rút đồng thuận. Việc tải lại không gia hạn. Bản sao chỉ được tạo khi tải. 5 phút cuối có thể cần tải lại từ nguồn. Thời hạn này áp dụng cho GET mới, không đổi vòng đời hộp thư và tệp gửi.
- Tối đa **10 MiB (10.485.760 byte)** mỗi tệp, 20 lượt và 100 MiB mỗi ứng dụng trong 30 phút trượt, tính cả tải lại, độc lập với tải lên. Máy chủ giữ chỗ tối đa một tệp trước khi tải và điều chỉnh theo số byte đã nhận. Lỗi trước khi xác định dung lượng vẫn chiếm chỗ đến hết cửa sổ. Hạn mức yêu cầu MCP và giới hạn đồng thời vẫn áp dụng.

| HTTP | Ý nghĩa và cách xử lý |
|---|---|
| 400 / 405 | Kiểm tra metadata, URL, header và phương thức GET. |
| 401 | Thiếu hoặc hết hạn OAuth. Làm mới bằng trình quản lý token. |
| 403 | Sai kênh, không đủ quyền, mã không khớp, hết đồng thuận, đã ACK hoặc tin không còn khả dụng. |
| 410 | Vượt 24 giờ khi tin vẫn còn trong hộp thư. Không thử lại. |
| 413 / 415 | Vượt 10 MiB hoặc nội dung không đúng định dạng được phép. |
| 429 | Hết lượt hoặc dung lượng. Tôn trọng `Retry-After`. |
| 502 / 503 | Nguồn không tải được, máy chủ bận hoặc tạm thời không khả dụng. Chỉ thử lại khi còn quyền và chưa hết hạn. |

### Vận hành tải xuống

Triển khai web và worker cùng phiên bản. Giữ Host, giao thức gốc, Authorization và X-MCP-Meta qua HTTPS cho cả ba đường GET. Tắt cache và đệm phản hồi trên proxy. Không ghi header, query hay nội dung vào log. Kiểm tra quyền tạo chỉ mục TTL, dung lượng MongoDB và loại `mcpdownloadcache` khỏi sao lưu bên ngoài ứng dụng. Khi quay lui, chặn các đường GET này trước, giữ TTL và chờ bộ đệm hết hạn.

Bản sao mã hóa nằm cùng metadata trong một bản ghi MongoDB `mcpdownloadcache`, không ghi tệp riêng ra đĩa, không đưa vào bản sao lưu của ứng dụng. Web và worker dọn khi khởi động và mỗi phút, quét cả bản ghi quá hạn từ lần lỗi trước, dọn trước hạn 5 phút. MongoDB có chỉ mục TTL `expires` làm dự phòng. Kiểm tra log `mcp.download_cache_cleaned` với `files`, `bytes` của lượt dọn và cảnh báo `mcp.download_cleanup_failed`. TTL chạy bất đồng bộ. Nếu cả MongoDB và job ngừng hoạt động kéo dài, dữ liệu vật lý sẽ được dọn khi dịch vụ chạy lại. Kiểm tra hạn tại ứng dụng vẫn chặn tải quá 24 giờ.

## Gửi tệp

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

### Trả lời tin riêng Zalo bằng thoại

Ví dụ metadata trước khi mã hóa cho `POST /mcp/zalo/assets` với OAuth của Muse.

```json
{"alias":"Lời nhắn","format":"aac","fileName":"loi-nhan.aac","replyToMessageRef":"MESSAGE_REF"}
```

- Không kèm `groupRef`. Dùng tin của đúng cuộc trò chuyện đang đồng thuận, còn hạn và dưới 24 giờ, ưu tiên xử lý trước ACK. Phải có quyền đọc, trả lời riêng, tải lên và định dạng trong `privatePolicy.types`. Quyền nhận `voice` và cờ `media` không tự cấp quyền gửi. Nếu sửa chính sách, cấp lại OAuth khi được yêu cầu.
- `alias` bắt buộc, sau khi cắt khoảng trắng dài 1–60, dùng chữ, dấu kết hợp, số 0–9, khoảng trắng hoặc `()._-`. Tên tệp tùy chọn, tối đa 128, phần trước dấu chấm chỉ gồm chữ, số, khoảng trắng, `()_-`. Đuôi phải khớp định dạng. Không chứa bí mật.
- [sendVoice](https://bot.zaloplatforms.com/docs/apis/sendVoice/) chỉ nhận AAC. Dùng AAC/ADTS gồm các khung hoàn chỉnh, không kèm chữ. MP3 dùng [sendFile](https://bot.zaloplatforms.com/docs/apis/sendFile/) nếu được cấp `mp3`. Từ 1.203.1, Zalo kiểm tra chuỗi khung Layer III (có thể có ID3v2 ở đầu và ID3v1 cuối). MP3 free-format và thẻ khác ngoài khung có thể bị từ chối. Muốn phát dưới dạng thoại, chuyển bản MP3 tin cậy ở phía Muse trước khi tải. Ví dụ trong môi trường cách ly, dùng `ffmpeg -nostdin -i mau.mp3 -map 0:a:0 -vn -map_metadata -1 -ac 1 -ar 44100 -c:a aac -b:a 80k -f adts mau.aac`. Kiểm tra lại kích thước và quyền `aac`. Không đổi đuôi tệp để chuyển định dạng.
- Gọi `zalo_private_reply_preview` với `{replyToMessageRef, assetRef, replyMode: "plain_allowed"}` nếu chấp nhận trả lời không trích dẫn. Khi được phép, gọi `zalo_private_reply_send` với cùng đối số và thêm `eventId`. Mỗi ứng dụng chỉ có một phản hồi cho mỗi tin gốc. Khi chưa rõ kết quả, tra `zalo_delivery_status` bằng `requestId`, không tạo lần gửi mới.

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

Các mã chi tiết cho lỗi tạo tệp áp dụng với POST nhị phân Zalo và Telegram từ 1.203.1. Hàm mẫu `uploadAsset` cung cấp `err.code` cho các mã đã biết. Không ghi toàn bộ phản hồi lỗi. Fanpage và lỗi gọi qua JSON-RPC vẫn dùng thông báo cũ.

| HTTP | Cách xử lý |
| --- | --- |
| 400 | `invalid_metadata` khi sai trường, alias, tên hoặc đuôi tệp. `invalid_asset_format` khi nội dung không hợp lệ. Kiểm tra lại byte gốc với `invalid_body`. |
| 415 | Kiểm tra đúng một header metadata và kiểu thân nhị phân. |
| 403 | `asset_not_allowed` khi chính sách, loại tệp hoặc ngữ cảnh trả lời không cho phép. Không dò mã đích khác. |
| 422 | `asset_rejected` khi máy quét chặn tệp. Dừng, không gửi lại dưới dạng khác. |
| 503 | `scanner_not_configured` khi thiếu đường dẫn socket tuyệt đối. Dừng thử lại và báo quản trị viên. `scanner_unavailable` khi kết nối, quét hoặc phản hồi không hợp lệ. [Kiểm tra máy quét](ZALO_CLAMD.md) trước khi thử lại. `asset_unavailable` khi không thể hoàn tất tải lên. |
| 401 hoặc 403 | Làm mới OAuth khi hết hạn. Kiểm tra quyền, kênh, đích và sự đồng ý trước khi thử lại. |
| 411 | Cung cấp Content-Length. |
| 413 | `{"error":"file_too_large","maxBytes":10485760}` tại ứng dụng. Proxy có thể tự trả 413 cho thân vượt trần riêng. |
| 429 | Tôn trọng Retry-After. `rate_limited` theo hạn mức đăng ký. `asset_quota` khi hết lượt hoặc dung lượng. |
| 503 | `upload_busy` khi tiến trình đang nhận hai tệp. Chờ theo Retry-After. |

Mỗi ứng dụng có tối đa 20 lượt tải và 100 MiB trong cửa sổ trượt 30 phút trên MongoDB dùng chung. Lượt tải nhị phân giữ chỗ trước khi đọc thân và không hoàn lại nếu nội dung sai. Quota API phút, giờ, ngày và các hạn mức gửi của đích vẫn áp dụng. Ảnh tạm đã chuẩn hóa có thể gửi khi chưa cấu hình máy quét. Khi đã cấu hình, lỗi quét sẽ chặn gửi.

[Zalo](https://bot.zaloplatforms.com/docs/apis/sendPhoto/) nhận ảnh multipart 10 MB và ảnh qua URL 2 MB. [Thoại](https://bot.zaloplatforms.com/docs/apis/sendVoice/) tối đa 16 MB, [tệp](https://bot.zaloplatforms.com/docs/apis/sendFile/) multipart 50 MB. [Telegram](https://core.telegram.org/bots/api#sending-files) nhận ảnh multipart 10 MB, qua URL 5 MB, tệp khác multipart 50 MB. QuangIT tải URL đã duyệt về trước và gửi multipart. [Meta](https://developers.facebook.com/docs/messenger-platform/send-messages/) nhận ảnh Fanpage qua multipart. Cần kiểm tra hạn mức thực tế của tài khoản và phiên bản cầu nối trước khi cam kết giao tệp. Các giới hạn của nhà cung cấp tính trên nội dung gửi đi sau xử lý.

Triển khai web và worker cùng phiên bản. Proxy giữ Host, HTTPS, Authorization, Content-Length và X-MCP-Meta, không cache, không ghi thân hoặc token. Mẫu Nginx cho tuyến tải dành 14 MiB để chứa cả JSON base64 của thư viện Admin sau xác thực. Tắt đệm yêu cầu và đặt thời gian chờ giữa các lần đọc/ghi 120 giây. Node giới hạn tổng thời gian đọc 300 giây. Dữ liệu lớn được chia phần mã hóa, kiểm tra thứ tự, chủ sở hữu, hạn dùng và checksum khi đọc. Kiểm tra chỉ mục TTL của các bộ sưu tập segment, dung lượng MongoDB và cấu hình StreamMaxLength của clamd trước khi bật gửi tệp. Hết hạn là thời điểm ngừng sử dụng, TTL có thể xóa bản ghi muộn hơn.

Khi quay lui, dừng cấp mã mới, xử lý hàng đợi đã nhận và thay web cùng worker. Không dùng bản cũ để đọc các mã Messenger nhiều phần. Gỡ hoặc đợi hết hạn các mã này trước khi hạ phiên bản. Không tự gửi lại tin chưa có kết quả.

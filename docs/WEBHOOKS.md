# Webhook Platform

Quản lý tại **Admin → Hệ thống nâng cao → API & kết nối → Webhook**. Quyền `webhooks.read` cho phép xem, `webhooks.write` bao gồm quyền đọc và thay đổi. Màn hình này quản lý cả gửi và nhận webhook.

## Theo dõi lượt gửi từ 1.176.0

- Thống kê gồm các lượt được tạo trong 24 giờ trước mốc cập nhật của máy chủ, chia theo sáu trạng thái hiện tại trên mọi endpoint. Mỗi lượt được đếm một lần dù công việc tự động thử nhiều lần. Gửi lại thủ công tạo một lượt khác. Bấm một trạng thái để thay bộ lọc hiện tại bằng trạng thái đó trong 24 giờ qua.
- Bấm tên endpoint để xem lịch sử của riêng endpoint đó ở mọi thời điểm. Nút **Lịch sử gửi** cạnh **Tạo endpoint** đưa đến bảng và giữ bộ lọc. Tìm tên sự kiện, tên endpoint hoặc dán đầy đủ mã sự kiện hay mã lần gửi (24 ký tự hex). Bấm **Xóa bộ lọc** để xem lại toàn bộ lịch sử còn lưu.
- **Chi tiết** hiển thị nội dung yêu cầu, lỗi và từng lần thử mới nhất trước. Sao chép mã sự kiện để đối chiếu với bên nhận trước khi gửi lại. Khi đang xem chi tiết, đóng và mở lại để lấy kết quả mới.
- Số liệu cập nhật khi mở trang, bấm **Làm mới**, nhận thông báo thay đổi hoặc kết nối lại Socket.IO. Mốc 24 giờ được tính tại mỗi truy vấn. Nếu một lượt vừa qua mốc 24 giờ, kết quả có thể khác lúc bấm. Khi thống kê tạm thời không tải được, các bảng vẫn có thể sử dụng.

## Đăng ký endpoint

Bấm **Tạo endpoint** hoặc **Thao tác → Sửa**. Điền tên, URL HTTP/HTTPS công khai, tối đa 50 tên sự kiện, thời gian chờ 1–30 giây và số lần thử 1–10 gồm lần đầu. Chọn gợi ý từ Event Bus hoặc nhập tên chính xác, phân cách bằng dấu phẩy. Hệ thống chưa hỗ trợ ký tự đại diện. URL không chứa thông tin đăng nhập, chuỗi truy vấn hoặc fragment. **Gửi thử** tạo sự kiện `webhook.test` qua Event Bus và chỉ gửi tới endpoint đã chọn khi đang bật.

Secret 256 bit được sinh và hiển thị một lần khi tạo/đổi khóa. Lưu secret vào cấu hình bên nhận; hệ thống mã hóa bằng AES-256-GCM với `TOTP_ENCRYPTION_KEY`. Không hiển thị lại secret qua API đọc, Socket.IO, audit hoặc delivery log. Giữ nguyên khóa mã hóa khi chuyển VPS. Đổi khóa có hiệu lực ở lần gửi tiếp theo, bao gồm retry.

## Tự động hóa và cảnh báo

Mở **Tạo endpoint** hoặc **Sửa** rồi mở **Mẫu, bộ lọc và tự động phục hồi**. Các tính năng này mặc định tắt. Thay đổi chính sách hoặc bật lại endpoint đặt lại bộ đếm. Đổi URL vô hiệu hóa khóa nhận và chặn các lượt cũ đến địa chỉ khác.

- Mẫu n8n và Make gửi các trường sự kiện cho workflow đã cấu hình. Discord dùng `content` và tắt mention theo mặc định. Mẫu cầu nối MCP gửi thông báo JSON-RPC tùy chỉnh `notifications/webhook`. Dùng bộ chuyển tiếp hiểu phương thức này và tự áp quyền của workflow hoặc công cụ AI. Không gửi thẳng đến đường dẫn OAuth của máy chủ MCP.
- Các mẫu yêu cầu HTTPS. Khi dùng mẫu, đường dẫn URL được mã hóa và danh sách chỉ hiển thị tên miền cùng `/...`. Giữ nguyên giá trị này để giữ URL. Lịch sử mới của các URL ẩn không chứa nội dung phản hồi. Những bản ghi lịch sử trước khi nâng cấp vẫn theo chế độ lưu cũ.
- Cấu hình `automation` tối đa 4 KiB. Mẫu JSON thay trường theo đường dẫn. Một biến chiếm toàn bộ giá trị giữ nguyên kiểu, trường thiếu thành `null`. Trong chuỗi ghép chỉ dùng giá trị đơn. Không có biểu thức thực thi. Không nhập dữ liệu bí mật vào mẫu, điều kiện hoặc header. Dùng tối đa 8 header X- công khai, không thay chữ ký hoặc thông tin định tuyến.
- Tối đa 8 điều kiện kết hợp bằng AND, trường thiếu không khớp. Hỗ trợ `eq`, `ne`, `contains` cho chuỗi, `gt` và `lt` cho số, `exists` không kèm giá trị. Kiểm tra trước khi tạo lượt gửi. Gửi thử và thăm dò bỏ qua bộ lọc.
- Mỗi lượt HTTP thất bại sau khi hết số lần thử tăng bộ đếm một lần. Một lượt thành công đặt lại bộ đếm. Từ 1 đến 50 lỗi liên tiếp có thể kích hoạt cảnh báo và tạm ngưng. Đặt ngưỡng 0 để tắt từng tính năng. Cảnh báo gửi một lần khi chạm ngưỡng cho người tạo còn quyền đọc qua thông báo hệ thống, theo tùy chọn NotifyVN và đăng ký chủ đề hệ thống trên Telegram hoặc Zalo. Bot cá nhân nhắc mở tài khoản để xem chi tiết.
- Khi tạm ngưng, bỏ qua sự kiện mới, hủy lượt đang chờ khi worker nhận việc. Cứ 1–1.440 phút gửi một `webhook.test` có `source=recovery`. Đây là HTTP thật, nên workflow nhận cần tách riêng luồng thử. Thành công sẽ mở lại. Tắt thủ công dừng thăm dò.
- Chọn tối đa 10 lượt lỗi hoặc đã hủy và xác nhận. API nhận `ids`, `confirm: true` và `batchId` dạng UUID. Dùng lại cùng mã đợt khi yêu cầu bị ngắt. Tối đa 2 đợt/phút/tài khoản. Thời điểm xếp lịch trong đợt cách nhau 2 giây, thời điểm thực thi còn phụ thuộc hàng đợi. Không gửi lại bản vượt kích thước, bản thăm dò hoặc bản của URL đã thay đổi.
- Biểu đồ 7 hoặc 30 ngày theo GMT+7 dùng ngày tạo, tỷ lệ thành công trên số lượt thành công và thất bại. Độ trễ là trung bình thời gian lần thử cuối đã ghi nhận. Ngày trống không được tính như 0% thành công. Mở lại biểu đồ hoặc bấm **Làm mới** để cập nhật.

Ví dụ cấu hình nâng cao qua API

```json
{
  "automation": {
    "conditions": [{"field": "data.total", "op": "gt", "value": 100}],
    "template": {"order": "{{data.orderId}}", "id": "{{id}}", "event": "{{event}}"},
    "headers": {"X-Team": "ops"},
    "alertAfter": 3,
    "pauseAfter": 5,
    "probeMinutes": 10
  }
}
```

## Nhận webhook từ bên ngoài

Chọn **Thao tác → Webhook nhận vào** trên endpoint đã tạo. Chọn **Thông báo cho tôi** hoặc **Chuyển đến endpoint**. Lưu khóa nhận riêng được hiển thị một lần. Đổi chế độ hoặc cấp lại khóa sẽ vô hiệu khóa cũ. Người cấu hình cần tiếp tục có quyền ghi. Có thể tắt riêng chiều nhận. Tắt endpoint sẽ chặn cả hai chiều.

Gửi POST JSON tối đa 8 KiB tới `/api/integrations/webhooks/<id endpoint>`. Dùng cùng cách ký timestamp và nội dung gốc như bên dưới với khóa nhận và sai lệch tối đa 300 giây. Hai header bắt buộc là `X-Webhook-Timestamp` và `X-Webhook-Signature`. Giới hạn 30 yêu cầu/phút/IP. Nội dung chỉ gồm `id` duy nhất (1–80 ký tự chữ Latin, số, dấu gạch ngang, gạch dưới hoặc chấm) và đối tượng `data`.

```json
{"id":"order-123","data":{"orderId":"123","total":120}}
```

Chế độ thông báo gửi lời nhắc cho người cấu hình. Chế độ chuyển tiếp dùng sự kiện cố định `webhook.inbound` tới duy nhất URL đã lưu, áp dụng lọc và mẫu của endpoint kể cả khi không có tên này trong danh sách sự kiện nội bộ. Dữ liệu qua bộ lọc bí mật của hệ thống. Bên gửi không chọn URL, tên lệnh, công cụ AI hoặc người nhận. Mã 202 cho biết đã tiếp nhận, kể cả khi khớp mã trùng trong thời gian lưu hoặc bị loại bởi điều kiện. Mã 409 khi đang tạm ngưng chuyển tiếp. Kiểm tra lịch sử để xác nhận kết quả gửi ra.

## Dữ liệu và chữ ký

POST JSON có dạng:

```json
{
  "id": "core-event-id",
  "event": "permission.role.created",
  "createdAt": "2026-10-05T07:00:00.000Z",
  "source": "core",
  "data": {}
}
```

Payload dùng dữ liệu Event Bus đã che trường bí mật. Giới hạn envelope 8 KiB theo UTF-8. Payload vượt giới hạn được ghi thất bại, không gửi nội dung bị cắt.

Header:

- `X-Webhook-Delivery`: ID lần giao; ổn định qua retry tự động.
- `X-Webhook-Timestamp`: Unix time tính bằng giây tại mỗi lần thử.
- `X-Webhook-Signature`: `sha256=<hex HMAC-SHA256(secret, timestamp + "." + rawBody)>`.
- `Content-Type: application/json`.

Bên nhận phải xác minh trên **raw body**, dùng so sánh constant-time, giới hạn chênh lệch timestamp (ví dụ 5 phút) và chống xử lý trùng bằng `id` của sự kiện. Không JSON.parse/stringify lại trước khi xác minh. Retry có thể xảy ra dù bên nhận đã xử lý nhưng ISMD5 chưa nhận được phản hồi. Chỉ HTTP 2xx được tính thành công. HTTP 3xx không được theo chuyển hướng.

Ví dụ Node.js bên nhận:

```js
const crypto = require("node:crypto");
function verify(rawBody, headers, secret) {
  const timestamp = headers["x-webhook-timestamp"];
  const signature = headers["x-webhook-signature"] || "";
  if (!/^\d{10,}$/.test(timestamp || "") || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  if (!/^sha256=[a-f0-9]{64}$/.test(signature)) return false;
  const expected = crypto.createHmac("sha256", secret).update(timestamp + ".").update(rawBody).digest();
  return crypto.timingSafeEqual(expected, Buffer.from(signature.slice(7), "hex"));
}
```

## Hàng đợi, phục hồi và lịch sử

CoreEvent ghi cờ pending trước khi fanout. Mỗi endpoint/sự kiện có delivery duy nhất; job có dedupe key duy nhất. Nếu tiến trình dừng giữa các bước, backend phục hồi pending theo batch khi khởi động và mỗi 5 giây. Công việc HTTP chạy qua Persistent Job Queue với backoff hiện có (1 giây, 2 giây, 4 giây… tối đa 5 phút). Không gửi HTTP trong request phát sự kiện.

Delivery lưu envelope, URL, tên endpoint, trạng thái, HTTP code, thời lượng và tối đa 10 bản ghi attempt/response/error. Response tối đa 1 MiB trên đường truyền; log giữ tối đa 4.000 ký tự đã lọc bí mật. Timeout bao gồm thời gian chờ kết nối và phản hồi.

Tắt/xóa endpoint khiến job chưa gửi bị hủy; request đã bắt đầu vẫn có thể kết thúc. Xóa endpoint giữ lịch sử. Gửi lại thủ công tạo delivery mới, giữ nguyên event ID và nội dung đã ánh xạ, dùng cấu hình HTTP hiện tại và không xóa lịch sử cũ. Retry tự động giữ URL và payload của delivery gốc.

Lịch sử đã kết thúc theo retention `webhookDeliveries`, mặc định 30 ngày; job/sự kiện đang pending không dùng tuổi lịch sử delivery để xóa. UI dùng shared Socket.IO theo quyền, không polling trình duyệt.

## API và dùng từ addon

API quản trị tại `/api/admin/core/webhooks`:

| Method | Path | Chức năng |
| --- | --- | --- |
| GET / POST | / | Danh sách / tạo endpoint |
| PATCH / DELETE | /:id | Sửa, bật/tắt / xóa |
| POST | /:id/rotate | Đổi secret |
| POST | /:id/test | Gửi thử |
| GET | /trends?days=7 | Thống kê theo ngày, chọn 7 hoặc 30 |
| POST | /:id/inbound | Chọn `action` là `notify`, `forward` hoặc `off` |
| POST | /deliveries/replay | Gửi lại một đợt đã xác nhận |
| GET | /events | Gợi ý tên sự kiện |
| GET | /options | Tìm endpoint theo phần đầu tên, chỉ trả tên và ID |
| GET | /summary | Thời điểm `asOf` và số lượt theo trạng thái `counts` trong 24 giờ |
| GET | /deliveries | Lịch sử phân trang, kết hợp `endpoint`, `status`, `q` và tùy chọn `period=24h` |
| GET | /deliveries/:id | Request và các lần thử |
| POST | /deliveries/:id/retry | Gửi lại delivery thất bại/đã hủy |

Dùng Event Bus đang có để phát sự kiện. Core: `services.eventBus.emit(name, payload, { source })`. Addon dùng Event Bus được expose bởi addon host; không cần tạo transport hay queue thứ hai. Chỉ phát các trường đã được cho phép ra dịch vụ nhận.

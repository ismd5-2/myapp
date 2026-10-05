# Webhook Platform

Quản lý tại **Admin → Hệ Thống Nâng Cao → Webhooks**. Quyền riêng: `webhooks.read` và `webhooks.write`; quyền ghi bao gồm quyền đọc. Đây là outbound webhook: gửi sự kiện QuangIT tới dịch vụ bên ngoài.

## Đăng ký endpoint

Tạo tên, URL HTTP/HTTPS công khai, danh sách tên sự kiện phân cách bằng dấu phẩy, timeout 1–30 giây và số lần thử 1–10. Tên sự kiện phải chính xác; chưa hỗ trợ wildcard. Danh sách gợi ý lấy từ Event Bus. URL không chứa credential, query string hoặc fragment. Gửi thử tạo sự kiện `webhook.test` qua Event Bus và chỉ gửi tới endpoint đã chọn.

Secret 256 bit được sinh và hiển thị một lần khi tạo/đổi khóa. Lưu secret vào cấu hình bên nhận; hệ thống mã hóa bằng AES-256-GCM với `TOTP_ENCRYPTION_KEY`. Không hiển thị lại secret qua API đọc, Socket.IO, audit hoặc delivery log. Giữ nguyên khóa mã hóa khi chuyển VPS. Đổi khóa có hiệu lực ở lần gửi tiếp theo, bao gồm retry.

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

Bên nhận phải xác minh trên **raw body**, dùng so sánh constant-time, giới hạn chênh lệch timestamp (ví dụ 5 phút) và chống xử lý trùng bằng `id` của sự kiện. Không JSON.parse/stringify lại trước khi xác minh. Retry có thể xảy ra dù bên nhận đã xử lý nhưng QuangIT chưa nhận được phản hồi. Chỉ HTTP 2xx được tính thành công. HTTP 3xx không được theo chuyển hướng.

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

Tắt/xóa endpoint khiến job chưa gửi bị hủy; request đã bắt đầu vẫn có thể kết thúc. Xóa endpoint giữ lịch sử. Gửi lại thủ công tạo delivery mới, giữ nguyên event ID, lấy URL/cấu hình endpoint hiện tại và không xóa lịch sử cũ. Retry tự động giữ URL và payload của delivery gốc.

Lịch sử đã kết thúc theo retention `webhookDeliveries`, mặc định 30 ngày; job/sự kiện đang pending không dùng tuổi lịch sử delivery để xóa. UI dùng shared Socket.IO theo quyền, không polling trình duyệt.

## API và dùng từ addon

API quản trị tại `/api/admin/core/webhooks`:

| Method | Path | Chức năng |
| --- | --- | --- |
| GET / POST | / | Danh sách / tạo endpoint |
| PATCH / DELETE | /:id | Sửa, bật/tắt / xóa |
| POST | /:id/rotate | Đổi secret |
| POST | /:id/test | Gửi thử |
| GET | /deliveries | Lịch sử, phân trang và lọc endpoint/status |
| GET | /deliveries/:id | Request và các lần thử |
| POST | /deliveries/:id/retry | Gửi lại delivery thất bại/đã hủy |

Dùng Event Bus đang có để phát sự kiện. Core: `services.eventBus.emit(name, payload, { source })`. Addon dùng Event Bus được expose bởi addon host; không cần tạo transport hay queue thứ hai. Chỉ phát các trường đã được cho phép ra dịch vụ nhận. Đây chưa phải endpoint nhận webhook từ bên ngoài.

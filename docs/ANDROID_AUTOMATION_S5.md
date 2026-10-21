# S5 — Scheduler and signed webhooks

## Phạm vi và cách dùng

Admin → Android Agent → Kịch bản tự động hóa → Lịch chạy và webhook. Chọn kịch bản đã lưu, không có thay đổi nháp, và thiết bị. Chọn Interval (1 giờ đến 30 ngày) hoặc Webhook rồi Tạo. Mỗi tài khoản quản lý trigger của mình bằng android.read/write; tạo/sửa/bật/tắt/xóa/xoay khóa cần xác thực gần đây và CSRF.

Trigger mới luôn tắt. Bật kịch bản trước, sau đó bật trigger qua menu thao tác. Bật trigger ghim revision mới nhất và phiên đăng nhập hiện tại. Không tự nâng revision khi script đổi. Script sửa/tắt, tài khoản khóa/mất quyền, đăng xuất/thu hồi/hết hạn phiên sẽ chặn chạy; trường hợp mất authorization hoặc revision sẽ tắt trigger, phải kiểm tra và bật lại. Không lưu mật khẩu, bearer token hoặc tạo phiên đặc quyền nền.

Menu: Bật/Tắt; Đổi khoảng thời gian với lịch (lưu xong tắt, phải bật lại); Xoay khóa với webhook (tắt trigger, vô hiệu khóa cũ); Xóa ở cuối. Đổi script/thiết bị/loại bằng cách tạo trigger mới. Hủy hộp thoại không ghi thay đổi. Mỗi thao tác dùng revision CAS, xung đột cần làm mới. Danh sách tải 10 dòng/lô ở 80%, cập nhật qua Socket.IO riêng theo tài khoản; listener/pager bị hủy khi rời tab.

Lịch quét mỗi 30 giây, tối đa 5 trigger/lượt và chạy tuần tự. Claim MongoDB và cập nhật nextRunAt trước khi dispatch: không chạy trùng giữa tiến trình, không chạy bù backlog. Chậm tối đa còn phụ thuộc thời gian chạy trước đó, tải hệ thống và thiết bị; không cam kết thời điểm chính xác theo giây. Không chạy khi bảo trì hoặc operation lock đang hoạt động. S2 vẫn giữ khóa từng thiết bị, controller của phiên khác, kiểm quyền/phiên/revision trước từng bước và receipt. Đây là cơ chế single-app-process transport hiện có; S7/multi-device HA chưa được chứng nhận.

## Webhook

Khóa ngẫu nhiên hiện đúng một lần khi tạo/xoay; chỉ ciphertext AES-GCM lưu Mongo với TOTP_ENCRYPTION_KEY hiện có. Không đưa khóa vào URL/log. Endpoint POST /api/android-automation/hooks/:id không dùng cookie đăng nhập; chữ ký là credential duy nhất. Không nhận script, lệnh, selector hay tham số thiết bị từ webhook.

Body UTF-8 JSON chứa đúng timestamp (số nguyên mili giây Unix) và nonce (UUID). X-Automation-Signature là sha256= cộng HMAC-SHA256 của đúng byte body. Cửa sổ thời gian ±5 phút; đồng hồ client cần đồng bộ. Body tối đa 64 KiB; 30 request/phút/IP cùng giới hạn động hiện có. Giãn cách 30 giây giữa lần tiếp nhận của cùng webhook.

Nonce được ghi unique bền vững trước dispatch, giữ 24 giờ. Yêu cầu trùng, sai chữ ký, quá hạn, đang bận hoặc chưa xác định không tự retry. Nonce đã tiêu thụ vẫn được giữ nếu chạy thất bại hoặc trigger đang bận; người vận hành phải đối chiếu thiết bị và lịch sử trước khi chủ ý gửi một yêu cầu mới. Kết quả accepted chỉ nói webhook đã được tiếp nhận; kiểm state (ok/failed/unknown). Không trả UI text hoặc script outputs.

Ví dụ Node.js trên máy gửi (không ghi khóa vào source):

~~~js
const crypto = require("node:crypto");
const body = JSON.stringify({timestamp: Date.now(), nonce: crypto.randomUUID()});
const signature = "sha256=" + crypto.createHmac("sha256", process.env.AUTOMATION_SECRET).update(body).digest("hex");
const response = await fetch(process.env.AUTOMATION_WEBHOOK_URL, {
  method: "POST",
  headers: {"content-type":"application/json", "x-automation-signature":signature},
  body
});
console.log(response.status, await response.json());
~~~

## History, cancellation and restart

Trigger history contains only the latest safe status/reason/run ID. Detailed S3 run history remains actor AND login-session scoped, without UI strings/outputs. An expired running claim becomes unknown; it is not replayed. Disabling/deleting/rotating/editing during execution prevents later steps through a composed S2 live check, but cannot undo a command already sent. Unknown S2 leases retain their TTL. Server drain stops new claims and aborts local runs; process crash may leave the status running until its 180-second trigger lease expires and recovery marks unknown.

## English usage and operations

Create a disabled trigger from a saved script and selected device. Intervals range from 1 hour to 30 days. Enable the script, then arm the trigger; arming pins the current script revision and current login session. Logout/revocation/expiry, removed grants, account lock, changed/disabled script block execution. Authorization or revision failures disable the trigger; review and rearm after signing in. No background superuser or stored bearer token is created.

The owner-only paginated table provides enable/disable, interval editing, webhook secret rotation and deletion with recent-auth, CSRF and CAS. Editing an interval or rotating a secret disables the trigger. Cancel performs no mutation. Secrets are shown once and encrypted with the existing deployment encryption key. Shared Socket.IO invalidates owner metadata without polling or output disclosure.

Webhooks require an exact-byte HMAC-SHA256 signature, a timestamp within five minutes and a UUID nonce. They can trigger only the stored script/revision/device. A durable unique receipt is consumed before dispatch and is not replayed on failure, busy state or unknown outcome. There is a 30-second cooldown; the request body is limited to 64 KiB. Check the returned state, not only accepted=true. Do not automatically retry uncertain device actions.

The scheduler scans every 30 seconds, at most five sequential due triggers per scan, with Mongo atomic claims and next-due advancement before execution. Missed occurrences are skipped, never queued for catch-up. Maintenance and operation locks defer claims. S2 single-process Android transport, controller ownership, device lease and live grant/session checks remain authoritative. This does not certify multi-node transport or precise realtime scheduling. Disabling/deleting prevents subsequent steps but cannot reverse a command already sent.

## Verification

Related units and isolated Mongo/HTTP/Socket/browser tests cover disabled defaults, owner isolation, read-only grants, CSRF, CAS, encrypted secrets, rotation, exact signatures, stale/repeated/nonconcurrent deliveries, two-process scheduler claim, live cancellation, unknown receipt lease retention, session revocation, interval edits, pagination, responsive vi/en forms and cleanup. GitHub exact-head Fast CI plus Android Automation/Agent/Credential workflows and deployment/runtime evidence must be recorded in the review PR before release is claimed. No Full CI or APK changes in this review. Physical taps/input, long-running OEM background behavior and the deferred first-attempt ADB issue are not certified by protocol fixtures.

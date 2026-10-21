# Android Automation S7

## Sử dụng

Lưu và bật đúng phiên bản kịch bản. Trong mục Chạy nhiều thiết bị, chọn các máy đã đăng ký, chế độ liên tục hoặc một lượt, số máy chạy song song, chính sách máy offline và thời điểm bắt đầu. Xác nhận để tạo đợt chạy. Xem chi tiết từng máy và chọn Dừng trong menu khi cần.

Chế độ liên tục chạy cho tới khi Dừng: không áp hạn tổng thời gian, tổng bước, số vòng hay tổng thời gian ngủ. JSON hỗ trợ executionMode: "continuous" và repeat times: "forever"; trình dựng giữ nguyên chế độ khi nhập/xuất. JavaScript có thể dùng vòng lặp dài/vô hạn và api.sleep; vòng CPU cũng dừng được. Nút Run trực tiếp cũ vẫn dùng hạn mức đồng bộ; kịch bản continuous phải chạy qua đợt có giám sát.

Song song 1–3 là cấu hình phân phối tài nguyên, không phải hạn thời lượng kịch bản. Máy, kết nối, tài nguyên và quyền phiên đăng nhập vẫn cần hoạt động. Thu hồi/hết hạn phiên, tắt/đổi phiên bản kịch bản hoặc thu hồi thiết bị dừng công việc tương ứng. Không bỏ qua quyền Android hoặc giới hạn hệ điều hành.

Offline: chờ rồi tiếp tục khi kết nối, hoặc bỏ qua. Bắt đầu ở lần kết nối tiếp theo chờ một connection ID mới, không chạy ngay trên kết nối hiện tại. Thiết bị bận không bị cướp quyền điều khiển.

Kết quả không xác định hoặc process gián đoạn được ghi UNKNOWN; không tự phát lại lệnh có thể đã thực hiện. Người vận hành kiểm tra máy trước khi tạo đợt mới. Dừng khi lệnh đang gửi có thể để lại UNKNOWN; không cam kết hoàn tác thao tác trên máy. Các job chờ có thể tiếp tục sau restart nếu quyền phiên còn hợp lệ.

## Contract and operations

POST /api/admin/android-automation/batches requires recent-auth, android.read/write and cookie CSRF. Body: scriptId, revision, devices, maxParallel, requestId UUID; optional continuous (default true), offlinePolicy wait/skip, startWhen now/next_online. The request UUID is owner/session/digest bound. Identical retry returns the original batch; changed payload/session conflicts.

GET /batches and GET /batches/:id are owner scoped, with cursor10 lists. POST /batches/:id/cancel uses expectedRevision and recent-auth. POST /batches/preview checks current online/control/automation-lease availability; execution rechecks independently. Selected devices have no count-of-pages quota; input storage/HTTP and hardware capacity still apply.

Mongo atomic claims enforce the persisted per-batch parallelism across processes. Local scheduler concurrency is three; existing S2 device lease/transport remains authoritative across batches. Job leases renew at 5s and expire at45s; device leases renew while running. Every device action and heartbeat checks current authorization and pinned script. Expired jobs become UNKNOWN. No collected UI strings, selectors, arguments, screenshots or outputs enter batch/run metadata.

Active records have null expiry; finished batch/run metadata has seven-day TTL. Owner-only Socket.IO invalidations refresh cursor lists; no browser polling. Endless executions do not accumulate per-step history. Completed iterations retain bounded-duration audit/run receipts subject to existing retention.

## Acceptance

VPS2 quangit02 uses isolated worktrees and a disposable Mongo8 container on 127.0.0.1. New unit tests cross the old60-step/CPU/runtime/sleep limits and cancel forever JSON/CPU JavaScript loops. Real Mongo/HTTP/Socket fixtures cover idempotency, cross-process claim races, parallelism, expiry/unknown recovery, two agents, offline wait/skip, next connection, continuous Stop, CSRF/grants/ownership and revoked authorization. Chromium uses the actual vi/en Admin UI at390/1280 and both themes, create/Stop confirm-cancel, details, read-only grants and existing S3–S6 regressions.

Fixtures are not physical-phone acceptance. CI, deployed SHA, health/readiness and real-device evidence are recorded in the S7 PR. No Full CI is implied.

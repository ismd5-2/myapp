# R0 — Async Ownership & Safe Restart

Core: **1.39.0**. Lease mặc định **120 giây**, heartbeat **20 giây**. Không có env/key mới.

- CoreJob claim atomic theo workerId + runToken mới cho mỗi attempt; completion/retry CAS yêu cầu token và lease còn hạn.
- Startup/recovery chỉ xử lý running lease hết hạn. Legacy không có lease có grace 120 giây theo updatedAt; startup node B không reset job/task của A.
- Job handler nhận signal, assertLease() và idempotencyKey ổn định theo job ID. Runtime deadline 300 giây; shutdown dừng claim và drain trước Mongo disconnect.
- SystemTask có cùng ownership/heartbeat, không dùng upsert completion để hồi sinh task đã bị recover/xóa; trạng thái của worker cũ không ghi đè lần mới.
- Addon cron.every() dùng slot + execution lease trong OperationLock, tránh chạy trùng cùng slot và tránh overlap khác slot khi lease còn hiệu lực. ID timer cần được đăng ký ổn định cùng thứ tự giữa các node. Handler nhận signal/assertLease/idempotencyKey theo slot; deadline 30 giây. Không tự cập nhật addon đã cài.
- OperationLock tiếp tục ngoài payload restore. SystemTask là nhật ký thực thi hiện tại, cũng giữ ngoài restore để thao tác restore không thay/xóa lease đang sống hoặc hồi sinh task lịch sử. Backup cũ có SystemTask được bỏ qua collection này khi restore; CoreJob vẫn nằm trong backup.
- Shutdown có hard deadline hiện tại của server (10 giây); mất DB/process/CPU block khiến lease hết hạn và node khác phục hồi sau grace, không lập tức chiếm lại.
- Clock host cần đồng bộ. Lease là availability/fencing mechanism; không thay transaction hoặc idempotency của side effect.

## Semantics

Queue là at-least-once. Token chặn stale writes vào trạng thái queue/task, không thể thu hồi email/HTTP đã gửi. Side effect bên ngoài có kết quả không xác định phải dùng idempotency của provider hoặc đối soát. Promise timeout/cancellation không cưỡng bức dừng native code; handler phải tôn trọng signal và kiểm assertLease trước thao tác. Native process isolation thuộc R6. Singleton startup hooks do addon tự chạy ngoài host cron/job API vẫn cần kiểm theo từng addon; không tuyên bố mọi addon đã cluster-safe.

Runtime timeout của CoreJob kết thúc FAILED để tránh tự replay ngay một handler chưa xác nhận dừng. Manual retry cần đánh giá side effect. Crash/lease expiry phục hồi theo maxAttempts; shutdown cooperative abort vẫn giữ semantics retry hiện có.

## Rollout / rollback

Deploy trong single-instance hiện tại trước. Không bật load balancing chỉ vì R0 hoàn tất; R1 và các gate trong LOAD_BALANCING_ARCHITECTURE còn cần làm.

Migration chỉ thêm index status/leaseUntil; không reset job/task. Trước rollback về source cũ, dừng các worker, drain công việc và kiểm job đang chạy: source cũ còn global startup reset nên không chạy mixed-version nhiều node. Khôi phục source không tự rollback side effect/dữ liệu.

## Evidence yêu cầu

Unit heartbeat/ownership loss/DB error; integration hai process cùng Mongo kiểm startup B, worker crash/reclaim, stable idempotency, stale task/job completion, addon slot/overlap và hung-handler shutdown. Dùng DB app_ci_r0_ownership riêng, không tác động production.


## Evidence phát hành 2026-10-08

R0 DONE tại core 1.39.0, PR #203, commit `e7a3a8a925215cbeebb8c3669ebc9c0fb793276a`. CI/deploy/health/Full CI đã PASS; Full CI run [37719263550](https://github.com/ismd5/myapp/actions/runs/37719263550) bao gồm browser matrix và production public browser smoke. Live required provider smoke PASS sau deploy. Chi tiết và giới hạn evidence tại PROJECT_STATUS.md. R1 là mục tiếp theo, load balancing chưa bật.

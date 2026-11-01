# Core Caching Layer

Core Cache là lớp cache dùng chung của QuangIT. Từ core 1.29.0, lớp này dùng kiến trúc hai tầng để giữ API hiện tại dễ debug nhưng vẫn hỗ trợ nhiều Node instance.

## Kiến trúc

- **L1 memory** nằm trong từng Node process, giữ API đồng bộ hiện có: `get/set/peek/has/remove`.
- **L2 Redis** là cache dùng chung giữa các instance.
- Module/addon chỉ gọi `services/cache.js`; không gọi Redis trực tiếp.
- Redis lỗi hoặc mất kết nối thì app **fail-open** sang L1 memory. Module Registry báo trạng thái cache degraded thay vì làm website sập.
- Redis không publish port ra host trong Docker Compose.

Production Compose mặc định:

- `CACHE_DRIVER=redis`
- `REDIS_URL=redis://redis:6379`
- `REDIS_PREFIX=app`

Development/test không đặt `CACHE_DRIVER` thì mặc định `memory`.

## API

API nằm tại `services/cache.js`:

- `configure(namespace, { ttlMs, maxEntries })`
- `set/get/peek/has/remove`
- `clear/clearAll`
- `keys`
- `remember(namespace, key, producer)`
- `stats()`
- `snapshot()` — stats + ping Redis mới nhất
- `registerRebuilder(namespace, handler, priority)`
- `rebuild(namespace)`
- `rebuildAll()`
- `init()/stop()`

## Cách Redis hoạt động

`set()` luôn ghi L1 trước để giữ API đồng bộ, sau đó ghi Redis theo hàng đợi tuần tự của namespace.

`remember()` khi L1 miss sẽ:

1. kiểm tra Redis;
2. nếu Redis hit thì hydrate lại L1 với TTL còn lại;
3. nếu Redis miss thì mới chạy producer (MongoDB/file/...);
4. kết quả producer được ghi L1 + Redis.

Điều này giữ anti-stampede trong process và giảm truy vấn DB giữa nhiều Node instance.

## Đồng bộ giữa nhiều instance

Redis Pub/Sub phát invalidation theo namespace/key. Mỗi instance có ID riêng và bỏ qua event do chính nó gửi.

- Namespace có rebuilder như Config, Permission Roles và Feature Flags được debounce rồi reload nguồn bền vững.
- Namespace lazy như User bị xóa entry L1 tương ứng; request kế tiếp có thể lấy từ Redis L2 hoặc producer.
- Remote rebuild chạy trong context không publish ngược lại Redis, tránh vòng lặp invalidation.

## CC1 — Invalidation an toàn trong từng Node

- `remember()` duy trì **singleflight theo từng key** trong một Node process. `set()` hoặc `remove()` ở key A chỉ vô hiệu hóa producer đang chờ của A; không làm gián đoạn key B.
- Các lệnh `remove()/clear()` bất đồng bộ được theo dõi bằng write barrier theo key/namespace: `remember()` đợi đợt cập nhật Redis của **chính Node đó** hoàn tất trước khi tin L2, tránh rehydrate bản cũ ngay sau lệnh xóa cục bộ.
- `clear()`, `clearAll()`, resync hoặc Redis Pub/Sub invalidation đánh dấu các producer đang chờ là cũ **trước khi** dữ liệu được đọc lại. Khi một lần tải bị vô hiệu hóa, ưu tiên giá trị mới ở L1, tiếp đó thử tải lại có giới hạn (tối đa 3 vòng). Nếu tiếp tục bị vô hiệu hóa, trả lỗi có mã `CACHE_INVALIDATED`, **không ghi kết quả cũ**.
- `invalidatedLoads` và `retryExhausted` xuất hiện trong `cache.stats()` theo namespace để hỗ trợ điều tra. Cache hit, TTL, LRU và API sync hiện tại vẫn giữ nguyên.
- Dữ liệu quyền/tài khoản (`users`, `permissions.roles`, `features`, `config`) phải được coi là **nhạy cảm với thay đổi**: không áp dụng stale-while-revalidate cho đến khi có đánh giá riêng. `wallet`, giao dịch, API key, session và auth không được đưa vào cache stale theo mặc định. Dữ liệu UI ít nhạy cảm có thể cân nhắc TTL jitter / SWR ở CC3.
- **Giới hạn đã biết:** CC1 chỉ rào chắn các invalidation mà Node đã nhận được. Redis writes vẫn bất đồng bộ và thông báo Pub/Sub có độ trễ, nên CC1 **không bảo đảm fencing nguyên tử giữa hai Node** khi xảy ra ghi/xóa đồng thời; chưa chống stampede giữa các process. Redis Distributed Lock và compare-and-set/fencing xuyên Node nằm trong CC2. Không dùng kết quả kiểm thử CC1 để xác nhận HA/LB đã an toàn.

## Serialization

Redis payload dùng BSON EJSON nên giữ được các kiểu BSON/Date/ObjectId tốt hơn JSON thường. TTL được lưu cả ở Redis PX và envelope để khi hydrate L1 có thể dùng phần TTL còn lại.

## Namespace hiện dùng

- `config` — Config global, không hết hạn.
- `permissions.roles` — role permission cache.
- `features` — Feature Flags.
- `users` — user safe snapshot, TTL 5 phút, tối đa 5000 entry.
- `addon.i18n` — dictionary theo addon digest.
- `modules` — Module Registry snapshot.
- `repair` — Repair preview.
- `databaseHealth` và các namespace core khác được giữ theo policy hiện có.

Các `Map` runtime như socket sessions, cron đang chạy, rate windows hoặc event listeners không đưa vào Core Cache vì đó không phải dữ liệu cache.

## Rebuilder

Config, Permission Roles và Feature Flags đăng ký rebuilder:

1. Config — priority 10.
2. Permission Roles — priority 20.
3. Feature Flags — priority 30.

`rebuildAll()` clear cache rồi nạp lại các nguồn DB theo thứ tự. Các namespace lazy nạp lại khi request tiếp theo sử dụng.

Repair Tools → Rebuild runtime caches tiếp tục dùng `cache.rebuildAll()`.

## Metrics và Admin UI

Permission:

- `cache.read`
- `cache.write`

API:

- `GET /api/admin/core/cache`
- `POST /api/admin/core/cache/rebuild`

Admin → Hệ Thống Nâng Cao → Cache hiển thị:

- driver đang cấu hình;
- Redis connected/fallback;
- Redis latency;
- Redis hit/miss/write/invalidation;
- L1 namespace/entry/hit rate;
- TTL/max entries/eviction/expiration;
- rebuild từng namespace hoặc toàn bộ.

Module Registry đánh dấu Core Cache `degraded` nếu Redis được cấu hình nhưng chưa kết nối, trong khi app vẫn phục vụ bằng memory fallback.

## Docker

Compose có service `redis:8-alpine`, không map port ra host, bật AOF:

- `appendonly yes`
- `appendfsync everysec`
- healthcheck `redis-cli ping`
- volume `redis_data`

Redis chỉ nằm trong Docker network của project theo cấu hình mặc định.

## Kiểm thử

- Unit test giữ toàn bộ semantics TTL/LRU/anti-stampede/rebuilder cũ.
- `redis-cache-driver.test.js` kiểm tra L2 sharing, BSON ObjectId, TTL và cross-instance Pub/Sub invalidation bằng fake Redis client.
- Trước release cần chạy `npm run check` và integration/release checks hiện có.


## CC2 — Redis Distributed Singleflight (opt-in)

- Feature flag: CACHE_DISTRIBUTED_SINGLEFLIGHT=false by default. Enable on all
  nodes only after upgrading all application versions and verifying Redis health.
- Only cache.remember(..., { distributed: true }) uses shared locking; currently
  the users namespace opts in. Other namespaces preserve their existing behavior.
- A Redis SET NX PX owner token identifies the refresh producer. The lease
  heartbeat renews only while the token is owned; release is compare-and-delete.
- Redis Lua commit checks the lock owner token, namespace revision and per-key
  revision before writing the cache. Regular set/remove increment the per-key
  revision atomically; clear increments the namespace epoch before deleting data.
- Followers poll the shared L2 cache with short random backoff and a bounded
  wait, never executing a duplicate producer while the lock is healthy.
- Redis fallback retains local singleflight if the feature is unavailable.
  Under sustained lock contention, CACHE_REFRESH_BUSY is raised rather than
  unbounded duplicate MongoDB reads.
- Version guard keys expire after 10 minutes; the maximum lease is 30 seconds.
- Metrics: locksAcquired, locksContended, locksLost, lockCommits.
- Restrictions: synchronous local cache mutations are still propagated to
  Redis asynchronously. CC2 protects Redis after mutations have reached it;
  it is not a linearizable transaction spanning L1, MongoDB and all app nodes.
  Do not enable HA automatically or use SWR for sensitive data.

### CC2 QA gate (2026-11-01)

- VPS2 Redis 8, 4 **separate Node.js processes**, 1,000 concurrent same-key
  calls: one shared producer; owner process SIGKILL recovered after lease TTL.
- Real Redis container stop/start: a worker falls back to L1 without persisting
  the fallback value to L2; separate unit tests also cover lost lease/commit.
- Enable `CACHE_DISTRIBUTED_SINGLEFLIGHT=true` only after every live Node
  has been upgraded to CC2, and verify readiness, Redis connectivity,
  `locksAcquired/locksContended/locksLost/lockCommits` and error rates.
- Fail-safe switch: set flag back to false and recreate the application
  container; do not flush or delete MongoDB/Redis during rollback.
- Redis standalone is tested. Redis Cluster multi-slot EVAL and multi-VPS
  network partitions are outside this release's certified scope.

## CC3 — TTL jitter và stale-while-revalidate (opt-in)

- TTL jitter mặc định 0: cấu hình jitterPct: 0.1 áp dụng mức giảm ngẫu nhiên
  0–10% so với TTL gốc; không kéo dài thời gian sống. Giá trị hợp lệ 0..0.5.
  Redis L2 và memory L1 nhận cùng hard TTL khi ghi; hydrate từ Redis không
  jitter lần thứ hai.
- SWR bắt buộc giới hạn tại namespace tên public.*, ví dụ
  configure("public.catalog", { ttlMs: 60000, staleMs: 30000,
  maxRefreshes: 2, refreshTimeoutMs: 8000 }).
  ttlMs là soft TTL; ttlMs + staleMs là hard TTL.
  Trong cửa sổ stale, chỉ remember() được trả bản cũ ngay rồi làm mới trong nền.
  get()/peek()/has() không trả stale. Sau hard TTL buộc tải lại.
- Giá trị ttlMs=0 bị từ chối khi SWR bật. Redis L2 payload không có TTL
  không được hydrate trong namespace SWR, tránh stale vô hạn.
- Mỗi key chỉ một refresh/Node; mỗi namespace tối đa maxRefreshes (1–16,
  mặc định 2). Deadline refreshTimeoutMs (100–60000ms, mặc định 8000ms)
  bao trùm Redis acquire/get/commit và producer; producer có thể hỗ trợ
  AbortSignal nhận qua tham số { signal }. Cancellation có tính hợp tác:
  producer không hỗ trợ AbortSignal vẫn có thể đang chạy nhưng không được
  ghi cache sau khi timeout.
- Nếu CC2 Distributed Lock đang hoạt động, refresh dùng owner token,
  lease renewal và Lua fencing. Nếu Redis hỏng hoặc shared lock chưa bật,
  refresh chỉ cập nhật L1, không ghi L2 thiếu fencing.
- set/remove/clear và Redis Pub/Sub invalidate chặn producer cũ ghi đè.
  Metrics theo namespace: staleHits, refreshes, refreshErrors,
  refreshTimeouts, refreshSkipped; tổng số refreshing.
- Namespace databaseHealth là nơi áp dụng TTL jitter 10% đầu tiên; không bật SWR.
- Không áp dụng stale cho bất kỳ namespace production hiện có nào.
  Không được bật SWR cho user, permission, config, auth, ví, giao dịch,
  API key, session hoặc phản hồi BFF cá nhân.
- Redis standalone/VPS2 là môi trường thử nghiệm. Redis Cluster/HA và
  phân vùng mạng liên VPS cần kiểm thử riêng trước khi mở rộng.

## CC4 — Quan sát realtime Cache

- Thêm API read-only `GET /api/admin/core/cache/monitor`, kế thừa
  quyền `cache.read`, trả `Cache-Control: no-store`. Không truy vấn
  MongoDB và không ghi lịch sử vào database.
- Server lấy mẫu mỗi5giây trong suốt vòng đời process, kể cả khi không mở Admin. Trình duyệt tải snapshot HTTP ban đầu rồi nhận cache:monitor qua App.socket với đăng ký cache:watch; không polling. Tab ẩn/rời trang hủy đăng ký, reconnect/hiện lại đồng bộ một lần. Không redraw bảng namespace. Mỗi mẫu có Node ID; UI không trộn lịch sử từ HTTP node và socket node khác nhau.
- Lịch sử được giữ tối đa 120 mẫu trong bộ nhớ từng Node process, định
  kỳ không quá 1 mẫu mỗi 5 giây. Không thu thập giá trị cache, cache key,
  người dùng, IP hoặc request payload. Khi process restart, lịch sử reset.
- Cảnh báo tại màn hình: Redis degraded, Redis lock bị mất, tranh chấp
  cao, refresh timeout/error và tỷ lệ L1 hit thấp (chỉ xét đủ mẫu).
- Các counter được tính delta không âm; nếu Redis reset counter, không
  tạo cảnh báo giả chỉ vì giá trị counter nhỏ đi.
- Giao diện dùng Metronic 8.2.1 cards/badges, responsive, vi/en và
  màu trạng thái light/dark qua class hiện có.
- CC4 giai đoạn đầu chỉ quan sát cảnh báo trên Admin, chưa bật email,
  Telegram, tích hợp sự cố hay database persistence; cần duyệt riêng
  trước khi bật các kênh cảnh báo/chế độ ghi lịch sử dài hạn.

### CC4 review hardening

- L1 hit rate trên đồ thị là hit rate của **cửa sổ lấy mẫu**, không phải
  hit rate tích lũy từ khi ứng dụng khởi động. Trường
  `l1LifetimeHitRate` vẫn có để đối chiếu tổng thể.
- Redis phát sinh lỗi khi kết nối còn hoạt động cũng tạo `redis_errors`.
  Trường hợp driver chủ động tắt (L1-only) là trạng thái trung tính
  `memory`, không phải Redis degraded.
- Mỗi cảnh báo chỉ hiển thị an toàn bằng `textContent`, không sử dụng
  `innerHTML`. Kiểm thử UI mô phỏng cập nhật, trang ẩn, unmount,
  lỗi API và nhãn vi/en; kiểm thử trình duyệt Admin đã đăng nhập
  cần thực hiện riêng trước khi tuyên bố hoàn tất UX sản phẩm.

## Cache deadline and recovery — core 1.67.0

REDIS_COMMAND_TIMEOUT_MS defaults1500ms and is bounded100..10000ms. Cache Redis GET/EVAL/PING/mutations/subscription cleanup have command deadlines. A timeout destroys both old connections, rejects pending commands, disables offline replay and schedules recovery. Recovery resynchronizes L1 before advertising Redis ready; fallback producers remain local-only and cannot enqueue an unfenced L2 write. Late replies are ignored. The existing Lua owner/revision fencing is retained. The expired-envelope cleanup uses compare-and-delete so it cannot delete a replacement value.

The deadline covers Redis work, not arbitrary Mongo/provider producers. Database/worker deadlines retain their service-specific policies. SWR stays restricted to public.* and is not enabled for private user/permission/wallet data. Existing singleton users are the only current distributed cold-load consumer.

CC4 retains at most120 server samples per process. It is node-local, memory-only and resets after restart; no durable history, cross-node merging, or automatic outbound alert transport is implied. Cache.read, active session, unexpired authentication and verified Admin device are checked on subscription and before each delivery.

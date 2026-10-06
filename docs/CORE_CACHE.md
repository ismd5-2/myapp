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

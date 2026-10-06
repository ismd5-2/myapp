# Distributed Realtime, Presence & Rate Limit

Core 1.32.0 đưa QuangIT từ realtime theo từng process sang mô hình nhiều Node instance dùng chung Redis.

## Kiến trúc

Mỗi Node instance vẫn giữ Socket.IO server cục bộ. Mọi broadcast của core đi qua `services/realtime.js`, sau đó được relay qua `services/realtimeCluster.js`.

```text
Browser A ─ Socket.IO ─ Node A ─┐
                               ├─ Redis Pub/Sub
Browser B ─ Socket.IO ─ Node B ─┘
                               │
                         shared rate limit
```

Không cần code nghiệp vụ gọi Redis trực tiếp. Tên compatibility như `emitLocalUser` / `emitLocalPermission` được giữ để không phá addon/core cũ, nhưng từ 1.32.0 các hàm này phát local rồi relay sang cluster.

## Event được relay

Cluster bridge hiện đồng bộ:

- room/user event;
- event theo permission/grant;
- event theo role;
- admin audit/system log và các core event vốn dùng realtime facade;
- login approval state;
- thay đổi snapshot quyền của user;
- thu hồi một session;
- thu hồi toàn bộ session của user;
- System Task changed signal.

Publisher bỏ qua chính message của mình nên client không nhận duplicate do Pub/Sub.

## Session invalidation

Khi một node gọi `invalidateSession()` hoặc `invalidateUserSessions()`:

1. socket trên node hiện tại bị thu hồi ngay;
2. Redis Pub/Sub gửi invalidation sang các node khác;
3. mỗi node kiểm tra cả socket đã kết nối và socket đang trong handshake;
4. socket khớp session nhận `auth:session-replaced` rồi bị đóng.

MongoDB vẫn là nguồn sự thật của AuthSession. Redis chỉ làm đường truyền invalidation tức thời.

## Distributed presence

User presence và visitor analytics presence vẫn có in-memory snapshot để API đọc nhanh, nhưng các thao tác connect/touch/disconnect được replicate qua Redis.

- cùng một user có socket ở Node A và Node B vẫn tính là một user online;
- connection count giữ đúng theo socket;
- path/client/IP/userAgent mới nhất được chia sẻ;
- node mới phát `presence-sync-request` để nhận state đang sống từ các node khác;
- entry không heartbeat tự hết hiệu lực theo TTL hiện có, nên node chết đột ngột không giữ ghost online vĩnh viễn.

MongoDB vẫn chỉ nhận lastSeen/lastPath theo nhịp ghi đã throttle; Redis không biến heartbeat thành write MongoDB trên mọi node.

## Shared rate limit

Production mặc định:

```env
RATE_LIMIT_STORE=redis
CACHE_DRIVER=redis
REALTIME_DRIVER=redis
REDIS_URL=redis://redis:6379
```

Rate limit Redis dùng atomic Lua `INCR + PEXPIRE` theo fixed window. Vì vậy 3 app instances không còn có 3 quota riêng.

Ví dụ limit 100 request/phút:

```text
Node A ─┐
Node B ─┼─ Redis key/window ─ total 100
Node C ─┘
```

`RATE_LIMIT_STORE=mongo` vẫn được giữ cho flow đã chủ động dùng Mongo quota, còn `memory` dành cho dev/single process.

Nếu Redis tạm lỗi, limiter mặc định fail-open sang memory để website không mất availability. Endpoint khai báo `failClosed: true` sẽ trả 503 thay vì hạ xuống memory.

## Health

Module Registry của Realtime hiển thị:

- cluster driver;
- Redis cluster status;
- local Socket.IO connection count;
- số cluster event published/received;
- shared rate-limit hit count.

Nếu Redis cluster được cấu hình nhưng mất kết nối, Realtime chuyển `degraded` thay vì báo healthy giả.

## Kiểm thử multi-instance

Regression có hai lớp:

- unit/fake Redis: event một lần, bỏ self-message, shared counter, degraded fallback;
- integration Redis thật: hai cluster instances;
- integration hai **Node process thật + hai Socket.IO server**: room delivery giữa node, distributed presence, permission snapshot event, session invalidation và quota Redis chung.

Full CI chạy thêm Redis 8 service để bài multi-instance luôn được thực thi sau deploy.

## Quy tắc cho code mới

- Core/addon không gọi `io.to(...)` trực tiếp; dùng realtime facade.
- Không tạo Redis client riêng trong từng module nghiệp vụ.
- Presence update phải đi qua realtime/userPresence/analytics foundation hiện có.
- Rate limit HTTP dùng `middleware/rateLimit.js`; không tự tạo counter.
- Redis là acceleration/distribution layer, MongoDB vẫn là source of truth cho session và dữ liệu bền vững.

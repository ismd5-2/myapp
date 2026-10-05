# Core Caching Layer

Core Cache là lớp cache dùng chung trong bộ nhớ cho QuangIT. Mục tiêu là bỏ các cache `Map` rời rạc, cung cấp cùng một cơ chế TTL/LRU/metrics và giữ API service hiện tại dễ debug.

## Driver

Phiên bản hiện tại dùng `memory` driver, không thêm Redis hay Docker service mới.

API nằm tại `services/cache.js`:

- `configure(namespace, { ttlMs, maxEntries })`
- `set/get/peek/has/remove`
- `clear/clearAll`
- `keys`
- `remember(namespace, key, producer)`
- `stats()`
- `registerRebuilder(namespace, handler, priority)`
- `rebuild(namespace)`
- `rebuildAll()`

## Namespace hiện được gom

- `config` — Config global, không hết hạn; vẫn mirror sang `globalThis.configs` để tương thích code cũ. Nếu luồng legacy/test tạm thay toàn bộ `globalThis.configs`, lần đọc kế tiếp sẽ đồng bộ replacement đó ngược vào Core Cache để không phục vụ snapshot cũ.
- `permissions.roles` — role permission cache.
- `features` — Feature Flags.
- `users` — user safe snapshot, TTL 5 phút, tối đa 5000 entry.
- `addon.i18n` — dictionary theo addon digest.
- `modules` — Module Registry snapshot, TTL 5 giây.
- `repair` — Repair preview, TTL 10 giây.

Các `Map` dùng làm runtime state như socket sessions, cron đang chạy, rate windows, event listeners không chuyển vào cache vì chúng không phải dữ liệu cache.

## Rebuilder

Config, Permission Roles và Feature Flags đăng ký rebuilder:

1. Config — priority 10.
2. Permission Roles — priority 20.
3. Feature Flags — priority 30.

`rebuildAll()` clear tất cả namespace rồi nạp lại ba nguồn DB theo thứ tự này. Các namespace lazy như User, addon i18n, Module Registry và Repair tự nạp lại khi request tiếp theo sử dụng.

Repair Tools → Rebuild runtime caches dùng trực tiếp `cache.rebuildAll()`.

## Anti-stampede

`cache.remember()` giữ một Promise đang chạy cho cùng namespace/key. Ví dụ `user.getById()` khi nhận nhiều request đồng thời cho cùng user chỉ query Mongo một lần.

User không tồn tại trả `undefined` từ producer nên không bị negative-cache 5 phút.

## Core Platform → Cache

Permission:

- `cache.read`
- `cache.write`

API:

- `GET /api/admin/core/cache`
- `POST /api/admin/core/cache/rebuild` với `{ namespace }` hoặc body rỗng để rebuild toàn bộ.

UI hiển thị:

- memory driver,
- tổng namespace/entry,
- hit rate,
- TTL,
- max entries,
- hits/misses,
- evictions/expirations,
- rebuild từng namespace hoặc toàn bộ.

Mọi rebuild từ API được ghi Audit Log.

## Mở rộng Redis

Các module chỉ gọi Core Cache API, vì vậy nếu sau này traffic cần multi-instance/Redis thì có thể thay driver bên trong cache layer mà không sửa User/Permission/Feature/Addons.

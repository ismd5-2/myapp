# Repair Tools

Repair Tools là lớp sửa chữa có kiểm soát trong Core Platform. Module Registry chỉ quan sát health; Repair Tools mới được phép tạo thay đổi và mọi thao tác đều chạy qua SystemTask + Audit Log.

## Công cụ hiện có

### Rebuild runtime caches

Nạp lại Config, Permission Engine, Feature Flags và xóa cache User, addon i18n, Module Registry.

Không restart process và không sửa database ngoài dữ liệu cache được các service chuẩn nạp lại.

### Cleanup expired auth records

Xóa bản ghi đã hết hạn của AuthSession, AuthToken, LoginApproval, PasskeyChallenge, PushSubscription, AddonLock và OperationLock.

SecurityQuarantine **không** nằm trong cleanup generic vì bản ghi đó có thể giữ Cloudflare rule ID; lifecycle quarantine tiếp tục do Security Defense Center xử lý để gỡ edge rule đúng thứ tự.

### Create missing database indexes

Repair Tools so sánh key/options giữa schema và index thực tế.

- Index thật sự thiếu được tạo riêng bằng `collection.createIndex()`.
- TTL option drift (ví dụ schema yêu cầu TTL nhưng index DB đang là index thường) được sửa bằng MongoDB `collMod`, không drop/recreate index.
- Option conflict khác như unique/sparse/partial/collation chỉ được báo cáo.

Repair Tools **không dùng** `syncIndexes()` và không drop index dư vì index ngoài schema có thể được migration hoặc vận hành tạo có chủ đích.

### Repair unsafe Config flags

- Tìm Config key nhạy cảm đang có `public: true` và chuyển về private.
- Báo Config có stored value không khớp type.
- Không tự ép/coerce giá trị sai type vì có thể làm thay đổi semantics.

### Cleanup orphan Core Storage media

- Chỉ quét namespace Core Storage `avatars` và `site/**`.
- Xây reference set từ User.avatar, Config, SiteLayout và SiteLayoutVersion.
- File mới hơn 1 giờ được giữ lại dù chưa có reference để tránh race với upload/save.
- Không đụng `addon-data`.
- Preview hiển thị tối đa 100 file nhưng khi chạy sẽ xử lý toàn bộ candidate.

## API và quyền

- `GET /api/admin/core/repair` — `repair.read`
- `GET /api/admin/core/repair?force=1` — quét lại ngay
- `POST /api/admin/core/repair/:id/run` — `repair.write`

Mutation luôn tạo SystemTask và Audit Log. Công cụ destructive phải xác nhận trong UI trước khi chạy.

## UI

Core Platform → Repair hiển thị:

- trạng thái preview,
- risk low/medium,
- số candidate,
- mô tả preview,
- action menu Chạy công cụ,
- confirm riêng cho tool có xóa dữ liệu.

Mở trang không chạy sửa chữa tự động.

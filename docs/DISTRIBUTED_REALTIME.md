# Distributed Realtime, Presence & Rate Limit

Core 1.32.0 đưa ISMD5 từ realtime theo từng process sang mô hình nhiều Node instance dùng chung Redis.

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

## Socket.IO 1.157.1

Trình duyệt tiếp tục dùng một kết nối `App.socket`. Mỗi lần kết nối, trình duyệt gửi dữ liệu đầy đủ và chờ phản hồi của `auth:activity`. Máy chủ lưu bản thông tin thiết bị đầu tiên đã chuẩn hóa trong phạm vi kết nối đó. Khi được xác nhận, trình duyệt có thể dùng `useInitialClient` nếu dữ liệu vẫn giống lần đầu và `trackVisit` để gửi kèm hoạt động của lượt xem. Khi thông tin thiết bị thay đổi, trình duyệt gửi lại thông tin đầy đủ. Máy chủ cũ không trả lời trong 5 giây thì trình duyệt tiếp tục gửi hai sự kiện riêng. Máy chủ mới vẫn nhận kiểu cũ.

- Giữ nhịp 15 giây, thời hạn online 45 giây cho từng kết nối, kiểm tra phiên trên mỗi gói và kiểm tra quyền trước khi gửi. Thống kê vẫn yêu cầu cookie đồng ý, đúng lượt xem, khách và phiên. Khi thu hồi đồng ý, trình duyệt ngừng gửi lượt xem và làm mới kết nối.
- Mỗi máy gom thông báo thống kê trong cửa sổ 250 ms và giữ cảnh báo proxy nếu có. Chỉ dựng danh sách online khi có người nhận đủ quyền. Trang Người dùng nhận trạng thái mới nhất của từng người trong cửa sổ đó. Trạng thái trong bộ nhớ được cập nhật ngay. Thông báo, thu hồi phiên và lệnh điều khiển vẫn gửi ngay.
- HTTP cập nhật nguồn truy cập tại máy ghi nhận. Socket đối chiếu nguồn khi đổi lượt xem và sau mỗi 60 giây nếu đã đọc được nguồn. Khi chưa tìm thấy nguồn, lần cập nhật tiếp theo sẽ thử lại.
- API Monitor theo dõi người xem cục bộ và tín hiệu từ các máy khác, gia hạn sau 10 giây và hết hạn sau 25 giây nếu mất máy. Khi không có người xem, hệ thống vẫn đếm yêu cầu và ghi lịch sử nếu đã bật. Tab Hành trình chỉ nhận tín hiệu thay đổi hành trình.

Khi đo, đăng nhập, bật thống kê và mở một trang được theo dõi. Sau khi kết nối ổn định, xem các sự kiện ứng dụng trong 4 chu kỳ ở thẻ Network. Trình duyệt có hỗ trợ gửi 4 gói hoạt động trong 4 chu kỳ, không tính ping/pong, đổi trang, thay đổi kích thước hoặc ẩn/hiện tab. Thử lại khi đổi kích thước, đóng và mở trang từ bộ nhớ trình duyệt, đổi lựa chọn cookie và kết nối sang máy khác. Kiểm tra riêng bộ đếm API khi không có người theo dõi, khi mở API Monitor và khi đóng tab.

## Trung tâm tác vụ 1.161.1

Thanh trên cùng và trang Trung tâm tác vụ dùng chung một đăng ký `task-center:watch` trong mỗi tab. Sau khi máy chủ xác nhận đăng ký, trình duyệt lấy số liệu bằng `task-center:summary` qua Socket.IO. Khi có `task-center:changed`, trình duyệt gom các sự kiện trong 250 ms. Nếu lần đọc trước còn chờ, trình duyệt chỉ lên lịch đọc bù một lần. Nút làm mới cũng dùng socket.

Máy chủ tính số liệu theo cùng phạm vi quyền với API, kiểm tra lại phiên và quyền trước khi trả kết quả cho đúng socket. Không phát số liệu tổng hợp lên kênh chung. Khi socket còn kết nối, lỗi hoặc hết thời gian chờ phản hồi không kích hoạt HTTP.

Khi mất kết nối hoặc không kết nối được, tab đang hiển thị mới gọi `GET /api/admin/system/tasks/summary`. Lần tự kiểm tra đầu tiên sau 0,5 giây. Khoảng chờ tiếp theo tăng từ 5 giây lên tối đa 60 giây. Khi kết nối lại, tab hủy HTTP đang chờ và đăng ký lại. Khi ẩn tab hoặc rời Admin, trình duyệt dừng kiểm tra.

Để xác minh, lọc `/system/tasks/summary` trong Network khi tải Admin, mở bảng tác vụ và làm mới. Bộ lọc phải trống khi socket hoạt động. Các API danh sách và chi tiết vẫn dùng HTTP. Trong môi trường thử nghiệm, ngắt riêng socket, thay đổi số tác vụ đang chạy rồi nối lại. Kiểm tra hai bộ đếm cùng cập nhật và yêu cầu HTTP dự phòng dừng.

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

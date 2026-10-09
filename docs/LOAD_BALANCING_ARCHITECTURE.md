# Kiến trúc QuangIT hỗ trợ Load Balancing

## Thực thi R8 LB-A — core 1.48.0

Profile cùng VPS và controller đã triển khai: [LB_A_ROLLING_DEPLOYMENT.md](LB_A_ROLLING_DEPLOYMENT.md). HTTP/socket admission theo exact release, addon readiness, shared media/state, drain và immutable rolling/rollback có kiểm staging riêng. Production vẫn một node. Topology multi-VPS/HA bên dưới là mục tiêu LB-B/LB-C, chưa triển khai/chứng nhận; shared flags không chứng minh storage xuyên host.


> Quyết định theo yêu cầu của Quang ngày 2026-10-08.
> Baseline đối chiếu: `077d9ed58efe16ccd88519c3c1b16b159149219b`, core 1.38.1.
> Phần mục tiêu bên dưới là baseline; LB-A staging có triển khai ở mục hiện tại, production chưa scale.

## Mục tiêu và phạm vi

Giữ một codebase Node.js/Express và router/service tập trung, triển khai cùng release thành nhiều app instance sau reverse proxy. MongoDB là source of truth; Redis phục vụ cache, realtime và quota dùng chung. Không cần tách microservices để đạt mục tiêu này.

Ứng dụng phải trả kết quả nghiệp vụ nhất quán dù HTTP request tiếp theo tới node khác. Sticky connection cho Socket.IO không được dùng để che việc auth/config/file chỉ hoạt động trên một node.

## Topology mục tiêu

```mermaid
flowchart TD
    LB["Nginx / Load balancer"]
    A["QuangIT instance A"]
    B["QuangIT instance B"]
    DB["MongoDB dùng chung"]
    R["Redis dùng chung"]
    S["Storage dùng chung"]
    LB --> A
    LB --> B
    A --> DB
    B --> DB
    A --> R
    B --> R
    A --> S
    B --> S
```

Backend ports chỉ ở private network/loopback; domain HTTPS, APP_URL và cookie scope thống nhất. JWT_SECRET, TOTP_ENCRYPTION_KEY và khóa giải mã cần giống nhau giữa các node; không in/commit giá trị thật.

## Các boundary bắt buộc

| Thành phần | Quyết định | Điều kiện kiểm chứng |
| --- | --- | --- |
| HTTP/auth/session | AuthSession/quyền bền vững trong Mongo; invalidate qua realtime bridge; không JWT localStorage | Login tại A rồi dùng API tại B; logout/session replace/permission revoke có hiệu lực cả hai |
| Socket.IO | Giữ bridge P1 và transport hiện tại; sticky routing cho polling + WebSocket upgrade | Polling/upgrade/rooms/reconnect qua proxy trên hai node, không unknown-session 400 |
| Cache/config/quota | Redis/namespace dùng chung; local cache chỉ là bản có thể tái tạo | Config/permission update không stale giữa node; quota không nhân theo số node; Redis lỗi có semantics rõ |
| CoreJob/SystemTask | Lease/owner/fencing/heartbeat, idempotency theo side effect | Restart B không lấy job của A còn sống; reclaim chỉ khi lease hết hạn |
| Cron/addon timers | Cron core có lease foundation; addon timers/singleton job cần ownership chung | Hook/timer khởi tạo trên hai node không gửi hai email hoặc gọi hai external jobs ngoài ý muốn |
| Migration | Một runner giữ distributed lease; schema compatibility check ở app | Hai node startup chỉ một runner migration; interrupted migration có recovery |
| Media/private files | Same-host dùng volume chung; multi-host cần shared storage hoặc object storage integration theo resource | Upload A đọc B; password/expiry/owner vẫn được kiểm; mất node không mất dữ liệu đã xác nhận |
| Addon packages/data | Package theo digest bất biến, distribution/activation trên từng node; mutable data dùng DB/shared storage | Install/update/disable/quarantine/rollback ở A được reconcile tại B; node thiếu package chưa nhận addon traffic |
| Custom CSS/JS/layout | DB và asset facade thống nhất, invalidation dùng chung | Publish tại A hiển thị đúng B, draft không tự xuất bản |
| Backup/restore/update | Coordinator/lease cho operation; restore cần write gate toàn cluster và drain background work | Không node nào ghi DB/runtime trong cửa sổ restore; rolling update không tự apply migration nhiều lần |
| Observability/release | instance ID + release SHA, per-node readiness và aggregated metrics/evidence | Không ghi đè SLO bucket; xác nhận SHA và smoke của tất cả target node |

S3 media driver hiện tại không tự giải quyết addon packages, addon-data, private files và backup trên nhiều máy. Phải kiểm resource coverage trước khi đổi topology; không copy bằng cron định kỳ rồi gọi đó là nhất quán.

## Socket.IO và proxy

Server hiện khởi tạo Socket.IO không giới hạn transport chỉ WebSocket. Vì vậy thiết kế ban đầu giữ polling fallback và session affinity. Redis bridge relay event không thay thế affinity của Engine.IO session.

- HTTP API có thể phân tải độc lập; `/socket.io/` cần affinity tương thích handshake/polling/upgrade.
- Dùng Nginx đang có trên aaPanel ở bước đầu. IP hash/consistent hash là phương án OSS đơn giản; cần lấy IP từ proxy tin cậy, không tin header client tùy ý. NAT/IP thay đổi có thể làm phân phối lệch hoặc reconnect.
- Nếu cần affinity cookie tốt hơn, chọn một proxy có hỗ trợ đúng yêu cầu sau khi thử staging; không giả định Nginx OSS có mọi chức năng của Nginx Plus.
- Có thể chọn WebSocket-only sau này nếu test mạng/mobile đáp ứng; không tắt polling tự động chỉ để tránh cấu hình sticky.
- Upgrade headers, timeout lớn hơn heartbeat interval + timeout, body limits và forwarding headers phải được kiểm tra.
- `app.set("trust proxy", 1)` hiện hợp với một proxy layer; topology thêm lớp phải rà lại trusted proxy chain để IP/rate-limit/cookie HTTPS đúng.

## Health, failover và rollout

Readiness phải thể hiện node đủ điều kiện phục vụ request và addon/version tương ứng. Khi drain, loại node khỏi upstream trước, dừng claim background job, xử lý in-flight có deadline; socket có thể reconnect và đồng bộ lại. Không hứa mọi kết nối tồn tại xuyên restart.

Nginx OSS có passive upstream failure handling; Docker health status không tự loại upstream, và không phải cấu hình nào cũng có active probe readiness. R8 phải triển khai cơ chế routing/removal kiểm chứng được, không chỉ thêm một endpoint.

Không retry tự động POST/payment/external mutation có kết quả chưa rõ. Side effect cần idempotency và trạng thái ambiguous. Rolling release dùng schema backward-compatible, xác nhận từng node; source update và mutable addon update có quy trình riêng.

## Triển khai tăng dần

### LB-A — Hai instance trên một VPS

- Hoàn tất prerequisite R0/R1 và các boundary cluster liên quan.
- Compose/proxy profile cho hai node; tránh conflict `127.0.0.1:3000:3000`. Có thể dùng hai service explicit và hai private ports ở staging trước khi tổng quát hóa replica discovery.
- Dùng cùng Mongo/Redis và cùng named volumes trên host.
- Proxy phân tải, Socket.IO affinity, per-node readiness/drain và test các luồng bảng trên.
- Đo RAM/CPU/DB pool trước; thêm instance không tự làm một VPS có thêm tài nguyên.
- Mục tiêu: scale app process và deploy từng node. Host/LB/Mongo/Redis/storage vẫn là điểm lỗi chung.

### LB-B — Nhiều VPS

- Mongo/Redis endpoint private dùng chung; kết nối/cert/key quản lý thống nhất.
- Storage/package distribution và addon activation across-host hoàn tất trước nhận traffic.
- Deploy exact artifact/SHA từng node; compatibility/readiness gate; rollback có kiểm chứng.
- Test mất một app host, Redis outage, stale node, storage outage, update addon và reconnect.
- Không coi Docker named volume là shared volume giữa VPS.

### LB-C — High Availability hạ tầng

Chỉ lập sizing và triển khai theo nhu cầu sau: dự phòng load balancer, MongoDB replica set, Redis failover, storage/offsite, networking và key escrow. Scale app và HA toàn hệ thống là hai milestone khác nhau; một Mongo/Redis đơn lẻ vẫn là điểm lỗi chung.

## Tiêu chí chấp nhận trước production nhiều instance

- API/auth/quyền hoạt động khi request luân phiên qua A/B.
- Socket.IO polling + upgrade + reconnect qua LB PASS; events đúng account/permission, không duplicate listener.
- Queue/task/migration/cron/addon timer ownership có regression đa process.
- Upload/custom asset/addon lifecycle đọc nhất quán trên mọi node.
- Drain/restart/mất một app node: HTTP sang node còn lại; socket reconnect/resync, không mất side effect đã ghi bền vững.
- Rate limit chung, SLO theo node/cluster, release evidence đúng SHA; node sai version/thiếu addon không được coi ready.
- Có rollback single-instance và kiểm tài nguyên; chưa có bằng chứng thì không ghi load-balancing-ready.
- Rollout production chỉ sau prerequisite/test; không scale app hiện tại chỉ bằng `docker compose --scale app=2`.

## Tài liệu chính thức tham khảo

- Socket.IO multiple nodes: https://socket.io/docs/v4/using-multiple-nodes/
- Socket.IO Redis adapter (tham khảo semantics; QuangIT hiện dùng bridge P1 riêng): https://socket.io/docs/v4/redis-adapter/
- Nginx load balancing: https://nginx.org/en/docs/http/load_balancing.html
- Nginx WebSocket proxying: https://nginx.org/en/docs/http/websocket.html

Roadmap triển khai nằm trong [ROADMAP.md](ROADMAP.md). R0/R1/R2 và R4 foundation đã triển khai; R3 full DR còn BLOCKED. Tiếp theo là R5; R8 là bước rollout load balancer sau prerequisite. R4 chỉ giám sát expected count, không thay membership/routing readiness gate của R8.

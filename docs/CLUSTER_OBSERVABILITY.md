# Cluster Observability & Resilience — R4

Core 1.44.0, 2026-10-08. Dùng lại SLO/Capacity, realtime/cache bridge, Incident và Event Bus. Không scale production hoặc triển khai load balancer trong R4.

## Xem trong Dashboard

Hệ thống → SLO / Hiệu năng / Dung lượng. Bảng node hiển thị heartbeat, version/SHA, RPS, socket, RSS và trạng thái Redis. Nội dung giao diện dùng App.t, chỉnh được tại Quản lý ngôn ngữ. API tải đầu, nút Refresh và reconnect; cập nhật định kỳ qua kết nối Socket.IO chung, không AJAX polling.

## Ý nghĩa số liệu

- Instance ID là UUID của process, không phải hostname; label chỉ giúp nhận diện. Restart tạo instance mới, node cũ stale sau 150 giây.
- Node ghi heartbeat vào Mongo mỗi 60 giây, hoặc tối đa mỗi 5 giây khi có người xem. Snapshot cluster đọc tối đa 64 node + một dấu hiệu vượt giới hạn; vượt giới hạn báo degraded, không gọi tổng là hoàn chỉnh.
- Node stale/future không tham gia tổng. Node stale được giữ để xem trong tối đa 24 giờ; TTL xóa bất đồng bộ.
- RPS chỉ gồm nhóm auth/admin API/public đang theo dõi, không phải toàn bộ request/static/API khác. Counter lưu bucket 10 giây; RPS dùng sáu bucket gần nhất chia 60, window SLO 90 bucket (biên lệch tối đa 10 giây). Không mất counter khi vượt giới hạn 5.000 raw samples cũ.
- p50/p95/p99 được tính từ tổng histogram của các node, không cộng hoặc trung bình các p95. Bin cố định 1–120.000 ms; kết quả là upper bound của bin, có thể bảo thủ hơn giá trị thật. Overflow >120.000 ms hiện latency UNKNOWN và breach nếu percentile vào bin overflow.
- Socket là tổng kết nối transport, không phải số người duy nhất. RSS/heap, CPU process (100% = một CPU core) và event-loop là mức lớn nhất mỗi node để so ngưỡng; không coi maximum p95 là percentile toàn cluster.
- Backlog/running/oldest job và webhook đọc Mongo dùng chung một lần trong snapshot, không cộng giá trị lặp của từng node.
- Mỗi node ghi lịch sử riêng vào ClusterCapacitySample theo instance + bucket 5 phút, TTL 30 ngày. Lịch sử tổng SloCapacitySample cũ được giữ; coordinator Mongo duy nhất ghi bucket tổng và đánh giá alert.
- Coordinator dùng lease 120 giây, state streak/cooldown lưu chung để failover không reset alert. Incident fingerprint hiện có dedupe; Event Bus chỉ emit khi đủ streak/cooldown. Không hứa exactly-once khi process chết giữa capture và lưu state.
- Node thiếu theo expected count, Redis fallback/resync chưa xong và release drift đều degraded. Không lấy node stale để thay node đang hoạt động.

## Cấu hình

Compose chuyển hai biến từ .env:
```env
CLUSTER_EXPECTED_NODES=1
CLUSTER_NODE_LABEL=
```
Expected là số app process cần hoạt động (1..64), mặc định 1. Khi R8 triển khai hai node, đặt 2 trên cả hai; label có thể là app-a/app-b, không chứa bí mật. Restart/recreate app để nhận biến. Expected count chỉ phát hiện thiếu số lượng; không chứng minh đúng danh sách upstream/readiness. R8 vẫn phải kiểm membership/routing và release của từng target. Không tự đổi giá trị production lên 2 trong R4.

## Redis outage và đồng bộ lại

Realtime bridge giữ một cặp Redis clients; không tạo client mới mỗi ping khi đang reconnect. Trạng thái degraded/fallback và resync pending/running/failed/ready hiện trong metadata. Khi subscriber phục hồi, server:
1. Xóa L1 và nạp lại rebuilder theo thứ tự từ nguồn bền vững, không broadcast vòng invalidation.
2. Đối chiếu token/session/account hiện có trong Mongo, cập nhật user/quyền; session bị thu hồi/khóa nhận logout, watcher mất quyền bị gỡ, phiên SSH đóng.
3. Loại replica presence cũ, chỉ phát presence của socket local còn sống; yêu cầu peer gửi snapshot local. Peer không re-export replica của node khác.

Resync lỗi hạ tầng giữ failed và retry tối đa mỗi 5 giây; lỗi auth đã xác nhận thu hồi phiên. Pub/Sub không có replay: event transient trong outage có thể mất. Socket cũ có thể giữ snapshot quyền trong thời gian Redis ngắt; không tuyên bố thu hồi tức thì trong outage. API vẫn kiểm session/quyền theo boundary hiện có. R4 xác nhận đối chiếu sau reconnect, không thay thế durable event delivery hay HA Redis. Presence có giới hạn 2.000 entries trong sync; TTL hiện có vẫn áp dụng.

## Kiểm chứng và giới hạn

Unit kiểm phân phối tải lệch, shared backlog, stale/future, overflow và release drift. Integration dùng hai Node process, Mongo/Redis dùng riêng: lịch sử cùng bucket không ghi đè; proxy TCP cắt đường tới Redis của một node, thay quyền và thu hồi session trong Mongo khi event bị bỏ lỡ, rồi xác nhận resync khi kết nối tự phục hồi. Guest HTTP profile trên runner/fixture dùng 20 request tại A và 5 request tại B; in capacity report gồm histogram latency, CPU/RSS, backlog và count từng node. Không burst/load-test production.

Dùng lại scripts/load-test.js với các profile guest/login/webhook/share trên staging/runner. Các assertion phân phối không phải capacity sizing của VPS: chưa có benchmark chịu tải hay bằng chứng multi-VPS/HA. R8 vẫn BLOCKED bởi prerequisite còn lại; R3 offsite/escrow/clean-host vẫn BLOCKED.

### Capacity report từ fixture local (2026-10-08)

Hai process trong môi trường Node 22/Mongo 8/Redis 8 riêng; 20 guest HTTP requests tại A, 5 tại B: cluster nhận 25, histogram p50 ≤1 ms, p95/p99 ≤5 ms. RSS A/B 111/107 MB; CPU process 36,9%/68,7% trong cửa sổ startup ngắn; shared backlog = 1. Auth distribution lệch 100 mẫu 10 ms tại A và 1 mẫu 3.000 ms tại B cho cluster p95 ≤10 ms (không cộng hai p95). Hai lịch sử cùng bucket tồn tại độc lập; lease coordinator chỉ một owner, takeover giữ streak. Đây là functional/capacity semantics evidence, không phải mức tải tối đa của VPS hoặc production sizing.

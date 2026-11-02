# Roadmap Admin Operations — AD1–AD6

Ngày chọn kế hoạch: 01/11/2026 (Asia/Ho_Chi_Minh). Trạng thái: **AD1–AD6 v1 đã triển khai trên worktree; đang hoàn tất nghiệm thu/release 1.68.0**.

Chủ dự án sau đó yêu cầu triển khai AD1–AD6 cùng một đợt và bổ sung Studio Giao diện/CKEditor. Yêu cầu mới thay phạm vi docs-only ban đầu. Runbook thực tế: [ADMIN_OPERATIONS.md](ADMIN_OPERATIONS.md), [LAYOUT_STUDIO_PRO.md](LAYOUT_STUDIO_PRO.md). Giữ Recovery/PITR BLOCKED và R8/HA PAUSED.

Đã có bằng chứng local HTTP/socket/Mongo/Redis; hai host thực qua SSH pinned; ma trận browser AD và Studio mỗi phần12 trường hợp. Staging đã ready đúng SHA, kiểm owner/internal network/read-only/resource limits và tự dọn hết TTL;110 receipt cũ không chặn reaper. Các bài cleanup thật xác nhận protected image/consumer mới, lease, expiry và replay. CI/head/runtime cuối thuộc PR phát hành; chưa gắn deployed khi gate chưa qua.

Phạm vi v1 có coverage rõ: attribution là đường dẫn cố định/volume inventory với estimate chồng lấn, chưa tự quy mọi byte về owner; deploy/staging dùng lease mới, các engine backup/Docker cũ giữ preflight riêng; fingerprint config/addon/migration có ở app hiện tại, node khác chưa cấu hình hiện not_configured. Không biến unknown thành kết luận đã đồng bộ hoặc phục hồi đầy đủ.

## 1. Quyết định sau so sánh

Chọn một trang **Tổng quan vận hành realtime** làm mặc định Admin, dẫn đến các công cụ hiện có. Giữ Analytics riêng, có thể thu gọn khối người dùng/truy cập/kinh doanh ở trang chủ. Giữ cấu trúc điều hướng nhóm của 1.66–1.67; không biến sáu vùng của bản mẫu thành sáu tab cấp cao mới.

| Điểm so sánh | Quyết định chọn | Lý do |
| --- | --- | --- |
| Dashboard thống nhất và tái dùng collector | Giữ từ cả hai đề xuất; thực hiện AD1 trước | Có Health, SLO, API, Cache, Tasks và BFF để kết nối, không cần đợi toàn bộ công cụ mới |
| AD2 gộp host collector với Redis so với Capacity Center riêng | Tách **AD2 Capacity Center**, **AD3 Redis Inspector** | Dung lượng là hạn chế build/release gần nhất; hai phần có dữ liệu, quyền và nghiệm thu khác nhau |
| Cảnh báo/lịch sử để cuối roadmap | Cảnh báo cơ bản, freshness và ngân sách dữ liệu có từ AD1; mở rộng qua từng giai đoạn | Trang đầu phải phản ánh lỗi và dữ liệu cũ đúng ngay từ đầu; không tạo lịch sử tăng vô hạn |
| Git/staging và Browser Storage gộp chung | Tách **AD5 Git/staging**, **AD6 Browser Storage** | Staging cần tài nguyên/khóa phát hành; storage trình duyệt có phạm vi thiết bị riêng |
| Backup, PITR và HA/failover | Hiển thị bằng chứng hiện có ở AD1; diễn tập/thiết kế phục hồi ở AD4; PITR và backup nhất quán nhiều node là phụ thuộc riêng | Có backup không đồng nghĩa đã phục hồi toàn dịch vụ hoặc đã có HA |
| Nhiều dashboard/backend song song | Mở rộng màn hình, service và BFF hiện có | Giữ cách viết tối giản, dễ debug; không bắt buộc cài thêm monitoring stack trên VPS nhỏ |

**Thứ tự ưu tiên mới cho nhánh Admin Operations: AD1 → AD2 → AD3 → AD4 → AD5 → AD6.**
Đây là thứ tự cho công việc mới trong phạm vi này; không đánh dấu DONE các gate cũ chưa có bằng chứng. Roadmap Android/Lead Scanner và trạng thái R8/HA PAUSED giữ nguyên.

## 2. Baseline và phạm vi đã có

Baseline source đã đối chiếu: repository issha-1/myapp, main **28ea0b1772d432fe172ebbb453d1ec1efcb29fc1**, phiên bản **1.67.1**. Phải đọc lại main, CI và runtime trước mỗi đợt triển khai; baseline này không đóng băng commit cho các giai đoạn sau.

| Khu vực | Foundation trong source | Khoảng trống cần nâng sâu |
| --- | --- | --- |
| Trang chủ | [Admin loader](../public/js/admin.js), [navigation](../public/js/admin-navigation.js), [BFF](../services/api4Bff.js) | Mặc định còn Analytics và summary Users/Admins/Cron/Backups; cần overview vận hành có partial failure |
| VPS/ứng dụng | [System Health](../services/systemHealth.js), [SLO](../services/sloCapacity.js), [cluster capacity](../services/clusterCapacity.js), [Docker inventory](../services/dockerInventory.js) | Host/container/process và multi-VPS cần nguồn đo/coverage riêng; không suy diễn inventory một host thành fleet coverage |
| API/Cache | [API Monitor](../services/apiMonitor.js), [CC4](../services/cacheMonitoring.js), [Redis driver](../services/cacheRedis.js) | CC4 có sampler và socket; history RAM theo process. Chưa là Redis server inspector hoặc lịch sử cache bền vững xuyên node |
| Database | [DB Health](../services/databaseHealth.js), [Advisor](../services/databaseAdvisor.js), [Workbench](../services/databaseWorkbench.js), [Governance](../services/databaseGovernance.js) | Đã có collection/index/operations/connections, Explain và lịch sử; cần slow-query/current operations, replica/oplog và bằng chứng phục hồi toàn dịch vụ |
| Mã nguồn | [Editor](../services/codeEditor.js), [publication](../services/codeEditorPublish.js), [tools](../services/codeEditorTools.js) | Đã có draft/history, diff/log, sandbox/terminal/debugger và PR/CI/release; cần branch/PR workspace, merge conflict, drift và staging có kiểm soát |
| Lưu trữ | [Storage](../services/storageManagement.js), [lifecycle](../services/storageLifecycle.js), [backup](../services/backup.js) | Cần capacity theo mount/volume/chủ sở hữu; inspector browser storage riêng |

Báo cáo được chủ dự án cung cấp ghi VPS1 còn khoảng **5,4 GiB**, sử dụng **81%**, lúc **20:25 ngày 01/11/2026 UTC+07 (13:25 UTC)**. Đây là snapshot lịch sử để giải thích ưu tiên AD2, không phải số liệu hiện tại hoặc ngân sách build đảm bảo. AD0 phải đo lại cả VPS1 và VPS2.

first_app.zip đã được dùng làm tài liệu phong cách: router tập trung, systemData và node-localstorage cũ. Bản hiện tại không có dependency node-localstorage; không tái tạo kho RSA/privateKey cũ như một phần AD6. Phải kiểm kê consumer thực tế nếu phát hiện dữ liệu localstorage cũ trên host.

## 3. Màn hình mặc định và chỉ số

Bố cục được chọn:

1. Toolbar: môi trường, VPS/node, khoảng thời gian, trạng thái realtime, version/SHA.
2. Cảnh báo cần xử lý: mức độ, dịch vụ, lần đầu/lần cuối, thời gian tồn tại và mở chi tiết.
3. Tám ô ưu tiên: CPU, RAM khả dụng, disk trống GB/%, RPS, API p95, lỗi 5xx, backlog/tuổi job và backup đã xác minh.
4. Service strip: app, Nginx, MongoDB, Redis, worker, SMTP/storage; mỗi dịch vụ có nguồn và freshness riêng.
5. Biểu đồ API (lưu lượng/độ trễ/lỗi) và tài nguyên VPS, có mốc release.
6. Database/cache; queue/webhook/email; sự cố/tác vụ; deploy/thay đổi gần đây.
7. Người dùng/truy cập/kinh doanh có thể thu gọn. Mỗi thẻ dẫn tới màn hình chi tiết đã có.

Không hiển thị toàn bộ chỉ số sâu cùng lúc. Các nhóm sau thuộc trang chuyên môn hoặc drill-down:

| Nhóm | Chỉ số cần có | Nguồn/điều kiện |
| --- | --- | --- |
| Host/container/process | CPU và load chuẩn hóa theo vCPU, MemAvailable, swap, disk bytes/%, inode, I/O/network; cgroup memory limit, OOM/restarts; Node RSS/heap và event-loop delay | Tái dùng Health/SLO; host metrics và metadata cgroup/mount đầy đủ ở AD2. Dữ liệu chưa đo hiện unavailable |
| API | RPS, in-flight, p50/p95/p99, 5xx, 429, timeout, API chậm, BFF fallback/partial failure | API Monitor/SLO/Trace; ghi rõ window, sample count, lỗi/numerator/denominator |
| Redis/cache | Connected/fallback, latency/timeout, L1/L2 hit rate theo cửa sổ, refresh và lock contention; memory/maxmemory, eviction, blocked clients, persistence và replica | CC4 hiện có; Redis server metrics/inspector bổ sung AD3 |
| MongoDB | Ping/latency, connections/operations, data/index growth, slow-query shapes/current operations, replica lag/oplog window | DB Health/Advisor hiện có; AD4 bổ sung khả năng theo quyền/provider |
| Tác vụ | Queued/running/retry/failed, tuổi job chờ lâu nhất, worker heartbeat, webhook/email backlog | Các engine Jobs/Tasks/Cron/Webhook/Outbox giữ quyền và vòng đời riêng |
| Backup/release | Lần backup thành công, checksum verified, offsite verified, lần restore drill; GitHub/runtime SHA, CI/deploy, rollback compatibility | Tái dùng status/evidence hiện có; không gộp thành một nhãn backup OK duy nhất |
| Hạ tầng liên quan | TLS expiry, health endpoint, Nginx status, process/service/port | Collector có quyền giới hạn ở AD2; không đo bằng việc process app còn sống |

Ngữ nghĩa bắt buộc: socket connections không phải unique users; host CPU không phải process CPU; disk trống cần cả bytes và %; readiness không chứng nhận Nginx/worker/TLS/HA. Không lấy trung bình các p95 để ra p95 toàn hệ thống. Gộp histogram/count cùng cửa sổ hoặc báo không đủ dữ liệu. Tỷ lệ tổng tính từ tổng numerator/denominator cùng phạm vi; không lấy trung bình tỷ lệ từng node. Total active APIs, APIs đang có traffic và in-flight requests là ba khái niệm khác nhau.

## 4. Nền tảng áp dụng từ AD1

- Một bộ hợp đồng snapshot/update chung, kết nối collector/service tại điểm tập trung; tái dùng BFF Admin để giới hạn fan-out, mỗi section có deadline và partial failure. Không thêm backend nghiệp vụ trùng.
- Mỗi metric có unit, environment, host/node/instance ID, scope host/container/process/service, source, measuredAt, receivedAt, window/sample count và trạng thái available/stale/unavailable/not_configured/permission_denied phù hợp.
- Gán ID ổn định, sequence và instance boot ID; loại response/ACK cũ sau reconnect, đổi filter hoặc process restart. Cùng một host được nhiều app quan sát không bị cộng đếm hai lần.
- Socket.IO chung App.socket, auth/trusted-device/grant trên server và payload. HTTP tải đầu, thao tác và resync một lần sau reconnect/hiện lại; không thêm vòng browser polling dự phòng.
- Metric nhẹ lấy mẫu khoảng 5 giây ở server, dùng chung cho các viewer; metadata mount/directory/database nặng khoảng 1–5 phút hoặc theo yêu cầu có budget. Không SSH/SCAN/du/query toàn DB riêng cho từng viewer hay mỗi lần tick.
- Freshness theo chu kỳ từng nguồn, mặc định stale sau 3 chu kỳ bị lỡ. Hiển thị lần nhận cuối, khoảng trống biểu đồ và dữ liệu giữ lại; không đổi unknown thành 0 hoặc tiếp tục tô healthy khi mất collector.
- Update thẻ/đường biểu đồ/dòng thay đổi; sự kiện mới append/prepend có giới hạn, giữ focus, scroll và chi tiết đang mở. Filter/search/sort loại response cũ. History dùng server cursor/App.ui.remoteTable, một infinite owner, ngưỡng 80%; snapshot hữu hạn không giả làm full history.
- Metronic 8.2.1, ApexCharts, Nav/KTMenu/Drawer, lifecycle/cleanup, vi/en, sáng/tối, 320/390/1280. Không thêm button giả tab hoặc tự khởi tạo lại toàn bảng khi tick.
- Cảnh báo cơ bản từ AD1: nguồn/mức độ/ngưỡng/thời gian tồn tại; tái dùng incident/alert engine, dedupe, cooldown/hysteresis và grant. Alert acknowledgment/timeline đi theo engine hiện có. Email/Telegram chỉ mở rộng qua cấu hình/kênh được phép.
- AD1 tái dùng lịch sử SLO/DB và CC4 memory buffer hiện có. Không lưu raw response/body/key values vào metrics. History API tiếp tục tuân toggle ghi lịch sử hiện có, không tạo đường lưu thứ hai.
- Lịch sử metric mới phải có retention, byte/record budget và downsampling trước khi bật; Mongo TTL là retention, không phải hard byte cap. AD0 đo kích thước mẫu; AD2/AD3 chốt budget và hành vi khi hết dung lượng. Khi writer lỗi, overview realtime còn hoạt động và báo history degraded; không retry vô hạn hoặc phụ thuộc Redis để báo Redis down.
- Thao tác thay đổi tài nguyên đi qua quyền, recent-auth/CSRF/audit, preview/confirmation và cơ chế chống lặp phù hợp. Overview AD1 là read-only, chỉ liên kết tới công cụ hiện có.
- Test môi trường/volume/port riêng trên VPS2, không ghi fixture vào production. Ghi cả chi phí collector khi không có viewer và khi có nhiều viewer.

## 5. Các giai đoạn thực hiện

### AD0 — Preflight bắt buộc trong đợt AD1 và kiểm lại trước mỗi phase

- [x] Đối chiếu main/PR đang chạy/runtime SHA, CI và trạng thái feature hiện có; giữ EP/API/CC4 và các thay đổi song song.
- [x] Đo disk/RAM/inode của VPS1/VPS2, mount/container limits, volumes, runtime/rollback images và năng lực test/build; không lấy snapshot 5,4 GiB làm cam kết.
- [x] Lập manifest collector: nguồn, quyền, node coverage, freshness, window, sampling cost, dữ liệu nhạy cảm và link drill-down. Nguồn không có quyền không bị báo down.
- [x] Chốt budget history/collector và giới hạn fan-out từ số liệu thực; nguồn chưa có collector được gắn unavailable.
- [x] Ghi acceptance fixtures và rollback/feature flag của AD1. Không dọn dữ liệu hoặc triển khai HA trong preflight.

Điều kiện vào AD1: có baseline và manifest nguồn đo; đủ tài nguyên test/release theo deploy gate hiện có. Nếu thiếu host telemetry, vẫn làm overview nguồn hiện có và hiển thị rõ phần thiếu, không giả fleet metrics.

### AD1 — Tổng quan vận hành realtime (NEXT)

- [x] Route/renderer mặc định của Admin thành Tổng quan vận hành; giữ Analytics/deep links và bốn summary kinh doanh khi có quyền. Chỉ có grant hẹp vẫn vào được màn hình phù hợp.
- [x] Kết nối Health, SLO/cluster, API, CC4, Jobs/Tasks/Outbox, backup/release vào BFF/collector hiện có theo quyền. Không có quyền thì ẩn section; một nguồn timeout không làm trắng toàn trang.
- [x] Thực hiện bố cục và tám KPI ở mục 3, trạng thái service/coverage, cảnh báo cơ bản và drill-down. Nginx/TLS/host chưa có nguồn thì unavailable.
- [x] Hỗ trợ environment/node/window, bật/tạm dừng nhận cập nhật của view, lost connection/retry/resync, ordering/cleanup; không ảnh hưởng collector/recording toàn hệ thống khi một viewer tạm dừng.
- [x] Ghi hướng dẫn vi/en, chỉ rõ realtime và historical/unknown; không dùng status mock làm evidence thật.

Nghiệm thu AD1: fixture HTTP/socket/ACL/trusted-session; partial timeout, Redis/Mongo/host mất tín hiệu, reconnect và process restart; không poll, không duplicate collector/listener, giữ chi tiết/focus; p95/rate đúng phạm vi; browser vi/en × sáng/tối × 320/390/1280; Fast CI đúng head và runtime health/readiness sau release. Không chứng nhận two-VPS failover bằng fixture.

### AD2 — Capacity Center và quản lý VPS tập trung

- [x] Mở rộng host-agent/SSH bridge hiện có thành inventory VPS có role/tag/environment, identity ổn định, heartbeat và coverage rõ. Không cấp Docker socket/root shell tùy ý cho app.
- [x] Thu mount/disk/inode, process/service/port, network/I/O, cgroup limits, container OOM/restarts và TLS expiry; lệnh read-only giới hạn, deadline, rate/budget.
- [ ] Bản đồ dung lượng theo mount/volume/thư mục/owner; nhóm upload, addon data, DB/Redis, backup, images/rollback và build cache. Quét có budget và thể hiện coverage/estimate.
- [x] Ước tính tốc độ tăng/thời gian đầy ổ khi có đủ history; thiếu sample hiện insufficient_data. Giữ byte reserve cho production và forecast build từ peak thực đã đo + safety margin; reserve tối thiểu nếu chưa có lịch sử.
- [ ] Preflight trước build/deploy/staging; tính cả cleanup chưa thực hiện, build song song và chỗ tạo backup. Lease/reservation theo host để hai build không cùng tiêu phần trống đã hứa.
- [x] Cleanup preview liệt kê exact objects, estimated reclaim, protected consumers và lý do giữ; execute riêng có xác thực/audit, kiểm lại references/lease ngay trước xóa. Giữ volumes, uploads, DB/Redis, backup và runtime/rollback policy. Không global prune/git clean/volume prune như mặc định.
- [x] History host có retention/downsampling/budget đã đo, dùng cho forecast và Dashboard.

Nghiệm thu AD2: hai host có bằng chứng thực tế, thiếu quyền/offline, inode đầy, disk thấp, unknown mount, TLS và collector cost; reserve/build race, preview hết hạn, object có consumer mới, protected volumes và reclaim khác estimate. Không chạy cleanup production để test. AD2 không bật load balancing/HA.

### AD2-P — Thêm/Sửa/Chi tiết/Xóa VPS tự động (mở rộng theo yêu cầu 02/11/2026)

**IMPLEMENTED1.69.0, nghiệm thu cách ly PASS; CI/production theo PR phát hành**, tách với host telemetry/registration v1 đã có. [Đặc tả và checklist](VPS_LIFECYCLE_AUTOMATION.md). Đầu vào một lần là tên/IP/SSH/auth/root-or-sudo và role; hệ thống tự bootstrap dependencies/helper/key/network/runtime, build/deploy pinned release, cấu hình shared state/addon và proxy, verify/canary rồi nhận traffic. Sửa & Rebuild theo rolling/candidate; Chi tiết kiểm kết nối thực; Xóa drain → leave → exact cleanup/revoke, giữ consumer/data chung và cleanup_pending nếu offline.

- [x] AD2-P1: registry/CRUD/detail/test, credential bootstrap, durable lifecycle job/lease/CAS/audit và identity pinning.
- [x] AD2-P2: bootstrap/rebuild tự động trên OS/arch được nghiệm thu, capacity reservation, runtime/helper/tunnel profile và progress/retry/rollback.
- [x] AD2-P3: membership N VPS thay giới hạn controller A/B, shared storage/package/state integration, Socket.IO/job/migration semantics và real-node admission gates.
- [x] AD2-P4: edit/move/rebuild an toàn, drain/leave, data transfer/ownership manifest, managed cleanup/revocation và unreachable reconciliation.
- [x] AD2-P5: guides vi/en, Metronic/browser matrix, fresh-host/failure/real-two-VPS tests, exact-head CI và rollout/health/readiness/evidence.

Không yêu cầu người dùng chép key/helper/.env/Nginx sau form. Node không đạt được giữ ngoài traffic; không báo success từ API202, heartbeat hoặc app process đang chạy. Không tự triển khai feature hoặc thay topology production từ lần cập nhật roadmap; không đánh dấu HA/PITR hoàn tất. Phạm vi mặc định là gỡ QuangIT khỏi VPS đã có, hủy VM tại provider là integration explicit riêng.

### AD3 — Redis Inspector và hiệu năng cache

- [x] Read-only inspector trước: prefix/type/TTL và kích thước ước tính, cursor SCAN có giới hạn, dedupe keys; batch rỗng chưa đồng nghĩa kết thúc và key có thể đổi/mất trong lúc duyệt.
- [x] Redis server memory/maxmemory/policy, eviction, slow commands/blocked clients, persistence AOF/RDB, role/replication; tách hit rate Redis server, app L2 và từng L1 namespace.
- [x] Slowlog che đối số nhạy cảm trước emit/store; không bật MONITOR liên tục, không tự export toàn bộ key/value.
- [x] Xem/sửa/xóa key theo quyền/scope/type, giữ TTL hoặc đổi TTL có chủ đích; preview exact key, xác nhận, CAS chống ghi đè thay đổi đồng thời và audit đã che dữ liệu. Session/lock/lease được phân loại và kiểm soát riêng.
- [x] Tìm key lớn theo sampling/budget; ghi rõ estimate, không quét toàn Redis theo mỗi viewer. Không FLUSHALL/FLUSHDB hoặc wildcard delete mặc định.
- [x] History cache/Redis tập trung theo node/boot ID, delta reset khi restart, retention/budget; overview vẫn hoạt động khi Redis/history writer lỗi. Giữ tính đúng của SWR/invalidation/singleflight hiện có.

Nghiệm thu AD3: isolated Redis nhiều process, stale key/CAS/TTL race, protected key, ACL, half-open/recovery, deadline, slowlog redaction, failover signals nếu có. Không suy diễn replica status thành HA ứng dụng đã nghiệm thu.

### AD4 — Database Performance và bằng chứng phục hồi

- [x] Tái dùng DB Health/Workbench/Advisor/Governance; slow-query/current-operations theo query shape đã che literal, lịch sử latency/count/error, connection pool và top collection/index growth.
- [x] Replica lag/member state/oplog window theo quyền/capability; standalone, permission denied và unavailable là các trạng thái riêng. Không tự bật profiler production hoặc chạy executionStats/killOp trong collector nền.
- [ ] Theo dõi backup success/checksum/offsite/restore drill riêng; diễn tập restore trên môi trường cô lập và đo RPO/RTO toàn dịch vụ, gồm volumes/addon data/cấu hình/khóa cần thiết.
- [x] Thiết kế PITR: backup base + oplog/continuous archive + retention/offsite/encryption + khôi phục timestamp nhất quán + rollback/migration compatibility; ghi rõ các prerequisite còn thiếu.

Nghiệm thu AD4 Performance: isolated Mongo/real HTTP, ACL/redaction, slow/running operations, permission errors, collector overhead, query-shape history và replica metrics nếu topology hỗ trợ.
**PITR/backup nhất quán multi-node là hạng mục BLOCKED riêng** cho đến khi có thiết kế backup/drain phù hợp, hạ tầng và thử restore thật. AD4 performance có thể hoàn tất trong khi checklist phục hồi vẫn PENDING/BLOCKED; ghi trạng thái riêng, không gắn DONE cho toàn recovery. R8/HA vẫn PAUSED, không tự resume.

### AD5 — Git, source drift và staging theo nhánh

- [x] Branch/PR workspace tái dùng editor/publication: branch inventory, PR/CI state, Git–production–draft comparison, ba chiều base/ours/theirs và giải quyết conflict có revision/CAS.
- [ ] Ma trận GitHub desired SHA, runtime SHA mỗi node, addon digest, migration và config drift; cấu hình nhạy cảm chỉ so sánh fingerprint/presence đã chuẩn hóa, không công khai secret values.
- [x] Dependency inventory/CVE theo lockfile/tooling hiện có, ghi timestamp/nguồn scan; không chạy network scan cho từng viewer và không tự upgrade/bỏ pin.
- [x] Staging theo branch trên VPS2 qua sandbox/host worker có giới hạn: lease/TTL, capacity reservation AD2, DB/Redis/volume/port riêng, không mount writable data/credential production; teardown có owner.
- [x] Giữ draft → preview → explicit Push GitHub → exact-head CI → guarded merge → pipeline release. Conflict/staging không ghi trực tiếp source production; triển khai không bypass branch protection.
- [x] Timeline deploy/changes/error correlation và rollback compatibility/evidence trên Dashboard.

Nghiệm thu AD5: Git fixture ba chiều/CAS/rebase conflict, owner/grant, node drift/reconnect, isolated staging lifetime/resource limits, competing build reservations, CI/deploy replay. Không tạo staging public/production mutation chỉ để nghiệm thu.

### AD6 — Browser Storage Inspector

- [x] Gộp trong nhóm Dữ liệu/Lưu trữ của Admin, phạm vi origin/profile/trình duyệt hiện tại; localStorage/sessionStorage key/JSON, dung lượng ước tính và sửa/xóa chọn lọc.
- [x] IndexedDB, Cache Storage, service-worker registration/version/controller có capability detection, paging/budget, JSON/schema validation, preview/confirmation và xử lý quota/permission/unavailable.
- [x] Backup/export tối thiểu các mục người dùng chủ động chọn; che thông tin nhạy cảm, không tự thu token/value hoặc JWT về server. Phân biệt origin storage estimate với riêng byte localStorage.
- [x] Migration/schema version và cache invalidation theo version khi client kết nối lại; bảo toàn lựa chọn giao diện và draft. Unregister service worker/clear cache có mô tả ảnh hưởng offline và xác nhận riêng.
- [x] Chẩn đoán thiết bị khác chỉ khi thiết bị chủ động opt-in, metadata được phép, mục đích/thời hạn rõ; backend không thể trực tiếp đọc/xóa storage của mọi thiết bị.
- [x] Có thể cần tách origin browser của Admin với origin ứng dụng; chỉ thao tác trong origin thực sự đang được kiểm tra, không giả toàn site/domain access.

Nghiệm thu AD6: fixtures origin/profile riêng, vi/en/themes/mobile, malformed JSON, concurrent storage events, IDB version-change/blocked, quota denied, Cache/SW absence, selective delete/cancel và bảo toàn draft/theme; không đụng browser data thật để test.

## 6. Gate chung và cập nhật tiến độ

1. Đợt này chủ dự án đã giao toàn bộ AD1–AD6 và Studio; triển khai trên worktree VPS2 riêng từ main202f516. Các phase vẫn giữ gate/evidence riêng, không tự đóng phần phục hồi/hạ tầng chưa có bằng chứng.
2. Mỗi phase có test liên quan và Fast CI trên head mới nhất; guide vi/en cho thay đổi System/Advanced và check-admin-guides; không coi workflow skipped/local fixture là CI/runtime PASS.
3. Full CI chỉ khi chủ repository yêu cầu rõ, theo AGENTS.md và CI_POLICY.md. Phiên bản/dependency/workflow mới thuộc thay đổi tính năng1.68.0, không phải thao tác lưu kế hoạch ban đầu.
4. Release thực tế đi qua pipeline, health/readiness/runtime SHA, smoke và rollback hiện có; ghi bằng chứng đúng SHA. Docs-only update không là chứng nhận UI, collector, provider, restore hoặc HA.
5. Mỗi phase cập nhật ROADMAP.md, PROJECT_STATUS.md và tài liệu vận hành/CHANGELOG khi có thay đổi hành vi. Giữ AD0/AD1… checklist chưa tick cho tới khi có evidence.
6. Completion phải ghi source/PR/head CI, browser/integration evidence và runtime nếu đã release; phần bị BLOCKED ghi prerequisite riêng, không tính là hoàn tất.

## 7. Checklist tổng

| Mục | Trạng thái sau lần lưu kế hoạch | Phụ thuộc |
| --- | --- | --- |
| AD0 baseline/budget/source manifest | Local PASS | Main/runtime/resource checks mới |
| AD1 Tổng quan realtime | v1 IMPLEMENTED; release gates pending | AD0 và collector hiện có; unknown cho nguồn chưa có |
| AD2 Capacity Center | v1 IMPLEMENTED; coverage theo runbook | AD1; host bridge, ngân sách và build policy |
| AD3 Redis Inspector | v1 IMPLEMENTED; release gates pending | AD1–AD2; Redis ACL và history budget |
| AD4 Database Performance | v1 IMPLEMENTED; release gates pending | AD1–AD2; Mongo capability và nguồn query telemetry |
| AD4 Recovery/PITR | PENDING / BLOCKED theo prerequisite | Backup design, hạ tầng, restore drill thật; R8 chưa resume |
| AD5 Git/staging | v1 IMPLEMENTED; release gates pending | AD1–AD2; capacity isolation và publication worker |
| AD6 Browser Storage | v1 IMPLEMENTED; release gates pending | App lifecycle/role và browser capability; triển khai sau AD5 theo ưu tiên vận hành |

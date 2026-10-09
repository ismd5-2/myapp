# R8 LB-A: hai node trên cùng VPS và rolling deployment

Core 1.48.0 cung cấp profile riêng và controller host; production hiện vẫn một node. LB-A không phải multi-VPS hoặc HA. Mongo, Redis, media và Nginx trên cùng host vẫn là điểm lỗi chung. R3 full DR còn BLOCKED; LB-B/LB-C chưa triển khai. Full CI chỉ theo yêu cầu rõ của chủ repository.

## Admission và drain

Controller chỉ đưa node vào upstream khi HTTP ready trả 200, identity known, SHA/core version đúng manifest, migrations tương thích, addon ready và node serving. Readiness addon được cache từ reconcile 5 giây, stale sau 15 giây. Docker healthy đơn lẻ không đủ. Health/ready là API công khai; drain chỉ qua SIGUSR2 tại host.

Nginx HTTP phân phối giữa hai node; /socket.io/ dùng ip_hash vì Engine.IO polling và upgrade cần cùng node. Redis truyền sự kiện riêng; Mongo quản lý session/quyền. IP affinity có thể lệch tải khi nhiều người dùng chung NAT; thay đổi membership không giữ session Engine.IO đã nằm trên node lỗi. Client phải reconnect; không hứa replay Pub/Sub.

Controller giữ slot down của node trong cả hai upstream, tắt proxy_next_upstream để không tự gửi lại mutation POST. Nó kiểm cấu hình, reload, xác nhận revision qua UNIX socket riêng và chờ worker cũ đóng listening sockets qua /proc trước khi drain. Accepted HTTP/socket cũ có thể đang chạy. SIGUSR2 chặn HTTP mới, ngừng nhận job/cron/timer mới và đóng transport Socket.IO để client reconnect. Job đang chạy giữ lease đến shutdown; shutdown hiện có deadline 10 giây và compose stop_grace_period 20 giây. Drain không thể bật lại tiến trình tại chỗ: phải recreate.

Controller watch probe mỗi 2 giây, timeout mỗi node 2 giây; không hứa failover tức thì. Khi không có node hợp lệ, proxy trả 503. Readiness/probe transient cũng có thể gây 503; không coi 503 là zero downtime. Replace giữ controller lock tới tối đa 120 giây cho node mới và thêm tối đa 120 giây để phục hồi: watch tạm chờ lock trong khoảng này, peer vẫn phục vụ theo cấu hình hiện tại. Chỉ rollback artifact khi schema/data còn tương thích; gate migrations có thể giữ artifact cũ ngoài upstream.

## Profile staging riêng

Dùng deploy/compose.lb-a.yml độc lập, không merge với docker-compose.yml production. Project, Mongo app_lb_a, Redis prefix lb-a, volumes và cổng loopback riêng. Không dùng project quangitpro, production .env, production volume hoặc khóa thật trong test. Không chạy build/test nặng đồng thời trên VPS khoảng 2 GB RAM.

Env file mode 600 do operator tạo, ví dụ cấu trúc:

```dotenv
APP_NAME=R8 Staging
APP_URL=http://127.0.0.1:13000
JWT_SECRET=<random-staging-secret-at-least-32-characters>
TOTP_ENCRYPTION_KEY=<random-64-hex-staging-key>
LB_IMAGE_A=sha256:<immutable-image-id>
LB_IMAGE_B=sha256:<immutable-image-id>
LB_PORT_A=13001
LB_PORT_B=13002
LB_APP_MEMORY=192m
LB_NODE_OPTIONS=--max-old-space-size=96
LB_SUBNET=172.30.88.0/24
TRUST_PROXY=172.30.88.1/32
```

Các giá trị memory nhỏ trên chỉ cho kiểm thử nhẹ, không phải sizing production. Mặc định profile app 384m, Mongo 320m/WiredTiger .25 GB, Redis 64m/maxmemory 32 MB noeviction; phải đo capacity trước nhận tải. Nếu subnet khác, đổi TRUST_PROXY đúng IP gateway host của network Docker. Không đặt trust tất cả IP.

Profile mount chung media, custom, addon mutable state, locales/runtime và backups trên cùng host, nên shared flags là xác nhận topology thực này. Không suy ra shared filesystem xuyên VPS từ flags. R7 generation dưới public/uploads được giữ trong media volume.

```bash
docker compose --project-name quangit-r8-stage --env-file /tmp/r8-stage.env \
  -f /tmp/quangit-r8/deploy/compose.lb-a.yml --profile lb-a up -d
```

permissions service chạy một lần để chown các volume mới; app chạy user node, command trực tiếp node server.js dưới init/Tini để SIGUSR2 tới Node.

## Manifest và controller

Host cần Linux /proc đọc được, PHP CLI, curl, Docker Compose v2 và Nginx có realip/WebSocket. State directory riêng mode 700; manifest/env không lưu Git. Manifest bắt buộc đúng thứ tự a/b và immutable local image ID hoặc repository@sha256 digest:

```json
{
  "environment": "staging",
  "project": "quangit-r8-stage",
  "stateDir": "/tmp/r8-lb-state",
  "composeFile": "/tmp/quangit-r8/deploy/compose.lb-a.yml",
  "envFile": "/tmp/r8-stage.env",
  "nginx": "/www/server/nginx/sbin/nginx",
  "port": 13000,
  "nodes": {
    "a": {"port": 13001, "image": "sha256:<64-hex-image-id>", "sha": "<40-hex-Git-SHA>", "version": "1.48.0", "excluded": false},
    "b": {"port": 13002, "image": "sha256:<64-hex-image-id>", "sha": "<40-hex-Git-SHA>", "version": "1.48.0", "excluded": false}
  }
}
```

```bash
php scripts/lb-a.php /tmp/r8-lb.json start
php scripts/lb-a.php /tmp/r8-lb.json watch
php scripts/lb-a.php /tmp/r8-lb.json status
php scripts/lb-a.php /tmp/r8-lb.json sync
php scripts/lb-a.php /tmp/r8-lb.json drain a
php scripts/lb-a.php /tmp/r8-lb.json replace a sha256:<image-id> <Git-SHA> 1.48.0
php scripts/lb-a.php /tmp/r8-lb.json replace b sha256:<image-id> <Git-SHA> 1.48.0
php scripts/lb-a.php /tmp/r8-lb.json rollback a
php scripts/lb-a.php /tmp/r8-lb.json rollback b
```

Replace yêu cầu healthy peer, kiểm baked RELEASE_SHA của image, loại node trước khi recreate, chỉ include khi readiness/SHA/core/addon đúng. Thất bại tự recreate previous artifact và chỉ include nếu nó ready. previous lưu một bước, rollback tiếp sẽ đổi artifact hiện tại thành previous mới. Image label/env không chứng minh source provenance: operator phải build từ checkout sạch của Git SHA đã qua CI, lưu immutable image ID/digest và evidence build. environment=production yêu cầu verify-release-ci.php PASS cho exact SHA trước replace; staging không bypass được CI production bằng việc đổi tên project.

Để chạy lâu dài, quản lý riêng Nginx master và watch bằng supervisor/systemd của host, Restart=on-failure cho watch, log rotation và alert status.json/ready HTTP. Controller không tự phục hồi Nginx master bị chết. Start chỉ khi instance riêng đã dừng. Không dùng reload/quit Nginx aaPanel chung; mỗi lệnh controller chỉ tác động prefix/config/pid của stateDir này. Dừng watch trước stop:

```bash
php scripts/lb-a.php /tmp/r8-lb.json stop
docker compose --project-name quangit-r8-stage --env-file /tmp/r8-stage.env \
  -f deploy/compose.lb-a.yml --profile lb-a down -v
```

Down -v chỉ dùng cho project staging disposable đã kiểm rõ. Production phải giữ volume. Không prune toàn bộ Docker hoặc xóa p4-ci-redis.

## TLS edge

deploy/nginx.lb-a.https.example là location mẫu cho vhost HTTPS đã cấp cert, chưa tự cài vào production. Edge overwrite X-Forwarded-For bằng remote_addr và X-Forwarded-Proto bằng scheme. Inner LB tin loopback edge, lấy real client IP và chuyển một địa chỉ cho app; app chỉ tin gateway Docker. Hostname và Upgrade giữ, timeout 75 giây, body 20 MB. Core TRUST_PROXY mặc định 1 để giữ topology production một proxy hiện tại; cùng trust function được dùng cho Express và socket IP, không lấy tùy ý phần tử đầu XFF.

Chặn truy cập trực tiếp app ports bằng loopback và firewall; public edge phải overwrite header. Nếu có CDN/proxy khác, cấu hình lại trusted CIDRs và test IP/protocol/secure cookie trước rollout, không tăng hop count theo phỏng đoán.

## Kiểm thử riêng

Seed helper chỉ chạy với APP_NAME=R8 Staging và MONGO_URI=mongodb://mongo:27017/app_lb_a. Worktree test mount read-only ở cùng absolute path, dependencies của helper image ở /app/node_modules; không mount symlink node_modules lên /app. Helper cần ADDON_ROOT=/tmp/r8-fixture-addons để không ghi worktree read-only.

```bash
php test/helpers/lb-a-controller.php
php test/integration/lb-a-stage.php /tmp/r8-lb.json /tmp/r8-fixture-seed.log
```

Acceptance dùng app-a/app-b thực, Mongo/Redis/volumes riêng, HTTPS edge tự ký và Engine.IO polling → WebSocket upgrade thực. Nó kiểm auth A/B, private event/owner isolation, upload A/read B, official addon, wrong SHA/all-unready, missing package, drain/reconnect, worker survivor, node loss/media và rolling/rollback. Report ở stateDir/acceptance.json; không chép fixture token vào tài liệu/Git.

Hai test artifact cùng code/core 1.48.0 với baked SHA thử khác nhau để kiểm pin/admission/replacement; không phải bằng chứng migration giữa hai phiên bản khác nhau. Distributed migration/schema compatibility được kiểm bằng regression riêng. Không tự chạy acceptance production, Full CI, load capacity lớn hoặc full DR từ profile này. Production rollout hai node cần resource sizing, backup/restore gate và owner quyết định hạ tầng; LB-B/LB-C tiếp tục sau đó.

## Evidence tại VPS — 2026-10-09

Acceptance đã PASS auth/session A/B và LB; avatar HTTP A → shared media → B; official URL Shortener dữ liệu chung và owner isolation; TLS edge + inner LB giữ Secure/HttpOnly cookie trước forged XFF/proto; wrong SHA bị loại và all-unready 503; missing addon digest chặn readiness và phục hồi; Engine.IO polling/upgrade/private event/drain/reconnect; survivor scan attempts=1; abrupt node loss và media còn đọc được; sequential replace A/B rồi rollback A/B với 65 light HTTP probes, 0 errors; revoked session bị từ chối ở cả hai node. Test artifact cùng code/core, SHA giả 111…/222… baked vào image chỉ cho staging. Không dùng evidence này làm certification production hoặc migration hai phiên bản.

Ca replacement core version không khớp (9.9.9) đã giữ image mới ngoài upstream và tự recreate previous pinned image đến ready; 46 light HTTP probes, 0 errors. Đây là lỗi admission có kiểm recovery thực, không phải chỉ dry-run cấu hình.

Static/deploy syntax, locale parity (2292 keys), toàn bộ format và release hygiene PASS. Unit suite: 540/540, 0 skipped. Targeted disposable Mongo/Redis regressions: 8/8, 0 skipped, gồm R0 ownership/crash fencing, distributed migrations/schema compatibility, realtime nodes, R4 capacity/Redis resync, R6 addon replicas, R7 storage job fencing/private files. Capacity test dùng hai process thực, hợp nhất histogram/backlog một lần và giữ node/history riêng; không phải benchmark tải production.

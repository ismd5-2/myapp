# R8 LB-B: kiểm thử hai VPS — 2026-10-10

## Phạm vi

Host controller `scripts/lb-a.php` hỗ trợ `nodes.a/b.dockerHost` qua Docker SSH. Khi không cấu hình trường này, transport local giữ nguyên. `envFile`/`composeFile` riêng từng node là file trên máy controller; Compose gửi cấu hình tới daemon được chọn, còn bind path được daemon giải trên VPS đích. Không dùng TCP Docker public. SSH dùng khóa operator và known_hosts đã pin; cần GNU timeout, Docker Compose, PHP CLI, curl và Nginx trên controller.

`deploy/compose.lb-b.yml` là profile staging độc lập. Node A trên VPS 1; B, Mongo và Redis trên VPS 2. Proxy ở VPS 1 truy cập B qua SSH loopback. Network riêng ở cả hai máy dùng subnet 172.30.89.0/24; gateway 172.30.89.1 là địa chỉ forward Mongo/Redis cho A. Không dùng host-gateway vì nó có thể trỏ bridge mặc định khác. Phải kiểm subnet không trùng và đổi profile, TRUST_PROXY, forward và helper đồng bộ nếu đổi subnet.

Mỗi app giới hạn 256 MB/0.6 CPU, Mongo 512 MB, Redis 64 MB; đây là sizing test nhẹ, không phải cam kết tải production. Env staging mode 600 có APP_NAME="R8 Staging", APP_URL, JWT_SECRET và TOTP_ENCRYPTION_KEY ngẫu nhiên, LB_IMAGE_A/B và LB_SHARED_ROOT riêng mỗi daemon. Không dùng env, database, volume hoặc writable path production.

## Storage và transport

VPS 2 export thư mục staging `/tmp/r8-multi-export` qua NFSv4 chỉ listen 127.0.0.1:2049, export cho localhost với all_squash/UID 1000. Root có media, custom, addons, locales, backups; app mount vào public/uploads, public/custom, addon-data, locales/runtime, backups. VPS 1 mount tại `/tmp/r8-multi-shared`. Trên hai máy, thư mục và quyền phải được chuẩn bị trước khi chạy app.

SSH tunnel từ VPS 1 tới VPS 2 cần forward:

| Bind tại VPS 1 | Đích localhost VPS 2 | Mục đích |
| --- | --- | --- |
| 127.0.0.1:13002 | 13002 | HTTP/ready/socket node B |
| 172.30.89.1:27017 | 14317 | Mongo staging cho A |
| 172.30.89.1:6379 | 14379 | Redis staging cho A |
| 127.0.0.1:12049 | 2049 | NFSv4 staging |

Dùng BatchMode, StrictHostKeyChecking=yes, ExitOnForwardFailure=yes và keepalive; pin host key trước. Mongo/Redis host port tại VPS 2 chỉ loopback, app ports cũng loopback. Không mở DB/NFS/Docker daemon ra Internet.

Sau khi tunnel sẵn sàng, trên VPS 1:

```bash
mount -i -t nfs4 -o vers=4.2,port=12049,addr=127.0.0.1,clientaddr=127.0.0.1,proto=tcp,hard,timeo=30,retrans=2 127.0.0.1:/ /tmp/r8-multi-shared
```

Kiểm /proc/mounts có nfs4 và kiểm file ở hai đầu trước khi bật shared flags. Nếu cần marker, đặt trong namespace con hoặc ngoài media; storage scan từ chối file ngay tại root uploads. NFS hard có thể treo I/O khi tunnel/VPS 2 mất; không chứng nhận storage HA. Không tự bật staging sau reboot: /tmp và tunnel/mount không phải dịch vụ bền vững.

## Manifest và thực thi

Dùng schema manifest ở [LB_A_ROLLING_DEPLOYMENT.md](LB_A_ROLLING_DEPLOYMENT.md), environment=staging, project=quangit-r8-multi, stateDir=/tmp/r8-multi-state, port=13000, nodes a/b ports 13001/13002. B thêm `dockerHost: ssh://root@<IPv4-VPS-2>` và `envFile: /tmp/r8-multi-state/b.env`. A dùng a.env và LB_SHARED_ROOT=/tmp/r8-multi-shared; B dùng /tmp/r8-multi-export. Chỉ chấp nhận SSH username/IPv4 và optional port, immutable image, SHA 40 hex, core version chính xác.

Image ID có thể khác giữa Docker 25 classic store và Docker 29 containerd dù RootFS/config/release giống nhau; inspect và pin tại mỗi daemon. Test replacement cũng inspect riêng từng host. RELEASE_SHA chỉ là admission; không chứng minh source provenance hoặc thay chứng nhận CI. Build thật phải từ checkout sạch/exact SHA. Admin inventory không tự tạo tunnel, storage hay VPS; không đổi production manifest để trỏ staging.

Khởi động Mongo/Redis tại daemon B bằng compose với b.env. Dùng lbCompose($c,["up","-d","--no-deps","app-a"]) và tương tự app-b để chọn đúng daemon/env/image. Không chạy toàn bộ compose tại cả hai host. Seed fixture bằng helper với Mongo/Redis staging, network và extra_hosts của A. Helper cần dependency node_modules từ image (worktree test dùng symlink tạm, không commit).

```bash
php scripts/lb-a.php /tmp/r8-multi-state/manifest.json start
php scripts/lb-a.php /tmp/r8-multi-state/manifest.json watch
php test/integration/lb-b-stage.php /tmp/r8-multi-state/manifest.json /tmp/r8-multi-state/fixture-seed.log
```

Watch chạy riêng trong lúc acceptance; giữ semantics admission/drain/recreate/rollback như LB-A. Acceptance chỉ chạy project disposable đúng tên và có NFS mount thật. Seed log chứa token test: mode 600, không commit. Không gọi Full CI; đây là targeted acceptance.

## Evidence và giới hạn

Baseline app core 1.50.0, SHA `59afebc77c3ac9a1b70b8843a47f0662fb84afbf` trên hai VPS CentOS 8/Stream 9. Image RootFS layers và config env được đối chiếu. Replacement dùng cùng source/version, chỉ đổi RELEASE_SHA thành 40 chữ số 2 để kiểm mechanics; không chứng nhận một release source mới. Host controller/helper source đang được kiểm riêng; GitHub CI phải đạt exact PR head trước merge.

Kết quả 2026-10-10: tất cả 12 nhóm acceptance PASS; observer 133 requests/0 errors, socket oldOwner=a/newOwner=b. Storage scan survivor completed với attempts=1; session revoke trả 401 ở cả hai node. Test unit host controller local/SSH và syntax/Compose validation cũng PASS. Lần thử đầu thất bại do marker file ở root media; đã xóa marker, recreate node drained và chạy lại toàn bộ thành công.

Evidence staging lưu acceptance.log/acceptance.json, observer.json, socket-result.json và status.json trong stateDir. Không dùng evidence này cho certification của SHA mới hoặc production. Production hiện một app; không thay database/data/addon production. LB-C HA, mất toàn VPS 2/tunnel/DB/Redis/NFS, failover load balancer, restore offsite và capacity/load chưa được chứng nhận. R8 toàn bộ chưa DONE.

## Kết thúc staging

Dừng watch thuộc manifest này, rồi `php scripts/lb-a.php <manifest> stop` để dừng Nginx staging riêng. Down app A bằng daemon local/a.env và B cùng Mongo/Redis bằng daemon SSH/b.env, project quangit-r8-multi; chỉ xóa volumes test đã xác nhận. Giữ mount/tunnel tới khi container dừng; operator umount sau đó đóng SSH control socket. Không stop/reload Nginx aaPanel chung, không prune Docker hoặc xóa p4-ci-redis. Với quyền công cụ chặn mount/umount, operator chạy bước đó trực tiếp.

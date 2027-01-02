## Cài VPS mới vào cụm · 1.189.0

Trong **VPS & Cân bằng tải**, chọn **Cài VPS mới**. Cần quyền xem `loadbalancer.read` và cài đặt `vps.provision`. Dùng một VPS đã có SSH. Trình cài đặt không mua VPS, cài lại hệ điều hành hay thay đổi tường lửa của nhà cung cấp.

1. **Máy chủ**. Nhập IP hoặc hostname và cổng SSH. Giữ **Ứng dụng nhận tải** cho máy phục vụ web. Worker nền cần một VPS ứng dụng đang hoạt động và không nhận lưu lượng web. Khi đã có hồ sơ cụm, hệ thống khóa môi trường theo máy chính. Lần đầu, đối chiếu với cấu hình máy chính, mặc định production. Kiểm tra trùng địa chỉ và cổng, giới hạn 32 đăng ký và điều kiện thêm worker trước khi tiếp tục.
2. **Truy cập SSH**. Nhập trước fingerprint SHA256 lấy từ nguồn tin cậy hoặc để trống. Nếu để trống, trình duyệt chỉ gửi địa chỉ và cổng để lấy fingerprint. Đối chiếu với console nhà cung cấp, dừng nếu khác. Chọn mật khẩu hoặc khóa riêng SSH, nhập passphrase nếu cần. Dùng root hoặc tài khoản sudo. Khi đổi địa chỉ hoặc cổng, nhập lại thông tin đăng nhập. Lấy fingerprint chưa kiểm tra quyền đăng nhập hay tài nguyên.
3. **Xem lại**. Kiểm tra máy, vai trò, môi trường và fingerprint rồi xác nhận một lần. Khi tác vụ đã được tiếp nhận, có thể đóng trang và mở lại từ lịch sử. Nếu worker chưa có tín hiệu, kiểm tra tiến trình cài đặt trên máy điều phối. Khi bị chặn, đọc mã lỗi, bước chưa hoàn tất và thời điểm thử lại nếu có trước khi sửa kết nối hoặc thử lại trên cùng đăng ký.

**Điều kiện trên máy đích.** Theo `scripts/vps-bootstrap.sh`, cần x86_64, Ubuntu 22.04/24.04, Debian 12/13 hoặc AlmaLinux, Rocky Linux, CentOS, RHEL 9, RAM khả dụng từ 512 MiB, ổ gốc trống từ 4 GiB và cổng 39080 chưa sử dụng. Worker kiểm tra khi cài đặt. Không cần mở công khai cổng dịch vụ dữ liệu.

**Sẵn sàng nhận tải** chỉ đếm VPS ứng dụng đã đăng ký ở trạng thái active, không bảo trì, có kết quả định tuyến dưới 60 giây với healthy và ready, không bị loại khỏi định tuyến. Chỉ số này không đo số yêu cầu thực tế. Máy chính nằm ngoài bộ đếm VPS đăng ký. Xem chi tiết máy để đối chiếu SHA và thời điểm kiểm tra.

## Diagnostic retention correction — 1.69.3

PR296/1.69.2 completed the real pending VPS removal in approximately39seconds using a57KB helper image; the registration was removed and managed credentials purged. Its nested diagnostic object was discarded by the primitive-only event journal. This patch stores bounded redacted diagnostic text and the last observed snapshot on the node. It cannot recreate those historical null values, so the original NFS cause remains unconfirmed without original host logs.

## Transfer recovery — 1.69.2 (2026-11-02)

Production enrollment recovery exposed a slow raw transfer: approximately 0.43MB/s for a 1.59GB image cannot finish within the existing 15-minute transfer budget. Removal now derives a small helper-only image from the current CI-verified running image, validates its source identity and fixed helper-file hashes, then uses the existing immutable image-load/helper-update protocol. It does not execute app code or widen SSH command permissions. General app transfers negotiate compression on their dedicated SSH connections while keeping raw-byte counters and host-key pinning. Tests must verify real compressed transport, exact bytes, derived-image contents/reuse/source rejection and removal selection. The original NFS cause still requires target-side diagnostics; this change does not assume a firewall cause.

## Recovery update — 1.69.1 (2026-11-02)

The reported `command_failed_mount_124` is a 45-second mount timeout, not proof of an unsupported OS. New helpers wait for an active private-link service and stable loopback listeners before mounting, set SSH ConnectTimeout10, and return the managed service state/journal. A mount failure identifies its resource, original code and diagnostics. This does not itself certify provider connectivity or repair an external firewall.

Verified artifacts/helpers precede storage in new and recovered enrollment plans. Removal upgrades older cleanup support from an approved image if necessary, without starting an app. Empty mount manifests no longer require a working NFS tunnel before data inspection; actual kernel mount inventory, unexpected files/symlinks and consumers are checked before cleanup; existing mounts and unverified local data retain their guards. Jobs for an obsolete revision cancel and cannot alter current routing. An original first-attempt OS/architecture rejection is accepted as pre-mutation evidence only while its history proves no other bootstrap attempt for that revision; absent or partial evidence retains cleanup.

Tests cover real TCP listener readiness/failure diagnostics, persisted plan ordering, Mongo-backed stale removal isolation and pre-mutation rejection versus partial-install cleanup. Exact-head CI and production recovery results belong to the release PR; the original timeout root cause remains unconfirmed until target-side diagnostics are read.

# Tự động quản lý vòng đời VPS ISMD5 — AD2-P

Ngày yêu cầu: 02/11/2026 (Asia/Ho_Chi_Minh). Trạng thái: **IMPLEMENTED1.69.0 — nghiệm thu cách ly PASS; CI và production theo PR phát hành**.

## Mục tiêu và hành vi được yêu cầu

Người quản trị nhập thông tin cần thiết của một VPS đã có, bấm một lần để thêm/sửa/xóa. Hệ thống tự điều phối cài đặt, build/deploy đúng release, cấu hình kết nối/cụm/Load Balancer, kiểm tra và dọn dẹp theo vòng đời. Không bắt người dùng chép SSH public key, cài helper, sửa .env/Compose/Nginx hay chạy lệnh trên VPS mới sau khi nhập form.

Đây là phần mở rộng Capacity Center AD2. Không đánh dấu các phần v1 đã có là chưa làm; không coi host registration hoặc heartbeat là auto-provisioning/LB-ready. Yêu cầu này cho phép thiết kế và phát triển cơ chế app-node lifecycle/multi-VPS admission; không tự kích hoạt thay đổi topology production hiện tại, mở R8 toàn bộ hay tuyên bố HA/PITR đã xong.

## Baseline đã kiểm tra

Source: issha-1/myapp, main **4e62c5ab719b580be0293b9991c5e406463a498c**, core **1.68.0**. Đọc lại main/CI/runtime khi triển khai.

- [adminHostBridge](../services/adminHostBridge.js) đã tạo key Ed25519, mã hóa private key, host fingerprint pinning và host record revision; hiện operator vẫn tự cài key/helper. Chỉ có create/update/list/run; chưa có uninstall/delete đầy đủ.
- [Admin Operations](ADMIN_OPERATIONS.md) quy định helper root-owned, forced-command, roles, capacity/history và staging. Host registry hiện có primary + bảy slot custom; không phải một registry provisioning không giới hạn.
- [LoadBalancer service](../services/loadBalancer.js) và [host controller](../scripts/load-balancer-agent.php) chủ yếu dùng slot A/B; [runbook](ADMIN_LOAD_BALANCING.md) nêu hai slot cùng host, sửa inventory không tự cài máy/config/network/storage.
- [Kiến trúc LB](LOAD_BALANCING_ARCHITECTURE.md) đã định nghĩa shared Mongo/Redis/storage, package/admission, Socket.IO affinity, job/migration leases và drain; LB-B nhiều VPS và HA hạ tầng có gate riêng.
- Tái dùng [SystemTasks](../services/systemTasks.js), [credential encryption](../services/secretCrypto.js), [capacity reservation](../services/adminCapacity.js), [release identity](../services/releaseIdentity.js) và publish/deploy hiện có.

Không thay đổi giới hạn host slots tùy tiện: mở rộng registry/controller/history budget và migration theo capacity thiết kế trước khi bỏ trần cũ. VPS có stable hostId; app instance/bootId có thể đổi khi rebuild mà không cần người dùng đăng ký lại.

## 1. Form Thêm VPS — nhập một lần

| Nhóm | Dữ liệu người dùng cung cấp | Hệ thống tự chọn/kế thừa |
| --- | --- | --- |
| Nhận diện | Tên, IP/hostname truy cập, môi trường | Stable hostId, node/instance mapping, nhãn/telemetry |
| SSH bootstrap | Port mặc định22, user có root/sudo, password hoặc private key/passphrase | Kiểm tra kết nối/quyền, tạo managed key riêng, cài helper và thu hồi bootstrap secret theo policy |
| Danh tính máy | Fingerprint đã tin cậy nếu có; khi chưa có, fingerprint quan sát được hiển thị ngay trong bước xác nhận thêm máy | Pin sau xác nhận đầu; không gọi TOFU là xác minh ngoài băng. Thay key/host identity phải được kiểm lại |
| Vai trò | Mặc định app node tham gia LB; có thể chọn build/worker-only | Resource limits, role services, paths, process names và traffic weight khởi đầu theo cluster profile |
| Cấu hình đặc biệt | Tuỳ chọn network/provider profile hoặc credential API nếu cần firewall bên ngoài SSH | Release SHA/digest, APP_URL/cookie/proxy, Mongo/Redis/storage endpoints, addon package set, Nginx upstream và monitoring từ cụm |

Không nhập lại Mongo/Redis/JWT/TOTP/asset settings cho mỗi node. Cluster profile dùng bí mật hiện có theo quyền, chỉ inject qua kênh worker/secret được bảo vệ. Form không trả lại raw password/key sau lưu; API/log/audit/socket chỉ chứa metadata đã che.

Hỗ trợ VPS đã tồn tại với OS/architecture đã được nghiệm thu. Bootstrap tự phát hiện distro/package manager/aaPanel/port/mount/service và dùng profile tương ứng. Không hứa hỗ trợ mọi Linux hoặc tự nâng major OS. Hồ sơ không tương thích dừng trước thay đổi, chỉ rõ nguyên nhân trong task. Mục tiêu đầu là các hệ điều hành/kiến trúc của fleet hiện tại; mở rộng OS matrix sau kiểm thử.

## 2. Thêm — tự bootstrap đến khi nhận traffic

1. Lưu desired configuration, hostId và job receipt; kiểm tra SSH fingerprint/auth/root-or-sudo, OS/arch, dung lượng/RAM/inode, port xung đột, quyền và network reachability. Phát hiện máy đã thuộc một node khác để chống đăng ký trùng.
2. Tạo resource plan và capacity reservation trên host liên quan; chụp inventory/config cần rollback. Chỉ thao tác thư mục/project/service gắn nhãn ISMD5; giữ aaPanel, site/service khác và firewall rules ngoài phạm vi.
3. Tự cài dependency còn thiếu theo profile đã pin: Docker/Compose, Git/curl/PHP/helper và công cụ vận hành cần thiết. Node/npm/build dependencies nằm trong image/build profile khi thích hợp; không cài trùng host runtime không cần thiết.
4. Cài managed SSH key/helper/supervisor/timer và root configuration. Bootstrap credential không trở thành shell credential mặc định của web app. Các bước đã hoàn tất có receipt để không cài lại sau reconnect.
5. Thiết lập mạng cụm: ưu tiên private network đã kết nối; nếu cần, controller cấu hình managed private tunnel, phân IP và firewall theo profile được hỗ trợ. Không tự public Mongo/Redis/management ports. Quy tắc firewall tại nhà cung cấp chỉ tự sửa được khi đã có provider API quyền phù hợp; thiếu quyền/khả năng thì báo điều kiện không đạt, không đưa node vào traffic.
6. Tự tạo cấu hình runtime từ cluster profile: app origin/cookie/proxy, shared Mongo/Redis, realtime bridge, queue/migration role, secrets, storage/mount, addon immutable packages, telemetry/health và release identity.
7. Deploy artifact/image bất biến đã qua CI, đúng SHA/digest của cụm. Nếu cần build tại VPS mới, tự lấy đúng source SHA qua credential/artifact delivery có scope và build có reserve; không checkout/build main chưa kiểm chứng. Binary/addon/arch mismatch là lỗi có điều kiện phục hồi rõ.
8. Probe kết nối DB/Redis/storage, auth/session, addon readiness/digest, migration compatibility và heartbeat. App process chạy hoặc HTTP200 đơn lẻ chưa đủ điều kiện admission.
9. Tạo candidate upstream nhiều VPS, validate cấu hình proxy, áp atomic membership revision và reload an toàn. Bắt đầu weight thấp/canary rồi tăng tự động theo policy nếu health và smoke đạt. Node chưa đạt không được thêm vào upstream.
10. Hoàn tất khi routing thực tế đến đúng node/release và dữ liệu/cơ chế cụm đạt kiểm tra; công bố Active. Mọi bước có tiến trình/log đã che lỗi trên App.socket. Đóng browser không ngắt task.

Sau lần nhập form và xác nhận ban đầu, các bước đủ điều kiện chạy tự động, không dừng xin xác nhận từng lệnh. Trở ngại thực tế hiện Failed/Blocked cùng bước và nút Retry; không yêu cầu operator thực hiện các bước cài đặt vốn thuộc trách nhiệm công cụ.

## 3. Điều kiện để auto-join Load Balancer là thật

AD2-P phải mở rộng controller A/B thành membership nhiều VPS có stable identity, private endpoint, desired/observed release và revision/fencing; giữ tương thích đường LB-A cũ. Cấu hình trong DB, trên host và routing thực tế phải có desired/observed state riêng và reconciler.

Shared state phải được tự cấu hình và kiểm chứng, không tạo Mongo/Redis/volume độc lập trên mỗi VPS rồi coi là một hệ thống:

| Thành phần | Công cụ phải tự cấu hình/kiểm tra |
| --- | --- |
| Mongo/Redis | Endpoint private, credentials/TLS/network policy, connectivity; session, invalidation, quota và queue semantics xuyên node |
| Upload/private files/custom assets | Shared backend theo resource; upload tại nodeA đọc được ởB với đúng owner/ACL; Docker named volume trên hai host không được coi là chung |
| Addon package/data | Copy/distribute đúng immutable package digest, activation/reconcile, mutable data backend, timers/singleton ownership và addon readiness; addon không hỗ trợ multi-node phải có chính sách explicit/route phù hợp, không âm thầm tuyên bố đạt |
| Layout/editor/operations state | Published/draft và local receipts/lease nào dùng chung, backend nào theo host; bảo toàn authorizations và identity |
| Jobs/Cron/migrations | Distributed lease/fencing/idempotency, một migration runner, dừng claim khi drain; external mutation unknown không replay mù |
| HTTP/Socket.IO | Upstream readiness/removal, trusted proxy chain/IP/cookie đúng, polling affinity + upgrade/reconnect/room bridge; không tắt polling chỉ để né cấu hình |
| Rollout | Exact SHA/core/addon set, compatibility, node-local rollback artifact, traffic admission/canary và khả năng loại node lỗi tự động |

Nếu cluster profile chưa có backend chia sẻ đủ coverage, AD2-P3 phải triển khai/di chuyển/kiểm chứng phần đó bằng quy trình được chấp thuận trước admission. Không chuyển việc sửa .env/mount/proxy thủ công sang người dùng. Migration dữ liệu hiện hữu hoặc thay topology của node đang phục vụ cần kế hoạch giữ dịch vụ/backup/rollback trong cùng release triển khai, không tự chạy chỉ vì đăng ký một host quan sát.

App-node load balancing không tự làm Mongo/Redis/storage/proxy single-point thành HA. R8/HA toàn hạ tầng và Recovery/PITR giữ gate độc lập.

## 4. Sửa — thay thông tin và rebuild

- Người dùng sửa IP/SSH credential/port/tên/role/environment/resource policy rồi chọn Lưu hoặc Sửa & Rebuild. Metadata-only có thể chỉ lưu; chọn Sửa & Rebuild sẽ chạy chuỗi điều phối đầy đủ.
- Lưu desired revision bằng CAS; bootstrap transport cũ và mới phân biệt. Thử kết nối/danh tính mới trước khi ghi đè working connection; thay host/IP thực sự là move/replacement có candidate riêng.
- Rebuild tại chỗ cần drain: ngừng nhận HTTP mới, để socket reconnect có kiểm soát, ngừng claim worker và chờ in-flight/lease theo deadline; chỉ thực hiện khi còn node đáp ứng hoặc có maintenance policy được chọn.
- Khi đủ tài nguyên, ưu tiên dựng candidate từ cùng release/config revision, kiểm tra rồi switch upstream; giữ bản đang chạy cho tới khi candidate đạt. Không chạy full rebuild mọi node đồng thời.
- Apply lại runtime/helper/network/addon/config theo desired state, kiểm health/smoke rồi resume. Lỗi trước switch giữ routing cũ; lỗi sau switch rollback candidate/membership có receipt.
- Không tự xoá source/dữ liệu trên địa chỉ cũ chỉ vì user đổi IP. Cleanup old deployment chỉ sau xác minh replacement và ownership plan.
- Rebuild một app node không tự nâng release cụm, chạy migration destructive hoặc ghi đè data volume; explicit upgrade theo pipeline release hiện có.

## 5. Chi tiết — kết nối và chẩn đoán

Hiển thị IP/SSH port/user, fingerprint, auth type và credential status đã che, OS/arch, role/tags, private address, source path/project/container/service và tài nguyên. Có hostId, boot/instance IDs, version/SHA/image/addon/config revision, migration state, LB weight/traffic/drain, readiness/freshness và task timeline.

Các thao tác: Kiểm tra SSH, kiểm tra mạng/private tunnel, kiểm tra app/DB/Redis/storage/addon, resync status, xem log, Retry/Resume/Cancel phần còn hủy được. Read-only test không tự cài lại/rebuild. Có thể sao chép địa chỉ/lệnh SSH không kèm secret; không hiển thị raw secret bằng status response.

Nêu rõ SSH reachable khác với app ready, LB routing healthy và shared state verified. Kiểm tra có deadline và rate limit; không tạo SSH probe riêng mỗi tick cho từng viewer.

## 6. Xóa — drain, gỡ node và cleanup tự động

Nút Xóa mở một preview/confirmation duy nhất: node/host fingerprint, desired revision, traffic hiện tại, tài nguyên ISMD5 sẽ xóa, tài nguyên giữ lại và các blocker. Sau xác nhận, hệ thống tự chạy:

1. Khóa lifecycle trên host/cụm; kiểm tra số node còn sẵn sàng và đường quản trị. Primary/bootstrap controller cuối cùng không bị xóa làm mất quyền điều phối; phải chuyển control role và kiểm chứng node thay trước.
2. Drain traffic và background claims; chờ/di chuyển công việc có checkpoint, giữ trạng thái mutation unknown đúng semantics. Validate/reload upstream và xác minh node đã ra khỏi routing.
3. Kiểm tra local-only files, uploads/addon data, backup, build receipts và consumers khác. Dữ liệu duy nhất còn cần phải được chuyển/backup theo policy và kiểm checksum/đọc lại trước cleanup.
4. Dừng/gỡ đúng project containers, ISMD5 source/release/worktree, node-local config/cache/temp, helper/service/timer, managed firewall/tunnel và managed volumes đủ điều kiện, theo ownership manifest/exact IDs.
5. Thu hồi node enrollment, app/service credentials theo scope, shared-membership và SSH managed key tại đúng giai đoạn. Giữ cleanup transport riêng tới khi xác minh gỡ xong; không xóa key trước khi cần dùng để uninstall.
6. Xóa active host registration/slot, giải phóng reserve; giữ tombstone/audit/task receipt và backup retention để truy vết. Kiểm chứng peer/cluster vẫn healthy rồi kết thúc Removed.

Chỉ gỡ tài nguyên do ISMD5 quản lý và không còn consumer; không rm toàn bộ /www, xóa dịch vụ khác, shared DB/Redis, shared media hay backup còn retention. Shared pool connection/membership theo node được gỡ; không xóa dữ liệu chung mà node khác đang dùng.

Host unreachable: gỡ traffic và revoke access theo khả năng có thể thực hiện từ controller; remote cleanup được giữ **cleanup_pending/unreachable**, không báo Removed sạch. Retry/reconciler tiếp tục khi có kết nối và đúng pinned identity; nếu host identity khác thì dừng để tránh xóa nhầm máy tái cấp phát.

Phạm vi mặc định là decommission ISMD5 trên VPS đang có. Việc hủy VM/thuê bao tại nhà cung cấp là integration riêng cần provider API và lựa chọn explicit, không suy ra từ nút gỡ app node.

## 7. Job engine, an toàn thao tác và UI

- Durable job/step receipts, idempotency key, desired revision, per-host/per-cluster lease + fencing và operation epoch. Hai lần nhấn/đổi tab/reconnect không chạy hai bootstrap hoặc hai membership edits.
- State chính: Registered → Preflight → Installing → Configuring → Building/Deploying → Verifying → Joining → Active. Nhánh sửa: Draining → Rebuilding → Verifying → Active/Failed. Nhánh xóa: Draining → Leaving → Cleaning → Removed/cleanup_pending.
- Worker là host-managed service/supervisor độc lập web process, có checkpoint/reconcile sau crash/reboot/SSH mất. Interrupted side effect không rõ kết quả phải inspect receipt/observed state, không tự retry destructive action.
- Secret được mã hóa lưu trữ, job chỉ giữ references; bootstrap password/key có lifetime và purge policy, không đưa vào log/shell arguments/browser/socket/Git. Host helper/provisioner nhận structured validated payload với allowlisted action, không nhận shell command/path tùy ý từ form.
- Preview và execute bind hostId/fingerprint/revision/manifest; revalidate exact IDs/consumers dưới lock. Rollback tự động cho reversible config/routing; không hứa khôi phục vô điều kiện dữ liệu đã xóa.
- Capacity Center giữ Metronic 8.2.1, bảng cursor/infinite80%, dropdown App.actionMenu với Thêm/Sửa/Chi tiết/Xóa; drawer/record modal phù hợp, live progress qua App.socket, vi/en, light/dark, 320/390/1280. Form/draft/chi tiết không bị snapshot ghi đè.
- Quyền riêng cho inspect/connection-test, host config, provision/rebuild, membership và destructive decommission; full Admin mặc định phù hợp, delegated roles kiểm trên server. Giữ trusted-device, CSRF, recent-auth và audit hiện có.
- Runbook vi/en giải thích input, trạng thái, hành động tự động, failed/blocked/cleanup_pending, giữ dữ liệu/rollback. Không thêm popup xác nhận từng bước sau một lần explicit create/rebuild/delete.
- Mở rộng model/registry/history chỉ khi đã có migration tương thích và payload/storage budget; không thay slot giới hạn thành vô hạn rồi phá ring history hiện có.

## 8. Phân đoạn triển khai và nghiệm thu

| Phần | Kết quả | Gate |
| --- | --- | --- |
| AD2-P1 Registry & job control | Form credential bootstrap, CRUD/detail/test, desired/observed config, durable task/receipt, quyền/audit/pinning | CAS/race/replay, secret redaction, identity change, unreachable; không giả register là provisioned |
| AD2-P2 Bootstrap & rebuild | Dependency/helper/managed key/service, exact release artifact/build, network/runtime profile, progress/retry/rollback | Fresh OS đã nghiệm thu + máy có aaPanel/site; interrupted SSH/reboot, disk thiếu, port conflict, no overwrite, build reservation |
| AD2-P3 Multi-VPS LB admission | Controller membership N node, shared-state/package integration, readiness/canary, auto-join và reconcile | Hai VPS thực, auth/session, socket polling/upgrade/reconnect, upload/private data, toàn bộ addon được hỗ trợ, job/migration ownership; Redis/storage outage và wrong SHA/digest bị từ chối |
| AD2-P4 Edit/move/remove | Rolling/rebuild, chuyển connection/host, drain/leave, exact cleanup + revocation/tombstone | Last node/controller, pinned identity reused IP, unique/shared data, active consumer, unreachable cleanup_pending, worker crash/lease and replay |
| AD2-P5 Acceptance & rollout | Guides, browser, capacity/overhead, feature flag/admission policy, source/CI/runtime evidence và rollback | Fast CI đúng head, integration/real-host tests, vi/en × light/dark ×320/390/1280; production change chỉ sau gate và rollout được giao |

PR293 ghi các phần trên ở trạng thái **PLANNED**. Bản1.69.0 đã triển khai mã và đang hoàn tất nghiệm thu ở mục10; bằng chứng worktree không thay thế CI/runtime production. Tái dùng host/runtime scripts hiện có nhưng phải chạy regression EP/API/CC4 và các chức năng AD1–AD6 liên quan. Không sửa Android/Lead Scanner. Full CI chỉ chạy khi chủ dự án yêu cầu rõ, theo AGENTS.md/CI_POLICY.md.

## 9. Definition of Done cho trải nghiệm một lần nhập form

- [x] Thêm VPS sạch bằng form tạo được app node đúng SHA và nhận traffic thực, không operator chép key/helper/.env/Nginx thủ công.
- [x] Sửa credential/IP/role và Sửa & Rebuild có kết quả, audit, rollback và không ghi đè working node khi candidate lỗi.
- [x] Chi tiết/test có số liệu thực, các nguồn/permission/freshness rõ và không lộ secret.
- [x] Xóa ra khỏi upstream trước cleanup, không chạm data chung/dịch vụ khác, không mất dữ liệu duy nhất; máy offline hiện cleanup_pending.
- [x] Job tiếp tục sau đóng browser/web restart, retry không nhân side effect, canceled/unknown có semantics đúng.
- [x] Hai VPS thực và các luồng shared-state/addon/socket/background được nghiệm thu; ghi riêng app-node load balancing và HA/PITR chưa đạt.


## 10. Implementation và bằng chứng 1.69.0

Branch `feat/vps-lifecycle-auto-rollout-20261102`, baseline main7bf4733f/PR293. Các model/service/router/frontend và helper root đã được bổ sung; không tự kích hoạt topology production khi chỉ triển khai mã.

Nhật ký giữ tối đa512 sự kiện mới nhất mỗi tác vụ và tự hết hạn sau30ngày kể cả khi tác vụ đang chờ; metadata của tác vụ chưa hoàn tất vẫn được giữ để tiếp tục dọn máy. Tác vụ đã tự phục hồi thành công xóa lỗi tạm thời khỏi trạng thái hiện tại, giữ lỗi trong lịch sử.

- VPS2 Fast CI được chạy lại sau các bản sửa cuối; kết quả và exact-head GitHub CI được ghi trong PR phát hành. Không chạy Full CI.
- Mongo thật:12PASS, gồm gửi đồng thời, khôi phục intent/lease, purge bí mật, HTTP/thiết bị/quyền, toàn chuỗi coordinator và dừng rollout tại máy lỗi.
- SSH/host/lifecycle cách ly:25PASS, gồm TOFU/pinning, auth, deadline/budget/abort và credential validation.
- Debian12 x86_64 sạch: trước thử chưa có Docker/PHP/Git; tự cài Docker29.9.2/Compose/PHP/Git/NFS/helper, managed access, partial-install cleanup, receipt và revoke PASS. VM/key/ổ tạm đã gỡ sau thử.
- Chromium:12 tổ hợp vi/en × light/dark ×320/390/1280, log trực tiếp, bảo toàn form, record modal, một owner cho pagination và cleanup navigation PASS.
- Hai VPS thực: admission/routing tới hai host, session/Admin device/CSRF, File Manager upload A → download/delete B và owner ACL, một claim/job, polling → WebSocket, Redis room bridge và thu hồi session xuyên node PASS. Rolling update và helper từ artifact bất biến, canary cố ý sai khóa → rollback → dừng đợt → Retry thành công; chuyển node sang Debian12 sạch, xoay data transport và thu hồi máy cũ; gỡ offline → cleanup_pending → tự hoàn tất khi SSH trở lại PASS. Phiên bản fixture là SHA tổng hợp từ source delta, không phải chứng nhận CI GitHub. Final source SHA/CI/runtime/provider smoke được ghi tại PR phát hành.

Profile đầu đọc các Docker mount persistent hiện có, NFSv4.1 qua SSH, không public DB/Redis/storage. Worker riêng chỉ được thêm sau khi đã có một app VPS hoạt động. Code Editor/Admin control vẫn theo primary; không tuyên bố Admin HA. Backup/restore vẫn giữ gate single-node hiện có, Recovery/PITR BLOCKED và R8/HA PAUSED. Các giới hạn profile/credential nhà cung cấp được báo trong bước lỗi thay vì giả admission thành công.

Helper trên VPS được lấy từ image đã kiểm SHA/layer/cấu hình, lint PHP rồi đổi dispatcher nguyên tử theo thư mục phiên bản; không cần chép lại helper khi cập nhật. ID export NFS cố định theo tài nguyên, không phụ thuộc thứ tự Docker mounts. Cấu hình export đổi mới tạo lại service; prepare lặp không làm gián đoạn mount. Hồ sơ mặc định dùng /app/public/uploads với site/avatars persistent; local generation chỉ được nhận khi toàn root upload đã là mount persistent. STORAGE_ROOT tuỳ biến/coverage không hỗ trợ dừng ở preflight, không tự nhận shared thành công. Production đang dùng hồ sơ mặc định, không có local generation tại thời điểm kiểm tra.

Rollback giữ cấu hình cũ cả khi rebuild cùng SHA. Trước khi nhận lại traffic, bản khôi phục phải qua kiểm chứng shared state hai chiều; không khớp thì giữ ngoài routing. Thử lại sau rollback tự chạy lại artifact/drain/configure/deploy thay vì chỉ lặp bước verify. Chuyển máy vật lý xoay riêng data transport key/identity, thu hồi account và SSH session cũ trước admission; cleanup máy cũ chỉ được cấp lại NFS, không DB/Redis. Chưa dọn xong máy cũ thì chặn chuyển tiếp sang máy thứ ba.

Nghiệm thu mở rộng ngày02/11: OpenSSH host key có comment root@host được chuẩn hóa về đúng type/blob, có kiểm wire format; không đưa comment vào known_hosts/authorized_keys. Retry tính lại thời gian từng bước cho lần chạy mới, giữ tổng thời gian tác vụ và lịch sử sự kiện. Chờ dọn máy cũ lưu riêng causeCode và giữ nguyên lỗi gốc nếu chưa có receipt; không để lỗi đọc receipt che lỗi cleanup. Dừng app trước khi đổi tunnel NFS-only để tránh systemd tự khởi động/remount trong lúc gỡ.

Nghiệm thu cuối: sai SHA/config image bị từ chối; dừng riêng NFS/Redis bridge rút peer khỏi routing, khởi động lại tự nhận lại peer; HTTP/File Manager/ACL/job và polling→WebSocket/room/revoke chạy lại thành công sau sự cố. Gỡ node cuối cập nhật primary về expectedNodes1 và giữ đúng SHA khi parent environment không có RELEASE_SHA. VM, disk/key/cổng tạm và tài nguyên cụm thử được gỡ trước khi triển khai production; giữ archive/receipt của image kiểm thử AD1 đã lưu riêng.

## Automatic Admin Overview discovery — 1.69.7

After Add, the managed registration appears in Overview automatically for its environment. Host telemetry becomes available after the verified helper update, using the existing pinned managed SSH key. No additional public port or public/private key enrollment is required. CPU/RAM/disk measurements are host scoped; local application/service graphs are not presented as remote-node measurements. Rename and completed deregistration update the node catalog through Socket.IO, including while another node is selected. Removed selections return to Local. A pending/offline installation remains unavailable/stale rather than inventing measurements. Manual host capacity actions and persisted history retain their previous allocation and access controls.

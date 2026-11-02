# Tự động quản lý vòng đời VPS QuangIT — AD2-P

Ngày yêu cầu: 02/11/2026 (Asia/Ho_Chi_Minh). Trạng thái: **PLANNED — chưa có công cụ provisioning/decommissioning hoàn chỉnh**.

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
2. Tạo resource plan và capacity reservation trên host liên quan; chụp inventory/config cần rollback. Chỉ thao tác thư mục/project/service gắn nhãn QuangIT; giữ aaPanel, site/service khác và firewall rules ngoài phạm vi.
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

Nút Xóa mở một preview/confirmation duy nhất: node/host fingerprint, desired revision, traffic hiện tại, tài nguyên QuangIT sẽ xóa, tài nguyên giữ lại và các blocker. Sau xác nhận, hệ thống tự chạy:

1. Khóa lifecycle trên host/cụm; kiểm tra số node còn sẵn sàng và đường quản trị. Primary/bootstrap controller cuối cùng không bị xóa làm mất quyền điều phối; phải chuyển control role và kiểm chứng node thay trước.
2. Drain traffic và background claims; chờ/di chuyển công việc có checkpoint, giữ trạng thái mutation unknown đúng semantics. Validate/reload upstream và xác minh node đã ra khỏi routing.
3. Kiểm tra local-only files, uploads/addon data, backup, build receipts và consumers khác. Dữ liệu duy nhất còn cần phải được chuyển/backup theo policy và kiểm checksum/đọc lại trước cleanup.
4. Dừng/gỡ đúng project containers, QuangIT source/release/worktree, node-local config/cache/temp, helper/service/timer, managed firewall/tunnel và managed volumes đủ điều kiện, theo ownership manifest/exact IDs.
5. Thu hồi node enrollment, app/service credentials theo scope, shared-membership và SSH managed key tại đúng giai đoạn. Giữ cleanup transport riêng tới khi xác minh gỡ xong; không xóa key trước khi cần dùng để uninstall.
6. Xóa active host registration/slot, giải phóng reserve; giữ tombstone/audit/task receipt và backup retention để truy vết. Kiểm chứng peer/cluster vẫn healthy rồi kết thúc Removed.

Chỉ gỡ tài nguyên do QuangIT quản lý và không còn consumer; không rm toàn bộ /www, xóa dịch vụ khác, shared DB/Redis, shared media hay backup còn retention. Shared pool connection/membership theo node được gỡ; không xóa dữ liệu chung mà node khác đang dùng.

Host unreachable: gỡ traffic và revoke access theo khả năng có thể thực hiện từ controller; remote cleanup được giữ **cleanup_pending/unreachable**, không báo Removed sạch. Retry/reconciler tiếp tục khi có kết nối và đúng pinned identity; nếu host identity khác thì dừng để tránh xóa nhầm máy tái cấp phát.

Phạm vi mặc định là decommission QuangIT trên VPS đang có. Việc hủy VM/thuê bao tại nhà cung cấp là integration riêng cần provider API và lựa chọn explicit, không suy ra từ nút gỡ app node.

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

Tất cả phần trên: **PLANNED**, chưa có nghiệm thu bootstrap/LB/decommission production từ lần ghi yêu cầu này. Tái dùng host/runtime scripts hiện có nhưng phải chạy regression EP/API/CC4 và các chức năng AD1–AD6 liên quan. Không sửa Android/Lead Scanner. Full CI chỉ chạy khi chủ dự án yêu cầu rõ, theo AGENTS.md/CI_POLICY.md.

## 9. Definition of Done cho trải nghiệm một lần nhập form

- [ ] Thêm VPS sạch bằng form tạo được app node đúng SHA và nhận traffic thực, không operator chép key/helper/.env/Nginx thủ công.
- [ ] Sửa credential/IP/role và Sửa & Rebuild có kết quả, audit, rollback và không ghi đè working node khi candidate lỗi.
- [ ] Chi tiết/test có số liệu thực, các nguồn/permission/freshness rõ và không lộ secret.
- [ ] Xóa ra khỏi upstream trước cleanup, không chạm data chung/dịch vụ khác, không mất dữ liệu duy nhất; máy offline hiện cleanup_pending.
- [ ] Job tiếp tục sau đóng browser/web restart, retry không nhân side effect, canceled/unknown có semantics đúng.
- [ ] Hai VPS thực và các luồng shared-state/addon/socket/background được nghiệm thu; ghi riêng app-node load balancing và HA/PITR chưa đạt.

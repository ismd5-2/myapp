# CI completion candidate and activation checklist

Baseline: ci/lab-disaster-recovery-plan at 343f96d7fd193bd51e9a7a68968b1798bcca337b.
LDR is a separate workstream per owner direction. The LDR-09 sign-off is
still mandatory before any new automatic routing. See the latest
[hosted-fallback release evidence](#hosted-fallback-production-release--2026-11-28-utc).

## Cập nhật triển khai Codex — 27/11/2026 ICT

### CI-F01 · Repository và candidate

- GitHub API xác nhận repo private `issrsa/myapp`, ID `1414460988`, owner ID `361655344`, mặc định `main`. `ci/codex-handover` tại `8e4f64459b0285ffcd73df546d6fe6ca15ec2b0d`, tree `0b563bd30a7db82b41574058c23817d15b5fb74f`, chỉ thêm tài liệu vào `ci/coordinator-observability` tại `2805d0d15ab7c115cf6ff9cd51e5ce08cf2d6379`.
- `main` tại `e041a9bcd58177173b77551a782db97fd1edf71f`, tree `8e1f65cfaac496308f249f5fe5990258a91ee432`, khác biệt `1/23` commit so với nhánh bàn giao. Phần mới riêng trên main là PR #475 ở `services/systemUpdates.js` và `test/unit/system-updates.test.js`. Đã đối chiếu CI, lab, deploy và build image hiện có của main, cùng attempt 1 và kết luận `success`. [CI](https://github.com/issrsa/myapp/actions/runs/45952987573) · [Lab](https://github.com/issrsa/myapp/actions/runs/45953239263) · [Deploy](https://github.com/issrsa/myapp/actions/runs/45953241953) · [Build image](https://github.com/issrsa/myapp/actions/runs/45953244442)
- VPS3 `quangpro` còn đủ thư mục migration, final review, validation và Full. `git write-tree` từ index validation ra `c4f8a60d6e1afab2ff66d3c1b03cdb8b951e56b0`. GitHub trả 404 khi đọc tree đó và trả 200 với tree migration `f8a9b36dacad70325fcf905ffb39ade25498e9e2`. Log lịch sử trên VPS xác nhận 211 test, 210 PASS, 1 SKIP, 0 FAIL.
- So sánh SHA-256 cho thấy lifecycle, queue, reservation, receiver, scheduler và recovery planner trùng bản đã commit. Candidate final review có các thay đổi riêng về xác minh job/runner, scope, manifest và tài liệu migration. Full là nhánh mã riêng. Repo đã đổi owner và các script lifecycle, reconcile, scheduler vẫn ghim slug lịch sử `issbase64/myapp`. Cần đối chiếu canonical binding trước nghiệm thu API và routing mới.
- Đã lưu bản chụp cục bộ chỉ gồm source trong Git index của final review, các file source CI được chọn của migration/Full và phần tổng kết regression tại `/root/quangit-ci-handover-source.TKNE1A` trên VPS3. Đọc được các archive và `sha256sum -c SHA256SUMS` exit 0. Các thư mục candidate gốc vẫn tồn tại. Bản chụp này phục vụ rà soát source trên VPS3.

### CI-F02–F04 · Thay đổi đã kiểm thử bằng fixture

| ID | Thay đổi và bằng chứng | Điều kiện còn lại |
| --- | --- | --- |
| CI-F02 | Đọc trạng thái systemd cùng PID và từ chối trạng thái chuyển tiếp/không rõ. Ràng buộc `--queue-role` với queue key, kiểm kiểu và tính đầy đủ của catalog, đọc lại run và runner khi lập lease. `ack` giữ lifecycle lock, cần credential chỉ đọc, kiểm các file tạm, runner đã biến mất và lease đã hết hạn hoặc được dọn qua catalog biến. Kiểm thử Admission/UI có mock race và catalog bất thường. | Quan sát worker/VM và cleanup thực tế, kiểm GitHub lease/runner inventory trên candidate và xác minh trường hợp runner bị tiêu thụ trước lần poll đầu. |
| CI-F03 | So sánh nội dung envelope cùng delivery ID đang chờ. HTTP 409 cho xung đột, giới hạn đọc/body và deadline. Scheduler xác minh chữ ký đối với tên đã publish nếu còn hard link tạm và cách ly envelope lỗi. Fixture loopback và SQLite đã kiểm bad signature, body lỗi/quá cỡ, timeout, spool đầy, symlink, tamper, replay, xung đột và orphan. | Xung đột được đối chiếu khi envelope còn trong spool. Sau khi ack, dedup theo identity receipt. Orphan/quarantine vẫn tính vào sức chứa và cần quy trình retention có review. Cần nghiệm thu service và giao nhận thật. |
| CI-F04 | Mô phỏng các bước clear lease, chờ huỷ, rerun all jobs và xác minh đúng next attempt đi hosted. Fixture kiểm duyệt gắn với hash của plan, hết hạn, dữ liệu thay đổi và write không rõ kết quả. Checkpoint mô phỏng chặn phát lại intent. CLI tiếp tục là planner chỉ đọc. | Cần quyết định riêng về executor thật, lưu checkpoint bền vững, quyền, race của API run-scoped và bằng chứng runtime. |

Source được áp dụng vào checkout thử nghiệm tách biệt trên VPS3 với base `c4f8a60d6e1afab2ff66d3c1b03cdb8b951e56b0`, ra tree kiểm thử `7b2a45b88f3dbf3856520166247b3df77d8dcb1a`. Chạy bằng user `quangit-runner`, HOME riêng, Node 22.23.4, PHP 8.3.6 và cache dependency có lockfile trùng. Lệnh hồi quy ở mục 16 của tài liệu bàn giao exit 0 với **213 PASS, 1 SKIP, 0 FAIL**. Fixture exporter cần root được chạy riêng bằng `node --test --test-name-pattern='exporter reads private fixture' test/unit/ci-coordinator.test.js`, exit 0, **1 PASS**. Log ở `/root/quangit-ci-codex-evidence.gCDVYU`.

`check-project.js`, `release-hygiene.js`, `ci-test-registry.js --check` (759 file), `ci-legacy-migration-audit.py --check` (13/13) và `systemd-analyze --man=no verify` cho ba unit receiver/scheduler exit 0. Lần đầu kiểm hygiene báo mode file khác index trong thư mục thử nghiệm. Kết quả ghi tại `hygiene-normalized.log` sau khi khôi phục đúng mode của index và xác minh tree giữ nguyên. Trên checkout nhánh bàn giao, nhóm test CI tập trung exit 0 với **55 PASS, 1 SKIP, 0 FAIL**, registry 758 file. Đây là các bộ hồi quy theo phạm vi.

### CI-F05–F15 · Bằng chứng và điều kiện còn thiếu

| ID | Tình trạng | Điều kiện tiếp tục |
| --- | --- | --- |
| CI-F05 | **PASS trên VPS3.** CLI `verify-access` dùng token chuyên dụng và `gh` đúng pin. Metadata, workflow runs, runner, biến Actions và PR đều đọc được. | Exit 0, `readinessAuthorized: false`. |
| CI-F06 | **Blocked.** Đối chiếu GitHub probe Admission 6/6 và UI 7/7 bước thành công, attempt 1 và runner ID 25/26. [Admission](https://github.com/issrsa/myapp/actions/runs/45876868737) · [UI](https://github.com/issrsa/myapp/actions/runs/45881309312) | F02 và LDR-09. Cần job official trên đúng candidate, theo thứ tự Admission rồi UI, cùng bằng chứng fallback và cleanup. |
| CI-F07 | **Đã thử receiver/scheduler và sandbox systemd tạm trên VPS3.** Receiver loopback từ chối HMAC sai và nhận diện delivery trùng. Scheduler đọc GitHub thật, ghi heartbeat `ok` và phân loại delivery thử là `stale`. | Cần PR có dữ liệu và phê duyệt giao nhận webhook thật với các unit ứng viên. |
| CI-F08 | **Chromium và MongoDB tách biệt PASS.** Panel Admin vi/en đọc snapshot Ed25519 qua route thật. Một phép thử chuyển snapshot ký từ VPS3 sang workspace đã qua xác minh, kiểm hết hạn và chữ ký bị sửa. | F07 và nghiệm thu kênh chuyển định kỳ đã phê duyệt. [Bằng chứng](#ci-f08f10--cross-host-fixture-and-consumer-audit--2026-11-28-utc) |
| CI-F09 | **Capacity PASS, runtime blocked.** Sau khi nâng, VPS3 có KVM, 6 vCPU, 75 GiB đĩa khả dụng và 14.323 MiB RAM khả dụng trước khi chạy guest. Hai layout OCI ứng viên đã qua xác minh bytes. | Cần ảnh đã ký còn hạn và Full ISO đã duyệt, fixture chỉ chạy trong guest sau khi xác minh guest, Full runtime và nghiệm thu LDR độc lập. Full vẫn mặc định hosted. |
| CI-F10 | **Kiểm toán consumer và hosted PASS.** Đã đối chiếu 13 workflow tương thích, 3 manual dispatch và job theo đúng attempt. | F06/F09, parity Mongo/Chrome trên runner cô lập và phê duyệt riêng trước khi retire. [Bằng chứng](#ci-f08f10--cross-host-fixture-and-consumer-audit--2026-11-28-utc) |
| CI-F11 | **Chờ bằng chứng độc lập.** LDR đã kiểm thử bundle thực tế, xuất snapshot và chạy Admission offline trên VPS3. [Checkpoint LDR](https://github.com/issrsa/myapp/blob/81420aca63eb649bd595efa70f101e0577adaf11/docs/CI_LAB_DR_IMPLEMENTATION.md#p0-continuation--2026-11-27-ict) | LDR-08/09, khôi phục offsite trên host độc lập, RPO/RTO và phê duyệt. CI-F06/F12/F13 vẫn chờ các gate tương ứng. |
| CI-F12 | **Đã kiểm thử preflight chỉ đọc trên VPS3.** Kiểm hai SHA, tổ tiên của candidate, PR mở và biến readiness cấp repository. [Bằng chứng](#ci-f12-read-only-cutover-preflight--2026-11-27-utc) | Bằng chứng F02–F11, xác minh admission/rollback và phê duyệt cutover vẫn cần hoàn tất. |
| CI-F13 | **Chờ F12.** | Cutover từng role được phê duyệt, chứng minh hosted fallback và polling trong thực tế. Việc retire cần commit duyệt riêng. |
| CI-F14 | **Chờ F13 và dữ liệu billing.** | So sánh mức dùng billed chính thức trước/sau và số liệu elapsed tách riêng. |
| CI-F15 | **Chờ F13 và release evidence.** | Review PR, CI đúng head/attempt, toàn bộ gate exact-main và phê duyệt rõ ràng cho merge/deploy. |

Đợt rà soát ban đầu cập nhật source và tài liệu ở workspace, kiểm GitHub/VPS3 theo quyền đọc và chạy fixture tách biệt. Hosted fallback, polling và release gate được giữ nguyên.

### Tiếp tục cùng LDR

`ci-admission-reconcile.cjs verify-access --state-dir PRIVATE_DIR --credential-file PRIVATE_READ_TOKEN` kiểm repo canonical và bốn catalog bằng GET. Khi thành công, chế độ này báo tên các quyền đọc đã kiểm và `readinessAuthorized: false`. Thư mục 0700 riêng giữ cấu hình tạm của `gh`. Lifecycle Python giữ kiểm tra repo riêng tư và từ chối redirect.

### CI-F05 · Preflight trực tiếp trên VPS3

Lần thử đầu ngày 27/11/2026 ICT, VPS3 `quangpro`. File token
`/root/quangit-admission-read.token` là file thường root:root 0600 với một
hard link. Phép thử HTTPS GET bằng token này chỉ ghi mã trạng thái và xác
minh kiểu catalog. Metadata xác nhận repo private `issrsa/myapp`, ID
`1414460988`, owner ID `361655344`, nhánh mặc định `main`.

| Phép đọc | Kết quả |
| --- | --- |
| Metadata | HTTP 200, đúng định danh |
| Workflow runs | HTTP 403, GitHub báo quyền chấp nhận `actions=read` |
| Runner inventory | HTTP 200, catalog hợp lệ |
| Actions variables | HTTP 200, catalog hợp lệ |
| Pull requests | HTTP 200, catalog hợp lệ |

Đã cài riêng binary `gh` 2.106.0 root:root 0755 tại
`/opt/quangit-ci/toolchains/gh/bin/gh` từ archive đã đối chiếu. SHA-256
archive là `a476449fa9625413c54a3734eded62e9e480e49f421ff08e7f3b3879c059a033`
và binary là `8b9e0e460b7373a42296b83d2683b12af7f2c6e0c7007d01252fc066acbf83cb`.
Receiver service, scheduler service và timer đều ở trạng thái
`not-found/inactive` trước khi cài binary.

Đã chạy `verify-access` trên Node 22.23.4 từ source liên quan của joint
candidate `345bbfbd3353dae7729140cc24279d5ec5f204e3` trong thư mục riêng.
Source archive có SHA-256
`9dc0483014c1e36744bc9204009d87850c020b68888cc76e9cc9af16f84ea603`.
CLI từ chối preflight, exit 2. Fixture receipt trên cùng candidate đạt
13 PASS, 0 FAIL, 0 SKIP. Credential chỉ dùng trên VPS3. Phần kiểm tra
trực tiếp không ghi giá trị biến, lease hay readiness.

Sau khi chủ token cập nhật quyền `Actions: Read-only`, chạy lại cùng
archive và Node 22.23.4 trên VPS3. File token được kiểm lại là root:root
0600. CLI exit 0, trả về repository ID `1414460988`, owner ID
`361655344`, `readAccess` gồm `metadata`, `actions`, `runners`,
`variables`, `pull-requests`, và `readinessAuthorized: false`.
CI-F05 đạt theo preflight chỉ đọc trực tiếp. F06/F07 còn cần nghiệm thu
runtime.

### CI-F07 · Reconciliation chỉ đọc trên VPS3

Cùng source archive và credential của F05. Hai lần chạy CLI
`reconcile` rồi `status` đều exit 0. Cả hai lần trả
`changed: 0, retired: 0`, status ghi `receipts: 0` và không có work
row. Tại thời điểm thử CLI không tìm thấy PR đủ điều kiện, nên
bằng chứng này bao phủ kết nối API, pagination qua CLI, hai lượt đọc
catalog và mở lại SQLite. Ca PR có dữ liệu và giao nhận webhook thật
vẫn cần nghiệm thu. SQLite root:root 0600 trong thư mục thử nghiệm riêng
được dọn sau khi chạy. Receiver service, scheduler service và timer trên
VPS3 đều vẫn `not-found/inactive`.

### CI-F07 · Receiver loopback và scheduler trên VPS3

Chạy các CLI từ joint candidate `94910aabe85557ba52f4e9f281eef706f4fbc768`.
SHA-256 archive source là
`495b31a1dc443ecca7538321e73a8ac4bce6ae71c3482361f5250b7bf779a95f`.
Receiver chạy trên cổng loopback tạm với UID/GID số chưa được cấp cho
tài khoản hay tiến trình, `NoNewPrivs=1` và capability hiệu dụng bằng
0. Kiểm tra thực tế dưới cùng UID xác nhận quyền đọc token GitHub,
secret phía scheduler và thư mục state đều bị từ chối.

Secret tạo riêng cho phép thử. Receiver trả HTTP 401 với HMAC sai,
HTTP 202 `accepted` với delivery ký hợp lệ, và HTTP 202 `duplicate`
trước và sau khi khởi động lại tiến trình tạm. Scheduler đọc repository,
PR và workflow run qua GitHub GET. Delivery tổng hợp tham chiếu PR #475
đã đóng và run `45952987573` nên kết quả là `stale: 1, accepted: 0,
remaining: 0`. Không có receipt hoặc PR đủ điều kiện đánh giá. CLI
`status` đọc lại chính heartbeat `ok` từ file đã ghi, lần thử exit 0
sau 9,52 giây. Receiver, scheduler và timer systemd vẫn
`not-found/inactive`. Đây là bằng chứng cho CLI tách quyền, replay
sau restart và nhánh stale qua API thật. Ca PR có dữ liệu, sandbox của
unit systemd và delivery từ GitHub vẫn cần nghiệm thu.
Hồi quy `ci-admission-receiver.test.js` và
`ci-admission-receipts.test.js` đạt 21 PASS, 0 FAIL, 0 SKIP.

Lượt sandbox tiếp theo dùng cùng source archive và hai unit transient
trên systemd 255 của VPS3, với receiver `DynamicUser`, `ProtectHome=yes`
và scheduler root `ProtectHome=read-only`. Fixture kiểm tra
`NoNewPrivileges`, capability của receiver bằng 0, quyền đọc bí mật
được tách riêng, và ghi ngoài đường dẫn cho phép dưới `/var/lib` bị
chặn. Receiver trả 401/202/202 với HMAC sai, hợp lệ và trùng. Scheduler
đọc GitHub thật, trả `stale: 1` và heartbeat `ok`. Lượt thành công
exit 0 sau 9,09 giây. Phép thử đầu dùng `/run` và phát hiện mount đó
vẫn ghi được trong cấu hình fixture. Chuyển fixture sang `/var/lib`
để khớp đường dẫn của unit ứng viên. Bằng chứng ghi bị chặn chỉ áp dụng
cho đường dẫn đã kiểm. Đã xác nhận hai unit transient được dọn và không
còn thư mục thử nghiệm. Unit và timer chính thức vẫn `not-found/inactive`.

### CI-F08 · Snapshot điều phối ký trong Admin

Chạy `test/browser/admin-full-ci.test.js` và
`test/integration/ci-economy-mongo.test.js` với MongoDB 8.0.38 riêng
trên loopback và Chromium 156.0.8078.79, đạt 2 PASS, 0 FAIL, 0 SKIP
trên nhánh CI. Panel Admin ở hai ngôn ngữ vi/en và chiều rộng 390/1280
đọc snapshot có chữ ký đúng, loại snapshot hết hạn và chữ ký sai sau
khi payload bị sửa. Mỗi lần đọc dùng GET và `Cache-Control: no-store`.
Tài khoản quản trị có `users.read` mà thiếu `updates.read` nhận 403.
Snapshot hợp lệ vẫn trả `observation_only`, `runtimeVerified: false`
và `billingVerified: false`. Kịch bản Full CI dùng adapter dispatch giả
trong cùng fixture. Cross-host delivery vẫn cần nghiệm thu riêng.

### VPS3 after the capacity upgrade

The upgraded VPS3 reported 6 online vCPUs, KVM, 75 GiB available on
the guest volume and 14,323 MiB available RAM before the test. During
one Admission guest the measured available RAM was 12,013 MiB. It
returned to 14,261 MiB after shutdown. The UI and Full memory thresholds
for one guest are 5,120 MiB and 8,192 MiB. The Full ISO was still absent
from the checked runtime paths.

The VPS3 read-only GitHub check again passed all five catalogs.
Reconciliation with disposable SQLite returned zero eligible PRs and
zero receipts. The signed-media Admission rehearsal on
the same host completed offline in 201.65 seconds and removed its
temporary disks. This advances the host and toolchain evidence for F06.
Exact-head GitHub routing, fallback and runner cleanup still require
their own tests after LDR-09.

Portable Linux amd64 layouts for MongoDB 7 and Redis 8 Alpine passed
manifest, configuration and layer verification without extracting or
running containers. These are fixture candidates. The checked Ubuntu
Noble channel still ends at the signed `20261017` release, outside the
30-day UI/Full gate. F09 still needs compliant media, the isolated
fixture sequence and in-guest acceptance. The current isolated Full
workflow declares Redis as a job service, so its startup still needs
to be moved behind the guest-identity check before isolated routing.

## Candidate completed

- Earlier Economy phases: scoped native/Assistant and targeted tests; consolidated
  UI/security/operations; registry/cost monitor/profiles/Task Center integration.
- Admission VM live acceptance: PR 472, run 45870722047, attempt 1,
  job 140085123210, runner 24, 33-second successful job and local cleanup.
- Lifecycle unregistered real VM probe: 76.59 seconds, successful cleanup;
  offline lifecycle fixtures. The owner subsequently supplied the dedicated host-only credential;
  managed registration and teardown passed in PR #473 (see evidence below).
- New route: one immutable snapshot per CI attempt. Isolated Admission requires
  both readiness and QUANGIT_LAB_DR_READY plus a short-lived lease for exact
  repo ID, PR number, head and base SHA, CI run ID, attempt and runner ID.
  Otherwise the hosted step runs. No lease is created automatically.
- Read-only reservation planner (scripts/ci-admission-reservation.py) validates
  a completed latest exact-head CI run, the managed lifecycle journal, exactly
  one idle online labeled runner, and unchanged PR snapshot; proposes a lease
  for the next all-jobs rerun, with TTL <=1800s. No GitHub settings writes.
- The isolated job checks its actual assigned runner ID/name and run attempt
  using GitHub job metadata. Wrong assignment, unavailable data or a skipped
  required step blocks success. Actual attempt-specific metadata shape was
  checked against the historical probe job; the new route itself has not run live.
- Trusted Auto Merge now additionally requires strict shadow evaluator evidence,
  including exactly one completed hosted or isolated admission path. It retains
  existing gates for compatibility; the additional read checks may increase
  merge evaluation overhead until live equivalence is proved.
- Code Editor candidate verifies complete exact-attempt job inventory, Fast
  hosted feature-admission step, native job and stronger profile labels.
  Full CI label is not silently downgraded by the editor. PR eligibility and
  production deployment authority are not expanded.
- UI and Full CI new routing require QUANGIT_LAB_DR_READY in addition to their
  role readiness flags; automatic Admission Shadow also requires this flag.
  Owner manual read-only shadow assessment is still possible after the workflow
  exists on trusted main. The flag is a sign-off control, not independent proof
  that LDR is actually complete.

## CI-only unresolved work / owner dependencies

| Work | Next action / acceptance |
| --- | --- |
| Automatic lifecycle registration | **Passed live** in PR #473 (see evidence below). Continue with queue/reservation acceptance; never reuse production token. |
| Reservation and queue availability | Read-only reservation planner additionally needs Actions read and Pull requests read plus repository Administration read. Verify managed idle runner, lease expiry, exact attempt, mismatched assignment, concurrent PRs and lost guest. A reservation is not a persistent scheduler or a guarantee of availability. |
| One-shot activation | After LDR sign-off, set per-role flags deliberately. For Admission, register a fresh ephemeral runner and generate lease for the next all-jobs CI rerun; update repository variable only with explicit owner authorization; clear it after use. Do not set global readiness alone. |
| Offline fallback | Missing/expired/mismatched lease selects hosted. If a selected runner disappears after route selection, the queued job cannot silently succeed. Clear lease/readiness and cancel/rerun all jobs on the same head after operator review. A queued job may remain pending until cancelled; automatic watchdog is not implemented. |
| UI / Full CI | Role-specific fresh guest, dedicated toolchain and Docker inside Full CI guest only; actual Chromium/Mongo/Redis/full-regression load and capacity proof. Shared VPS3 runner must not be granted Docker access. LDR workstream handles portable reconstruction. |
| Event-driven admission | Read-only shadow is not a required status check. Compare event order, failed/rerun/cancelled/missing evidence and all merge paths before reducing polling. GitHub Free private cannot enforce paid-plan branch protection; preserve existing polling and gates until equivalent protection is demonstrated. |
| Code Editor compatibility | Candidate fixes the App-specific hosted admission and release provenance; exact App identity, source scope, exact attempt, and independent main/lab evidence required. Live App publish/merge remains unverified. See Code Editor section below. |
| Main cutover | Explicit authorization, review candidate diff and non-main workflow proof; legacy gate-compatible PR, exact-main lab and production gate. Do not dispatch release, merge or deploy just to prove isolated routing. |
| Cost and UI | Verify actual GitHub billing (not observed elapsed minutes) before/after; Admin monitor sampling remains opt-in; live dashboard/task integration acceptance pending deployment. |

## Reservation procedure (future authorized use only)

Run the reviewed planner as root from a root-owned directory containing the
reviewed lifecycle and reservation scripts. Use a separate scoped credential
file (0600/0400) with Administration read, Actions read and Pull requests read,
restricted to this private repo. Do not print credentials or pass them in argv.

    python3 ci-admission-reservation.py --credential-file /root/quangit-admission-read.token --pr <PR> --run-id <COMPLETED_CI_RUN>

This prints only a non-secret JSON lease. It must be produced during a live
managed registration (the lifecycle journal has phase registered). It does not
write repository variables. After LDR sign-off and explicit approval, an owner
can set QUANGIT_ADMISSION_RUNNER_LEASE to that JSON, enable the two readiness
flags, and rerun all jobs of the exact CI run before expiry. GitHub run attempt
increments; a partial rerun might retain old route output and is not accepted
as a reservation procedure. Clear lease after job completion; if the runner
disappears, clear and rerun hosted. Do not automate repository-variable writes
using the runner management PAT without separately reviewing that permission.

## Compatibility workflow retirement audit

The 13 retained workflows correspond to the following consolidated targets:

| Consolidated workflow | Legacy filenames |
| --- | --- |
| ui-ci.yml | ui5-media.yml, ui6-admin.yml, ui7-user-addon.yml, ui8-polish.yml, ui9-regression.yml |
| security-ci.yml | admin-device-trust.yml, credentials-browser.yml, registration-policy.yml |
| operations-ci.yml | incident-center.yml, repair-center.yml, cleanup-cron.yml, management-automation.yml, nc-operational-upgrades.yml |

Static source reference audit on candidate:
- Each legacy path appears in its own migration trigger, consolidated path
  scope, ops/ci-consolidated-suites.json and ops/ci-required-suites.json.
  Preserve historical mapping if needed for audit while removing only active
  dispatch/required-suite references after proving consolidated equivalents.
- scripts/production-updates.php tracks ui6-admin.yml and incident-center.yml
  alongside consolidated paths. Keep history compatibility, verify no new
  dispatch or merge dependency remains.
- scripts/release-hygiene.js checks credentials-browser.yml npm ci; migrate
  assertion to security-ci.yml (and retain actual locked-install evidence).
- test/unit/ci-auto-merge.test.js checks legacy credential workflow behavior;
  test/unit/ci-free-cutover.test.js and ci-required-suites.test.js refer to
  nc-operational-upgrades.yml migration/rename scope. Update to verify
  equivalent coverage, not delete assertions.
- docs/DEVELOPER_TOOLBOX_P2_B.md mentions ui7-user-addon.yml historically.

Before deleting any file: inventory actual original vs consolidated test
commands, fixtures, job names, triggers and workflow dispatch consumers;
prove exact-head/attempt evidence, manual equivalents and all mandatory
assertions in live acceptance; migrate trusted main/editor consumers; then
delete legacy workflows in a dedicated reviewed commit with rollback. No
deletion in this candidate.

The Operations candidate now includes `workflow_dispatch` alongside
UI and Security. It uses the existing all-suite manual selector and
`contents: read` permission. Static tests cover all three groups and
the 13 compatibility files. Manual GitHub dispatch and runtime parity
remain separate acceptance steps.

## Final sign-off

Local validation of this candidate: 155 Node regression tests, including
the 12 Python lifecycle and 5 Python reservation fixtures via wrappers;
746 registry files. Test selection is a targeted regression, not Full CI.
Validate the exact Git tree, YAML and explicit Bash/PHP syntax, project static
and hygiene checks. No live new lease, official readiness flag, managed
registration, UI/full guest, backup/restore or official billing comparison
has been performed. LDR remains a separate conversation/workstream. This
checklist is the CI handoff, not authorization to activate or deploy.


## Managed Admission lifecycle live acceptance (2026-11-27 ICT)

- Owner-supplied dedicated host-only management credential: private root-owned file mode 0600. Canonical private repository identity and runner inventory passed. Previous ephemeral runner ID 24 was absent; the two established runners IDs 22 and 23 were online and idle.
- Managed VM lifecycle registered ephemeral runner ID 25 (`qit-admission-2aba9a41baaaba90`) automatically through the registration-token API. No manual registration token entered and no production token used.
- Non-main PR #473, head `beb3366a7d8ff924d4da2ede5fa9c758cabaebdb`, targeted `ci/admission-lifecycle-live`. GitHub run 45876868737, attempt 1, job 140106050699, assigned runner ID 25. All six job steps succeeded; job duration 31 seconds. The probe exercised the hardened guest checks, exact private checkout, read-only API and four admission test files (including lifecycle and reservation fixtures).
- Lifecycle process exited 0 in 139.79 seconds, with VM_BOOT_PASS, VM_TOOLS_PASS, VM_PREFLIGHT_PASS, registered runner ID 25, EPHEMERAL_REMOTE_AND_LOCAL_CLEANUP_PASS, VM_CLEANUP_PASS and one_job_consumed. The manager observed remote runner absence after registration and local runner cleanup. Subsequent local status: active=false, overlay=false, state=null, temporary guest key and seed absent, loopback SSH listener closed. Both existing runner listener processes remained present.
- PR #473 closed without merge. No readiness variable, lease, official routing, main merge, production deployment, R2 upload or LDR implementation performed. The probe did not exercise real reservation routing, automatic queue coordination, UI/Full CI capacity or billing savings. A separate post-run runner inventory diagnostic was blocked; remote absence is evidenced by the lifecycle manager's completed observation, not a second inventory query.
- Management token remains owner-managed on VPS3. Revoke or rotate when no longer needed; do not archive in ordinary lab snapshots. A separate read-only credential with Actions/Pull requests read plus Administration read is needed for the live reservation planner if those permissions are not present.

## Queue Coordinator & Watchdog candidate

The bounded coordinator is scripts/ci-admission-queue.py. It uses a durable
root-only FIFO journal under /var/lib/quangit-ci-admission/queue, with a maximum
of 32 requests, one VM slot, one hour per request, and idempotency by CI run ID
and next attempt. Only an explicitly enqueued completed unsuccessful owner
PR CI run is eligible. It does not scan or enqueue arbitrary PRs. Enqueueing
does not mean a failed assertion should be retried automatically.

- Snapshot the canonical private repo, open owner non-editor PR, exact
  head/base SHA, labels, branch, CI run and attempt. Require complete latest
  run inventory and complete attempt-specific job inventory. API uncertainty
  is review, not positive evidence; a verified changed PR becomes stale.
- The explicitly invoked provision command requires both DR and Admission
  readiness variables, rechecks the exact FIFO request and starts a bounded
  transient worker. The Lifecycle journal now carries the queue key; only
  the matching worker's online idle runner can receive a lease. No scheduler
  or persistent service is enabled by installation.
- Watchdog tick observes the lease, runner inventory and actual admission
  job. Expired or lost unused leases are terminal. A queued isolated job
  with lost/expired reservation or observed wait >=120s recommends hosted
  recovery. An active job is not cancelled merely because its lease expired;
  wrong runner, lost worker, unknown job timestamp or 25-minute runtime limit
  requires review. Missing job metadata is never a basis to cancel. Finished
  records carry the CI conclusion, not a claim of test success.
- All GitHub operations in the queue are reads. The provision command may
  start only the already-reviewed local Lifecycle worker, which performs its
  existing scoped runner registration/deletion. No variable write, cancel,
  rerun, merge or deploy is implemented in the coordinator. Automatic GitHub
  recovery mutations are intentionally deferred: cancel/rerun APIs are
  run-scoped and require a fresh attempt fence, explicit approval and separate
  Actions/Variables write permissions. Never cancel a healthy running job or
  rerun a changed head. Clear only the matching lease before approved hosted
  rerun; verify the exact current attempt and wait for cancellation terminal
  state. Queue outcome cannot authorize merge.
- Terminal FIFO entries require acknowledgement by exact key, lifecycle
  cleanup and lease expiry before advancing. Uncertain or pending states
  require inspection; no deletion of the journal to override safety checks.

Candidate CLI (root-only; reviewed files must be colocated):
  python3 ci-admission-queue.py status
  python3 ci-admission-queue.py enqueue --credential-file /root/quangit-admission-read.token --pr PR --run-id RUN
  python3 ci-admission-queue.py tick --credential-file /root/quangit-admission-read.token
  python3 ci-admission-queue.py provision --credential-file /root/quangit-admission-read.token --management-file /root/quangit-admission-admin.token --key RUN:ATTEMPT
  python3 ci-admission-queue.py ack --credential-file /root/quangit-admission-read.token --key RUN:ATTEMPT

The read credential needs Metadata, Administration, Actions, Pull requests
and Variables read for the single private repository; do not grant write
permissions for queue observation. Use the separate existing runner
management credential only for the Lifecycle worker. Do not store secrets in
the journal. Status and empty-queue/ack denial may be tested locally without
credentials. LDR implementation and live queue activation remain separate.

## Code Editor GitHub App compatibility candidate

Read-only historical GitHub evidence: PR #460 and #461 were created by
quangit-production-updates[bot], stable user ID 359040838, same private repo ID
1414460988, editor/<24 lowercase hex> branches. PR #461 CI run 45350576936
attempt 1 failed specifically at Verify required exact-head feature suites;
the native and Assistant jobs succeeded, and shared lab run 45350577028 was
skipped by design. PR #460 CI was cancelled. Neither PR was changed.

The candidate now allows this exact App identity in strict hosted feature
admission, only on a same-repo editor branch targeting main. The changed-file
inventory must be complete, and both current/previous names must pass the
same source path scope as the PHP publisher. No workflow/deployment script,
hidden file, or secret path is allowed. Other bots are not admitted. The
general Auto Merge, persistent lab PR runner and isolated routing remain
unchanged; editor branches use their dedicated worker.

The publisher verifies PR author ID/type, branch, repo IDs, SHA/base, open
non-draft state before considering CI and again before SHA-guarded merge.
Only the deliberately skipped shared lab PR workflow is exempt from its
all-triggered-workflows success check. Failure, cancellation, other skipped
workflows, wrong attempt or missing mandatory steps block merge. Full CI label
still cannot be silently downgraded by the editor.

For a merged App PR, the production gate now independently requires full PR
detail with exact merge SHA, fixed App author and merged_by identity, private
same repository, allowed squash-diff paths and latest exact-head hosted PR
CI with named successful steps from the exact attempt. It does not accept
generic bots or editor-shaped branches alone. Existing main CI and mandatory
exact-main VPS3 post-merge lab remain required; no prior PR lab substitution.
Portable GHCR publishing shares the same release gate. The old owner and
historical release owner paths are preserved.

Local mocked API and PHP fixtures exercise success and denial paths, including
wrong bot, public repo, wrong branch, truncated file inventory, renamed
workflow, skipped feature step, stale attempt, wrong merger, prohibited
squash path and missing post-merge lab. The actual App-authored PRs were
read only. Actual App merge actor metadata and complete editor publish
on trusted deployed code remain unverified: require separately authorized
non-production App test or carefully controlled release after cutover.
Do not use the production App key to create a test PR here. No changes to
production, active runners, readiness flags, existing PRs or LDR implementation.

## Isolated UI role candidate

See CI_UI_RUNNER.md. The UI-only lifecycle serializes with Admission and
prepares Chromium and offline dependencies without host Docker or MongoDB.
UI gets its own exact-attempt lease and actual runner identity check; the
database test files remain hosted. No readiness flags enabled; live official
routing and LDR remain gated. A role-specific queue/lease planner is still
required before enabling automatic routing.


## Live isolated UI acceptance — 2026-11-27 ICT

- PR #474 targeted ci/ui-runner-ready, not main; corrected probe head
  b59bc22e11be6a23d3cf886f085f0c5f04251c62. Initial probe YAML produced
  two zero-job validation failures before runner execution; removing the
  case-insensitive duplicate NO_PROXY/no_proxy environment declaration
  resolved the issue. Check-suite diagnostic access was unavailable, so
  the exact validator message was not independently retrieved.
- GitHub run 45881309312, attempt 1, job 140121049715, runner ID 26
  (qit-ui-65edfc850d20431a), completed success, all seven steps successful,
  duration 133 seconds by GitHub timestamps. Exact private checkout,
  npm ci --offline with the pinned lock, KVM/role/no-sudo/no-host-shares
  and all seven distinct real browser files passed. The probe required
  zero failures and zero skipped tests. No MongoDB tests were moved.
- UI lifecycle completed in 266.92 seconds with exit 0, observed remote
  runner disappearance and local credential removal, stopped the VM,
  deleted writable overlay/seed/temporary SSH key, and cleared journal.
  Post-run status active=false, overlay=false, state=null. Loopback SSH
  listener closed and both existing runner listener PIDs remained present.
  No OOM recorded in observed cgroup snapshots during browser testing.
- PR closed without merge. No official lease/readiness or production
  operation, LDR implementation, or Full CI role validation. Actual
  role-specific queue integration and official routing still require
  acceptance before cutover. The 133-second test job is not measured
  billed-minute savings. The read-only media remains a local asset
  pending independent recovery/provenance and patch review.

## Shared Admission/UI queue candidate

The reservation planner and FIFO coordinator now accept an explicit
--role admission or --role ui. Both share the existing root-only queue,
worker unit, lifecycle lock and single KVM slot. Full CI is deliberately
unsupported until its separate capacity and live acceptance gates pass.
No Full candidate files from the earlier VPS-local worktree are included.

The role table binds workflow path, runner name prefix, runner label,
expected job name, readiness flag, lease variable and lifecycle script.
The queue keeps one request key per exact run and next attempt. Conflicting
duplicates, wrong role, dual-role runner labels, unknown role, stale PR
or inconsistent reservation are rejected. Existing schema-1 Admission
journal entries without a role are interpreted as Admission. Role-specific
readiness is checked in addition to LDR sign-off. A queued UI worker must
supply --queue-role ui to the common lifecycle; Admission cannot use that
argument to register a UI runner. The queue-key journal and runner prefix
are checked before proposing a lease.

The same FIFO limits, expiry and operator-reviewed fallback apply to both
roles. No automatic GitHub cancellation, rerun, variable writes, polling
service or official runner activation. An unsuccessful completed workflow
must still be explicitly enqueued; a success is not automatically rerun
for cost measurement. The coordinator does not yet prove that a failed
workflow is safe to retry; the operator must review the original failure.
If a completed workflow had no selected isolated test, a lease may be
unused; no test coverage or billing claim follows from queue completion.

Example after review, LDR and permission acceptance:
  python3 ci-admission-queue.py enqueue --role ui --credential-file /root/quangit-admission-read.token --pr PR --run-id RUN
  python3 ci-admission-queue.py tick --credential-file /root/quangit-admission-read.token
  python3 ci-admission-reservation.py --role ui --credential-file /root/quangit-admission-read.token --pr PR --run-id RUN

All examples are operator-invoked; provisioning is still separately
authorized by exact FIFO key. Read-only token permissions remain Metadata,
Administration, Actions, Pull requests and Variables read. The dedicated
management credential is separate. The read-only credential was not found
at the expected VPS path during this work, so real queue observation and
reservation against GitHub are not accepted. No production token is used.

The prior Full CI candidate remains only at
/tmp/quangit-ci-full.kAC4JT on VPS3 because its GitHub tree creation was
blocked. It is not superseded by this branch; independently review and
preserve that work. Full CI RAM and guest Docker acceptance remain open.

## Event-driven Admission — event fencing candidate

The existing read-only CI Admission Shadow now treats workflow_run as a
wake-up hint, not proof of success. Only allowlisted CI, lab and current
required feature workflows, canonical private repository, exactly one
attached same-repository PR targeting main, and a completed positive
run ID/attempt with a recognized terminal conclusion are eligible. Failed
and cancelled completions may wake assessment; they never imply success.
Lab synthetic merge SHA is accepted only with exact Lab CI head title and
matching PR branch. Events missing PR attachment or with ambiguous PRs
fail closed. Full CI dispatch completion still needs explicit reassessment.

The shadow confirms the event via the current GitHub run and PR API before
expensive checks, rejects stale rerun events, and keeps the exact required
feature suites, native, Assistant, lab and full evidence gates. Complete
run/job inventory is required; duplicate IDs and mixed attempts are
rejected. A positive result re-reads fast, lab, full (when required) and
exact-head feature catalogs and PR policy before returning; a changed
catalog or event blocks the observation. This is NOT atomic merge locking.
The Auto Merge invocation still uses the trusted evaluator without
requiring a shadow event payload; its existing checks and merge fence
are retained.

Each valid event has a stable repository/run/attempt/PR key, and positive
evidence catalogs have a deterministic SHA256 fingerprint. Replay has
no GitHub mutation and cannot reuse a previous ready result. These are
deduplication identifiers, not a persistent receipt store: independent
workflow deliveries may still repeat the read-only evaluation. A durable
receiver/coalescer, replay/reconciliation for missing deliveries, Full CI
dispatch and label changes, and live equivalence measurement are pending.
No polling step removed, no readiness changed, no auto-merge authority
expanded, no new webhook endpoint or credential, no production deployment.

The shadow workflow remains read-only, runs trusted default-branch code,
and is gated by both existing shadow and LDR readiness. Its live execution
requires trusted-main deployment of the reviewed workflow. Additional hosted
shadow invocations and API rereads may increase cost before cutover; no
billing savings are claimed. Do not turn this on as a cost optimization
until comparison with the current hosted/isolated polling path is complete.

## Durable receipt store and reconciliation candidate

Added scripts/ci-admission-receipts.cjs and ci-admission-reconcile.cjs.
The host-local SQLite WAL journal uses synchronous FULL and atomic
transactions. Node 22.23.4 on VPS3 provides node:sqlite (experimental);
no new npm dependency or shared production database. Only normalized
event identity, hash, PR number, run/attempt and observation metadata
are stored, not raw payloads, credentials or logs.

- Ingest verifies the single canonical PR event against the current API
  run and PR before recording the unique repo/run/attempt/PR key. Duplicate
  keys are no-ops; conflicting receipts reject the transaction.
- One dirty work record per PR. New event or changed policy/catalog
  increments generation, invalidating an in-flight claim. Transactional
  claims carry random claim identity and 300-second lease; expired work
  can be reclaimed after restart. Stale claims cannot commit. API errors
  cause bounded retry backoff (30–900 seconds), not positive evidence.
- Reconcile reads the complete eligible open owner PR catalog (main base),
  exact-head run catalog, exact lab title and Full CI dispatch catalog
  if required. Changed SHA/base/labels/run/attempt/status reschedule
  assessment; missing event delivery can be recovered. A stable PR
  catalog and unchanged local revision are required before committing;
  partial or changing catalog cannot retire work. Closed/ineligible PRs
  retire with no observation. Observations refresh after 900 seconds
  when reconcile is invoked. This is not a background schedule.
- tick invokes the existing strict Admission Evaluator and required-suite
  checker with a common read-only API adapter, rechecks policy before/after.
  Stored Ready is an historical observation only; never use it as cached
  merge authorization. The existing auto-merge and production gates,
  polling, 13 legacy workflows and readiness variables remain unchanged.
- Initial limits: 4096 receipts, 128 tracked PRs (including retired),
  16 eligible PRs per reconcile, 1000 runs per catalog, 120 API CLI calls
  and 180-second read budget per invocation. Capacity overflow fails closed;
  operator-reviewed archival/retention is pending, no automatic deletion.
  Reconciliation cannot guarantee a missing delivery is noticed until
  explicitly invoked; no webhook receiver or persistent scheduler yet.

Operator CLI (reviewed trusted files, root-owned private state and credential):
  node scripts/ci-admission-reconcile.cjs status
  node scripts/ci-admission-reconcile.cjs ingest --event-file /root/verified-event.json --credential-file /root/quangit-admission-read.token
  node scripts/ci-admission-reconcile.cjs reconcile --credential-file /root/quangit-admission-read.token
  node scripts/ci-admission-reconcile.cjs tick --credential-file /root/quangit-admission-read.token

Default state directory /var/lib/quangit-ci-admission/receipts (0700);
database 0600, do not archive live WAL files by raw copy or include
credentials. A future service must use trusted reviewed code, a dedicated
read-only repository credential and verified gh CLI in the root-controlled
PATH. No live token at expected path and no gh executable in system PATH
were observed, so actual GitHub ingestion/reconciliation remains untested.
No changes to GitHub delivery configuration, services or runner flags.
The disposable CLI smoke used a separate private directory and verified
restart and denial without credential. Twelve local receipt tests used
real SQLite disk databases, including independent connections and a real
worker subprocess exiting before finish. GitHub API calls were mocked.

## Event receiver and scheduler candidate

The receiver (scripts/ci-admission-receiver.cjs) accepts signed workflow_run
completion hints at POST /github/workflow on loopback only. HMAC SHA-256
is checked against exact request bytes. No API token or admission authority
in HTTP process. Bounded spool uses UUID delivery names, durable file write
and exclusive publication (256 files, 256 KiB raw request, 8 active requests,
16 connections). Raw signed envelopes are transient spool data, not receipt
history. Other events are ignored; no public listener or reverse proxy
configuration is provided or activated.

The scheduler (scripts/ci-admission-scheduler.cjs) revalidates envelope
signature and current GitHub evidence, drains up to four deliveries per
pass, reconciles and evaluates one PR with the existing read-only evaluator.
Receipts commit before spool acknowledgement; API failure leaves delivery
for retry. Invalid files are moved to quarantine names without deletion,
and quarantine/orphan counts are reported. A root-only atomic heartbeat
reports ok/degraded/stale (300 seconds). Retention-plan is a dry run only:
counts receipts older than 30 days and retired work, never deletes them.
Heartbeat is an observation interface for future Task Center integration,
not a completed Task Center adapter or independent external observer.

Reviewed templates under ops/systemd/ci-admission (receiver service,
scheduler oneshot service and timer) pass systemd-analyze verify. Timer
runs two minutes after boot and two minutes after previous completion;
240-second service timeout, no scheduler overlap through the timer.
Manual concurrent invocation is not supported. Receiver is a dedicated
unprivileged qit-ci-webhook account; scheduler is root with a separate
read-only GitHub credential. The root-controlled trusted code path is
/opt/quangit-ci/event-candidate. Required spool directory
/var/lib/quangit-ci-webhook/spool must be owned by receiver with mode 0700
under a root-controlled traversable parent; receipt state remains private
under /var/lib/quangit-ci-admission/receipts. Provision two private copies
of the same dedicated webhook secret: receiver-owned
/etc/quangit-ci-webhook/secret and root-owned
/etc/quangit-ci-admission/webhook-secret. Neither secret nor read token
belongs in Git. Existing read-only credential path is
/root/quangit-admission-read.token. Verified gh CLI and scoped permissions
are still required. No user creation, secrets, units, timer, reverse proxy
or webhook installation performed.

Local evidence: five candidate tests use real loopback HTTP, real SQLite
and mock API, covering valid delivery and duplicate, replay after spool
acknowledgement, API retry, heartbeat and dry-run retention. A combined
additional security-test command was denied by tool controls and not
executed; signature rejection, malformed/oversize bodies, symlink/tamper,
full spool and service runtime isolation require further live acceptance.
Spool duplicate delivery ID currently acknowledges existing filename;
conflicting signed bodies sharing that ID need an explicit content
comparison before live cutover. A crash between hard-link publication
and temporary unlink can leave an orphan; operator-reviewed recovery
and retention policy remain pending. A bounded spool can fill, so
reconciliation and operator alerts must be verified. No official
GitHub delivery, credentials, real service activation or billing proof.
All previous readiness, polling, legacy workflows, LDR and release gates
remain unchanged.

## Controlled CI recovery — read-only planner candidate

scripts/ci-controlled-recovery.py accepts only an explicit FIFO head key
and dedicated read credential. It independently reads canonical private
repo, current PR head/base/branch/labels, exact current managed attempt,
complete attempt job inventory, runner inventory and the role's actual
published lease. It re-reads all relevant evidence before returning a
recommendation and rejects a changed local journal. No API mutation,
executor, retry timer, or Task Center action is implemented.

A proposed hosted recovery is restricted to a never-started isolated job
with no recorded steps, matching lease/role and absent or verified offline
idle reserved runner. For queued work require a fresh watchdog
fallback_required observation within 60 seconds and a recorded 120-second
stall. For completed work require explicit startup_failure for both run
and isolated job. Every other job must be completed success/skipped.
Unknown evidence, failed/cancelled/timed-out tests, running jobs, other
unfinished jobs, changed PR or attempt, missing variable, busy or online
runner are review/no-action, not retryable infrastructure proof.
This intentionally leaves many real outages (including UI downstream jobs
waiting on its lab dependency, or timestamps prefilled by GitHub) for
manual assessment. Do not relax those checks without live evidence.

A plan is valid for at most 120 seconds, includes exact IDs, policy and
evidence digests and intended next attempt. It is a recommendation, not
an approval or atomic GitHub attempt lock. Root-only SQLite ledger under
/var/lib/quangit-ci-admission/recovery/plans.sqlite records at most one
recommendation per repo/PR/head/role; identical unexpired replay does not
extend expiry. Maximum 4096 records; no automatic purge or reset. Budget
is consumed when recommending, not when running a mutation. This
deliberately prevents repeated plans after expiry and requires explicit
future policy for reviewed reset. Do not interpret it as measured retry
execution count.

Future executor must obtain fresh evidence and explicit approval, clear
only the matching lease (or verify expiry), review whole-run cancellation
impact, wait for verified terminal state, then use an all-jobs rerun
with hosted route and verify exact next attempt. GitHub cancel/rerun APIs
are run-scoped, not compare-and-swap by attempt. Race windows, ambiguous
write outcomes, permissions and independent recovery must be tested
before any mutation. No automatic retry of test failures or bypass of
release gates. No Full role support. Task Center adapter and external
alerts remain pending.

Nine offline Python tests cover queued/startup classification, policy
fences, runner identity, job inventory and active siblings, persistent
budget and changed evidence. The dedicated read token was not found at
the expected path; real GitHub recovery planning is not accepted.
No official routing, production, readiness, LDR or existing workflows
changed.

## Coordinator observability — signed snapshot candidate

Added root-invoked ci-coordinator-export.cjs and a read-only
ciCoordinator service. Export selects only bounded allowlisted fields
from the local queue journal, lifecycle journal + systemd VM status,
receiver unit state, scheduler heartbeat, SQLite receipt counts and the
latest 20 recovery recommendations. Missing queue source rejects export;
missing other sources are unknown/null. Receiver unit activity is not
proof of webhook delivery. VM status is not remote runner availability.
Queue observation age is tracked separately from export age; old active
entries become unknown in Task Center. Full CI is not enabled or inferred.

The exporter signs the normalized JSON using a dedicated root-only
Ed25519 private key, prints the signed envelope to stdout, and performs
no network or GitHub mutations. The application verifies the exact bytes
with a separately provisioned pinned public key, checks repository ID,
schema, bounds and timestamp, and rejects missing/invalid/future/stale
snapshots. Five-minute freshness window; within-window signed replay is
possible and does not authorize anything. Export is not an atomic
cross-source transaction. Provision root-controlled files/parent paths and
read-only application mounts; never put the signing key on production.
No key generation, distribution, transport, publication timer or actual
production configuration is performed here. LDR/independent observation
remains separate; this is coordinator telemetry, not proof of DR health.

Default disabled. Future trusted deployment configuration:
 CI_COORDINATOR_OBSERVE=true
 CI_COORDINATOR_SNAPSHOT=/trusted/read-only/ci-coordinator.json
 CI_COORDINATOR_PUBLIC_KEY=/trusted/read-only/ci-coordinator.pub
Export invocation on lab after separately approved key provisioning:
 node scripts/ci-coordinator-export.cjs /root/ci-coordinator-signing.pem
Use atomic, bounded, independently reviewed transport of the signed
envelope. Do not transfer queue files, SQLite DB, raw webhook envelopes,
secrets, leases or private key to production.

GET /api/admin/system/updates/ci/coordinator requires updates.read,
rate-limited and no-store. The existing CI Cost Monitor section has an
independent refresh button/panel (Vietnamese/English); telemetry remains
available independently of GitHub cost sampling when a fresh signed
snapshot exists. No billed-minute or savings estimate is derived from
telemetry. GitHub-hosted/self-hosted elapsed time reporting is unchanged.
Task Center registers a read-only ci-coordinator adapter, two supplemental
kinds ci.coordinator.reservation and ci.coordinator.recovery under update
permissions, separate from the frozen 110-activity static coverage audit.
Reservation finished status needs actual CI conclusion; missing evidence
is unknown, expired/stale reservation is skipped (not CI success).
Recovery plans are blocked until expiry then skipped; never represented
as executed retries. No actions exposed. Disappearing entries do not
imply success. Snapshot retention/history limited by underlying journals,
no historical backfill guaranteed.

Local tests cover Ed25519 signature/tampering, stale/future/foreign
snapshot, field filtering, null sources, projection and expiry, adapter
scan and route/UI source contracts. Root-only disposable fixture export
uses actual SQLite and private journal files, not live DBs. No real
signed production transport, browser dashboard session or MongoDB Task
Center reconciliation acceptance; no automatic incident generation,
no automatic recovery actions. Keep existing polling, LDR and release
gates, readiness and production unchanged.

## Joint CI/LDR candidate · 2026-11-27 ICT

Candidate branch `ci/joint-ci-ldr-candidate` starts from exact main
`e041a9bcd58177173b77551a782db97fd1edf71f` and includes CI
`147e4e4c7964f35d06fba98edcfdae4cdccb1fad` and the LDR profile and fixture
follow-ups. The original workstreams remain independently reviewable.
Resolved the two documentation conflicts by retaining the extended CI
evidence and regenerated the union Test Registry to **779 paths**.
All 13 compatibility workflow files are present. The main deployment and
mandatory lab workflow blobs match main. The integrated release verifier
matches the reviewed CI workstream version.

### Evidence on the combined source

- Scoped CI, Admission, LDR, Task Center, Code Editor and release tests on
  Node 22.23.0, PHP 8.4.27 and real age 1.2.1 recorded **270 PASS, 0 FAIL,
  1 SKIP**. The skipped CI exporter root fixture ran separately on VPS3 and
  passed. Project static checks, release hygiene and registry verification
  exited 0. The LDR package fixture was made deterministic on thin-disk test
  machines while keeping the real disk requirement and testing exhaustion.
- **2/2 MongoDB integration tests passed** on a disposable loopback MongoDB
  8.0.38 instance verified by the pinned package and binary digests. One case
  verified CI attempt metrics. The joint case checked signed CI and LDR
  observations, Task Center projection, duplicate suppression, the actual
  HMAC journal and stale input denial. The first joint attempt detected
  missing journal configuration. The rerun used a private fixture journal
  with its own temporary key and the normal journal implementation.
- **2/2 Chromium browser fixtures passed** on the local app and isolated
  MongoDB. Admin Full CI covered vi/en at 390 and 1280 pixels with the
  dispatch adapter mocked. Task Center covered paging, realtime progress
  and settings. The first run reached both assertions but leaked the Task
  Center Chromium process. The fixture now closes it and the rerun exited
  0. Signed observer dashboard acceptance on its independent host remains
  open.

### Release gate · Blocked

| Gate | Verified condition still required |
| --- | --- |
| CI-F06/F07 | CI-F05 passed on VPS3. The F07 receiver and scheduler passed the transient systemd fixture with real GitHub reads. F06 needs exact-candidate routing/cleanup evidence and LDR-09. F07 needs an eligible PR and approved live webhook delivery. [VPS3 runtime evidence](#ci-f07--receiver-loopback-và-scheduler-trên-vps3) |
| CI-F08 | The signed coordinator panel passed on Chromium with real isolated MongoDB in vi/en, including stale and tampered snapshots and an account denied access. Independent signed transport remains open. |
| CI-F09/F10 | VPS3 now meets the single-guest capacity thresholds with KVM, 6 vCPUs, 14,323 MiB available RAM and 75 GiB free disk. Full ISO and fresh signed UI/Full media are pending. MongoDB 7 and Redis 8 Alpine OCI bytes were verified. Runtime parity, actual dispatches and legacy retirement remain open. [VPS3 evidence](#vps3-after-the-capacity-upgrade) |
| CI-F11 / LDR-08–09 | A clean offline guest on VPS3 restored two synthetic files. A separate live R2 test verified the upload/readback permissions and decrypted a third synthetic file. The signed image `20261017` still exceeds the UI/Full patch window. Independent KVM recovery with direct R2 reads, durable key custody, signed restore proof and measured RPO/RTO remain open. [VPS3 restore evidence](CI_LAB_DR_IMPLEMENTATION.md#archive-recovery-in-a-clean-vps3-guest) [Live R2 evidence](CI_LAB_DR_IMPLEMENTATION.md#cloudflare-r2-synthetic-upload-and-readback--2026-11-27-utc) |
| CI-F12–F15 | The joint candidate now includes main `28bc186d` and both recovery suites. Exact-head GitHub acceptance and authorized cutover are pending. Merge and production deployment require all prior gates and evidence on the current exact main. [Main sync evidence](#joint-candidate-sync-with-main--2026-11-27-utc) |

The candidate preserves hosted fallback and release verification. There were
no readiness or lease writes, public webhook setup, runner registration,
production deployment, Full CI dispatch or merge into main. Preserve the
current main and its release evidence until the missing acceptance is
measured. Use the existing rollback path and verify the exact runtime SHA
during an authorized release.

### Joint observer and Admission checkpoint · 2026-11-27 ICT

The joint implementation at `6c9ee55f83fdd8109f9fd60ec2ec72b052eb14ba`
includes the LDR observer lock recovery and the VPS3 CI-F07 evidence.
On Node 22.23.0 with real age and PHP, the targeted Admission, LDR,
CI contract, cutover and release-evidence suites passed 124 tests with
no failures or skips. The first run lacked the dependencies for the
release-evidence suite. The rerun used the separate CI checkout's
dependencies after confirming an identical lockfile. Project static
checks, release hygiene and the 779-file registry passed. Release
hygiene initially reported workspace mode drift on the merged files.
It passed after local modes were restored to the Git index values.
The deployment and mandatory lab workflow blobs match main, and the
release verifier and routing code match the previous joint candidate.

### Joint completion checkpoint · 2026-11-27 ICT

The joint source at `38534d2599efcf18a21093bbc7f488e642aa15db`
includes the signed-image date check, the Admin signed-coordinator
fixture, the stable Task Center browser assertions and the Operations
manual trigger. The 274-case scoped Node run used
`f91af68cfbcdb316a6921d83a02367ae8c785aa2`, with only the browser
header assertion changed since. It passed 273 and skipped the
root-only exporter fixture. That fixture passed
separately on VPS3 against the same exporter and test source. All 68
LDR Python tests passed. The first integrated round needed updated
Python test counts in the Node wrapper. The Task Center browser
fixture now waits for the detail tab and for the deferred header after
navigation. The fresh Chromium/MongoDB run passed all four cases
(two browser and two MongoDB). Release hygiene, static checks and the
779-file Test Registry passed. The three manual triggers were parsed
and 13 compatibility files checked locally.

The latest authenticated main ref was still
`e041a9bcd58177173b77551a782db97fd1edf71f`. Read-only GitHub checks
returned exact-main CI `45952987573`, mandatory lab `45953239263` and
deploy `45953241953`, all attempt 1 and completed successfully. The
four LDR/Admission/UI/Full readiness variables were absent. A fresh
VPS3 read preflight passed all five catalogs. There were 13 open PRs in
the GitHub page for main, and a separate reconciliation produced zero
eligible work rows. The candidate still requires exact-head GitHub
evidence, authorized live webhook and cross-host transport, independent
LDR acceptance and tested isolated routing before cutover. No official
units, leases, runner registration, legacy workflow deletion or
production deployment were part of this checkpoint.

### Main advanced during the VPS3 archive rehearsal

The authenticated main ref advanced from `e041a9bc` to
`28bc186d40f6d997f43ecceb9471ba5c5e30cbf1` via PR #476. Main changed the
CI, auto-merge, deploy and mandatory lab workflows and added two backup
recovery acceptance workflows. The prior exact-main observations above
are historical. The VPS3 guest test exercised the pinned LDR source,
independent of these main changes.

A read-only `git merge-tree` preview for joint commit `e32ada16` against
the new main exited 1. It reported conflicts in `ci.yml`, `auto-merge.yml`,
`ops/ci-required-suites.json`, `scripts/ci-fast.js`,
`scripts/ci-required-suites.cjs` and their two unit test files.
Reconciliation needs to preserve the new required backup recovery
suites and the longer recovery polling budget, alongside the candidate's
exact-head/latest-attempt job checks and hosted fallback. Recheck the
rendered requirements, runner routing and new workflows on the
reconciled source before collecting GitHub acceptance. The existing
joint checkout retained the prior baseline.

### Joint candidate sync with main · 2026-11-27 UTC

GitHub resolved repository ID `1414460988` to `issrsa/myapp`. The candidate
merge commit `b1eaa1f06fac72341d0057e12cfc854f9e6237ef` has parents
`a72ce1fb59003c8e8d44a4d546f986fbd4c21177` and
`28bc186d40f6d997f43ecceb9471ba5c5e30cbf1`, with tested source tree
`603fc7094b4cea63e3ae394c578e52a2ed779905`. This supersedes the merge preview.
GitHub reported successful CI `46039925401`, lab `46040150074` and deploy
`46040153740` for that existing main SHA. Those results cover main only.

Both recovery suites are in the required manifest and trigger admission
assessment. Auto Merge still checks the current PR and requires the latest
exact-head run and its named successful jobs on the exact attempt. Recovery
paths use hosted admission within the 60-minute job budget. The isolated
path retains its readiness, lease and 25-minute job constraints. The
production deploy, mandatory VPS3 lab and both recovery workflow files match
`28bc186d` byte-for-byte. YAML, Bash, project checks, release hygiene and
the regenerated 800-file Test Registry passed.

| Evidence | Result | SHA-256 |
| --- | --- | --- |
| Scoped Node 22.23.0 unit regression for CI, LDR, Task Center and recovery, with real `age` | 409 passed, 0 failed, 1 root-only case skipped locally | `9b42b38692c602c2b4f29d00a55170d8219a072094ee855e54671627a5a6ae0c` |
| CI browser and Mongo integration with disposable MongoDB 8.0.38 and Chromium 156 | 4 passed, 0 failed, 0 skipped | `89828aeded3607f0a09989136d88ddb7ef4dc323c14700a99908d9c535d200ae` |
| Recovery browser and HTTP contracts with a disposable MongoDB 8.0.38 replica and Chromium 156 | 10 passed, 0 failed, 0 skipped | `d38c98c2a796f8256d45dfc839a536323b7799e7fcacdf310dd3595ab6fae2cc` |
| Python recovery host unit suite without root | 51 passed, 0 failed, 16 privileged cases skipped | `55fe94aafe5b565f174003fcf116d90a23288a719753a8c3892775cd492b301c` |
| VPS3 disposable root fixtures with Node 22.23.4 and Python | Exporter 1/1 and `VolumeConfinement` plus `SnapshotLifecycle` 16/16 passed | `869ff76f43b3b3ca365ad7834df5654e286340b87767ccca78794609a94cfdcb` (source transfer) |

The first scoped run exposed a missing backup suite event in admission shadow
and a YAML assertion tied to a single-line predicate. Both were corrected. The
first broad run used a restrictive inherited umask and omitted `npm` from PATH.
Re-running with the standard test umask and npm resolved both failures. The
hosted recovery workflow still requires its MongoDB 7 run and separate
pruned-image Docker lab on the exact PR head.

The owner subsequently approved one Cloudflare R2 synthetic rehearsal. VPS3
verified a create-only upload, exact SHA-256 readback and write denial with the
restore key. A separate workspace decrypted the bytes received via VPS3.
The independent drill still needs its own direct R2 read, signed completion
and measured recovery. See the
[provider evidence](CI_LAB_DR_IMPLEMENTATION.md#cloudflare-r2-synthetic-upload-and-readback--2026-11-27-utc).

### CI-F12 read-only cutover preflight · 2026-11-27 UTC

On VPS3, the operator command used the dedicated read token, pinned `gh`
and an existing empty owner-only state directory. Provide exact 40-character
SHAs for both remote refs. It checks the canonical repository, reads main and
the joint candidate, verifies ancestry, reads the open PR and repository
readiness variables, and rechecks both refs before printing the result.

```bash
node scripts/ci-admission-reconcile.cjs cutover-preflight \
  --state-dir /root/private-cutover-state \
  --credential-file /root/quangit-admission-read.token \
  --expected-main "$MAIN_SHA" --expected-candidate "$CANDIDATE_SHA"
```

The live check at `2026-11-27T18:47:22.738Z` observed main
`28bc186d40f6d997f43ecceb9471ba5c5e30cbf1` as an ancestor of candidate
`30dcd70cfa1c47d42a7e51ce0c8266b61965fa87`. There was no open candidate PR.
The GitHub repository variables catalog showed all five readiness flags as
absent. It covers repository variables only. The report returned
`readinessAuthorized: false` and had SHA-256
`4cc08c5e7ccfe800fe7f67d05d3fd6bd9fc0a7bb46ac06db4925b2784313245b`.
The predecessor candidate SHA returned exit 2 without emitting a report.
The command made only GitHub GET requests and created no receipt database.

The candidate's focused preflight/admission tests passed 34/34. Local Fast CI
on the isolated checkout selected 19 test files and returned 105 passes,
0 failures and 1 root-only skip. That exporter fixture passed separately
as root on VPS3. The 800-file Test Registry and release hygiene passed.
Fast CI log SHA-256 was
`c628903cad86f45dfbebb65c4fe0cbfc679d33582903e17effbb314d1c1a49a8`.
This preflight supplies ref and configuration evidence. CI-F12 still
requires the runtime gates, rollback evidence and owner approval.

### Pre-merge runner and rollback evidence · 2026-11-27 UTC

The owner requested merge and production deployment after the required
steps pass. GitHub repository `issrsa/myapp` ID `1414460988` reported main
`28bc186d40f6d997f43ecceb9471ba5c5e30cbf1` and candidate
`0d4f65f261efdc0c09a7ace74cf040bf7311b894`. There was no open candidate PR.
Each listed run used that candidate SHA, the working branch,
`workflow_dispatch` and attempt 1. The release dispatch steps were skipped
on the candidate ref.

| Run | Evidence |
| --- | --- |
| [CI](https://github.com/issrsa/myapp/actions/runs/46052637265) | Passed the Kotlin/TLS and AI Assistant MongoDB/Chromium contracts and deploy syntax/static checks. |
| [Recovery HTTP/browser](https://github.com/issrsa/myapp/actions/runs/46052571909) | Passed with disposable MongoDB 7 and Chromium. |
| [VPS3 database transfer](https://github.com/issrsa/myapp/actions/runs/46052641320) | Passed exact-source fence, real disposable MongoDB replica set and transfer integration. |
| [VPS3 Chromium](https://github.com/issrsa/myapp/actions/runs/46052644705) | Passed exact-source fence and real database-transfer browser regression. |
| [VPS3 unit/static](https://github.com/issrsa/myapp/actions/runs/46053114165) | 2,141 passed, 3 failed, 1 skipped. Three regressions were corrected and retested below. |
| [Disposable image recovery](https://github.com/issrsa/myapp/actions/runs/46052568641) | Passed root confinement and the real Docker rollback/rebuild lab. The recovery step took 31 minutes and 37 seconds. |

The focused local release suite on the same SHA returned 42 passed, 0 failed
and 0 skipped for production-gate, release-evidence, controlled-recovery,
migration rollback, auto-merge and Code Editor release checks. Its TAP
SHA-256 was `856725525439122bb9d9e917166a660aec70ca8c67080878cd4e78a89bfce7a8`.
Deploy and mandatory VPS3 workflow files matched main byte-for-byte.
The hosted Docker run verified files-only and database-only rollback without
replacing the other component, frozen checkpoint rollback and crash rescue,
reconstruction of the pruned image, data identity and cleanup of disposable
resources. Its log SHA-256 was
`94e18455a55e35f762c56aebf291176814bc85a20a5578c564dc1d135c5c797a`.
This evidence is tied to `0d4f65f2`, before the locale and contract test fix.

The source-scope audit found 18 distinct workflows and 19 named jobs for
the trusted main manifest, and eight distinct workflows and 15 named jobs
for the candidate manifest. Every selected workflow has a matching
candidate `pull_request` trigger for this diff to main. Actual PR admission
still requires exact-head PR runs with the named jobs on the selected
attempt. Repository Actions lookup returned HTTP 404 for the candidate-only
UI, Security and Operations workflows, so CI-F10 manual dispatch evidence
is still open.

Candidate fix `01905e0ff054194e8f1505fbb68419a6db3a4a47` moved the new CI/LDR
screen text into the managed Vietnamese/English catalogs. It also scoped
the first-run brand-scan exception to the existing signed snapshot protocol
constant and taught the runner contract test to require the exact isolated
Admission job alongside Ubuntu-hosted jobs. The deployment workflow,
production evidence guard and runtime Admission job configuration stayed
byte-for-byte unchanged by this fix.

The focused rerun passed 49 cases with 1 root-only coordinator fixture skip
and 0 failures. That root fixture passed on VPS3 at the corrected SHA. The
focused TAP SHA-256 was
`7a8bc44311eb2cb81852db558ddea8cca766fac603245443fa711b4cf7808861`.
The real Chromium/MongoDB regression passed 4/4 with TAP SHA-256
`8462a9860f433ef7a964c481b03855a5ea45b3f09f2b5f9cea69b56bab2d3679`.
The locale catalogs had 7,654 matching keys. On the corrected SHA,
[VPS3 unit/static](https://github.com/issrsa/myapp/actions/runs/46054471691)
passed with 2,144 passes, 0 failures and one root-only skip covered by the
separate exporter run. The three earlier failures explicitly passed. The
full VPS3 log SHA-256 was
`d8946b0590d9115d4585185e9191f0e7a692ac0cc0a661d3b63a63bbe61b4311`.
[Recovery HTTP/browser](https://github.com/issrsa/myapp/actions/runs/46054475076)
and [GitHub CI](https://github.com/issrsa/myapp/actions/runs/46054478648)
also passed on the corrected SHA, both on attempt 1.

After the locale changes the same audit selected 19 workflows and 20 named
jobs under the trusted main manifest and nine workflows and 16 named jobs
under the candidate manifest. Each selected workflow still matched a PR
trigger. A new clone fetched directly from GitHub, outside VPS3, matched the
corrected SHA, Git tree `6599b107905b4ba1b35817c80252e0e80e9b0c59` and
registry blob queried from GitHub. The clean-tree verifier and 800-file
registry check both passed. The source report SHA-256 was
`8cc609b8035d13ac6fc1b52ad2c8bd08775f88bea2045fb823a50eefa5328306`.
The VPS3 preflight at `2026-11-27T19:19:42.877Z` confirmed the corrected SHA
contains main `28bc186d`, the PR catalog is empty and all five repository
readiness variables are absent. The read-only report SHA-256 was
`5f21e19df49bafb0fe3443165cd2eb97ede76dddc3842d00776e97bb934698f0`.

A workspace outside VPS3 downloaded the synthetic archive directly from R2
and restored the file. VPS3 minted the temporary links. A durable recovery
identity and R2 access held independently of VPS3, a clean compatible host,
an approved current base image and measured role recovery remain required.
VPS3's tooling preflight passed after verifying and extracting signed `age`
to a private test directory. [LDR direct download](CI_LAB_DR_IMPLEMENTATION.md#direct-synthetic-r2-download-outside-vps3--2026-11-27-utc)
[Signed tool preflight](CI_LAB_DR_IMPLEMENTATION.md#vps3-recovery-preflight-with-signed-age-package--2026-11-27-utc)

At this checkpoint, merge and production deployment awaited LDR-08/09 and
exact-head PR acceptance. The manual runner checks supply component and
rollback evidence. The independent drill still needs access from outside the lost
lab, independently held credentials and a signed recovery report. The
latest published Ubuntu Noble base was still `20261017`, beyond the existing
UI/Full freshness window. The checkpoint kept readiness closed.

### Hosted fallback production release · 2026-11-28 UTC

The owner approved a hosted-fallback code release and deferred the
independent VPS drill. GitHub repository `issrsa/myapp` (ID `1414460988`)
recorded PR head `e067a6e261ad8ee9824b5d671f36a9d20b667657` based on main
`80b93609814eeb5cd9c067877c8f279d05907dc0`. The registry had 801 test files.
[PR #478](https://github.com/issrsa/myapp/pull/478)

- Exact-head GitHub acceptance returned 39 passes and two expected skips
  for disabled isolated UI and Admission routes. Trusted-main compatibility
  passed 19 required workflow entries. The strict candidate check passed
  15 workflow/job entries and returned fingerprint
  `857a7cae52f47e5cfb6b05476a8b38c23283a0f8222a89103379e7203b3ee4dd`.
  [PR CI](https://github.com/issrsa/myapp/actions/runs/46100528926)
  [PR VPS3](https://github.com/issrsa/myapp/actions/runs/46100528828)
- UI7 passed on attempt 2 after a browser timeout. Backup Recovery passed
  HTTP and Chromium on attempt 2 after the first runner stopped progressing
  at the browser step and was cancelled. The local isolated recovery browser
  suite passed 4/4 on the same source. Its TAP SHA-256 was
  `4be15d7d260383fe60e46dff9778ce7167c88fc342288b78a3945e6b9a56bd01`.
  [UI7](https://github.com/issrsa/myapp/actions/runs/46100528832/attempts/2)
  [Recovery](https://github.com/issrsa/myapp/actions/runs/46100528943/attempts/2)
- The old Auto Merge callback received GitHub HTTP 406 for the 20,000-line
  diff limit. The tested release includes paginated file enumeration with
  complete-catalog and previous-path checks. A normal SHA-locked squash
  merge produced `e497de367c852b33511fababec46f604f9884acb` at 03:26:10 UTC.
  The merge tree matched the tested PR tree exactly.
  [Old Auto Merge attempt](https://github.com/issrsa/myapp/actions/runs/46102762084)
- Main CI, the mandatory exact-main VPS3 run and the production release
  workflow all passed on attempt 1. VPS3 ran unit/static, a disposable
  MongoDB replica, database transfer and Chromium. Production passed live
  provider smoke at 03:39:42 UTC, and both public health and application
  readiness reported the verified main SHA. The deploy log SHA-256 was
  `ef96dfac558653581fa5f884fd5a84d055cff4794caf320c18a37b79a0922160`.
  [Main CI](https://github.com/issrsa/myapp/actions/runs/46102837070)
  [Main VPS3](https://github.com/issrsa/myapp/actions/runs/46103018461)
  [Production](https://github.com/issrsa/myapp/actions/runs/46103020765)
- VPS3 read-only preflight at 03:27:13 UTC found all five repository
  readiness variables absent and returned `readinessAuthorized: false`.
  CI-F11–F14 still depend on independent recovery and authorized runner
  cutover. LDR-08/09 still require a clean independent host, durable access
  and signed recovery evidence. The official Noble release index still
  listed `20261017` as newest, beyond the 30-day UI/Full CI window.
  [Ubuntu Cloud Images](https://cloud-images.ubuntu.com/releases/noble/)

CI-F10 manual dispatches used the preserved PR branch at `e067a6e2`.
UI and Security passed in hosted mode. Operations exposed a missing
`RELEASE_SHA` on manual dispatch. The Q1–Q4 integration step failed three
cases involving Fleet drift, backup and Redis recovery. The follow-up
uses the exact dispatched SHA and keeps the existing acceptance gate.
Hosted versus isolated parity still awaits runtime activation approval.
[UI](https://github.com/issrsa/myapp/actions/runs/46103119150)
[Security](https://github.com/issrsa/myapp/actions/runs/46103119182)
[Operations failure](https://github.com/issrsa/myapp/actions/runs/46103119457)
[Follow-up PR #479](https://github.com/issrsa/myapp/pull/479)

Operations passed all five suites in a manual hosted run at
`69143c808bcdfe2f56a965088ffff2bdfe121cdb`. The Q1–Q4 job verified
the exact checkout and passed its existing aggregate gate, including the
MongoDB and Redis cases that failed before the fix. The PR Operations suite,
CI and VPS3 all passed on the same SHA. Auto Merge produced
`0ca68a6f26e4cd38220c0615407682273376f53e` at 03:58:28 UTC. Its tree
matched the tested PR tree. Exact-main CI, VPS3 and production passed.
This completes the three CI-F10 hosted manual dispatches.
[Manual Operations](https://github.com/issrsa/myapp/actions/runs/46104091926)
[PR Operations](https://github.com/issrsa/myapp/actions/runs/46104486715)
[PR CI](https://github.com/issrsa/myapp/actions/runs/46104486866)
[PR VPS3](https://github.com/issrsa/myapp/actions/runs/46104486670)
[Main CI](https://github.com/issrsa/myapp/actions/runs/46105345156)
[Main VPS3](https://github.com/issrsa/myapp/actions/runs/46105522672)
[Production](https://github.com/issrsa/myapp/actions/runs/46105525126)

The follow-up verification at 08:24 UTC found main and production at
`899f5d84c765e59d494a8bebb79fb8ffd1dea6e2`, after PRs #481 and #482.
Both CI/LDR PRs are ancestors, and the Operations workflow still matches
the tested fix. The latest production workflow passed. Public health
returned `ok` and application readiness returned `true` on that exact
SHA. VPS3's read-only report at 08:24:53 UTC again found all five
repository readiness flags absent and returned
`readinessAuthorized: false`.
[Latest production](https://github.com/issrsa/myapp/actions/runs/46124139024)

### CI-F08/F10 · Cross-host fixture and consumer audit · 2026-11-28 UTC

The audit verified repository ID `1414460988` and fenced main
`899f5d84c765e59d494a8bebb79fb8ffd1dea6e2` before and after GitHub reads.
All 13 compatibility workflow files were present and used only their own
workflow file as the PR path trigger. Their recorded jobs on PR #478 head
`e067a6e261ad8ee9824b5d671f36a9d20b667657` included successful checks
on the verified attempts. All three consolidated manual runs passed their
required named jobs on exact SHA and attempt. The audit JSON SHA-256 was
`a19097bf0a7768190bb78152a7bb49ae0e0051ff661960591487b996b5fd9e52`.
[PR #478 checks](https://github.com/issrsa/myapp/pull/478/checks)
[UI](https://github.com/issrsa/myapp/actions/runs/46103119150)
[Security](https://github.com/issrsa/myapp/actions/runs/46103119182)
[Operations](https://github.com/issrsa/myapp/actions/runs/46104091926)

The trusted admission manifest selects the consolidated workflows and
retains all 13 legacy filenames as change triggers. The Update Management
allowlist still recognizes `ui6-admin.yml` and `incident-center.yml`.
Release hygiene and the Auto Merge contract test still read
`credentials-browser.yml`. Retirement requires migrating these consumers,
proving isolated parity and receiving separate approval.

An isolated VPS3 directory ran the exact-main exporter and signer against
a disposable queue. Only the signed envelopes and an ephemeral public key
crossed to the separate workspace through the operator tool. A read-only
snapshot file there verified with SHA-256
`6e12532d4805430ce212278551eb1f0066f70d56fa3f8aa862e8786e3c718a38`.
The actual consumer accepted the fresh envelope as `observation_only`.
It rejected the stale and tampered alternatives. The Task Center adapter
projected one synthetic reservation without a retry capability and
rejected both invalid inputs. The transferred sample was observed at
10:07:45 UTC and checked at 10:08:06 UTC. Recurring authenticated delivery
and a live coordinator webhook remain separate work.

The related CI scope, required-suite and coordinator tests returned 20
passes and zero failures in the workspace. The one root-only exporter
fixture skipped there passed separately on VPS3 with the exact-main
sources in a disposable directory and real SQLite fixture files.

# QuangIT — CI Economy / Isolated Runner: bàn giao đầy đủ cho Codex

**Ngày chốt: 27/11/2026, giờ Việt Nam.** Đây là tài liệu bàn giao kỹ thuật độc lập, dành cho Codex không có lịch sử chat. Đọc hết tài liệu trước khi sửa. Không coi trạng thái lịch sử là trạng thái runtime hiện tại. Tài liệu không cấp quyền merge, deploy, thay đổi production, bật readiness hoặc xóa workflow.

## Chuyển chủ repository · 2026-11-28 UTC

GitHub xác nhận `ismd5-1/myapp` vẫn là repository private
`1414460988`, owner ID `362346202`, với `main` tại
`899f5d84c765e59d494a8bebb79fb8ffd1dea6e2`. Đường dẫn cũ hiện chuyển
hướng về cùng repository. Admission lifecycle và preflight ghim slug,
repo ID và owner ID mới. Bộ kiểm thử từ chối identity của chủ cũ và
xác minh truy vấn PR dùng owner hiện tại.

Credential chỉ đọc hiện có trên VPS3 trả HTTP 404 khi đọc Metadata,
Actions, runner, biến Actions và PR dưới slug mới. Cần một fine-grained
PAT của resource owner `ismd5-1`, chọn riêng repository `myapp` với
Metadata, Actions, Administration, Variables và Pull requests ở mức đọc.
Lưu trên VPS3 tại `/root/quangit-admission-read.token`, root sở hữu, mode
`0600`. Sau đó chạy lại `verify-access` và `cutover-preflight` để đọc
các cờ thực tế. Các gate nghiệm thu độc lập vẫn áp dụng.

Trên nhánh CI, 15 ca Python lifecycle và 55 ca Node liên quan đều qua.
Test Registry khớp 803 mục. Bằng chứng Node SHA-256
`a873e66c043437d36d479e90367581dfd110d5bc190ada21c2df463c982383ad`.

Kết quả đối chiếu mới nhất, bằng chứng kiểm thử và trạng thái từng mục CI-F01–F15 nằm trong [checklist cutover](CI_CUTOVER_CHECKLIST.md#cập-nhật-triển-khai-codex--27112026-ict). Các SHA, slug và ước lượng ở phần dưới ghi lại thời điểm bàn giao.

CI-F05 đã pass trên VPS3 với token chuyên dụng và binary `gh` đúng pin. CLI xác minh cả 5 quyền đọc và trả `readinessAuthorized: false`. Xem [kiểm tra trực tiếp](CI_CUTOVER_CHECKLIST.md#ci-f05--preflight-trực-tiếp-trên-vps3).

CI-F07 đã kiểm sandbox systemd tạm trên VPS3 và còn chờ PR đủ điều kiện cùng webhook thật. CI-F08 đã kiểm panel snapshot ký trong Chromium/MongoDB tách biệt và còn chờ transport cross-host. Xem [bằng chứng runtime và Admin](CI_CUTOVER_CHECKLIST.md#ci-f07--receiver-loopback-và-scheduler-trên-vps3).

Sau khi nâng VPS3, dung lượng đủ cho một guest Full CI. Admission offline đã qua diễn tập trên VPS3. Full vẫn chờ ảnh còn hạn, media đã duyệt và nghiệm thu LDR độc lập. Xem [checkpoint dung lượng](CI_CUTOVER_CHECKLIST.md#vps3-after-the-capacity-upgrade).

Nhánh ứng viên liên kết đã đồng bộ `main` tại `28bc186d` và giữ hai suite phục hồi mới của PR #476. Xem [bằng chứng hồi quy và các gate còn chờ](CI_CUTOVER_CHECKLIST.md#joint-candidate-sync-with-main--2026-11-27-utc).

CI-F12 đã kiểm thử preflight chỉ đọc trên VPS3, gồm đối chiếu SHA với GitHub, trạng thái PR và biến readiness cấp repository. Xem [lệnh và bằng chứng](CI_CUTOVER_CHECKLIST.md#ci-f12-read-only-cutover-preflight--2026-11-27-utc).

Đợt kiểm trước merge đã qua unit/static trên VPS3 sau khi sửa ba lỗi, qua CI trên GitHub và có bằng chứng rollback Docker từ SHA trước bản sửa. LDR-08/09 và kiểm thử PR đúng SHA vẫn đang chờ. [Checkpoint trước merge](CI_CUTOVER_CHECKLIST.md#pre-merge-runner-and-rollback-evidence--2026-11-27-utc).

## 1. Mục tiêu, phạm vi, nguyên tắc

QuangIT là hệ thống web Node.js (repo private, PHP bridge quản trị host, MongoDB/Redis, Docker, Admin Dashboard). Mục tiêu CI Economy: giảm thời gian GitHub-hosted, đưa những kiểm tra phù hợp sang runner KVM ephemeral trên VPS lab, hợp nhất workflow, tăng quan sát chi phí và trạng thái. Không hy sinh test, release evidence hoặc an toàn production. Mục tiêu tiết kiệm 70–90% chỉ là mục tiêu ban đầu, chưa có số liệu billing thực tế. Không dùng số file workflow hoặc thời gian job để suy ra tiền tiết kiệm.

- Giữ hosted làm mặc định/fallback. Không bỏ test bắt buộc để đạt tiết kiệm.
- Giữ exact repository, owner, PR head/base SHA, workflow run ID, run attempt, job/step evidence. Không dùng kết quả cũ khi rerun hoặc PR thay đổi.
- Runner ephemeral một job, không mount host, không socket Docker host, không sudo cho tài khoản runner, chỉ dùng fixture độc lập. Không chạy code PR không tin cậy trên host.
- Auto Merge, release gate, Deploy Production phải độc lập với telemetry, receipt, queue và shadow. Một observation Ready không phải quyền merge.
- GitHub Free private: gate nội bộ không tương đương branch protection trả phí. Không giả định quyền quản trị/ruleset.
- LDR (Lab Disaster Recovery) là workstream riêng, không tự ý gộp hay thay đổi. Readiness chỉ bật sau nghiệm thu LDR và runtime.
- Không merge/deploy/cancel/rerun thật/xóa legacy/bật webhook công khai/cài service runtime nếu chưa được chủ repo cho phép cụ thể và đạt gate. Không né chặn của công cụ, không force-push, không xóa dữ liệu/backup, không dùng production làm fixture.
- Không lưu PAT, registration token, deploy key, webhook secret, private signing key, .env, runner credentials, raw payload/log có bí mật lên Git hoặc chat.

## 2. Nguồn sự thật và cách bắt đầu

Repository hiện được xác nhận: **issbase64/myapp**, ID bất biến 1414460988, owner ID 361284320 theo hồ sơ trước (xác minh lại API). Repo từng đổi owner; không áp dụng slug lịch sử làm authority. Main kiểm tra hôm nay:
- main = 2c6576da700d9636ff71773e736501bd1d24b104
- main tree = a5e81ed8a30e8c81a6ba8d6294e7c030e5d77fc4
- **CI branch chứa code đã commit mới nhất: ci/coordinator-observability = 2805d0d15ab7c115cf6ff9cd51e5ce08cf2d6379**, tree f88430221db881d18ec9290fff3f18d98c34b07d. Nhánh bàn giao chỉ thêm tài liệu lên nền này, không chứa hai đợt sửa cục bộ mới hơn.
- LDR branch ci/lab-disaster-recovery = 23b9c6ad5eb519720f740c8a4f9da0ba3f90d550, tree 8b645c7c58c7072a1397edfe90bb20f760b5822e, được đọc ngày 27/11. Không đánh giá mức hoàn thành LDR từ SHA.
- Dùng git fetch, git status, git log, git diff và kiểm tra quyền truy cập thật trước khi làm. Không assume main chưa đổi khi Codex bắt đầu. Đọc docs/CI_CUTOVER_CHECKLIST.md, docs/CI_ECONOMY_PLAN.md, docs/CI_ISOLATED_RUNNERS.md, docs/CI_UI_RUNNER.md nếu tồn tại; đối chiếu file thực tế thay vì chỉ tin tên trong bàn giao.
- Nếu Codex chỉ có checkout GitHub, nó **chưa có** các file thay đổi local bên dưới. Không tuyên bố đã tiếp tục exact tree local khi chưa có access và kiểm chứng. Yêu cầu chủ repo cung cấp bản candidate đã duyệt qua phương thức được phép hoặc đánh giá khả năng truy cập VPS3. Không dùng Codex như đường vòng để thực hiện thao tác đã bị chặn.

### Candidate chưa commit (rất quan trọng)

Đã xác nhận thư mục tồn tại ngày bàn giao:
- /tmp/quangit-ci-migration.ZgozX1 — 12 file thay đổi so với observability; git tree f8a9b36dacad70325fcf905ffb39ade25498e9e2 đã tạo và khớp trên GitHub nhưng thao tác tạo commit bị công cụ từ chối. Không có branch ci/legacy-migration đã xác nhận. Không retry/chuyển công cụ để né chặn.
- /tmp/quangit-ci-final-review.GDqUWR — candidate mới nhất ở VPS3, kế thừa migration; có docs/CI_FINAL_ACCEPTANCE.md và docs/CI_CUTOVER_CHECKLIST.md cập nhật.
- /home/quangit-runner/ci-final-review-validation.drQbYv — bản kiểm thử với Git index, tree **c4f8a60d6e1afab2ff66d3c1b03cdb8b951e56b0** (xác nhận lại hôm nay bằng git write-tree dưới user quangit-runner). Log /tmp/qit-ci-final-review-regression.log: 211 test, 210 PASS, 1 SKIP root-only, 0 fail; 23.524s. Static/hygiene/registry PASS; registry 759 file. Đây là tree LOCAL, không phải commit GitHub.
- /tmp/quangit-ci-full.kAC4JT — Full CI candidate riêng, không nằm trong lineage observability; có source chưa được commit. Một số thao tác Full CI đã bị chặn (guest Docker install/integration/tree creation); không tái thực hiện hay chuyển công cụ để né chặn. Chỉ nghiên cứu phần đã được phép và báo thiếu bằng chứng.
- Các đường dẫn /tmp có thể bị cleanup sau bàn giao. Ưu tiên bảo toàn snapshot source và log đã lọc, không copy credential/VM overlay/DB production. Không tự động dọn dẹp các thư mục này.

## 3. Tiến độ (ước lượng, không phải số liệu tự động)

Khoảng 65% tổng thể CI, không tính LDR riêng. Thiết kế 100%, code 85%, test local 90%, runtime acceptance 45%, cutover 0%. Đây là đánh giá khối lượng công việc, không phải trung bình số học hay release readiness. 210 test PASS không đồng nghĩa toàn bộ test registry đã chạy.

| Hạng mục | Ước lượng | Trạng thái/bằng chứng |
|---|---:|---|
| CI Economy Phase 1–3 | 100% | Candidate source và regression |
| Test Registry | 100% | 759 file local |
| Admission Runner | 95% | Real ephemeral probe, official route mới chưa nghiệm thu |
| UI Runner | 90% | Real browser probe 7 file, official reservation chưa nghiệm thu |
| Queue / Watchdog | 85% | Mock/state-machine, cần API thật |
| Event-driven Admission | 85% | Shadow exact attempt, còn live proof |
| Receipt Store | 90% | SQLite thật, restart/replay |
| Receiver / Scheduler | 75% | Loopback, unit systemd verify; chưa bật |
| Code Editor App | 85% | Policy source; live App merge evidence chưa có |
| Full CI Runner | 40% | Local only, capacity/media/runtime blockers |
| Controlled Recovery | 50% | Planner read-only, executor chưa có |
| CI Cost Monitor | 85% | Elapsed time, không có billing proof |
| Task Center | 80% | Snapshot adapter, Mongo/browser thật chưa có |
| Legacy migration | 75% | 13/13 static; 5 UI fixture chưa chứng minh runtime |
| Final acceptance | 45% | Còn P0 blockers |
| Cutover | 0% | Chưa merge/deploy/retire/activate |

## 4. Lịch sử branch, commit và test

Tất cả là candidate lịch sử; không coi PASS của commit cũ là PASS của HEAD mới. Đối chiếu Git log trước khi cherry-pick; lineage đã tích lũy phần lớn code, không áp dụng lại toàn bộ từng branch.

| Branch/mốc | Commit | Evidence |
|---|---|---|
| ci/economy-phase1 | 6c44a3aeba337bf2ea6ff108047edc11998e520e | Registry/cost nền |
| Phase 2 | d6fb46bad2ed16a7375c267d5c93c0f160fe5514 | Consolidation |
| Phase 3 | 89370ebe63f107c1dac6995e5e8b81a6dd15cdb3 | 135/135 + Mongo fixture 1/1 |
| ci/economy-cutover | Xác minh bằng branch ref | 144/144 |
| ci/economy-free-cutover | e3c07ec2f2c87df4b6ec73fc2a72b0ff64905b70 | 149/149 |
| ci/admission-vm-ready | 0fd4f92ce4b66cdbe3194ab34fde4d78329b266d | PR472 real VM |
| ci/admission-lifecycle | 6d45b8aef7492742f622b44d6f6980b437085a6e | 150/150 |
| ci/completion-candidate | 7ded67fcb7ae57c0f834bdd485737291bbfaf8b0 | Live lifecycle evidence docs |
| ci/admission-queue | 40285f682e035714029a9cf349cca3104e03fe00 | 156/156 |
| ci/editor-app-compatibility | 25aa46b562add39c27c50e3e826f299eb7235811 | 161/161 |
| ci/ui-runner | 9bb0407ef728427b19ff972bfc6a23649c1bc2c | 164/164 + PR474 |
| ci/multirole-queue | 945e16f55cc83bb0c6f153a235860d5066ff8df5 | 170/170 |
| ci/event-admission | c807c198991b25630689f502799b72c3d5053d58 | 177/177 |
| ci/event-receipts | d93c091c27391fa9f692a94d161ddb79b9addd0b | 189/189 |
| ci/event-receiver | 23775d6c14dc3001fac8094419ebc00fb4dfa88f | 194/194 |
| ci/controlled-recovery | 44455e89fd838506066280162dae0e7acfe61f26 | 195/195 |
| ci/coordinator-observability | 2805d0d15ab7c115cf6ff9cd51e5ce08cf2d6379 | 202 PASS, 1 skip (root fixture separately PASS) |
| Local migration | tree f8a9b36dacad70325fcf905ffb39ade25498e9e2 | 207 PASS, 1 skip |
| Local final review | tree c4f8a60d6e1afab2ff66d3c1b03cdb8b951e56b0 | 210 PASS, 1 skip |

Các commit lịch sử chưa được truy vấn lại trong lượt bàn giao này; dùng branch ref và xác minh Git log trước mọi thao tác.

## 5. Hạ tầng và điều kiện hiện tại

- Production đã chuyển sang AWS EC2 (Ubuntu); không can thiệp ở workstream này. VPS2 quangit2 dành test/build APK. VPS3 quangpro là lab/CI, RDC kết nối. Dùng quyền tối thiểu, không giả định Codex có RDC.
- Quan sát hôm nay: 7951 MiB RAM tổng, 5123 MiB available (~5 GiB), không swap, 60 GiB disk available. Full gate cần **8192 MiB available**, 4 CPU, KVM, disk 48 GiB. RAM vật lý 12–16 GiB được đề xuất, không tự ý nâng cấp.
- /root/quangit-admission-read.token chưa có ở thời điểm đọc. gh chưa có trong PATH hệ thống. Chủ repo cần cung cấp token riêng fine-grained cho đúng repo: Metadata, Administration, Actions, Pull requests, Variables read. Không dùng management PAT thay cho read token hoặc tăng quyền ngoài nhu cầu.
- PAT management trước kia có Administration write + Metadata read, hết hạn 7 ngày, file /root/quangit-admission-admin.token mode 0600; không đọc/in giá trị, xác minh expiry/rotate/revoke khi xong. Token đăng ký runner ngắn hạn chỉ truyền SSH stdin, không argv/log.
- Existing installed lifecycle /var/lib/quangit-ci-admission/admin/lifecycle.py; UI candidate cùng thư mục admin/ui-candidate; queue-candidate là bản riêng. Không coi source branch đã được cài đặt. Lần kiểm tra trước VM active=false, overlay=false, state=null; Runner.Listener cũ PIDs 911924/911928 vẫn tồn tại. PID là lịch sử, không dùng để kill.
- Các dịch vụ runner builder/shared lab, RDC, Docker, Mongo fixture và dữ liệu hiện có không được dừng hoặc dọn tùy tiện.

## 6. Kiến trúc CI cần giữ

Source: ops/ci-test-registry.json, scripts/ci-test-registry.js, scripts/ci-fast.js, scripts/ci-workflow-scope.js, ops/ci-consolidated-suites.json, ops/ci-required-suites.json, scripts/ci-required-suites.cjs, scripts/ci-pr-lab-evidence.cjs, scripts/ci-production-gate.sh, .github/workflows/ci.yml, auto-merge.yml, admission-shadow.yml, quangpro-lab-ci.yml, full-ci.yml, ui-ci.yml, security-ci.yml, operations-ci.yml.

Flow: PR exact head -> scope/native contract -> Fast CI + feature workflows + Assistant nếu scope yêu cầu -> hosted feature polling hoặc Admission isolated polling theo lease -> exact lab evidence -> strict admission shadow/Auto Merge -> exact-main release gates -> deploy chỉ khi được phép. Không bỏ polling hiện tại trước khi event-driven chứng minh tương đương. Unknown scope chạy thận trọng, rename phải xét cả hai path. Full mode không được dùng để bỏ bằng chứng bắt buộc. Gate exact latest attempt, catalog đầy đủ, named steps success, không chấp nhận skipped/failed tùy tiện. Quangpro Lab dùng Mongo replica + Chrome thực tế. Theo [chính sách ngày 07/12/2026](CI_POLICY.md#dùng-lại-lab-ci-của-pr-sau-merge--2026-12-07), production gate giữ exact main CI và provenance PR, xác minh lại Lab PR cùng cây mã để dùng lại hoặc yêu cầu Lab main khi không đủ điều kiện. Lỗi API chặn phát hành; lượt Lab main chưa đạt không được che bằng kết quả PR. Full CI vẫn thủ công.

CI Cost Monitor: models/CiRunMetric.js, services/ciEconomy.js, /api/admin/system/updates/ci/registry và /ci/cost. Lấy sample có giới hạn, latest 30 runs, max100 jobs, cache60s/5m, TTL90d, mặc định auto sample OFF. Elapsed hosted/self-hosted không phải billed minutes. Task adapter UP06 runtimeVerified false.

## 7. Admission lifecycle / reservation / queue

scripts/ci-admission-lifecycle.py, ci-admission-reservation.py, ci-admission-queue.py, ci-ui-lifecycle.py, ci-admission-route.cjs, ci-admission-job.cjs. Root-managed state, root-only token, shared FIFO/slot, atomic journal + flock. Queue key run_id:nextAttempt, role admission/ui, max32, deadline 1h. Reservation TTL tối đa 1800s, exact PR repo/head/base/labels/current attempt, one idle matching runner. Không tự tạo lease GitHub, dispatch hoặc rerun. Gate role-specific readiness + QUANGIT_LAB_DR_READY. Đối chiếu tên biến workflow với ROLES trước dùng.

- Admission: quangit-admission-isolated, qit-admission- + 16hex, workflow ci.yml, job Exact-head feature admission (isolated), QUANGIT_ADMISSION_RUNNER_READY / QUANGIT_ADMISSION_RUNNER_LEASE.
- UI: quangit-ui-isolated, qit-ui- + 16hex, ui-ci.yml, job UI isolated lab checks, QUANGIT_UI_LAB_READY / QUANGIT_UI_RUNNER_LEASE.
- Full không được phép đi qua multi-role queue.
- VM admission 2 vCPU/2 GiB guest, memory limit2800MiB, disk16GiB; UI 3GiB guest/3800MiB host limit, >=4800MiB free, chung slot/port 43182. QEMU account riêng, KVM, restricted SLIRP/CONNECT GitHub allowlist, readonly media, root marker; qitrunner không sudo, qitadmin SSH key riêng. No host shares or Docker socket.
- Watchdog: queued stall 120s -> fallback_required chỉ recommendation, active job không cancel vì lease hết hạn, lost runner/mismatch -> review; finished dựa conclusion thật. Ack terminal và cleanup; cần thêm remote lease fence.
- Cần kiểm tra worker_active và VM.active có xử lý activating/deactivating/unknown hay không; không coi is-active exit nonzero là an toàn để tạo VM/cleanup. Kiểm tra --queue-role enforcement và shared role recovery; kiểm tra cleanup absence, credentials artifacts, consumed-before-first-poll race. Không sửa installed service trực tiếp.
- Local final review đã thêm runner.name context, strict exact job name/prefix/ID, complete attempt inventory, dual-role rejection, UI identity trước npm, UI route/job scripts vào scope + required gate. Chưa có commit/live official route.

### Bằng chứng runtime đã có

Admission real PR473 (non-main base, closed unmerged): run 45876868737 attempt1 job 140106050699 runner25 qit-admission-2aba9a41baaaba90, 6/6 steps 31s; lifecycle 139.79s, boot/tools/register/remote+local cleanup PASS, one_job_consumed, no overlay/journal/key/seed left. Probe PR472 trước đó runner24 cũng PASS; không phải official route production.

UI real PR474 (closed unmerged): run 45881309312 attempt1 job 140121049715 runner26 qit-ui-65edfc850d20431a, 7/7 steps 133s, lifecycle 266.92s PASS, actual 7 browser files fail0 skip0. Hai run đầu zero-job validation fail do duplicate proxy env; đã sửa và kiểm thử thành công. Code commit 4c310a69c395fe516a08e3110f03259649c1bc2c, docs commit 9bb0407. Không dùng probe để tuyên bố official reserved identity mới PASS.

UI media: Chrome for Testing 154.0.8037.57, authenticated APT packages (70 deb), offline npm cache 670 packages, media manifest ops/ci-ui-media.sha256; ISO /var/lib/quangit-ci-admission/vm/ui-tools.iso SHA256 cbc78cea3d4120839b3e7715fd7b93ad9c7a4def016212367afe96d7e9a3c999. Local pins không tương đương vendor signature. UI guest dùng dpkg-deb extraction + missing DSOs isolated path, không thay core libs, DOM smoke. Không dùng APT trusted=yes hoặc bỏ verification.

## 8. Full CI (chưa tích hợp)

Local candidate riêng tại mục 2, 170/170 regression + 4 capacity tests. scripts/ci-full-lifecycle.py, ci-full-guest-install.sh, full-ci-redis.sh, ops/ci-full-media.sha256, docs/CI_FULL_RUNNER.md; thay đổi base lifecycle capacity ở branch local. Full ISO chưa build. Guest 6144MiB, cgroup7168MiB, 4cpu, disk40G, wait14400/runner16200, available gate8192MiB. Docker archive, Mongo7/Redis fixtures chuẩn bị local; upstream provenance/patch, image digest/platform/config và actual Docker load chưa xác minh. Không chạy blocked guest installer hoặc push blocked integration qua đường khác. Không đụng host Docker.

full-ci.yml vẫn hosted mặc định, release full evidence cần named job Full regression checks và các step Validate release checkout, Run full checks, Run production public browser smoke. Cần thiết kế riêng non-production isolated Full workflow, read-only permission, exact lease, offline verified dependencies, Redis/Mongo isolated within guest, timeout alignment, tránh services start trước isolation validation. Không thay đổi release path khi chưa có evidence. Thực tế Full test gồm release:check, integration, browser, nhiều fixture replica/transaction. Không giảm test hoặc dùng swap như cách lách capacity gate.

## 9. Code Editor GitHub App

scripts/ci-editor-policy.cjs, ci-required-suites.cjs, scripts/production-updates.php, ci-production-gate.sh. Cho App PR scope code editor đã xác minh stable bot ID 359040838/type Bot, editor/24hex, canonical repo IDs, path allowlist (mirror PHP), rename hai phía, max path/file limits, exact head/base. PR460/461 lịch sử bot thật, CI không đủ thành công toàn bộ; chưa actual merge App. Không mở rộng owner allowlist; Auto Merge vẫn chỉ owner policy. Cần kiểm tra PHP mirror, merged_by bot metadata thật, exact squash diff, exact run attempt/required named steps, post-merge exact-main CI + lab. Không bypass Full label, skip khác hoặc deployment provenance.

## 10. Event-driven / receipts / receiver

- scripts/ci-admission-event.cjs + ci-admission-shadow.cjs: workflow_run chỉ wake-up hint, canonical private repo, unique attached PR, exact run ID/attempt/current API, title Lab CI <head> cho synthetic merge SHA. Stable event key và catalog SHA256 fingerprint. Re-read run/PR/catalog trước Ready. Invalid/stale/ambiguous fail closed. Shadow read-only; auto-merge caller vẫn strict evaluator. Không atomic merge lock.
- scripts/ci-admission-receipts.cjs, ci-admission-reconcile.cjs: node:sqlite (Node22.23.x experimental), WAL synchronous FULL, durable receipt repo/run/attempt/PR, generation fencing, transactional claim random ID 300s, exponential backoff30–900s, reconcile policy/catalog/PR list + local revision, refresh15min. Max4096 receipts,128 work incl retired,16 eligible PR per batch,1000 runs,120 API CLI calls/180s. Retention chưa tự xóa. CLI status/ingest/reconcile/tick. Root state /var/lib/quangit-ci-admission/receipts 0700, SQLite0600. Read-only GitHub token path mục 5. 12/12 offline, real process-exit recovery.
- scripts/ci-admission-receiver.cjs + ci-admission-scheduler.cjs: POST /github/workflow loopback127.0.0.1:43183, HMAC-SHA256 raw bytes, no GitHub token in receiver, spool UUID/exclusive fsync, max256 files/256KiB body/8 requests/16 connections. Scheduler verifies HMAC and fresh API, drain4/pass, then reconcile + one evaluation. Ack after transaction; retry leaves spool. Invalid quarantine, stale heartbeat300s, retention dry-run30d, no destructive purge. systemd candidate 3 files in ops/systemd/ci-admission/, receiver nonroot qit-ci-webhook 192MiB, scheduler root 512MiB, oneshot timeout240s, timer2min after completion. No installation/enable.
- Spool /var/lib/quangit-ci-webhook/spool; separate copies of dedicated secret /etc/quangit-ci-webhook/secret and /etc/quangit-ci-admission/webhook-secret; never put values in Git. Trusted code path proposed /opt/quangit-ci/event-candidate.
- 5/5 local loopback+SQLite tests. Additional security-test command blocked; signature rejection, malformed/oversize, spool full, tamper/symlink, runtime isolation not accepted. Duplicate delivery ID currently filename only, must compare signed content; crash before temp unlink orphan; manual concurrent scheduler unsupported. No actual webhook, service, timer or credentials. Don't retry denied tool action. Further security review and allowed tests required.
- Need durable replay/reconcile of missed events, independent monitoring, bounds/retention strategy, API budget/large PR catalog, no lost final event. Don't remove polling until measured equivalent.

## 11. Controlled Recovery

scripts/ci-controlled-recovery.py/.test.py, Node wrapper. Read-only explicit FIFO head and API snapshots. Only pre-execution queued isolated job with exact lease, absent/offline idle runner, no started_at/steps, all other jobs terminal success/skipped, watchdog <=60s and stall>=120s, or explicit startup_failure on completed run and job. Running/test failure/timeout/cancelled/unknown/active siblings -> no action review. Exact role/head/base/run/attempt, re-read jobs/runner/lease and journal. Plan TTL120s, SQLite max4096, one per repo/PR/head/role, replay doesn't extend expiry. Budget counts recommendations not actual retries. Nine offline tests.

Executor NOT implemented. Future first mock-only state machine with explicit approval, fresh fence, clear only matching lease or prove expired, wait terminal before all-jobs hosted rerun, verify exact next attempt and ambiguous-write outcome. GitHub API run-scoped not attempt compare-and-swap. Do not automate destructive cancellation, retry test failures, or infer stale observation is a safe action. UI downstream waiting often makes planner conservatively deny; don't relax without proof. Task Center execution adapter pending.

## 12. Coordinator telemetry and Admin UI

services/ciCoordinator.js, scripts/ci-coordinator-export.cjs, services/tasks/adapters/ciCoordinator.js, kinds.js, reconcile.js, routers/admin.js, admin-assets/js/admin-updates.js. Ed25519 root-only exporter normalizes allowlisted queue/VM/receiver/heartbeat/receipt counts/latest20 recovery plans. No raw token/lease/log, missing queue fail, missing other sources null. Signed bytes checked pinned public key, canonical repo ID, bounded schema, time freshness300s, future invalid. Within-window replay possible; not atomic across sources and observation only. No private key on prod. Env CI_COORDINATOR_OBSERVE default false; CI_COORDINATOR_SNAPSHOT/CI_COORDINATOR_PUBLIC_KEY trusted read-only paths; actual key distribution/transport/timer not built. API GET /api/admin/system/updates/ci/coordinator requires updates.read, 6/min, no-store. Independent panel in Update Management. Task kinds ci.coordinator.reservation / ci.coordinator.recovery, read-only, separate from frozen 110-activity coverage; stale/expired/unknown not success. Recovery plan blocked/expired not executed retry. No automatic incidents. 8 focused tests, root fixture pass separately. Need real browser, MongoDB task reconciliation, transport and independent health. Audit source paths/status phase names against actual journal; VM service state not proof of remote runner.

## 13. Legacy workflow migration (local only)

13 files retained. UI: ui5-media.yml, ui6-admin.yml, ui7-user-addon.yml, ui8-polish.yml, ui9-regression.yml -> ui-ci.yml. Security: admin-device-trust.yml, credentials-browser.yml, registration-policy.yml -> security-ci.yml. Operations: incident-center.yml, repair-center.yml, cleanup-cron.yml, management-automation.yml, nc-operational-upgrades.yml -> operations-ci.yml.

Local migration added 18 UI +22 Operations explicit path patterns, synced registry/required evidence. Restored selective operations workflow_dispatch only repair_center, cleanup_cron, nc_operational_upgrades; invalid manual suite denied. Added release hygiene Security CI while preserving legacy check. scripts/ci-legacy-migration-audit.py (PyYAML review host), ops/ci-legacy-migration.json hashes actual workflow bytes and manifests, test/unit/ci-legacy-migration.test.js. Audit13/13, 82 test patterns all match files, UI33 unique files, 8 jobs equal except if/needs, 5 UI file union not fixture equivalence. Final review added all31 nonempty UI scope subsets union proof + route scripts trigger. All rows runtimeVerified=false/deletionAllowed=false. Scope/path changes must not drop required evidence. Manual runs not PR admission evidence.

Need real fixture/browser matrix/timeout/artifact parity, exact job success/skip/cancel, manual dispatch proof, trusted consumer audit. production-updates.php allows legacy UI6/Incident and replacements; release-hygiene/test/unit/ci-auto-merge.test.js legacy credential assertions; required suite/rename fixtures and historical docs. Don't delete until separate approved retirement commit; rollback revert that commit, restore exact blob IDs and consumers. Legacy triggers currently migration-only in candidate; 13->3 mapping not billing savings.

## 14. LDR independent dependency

Branch ci/lab-disaster-recovery separate. LDR01 inventory; 02 clean Ubuntu/x86 KVM preflight; 03 portable builder/shared/ephemeral guest; 04 R2 encrypted age backup (independent key, allowlist, exact manifest/download verify); 05 staged recovery/rollback new runner identity; 06 schedule daily/prechange with retention last good protected; 07 independent observer/heartbeat; 08 clean host drill original unavailable real jobs, teardown; 09 evidence signoff. RPO0 committed code assuming GitHub, mutable fixtures/config <=24h/prechange; RTO admission2h/full4h measured. No tokens/keys/.env/raw payloads/production data/runner creds/VM overlay in backup. Dependency closure/native Mongo/Redis/guest-only Docker and independent scheduler/transport under separate chat/workstream. Readiness stays OFF until evidence. Don't declare LDR complete from branch presence.

## 15. Backlog có thứ tự (Codex thực hiện)

| ID | Priority | Việc / acceptance criteria | Dependency |
|---|---|---|---|
| CI-F01 | P0 | Xác nhận repo/HEAD, review local vs committed source, preserve candidate/log; không mất local patches; report exact tree | VPS access/authorized source |
| CI-F02 | P0 | Audit lifecycle/queue/role/lease safety; fix active/activating ambiguity, exact role CLI, remote lease ack, malformed catalog; regression + mock race | F01 |
| CI-F03 | P0 | Review receiver security, duplicate conflict/orphan/quarantine, bounded queue, timeout/concurrency, retention plan; allowed isolated fixtures, no public endpoint | F01 |
| CI-F04 | P0 | Recovery executor mock-only, approval/expiry/attempt/lease/write ambiguity/idempotence tests, never auto-run real mutations | F02 |
| CI-F05 | P0 | Verify read-only token and pinned gh toolchain, actual API identity/catalog; no management token substitution | owner provisioning |
| CI-F06 | P0 | Real isolated reservation/queue/cleanup exact candidate, Admission then UI one role at a time; preserve hosted if not proven | F02 F05 LDR |
| CI-F07 | P0 | Private receiver/scheduler runtime tests: delivery HMAC + replay + restart + heartbeat + no privilege leakage; actual webhook only approved | F03 F05 |
| CI-F08 | P1 | Signed telemetry transport and actual Admin vi/en browser + Mongo Task Center, stale/unavailable correct, permissions no mutations | F07 |
| CI-F09 | P0 | Full CI capacity/provenance/fixture/runtime review with isolated approved host, exact evidence, no host Docker; do not bypass earlier denial | RAM/LDR/authorization |
| CI-F10 | P0 | Consolidated workflows exact candidate hosted/isolated parity: all 13 mapped suites including real Mongo/Chrome, manual 3 dispatch, gate/consumer audit | F01 F06 F09 |
| CI-F11 | P0 | Independent LDR signoff with evidence, no secret backup | separate owner workstream |
| CI-F12 | P0 | Pre-cutover automated read-only readiness report, all gates and rollback, explicit approval, exact latest main reconciliation | F02–F11 |
| CI-F13 | P0 | Controlled cutover by role, retain hosted fallback and polling until proof; separate approved retirement commit after evidence | F12 |
| CI-F14 | P1 | Compare actual GitHub billed usage and hosted elapsed baseline, no unsupported saving claim; dashboards incidents/retention | F13 |
| CI-F15 | P0 | Review PR, exact-head CI and exact-main release gates, merge/deploy only explicit approval | F13 and release evidence |

Start with F01–F04 and allowed local F08 fixtures, not a new broad feature. Blocked tasks are BLOCKED, not done; report next prerequisite. Keep changes small and reviewable, no automatic code publishing of previously denied candidate. Do not create PR/commit merely to hide local gaps.

## 16. Kiểm thử và cách báo cáo

Use Node22 (/opt/quangit-ci/toolchains/node22/bin on lab), Python3, PHP, PyYAML for offline migration audit. For new checkout use npm ci --ignore-scripts with lockfile and authorized isolated runner. Prior dependency cache /home/quangit-runner/ci-phase3-validation.q7tGGP/node_modules only reusable with exact package-lock SHA; never include cache/credentials in Git. Run unprivileged test user with isolated HOME and NODE_ENV=test, no production env, no host DB.

    node --require ./test/helpers/env.js --test --test-concurrency=2 test/unit/ci-*.test.js test/unit/task-center-*.test.js test/unit/system-ci*.test.js test/unit/system-updates.test.js test/unit/github-center-operations.test.js test/unit/code-editor-publish.test.js test/unit/release-evidence.test.js
    npm run check:static
    npm run release:hygiene
    node scripts/ci-test-registry.js --check

Migration candidate only: python3 -B scripts/ci-legacy-migration-audit.py --check (requires PyYAML); verify report hashes after reviewed changes. Run git index permission checks from exact tree; no global safe.directory override. Root fixture test separately with disposable fixtures only; mark skipped honestly. Prior validation tree uses git init/add and exact tree, not published commit. Regression count 211 = subset, not 759 files all executed. Runtime Mongo/browser/Full/LDR tests separately on clean authorized lab, record actual job/attempt/log/conclusion, no production credentials.

Each milestone report: task IDs, base/head/tree, files changed, commands and exit codes, actual pass/fail/skip, evidence IDs/logs, residual risk/blockers, explicit untouched production/readiness/legacy state, next task. Separate "source implemented", "offline PASS", "runtime PASS", "signed off". No 100% without proof.

## 17. Prompt khởi đầu dành cho Codex

"Đọc docs/CI_CODEX_HANDOVER.md và docs/CI_CUTOVER_CHECKLIST.md. Đây là repo QuangIT, hãy xác minh main và branch CI, kiểm tra local candidate nếu có quyền, thực hiện CI-F01 rồi tiếp tục CI-F02/F03/F04 theo thứ tự phù hợp. Đối chiếu mã thật trước khi sửa, không tái tạo phần đã hoàn thành. Hoàn thiện tối đa phần không phụ thuộc credential/host mới. Kiểm thử và cập nhật bảng tiến độ với bằng chứng. Giữ nguyên release gate, hosted fallback, LDR, production; chưa merge/deploy, xóa workflow hoặc tự cancel/rerun. Không lách thao tác bị từ chối. Nếu thiếu candidate local, quyền truy cập hoặc credential, ghi blocker rõ và làm phần độc lập có thể kiểm chứng trên checkout đã commit."

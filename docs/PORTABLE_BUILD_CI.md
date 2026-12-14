## Máy dựng ảnh GitHub Ubuntu 24.04 · 1.112.0

`portable-build-ghcr.yml` dùng máy ảo GitHub riêng cho từng lượt, không đòi runner cũ hay tài khoản SSH của máy chủ. Trình dựng xác minh lại main, nguồn workflow, Linux X64, tài khoản runner, Docker, Buildx và dung lượng. Bản main mới từ luồng phát hành tự động thay lượt dựng cũ trong cùng nhóm. Lượt thủ công không ngắt lượt đang chạy. Các bước dựng ảnh chỉ có quyền đọc mã và ghi package.

Vẫn phải xác minh digest, revision, nguồn, cache trên builder mới và diễn tập khôi phục. Nếu chưa có ảnh nền đáng tin cậy, có thể tạo ảnh đầu tiên nhưng không cấp chứng nhận khôi phục chéo. Không dùng PAT của Production. Các hướng dẫn đăng ký runner tự quản dưới đây thuộc kiến trúc cũ. Không dùng để cài runner trên VPS ứng dụng.

## GHCR cho repo public và private · 1.109.0

Dùng [cấu hình GitHub App và Actions](ISMD5_REPOSITORY.md) để chọn nguồn, xác định image theo repo hiện tại, đặt cặp SHA/digest để kiểm tra rollback và chọn kênh lưu minh chứng theo visibility. Lần build đầu chưa có cặp rollback không cấp chứng nhận để triển khai.

## GHCR retention log decoding — 2026-11-10

GitHub CLI rejects Actions logs containing terminal color escapes, including when stdout is captured. The receipt reader enables `--allow-escape-sequences` only for the authenticated hosted retention log download, then parses the bytes privately; it never prints or strips the log. Exact timestamped receipt, source/run/attempt/job identity, asset hash/schema and inactive-production checks stay enforced. ANSI-prefixed or malformed receipt records remain invalid. No verifier permissions change; AWS remains in source deployment mode.

## Read-only GHCR evidence visibility — 2026-11-10

GitHub can hide private Draft Releases from a read-only GITHUB_TOKEN even after the trusted hosted retention job created and verified them. The publisher now emits one versioned receipt only after checking the API asset SHA-256. Readers can consume that authenticated successful hosted job log when the draft is invisible, while retaining current-main/private-repo, workflow, run/attempt, required-step, payload hash/schema and inert activation checks. Builder logs and ambiguous receipts are rejected. A visible changed asset still fails; the log fallback cannot mask its error. No workflow permission, registry visibility or production gate changes.

The authenticated receipt is read only from the producer run's completed Ubuntu 24.04 hosted retention job and its successful publication step, never Docker builder output. Logs are bounded to 256 KiB; the exact manifest remains at most 4 KiB. Its bytes and API-verified asset hash are carried in a single versioned record. The canonical private repo ID, successful exact-main workflow, source run/attempt, job/runner identity, image digest and manifest schema are independently checked before writing a 0600 file. Receipts contain only the approved SHA/digest/run/false-activation metadata, never credentials. Draft files stay retained; missing, expired, duplicated or tampered usable evidence fails closed. Historical Actions artifacts and visible valid draft assets remain supported. This is authenticated CI evidence transport, not a new image-signing or production-activation permission.

## Private evidence transport — 2026-11-10

The GHCR build and certificate chain use a separate `retain-evidence` job on
Ubuntu 24.04 to store small run-bound JSON manifests in a **private Draft
Release**. This avoids exhausted Actions Artifact storage without deleting
historical evidence or changing account budgets. This draft transport applies
to private repositories. A public repository uses a restricted receipt in the
hosted Actions log. Neither flow receives a private signing key or production credential.

Only the hosted retention job has `contents: write` and `actions: read`. The
Docker builder retains Packages write without repository write, and independent
verification jobs remain read-only. A successful producer and every mandatory
runtime/cache/rollback/export check precede retention. Downstream dispatch waits
for both verification and retention success.

`scripts/ci/private-release-evidence.py` checks exact current main, canonical
repository ID and name, trusted manual workflow, run ID/attempt and required successful
producer steps. For a private source it creates one draft per kind/SHA/run/attempt, never overwrites
an asset or publishes the GitHub release. Consumers retrieve that exact draft,
verify uploader/filename/size/API SHA-256 before parsing its strict JSON shape,
and repeat the existing SHA/digest/run and activation-denial checks. Legacy
successful run artifacts remain supported; a corrupted available artifact does
not silently fall back to another proof. Missing/changed evidence fails closed.

The four kinds are build, independent, preactivation and admission. Certificates
retain `production_activated=false` and, where applicable,
`activation_authorized=false`. This is metadata retention, not production
activation or a change to the signed standalone b86 installer channel.

# ISMD5 Portable Build & CI — GHCR

## Mục tiêu

VPS3 chỉ là máy **thực thi**; không phải nơi duy nhất lưu Docker image hoặc BuildKit cache.
Khi chuyển VPS, chạy lại bootstrap, đăng ký runner mới với role `ismd5-builder`
và tiếp tục sử dụng image/cache đã lưu trên GHCR. Không hardcode IP hoặc hostname VPS3.

**Trạng thái ban đầu:** Đây là giai đoạn chứng nhận build. Chưa đổi `deploy.sh`,
`docker-compose.yml`, Fleet hay VPS1 Production. Không deploy tự động image chưa được
thử trên lab và kiểm tra rollback.

## Kiến trúc

- GitHub `main` là nguồn release có provenance: Fast CI, native CI, VPS3 lab.
- Workflow `.github/workflows/portable-build-ghcr.yml` chỉ cho phép
  `workflow_dispatch` trên HEAD `main` có SHA đầy đủ, qua release gate.
- Job build chạy trên runner **riêng** với labels
  `[self-hosted, Linux, X64, ismd5-builder]`.
- GHCR lưu image `ghcr.io/<owner>/<repo>:sha-<40-char-commit>` và
  cache `ghcr.io/<owner>/<repo>:buildcache-main`.
- Image phải được pull theo digest `ghcr.io/<owner>/<repo>@sha256:<64-hex>`,
  không triển khai bằng tag trôi nổi `latest`.
- Cache BuildKit registry `mode=max` sử dụng lại sau khi thay VPS.
  Cache tag có thể được cập nhật trong mỗi build; các image release theo SHA
  không được ghi đè sau khi chứng nhận.

## Chuẩn bị VPS mới (Ubuntu / Debian / AlmaLinux)

Yêu cầu: Linux x86_64, Docker Engine + Buildx, `curl`, `python3`, `tar`,
`sha256sum`, ít nhất 15 GiB trống trong filesystem của Docker.
Hãy cài Docker qua repository chính thức trước nếu máy chưa có.

Copy/clone repository về VPS có quyền đọc code (qua deploy key đọc hoặc
GitHub CLI; không đưa token vào lệnh shell công khai).
Sau đó từ root thư mục repository:

```bash
sudo bash scripts/ci/portable-builder-bootstrap.sh --check
sudo bash scripts/ci/portable-builder-bootstrap.sh --prepare
sudo bash scripts/ci/portable-builder-bootstrap.sh --register
```

`--prepare` tự tạo tài khoản `ismd5-builder` riêng với runner kiểm thử
`ismd5-runner`, tải GitHub runner chính thức và **bắt buộc kiểm tra SHA256**.
`--register` nhận registration token một lần từ
`https://github.com/<owner>/<repo>/settings/actions/runners`, nhập kín tại terminal.
Token có thời hạn; KHÔNG gửi qua chat, commit, log hoặc .env.
Đây là bước xác thực thủ công cần làm trên mỗi VPS mới nếu GitHub API
không được ủy quyền để phát token đăng ký runner.

**An toàn:** tài khoản builder thuộc Docker group (quyền tương đương root
trên máy build). Không đặt nó trên VPS1, không cấp secrets production, không
dùng cho PR từ fork/nguồn không tin cậy, không chia sẻ `~/.ssh` của CI.
Tài khoản runner kiểm thử đang dùng phải tiếp tục **không** thuộc Docker group.

## Chứng nhận GHCR

1. Kiểm tra runner `ismd5-builder-<hostname>` online trong GitHub Actions.
2. Chạy thủ công workflow `Portable Docker Build (GHCR)` trên `main`,
   nhập đúng 40-char HEAD SHA (không phải commit đã cũ).
3. Đảm bảo release gate PASS, Buildx build + GHCR push PASS và log có
   digest sha256.
4. Xác minh quyền đọc image private từ môi trường lab **không có secrets
   production**, kiểm tra label nguồn/revision và chạy smoke test bằng digest.
5. Kiểm thử BuildKit cache từ máy/runner mới bằng cùng `buildcache-main`;
   xác minh cache hit, không giả định cache hit nếu thiếu log.
6. Chỉ sau đó tạo PR riêng để chuyển `deploy.sh` sang `docker compose pull`
   bằng digest, giữ migration, Fleet, rollback và readiness nguyên vẹn.

GHCR có thể yêu cầu kiểm tra quyền của GitHub Packages với repo đã chọn khi xuất bản lần đầu. Workflow dùng token ngắn hạn
`GITHUB_TOKEN` với quyền `packages:write`, không lưu PAT cố định.

## Thay VPS3

1. Xác định runner cũ đã offline, gỡ/disable đúng runner ở GitHub.
2. Chuẩn bị VPS mới bằng 3 lệnh bootstrap ở trên; đăng ký cùng role
   `ismd5-builder`, không cần cập nhật IP trong workflows.
3. Nếu VPS mới cũng chạy CI hệ thống, cần bootstrap **lab runner riêng**
   và MongoDB/Chromium fixture. Không tái sử dụng tài khoản builder cho lab.
4. Khi kiểm thử và GHCR pull thành công, runner mới nhận job build.
   Nếu không có builder online, build/release phải **fail closed**, không
   tự build trên VPS1.

## Chính sách dung lượng

- Máy build lab nên có >= 15 GiB trống trước job; BuildKit container giới
  hạn 3 GiB RAM, 2 CPU, tối đa 2 solve song song.
- GHCR remote cache là nguồn cache bền vững; cache cục bộ không bảo đảm tồn tại.
- Thiết lập GC bằng builder-specific prune/retention sau khi đã có evidence.
  Không chạy `docker system prune --volumes` hoặc prune toàn bộ VPS3 vì máy
  đang chứa test fixture và các project standalone.
- GHCR storage/băng thông và retention phụ thuộc chính sách tài khoản GitHub.
  Không giả định dung lượng miễn phí vô hạn.

## Phạm vi chưa kích hoạt

- Chưa thay compose/deploy trên production sang image registry.
- Chưa kích hoạt workflow build tự động sau main CI, chưa tự deploy image.
- Chưa chứng nhận GHCR thực tế hoặc chu kỳ thay VPS.
- Không sửa Fleet Load Balance hay Standalone Installer hiện tại.


## GHCR remote-cache certification — stage 2

On every trusted main SHA build, the builder job must prove all of the following
before it reports SUCCESS:

1. GitHub CI, VPS3 system tests and source provenance pass for the exact main SHA.
2. Builder pushes the digest-pinned image and an independent registry cache.
3. Using its **short-lived GitHub job token**, the runner pulls the published
   private image by immutable SHA-256 digest (not the mutable SHA tag).
4. It checks the OCI `org.opencontainers.image.revision` label equals the
   verified main commit and runs a network-isolated, read-only Node 22 smoke.
5. It starts a completely **new** docker-container BuildKit (not the earlier
   publishing builder), imports `buildcache-main` from GHCR, and checks that
   at least three Dockerfile build stages produce `CACHED` evidence.
6. The test-only verification builder is deleted and the exact pulled digest
   reference removed locally after the check. It does not prune any unrelated
   containers, volumes, images or runner data.

The proof runs without production SSH keys or DB secrets. Failed/missing
private image authorization, wrong revision, corrupted registry cache or
insufficient cache-hit evidence must **FAIL** the GHCR build job, while the
existing production deployment remains independent and fail-closed. The
builder can be replaced and the remote registry cache remains in GHCR.

**Status:** The first production-free GHCR publish on November 6 succeeded
for main SHA `3d1adedf6792908b99e6d2f1080d64d7a902514f`,
OCI manifest digest
`sha256:52370e4e4e7c787890296e342b730265c8fc5a451e67427804cdb9e17dcdf119`.
Its remote cache manifest was exported, but fresh-builder cache-hit evidence
still requires the end-to-end verification from this stage. Do not interpret a
successful initial push as proof that switching the VPS automatically works.

Production must remain on the pre-existing source-built release path until
a separate PR certifies pull-by-digest, Fleet, migrations, rollback and
readiness. CI-only changes should not rebuild VPS1 images.

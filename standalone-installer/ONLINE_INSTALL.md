## Pusher trên VPS cài mới

Từ gói 1.153.0, bộ cài hiển thị tên miền Pusher trước khi xác nhận. Nếu cài web tại `example.com`, trỏ thêm `rt.example.com` về VPS và mở HTTP/HTTPS. Có thể cấp quyền tạo DNS Cloudflare trước khi cài. Soketi dùng ngay image app đã xác minh, kể cả khi cài offline. Nếu chưa có DNS hoặc TLS, web vẫn hoàn tất và bộ hẹn giờ thử lại. Xem [tùy chọn tên miền, chứng chỉ riêng và cách tắt](../docs/REALTIME_APPS.md). Các chế độ kiểm tra và xem trước không cài dịch vụ.

## Hai kênh phân phối

Khi đưa kênh Cloudflare vào hoạt động, `install.quangit.pro` phục vụ bootstrap,
client và `latest.json` trên Cloudflare Pages. GitHub Releases của repo được phép công bố
phục vụ tám tệp đã ký từ tag `standalone-<commit>`. Kênh Cloudflare dùng GHCR
public cho app, còn MongoDB và Redis dùng image ghim digest của Docker Hub.
Kênh VPS có thể phục vụ cả ba image và bản sao công cụ Cosign đã ghim checksum.

Để chọn trực tiếp kênh Cloudflare sau khi cấu hình tên miền:

```bash
curl -fsS https://install.quangit.pro/install.sh -o install.sh
bash install.sh --distribution-host install.quangit.pro
```

Khi chạy với `--distribution-host auto`, client ưu tiên Cloudflare và thử lần
lượt `test.quangit.pro`, `lab.quangit.pro` khi nguồn bị gián đoạn. Nếu chưa tải
được script từ Cloudflare, lấy script từ một VPS đã cập nhật rồi chạy cùng tùy
chọn `auto`. Khi đã chọn một commit, mọi lần thử lại ZIP, bằng chứng và image đều
giữ đúng commit và digest đã chọn. Lỗi TLS, chữ ký hoặc checksum làm dừng thao tác.

Các VPS đã đăng ký cập nhật có thể chạy lại `--enroll-updates --domain TEN_MIEN
--distribution-host auto` với client mới để đổi cấu hình nguồn cho cùng miền.
Luồng kiểm tra quan hệ commit của cập nhật online tiếp tục xác minh qua GitHub API.

### Chuẩn bị và công bố kênh Cloudflare

1. Dùng publisher hiện có để staging bản đã ký. Bổ sung `--mirror-databases`
   vào `stage-release` hoặc `poll` để staging cả MongoDB và Redis trên VPS.
2. Chạy `channel_rollout.py --lock <file> export-cloud --commit <SHA>
   --public-root <root> --distribution-host <VPS> --output <dir>`. Thư mục
   `standalone-<SHA>` chứa đúng tài sản cần tải lên GitHub Releases bởi publisher.
   Tạo release có tag `standalone-<SHA>` trỏ tới cùng commit. Xuất bản package GHCR
   với quyền đọc public để trình cài tải được ẩn danh.
3. Sau nghiệm thu và kích hoạt bản trên VPS, chạy lại lệnh xuất với `--ready`
   và một thư mục đích mới. Lệnh tải lại tài sản GitHub bằng truy cập công khai,
   đối chiếu checksum và xác minh manifest app từ GHCR ẩn danh theo digest, rồi
   tạo thư mục `pages` với tệp chỉ phiên bản đã sẵn sàng.
4. Triển khai thư mục `pages` lên Cloudflare Pages và gắn `install.quangit.pro`.
   Giữ bản Pages trước và các tag phát hành cũ để khôi phục. Nếu việc công bố
   Pages thất bại sau khi kênh VPS đã đổi, khôi phục tệp chỉ phiên bản trước trên
   VPS hoặc hoàn tất triển khai lại cùng commit sau khi xác minh tình trạng cả
   hai đầu.

Xem [cài từ gói offline](DISTRIBUTION.md#cài-từ-gói-offline-đã-ký).

## GitHub repository visibility

Standalone works with public and private repositories. The authenticated publisher
statement and the two Sigstore proofs establish the repository identity and exact
artifacts independently of the machine running the installer. Keep existing
issuer names in historical evidence. See [publisher setup](GITHUB_PRIVATE_RELEASE.md).

## Release verification

The publication candidate uses externally signed short-lived permits and public Sigstore
image/ZIP provenance; private-repository Required reviewers and GitHub artifact
attestation APIs are not required. The original administrative enable,
manual/current-main, exact-source and independent publisher checks remain.
See [GitHub configuration](GITHUB_PRIVATE_RELEASE.md). Historical references
below to the unavailable environment-review lane describe the earlier design.

Use `--distribution-host lab.quangit.pro` for the reviewed lab transport during
ismd52 maintenance. The bootstrap and Python client accept only that host or
the default `test.quangit.pro`; both retain the same independently pinned key
and all provenance checks. Signed app mirrors may use either approved host at
the identical original digest. The standalone read-only distribution service
has no account/upload/write APIs and the app's existing routes remain separate.
An unavailable channel still exits before host-service changes.

The **Archive signed Standalone Lab release** workflow stores the existing public
Lab release and exact OCI graph as a GitHub pre-release. The tag on `main`
records archive publication. The signed statement records the original source
commit. The workflow checks
the publisher signature, signed file hashes and both Sigstore proofs before
exporting the image by digest. The archive includes the original evidence and
checksums for recovery. Installation endpoints still require a running registry
and the signed channel distribution files.

If the GitHub runner cannot retrieve the existing public channel, the owner
can select `quangpro` in the archive workflow. That runner reads the existing
public OCI layout from disk and prepares a temporary artifact using read-only
repository permissions. The GitHub runner independently
verifies the signed files and OCI graph before it publishes the release.
If publication fails after the source artifact is uploaded, enter that
completed run ID in `artifact_run` to verify and publish the existing artifact.

# Public terminal installation

The active lab entry point is `https://lab.quangit.pro/install.sh` while
ismd52/test.quangit.pro is under maintenance. Select this transport explicitly
with `--distribution-host lab.quangit.pro`. The user
downloads one small script and runs it; no Git checkout or manual ZIP extraction
is required. The bootstrap downloads a checksum-pinned client, verifies the
publisher signature and independently verifies GitHub provenance for **both the
installer ZIP and app image before importing code from the package**.

## Availability

The lab channel is active on signed source
`b86cf76334dcf05e128007b7035eeab832ebba88` (core 1.72.3). The current release's
owner-selected lab scope is Ubuntu 24.04 LTS x86_64 with system Nginx on quangpro;
it is not a new twelve-OS/aaPanel certification. Exact-source CI, signed release,
real HTTPS recovery and all within-profile data/rollback gates remain required.
The existing native lab app remains on `6c66c04`, with its two users and nine
volumes retained; activating the download channel does not upgrade that app.
See [measured evidence](LAB_ACCEPTANCE_2026-11-10.md).

The release is bound to the immutable repository ID supplied by GitHub.
Publication remains manual/main-only with the independently signed permit and
separate app/installer Sigstore proofs. The original bootstrap default remains
`test.quangit.pro`; during its maintenance use the explicit lab transport below.
No paid private-repo reviewers or GitHub artifact-attestation API is required.

## Terminal installation

```bash
# Run in a root shell on the server where the new app will be installed.
URL=https://lab.quangit.pro/install.sh
if command -v curl >/dev/null 2>&1; then
  curl --fail --show-error --silent --proto '=https' --tlsv1.2 -o install.sh "$URL"
else
  wget --https-only --max-redirect=0 -O install.sh "$URL"
fi && bash install.sh --distribution-host lab.quangit.pro
```

With curl installed, the same root command is:

```bash
curl -fsS https://lab.quangit.pro/install.sh -o install.sh && bash install.sh --distribution-host lab.quangit.pro
```

For the current measured release, use a fresh Ubuntu 24.04 LTS x86_64 server,
and a new app hostname with DNS pointing to that server. HTTP/HTTPS ports must
be reachable for ACME and the app. The distribution hostname above hosts the
download; enter your own new app hostname when prompted. See the exact
[supported OS profiles and ownership checks](OS_SUPPORT.md). Non-root operators
can use `sudo bash` for the final step; a root shell needs no sudo package.

Use `--domain app.example.com` to supply the domain in advance. `--check` verifies
the release without installing; `--dry-run --domain ...` previews the host plan.
For an existing installation, `--check-update --domain ...` verifies the signed
channel and compares it with the release reported by the local application's
readiness probe. Run it as root to read the private installation checkpoint.
Enroll a healthy VPS once with `--enroll-updates --domain ...`. Its local timer
checks for signed releases hourly with up to ten minutes of jitter. The updater
requires a descendant Git commit, an independently verified image, a verified
backup and compatible database images and migration files. It replaces only the
app container. An interrupted switch is rolled back on the next run. Review a
failed release before retrying it. Pause local updates with
`systemctl disable --now ismd5-standalone-update.timer`.
An unavailable or unverified release exits 3 before host-service changes. Download
TLS verification is always enabled. The example's aaPanel `ipssl` option is not
implemented; this installer uses a DNS hostname and a CA-verified certificate.

Python 3, OpenSSL and curl or wget are bootstrap prerequisites. The provenance
verifier is downloaded into private temporary storage with pinned archive and
executable SHA-256 values. Portable GitHub-signed bundles allow verification
without a private-source repository login. The app's read-only HTTPS mirror
serves the **identical immutable digest** as GHCR; MongoDB/Redis retain official
digest-pinned public image references. No GitHub/GHCR account is needed by the
new installation's public transport.

After verifying the release, the terminal asks for the domain and one **y/n**
confirmation. The default display contains no JSON plan or domain/SHA phrase.
It collects no administrator fields or password. The session then:

1. Reuses working Docker/Compose, or checks for conflicting packages/data/repos,
   validates the official Docker primary GPG fingerprint and installs an exact
   stable CE/CLI version through the signed official APT/DNF repository.
2. Rechecks host/resource ownership and applies the existing isolated Compose
   engine. App binds loopback; database ports stay unpublished. Readiness requires
   HTTP 200, ready:true, exact SHA and compatible migrations/healthy subsystems.
3. Leaves first-administrator creation to the existing web `/setup` middleware;
   no account or password is supplied to the installer.
4. Reuses system/aaPanel Nginx, or installs Nginx on an unoccupied clean host.
   Creates only its own vhost, validates domain reachability through an ACME
   challenge and obtains a certificate using Certbot webroot.
5. Validates Nginx before reload and verifies public HTTPS at the exact app SHA.
   Creates scoped certificate-renewal units and preserves all existing sites.
   The managed HTTPS vhost also gets a Cloudflare client-IP timer. It checks
   the app hostname and the public Cloudflare IPv4/IPv6 list after installation
   and every six hours. For a hostname resolving entirely to Cloudflare, Nginx
   uses `CF-Connecting-IP` only from those proxy networks and passes the
   resolved client IP to ISMD5. Direct DNS uses the connection address.
6. Prints the HTTPS `/setup` URL. The user creates the first administrator in
   the browser, using the existing form, CSRF/origin checks and setup protections.

A temporary HTTP vhost serves only ACME challenges and returns 503 elsewhere.
Certbot's Nginx rewrite mode is never used. HTTPS failure removes only the exact
unchanged owned vhost; app volumes and recovery records remain. Existing project,
site, certificate or renewal-unit ownership blocks instead of being overwritten.
Firewall settings and SELinux enforcement are preserved. Enforcing hosts label
only the new private bind tree and use a dedicated proxy-port policy.

This installs a new project or resumes a recognized failed installation on its
original authenticated release. [Recovery](RECOVERY.md) retains existing accounts,
secrets and volumes; an unknown installation is never taken over. The low-level
`--experimental-lab` path remains available to an operator for local app apply
without the new admin/HTTPS session; it still requires the existing private lab
marker and exact confirmation. Never label that local-only result HTTPS-ready.

## Public service and release artifacts

The Build Center handler serves only `/install.sh`, the fixed client/channel
paths and these release files below a 40-character commit path:

- statement.json, publisher.sig, publisher-public.pem;
- image-receipt.json, release.zip;
- app-manifest.json, attestation.jsonl, installer-attestation.jsonl.

Root: `/srv/ismd5-standalone-public`, root-owned 0755 with public files 0644.
The separate digest-only registry supports GET/HEAD for `/v2/` and
`/v2/ismd5-standalone/{manifests,blobs}/sha256:<64hex>`. It reads only registered,
fully hash-verified OCI content. No catalog, tag listing, writes, arbitrary paths,
symlinks, account data or private signing files are exposed. Existing Build
Center accounts, APKs, uploads, catalogs and private downloads keep their auth.

The manual release lane builds/attests the app, exports and validates its exact
OCI graph, checks release hygiene, packages/attests the installer ZIP, and exports
the two cryptographic bundles plus a credentialless shallow exact-source snapshot.
Its private Actions artifact contains the source snapshot and OCI archive for
the publisher; these are not served by the generic installer file route.

The publisher prepares/seals/verifies the real ZIP and receipt through the
existing `release_publisher.py`. Optional portable evidence is included in the
canonical signed statement and sealed checksums. The original publisher API and
legacy operator receipts remain compatible; the public client requires both
portable provenance bundles. The verifier enforces repo, signer workflow,
source commit, main ref, private GitHub Sigstore trust and GitHub-hosted runner.

The dedicated signer lives at
`quangpro:/var/lib/ismd5-standalone-publisher/signing-v1/`.
Private key remains 0600, outside Git, CI, packages and public storage. Initial
DER SPKI pin, obtained through the separate management channel:

`d4e94f7f9171b5f7a90fcd4be8784ea4e49e8122963afaae2eaa588288b45448`

Signer initialization/healthcheck is not publication or independent acceptance.
Never repurpose APK keys or production credentials. Root-script client hashes
must be updated in the same reviewed commit when its bytes or pin change.

Stage only a verified sealed release and the verified OCI graph. The mirror's
atomic inventory retains previous digests for rollback; staging does not enable
the installer channel. Activate `latest.json` atomically only after the actual
release and required real acceptance, with schemaVersion 1, status ready and the
exact commit. Preserve original Build Center source additions, including its
newer OTA routes, when deploying the two scoped handler calls/modules. Back up
the original server and restart only its service; no test-host TLS/vhost rewrite
is required.

For operator QA before public activation, `--candidate-commit FULL_SHA
--experimental-lab` selects one exact signed release. It requires a pre-existing
private root-owned lab marker before download; it never creates that authority
or relaxes either signature/provenance check. Candidate mode runs the complete
admin/HTTPS session and never changes the public channel. A normal fresh install
uses the active channel and requires no manually prepared marker.

## Verification scope

Regression tests cover real fixture Ed25519 signatures, tampering, ZIP paths,
both pre-import provenance boundaries, registry redirect credential isolation,
digest-identical mirror handling, cancellation/ownership/HTTPS rollback, actual
loopback first-admin requests and strict readiness.

The dedicated `standalone-install-acceptance.yml` runs only on the installer
feature branch, with read-only repository permissions and an exact open-PR head
gate. It builds an ephemeral app, authenticates Mongo/Redis, exercises first-admin
setup/login/uploads/restart and actual isolated database restore. It never
publishes, uses SSH/production keys or claims real CA/OS certification. Final
exact-head results belong to the PR. Real cold install, HTTPS, full application
rollback remain separate measured acceptance. This release uses the owner-selected
Ubuntu 24.04 scope; historical multi-OS results are not relabeled as this release
passing a full matrix.

## Phát hành từ main và tự cập nhật VPS

Khi biến repo `ISMD5_STANDALONE_AUTO_RELEASE_ENABLED` được bật, workflow
**Standalone main release readiness** xác minh Fast CI và Lab của đúng commit.
Máy publisher dùng lệnh `channel_rollout.py ... poll` dưới khóa riêng để lấy
yêu cầu đã đạt, cấp permit Ed25519 cục bộ và dispatch workflow phát hành có sẵn.
Bộ điều phối tải artifact của đúng lượt, đối chiếu bản Git sạch trên publisher,
xác minh hai chứng thực Sigstore rồi ký và staging ZIP cùng OCI digest. Giữ
`ISMD5_STANDALONE_RELEASE_ENABLED` và khóa độc lập của publisher theo chính
sách phát hành. GitHub Actions chỉ nhận permit ngắn hạn.

Bước kiểm thử cài mới dùng một VPS sạch đã được duyệt. Trên máy thử, chạy
`install.sh --candidate-commit SHA --experimental-lab --domain TÊN_MIỀN --json`
theo điều kiện QA hiện có. Lưu JSON của lần cài mới bằng kênh riêng vào tệp
receipt trên publisher. Lượt `poll` tiếp theo kiểm receipt đúng SHA, HTTPS,
readiness và biểu mẫu `/setup`, rồi đổi `latest.json` bằng thao tác nguyên tử.
Giữ lại pointer đã dùng nếu thiếu bằng chứng hoặc có bước lỗi. Có thể dùng các
lệnh `dispatch`, `stage-release`, `stage-client`, `activate` khi xử lý từng bước.

Máy publisher cần có GitHub CLI với quyền đọc bằng chứng và dispatch workflow,
khóa công bố đã ghim, checkout sạch của đúng `main` cùng các digest Node,
MongoDB và Redis đã duyệt. Chạy `poll --help` để xem các tham số. Thư mục chứa
khóa, lock và receipt QA thuộc root. Lượt phát hành mới vẫn cần VPS canary và
bằng chứng cài mới của đúng bản đã ký trước khi chuyển kênh.

# Cài và cập nhật Standalone từ GitHub

Sau khi nhà phát hành kích hoạt bản đã ký, máy đích tải ba tệp nhỏ từ nhánh
`gh-pages` của repository public qua GitHub Raw. Không cần bật Pages, gắn tên
miền tải, đăng nhập GitHub hay chạy dịch vụ phân phối trên VPS. Nếu bật GitHub
Pages từ thư mục gốc của nhánh này, có thể dùng địa chỉ Pages để tải `install.sh`.
Các lệnh dưới đây dùng GitHub Raw. Trước lần kích hoạt đầu tiên, URL có thể trả 404.

## Bộ điều phối VPN trên VPS cài mới

Từ gói Standalone 1.166.1, sau khi xác minh HTTPS, bộ cài online và offline tự cài `quangit-vpn.timer`, bật khởi động cùng VPS và kiểm tra trạng thái. Khi tiếp tục cài đặt, bộ cài thực hiện lại bước này cho đúng dự án. Đặt `QUANGIT_VPN_ENABLED=0` trong môi trường của mỗi lần chạy nếu muốn bỏ qua. Tùy chọn này giữ nguyên dịch vụ đã có. Lệnh `--check` và `--dry-run` không cài dịch vụ.

Timer đồng bộ khoảng 45 giây một lần. Từ bản 1.216.0, các VPN đang bật dùng chung một container với tiến trình và vùng mạng riêng cho từng hồ sơ. Tắt VPN cuối cùng sẽ thu hồi container ở lần đồng bộ tiếp theo. Cài bộ điều phối không đổi đường ra mặc định của ứng dụng. Kết quả JSON có trường `vpn` với giá trị `managed`, `disabled` hoặc `pending`. Nếu thấy `pending`, web vẫn dùng được. Kiểm tra image hỗ trợ VPN, `systemctl is-enabled quangit-vpn.timer`, `systemctl is-active quangit-vpn.timer` và `journalctl -u quangit-vpn.service`, sau đó chạy lại bộ cài cho cùng dự án. Xem [hướng dẫn Proxy & VPN](../docs/OUTBOUND_PROXY_VPN.md).

## Pusher trên VPS cài mới

Từ gói 1.157.0, bộ cài hiển thị tên miền Pusher trước khi xác nhận. Nếu cài web tại `example.com`, trỏ thêm `rt.example.com` về VPS và mở HTTP/HTTPS. Có thể cấp quyền tạo DNS Cloudflare trước khi cài. Soketi dùng ngay image app đã xác minh, kể cả khi cài offline. Nếu chưa có DNS hoặc TLS, web vẫn hoàn tất và bộ hẹn giờ thử lại. Xem [tùy chọn tên miền, chứng chỉ riêng và cách tắt](../docs/REALTIME_APPS.md). Các chế độ kiểm tra và xem trước không cài dịch vụ.

## Kiểm tra và cài mới

Trên máy Ubuntu 24.04 LTS x86_64 có Python 3, OpenSSL và curl hoặc wget,
dùng tài khoản root. Trỏ DNS của tên miền ứng dụng tới máy này, mở 80/443
cho ACME và HTTPS. Kiểm tra trước khi cài.

```bash
URL=https://raw.githubusercontent.com/ismd5-2/myapp/gh-pages/install.sh
if command -v curl >/dev/null 2>&1; then
  curl -fsS --proto '=https' --tlsv1.2 -o install.sh "$URL"
else
  wget --https-only --max-redirect=0 -O install.sh "$URL"
fi && bash install.sh --check --json
```

Chỉ tiếp tục khi thấy `signed-release-verified` và SHA đúng với bản được duyệt.

```bash
bash install.sh
```

Nhập tên miền, xác nhận `y` rồi mở `https://TEN-MIEN/setup` để tạo quản trị viên.
Xem [điều kiện hệ điều hành](OS_SUPPORT.md) và [cài offline](DISTRIBUTION.md#cài-từ-gói-offline-đã-ký).

## Chuyển máy đang dùng kênh cũ

**Bản 1.72.3 đã ngừng phát hành.** Release và tag lưu trữ của bản này đã
được gỡ. Client mới từ chối bản này cả online lẫn offline. Nếu máy còn dùng
1.72.3, giữ nguyên dữ liệu và image cục bộ, sao lưu và thử khôi phục riêng
trước khi lập kế hoạch chuyển thủ công. Không chạy lệnh đăng ký lại bên dưới.

Với bản đã ký bằng khóa hiện hành, tải lại script và kiểm tra như trên.
Dùng đúng tên miền của máy đã cài.
Lệnh đăng ký lại thay client và timer cục bộ trên máy khỏe mạnh. Việc đổi
nguồn trên GitHub không tự sửa timer đã cài ở máy khác.

```bash
bash install.sh --check-update --domain app.example.com
bash install.sh --enroll-updates --domain app.example.com
```

Cả mặc định `github` và `--distribution-host auto` đều chỉ dùng GitHub.
Client cũ không nhận khóa mới qua mạng. Chữ ký của khóa trước không còn
được client mới chấp nhận. Nếu thiếu bản gốc, có migration mới hoặc đổi
digest của MongoDB/Redis, dừng để kiểm tra nâng cấp có sao lưu.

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
without a private-source repository login. The application image comes from public GHCR. MongoDB/Redis retain official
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

## Phát hành từ main

Thao tác trên máy Linux tin cậy có Git, GitHub CLI, Python 3 và OpenSSL.
Máy này chỉ cần hoạt động khi ký, kiểm tra và phát hành. Từ 25/12/2026,
khóa Ed25519 đã duyệt có SHA-256 của DER SPKI là
`9e03d3856ec0215dfebec77ddc03961c42ddd74fa0184d6b170a6099b9d2ef58`.
Khóa riêng PKCS#8 đã mã hóa và tệp mã mở khóa phải thuộc root, quyền 0600,
trong thư mục riêng của root, nằm ngoài Git và Actions. Cất hai bản sao lưu
ở hai nơi riêng biệt. Không dùng khóa APK. Kiểm tra quyền Actions đọc và dispatch,
Contents ghi cho tag, Release và nhánh `gh-pages`. Giới hạn quyền ghi nhánh
này cho người phát hành vì `install.sh` chạy với quyền root.

1. Xác minh tên, ID và quyền public của repo, dùng checkout sạch đủ lịch sử
   trên đúng SHA của `main`. Để phát hành thủ công, đặt biến repository
   `ISMD5_STANDALONE_RELEASE_ENABLED=true` theo [chính sách phát hành](GITHUB_PRIVATE_RELEASE.md).
   Biến `ISMD5_STANDALONE_AUTO_RELEASE_ENABLED` chỉ điều khiển bước kiểm tra
   tự động sau CI. Không cần bật biến này để chạy thủ công.
   Chạy **Standalone main release readiness** cho SHA này. Phải có CI và Lab
   trên GitHub Actions đạt yêu cầu. Bản private vẫn dùng được luồng bằng chứng
   và đóng gói offline riêng. Không dùng kênh tải public cho repo private.
2. Trong shell root, đặt `PUBLISHER_KEY` thành đường dẫn tuyệt đối đến khóa
   đã mã hóa và `PUBLISHER_PASSPHRASE_FILE` tới tệp chứa mã mở khóa.
   Đặt `BASE_IMAGE`, `MONGODB_IMAGE`, `REDIS_IMAGE` thành ba tham chiếu
   đã duyệt của Docker Hub kèm `@sha256:...`. Thư mục `--public-root` chỉ là
   bộ nhớ đệm cục bộ, không cấu hình Nginx để phục vụ thư mục này.

```bash
export GITHUB_REPOSITORY=ismd5-2/myapp
export GITHUB_REPOSITORY_ID=1414460988
STATE=/var/lib/ismd5-standalone-publisher/github
install -d -m 700 "$STATE" "$STATE/cache" "$STATE/cache/releases"
rollout=(python3 standalone-installer/channel_rollout.py --lock "$STATE/publish.lock")
local_args=(--source "$PWD" --public-root "$STATE/cache")
signing=(--publisher-key "$PUBLISHER_KEY" --publisher-passphrase-file "$PUBLISHER_PASSPHRASE_FILE")
"${rollout[@]}" dispatch "${signing[@]}" --base-image "$BASE_IMAGE" \
  --mongodb "$MONGODB_IMAGE" --redis "$REDIS_IMAGE"
```

3. Chờ workflow thủ công **Standalone OCI Image Release** thành công.
   Đặt riêng package `ghcr.io/ismd5-2/myapp-standalone` ở chế độ public.
   Xác minh anonymous pull trước khi mở kênh. Chạy hai bước sau theo thứ tự.

```bash
"${rollout[@]}" stage-release "${local_args[@]}" "${signing[@]}" &&
  "${rollout[@]}" stage-client "${local_args[@]}"
```

   Bước đầu kiểm tra source, ký và đối chiếu hai chứng thực Sigstore cùng
   toàn bộ đồ thị OCI. Thêm `--mirror-databases` khi cần giữ cả ba image cho
   gói offline. Bước sau tạo pre-release `standalone-<SHA>` chỉ chứa
   `statement.json`, `publisher-public.pem`, `publisher.sig`, `release.zip`,
   `image-receipt.json`, `app-manifest.json`, `attestation.jsonl` và
   `installer-attestation.jsonl`. Tải lại ẩn danh để đối chiếu. Không ghi đè tag cũ.
   Nếu máy ký bị từ chối tại `uploads.github.com`, sau khi ký và xác minh
   bằng `stage-release`, có thể nhờ GitHub Actions tải tệp lên. Chỉ truyền
   khóa **công khai** và chữ ký. Workflow lấy lại artifact của đúng bản dựng,
   dựng lại statement từ lịch sử đầy đủ, kiểm tra khóa đã ghim, cả hai
   chứng thực và toàn bộ image trước khi tạo pre-release. Nếu tag đã có,
   workflow chỉ kiểm tra lại, không ghi đè. Đợi workflow thành công rồi chạy
   lại `stage-client` để kiểm tra tải ẩn danh và lưu client cho máy thử.

```bash
SHA=$(git rev-parse HEAD)
release_dir="$STATE/cache/releases/$SHA"
gh workflow run standalone-release-assets.yml --ref main -f commit_sha="$SHA" \
  -f public_key="$(base64 -w0 "$release_dir/publisher-public.pem")" \
  -f signature="$(base64 -w0 "$release_dir/publisher.sig")"
```

4. Chuyển riêng `$STATE/cache/online_install.py` đã xác minh sang máy thử
   Ubuntu sạch được phép, đối chiếu SHA-256, giữ marker QA riêng của root.
   Đặt `SHA` và `QA_DOMAIN` đúng bản thử. Chạy tương tác trên máy thử.

```bash
python3 -I online_install.py --candidate-commit "$SHA" --experimental-lab --domain "$QA_DOMAIN" --json
```

5. Lưu đối tượng JSON cuối cùng vào `$STATE/qa.json` trên máy ký với quyền
   root 0600 qua kênh riêng. Giữ trang `/setup` trên máy thử đến khi hoàn tất
   kiểm tra. Dùng cùng `QA_DOMAIN` trên máy ký.

```bash
"${rollout[@]}" activate "${local_args[@]}" --install-receipt "$STATE/qa.json" --qa-domain "$QA_DOMAIN"
```

   Hệ thống xác minh lại SHA, chữ ký, tài sản công khai, HTTPS, readiness và
   biểu mẫu setup trước khi cập nhật nhánh trong một commit. Giữ lịch sử nhánh,
   tag, bằng chứng và digest cũ. Nếu nhánh đã có nội dung khác, dừng để kiểm tra.
   Chờ cache GitHub làm mới rồi tải lại bootstrap từ máy độc lập và chạy
   `bash install.sh --check --json --expected-commit "$SHA"`. Khi cache trả về
   cặp tệp lệch checksum, đợi rồi tải lại cả hai. Không bỏ kiểm tra checksum.
   Muốn quay về bản đã duyệt, kiểm tra khả năng tải tag và image trước rồi
   revert commit kích hoạt trên `gh-pages` bằng commit mới. Máy đang chạy
   không tự hạ cấp. Giữ nguyên sao lưu, volume và thông tin sở hữu.

Bước ký và máy thử HTTPS không phải dịch vụ phân phối thường trực. Sau khi
xác minh kênh công khai, máy đích chỉ cần truy cập GitHub, GHCR, Docker Hub,
kho gói hệ điều hành, Docker và các dịch vụ HTTPS liên quan.

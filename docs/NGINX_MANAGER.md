## Tổng quan và nhật ký · 1.151.0

Chọn máy chủ và tiến trình Nginx cần xem trong mục **Instance**. Trong **Tổng quan**, kiểm tra trạng thái dịch vụ, kết quả kiểm tra cấu hình, số worker và PID chính. Bấm **Làm mới** để lấy dữ liệu mới nhất. Khi kiểm tra cấu hình thất bại, đọc đầu ra của Nginx bên dưới các thông số.

Trong **Nhật ký**, nhấn Enter ở ô tìm kiếm hoặc địa chỉ IP để áp dụng bộ lọc. **Xóa bộ lọc** giữ nguồn đang chọn và tải lại nhật ký. Cả hai thao tác đều dừng chế độ trực tiếp. Bấm **Trực tiếp** để tiếp tục nhận dòng mới.

Tắt **Tự cuộn** để đọc các dòng phía trên trong khi vẫn nhận dữ liệu. Bật lại để đến cuối nhật ký. Số dòng hiển thị chỉ tính dữ liệu đang giữ trong trình xem, tối đa 2.000 dòng.

## NotifyVN SSE

Từ 1.146.2, ứng dụng vẫn gửi `X-Accel-Buffering: no` trên luồng NotifyVN dù chạy từ mã nguồn, Node hay Docker. Nginx mặc định xử lý chỉ thị này ngay tại lớp đầu tiên. Để lớp kế tiếp cũng xử lý được, proxy trung gian cần chuyển tiếp chỉ thị đó.

- Standalone trên Nginx hệ thống và aaPanel, website dùng upstream `app` mới tạo bằng Nginx Manager và các mẫu trong `deploy/` đặt `proxy_buffering off` và `proxy_pass_header X-Accel-Buffering` riêng cho đường dẫn luồng. Cấu hình Standalone cũ có biên nhận và mã kiểm tra vẫn được giữ nguyên khi phục hồi.
- Sau khi ứng dụng sẵn sàng, `sudo bash install.sh` và deploy trực tiếp kiểm tra các tệp đang được nạp bằng `nginx -T`. Với `--url`, tên miền phải khớp chính xác. Nếu dùng URL nội bộ, chỉ nhận một đích duy nhất. Website cần một tên riêng, trỏ trực tiếp tới `127.0.0.1` hoặc `localhost` đúng cổng ứng dụng. Bộ cài thêm `proxy_pass_header X-Accel-Buffering;` vào vị trí proxy hiện có để giữ quyền truy cập và cách định tuyến. Cấu hình đúng sẽ không bị ghi lại. Nếu có thay đổi, bộ cài giữ bản gốc, ghi nguyên tử, chạy `nginx -t` rồi mới nạp lại và khôi phục nếu lệnh thất bại.
- Chạy trực tiếp trên loopback không cần Nginx. Bộ cài nguồn không tự công khai cổng, xin chứng chỉ hoặc cấp quyền máy chủ cho container. Với VPS trống cần HTTPS mới, dùng Standalone. Nếu thêm Nginx sau khi cài nguồn, chạy lại bộ cài hoặc dùng `sudo python3 -I scripts/nginx-manager-host.py --notifyvn https://app.example.org 3000` với đúng origin và cổng nội bộ.
- Thiếu quyền, chính sách tắt tự động, nhiều đích, cấu hình phức tạp hoặc proxy bên ngoài cần kiểm tra tại máy quản lý proxy. Tránh `proxy_ignore_headers X-Accel-Buffering`. Kiểm tra quy tắc trên từng lớp bằng `nginx -T` tại máy chủ, giữ kín nội dung cấu hình.

Từ bản 1.146.1 ngày 24/12/2026, đồng bộ `scripts/vps-primary-agent.php` qua quy trình cập nhật hiện có. Fleet kiểm tra cấu hình bằng `nginx -t` trước khi nạp lại. Trong cấu hình do Fleet tạo, chỉ `location = /api/core/v1/notifyvn/events` chuyển tiếp `X-Accel-Buffering`. Nginx HTTPS phía ngoài phải xử lý giá trị `no`. Nếu có thêm proxy, tắt bộ đệm phản hồi riêng cho đường dẫn này tại mỗi lớp còn lại. Giữ nguyên nhóm máy, quyền và thời gian chờ hiện có.

Kiểm tra qua HTTPS bằng khóa thử có quyền `notifyvn.read`. Máy khách cần nhận ngay khung `data:`, sau đó nhận `: keepalive` mỗi 20 giây khi chờ. Không ghi khóa hoặc nội dung thông báo vào log. Đối chiếu trường `firstEventMs` của sự kiện `request.stream_ready` trong log ứng dụng (từ đầu yêu cầu tới khi ứng dụng ghi khung đầu tiên) với thời gian nhận tại máy khách. Tracing dùng một mẫu cho mỗi luồng. Nếu chưa gửi khung nào, phản hồi kết thúc vẫn được đo như trước. `request.completed` ở mức debug giữ tổng thời gian. Kết thúc sau 5 phút hoặc khi chuyển phiên bản không tạo thêm mẫu. Khi quay lui, khôi phục cả ứng dụng và helper Fleet của bản trước qua quy trình phát hành rồi kiểm tra lại cấu hình đang chạy.

## Preserve early API errors through Fleet — 1.81.1, 2026-11-14

Production verification after 1.81.0 found a second transport edge case: Node.js
could reject a large unauthenticated request before reading its complete body,
and the forced upstream Connection: close caused an intermittent Nginx 502
Broken pipe. Keep the Upgrade mapping for WebSockets but omit Connection for
ordinary HTTP/1.1 upstream requests. Request streaming and application security
checks remain in place. The real Nginx/Node regression requires twenty early
JSON 401 responses for alternating 256 KiB/2 MiB bodies, plus the original
permission-denied reproduction and preserved application JSON 500 checks.
Local validation: Fast CI 1,662/1,662 PASS, no failures/skips; PHP syntax,
Admin guides and real Nginx/Node transport checks PASS. Exact-head CI and
deployed acceptance are recorded separately by the PR/pipeline.

## Nginx transport and manager usability — 1.81.0, 2026-11-14

Fix Fleet request buffering that failed before Node.js with Permission denied
under /var/lib/nginx/body when the system and Fleet workers use different users.
Stream requests through Fleet and preserve application JSON errors and body limits.
Add ten basic nginx.conf controls using revision-bound existing-file previews,
real syntax validation, backups and postflight rollback. Move service actions into
Overview and remove the Service tab; expose process/service observations.
Expose the fixed Fleet proxy error log beside the system logs, explain empty
windows and parse native error timestamps/IPs for filters. Upgrade shows installed
and cached repository candidate versions without refreshing repositories or
claiming the latest upstream release. Vietnamese/English guides updated.
Local validation: 1,662 Fast CI tests passed (zero failed/skipped); 34 Python
host cases, 29 targeted Node checks, 13 Mongo/API/Chromium tests (12 vi/en
light/dark layouts at 320/390/1280), and real Nginx transport regression passed.
The latter reproduces legacy HTML 500 and preserves application JSON 500 for
256 KiB and 2 MiB bodies after the fix. Exact-head GitHub CI and deployed
runtime remain pending and are recorded by the PR/pipeline. No Full CI.

# Nginx Manager N0–N6

Advanced System → Infrastructure → Nginx Manager adds host/instance inventory, bounded logs,
service controls, owned configuration drafts, signed install/upgrade and persistent history.
Main changed since the saved plan from 3ccf53c20f664006e5180bf66bf9ca8a54dba381
to Repair Center 1.76.0, 72d619d04050e614a5038916c1e1c3a9bf93a19a; this work uses that baseline.

| Phase | Delivered |
| --- | --- |
| N0 | Identity, owner/version and explicit capabilities |
| N1 | Separate grants, bound previews, audit, SystemTask, capacity/deploy locks |
| N2 | File/journal cursors, filters, redaction, shared bounded live streams/export |
| N3 | Six background systemd actions and observed service/boot postflight |
| N4 | Private CAS drafts, owned templates, syntax/revision/route checks, rollback/restore |
| N5 | Signed apt/dnf dependency transactions, drift checks and recovery packages |
| N6 | Host, Mongo/HTTP, twelve browser layouts and disposable real OS acceptance |

## Permissions and ownership

Require nginx.read plus capacity.read for primary/custom hosts or vps.inspect for managed
nodes. Further grants: nginx.logs.read, nginx.logs.export, nginx.service.write,
nginx.config.read, nginx.config.write, nginx.install. Mutations require recent auth.
Existing Admin/device/session/CSRF checks remain. Realtime rechecks current session/grants.
App.socket delivers updates; bounded HTTP snapshots have no browser polling.

Accepted mutation profiles: Ubuntu 24.04, Debian 12, AlmaLinux 9.8. Other versions,
aaPanel, Fleet and container/controller instances remain read only here; use their
existing Load Balancing/Docker owner. System raw configuration editing is opt-in as described below. Certificate enrollment is available for system Nginx through the HTTPS tab.

## Root activation

Deploy installs root-owned mode 0600 /www/server/app-update/nginx-manager-host.py
and an exact Git release marker. Pinned forced-command SSH admits seven fixed actions.
Policy /www/server/app-update/nginx-manager.json must be root-owned mode 0600.
Deploy now creates missing policy automatically (1.79.0). Example of an operator override:

    {"service":true,"config":true,"existingConfig":true,"packages":false,
     "upstreams":{"app":"http://127.0.0.1:3000"},
     "listenPorts":[8080],"probes":["http://127.0.0.1:3000/api/system/health"]}

Enable packages separately after signed sources/recovery artifacts are prepared.
Fleet/container configuration changes still belong to their controller. Fleet helper-only updates include Python but stay read only.

Templates touch only /etc/nginx/conf.d/ismd5-managed-KEY.conf with its ownership marker.
Root policy fixes upstreams/listen ports. Revision headers and three stable probes prevent old
workers from certifying a failed reload. Failure restores only the owned file and tests/reloads/
verifies it. Raw backups and receipts remain private outside Mongo.

AlmaLinux stays SELinux Enforcing. Root selinuxUpstreamPorts permits at most eight approved
ports via scoped nginx-manager-upstream module/httpd_t port type. Existing ownership conflict
blocks; no global boolean or disabling SELinux. The signed transaction prepares
policycoreutils-python-utils when that root policy is configured.

## Chứng chỉ HTTPS cho tên miền riêng

Chọn **Admin Dashboard → Hệ Thống Nâng Cao → Hạ tầng → Nginx → HTTPS**, rồi chọn VPS và Nginx hệ thống. Tên miền gốc hoặc tên miền phụ đều dùng được. DNS A/AAAA phải đưa lưu lượng đến đúng VPS, hệ thống cần mở HTTP 80 cho xác minh và HTTPS 443 cho người dùng. Tên miền wildcard cần DNS-01. Quản trị viên cần quyền `nginx.config.write` và xác thực gần đây để cấp chứng chỉ hoặc yêu cầu kiểm tra gia hạn.

Cài Certbot từ kho gói của hệ điều hành để có `/usr/bin/certbot` trên từng VPS cần cấp chứng chỉ. Nginx cần nạp `/etc/nginx/conf.d/*.conf` và policy host cần upstream đã duyệt. Trên AlmaLinux tiếp tục dùng policy SELinux cho cổng upstream và nhãn webroot. Đặt `managedHttps: false` trong policy host để chặn thêm tên miền và thao tác gia hạn thủ công. Lịch hiện có tiếp tục gia hạn cho tên miền đã đăng ký.

Nhập tên miền và chọn upstream. Bước xem trước kiểm tra cấu hình đang chạy và báo trùng với tên miền đã khai báo trong Nginx. Sau khi xác nhận, helper mở đường dẫn HTTP-01 cho tên miền, để Let’s Encrypt xác minh rồi bật TLS và chuyển HTTP sang HTTPS. Helper kiểm tra cấu hình và bắt tay TLS theo hostname. Khi cấp thất bại, helper khôi phục vhost trước thao tác. Cấu hình và chứng chỉ do hệ thống khác quản lý tiếp tục theo quy trình hiện có.

Lịch `ismd5-nginx-https-renew.timer` kiểm tra hai lần mỗi ngày theo giờ VPS. Certbot quyết định thời điểm gia hạn. Helper nạp lại Nginx khi chứng chỉ đổi và kiểm tra chứng chỉ Nginx đang phục vụ. Tab HTTPS hiển thị hạn dùng, lần kiểm tra gần nhất và lỗi gần nhất. Nút **Kiểm tra gia hạn** dùng cùng quy tắc đến hạn của Certbot.

Giữ trạng thái riêng tại `/etc/letsencrypt/ismd5-nginx`, các vhost `/etc/nginx/conf.d/ismd5-managed-ismd5-https-*.conf` và hai unit `ismd5-nginx-https-renew.{service,timer}` khi sao lưu, phục hồi hoặc chuyển VPS. Nhật ký Certbot nằm trong thư mục `logs` dưới vùng riêng. Chỉ root truy cập khóa và thư mục dữ liệu. Sau khi khôi phục, kiểm tra DNS và xác nhận timer đã bật trên VPS đích.

## Packages and rescue

Preview captures full dependencies/candidates, rejects removal and rechecks transaction digest.
Use signed existing distro sources; no UI-added repo. Fresh installation uses an owned runtime
mask during packages, then stays stopped/disabled. Ports 80/443 must be free. Review configuration
before explicitly starting/enabling. Upgrade preserves active/inactive and enabled/disabled,
requires valid current configuration and restarts an active service onto its new binary.

recoveryPackages must map every replaced version to its exact retained old package under
/var/cache/apt/archives (name=version) or /var/cache/dnf (full NEVRA). Metadata is verified.
Retain signatures, original keys, private config backups and recovery SSH. Automatic config
rollback is distinct from package downgrade. Unknown requires inspecting dpkg/dnf, exact worker
and receipt via SSH before repair; never replay an uncertain transaction.

Receipts: /www/backup/app-updates/nginx-manager/OPERATION.json.
Workers: ismd5-nginx-OPERATION.service. Verify the exact worker inactive before rescue.
Review /run/systemd/system/nginx.service against its owning receipt before removing a leftover
/dev/null mask; preserve unrelated overrides. Host workers durably release capacity and reconcile
interruptions. Shared deploy lock excludes deployment/Incident repair; backup admission remains.

## Logs and limits

Only discovered approved files and nginx.service messages. Raw env/backups never exported;
query values and known credentials, including OAuth token fields and sensitive Nginx headers, redacted. Review unusual custom formats before sharing.
Cursors report rotation/truncation gaps. Offline snapshots clear stale state and offer Retry. Fetch: 64 KiB, 500 lines, 16 KiB/line; viewer:
2,000 lines/one million characters. Download is the current redacted bounded window, not a full
archive. Combined/JSON fields support status/IP/time; unknown formats text; journal text/time.

Cluster limit: two distinct live sources and one shared collector; sixteen local viewers/four
per account. Departure/disconnect/revocation/expired session remove watchers. Failed collection
reports unavailable. History uses ten-row cursors/ninety-day retention. Unknown never auto-replays.

## Acceptance

Host tests cover redaction, injection, rotation/truncation, journal/filter cursors, actor/release
binding, private receipts, capacity protocol and mask ownership. Disposable loopback Mongo/HTTP
checks grants/CSRF, private CAS drafts, duplicate admission, drift and Unknown. Chromium covers
vi/en × light/dark × 320/390/1280, six tabs, actual draft/action flow, history, safe logs and Live/Pause.

Verified vendor KVM images test real signed install/upgrade with retained old packages, disabled
fresh install, six systemd actions, owned proxy route, failed-upstream rollback, file/journal and
exact-site restore on all three OS profiles, with AlmaLinux Enforcing. Only loopback SSH is
forwarded and preexisting resources preserved. See nginx-manager-acceptance.json for final helper
hash and sanitized results. Exact-head GitHub CI, release/Fleet gates and production runtime
verification remain separate authoritative release checks.

## Release lab checkpoint recovery

The pinned historical rollback image is 1.72.0. New migration records correctly block
code-only downgrade. The three cross-digest lab certifications capture a private,
checksummed BSON archive after stopping App/VPS Manager. After validating the candidate
ledger and injecting failure, they stop writers and restore only their unique internal
test database, then require the original old-source compatibility and health checks.
This certifies checkpoint data recovery. It does not authorize production to delete
migration records or start older code against newer schema. Production recovery keeps
its existing backup/checkpoint and migration review requirements.

## Existing system configuration files (1.78.0)

The owner requested editing the existing system Nginx files rather than restricting
the UI to new managed templates. Root policy existingConfig=true enables this for
root-owned, non-writable-by-other files discovered by nginx -T under /etc/nginx.
The UI uses server-generated file IDs, never caller paths. nginx.config.write,
recent auth, private CAS drafts and release/host/revision-bound approval still apply.
Open a file, save a private draft, preview before/after, and confirm the exact plan.
Reload server copy fetches the current content and revision from the server. A stale draft cannot apply over a changed file.

Raw file changes preserve UID/GID/mode, keep a private backup, test before signalling
reload, and require a new Nginx worker generation plus three successful website
probes. Failure restores the file under the same deploy lock. If Nginx was inactive,
saving does not start it. Files containing redacted values require SSH editing;
the redacted view is never written back over credentials. Maximum edit is 64 KiB.
Root policy probes must be configured before editing an active instance. Legacy
loopback URL probes work; HTTPS origin probes also accept:
{"url":"https://example.com/api/system/health","resolve":"example.com:443:127.0.0.1"}
HTTPS probes verify TLS and require HTTP 200 with the origin resolved explicitly.
The policy is host-owned and preserved by deploy; a missing policy disables mutations.
Enabling packages does not upgrade automatically: preview still verifies signed
sources, retained exact old packages and maintenance confirmation.

## Migrated system vhosts

Identify system Nginx by systemd ExecStart=/usr/sbin/nginx. A leftover aaPanel folder
is not evidence that aaPanel owns the service. Real aaPanel binaries still retain
their own controller. Root configRoots may add up to four absolute, canonical,
root-owned directories (minimum three path components). Only nginx -T-discovered
root-owned files in those roots are admitted; browser paths remain rejected.
Example for a migrated include:
"configRoots":["/www/server/panel/vhost/nginx/proxy/example.com"]
The operator must explicitly adopt the actual serving files; this does not change
Fleet/controller ownership or migrate a live aaPanel installation.


## Automatic deployment provisioning (1.79.0)

The owner authorized automatic root permissions on deploy. AWS source releases and
successful deploy.sh executions invoke the installed helper with --provision after
its exact release marker is installed. Initial policy enables service/config/
existingConfig/packages, discovers trusted active include roots, chooses local
TLS-verified origin probes, and indexes exact existing APT recovery packages.
No Nginx service action or package transaction is executed during provisioning.

The root-only command is absent from the browser/SSH protocol. Repeated provisioning
is idempotent. Existing explicit false grants, upstreams and probes are preserved;
autoProvision:false freezes the current policy. Additional trusted include directories
may be discovered on later deployments within the four-root limit. Root policy stays
private mode 0600 outside the checkout. AWS journal capture and rollback preserve
the policy or its prior absence. Actual install/upgrade still requires a bound preview,
maintenance approval, signed packages and the existing recovery checks.

## Cloudflare visitor IP on a managed vhost

A root-owned host policy can select one existing ISMD5 reverse proxy using
`"cloudflareRealIp": {"domain":"example.com","file":"/etc/nginx/conf.d/example.conf"}`.
The file must already be loaded by system Nginx, inside an approved config root,
and contain one matching server with a single server-level forwarded IP header.
Provisioning enables `ismd5-nginx-cloudflare-real-ip.timer`. The root-only helper
refreshes the public IPv4 and IPv6 ranges from the Cloudflare IPs API every six
hours. An operator can run the timer's service once for immediate refresh and
inspect its status with systemd.

The selected vhost only accepts CF-Connecting-IP from a TCP peer in those ranges.
It sends the resulting client address to ISMD5 in X-Forwarded-For. The app
expects the local Nginx hop to be trusted. A request from a direct peer uses its
connection address. The helper runs the existing origin probes, checks Nginx
syntax, and verifies the new workers after reload. It restores the prior vhost
and include if postflight fails. Timeout or invalid provider data leaves the
last validated list on disk.

Migrated QuangIT sites keep the marked include for the same domain digest.
Ambiguous references or a different owner marker stop the refresh. Provisioning
first activates the ISMD5 timer, then disables the old QuangIT timer only if both
old units match the generated pair and have no overrides. It retains both files.
After deployment check the enabled timer, run the service once and verify a
second run returns `current`. Run `nginx -t` and check the site through Cloudflare.
If reverting to a legacy-only helper, verify the original units before enabling
the old schedule and disabling the replacement. Keep only one schedule active.

## Draft formatting and syntax checks (1.79.0)

Canonical destination: /admin?tab=core&coreTab=nginx. Legacy /admin?tab=nginx redirects.
Formatting changes indentation/newlines in the editor; undo is available until another
edit. Word wrap is presentation only. Checking syntax requires nginx.config.read/write
and recent auth. The helper tests the exact revision-bound draft using nginx -t with
real includes/certificates. util-linux unshare creates a new private mount namespace
with a bounded temporary bind mount of the candidate. Live/shared namespaces are
rejected before mounting. No live file is replaced, no reload occurs, and temporary
files stay private and are removed. Unsupported namespaces report unavailable,
never a simulated valid result. Further edits clear earlier validation.

Pretty log mode formats bounded JSON and standard access/error text; Original retains
the original display. Wrapping is independent. JSON depth/node/output budgets prevent
expansion attacks; unknown formats remain text. Existing redaction, cursors, collectors
and export stay unchanged. Export always uses the original redacted window. Log HTML
is never interpreted and formatting does not issue network requests.

AlmaLinux raw existing-file changes do not provision new network port rules. SELinux
still enforces runtime access; postflight failure rolls back. Managed new proxy
templates retain their scoped upstream-port preparation requirements.

# Broker GitHub App cho CI scheduler

> **Lịch sử — VPS Lab đã nghỉ từ 18/12/2026.** Không cài lại broker/sync Lab theo tài liệu bên dưới. Observer hiện hành đọc catalog Actions read-only qua updater; giữ guard SSH cũ và bằng chứng lịch sử, không nới quyền. Xem [chính sách mới](CI_POLICY.md).

Broker Production cung cấp bằng chứng GitHub cho observer trên quangpro. Nguồn cấu hình là **Admin Dashboard → GitHub → Cấu hình GitHub → Repository Production**. Hồ sơ đã áp dụng phải có danh tính nguồn và biên nhận kết nối hợp lệ. Bản nháp App và repository không ảnh hưởng đến phiên đang quan sát. Khi có giao dịch kích hoạt chưa đối soát hoặc hồ sơ thiếu danh tính, broker trả mã lỗi và dừng.

## Đối chiếu trước triển khai

| Lớp | Kết quả đối chiếu ngày 06/12/2026, giờ Việt Nam |
| --- | --- |
| Nguồn | `ismd5-2/myapp` trên `main@d143e3eaad10c1644a67115b8dfea127c45ac723`. So với mốc `2a757507224176c479506350c5ec82711e25f2a7`, thêm PR #556 về Full CI và browser smoke Production. |
| Metadata GitHub | Tên `ismd5-2/myapp`, ID `1414460988`, owner `362780920` (`User`), `public`, nhánh mặc định `main`. Kiểm tra dùng kết nối GitHub của phiên phát triển. |
| Runtime quangpro | Biên bản 06:06:47 ghi scheduler exit 2, timer chờ, receiver đang chạy, 14/14 file đúng manifest cũ. Còn chờ đối chiếu systemd, hash, ownership, spool, SQLite và dung lượng trực tiếp trên host. |
| Production | Readiness HTTP công khai trả 200. Còn chờ đối chiếu hồ sơ áp dụng, App installation và quyền quan sát trên Production. |
| Dung lượng | Cloud workspace có `31755358208` byte trống sau khi tạo checkout và cài PHP cục bộ. Kiểm tra ngưỡng 30 GB trên từng volume staging, state và backup của VPS trước cutover. |

Trong `main`, scheduler, receiver và SQLite vẫn dùng chính sách cũ ở mốc đối chiếu. Nhánh broker chỉ chuẩn bị runtime phía Production. Kết quả fixture được ghi riêng với các kiểm tra Lab, quyền App thực tế public/private, runtime và rollback.

## Quyền của installation token

| Operation | Endpoint GitHub | Quyền |
| --- | --- | --- |
| `open`, `finish` | `GET /app`, `/app/installations/{installation}`, `/repositories/{id}`, `/users/{slug}[bot]` | JWT cho App/installation, Metadata read cho repository và bot |
| `pull`, `pulls`, `pull-files` | `GET /repos/{name}/pulls`, `/pulls/{number}`, `/pulls/{number}/files` | Pull requests read |
| `run`, `exact-runs`, `fast-runs`, `lab-runs`, `full-runs`, `attempt-jobs` | `GET /actions/runs`, `/actions/runs/{id}`, `/actions/workflows/{workflow}/runs`, `/actions/runs/{id}/attempts/{attempt}/jobs` dưới repo đã áp dụng | Actions read |
| `locale` | `GET /repos/{name}/contents/locales/{file}.json?ref={sha}` | Contents read |

Broker POST một installation token giới hạn đúng repository ID với danh sách quyền đọc tường minh. Token dùng trong một tiến trình của một lượt, có kiểm tra hạn và tối đa một lần làm mới khi sắp hết hạn hoặc nhận 401. Với hồ sơ ngoài repository lịch sử, broker kiểm tra phê duyệt hiện có trên host theo App, danh tính nguồn đích và SHA biên nhận kết nối. Tên canonical, owner, nhánh `main` và visibility được kiểm tra lại bằng metadata từ GitHub. Broker không theo redirect.

`verify-access` và `cutover-preflight` cũ còn đọc canary của Actions Variables và Runners. Các thao tác lịch sử đó có mục đích vận hành riêng. Inventory của lượt `run` hiện chỉ dùng các nhóm endpoint trong bảng. Nếu thêm gate dùng Variables hoặc Runners vào lượt quan sát, gate phải có quyền đọc tường minh và kiểm bằng chứng đúng phạm vi. Thiếu quyền phải báo thiếu bằng chứng.

## Cài đặt kênh SSH trên Lab trước khi đưa vào vận hành

Production cần PHP CLI với `openssl`, `posix` và `curl`. Bộ cài dùng Python 3 và OpenSSH. Luồng phát hành AWS và `deploy.sh` đặt broker và helper vào `/www/server/app-update`. Bundle chứa helper tương ứng cho quangpro. Cài hai phần từ cùng source SHA trước khi cấu hình SSH.

Trong quy trình provisioning, gọi `ensure` từ máy đã có quyền SSH quản trị trên **cả hai host**. Hai SSH alias cần có host key đã được xác minh và quyền chạy helper cài đặt qua `sudo -n`. Nếu kết nối quản trị đã dùng root, truyền rõ `root@quangpro-admin` hoặc `root@production-admin`. Có thể gọi bước này trong mỗi lượt setup.

```bash
python3 scripts/setup-ci-observer-ssh.py ensure \
  --quangpro quangpro-admin \
  --production production-admin \
  --broker-host production.internal \
  --broker-port 22
```

`--broker-host` và `--broker-port` chỉ địa chỉ Production mà quangpro thực sự kết nối tới. Tên `production-admin` và `quangpro-admin` là ví dụ về hai alias quản trị đã được thiết lập. Script yêu cầu kiểm tra host key của cả hai kết nối quản trị; host key Ed25519 của broker được đọc qua kênh Production đã xác thực.

Nếu thiếu khóa, helper tạo private key tại quangpro với mode `0600`. Production chỉ nhận public key và thêm đúng một dòng `restrict` kèm forced command `ismd5-ci-observer-v1` cho broker. Các khóa khác trong `authorized_keys` được giữ. Helper kiểm tra kết nối với host key đã pin và gửi `probe` chỉ đọc, sau đó mới ghi `/etc/ismd5-ci-admission/observer.json`. Kết quả `configured` báo đã cấu hình xong. Khi đã có cấu hình hợp lệ, lần chạy sau trả `existing` và giữ khóa, cấu hình, các quyền đã cấp. Lỗi giữa lúc cài có thể thử lại với cùng khóa. Nếu kết nối đang dùng bị thu hồi hoặc host key không còn khớp, setup báo lỗi để người vận hành xử lý mà không tự cấp lại quyền.

Máy mới vẫn cần đường quản trị được cấp quyền lần đầu qua quy trình bootstrap của hệ thống. Luồng setup observer dùng quyền đó trong lúc cài. Kết nối thường kỳ của scheduler dùng khóa chuyên dụng và lệnh broker giới hạn quyền.

Thêm `--https-domain lab.quangit.pro` vào `ensure` khi dùng virtual host HTTPS hiện có trên quangpro. Helper thêm một tuyến `POST /github/workflow` đến receiver nội bộ và giới hạn body ở 256 KiB. Nếu kiểm tra Nginx hoặc probe HTTPS thất bại, helper khôi phục virtual host cũ. Chủ GitHub App bật webhook và đăng ký `Workflow run` một lần trong cài đặt App. Đặt URL thành `https://lab.quangit.pro/github/workflow` và dùng cùng secret với receiver. GitHub gửi sự kiện tự động, scheduler đối soát theo timer.

Trước khi bật timer, thử `open` và `finish` bằng context Lab riêng. `probe` chỉ xác nhận kênh SSH và forced command; nó không kiểm tra App installation hoặc quyền GitHub.

## Giao thức phiên

Mỗi dòng là một đối tượng JSON UTF-8. Gửi từng yêu cầu và chờ một phản hồi trước khi gửi tiếp. Một phiên có thể gửi riêng `{"op":"probe"}` để nhận phiên bản broker và quyền `observation_only`, sau đó thoát 0. `open` nhận `version: 1` và `passId` là 32 ký tự hex viết thường. Phản hồi `open` chứa `context` và `repository` đã lọc. `context` có `sourceRevision`, `appRevision`, `configDigest`, `policyDigest`, phương thức cấp quyền và `verifiedAt`. Trường `appRevision` có giá trị `null` ở App đã áp dụng trước khi hệ thống lưu revision kích hoạt riêng. Bản nháp tăng revision của cổng mà không thay `configDigest`. Xoay khóa thay `configDigest` và giữ `policyDigest` nếu danh tính và quyền giữ nguyên.

Tham số của `pull` và `pull-files` là `number`. `run` nhận `id`. `attempt-jobs` nhận `id` và `attempt`. `exact-runs` và `fast-runs` nhận SHA `sha`. `lab-runs` nhận `branch`. `locale` nhận `file` và `sha`. `pulls`, `full-runs` và `finish` chỉ nhận trường `op`.

Broker giới hạn một phiên tối đa 175 giây, 120 request GitHub, 12 trang cho một catalog, 2 MiB mỗi phản hồi và 16 MiB tổng. Giới hạn lệnh, thời gian và kích thước áp dụng trong cùng phiên. `observer_catalog_incomplete` chặn sử dụng danh sách bị cắt. Lỗi trả `stage`, `reason`, `httpStatus` và `retryAt` khi áp dụng. Lỗi kết thúc phiên với exit 2. Chỉ công bố kết quả sau phản hồi `finish` khớp `passId` và `configDigest`, đồng thời SSH thoát 0. Trường `policyDigest` phục vụ đối chiếu danh tính/chính sách trong work và receipt ở phía scheduler.

## State và chẩn đoán trên quangpro

Scheduler chạy chế độ GitHub App khi có `--observer-config` và `--runtime-sha-file`. Cấu hình JSON root-only gồm `host`, `port`, `key` và `knownHosts`; hai đường dẫn cuối trỏ đến private key SSH chuyên dụng và host key đã pin. Receiver thêm `--observer-hints` để xếp hàng các completion có HMAC đúng mà chưa biết hồ sơ repo. Scheduler đối chiếu installation, repository, owner, visibility và bằng chứng API trước khi ghi receipt. Sự kiện nguồn cũ được giữ dưới tên `.context-*` để người vận hành đối soát.

Work được định danh theo cặp repository ID và PR number. Mỗi repository có SQLite schema 2 riêng dưới `receipts/observer-<id>/`, có bảng xác nhận ID nguồn bên trong file. `receipts.sqlite` schema 1 cùng WAL và state gốc được giữ cách ly. Biên nhận cũ thiếu bằng chứng liên kết đủ chặt với hồ sơ đang dùng nên không được nhập sang schema 2. Đổi policy hoặc source revision vô hiệu hóa Ready, giữ observation cũ trong bảng lịch sử và giữ receipt dedup. Xoay khóa App với cùng binding giữ work và dedup.

Scheduler gom receipt, đối soát và đánh giá trong giao dịch SQLite. Giao dịch chỉ commit sau `finish` và SSH exit 0. Sau commit, scheduler mới xác nhận hoặc đổi tên file spool. `status` và `retention-plan` chỉ đọc snapshot trạng thái của lượt tương ứng, không mở SQLite. Heartbeat báo trạng thái lỗi, bước, mã lỗi, thời điểm thử lại, lần thành công cuối và source SHA. Khi lưu báo cáo lỗi, dùng journal và freshness của heartbeat để chẩn đoán.

## Đóng gói, cutover và phục hồi

Tạo bundle từ SHA đã được review và có CI bắt buộc đạt trên đúng commit. Dùng thư mục staging mới trên volume đã kiểm dung lượng.

```bash
bash scripts/build-ci-observer-bundle.sh "$source_sha" "$staging/event-observer"
(cd "$staging/event-observer" && sha256sum --check --strict runtime.sha256)
```

1. Kiểm tra quyền trên Lab với context public và private riêng. Harness chỉ đọc không gửi dispatch. Kiểm tra SSH từ chối sai host key và command, context đổi giữa lượt và giới hạn timeout, dữ liệu và phân trang. Kiểm Linux UID, mode và đường dẫn root-controlled. Duyệt `systemctl cat` của hai service và timer để xác định các drop-in đang có.
2. Kiểm dung lượng bằng `df` trên volume staging, state và backup. Chuẩn bị snapshot code, unit, manifest, quyền và cấu hình. Dừng timer, chờ scheduler kết thúc, xác nhận không còn writer CLI. Dùng SQLite `.backup` cho từng database còn dùng WAL, sau đó kiểm `PRAGMA integrity_check` trên bản backup. Giữ bản gốc schema 1, các partition schema 2 đang có, WAL đi kèm và spool chưa xử lý.
3. Cài bundle vào thư mục theo SHA do root sở hữu dưới `/opt/ismd5-ci/bundles`. Kiểm manifest tại đích. Đưa `/opt/ismd5-ci/event-observer` tới bundle đã kiểm bằng thay symlink nguyên tử. Dùng `setup-ci-observer-ssh.py ensure` để cài và kiểm tra kênh SSH theo hướng dẫn trên. Broker Production dùng file cùng SHA qua pipeline hiện có. Cài drop-in `observer.conf` tương ứng cho receiver và scheduler từ `ops/systemd/ci-admission/observer/`. Giữ unit và cấu hình cũ để phục hồi.
4. Chạy `systemd-analyze verify` cho unit đã ghép, `systemctl daemon-reload`, khởi động lại receiver và xác nhận đang chạy dưới `qit-ci-webhook`. Receiver tiếp tục dùng spool đã có. Xác nhận một GitHub App delivery công khai có HMAC hợp lệ sinh receipt và so với ID của lượt chạy. Dùng repo private đã được cấp quyền với state Lab riêng cho phép thử còn lại.
5. Chạy một lượt bằng `systemctl start ismd5-ci-event-scheduler.service`. Đối chiếu `Result`, `ExecMainStatus`, heartbeat, repo/App/revision, manifest và SHA trước khi bật lại timer. Theo dõi ít nhất ba lượt thành công liên tiếp. Kiểm tra timer `enabled` và `active (waiting)`, receiver `active`, snapshot ký Ed25519 và revision Admin. Giữa hai lượt, `inactive (dead)` cùng `Result=success` và exit 0 là trạng thái bình thường của scheduler oneshot. Ghi lại dung lượng sau cutover và dọn đúng staging tạm.
6. Khi thiếu context, sai manifest hoặc một lượt thất bại, dừng timer và giữ bằng chứng sau cutover. Với rollback, gỡ đúng drop-in vừa cài và trả exporter/bundle về revision tương thích. Schema 1 dùng đường dẫn cũ, schema 2 dùng các partition riêng. Với bundle cũ đang lỗi `private-only`, giữ observer dừng và báo trạng thái đó; chỉ tiếp tục khi một cặp bundle, schema và nguồn đã được thử trên Lab. Khôi phục App Production qua cổng quản trị nếu chính cấu hình App cần khôi phục.

## Theo dõi trên Admin

**GitHub → Cấu hình GitHub → Repository Production** hiển thị revision nguồn/App đang được yêu cầu và revision quangpro đã xác nhận. Sau **Áp dụng** hoặc **Khôi phục**, chờ lượt scheduler tiếp theo rồi chọn làm mới. Trong **Quản lý cập nhật → Theo dõi điều phối**, mở chi tiết để xem runtime SHA, trạng thái scheduler/receiver/timer và lần thành công gần nhất. Snapshot hết hạn hoặc sai revision không được dùng để hiển thị bằng chứng của nguồn hiện tại. Các lịch đặt runner cũ giữ nguyên hồ sơ và tiếp tục thuộc luồng CI hiện hữu.

**English.** Open **GitHub → GitHub configuration → Production repository** to check the desired and received source/App revisions. After applying or restoring a profile, refresh after the next scheduler cycle. In **Updates → Coordinator observation**, expand the details for the runtime SHA, receiver, scheduler and timer states, and the last successful pass. A stale snapshot or a revision mismatch makes evidence for the active source unavailable.

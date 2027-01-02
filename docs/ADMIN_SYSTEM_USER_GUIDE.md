> Navigation updated in 1.66.0: see [current groups](ADMIN_GROUPED_NAVIGATION.md). The detailed topics below retain their historical URLs; visible placement comes from the navigation registry.

# Hướng dẫn A–Z cho Admin → Hệ Thống

Phạm vi mã nguồn: `public/js/admin.js` (nhóm `system`), `public/js/admin/system.js` (một số renderer), các renderer lazy-load khác và từ điển `system_guide.*` trong `locales/vi.json`, `locales/en.json`.

## 1. Truy cập

- Vào **Admin Dashboard → Hệ Thống** và chọn một tab. Nút **Hướng dẫn sử dụng** trên đầu panel mở ngay nội dung tương ứng.
- Danh mục tất cả hướng dẫn có quyền xem: `/admin?tab=systemGuide`.
- Deep link tới từng chủ đề: `/admin?tab=systemGuide&guide=docker` (thay `docker` bằng ID trong bảng).
- Nút **Mở chức năng** dẫn ngược về `/admin?tab=<id>`, đi qua `App.navigate` (global Ajax navigation). Link khi rời trang hướng dẫn không giữ query `guide`.
- Tài khoản chỉ thấy chủ đề `canView(id)` trả true, bao gồm phân biệt role admin đối với SSH; trang hướng dẫn không gọi API nghiệp vụ hoặc tự cấp quyền.

## 2. Kiểm kê 16 màn hình

| ID | Menu | Renderer/source | Quyền đọc điển hình |
| --- | --- | --- | --- |
| `defense` | Trung tâm phòng thủ | `security-defense.js`, `defense-overview.js`, `url-blocklist.js` | `security.read` |
| `tasks` | Trung tâm tác vụ | `system-tasks.js`, `task-center-v2.js`, `task-center-operations.js` | `system.read` hoặc `tasks.read` + quyền danh mục tương ứng. `jobs.read` mở Hàng đợi và Sự kiện hệ thống. |
| `docker` | Docker | `admin-docker*.js` | `docker.read` |
| `updates` | Cập nhật / Full CI | `admin-updates.js` | `updates.read` |
| `mobileApp` | Mobile App | `admin/mobile-app.js` | `settings.read` |
| `health` | Sức khỏe hệ thống | `system-health.js`, `system-health-metrics.js` | `system.read` |
| `capacity` | SLO & công suất | `slo-capacity.js` | `system.read` |
| `release-smoke` | Release Smoke | `release-smoke.js` | `system.read` |
| `operations` | Chẩn đoán / cảnh báo | `admin-operations.js` | `system.read` |
| `logs` | System Logs | `admin/system.js` | `system.read` |
| `audit` | Audit | `audit-log.js` và `admin/system.js` | `audit.read` |
| `emails` | Email History | `admin/system.js` | `email.read` |
| `outbox` | Email Outbox | `admin-operations.js` | `email.read` |
| `ssh` | SSH Terminal | `admin-ssh.js` | admin (theo `canView`) |
| `backups` | Backups / DR | `admin/system.js`, `admin-operations.js` | `backups.read` |
| `cron` | Cron | `admin/system.js` | `cron.read` |

Phần Hệ Thống Nâng Cao (`/admin?tab=core`) có trang hướng dẫn **khác**, xem `docs/ADMIN_CORE_USER_GUIDE.md` và `core_help.*`. Không trộn hai hệ thống.

### 2.1. Trung tâm tác vụ hợp nhất v2

- **Tác vụ** theo dõi các công việc hệ thống. **Hàng đợi hệ thống** giữ bộ lọc, Test Queue và thao tác CoreJob theo quyền. **Sự kiện hệ thống** tra cứu riêng theo request ID, correlation ID, tài nguyên và thời gian.
- **GitHub** có danh sách lượt Actions riêng. Chọn **Xem** để mở toàn màn hình, rồi dùng **Các bước** để xem job và lỗi, **Sự kiện** để đọc các mốc vòng đời và log, hoặc **Quan hệ** để tra tác vụ liên kết và lần chạy khác. Bấm **Đóng** hoặc phím Escape để quay lại vị trí đang xem.
- Lối tắt trên header đọc số đang hoạt động khi vào Admin. Số cập nhật bằng socket khi bảng lối tắt đang đóng. Khi mở bảng, danh sách rút gọn được tải theo quyền hiện hành.

- `system.read` hoặc `tasks.read` cùng quyền category cần thiết mới cho đọc; delegated user chỉ thấy loại được cấp. Event/step cần `system.read` hoặc `tasks.logs.read`; chẩn đoán cần `system.read` hoặc `tasks.diagnostics`; cài đặt cần `system.write` hoặc `tasks.settings`; archive cần `system.write` + `trash.write`.
- Summary, list, details, event timeline, steps và relations là projection. Adapter đang hoạt động là CoreJob/CronRun; `unavailable` không chứng minh engine không có tác vụ. Luôn đối chiếu với màn hình/engine native. Khi khôi phục Database, Task Center được giữ lại thay vì quay về bản sao lưu; trên Database mới, lịch sử/cài đặt không được nhập. Bản ghi cũ được đánh dấu dữ liệu cũ và cảnh báo kiểm tra vẫn hiện sau rollback; đối chiếu công việc native và tác động bên ngoài. Bảo trì không nhất thiết dừng worker.
- Lọc theo ID nguồn, task ID, correlation ID, kind; chọn status/category và hiện hành/đã lưu trữ. Cursor list tải 20 dòng. Realtime báo trạng thái stream, không phải health của worker; dùng Refresh và kiểm nguồn gốc khi cần.
- Details có Overview, Events, Steps, Relations. Các dữ liệu log bị giới hạn bởi quyền; quan hệ được lọc scope. Tiến độ chỉ định lượng khi native engine gửi số đo.
- Coverage là kiểm kê tĩnh. Stuck liệt kê ứng viên quá hạn. Locks quan sát lease của OperationLock hoặc CoreJob.
- GitHub được đối soát theo mã lượt chạy và số lần chạy, kể cả khi lượt đã ra khỏi danh sách GitHub gần nhất. **Dừng tác vụ** gửi yêu cầu hủy lượt CI đang hoạt động. **Chạy lại** dùng cho lượt CI đủ điều kiện đã thất bại, hết thời gian hoặc đã hủy. Hai nút áp dụng cho workflow pull request được phép và cần `updates.write` cùng `tasks.actions` hoặc `system.write`. Kiểm tra kết quả và lần chạy mới sau khi GitHub xác nhận.
- Hai nút điều khiển có trên từng dòng, bật theo quyền, trạng thái và khả năng của engine. Core Jobs dừng công việc còn trong hàng đợi và chạy lại lượt lỗi hoặc đã hủy. Cron chạy lại bằng cấu hình hiện hành. Email Batch dừng phần chưa gửi hoặc thử lại thư lỗi. Android Batch dừng thiết bị đang được điều phối hoặc tạo lô mới theo phiên bản kịch bản đã lưu. Có thể dừng phiên tải backup chưa hoàn tất, chạy lại xác minh bản sao lưu và dừng sao chép Storage giữa hai tệp.
- **Xóa bản ghi** và **Xóa mục đã chọn** gỡ bản ghi khỏi Trung tâm tác vụ. Sau khi xác nhận, tối đa 50 mục được xử lý mỗi lượt. Tác vụ còn chạy biến mất khỏi danh sách và được dọn dữ liệu sau khi kết thúc. Nút Xóa cần `system.write` và `trash.write`. Lịch sử tại engine và dữ liệu nghiệp vụ tiếp tục được giữ tại nguồn.
- Settings chỉ lưu các mặc định retention/cooldown được allowlist; không chạy cleanup, auto-purge luôn OFF. Notification delivery vẫn OFF nếu chưa có provider được duyệt; preview là dữ liệu mẫu, không gửi/ghi receipt.
- Archive chỉ chuyển bản ghi failed đã kết thúc đủ điều kiện vào Trash; không tác động công việc/tài nguyên nguồn. ZIP chẩn đoán chứa projection đã lọc, cap 512 KiB JSON/768 KiB ZIP, được audit, tạo trong RAM và không lưu trên server. File tải xuống do người nhận quản lý.
- Xác minh kết quả sau thao tác tại module gốc (ví dụ Backups/cron/CoreJob), xem audit/Trash cho archive và kiểm lại settings đã lưu. Không coi trạng thái projected `success`, realtime online hay `queued` là xác nhận end-to-end.

### 2.2. Sức khỏe hệ thống

Mở `/admin?tab=health` với quyền `system.read`. Chấm cạnh giờ kiểm tra báo kết nối cập nhật của trình duyệt. Số kết nối trong danh sách dịch vụ thuộc tiến trình đang trả lời, một người có thể có nhiều kết nối.

1. Xem CPU, RAM và ổ đĩa. Biểu đồ dùng tối đa 120 mẫu trong 5 phút gần nhất của lần mở trang này. Mỗi mốc thời gian chỉ tính một lần. Sau khoảng gián đoạn dài hơn ba chu kỳ, biểu đồ bắt đầu lại. Nếu quá ba chu kỳ chưa có mẫu, kiểm tra mạng và dùng **Thao tác → Làm mới**. Khi đọc thất bại, chọn **Thử lại**.
2. Bật **Cần kiểm tra** để xem dịch vụ gặp lỗi, có cảnh báo, thiếu kết quả hoặc cấu hình. Bộ lọc loại mục CI Lab DR chưa bật. Mở từng dòng để đọc chi tiết. Khi khôi phục có kết quả cũ, đối chiếu lần sao lưu, lần diễn tập và trạng thái bộ điều phối. Xác minh trực tiếp bản sao trước khi khôi phục.
3. Mở **SMTP → Lịch sử SMTP** và **Tải thêm** để xem các lượt trước. Kiểm tra kết nối và xác nhận cảnh báo người nhận cần `system.write`. Phép thử kết nối không gửi thư. Xác nhận chỉ áp dụng sau khi đã xử lý địa chỉ bị từ chối.
4. Lọc **Lỗi** hoặc **Cảnh báo**, tìm theo nội dung, đường dẫn, mã HTTP, mã lỗi hoặc ID yêu cầu đang hiển thị. Có thể gõ tiếng Việt không dấu. Bấm ID yêu cầu có liên kết để mở Nhật ký đã lọc theo mã đó. Số đếm là số nhóm trong mẫu gần nhất, giới hạn 8 nhóm từ tối đa 50 bản ghi trong vòng 24 giờ. Nếu MongoDB không phản hồi, dữ liệu tạm chỉ phản ánh bộ nhớ tiến trình. Mở **Xem nhật ký hệ thống** để tra cứu thêm.

Bộ lọc và các dòng đang mở được giữ trong lúc nhận dữ liệu. Rời trang hủy yêu cầu đọc, bỏ theo dõi và xóa mẫu trong bộ nhớ trình duyệt. Kiểm tra SMTP đã gửi vẫn có thể hoàn tất.

### 2.3. Trung tâm phòng thủ

Mở **Hệ thống nâng cao → Hạ tầng & phòng vệ → Trung tâm phòng thủ** tại `/admin?tab=defense` với quyền `security.read`.

1. Ở **Tổng quan**, kiểm tra chế độ phòng thủ, tiến trình, trạng thái kết nối và thời điểm đồng bộ cách ly. Chọn **RPS** hoặc **Tỷ lệ lỗi** để xem tối đa 60 cửa sổ đã kết thúc. Đỉnh và mẫu mới nhất có thể khác số đo hiện tại. Điểm đe dọa dùng thang 0–200. Mức nghiêm trọng theo ngưỡng của chính sách. Khi tắt thu thập, các chỉ số lưu lượng hiện dấu gạch ngang.
2. Chọn **IP cách ly**, lọc nguồn tự động hoặc thủ công. Bấm địa chỉ IP để mở **Sự kiện** cho đúng IP. Lọc tiếp theo mức độ, từ khóa hoặc mã yêu cầu. Dấu × chỉ bỏ điều kiện IP. **Xóa bộ lọc** đặt lại toàn bộ điều kiện của bảng hiện tại.
3. **Làm mới** tải trạng thái và bảng đang mở. Khi mất kết nối, kiểm tra trạng thái sau khi kết nối lại. Dữ liệu trực tiếp giữ nguyên bộ lọc và nội dung đang sửa. Khi đổi thẻ, bảng được tải lại từ đầu với bộ lọc đã chọn.
4. **Chính sách** tách cấu hình cục bộ, Cloudflare và giới hạn request. Cần `security.write` và xác minh quản trị gần đây để thay đổi. Kiểm tra cấu hình đã lưu sau mỗi lần sửa. **Học lại mức cơ sở** sẽ xóa lịch sử mẫu của tiến trình khi xác nhận. Kiểm tra riêng trạng thái yêu cầu và mức thực tế trên Cloudflare.
5. **Phòng thủ khẩn cấp** trong Tổng quan cho phép tạm dừng đăng ký hoặc tải tệp từ 1 đến 1440 phút khi có thêm `settings.write`. Kiểm tra thời điểm hết hạn sau khi xác nhận. Chọn **Mở lại** để kết thúc sớm. **Danh sách chặn URL** giữ các công cụ [quản lý và kiểm tra quy tắc](URL_BLOCKLIST.md).

## 3. Cấu trúc và độ sâu của mỗi hướng dẫn

Mỗi topic trong `system_guide.<id>` có tám phần:

1. `purpose` — vì sao cần chức năng, phạm vi, giới hạn quan trọng.
2. `prerequisites` — quyền truy cập, thông số, backup/host/credential cần có.
3. `controls` — các nút, biểu mẫu, trạng thái và cách hiểu đúng.
4. `steps` — quy trình A–Z theo thứ tự; văn bản mỗi dòng là một bước.
5. `scenario` — ví dụ sát hệ thống ISMD5 và tình huống thực tế.
6. `verification` — cách đối chiếu kết quả thật qua task, host, health, log.
7. `errors` — cách xử lý khi host offline, quyền thiếu, lỗi SMTP/CI/Docker...
8. `safety` — cảnh báo về ngắt dịch vụ, quyền, dữ liệu và an ninh.

Mọi nội dung có cả bản tiếng Việt và tiếng Anh, quản lý thông qua hệ thống chỉnh sửa ngôn ngữ; không ghi cứng chuỗi trên JS. UI dùng card, nav pills, form-control và alert của Metronic 8.2.1, không render HTML không đáng tin cậy.

## 4. Quy trình thao tác an toàn quan trọng

### 4.1. Docker restart/rebuild

1. Xác định hostname, container ID, Compose project/service, nhóm môi trường và thời điểm inventory. Trạng thái `Exited(0)` của init là bình thường; `Unknown` health không đồng nghĩa unhealthy.
2. Xem log dạng formatted để định hướng, bật raw để xem request ID, stack, error context; so khớp Health/Readiness.
3. Thao tác ghi phải có preview, xác nhận và quyền host tương ứng. Theo dõi job cho tới trạng thái cuối, không coi HTTP 202 là success.
4. Build/Update cần source/image và rollback phù hợp; dữ liệu production nằm trong volume không được xóa bừa.
5. Sau thao tác, xác nhận đúng container/image/SHA, `/health`, `/ready`, log, frontend và phụ thuộc.

### 4.2. Updates / Full CI

1. Đối chiếu SHA đang chạy với SHA trên main. **Deploy Update** xác nhận SHA cụ thể và dùng cùng workflow với CI tự động.
2. Theo dõi lượt GitHub tự động và lượt từ Admin. Lượt đã qua kiểm tra runtime hiển thị **Triển khai thành công** màu xanh. Lượt chờ xác minh, bỏ qua, hủy và rollback có trạng thái riêng.
3. Full CI chạy theo yêu cầu rõ ràng của chủ repo. Xem riêng job kiểm thử, production browser smoke và Release Evidence. Kết quả áp dụng cho đúng SHA, run và attempt.
4. Khi có lỗi, mở lượt triển khai để xem bước bị lỗi và mô tả tiếng Việt hoặc tiếng Anh. Nếu Dashboard chưa nhận được nguyên nhân cụ thể, mở nhật ký của lượt đó trên GitHub Actions. Nếu gửi yêu cầu hết thời gian chờ, kiểm tra lượt đã nhận trước khi gửi lại.
5. Cấu hình repository và thay khóa cần quyền `updates.write`, `secrets.write` và xác thực lại. Chọn **Thiết lập repository**, kiểm tra kết quả kết nối từ GitHub rồi **Kích hoạt cấu hình đã kiểm tra**.

### 4.3. Sao lưu và disaster recovery

1. Kiểm recovery point cuối, tuổi RPO, manifest, checksum, các artifact runtime và nguồn lưu local/offsite.
2. Sao lưu → verify/checksum → local isolated restore drill → nếu đã thiết lập thì offsite drill.
3. Không coi local drill là bằng chứng phục hồi sau khi mất toàn bộ VPS; key escrow, provisioning, TLS/proxy và startup không được đo trong local drill.
4. Restore production phải sao lưu hiện trạng, xác nhận mạnh, điều phối worker, rồi kiểm auth/DB/files/index/health thực.
5. Không prune bản sao lưu cuối cùng hoặc key escrow trước khi có bản thay thế đã được chứng minh khôi phục được.
6. Sau cập nhật bộ điều phối, chạy lại kiểm tra cách ly nếu biên nhận xác minh cũ không còn hợp lệ. Preview gắn với backup, phạm vi, các thành phần và SHA đang chạy; chỉ Database hoặc tệp runtime giữ nguyên code. Với image đã bị dọn, chỉ có thể dựng lại từ Git chính thống khi có backup ký và bằng chứng triển khai/CI hợp lệ.
7. Chuẩn bị đủ dung lượng cho bản sao đầu vào và checkpoint riêng chỉ đọc. Ước tính trên màn hình không xác nhận dung lượng host, Docker hay các volume khác. Migration lỗi, lạ, sai checksum hoặc còn pending chặn khôi phục; không tự bỏ qua gate. Khi `recovery_required`, giữ bảo trì và làm theo [runbook cứu hộ](BACKUP_RECOVERY.md).
8. Nếu kết quả báo backup có thể đã được công bố, kiểm tra và verify ID được hiển thị trước khi thử lại. Mất kết nối có thể không trả ID: kiểm tra danh sách backup trước. API chuẩn bị nguồn GitHub chỉ chấp nhận nội dung khớp bản đang chạy; không tự xác minh provenance hoặc phê duyệt khôi phục.

### 4.4. Cron / SSH / bảo mật

- Cron: xem **Next 5 Runs** để xác nhận múi giờ, ngày trong tuần/tháng; HTTP chỉ tới đích công khai hợp lệ; giới hạn lưu response có thể chứa thông tin nhạy cảm.
- SSH: chọn chính xác VPS, xác minh fingerprint theo kênh độc lập, ưu tiên lệnh chỉ đọc, không chạy lệnh xóa rộng hoặc chỉnh SSH/firewall mà không có đường dự phòng.
- Security Defense: IP quarantine và Cloudflare Under Attack có thể chặn nhầm người dùng; đối chiếu bằng evidence trước khi thay chính sách.

## 5. Quy tắc duy trì sau này

Khi thêm tab vào `groups.system.tabs`:

1. Tạo renderer và khai báo grant chuẩn, không mở rộng quyền qua hướng dẫn.
2. Thêm `system_guide.<id>.{purpose,prerequisites,controls,steps,scenario,verification,errors,safety}` cho **cả vi/en**.
3. Viết theo nút/field/API thực có, không bịa bước không được UI hỗ trợ; nếu thao tác tùy cấu hình, phải nêu điều kiện.
4. Mỗi thao tác ghi cần có phần preview/rollback/kiểm tra trạng thái cuối; không diễn đạt `requested/queued` như `success`.
5. Cập nhật tài liệu Markdown chuyên sâu tương ứng (Docker/CI/DR/Mobile...), run test `test/unit/system-guide.test.js`, frontend i18n, Fast CI.

## 6. Nghiệm thu

- Mỗi màn hình có nút Hướng dẫn → đúng topic; tab Hướng dẫn chung truy cập được.
- Back/Forward, global AJAX navigation không tải lại trang; direct-link vào topic hợp lệ hoạt động.
- Topic không đủ quyền hoặc không tồn tại không lộ thông tin ngoài tập cho phép; SSH không hiện cho delegated user.
- Văn bản vi/en đủ tám phần và không hiện key thô; mobile 320px/390px không tràn; dark mode theo Metronic.
- Không inject HTML, không thêm API mới, không vô tình gọi endpoint ghi dữ liệu từ trang hướng dẫn.
- Syntax, Prettier, static/i18n và related Fast CI PASS. **Không chạy Full CI** nếu không có yêu cầu riêng.

## 7. Nguồn chuyên sâu sẵn có

- Docker: `docs/DOCKER_ADMIN_D1.md` và roadmap D1–D5.
- Update & Full CI: `docs/ADMIN_FULL_CI.md`, `docs/CI_POLICY.md`.
- Log: `docs/ADMIN_LOG_FORMATTING.md`.
- Mobile: `docs/MOBILE_M4.md`, `docs/ANDROID_KEYSTORE_VPS3.md`.
- SLO: `docs/SLO_CAPACITY.md`.
- Backup/DR: `docs/VERIFIED_RECOVERY_OPERATIONS.md`.
- Release: `docs/RELEASE_HYGIENE.md`, `DEPLOYMENT.md`.

Lưu ý: tài liệu mô tả đường đi và điều kiện vận hành tại thời điểm rà soát mã nguồn, không phải bằng chứng production đã bật hết các tính năng. Chỉ trạng thái thực từ backend/host/provider mới xác nhận được kết quả.

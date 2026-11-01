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
| `defense` | Phòng vệ bảo mật | `security-defense.js` | `security.read` |
| `tasks` | Tác vụ hệ thống | `system-tasks.js` | `system.read` |
| `docker` | Docker | `admin-docker*.js` | `docker.read` |
| `updates` | Cập nhật / Full CI | `admin-updates.js` | `updates.read` |
| `mobileApp` | Mobile App | `admin/mobile-app.js` | `settings.read` |
| `health` | Health | `system-health.js` | `system.read` |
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

## 3. Cấu trúc và độ sâu của mỗi hướng dẫn

Mỗi topic trong `system_guide.<id>` có tám phần:

1. `purpose` — vì sao cần chức năng, phạm vi, giới hạn quan trọng.
2. `prerequisites` — quyền truy cập, thông số, backup/host/credential cần có.
3. `controls` — các nút, biểu mẫu, trạng thái và cách hiểu đúng.
4. `steps` — quy trình A–Z theo thứ tự; văn bản mỗi dòng là một bước.
5. `scenario` — ví dụ sát hệ thống QuangIT và tình huống thực tế.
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

1. Xem running SHA và bản trên main; đọc release notes và Fast CI.
2. Deploy theo updater, ghi job ID, xem completion và đối chiếu runtime thực.
3. Full CI chỉ khi chủ dự án yêu cầu rõ hoặc **chủ động bấm** nút Chạy Full CI. Giao diện dispatch tới GitHub, trạng thái realtime; không tự chạy trong tác vụ hướng dẫn.
4. Full CI PASS chỉ áp dụng **exact SHA/run/attempt**, không chứng nhận provider production.
5. Khi lỗi, so metadata, log job, local health và release smoke trước khi rollback. Rollback code có thể không hoàn nguyên DB migration.

### 4.3. Sao lưu và disaster recovery

1. Kiểm recovery point cuối, tuổi RPO, manifest, checksum, các artifact runtime và nguồn lưu local/offsite.
2. Sao lưu → verify/checksum → local isolated restore drill → nếu đã thiết lập thì offsite drill.
3. Không coi local drill là bằng chứng phục hồi sau khi mất toàn bộ VPS; key escrow, provisioning, TLS/proxy và startup không được đo trong local drill.
4. Restore production phải sao lưu hiện trạng, xác nhận mạnh, điều phối worker, rồi kiểm auth/DB/files/index/health thực.
5. Không prune bản sao lưu cuối cùng hoặc key escrow trước khi có bản thay thế đã được chứng minh khôi phục được.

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

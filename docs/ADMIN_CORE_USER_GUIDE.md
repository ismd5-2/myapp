# Hướng dẫn Hệ Thống Nâng Cao — theo chức năng

Cập nhật: 15/10/2026. Phạm vi: **Admin → Hệ Thống Nâng Cao**, tức `/admin?tab=core`. Tài liệu này là bản đồ chức năng và quy tắc biên soạn hướng dẫn vận hành trong UI.

## Truy cập trực tiếp

- Danh mục hướng dẫn: `/admin?tab=core&coreTab=guide`
- Hướng dẫn riêng cho một chức năng: `/admin?tab=core&coreTab=guide&guide=<id>`, ví dụ `guide=cache`.
- Trên mỗi tab chức năng, nhấn nút **Hướng dẫn sử dụng** ở đầu trang. Trên trang hướng dẫn có nút **Mở chức năng** để quay lại thao tác.
- Chỉ hiển thị tài liệu của tab mà tài khoản có quyền đọc; admin không cấp quyền chỉ vì mở trang hướng dẫn. Link tới topic không có quyền sẽ được đưa về topic đầu tiên tài khoản có quyền.
- Chuyển hướng dùng `App.navigate` (không tải lại toàn trang) theo quy tắc N1–N8 và `coreTab` URL; nội dung hiển thị dùng `textContent` chống XSS. Trang hỗ trợ điện thoại, tìm tên topic và song ngữ vi/en qua locale.

## Kiểm kê chức năng đang có

| Topic / URL `guide=` | Chức năng | Tài nguyên / thao tác chính |
| --- | --- | --- |
| `assistant` | Trợ lý AI quản trị (admin role) | Chẩn đoán/gợi ý, kiểm tra và xác nhận tác vụ |
| `permissions` | Phân quyền | System grants, custom roles, user effective grants |
| `credentials` | Bí mật/credential | Kiểm tra và cập nhật thông tin xác thực |
| `loadbalancer` | Cân bằng tải | Host inventory, heartbeat, controller, mode A/B, queue/history |
| `transfer` | Nhập/xuất dữ liệu | Export, import, kiểm tra định dạng/xung đột |
| `trash` | Thùng rác | Xem, phục hồi và xóa nếu tài nguyên hỗ trợ |
| `api` | Quản lý API | API resources, quyền truy cập và kiểm tra endpoint |
| `webhooks` | Webhooks | Endpoint, event, xác thực, gửi thử/trạng thái |
| `jobs` | Jobs & Events | Queue, retry/cancel, event timeline, request/correlation ID |
| `modules` | Modules | Dependency health, auto-recovery, circuit breaker |
| `cache` | Cache | L1/L2, Redis fallback, namespace, rebuild |
| `database` | Database & Index Health | MongoDB health, index drift, repair indexes |
| `repair` | Repair | Quét, preview, risk, run (phải xác nhận) |
| `storage` | Storage | Driver, object storage, checksum, copy/lifecycle |
| `retention` | Data Retention | Retention groups, cleanup candidates/scheduler |
| `migrations` | Migrations | Pending/failed, checksum drift, apply/rollback |
| `features` | Feature Flags | Enabled, rollout %, roles/users |
| `incidents` | Incidents | Severity, status, root cause, resolve/ignore/reopen |

**Phân biệt:** Docker Dashboard (`/admin?tab=docker`), CI/Updates (`/admin?tab=updates`), system logs (`/admin?tab=logs`), audit, backups, cron, health và tasks nằm ở nhóm **Quản trị hệ thống** khác. Không gắn chúng nhầm vào `coreTab`. Xem tài liệu chuyên sâu `DOCKER_ADMIN_D1.md`, `ADMIN_FULL_CI.md`, `ADMIN_LOAD_BALANCING.md`, `CORE_CACHE.md`, `CORE_STORAGE.md`, `DATA_RETENTION.md`, `REPAIR_TOOLS.md`.

## Nội dung của mỗi hướng dẫn

Mỗi topic có sáu mục song ngữ tương ứng `core_help.<id>.*` trong `locales/vi.json` và `locales/en.json`:

1. `summary`: tác dụng/giới hạn;
2. `prepare`: quyền, điều kiện ban đầu, cần chuẩn bị;
3. `steps`: thao tác theo thứ tự;
4. `check`: kiểm tra kết quả;
5. `fix`: xử lý tình huống lỗi;
6. `warning`: tác động, an toàn, khôi phục.

Không đưa chuỗi ngôn ngữ trực tiếp vào `public/js/core-platform-guide.js`. Mỗi khi thêm tab `coreTab`, cập nhật **cả hai** bản dịch và test `core-help.test.js`; mỗi thao tác nguy hiểm phải có phần cảnh báo. Trình bày chỉ dùng Metronic 8.2.1/Bootstrap, không yêu cầu thư viện UI mới.

## Kiểm thử và nghiệm thu

- Không có quyền `*.read`: không thấy tab chức năng hoặc topic tương ứng trong menu giúp đỡ.
- Truy cập deep link của topic đã được cấp quyền: nội dung chính xác, nút **Mở chức năng** về đúng `coreTab`.
- Deep link topic trái quyền hoặc ID lạ: không hiển thị hướng dẫn/tác vụ bị cấm.
- Chuyển từ chức năng sang hướng dẫn và quay lại không tải lại toàn trang; Back/Forward hoạt động theo URL.
- Vi/en đầy đủ, không hiện key i18n; layout không tràn ở 320px và hiển thị rõ dark mode.
- Không tiết lộ dữ liệu API, token, secret hay nội dung sự cố qua trang hướng dẫn.
- Chạy unit test liên quan, check cú pháp, Fast CI khi có môi trường; **không chạy Full CI** nếu chủ repository chưa yêu cầu.

## Giới hạn tài liệu

Hướng dẫn được đối chiếu theo các tab/renderers và API tại thời điểm rà soát. Một số thao tác tùy quyền, trạng thái module hoặc cấu hình host sẽ bị ẩn/từ chối. Một hành động được nhận (202/queued) không đồng nghĩa đã thành công; theo dõi job/controller cho tới trạng thái cuối. Trước thao tác xóa, repair, migration, storage, retention hoặc đổi Load Balancing cần sao lưu, kiểm tra tác động và sẵn sàng rollback.

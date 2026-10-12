# Full CI trực tiếp trong Admin — core 1.55.1, 2026-10-12

Vào Admin → Hệ thống → Cập nhật → Chạy Full CI. Nút tải helper xác thực khi cần, chờ xác thực thành công, gửi một POST /api/admin/system/updates/ci và trả trạng thái đã yêu cầu/đang chạy hoặc toast lỗi. Không cần mở GitHub để dispatch. Audit trước dispatch, recent-auth, updates.write, rate limit, SHA host/runtime và khóa reservation vẫn bắt buộc. Bấm lại khi đang chạy không tạo lượt trùng; timeout không xác nhận vẫn giữ reservation, không tự replay.

Màn hình hiển thị job, từng bước chờ/chạy/PASS/FAIL/skipped, thời gian và phần log kiểm thử đã lọc. HTTP tải lần đầu hoặc khi người dùng làm mới; cập nhật qua App.socket, cleanup khi rời trang. Máy chủ lấy metadata GitHub theo cache 15 giây khi có người theo dõi lượt đang chạy, không dùng AJAX polling ở trình duyệt. Phản hồi HTTP cũ không thay trạng thái socket mới bằng not_run/requested.

Workflow Full CI dùng scripts/ci-live-reporter.js cho đúng các lệnh release:check, test:integration, test:passkey-browser và public browser smoke trước đây. Giữ nguyên exit code, tee check.log/artifacts và release-evidence workflow. Reporter gửi tail TAP/kiểm thử tối đa 12.000 ký tự mỗi giai đoạn, mỗi 3 giây khi thay đổi; log app/raw JSON/env không gửi. Lỗi telemetry chỉ cảnh báo, không biến FAIL thành PASS hoặc làm mất kết quả kiểm thử. Log đầy đủ vẫn ở GitHub.

Callback POST /api/system/ci-progress dùng GitHub OIDC RS256, issuer/JWKS cố định, audience URL của endpoint, repository isbase64/myapp/id 1414460988, workflow full-ci.yml trên main, workflow_dispatch, SHA runtime và run/attempt có chữ ký. Không dùng cookie, không nhận SSH/root token, không cần secret GitHub mới. Workflow cần id-token:write; CI_LIVE_AUDIENCE trỏ URL HTTPS endpoint, app lấy audience từ APP_URL (hoặc CI_LIVE_AUDIENCE khi triển khai ở domain khác). Không dùng telemetry làm evidence CI: GitHub jobs/run và recorder vẫn là nguồn PASS/FAIL.

SystemCiLive lưu mỗi SHA/run/attempt, unique index, TTL 24 giờ, CAS sequence loại gói trùng/cũ, 2 tail tối đa 16 KiB mỗi tail và che dòng chứa credential. Endpoint rate limit 40/phút/IP; chỉ người có updates.read nhận trạng thái/log qua socket. Callback được đăng ký trước session/maintenance để CI không phụ thuộc cookie hay chế độ bảo trì. AI code repair không được sửa các file CI/telemetry này.

Validation trước push: browser thật cold lazy load, authenticated API/audit, double click, vi/en 390/1280, row persistence/text-only/socket PASS; RSA signature/scope/expiry/redaction/bounds và Mongo callback CAS/TTL PASS. Hai assertion integration cũ cập nhật theo upgrade Web Push nội dung thật và announcementFormat. Fast CI/GitHub/runtime/Full CI exact SHA ghi tại PR phát hành; không mượn evidence của 1.55.0.

## Khắc phục regression — 2026-10-12

Full CI 38167373386 thất bại ở dropdown Storage Lifecycle bị socket refresh thay thế. Giữ controls kết nối DOM, chỉ cập nhật bảng trạng thái. Release Evidence 38168022959 timeout do Redis publisher mở khi gate FAIL; release-smoke CLI đóng cache/realtime cluster sau xử lý, chờ kết nối đang khởi tạo. Không tăng timeout hoặc đổi FAIL thành PASS. Kiểm thử CLI dùng Mongo/Redis riêng, xác nhận exit code 0/1/0 và evidence đúng SHA.

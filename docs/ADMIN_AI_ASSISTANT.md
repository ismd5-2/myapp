# Trợ lý quản trị — giai đoạn 2
Ngày: 2026-10-11. Core 1.52.0. Chỉ role admin.

Mở /admin?tab=core&coreTab=assistant (Hệ thống nâng cao → Trợ lý AI).
Cấu hình OpenAI giữ cơ chế giai đoạn 1: mặc định tắt, model gpt-6-astra có thể đổi,
API key AES-GCM trong Mongo hoặc OPENAI_API_KEY. Key trống giữ khóa cũ; xóa khóa
Mongo không xóa biến môi trường. Lưu cấu hình và thực thi thao tác cần session
đăng nhập/xác minh trong 5 phút. Giữ TOTP_ENCRYPTION_KEY khi backup/chuyển máy.
ChatGPT subscription/lịch sử không tự được nhập vào dự án; API có billing riêng.

## Dữ liệu và đề xuất
Snapshot cố định: health/readiness, diagnostics CPU/RAM/swap/disk, Mongo/SMTP/socket,
cache/Redis/realtime, 20 log gần nhất trong 24h, Docker inventory tối đa 30 container.
Chỉ gửi trường chọn lọc; không gửi env, dump, user records, stack, arbitrary file,
Docker command/labels/env hoặc raw logs. Remote VPS và TTS live provider vẫn UNKNOWN.
Che bí mật được nhận diện, khóa riêng OpenAI, Bearer, URL credentials, email/IPv4.
Redaction không bảo đảm phát hiện mọi bí mật không có nhãn trong free-form text.

Responses URL cố định, redirect:error, store:false, timeout 60s, output 2200 token.
12 message gần nhất và snapshot lọc gửi tới provider. Một function strict schema
propose_admin_action chỉ trả action enum và reason. Backend kiểm lại tên, arguments,
giới hạn một proposal; proposal không có đường thực thi. Logs/evidence không cấp
quyền thao tác. UI dùng textContent; không chạy HTML/Markdown/shell từ AI.
Chat 5/phút/admin, input 4000 ký tự; history riêng owner, 40 message/thread,
TTL 30 ngày, tối đa 100 thread/admin; lease 120s chống request trùng.
Proposal lưu cùng message để xem lại, không tự tạo hoặc thực thi operation.

## Thao tác giai đoạn 2
Có thể dùng panel thao tác khi AI tắt/chưa có key:
- cache_rebuild: dùng repairTools/cache.rebuildAll hiện có, reload runtime config/quyền
  trên node hiện tại; invalidation Redis khi có kết nối, không chứng nhận tất cả node đã reload.
- cache_reconnect: dùng kiểm tra/ping Core Cache hiện có, không xóa Redis.
- restart_tts: chỉ container TTS cố định do host agent quản lý. Active synthesis có
  thể gián đoạn; container Running là kết quả restart, không chứng nhận model ready.

Bấm Xem trước → đọc scope/impact/target/image/release → Xác nhận và chạy.
Hủy/Escape không gọi execute. Preview lưu Mongo riêng owner, hiệu lực 10 phút;
execute đòi confirmed:true và recent-auth, chặn release thay đổi. Host restart
còn kiểm ID container đã xem trước, không restart container mới thay thế.
Danh sách backend enum cố định; không nhận command, service tùy ý, deployment,
database cleanup, file deletion hoặc restart Mongo/Redis/app.

CAS prepared→running và OperationLock chung chống thực thi trùng. Terminal receipt
không được chạy lại; API duplicate trả kết quả cũ. History/action receipt giữ 30 ngày.
Trước side effect, phải lưu audit confirmation; lỗi audit chặn chạy. Status/result
lưu trong receipt, audit hoàn tất cố gắng ghi riêng. Worker mất hoặc lỗi sau bắt đầu
là unknown; không tự replay. Sau 120s, history chuyển running bị gián đoạn sang unknown.
Kiểm diagnostics/nhật ký trước khi chủ động tạo operation mới.
Owner-only socket invalidation và reconnect sync; không AJAX polling.

## Host agent và triển khai
Forced SSH hiện có, pinned fingerprint, không Docker socket/public port mới.
assistant-status bổ sung descriptor restart_tts với container ID/image/state.
assistant-restart-tts nhận đúng operation ID 24hex, release SHA 40hex, container ID
12hex; host target cố định trong scripts/admin-assistant-actions.php.
Host kiểm checkout SHA, container identity và image prefix, flock, receipt ghi trước
docker restart timeout18s; mất kết nối/timeout → unknown. Cùng operation ID không
restart lần nữa, kể cả host receipt còn running sau crash. Receipt root-only ở
/www/backup/app-updates/assistant-actions; giữ khi backup/rollback, không tự xóa.
deploy.sh đồng bộ file agent mới qua pipeline trước release. Rollback giữ Mongo
settings/conversation/action records và host receipts.

## Kiểm thử và giới hạn
Targeted unit: node --test test/unit/admin-assistant.test.js.
Isolated Mongo acceptance: ADMIN_AI_TEST_MONGO chứa admin_ai_test; script xóa DB test.
Browser fixture vi/en 390/1280 kiểm text injection, double submit, preview, cancel,
confirmation và socket cleanup. PHP host fixture stub Docker, không restart TTS thật.
Fast CI đúng head → merge → pipeline deploy → health/readiness đúng merged SHA
và provider smoke hiện có. Full CI chỉ theo yêu cầu rõ của chủ repository.
OpenAI live và thao tác restart production chỉ chứng nhận khi có request thật;
stub provider/host fixture không phải bằng chứng đó.

Giai đoạn 2 implementation hoàn tất; CI/deploy và runtime được đối chiếu theo PR
phát hành. Giai đoạn 3 PENDING, chờ chủ repository báo tiếp tục. R8/HA PAUSED.

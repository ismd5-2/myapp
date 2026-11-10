# Trợ lý AI — tài liệu hiện hành 1.73.0

Bốn đợt nâng cấp đã được triển khai cùng đợt. Xem [hướng dẫn 1.73.0](ADMIN_AI_ASSISTANT_V2.md) cho chế độ tích hợp không key, hồ sơ/endpoint, năm giao thức, streaming, ngân sách và model nội bộ. Giao diện có Hướng dẫn sử dụng vi/en đầy đủ. Nội dung dưới giữ lịch sử nền tảng cũ; mô tả endpoint Responses cố định đã được thay bằng adapter/profile mới.

# Trợ lý quản trị — chẩn đoán, thao tác và sửa mã
Ngày: 2026-10-11. Core 1.55.0. Chỉ role admin.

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
phát hành. Giai đoạn 3 foundation không cần key xem mục dưới; AI/patch tự động PENDING. R8/HA PAUSED.

## Hỗ trợ phát triển khi chưa có API key

Panel Hỗ trợ phát triển nằm cùng trang Trợ lý AI. Nhập loại bug/enhancement, tiêu đề,
mô tả/các bước tái hiện, kết quả hiện tại/mong đợi; tùy chọn URL issue thuộc
https://github.com/isbase64/myapp/issues/<number> hoặc repository cũ ismd5/myapp. URL là tham chiếu do admin nhập:
backend không truy cập URL, không đồng bộ/trích xuất nội dung GitHub.

Bấm Lập hồ sơ công việc để lưu hồ sơ theo mẫu (manual_template), không phải phân tích
AI hoặc bản vá. Backend không gọi OpenAI, shell, GitHub, test runner hoặc deploy.
Checklist gồm rà scope/source, tái hiện test cách ly, branch/worktree, patch, test/Fast CI,
chuẩn bị rollback, CI đúng head, deploy qua pipeline và verify đúng runtime SHA.
Các bước khởi tạo PENDING; tiến độ do quản trị viên ghi nhận, không thay thế evidence được kiểm độc lập.
Full CI chỉ theo yêu cầu rõ của chủ dự án.

Baseline capture release/version/SHA, readiness/checks và thời điểm tạo, không tự lấy
raw logs/source/env. Khi mở hồ sơ cũ phải đối chiếu runtime/source lại; readiness tại
lúc tạo không xác nhận issue được sửa hay release tương lai ready.
Input giới hạn, dùng redaction hiện có + loại bỏ API key lưu Mongo trước persistence;
redaction không bảo đảm nhận diện mọi bí mật không có nhãn. Người dùng vẫn phải
rà nội dung trước chia sẻ hồ sơ. Không ghi nội dung issue vào audit.

Chỉ admin, owner-scoped list/detail, limit 100 hồ sơ còn hiệu lực, list 30 mới nhất.
TTL 30 ngày và filter expiry trên API (không phụ thuộc thời gian Mongo TTL monitor).
Socket invalidation riêng owner và sync khi reconnect, không polling. Audit failure
xóa hồ sơ vừa tạo và báo lỗi. Nội dung render textContent, JSON download tên cố định
theo ID; xuất checklist theo ngôn ngữ giao diện. Phạm vi và baseline bất biến; tạo mới để thay phạm vi. Tiến độ được thêm vào lịch sử, không sửa/xóa bản ghi cũ.

Mongo collection AdminAssistantBrief là dữ liệu mới cần giữ cùng settings/conversation/
action khi backup. Không thêm service, port hoặc dependency. Rollback core trước vẫn giữ
collection, không xóa dữ liệu. Export JSON không chứa owner ID, key hoặc prompt gửi provider.
Kiểm riêng: test/unit/admin-assistant-development.test.js,
scripts/admin-assistant-development-acceptance.js (ADMIN_AI_TEST_MONGO bắt đầu bằng admin_ai_test),
scripts/admin-assistant-browser.js (vi/en, 390/1280, có/không key).

Phạm vi giai đoạn 3 hiện tại: chuẩn bị hồ sơ/checklist và chuyển tiếp công việc.
Phân tích AI, sinh/review patch tự động chưa triển khai; chứng nhận live AI còn PENDING;
API key hiện tại trả HTTP 429 credit_balance_exhausted. Không coi mock là PASS live.


## Ghi tiến độ không cần API key — 1.54.0

Chọn hồ sơ → chọn bước và trạng thái → nhập ghi chú/bằng chứng → Ghi tiến độ.
Trạng thái gồm pending, in_progress, blocked và reported_complete (admin báo hoàn tất).
Báo hoàn tất phải kèm SHA commit 40hex và ghi chú; SHA là tham chiếu được nhập,
backend không truy cập GitHub hoặc kiểm chứng commit/test/CI/runtime. Không dùng
trạng thái này làm gate merge/deploy hay release certification. Baseline giữ nguyên.

POST /api/admin/core/assistant/briefs/:id/progress nhận revision, step, status,
note (1–4000 ký tự), releaseSha tùy chọn trừ reported_complete bắt buộc.
Lịch sử tối đa 100 bản ghi, TTL giữ theo hồ sơ gốc, không gia hạn khi cập nhật.
CAS revision cùng owner/expiry chặn lưu trùng/ghi đè; hồ sơ cũ thiếu revision
được xử lý như 0. Xung đột trả 409, UI tải hồ sơ mới và giữ ghi chú chưa lưu.
Audit metadata ghi yêu cầu trước CAS, không chứa note; audit failure chặn mutation.
Audit yêu cầu không là receipt thành công khi CAS thất bại. Socket riêng owner
đồng bộ cả lịch sử và hồ sơ đang mở khi reconnect, không polling.
JSON export chứa lịch sử và trạng thái tự ghi nhận từng bước. Schema mới tương thích
hồ sơ cũ; rollback giữ collection và lịch sử, bản cũ không hiển thị progress.

## AI sửa mã — 1.55.0

Trong hồ sơ, để trống File cần sửa để AI chọn từ danh mục file, hoặc nhập mỗi dòng
một đường dẫn. AI chọn rồi đọc tối đa 5 file JavaScript hiện có: public/js, services,
models, routers, test/unit; mỗi file <=48 KB, tổng <=96 KB. File auth/secret/permission/
session/config/agent/CI/deploy/dependency, symlink, tạo/xóa file và migrations nằm
ngoài phạm vi này. Không hỗ trợ mọi loại thay đổi; phạm vi không phù hợp báo lỗi.

Responses dùng structured text.format json_schema, store:false, không tools/shell.
Kiểm schema, paths, source SHA256, bounds và bí mật được nhận diện trước lưu.
Chỉ gửi issue đã che dữ liệu và các file được chọn, không env/DB/log/SSH key.
Bản sửa lưu riêng owner, TTL 7 ngày, tối đa 20 bản còn hiệu lực. AI tắt hoặc key
trống chặn tạo; 429 hiển thị lỗi hạn mức. Ngày 2026-10-11 key thật vẫn trả
credit_balance_exhausted, nên live AI PENDING; không coi provider fixture là PASS live.

Xem Trước/Sau → Áp dụng và kiểm thử → xác nhận. Recent-auth, owner/expiry, audit trước
CAS và exact runtime SHA là bắt buộc. Baseline hồ sơ lịch sử không thay source release
hiện tại. Mỗi bản sửa chỉ nộp host một lần; mất SSH response là UNKNOWN, Refresh để
đọc receipt, không tự replay. Chỉ nhận stdin JSON có bounds vào forced command:
assistant-patch <24hex> <40hex>, assistant-patch-status <24hex>.

Host kiểm tracked blob/hash/mode, release checkout/runtime và disk >=3 GiB; chỉ một
worker, giữ deploy lock trong lúc test. Nhánh ai/repair-<id> ở worktree riêng, không
reset/ghi checkout production. Hooks Git tắt. Runner build từ image/manifests baseline
đã tin cậy trước khi chạy generated code. Sandbox user 1000, network none, rootfs
read-only, drop ALL capabilities, no-new-privileges, pids128, RAM768MB/1CPU, tmpfs riêng,
source mount read-only, log-driver none và cap log host tối đa 32 MiB; không mount Docker socket, token, env hoặc DB/volume production.
Syntax/Prettier/static/hygiene/unit checks phải đạt. Kiểm main còn đúng base mới push.

PR chỉ được mở sau checks PASS; GitHub Fast CI exact head mới merge, main CI/pipeline
mới deploy. Không tự dispatch Full CI. Token host thêm Pull requests read/write trên
isbase64/myapp để tạo PR; Contents read và Actions read/write vẫn giữ, push dùng Deploy
key riêng hiện có. PR API lỗi/không đủ quyền => branch_pushed, mở liên kết compare để
tạo PR thủ công; không giả vờ đã merge/deploy. Published chỉ nghĩa PR đã mở.

Receipt/log/manifest tạm ở /www/backup/app-updates/assistant-patches (root-only).
Không trả raw test log ra frontend. Runner container/image và manifest bị gỡ khi worker
xong; worktree thất bại giữ để chẩn đoán, không tự xóa source chưa kiểm được. Giữ Mongo
AdminAssistantPatch và host receipt khi backup/rollback; TTL Mongo không tự xóa log,
nhánh hoặc worktree host. Dọn job cũ do quản trị viên kiểm tra và thực hiện riêng.
Socket riêng owner cập nhật tiến độ khi app sống; sau restart có thể Refresh receipt.
Full CI/browser certification, kiểm provider và live AI là những bằng chứng riêng.

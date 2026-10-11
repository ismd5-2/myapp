# Trợ lý quản trị — giai đoạn 1
Ngày: 2026-10-11. Core 1.51.0. Chỉ dành cho role admin.

Mở /admin?tab=core&coreTab=assistant (Hệ thống nâng cao → Trợ lý AI).
Mở Cấu hình OpenAI, nhập model được tài khoản API hỗ trợ và API key, bật rồi lưu.
Thay đổi cấu hình cần đăng nhập/xác minh lại trong 5 phút. Key trống giữ key cũ;
Xóa khóa đã lưu chỉ xóa key Mongo, không xóa OPENAI_API_KEY nếu operator có cấu hình biến môi trường đó.
Mặc định tắt và chưa có key. ChatGPT subscription/lịch sử không được nhập tự động.
Model mặc định gpt-6-astra, có thể đổi; quyền truy cập và billing phải được thiết lập trên OpenAI Platform.
Cấu hình lưu model/enabled và AES-GCM key riêng trong AdminAssistantSettings, không trả key ra API.
Giữ TOTP_ENCRYPTION_KEY khi backup/restore/chuyển VPS. Không gửi key trong frontend/log/audit.

## Phạm vi
Snapshot cố định: health/live, readiness, CPU/RAM/swap/disk và Mongo/SMTP/socket qua
systemHealth, cache/Redis/realtime, 20 log warn/error gần nhất trong 24 giờ.
Không gửi arbitrary file, env, database dump, user records hoặc log details/stack.
Snapshot áp dụng node app hiện tại; CPU/RAM dựa diagnostics sẵn có, disk là filesystem app.
Docker inventory lấy qua forced-command SSH agent hiện có bằng assistant-status cố định (timeout 6s, 30 container), chỉ name/image/state/status; không inspect env/command/labels hoặc raw logs. Không có Docker socket, shell của model, model tool/function, restart/cleanup/deploy/SMTP test hay TTS probe.
Docker inventory UNKNOWN nếu host agent chưa có/có lỗi; raw logs, VPS từ xa và live TTS health vẫn UNKNOWN.
Đầu vào/log là dữ liệu không tin cậy; prompt yêu cầu trích field + thời điểm, tách quan sát/giả thuyết/UNKNOWN.
Redaction che khóa cấu hình được nhận diện, key OpenAI, Bearer, credentials URL, email/IPv4,
private-key blocks và secret fields. Không thể bảo đảm phát hiện mọi bí mật không có nhãn hoặc dữ liệu cá nhân bất kỳ trong free-form text.
Chỉ gửi các trường chẩn đoán đã chọn. Lịch sử nguồn không được sửa hoặc xóa.

## Lưu trữ và giới hạn
Responses API cố định https://api.openai.com/v1/responses, redirect bị chặn, store=false.
OpenAI nhận câu hỏi đã che bí mật, 12 message gần nhất và snapshot đã lọc.
History riêng owner admin, giữ tối đa 40 message/thread, TTL 30 ngày, 100 thread/admin, danh sách 30 thread mới nhất.
Lease Mongo 120s chống hai request cùng thread, timeout provider 60s; lỗi không ghi cặp message chưa hoàn tất.
5 request chat/phút/tài khoản, input tối đa 4000 ký tự, output budget 2200 token.
Hiển thị token count, không quy đổi thành giá tiền ước đoán.
Audit chỉ lưu trạng thái, model, evidence time và token count, không lưu prompt/key/log payload.
AI text dùng textContent; không chạy Markdown/HTML/lệnh.
Chat có phí sử dụng API; chưa chứng nhận live provider cho đến khi có API key hợp lệ và request thật.

## Kiểm thử và rollout
Targeted unit: node --test test/unit/admin-assistant.test.js.
Isolated Mongo acceptance: ADMIN_AI_TEST_MONGO phải chứa admin_ai_test, chạy scripts/admin-assistant-acceptance.js;
script xóa database test sau kiểm thử, tuyệt đối không dùng Mongo production.
UI fixture: node scripts/admin-assistant-browser.js (Chromium, vi/en, 390/1280).
Fast CI đúng head, merge, deploy đúng SHA; health/readiness/provider smoke hiện có qua deploy pipeline.
Full CI chỉ khi chủ repository yêu cầu rõ. Không mượn evidence release cũ.
Nếu chưa có OpenAI key: triển khai phần ứng dụng, xác nhận lỗi not_configured; live AI vẫn PENDING.
Rollback bằng deployment pipeline hiện có; không xóa settings/history để rollback.

Giai đoạn 2 (thao tác) và 3 (phát triển) PENDING, chỉ bắt đầu khi chủ repository báo tiếp tục.

VPS evidence trước push: targeted 8 unit PASS; isolated Mongo ownership/encryption/lease/failure acceptance PASS; browser fixture vi/en 390/1280 PASS; PHP syntax hai agent file và Docker inventory read thật PASS. Local Fast CI 578 PASS, 0 FAIL, 5 SKIP môi trường. OpenAI live PENDING, không chạy Full CI.

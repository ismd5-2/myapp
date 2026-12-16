# Trợ lý AI 1.73.0 — bốn đợt nâng cấp
## Cho phép gửi mã từ Code Editor · 1.122.0

Trong **Kết nối AI**, chọn hồ sơ mặc định đã bật và hỗ trợ JSON. Chỉ bật quyền dùng trong Code Editor nếu nhà cung cấp được phép xử lý mã nguồn. Hồ sơ cũ mặc định tắt quyền này. Tắt lại và lưu để chặn yêu cầu mới. Việc tắt quyền không thu hồi dữ liệu nhà cung cấp đã nhận.

Trong trình soạn thảo, Admin lưu tệp JavaScript được hỗ trợ, chọn tối đa 12.000 byte, chọn tác vụ rồi kiểm tra mã sắp gửi, nhà cung cấp, mô hình và dự toán nếu có đơn giá. Máy chủ kiểm tra cả tệp tối đa 24.000 ký tự để phát hiện dữ liệu có thể nhạy cảm. Cần tự rà lại trước khi đồng ý gửi. Phần mã gửi đi chỉ gồm vùng chọn. Có thêm chỉ dẫn tác vụ, ngôn ngữ trả lời và định dạng JSON.

Duyệt từng phần khác biệt trong 10 phút. Với tác vụ viết kiểm thử, phần đề xuất được thêm sau vùng chọn. Đọc lại vị trí chèn trước khi chấp nhận. Từ chối hoặc đóng để bỏ đề xuất. Khi áp dụng, kiểm tra lại quyền, phiên bản và hồ sơ. Chỉ bản nháp riêng được cập nhật. Có thể hoàn tác lô, chạy kiểm thử và duyệt PR riêng. Trợ lý không chạy lệnh hoặc tự phát hành. Khi mất kết nối, kiểm tra lịch sử sử dụng trước khi gửi lại để tránh tính phí hai lần.

## Hướng dẫn ban đầu

Phạm vi Website/Admin, Hệ thống nâng cao → Trợ lý AI. Giao diện có sáu tab:
Tổng quan, Trò chuyện, Công cụ, Hồ sơ công việc, Lịch sử, Kết nối AI.
Hướng dẫn từng nút nằm trong `core_help.assistant` (vi/en).

## 1. Trợ lý tích hợp không key

Chọn **Trợ lý tích hợp** để tra cứu và chẩn đoán bằng quy tắc, không gọi model.
Chức năng vẫn hoạt động khi AI tắt, key trống/hỏng hoặc endpoint không kết nối được.

- Kiểm tra readiness, CPU/RAM/swap/disk/inode, Mongo/SMTP/socket/Redis và lỗi gần đây.
  Kết quả ghi thời điểm, trường đo, mức độ và bước kiểm tra; thiếu dữ kiện là unknown.
- Tra cứu từ khóa vi/en trong runbook kiểm soát, kèm file, dòng, hash và release SHA.
  Chỉ mục từ khóa cục bộ, không dùng embeddings hay tải tài liệu từ URL người dùng.
- Lưu hai lần kiểm tra để so sánh, nhóm lỗi/request ID và xuất JSON đã lọc.
  Tạo hồ sơ sự cố liên kết snapshot; hủy hộp thoại không tạo hồ sơ.
- Sáu quy trình hướng dẫn: website chậm, Redis, email, TTS, addon và VPS.
  Các bước chưa chạy được ghi là cần kiểm chứng; lệnh nhanh dẫn tới màn hình hiện có.
- Báo cáo vận hành lấy metadata có giới hạn từ backup, job lỗi, addon, provider smoke
  đúng release và tiến độ CI. Tiến độ tự ghi không chứng nhận GitHub CI thành công.

Snapshot chỉ phản ánh node/phạm vi quan sát. Không kết luận nguyên nhân chỉ từ
chênh lệch hai lần đo hoặc chứng nhận remote VPS/TTS live từ trạng thái container.

## 2. Hồ sơ API và endpoint ngoài

Trong **Kết nối AI**, tạo hồ sơ, chọn giao thức, nhập **Base URL**, model và key.
Base URL có thể giữ tiền tố proxy; không nhập sẵn endpoint cuối. Giao diện hiển thị
đích request dự kiến. Model ID hỗ trợ `/` và `:` (tối đa 200 ký tự).

| Giao thức | Base URL ví dụ | Đường dẫn được nối |
|---|---|---|
| OpenAI Responses | `https://api.openai.com/v1` | `/responses` |
| Chat Completions tương thích | `https://openrouter.ai/api/v1` | `/chat/completions` |
| Anthropic Messages native | `https://api.anthropic.com/v1` | `/messages` |
| Gemini native | `https://generativelanguage.googleapis.com/v1beta` | `/models/<model>:generateContent` |
| Ollama native | `http://model.internal:11434` | `/api/chat` |

Key mã hóa riêng từng hồ sơ bằng AES-GCM, không trả về trình duyệt. Ô key trống giữ
key cũ; chọn Xóa key để xóa. `OPENAI_API_KEY` chỉ dùng hồ sơ OpenAI chính thức cũ,
không tự chuyển sang host khác. Thay đích/giao thức có key phải nhập lại key hoặc
chủ động xóa. Hồ sơ mặc định thiếu/hỏng không tự chuyển dữ liệu sang provider khác.
Giữ `TOTP_ENCRYPTION_KEY` khi sao lưu/chuyển máy; key không đọc được có thông báo
để nhập lại, không làm hỏng chế độ tích hợp.

Endpoint public yêu cầu HTTPS/TLS hợp lệ, không credentials/query/fragment trong
URL, không theo redirect. DNS được kiểm tra tất cả địa chỉ rồi ghim vào kết nối.
Để dùng model nội bộ, quản trị viên chọn **Đích nội bộ tin cậy** cho chính hồ sơ
đó; HTTP/private IP chỉ được phép trong lựa chọn này. Metadata/link-local/multicast
vẫn bị chặn. Không chọn trusted cho endpoint không do mình quản lý.

Chọn kiểu JSON: schema chặt, JSON object, hoặc hướng dẫn JSON cho proxy/model
không hỗ trợ schema. Backend vẫn kiểm tra schema kết quả chọn file/sinh patch.
Temperature bỏ trống sẽ không gửi tham số, phù hợp model không hỗ trợ tùy chọn đó.

**Kiểm tra khả năng** gửi bốn request nhỏ độc lập cho chat, JSON, tools, streaming;
không dùng source/log production. Kết quả gắn phiên bản cấu hình/model, có thể chỉ
đạt một phần. Chat không bắt buộc tools; tính năng sửa mã cần JSON đạt. Sửa cấu
hình liên quan sẽ xóa kết quả kiểm tra cũ. Probe được tính vào hạn mức.

Lưu/đặt mặc định/xóa/probe cần admin và recent-auth, CSRF, audit. Lưu dùng revision
và khóa chung để ngăn ghi đè hoặc default/delete chạy đua. Tối đa 20 hồ sơ bổ sung.
Hồ sơ legacy và hồ sơ mặc định không thể xóa.

## 3. Trò chuyện, streaming và hạn mức

Chọn chế độ và hồ sơ; tùy chọn gửi chẩn đoán, nhóm lỗi hoặc tài liệu liên quan.
Mẫu câu hỏi hỗ trợ tóm tắt sự cố, đề xuất bước kiểm tra và gợi ý test; chỉ điền
bản nháp, không tự gửi. Đổi chế độ/provider tạo ngữ cảnh mới và giữ bản nháp.
Hội thoại gắn chế độ, profile và revision. Lịch sử cũ vẫn đọc được nhưng không tự
gửi sang provider/cấu hình mới; tạo trò chuyện mới khi cần.

Bật trả lời dần khi model đã đạt probe streaming. Nút Dừng hủy HTTP/provider,
giữ bản nháp. Đóng trang hoặc mất request không tự phát lại. Socket.IO dùng kênh
riêng owner, đồng bộ khi kết nối lại và cleanup khi rời tab, không polling.
Request ID có receipt bền vững, chống gửi trùng và từ chối cùng ID khác nội dung.

Giới hạn request/token theo ngày UTC, theo admin và hồ sơ; 0 là không giới hạn
loại đó. Tối đa hai request đồng thời mỗi admin/hồ sơ/ngày. Trước khi gửi, dự trù
token bằng số byte request + giới hạn output + phần đệm; hạn mức nhỏ có thể từ
chối sớm dù usage thực tế thấp. Khi có usage, kết toán theo provider. Khi thiếu
usage, hủy/lỗi hoặc worker mất, giữ mức dự trù bảo thủ; lease quá hạn được thu hồi
và tính vào lần nhận request tiếp theo. Đây không phải bộ đếm hóa đơn chính xác.

Thống kê 30 ngày: số request/lỗi, input/output token, lượng tính vào hạn mức và
thời gian đáp ứng trung bình. Chi phí chỉ ước tính khi nhập cả hai giá USD/triệu
token; không suy đoán giá theo model. Trình duyệt không nhận key/lease.

## 4. Model nội bộ và giao thức native

Ollama có thể dùng không key; vLLM/LM Studio qua Chat Completions tương thích.
Chạy model trên máy/VM riêng phù hợp tài nguyên, bảo vệ bằng firewall/private
network; không mở cổng model công khai. Trong Docker, `localhost` là container
app: dùng DNS/IP nội bộ thực tế hoặc host gateway đã cấu hình, không mặc định
`host.docker.internal` luôn có sẵn trên Linux.

Thử nghiệm thật trên quangpro: Ollama 0.13.0 + qwen3:0.6b (Q4_K_M, khoảng 523 MB)
đạt chat tiếng Việt, JSON schema và streaming qua adapter không key. Model nhỏ
này không đạt tool-call contract; không chứng nhận đủ công cụ hay chất lượng sửa
mã. Container thử giới hạn 2 GiB RAM/2 CPU, context 2048; không cài vào production.
Anthropic/Gemini/OpenAI được kiểm tra giao thức bằng HTTP fixture; cần key/model
thật của quản trị viên và probe tương ứng để chứng nhận endpoint đã chọn.

## Dữ liệu, thao tác và phát hành

Chat/chọn file/sinh patch dùng chung adapter. Backend chỉ nhận tối đa một đề xuất
thao tác hợp lệ, không chạy lệnh từ model. Cache/TTS vẫn qua preview → xác nhận,
recent-auth, audit, operation lock và receipt cũ. Sửa mã vẫn qua sandbox, allowlist,
PR/CI và pipeline; không ghi thẳng source production.

Collection mới: profiles, usage (TTL 35 ngày), snapshots (TTL 7 ngày, tối đa 100
mỗi owner), runs (TTL 1 ngày). Truy vấn owner/expiry được kiểm tra trước TTL cleanup.
Giữ conversation/action/brief/patch và dữ liệu legacy; không migration phá hủy.
Rollback source giữ collection và key mã hóa. Không tự bật AI, đổi mặc định hay
cài model khi deploy. Không áp dụng thay đổi APK Native trong bản này.

Kiểm tra: assistant unit, HTTP/Mongo integration và Chromium vi/en × light/dark ×
320/390/1280 trong `AI Assistant CI`, cùng Fast CI/lab/pipeline hiện có. Full CI chỉ
theo yêu cầu riêng. Fixture không thay thế kiểm tra provider thật; chỉ báo deployed
khi runtime đúng merged SHA và health/readiness đã được đối chiếu.

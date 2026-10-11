> Provider hiện chạy cùng máy QuangIT trên VPS1; đường dẫn /opt/quangit-tts và volume jobs/cache giữ nguyên. Xem [TTS_VPS1.md](TTS_VPS1.md) khi chuyển queue hoặc rollback về VPS2.

# TTS async jobs — Issue #241

Ngày 2026-10-11; core 1.50.10; AI Voice Studio 1.2.1. Không thay R8/HA. Full CI chỉ theo yêu cầu rõ.

## API và cách dùng

API Key header X-API-Key với scope addons.invoke; addon phải được cài/bật và chủ key bật. Cookie API tương đương tại /api/addons/ai-voice-studio.

- POST /api/core/v1/addons/ai-voice-studio/jobs: input, voice, speed, response_format (mp3/wav); trả HTTP 202 và data.id ngay.
- GET /jobs: 50 job mới nhất còn hạn của chủ key.
- GET /jobs/:id: trạng thái, completedChunks/totalChunks, progress, expiresAt.
- GET /jobs/:id/audio: stream file thành phẩm, private/no-store; 409 nếu chưa xong.
- POST /jobs/:id/cancel và /resume: body {}; resume dùng các đoạn đã checkpoint.
- API đồng bộ /speech giữ tương thích 20.000 ký tự/request; dùng /jobs cho văn bản dài.
- Không có quota lượt gọi/ký tự tích luỹ theo tài khoản. Giới hạn kỹ thuật job 200.000 ký tự/request; chia đoạn tối đa 230 ký tự. Có thể gửi nhiều job theo sức chứa hiện tại.

401/403 cho auth/scope/addon; 404 cho job sai owner/hết hạn; 409 cho trạng thái không hợp lệ; 503 cho provider/queue/storage bận. Không dùng ID provider trong API công khai. API key không đặt trong URL.

## Queue, lưu trữ và phục hồi

Queue đặt cạnh model ở VPS2, SQLite WAL và file checkpoint riêng theo job. Chỉ một worker uvicorn và một luồng sinh âm thanh; model lock dùng chung với API đồng bộ. Core Job Queue hiện có giới hạn runtime 300 giây và budget jobs/minute, không phù hợp với tác vụ TTS nhiều giờ; core vẫn dùng native models, lifecycle, cron và realtime hiện có, không sửa generic queue.

Provider mặc định: tối đa 32 job queued/running toàn hệ thống, disk budget 2 GB, free disk tối thiểu 500 MB; reserve bảo thủ 6.000 byte/ký tự (tối thiểu 1 MB/job). Admission xét file đang có + reservation; từ chối 503 khi tài nguyên thiếu. WAV từng đoạn ghi atomic trước cập nhật checkpoint. Ghép bằng ffmpeg đọc/ghi file, không giữ toàn bộ bản ghi dài trong RAM. Kiểm budget/free disk trước ghép. Đây là bảo vệ tài nguyên dùng chung, không phải quota tài khoản.

TTL cố định 24 giờ từ lúc tạo, gồm văn bản/checkpoint/âm thanh. Core Mongo mapping có TTL; provider tự dọn file và DB record mỗi vòng worker. ID ngẫu nhiên, file chỉ qua bridge private, truy vấn Mongo luôn owner + expiry. Uninstall không xóa dữ liệu giữ mapping theo lifecycle cũ; deleteData huỷ job và xóa mapping, provider files hết hạn tự dọn.

Huỷ hợp tác tại ranh giới đoạn; đoạn đang chạy có thể mất thêm vài giây. Huỷ trong khi ghép không công bố file; ffmpeg có timeout 180 giây. Resume không kéo dài TTL. Khởi động lại provider chuyển running về queued, dùng lại các đoạn đã checkpoint; đoạn chưa checkpoint có thể sinh lại. Một replica provider duy nhất trên volume này; chưa hỗ trợ HA hay nhiều worker chung SQLite. Stop/reload/validation addon chỉ dừng observer/routes; provider jobs tiếp tục bền vững, được đọc lại khi addon bật/nạp lại. Chỉ cancel của owner hoặc deleteData huỷ job. Khởi động lại core không huỷ job.

Giao diện Metronic i18n vi/en dùng App.socket, sự kiện addon:ai-voice-studio:job chỉ gửi tới private-user owner. HTTP tải đầu/khi reconnect; không polling trình duyệt. Listener và fetch dọn khi rời trang. Âm thanh tải/preload=none và có nút huỷ/tiếp tục.

## Triển khai và rollback

1. Đợi Fast CI exact head PASS, merge, deploy core bằng pipeline/deploy.sh exact merged SHA.
2. Trên VPS2 sao chép ops/kokoro-vi/api.py, jobs.py, Dockerfile, docker-compose.yml từ đúng SHA vào /opt/quangit-tts; giữ .env, vendor, cache. Tạo jobs/ mode 700, mount ./jobs:/data/jobs. KOKORO_JOB_ROOT mặc định /data/jobs. Build và restart api; giữ một uvicorn worker.
3. Cập nhật riêng AI Voice Studio lên 1.2.1 từ example ZIP bằng manager; capability approval cron:manage theo fingerprint đã kiểm, không bulk-update addon khác. Mapping model mới additive; không thay collection cũ.
4. Kiểm model loaded, core health/readiness/runtime SHA, provider smoke SMTP/reCAPTCHA và authenticated TTS jobs/audio/owner isolation/browser.
5. Rollback core/addon bằng backup manager và core SHA trước; giữ jobs volume/SQLite để có thể tiếp tục khi phục hồi provider mới. Provider cũ không xử lý job async; không xóa volume. Stop admission trước khi đổi topology. Không coi evidence cũ là chứng nhận SHA mới.

## Kiểm thử

Node targeted và Python queue tests, real Mongo/provider staging và benchmark được ghi ở docs/PROJECT_STATUS.md. Không stress-test toàn bộ 200.000 ký tự hay 32 job dài đồng thời; CPU VPS2 hữu hạn. Fast CI/deploy evidence chỉ xác nhận theo SHA thực tế. Không chạy Full CI.

### Evidence staging 2026-10-11

Node 7/7; Python 6/6; browser vi/en, 390/1280, cancel-confirm và socket cleanup PASS. Real Mongo/provider: owner 404, >20k admission/cancel và WAV/MP3 PASS. Benchmark 972 ký tự/5 đoạn sau SIGKILL đoạn 1: 81,86 giây, WAV 3.184.878 byte, peak RAM sample 1.117,18 MiB/CPU 154,84% (container budget 1,5 CPU). Không phải stress test tối đa hay chứng nhận mọi giọng. Lệnh benchmark trên staging: python3 ops/kokoro-vi/benchmark_jobs.py --url http://127.0.0.1:18889 --token-file /tmp/issue241-staging.env --restart-container quangit-tts-241-staging. Không dùng restart-container với production.

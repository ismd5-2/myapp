# Kokoro cùng máy QuangIT

Ngày 2026-10-11; core 1.50.10 / AI Voice Studio 1.2.1. VPS1 103.173.226.136 có khoảng 1,8 GiB RAM; provider CPU/ONNX trước đây chạy trên VPS2 160.250.180.38. Không liên quan R8/HA.

## Cấu hình

Dùng Compose riêng từ ops/kokoro-vi tại /opt/quangit-tts, giữ vendor, cache, jobs, .env và RELEASE_SHA. Không commit token/model/audio. Trên máy ít RAM, thêm swap riêng 2 GiB (chmod 600, mkswap/swapon, khai báo /etc/fstab), kiểm free/df trước; swap giảm nguy cơ OOM nhưng không thay RAM cho throughput. Profile VPS1 trong .env provider:

```dotenv
KOKORO_IMAGE=quangit-kokoro-vi-api:1.50.10
KOKORO_BIND=172.17.0.1
KOKORO_PORT=18988
KOKORO_CPUS=0.75
KOKORO_THREADS=1
KOKORO_MEM_LIMIT=1400m
KOKORO_MEMSWAP_LIMIT=2400m
KOKORO_API_TOKEN=<giữ token cũ>
```

Kiểm Docker host gateway thực tế trước khi chọn bind; không bind 0.0.0.0. App .env giữ KOKORO_VI_URL=http://host.docker.internal:18988 và token cũ, không cần đổi owner mappings MongoDB. Base Compose mặc định localhost:8888, 2 CPU, 2700m RAM/swap cho máy riêng; không mặc định dùng profile VPS1 khi cài máy khác. Sau khi chuyển thành công, disable quangit-kokoro-tunnel.service.

Image phải có api.py/jobs.py đúng bản release; có thể docker save/load image đã kiểm chứng từ máy cũ và tag 1.50.10, hoặc build từ source/vendor tương ứng. Chạy docker compose up -d --no-build api để tránh build nặng đồng thời với core deploy. Giới hạn log 3 x 10 MB, graceful stop 30 giây.

## Chuyển máy không mất checkpoint

1. Đo RAM/swap/disk và queue counts; chuẩn bị image/vendor/cache trên máy mới khi worker cũ còn chạy. Preflight dùng volume jobs riêng và loopback port riêng, không dùng queue thật trên hai worker.
2. Dừng preflight. Dừng admission qua bridge rồi dừng provider cũ với grace 30 giây. API TTS có khoảng gián đoạn ngắn; core vẫn phục vụ.
3. Khi worker cũ đã dừng, tar/copy toàn bộ jobs gồm SQLite/WAL/SHM, thư mục checkpoint và audio; giữ mode 700. Lưu manifest checksum và metadata id/status/done/total/revision/expires trước chuyển (không payload văn bản).
4. Chạy worker mới từ volume đã copy; chỉ một worker đọc/ghi queue. Startup đưa running về queued, tiếp tục từ checkpoint; TTL không reset. Không tạo job UUID hoặc owner mappings mới.
5. Kiểm checksum bản copy trước startup, provider loaded=true/voices/auth, audio cũ giữ nguyên, API key tạo job 202 → completed → tải MP3/WAV; health/readiness và runtime SHA của core.
6. Sau acceptance disable tunnel và restart policy container cũ; giữ dữ liệu/image máy cũ để rollback. Không tự xóa cache/audio production.

## Rollback

Dừng bridge/admission local và provider VPS1 trước; copy queue mới nhất từ VPS1 về VPS2 khi cả hai đã dừng, giữ bản backup queue cũ. Không khởi động lại snapshot VPS2 cũ nếu VPS1 đã nhận job mới, vì sẽ mất mappings/checkpoint/audio mới. Khởi động provider VPS2 với restart unless-stopped, xác nhận model/auth, rồi enable/start SSH tunnel cũ. App URL/token không đổi.

## Giới hạn và nghiệm thu

Queue single-worker, max 32 pending và admission theo dung lượng đĩa vẫn giữ. 200.000 ký tự/request là trần kỹ thuật, phụ thuộc chỗ trống (6000 byte/ký tự reserve, floor 500 MB). Profile 0,75 CPU ưu tiên giữ tài nguyên core; thời gian tạo giọng có thể dài hơn VPS2. Không chạy build/test nặng cùng lúc synthesis. Theo dõi docker stats, free, df và OOMKilled; không gọi sample smoke là stress test.

Chỉ chạy targeted checks/Fast CI trên PR head; Full CI theo yêu cầu rõ. Sau merge, core deploy vẫn dùng pipeline/exact SHA hiện có; provider chạy độc lập nên core deploy không được cancel queue.

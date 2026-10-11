> Topology hiện tại chuyển sang VPS1 theo yêu cầu ngày 2026-10-11. Xem [TTS_VPS1.md](TTS_VPS1.md); phần VPS2/tunnel bên dưới là hướng dẫn topology cũ và rollback.

# Kokoro-Vietnamese: VPS 2 và addon AI Voice Studio

Ngày: 2026-10-11. Đây là tính năng TTS độc lập, không liên quan R8/load balancing.

## Trạng thái đã kiểm thực tế

- VPS 2: `160.250.180.38`, CentOS Stream 9, 2 vCPU / ~3.7 GiB RAM.
- Source: `/opt/quangit-tts` trên VPS 2.
- Docker: `quangit-kokoro-vi-api`, CPU/ONNX, cổng chỉ bind `127.0.0.1:8888`.
- `/health` trả `{"status":"ok","model":"kokoro-vi","loaded":true}`, Docker `healthy`.
- `GET /v1/voices` (Bearer) liệt kê 14 giọng.
- `POST /v1/audio/speech` sinh WAV tiếng Việt PASS: 24 kHz, mono, 16 bit, cỡ 136 KiB.
- VPS còn khoảng 15 GB ổ đĩa và 1.8 GiB RAM available sau thử nghiệm.
- Chưa stress-test nhiều request, chưa kiểm chứng từng giọng hoặc MP3 ở bước này.

## Cài lại VPS 2

Đảm bảo Docker và Docker Compose đã có. Sao chép toàn bộ `ops/kokoro-vi/` thành `/opt/quangit-tts/`, đặt tên `Dockerfile`, `docker-compose.yml`, `api.py`, `.dockerignore`. Lấy source upstream tại:

```bash
mkdir -p /opt/quangit-tts/vendor /opt/quangit-tts/cache
cd /opt/quangit-tts/vendor
curl --fail --location --output kokoro-src.tar.gz \
  https://codeload.github.com/iamdinhthuan/Kokoro-Vietnamese/tar.gz/refs/heads/main
tar -xzf kokoro-src.tar.gz
cd /opt/quangit-tts
python3 -c 'import secrets; print("KOKORO_API_TOKEN="+secrets.token_urlsafe(48))' > .env
chmod 600 .env
docker compose build api
docker compose up -d
curl -fsS http://127.0.0.1:8888/health
```

Model ONNX và voicepack được tải từ Hugging Face trong lần khởi động đầu, lưu tại `cache/`. Nên pin commit/digest upstream trước khi triển khai lâu dài. Không commit `.env`, model cache hay private key. Chỉ xuất cổng lên localhost; không thay bằng `0.0.0.0`.

## Cầu nối VPS 1 → VPS 2 (chưa chứng nhận production)

VPS 1 phải mở SSH tunnel an toàn, không mở cổng 8888 ra Internet. Docker QuangIT đã có `host.docker.internal:host-gateway`:

```bash
# chạy trên VPS1 sau khi xác nhận private SSH key và host gateway
ssh -N -o BatchMode=yes -o ExitOnForwardFailure=yes \
  -o ServerAliveInterval=30 -o ServerAliveCountMax=3 \
  -L 172.17.0.1:18988:127.0.0.1:8888 root@160.250.180.38
```

Để duy trì sau reboot, cài unit `ops/kokoro-vi/quangit-kokoro-tunnel.service` trên VPS1 sau khi kiểm chứng IP gateway `172.17.0.1` thực tế. Đường truyền nội bộ đi qua SSH và cổng chỉ nghe trên Docker bridge của host.

Trong `.env` trên VPS 1, nhập:

```dotenv
KOKORO_VI_URL=http://host.docker.internal:18988
KOKORO_VI_TOKEN=<cùng token trên VPS2, không commit>
```

Compose chuyển hai biến vào container app. Chỉ khi bridge có health OK, token chính xác và Fast CI/PR PASS mới cài/bật addon.

## Addon QuangIT

- Source `examples/addons/ai-voice-studio`. `services/addons/example.js` đăng ký làm ví dụ để tạo ZIP và cài từ Admin.
- `addon.json`/native entry/user route tự bật/tắt theo lifecycle addons, không nạp middleware vào `server.js`.
- Giao diện Metronic, i18n `vi/en`, AJAX với CSRF, MP3/WAV và lựa chọn 14 giọng; tốc độ 0.8/1/1.2/1.5.
- URL `/api/addons/ai-voice-studio/voices`, `/api/addons/ai-voice-studio/speech` yêu cầu đăng nhập. Client không nhìn thấy Bearer Token.
- Chỉ một request được xử lý đồng thời trong container model; API đồng bộ nhận 20.000 ký tự; async nhận 200.000 ký tự/request và dùng hàng đợi resource admission (không quota tài khoản).

## Kiểm thử còn cần

1. Test bridge VPS1 → VPS2 từ container QuangIT; kiểm 401 khi thiếu Bearer.
2. Test `mp3`, giọng thứ hai, đầu vào lỗi, timeout, service VPS2 restart và thao tác sau restart.
3. Chạy targeted test của addon và Fast CI trên đúng PR head; Full CI chỉ khi chủ repo yêu cầu.
4. Merge khi Fast CI PASS; deploy theo release identity; xác nhận /health, /ready, phiên bản/SHA và addon frontend thực tế.


## TTS async — core 1.50.9 / addon 1.2.0, 2026-10-11

Issue #241: queue/checkpoint/TTL/private streaming, mount jobs volume và runbook cập nhật riêng addon/provider tại [TTS_ASYNC_JOBS.md](TTS_ASYNC_JOBS.md). API đồng bộ giữ 20.000 ký tự; async tối đa 200.000/request, không quota theo tài khoản; bảo vệ CPU/đĩa/concurrency vẫn áp dụng.

# API Key cá nhân dành cho addon

Ngày 2026-10-11; phát hành dự kiến QuangIT 1.50.8.

## Quyền truy cập và cách dùng

Tận dụng hệ thống API Key hiện hữu của QuangIT, không tạo kho secrets thứ hai. Người dùng vào **Hồ sơ → Bảo mật → API Keys**, tạo key với scope `addons.invoke`. Mỗi key chỉ được xem **một lần**, có thể xoay/thu hồi; khóa của tài khoản bị khóa cũng bị từ chối.

Mỗi lần gọi API phải có header `X-API-Key: qit_...`; không đặt key trong query URL. Các tuyến ngoài trình duyệt được bảo vệ đồng thời bởi 4 lớp:

1. Key hợp lệ, chưa bị thu hồi/hết hạn và thuộc tài khoản đang hoạt động.
2. Scope `addons.invoke` được cấp cho key.
3. Addon đã cài và bật toàn hệ thống, chưa bị quarantine, role của chủ key phù hợp.
4. Chủ key cũng đã bật addon trong "Quản lý tiện ích". Tắt addon hoặc tắt trong tài khoản làm API key bị từ chối ngay, không thể bypass bằng gọi thẳng.

Với addon worker, mọi addon đã bật đều có `POST /api/core/v1/addons/:id/run` để gọi `server.js` của chính gói. Nếu addon cung cấp `externalApi` trong native host, có thể cung cấp API riêng theo cùng đường dẫn `/api/core/v1/addons/:id/*` mà không cần sửa core. Các route native hiện hữu dùng cookie vẫn yêu cầu đăng nhập và không tự mở ra qua API Key.

## TTS Kokoro-Vietnamese

Danh sách giọng:

```bash
curl -H "X-API-Key: qit_YOUR_SECRET" \
  https://quangit.pro/api/core/v1/addons/ai-voice-studio/voices
```

Tạo MP3:

```bash
curl -X POST https://quangit.pro/api/core/v1/addons/ai-voice-studio/speech \
  -H "X-API-Key: qit_YOUR_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"input":"Xin chào từ QuangIT.","voice":"diem_trinh","speed":1,"response_format":"mp3"}' \
  --output voice.mp3
```

Các định dạng: mp3/wav; giọng theo GET /voices; tốc độ 0.65-1.5. Đầu ra là tệp nhị phân, không phải JSON. Nếu lỗi, trả envelope JSON theo tiêu chuẩn.

**Không áp quota sản phẩm theo lượt gọi/người dùng và không thu phí theo ký tự** cho addon API. Bỏ giới hạn 700 ký tự cũ: TTS tự chia văn bản thành đoạn để tránh giới hạn 510 phoneme của model. Có **giới hạn an toàn 20.000 ký tự/một HTTP request** (và 40 MB âm thanh, 10 phút) để không làm cạn RAM của VPS2 2 vCPU. Văn bản dài hơn có thể chia thành nhiều request, không giới hạn tổng số request. Đây không phải cam kết tốc độ hoặc khả năng đáp ứng đồng thời vô hạn. DDoS, network/proxy, CSRF API header và hạ tầng vẫn có biện pháp bảo vệ. Không bypass global IP/network protection.

Với những scope không phải addon, hạn mức API Key hiện có vẫn áp dụng. Ghi usage mỗi giờ cho addon tương tự core để người dùng/Admin có thể xem lịch sử.

OpenAPI tổng hợp: `GET /api/core/openapi.json`.

## Deploy và kiểm chứng

- VPS2: cập nhật `/opt/quangit-tts/api.py` theo `ops/kokoro-vi/api.py`, rebuild riêng `docker compose up -d --build api`; xác nhận tạo MP3/WAV dài qua tunnel, rollback được bản file cũ.
- VPS1: triển khai core mới qua Fast CI + release pipeline theo SHA, không chạy Full CI trừ khi chủ repo yêu cầu.
- Addon `ai-voice-studio` cần được nâng từ 1.0.0 lên 1.1.0 qua installer chuẩn từ ZIP ví dụ, không sửa trực tiếp package immutable trong Mongo.
- Smoke trên API key thật: scope thiếu 403, key sai 401, chưa bật addon 403, role không đủ 404, tạo âm thanh 200, thoát user disabled; UI Metronic trên mobile.


## TTS async — core 1.50.9 / addon 1.2.0, 2026-10-11

Issue #241: queue/checkpoint/TTL/private streaming, mount jobs volume và runbook cập nhật riêng addon/provider tại [TTS_ASYNC_JOBS.md](TTS_ASYNC_JOBS.md). API đồng bộ giữ 20.000 ký tự; async tối đa 200.000/request, không quota theo tài khoản; bảo vệ CPU/đĩa/concurrency vẫn áp dụng.

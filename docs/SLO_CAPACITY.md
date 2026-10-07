# P4 — SLO, Metrics & Capacity

## Mục tiêu

P4 tạo baseline hiệu năng trước khi tối ưu. Hệ thống theo dõi cửa sổ 15 phút gần nhất, lưu snapshot baseline mỗi 5 phút và giữ lịch sử theo Retention Manager (capacitySamples, mặc định 30 ngày).

## Nhóm SLO

| Nhóm | SLO mặc định | p95 mặc định | Error rate |
| --- | ---: | ---: | ---: |
| Auth | 99.5% | 800 ms | 2% |
| Admin API | 99% | 1200 ms | 2% |
| Public pages | 99.5% | 800 ms | 1% |
| Webhooks | 99% | 3000 ms | 5% |
| Job queue | 99% | 5000 ms | 5% |

Các request 5xx và 429 được tính là lỗi availability. 4xx do dữ liệu/quyền người dùng không làm giảm SLO. Job và webhook được đo trực tiếp tại worker/delivery thay vì suy đoán từ HTTP.

## Capacity signals

Dashboard Admin → Hệ thống → SLO & công suất hiển thị:

- request rate;
- job/webhook backlog và tuổi item cũ nhất;
- Socket.IO connection count;
- event-loop p50/p95/p99/max;
- RSS/heap và RAM hệ thống;
- MongoDB ping latency;
- Redis ping latency;
- baseline 24 giờ.

Ngưỡng được lưu trong config slo_capacity_settings. system.read được xem; system.write mới được sửa.

## Alert / Incident

Background evaluator chạy mỗi phút. Một ngưỡng phải vượt liên tiếp theo alertConsecutive (mặc định 3 lần) mới tạo Incident. Incident dùng fingerprint ổn định theo metric nên không sinh bản ghi trùng. Cảnh báo cùng loại có cooldown mặc định 30 phút. Khi metric phục hồi, Incident được resolve và Event Timeline nhận event slo.threshold.recovered.

## Load-test profiles

Dry-run mặc định:

    npm run load:test
    npm run load:test -- guest
    npm run load:test -- login
    npm run load:test -- webhook
    npm run load:test -- share

Chạy thật trên local/staging:

    npm run load:test -- guest --run --seconds=15 --concurrency=10

    LOAD_TEST_LOGIN_EMAIL=test@example.com \
    LOAD_TEST_LOGIN_PASSWORD='test-password' \
    npm run load:test -- login --run --seconds=15 --concurrency=10

    LOAD_TEST_ADMIN_TOKEN='...' \
    LOAD_TEST_WEBHOOK_ID='...' \
    npm run load:test -- webhook --run --seconds=15 --concurrency=5

    LOAD_TEST_SHARE_PATH='/share/notes/example' \
    npm run load:test -- share --run --seconds=15 --concurrency=10

Script chặn https://quangit.pro mặc định. Chỉ trong maintenance/test window được duyệt mới đặt LOAD_TEST_ALLOW_PRODUCTION=1.

## Cách lấy baseline

1. Để production chạy bình thường ít nhất 24 giờ.
2. Mở SLO & công suất và ghi nhận RPS trung bình/đỉnh, backlog đỉnh, socket đỉnh và p95 của từng nhóm.
3. Chạy từng load profile trên staging/local.
4. Chỉ tăng/giảm threshold sau khi có số liệu thực; threshold là ngưỡng cảnh báo, không phải hard limit chặn traffic.

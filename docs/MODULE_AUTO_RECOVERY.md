# Module Auto-Recovery

Module Auto-Recovery (core 1.30.1) là lớp phục hồi có kiểm soát nằm trên **Module Registry + Repair Tools + SystemTask**. Nó không tự restart process, không gọi Docker và không có quyền chạy tùy ý mọi Repair Tool.

## Nguyên tắc an toàn

Một action chỉ được chạy tự động khi đồng thời thỏa cả ba điều kiện:

- Repair Tool có `autoSafe: true`.
- `destructive: false`.
- `risk: "low"`.

Hiện có ba policy:

| Module | Health reason | Repair Tool |
| --- | --- | --- |
| Core Cache | `redis_unavailable` | `cache_reconnect` |
| Config | `config_not_loaded` | `cache_rebuild` |
| Permission Engine | `permissions_empty` | `cache_rebuild` |

Các thao tác cleanup auth, sửa index, sửa Config flag, xóa orphan media, restart process/container, disable addon hoặc thay đổi dữ liệu destructive **không được auto-run**.

## Guard

Auto-Recovery kiểm tra mỗi 30 giây, bắt đầu sau 15 giây kể từ khi các service lõi đã khởi tạo.

- Cần 2 health check lỗi liên tiếp trước khi thử recovery.
- Observation được throttle trong MongoDB theo cụm, nên nhiều Node instance không thể cùng tính một chu kỳ lỗi thành nhiều lần.
- Cooldown 5 phút sau mỗi lần recovery.
- Tối đa 3 recovery thất bại trong cửa sổ 30 phút.
- Sau ngưỡng trên, circuit breaker mở 30 phút.
- Nếu module khỏe lại, circuit được đóng và bộ đếm lỗi được reset.
- Dependency bắt buộc phải healthy trước khi action chạy.

## Nhiều Node instance

Trạng thái nằm trong MongoDB collection `modulerecoverystates`.

Mỗi attempt phải claim lease 60 giây bằng update nguyên tử. Nhờ vậy nhiều Node instance có thể cùng giám sát nhưng chỉ một instance được phép chạy recovery cho cùng module tại một thời điểm.

## Audit, Incident và SystemTask

Mỗi recovery chạy qua `SystemTask` với kind `module_auto_recovery`.

- Thành công: ghi Audit `module.auto_recovery.success`.
- Thất bại: ghi Audit `module.auto_recovery.failed`.
- Khi bắt đầu, Incident Center nhận incident cảnh báo. Nếu recovery thành công incident đó được resolve.
- Recovery thất bại giữ incident mở; khi circuit breaker mở sẽ tạo/cập nhật incident critical.

Không lưu credential/secret trong recovery state, task metadata hoặc audit metadata.

## Admin UI

Admin → Hệ Thống Nâng Cao → Modules hiển thị:

- Auto-Recovery bật/tắt.
- Số policy được phép tự chạy.
- ngưỡng consecutive failure, cooldown và circuit breaker.
- trạng thái từng module: Ready / Observing / Blocked / Cooldown / Recovering / Circuit open.
- Repair Tool được phép chạy tự động.

Module không có policy hiển thị **Manual only**.

## Cấu hình

Biến môi trường:

```env
MODULE_AUTO_RECOVERY_ENABLED=true
```

Đặt `false` để tắt mọi automatic repair. Module Registry vẫn tiếp tục health check và Repair Tools thủ công vẫn hoạt động.

## Khi circuit breaker mở

Không tăng ngưỡng hoặc bỏ guard để ép hệ thống tự sửa. Kiểm tra:

1. Module Registry reason/dependency.
2. SystemTask gần nhất có kind `module_auto_recovery`.
3. Incident Center và Audit Log.
4. Repair Tools preview/manual action nếu cần.

Nếu nguyên nhân gốc được sửa và module trở lại healthy, state tự reset. Nếu module vẫn degraded, circuit sẽ cho phép thử lại sau thời gian mở.

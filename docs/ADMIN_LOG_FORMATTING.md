# QuangIT Admin — Log dễ đọc (vi/en)

## Phạm vi

Admin Dashboard → Hệ thống → Logs và Hệ thống nâng cao → Docker → Xem log sử dụng cùng module `public/js/log-formatter.js` (được tải lazy khi mở các trang này).

- Ví dụ: `{"time":"2026-10-15T04:29:37.167Z","level":"info","message":"cache.initialized","driver":"redis","redis":"up","fallback":false}`
  → `04:29:37 15/10/2026 [info] ⓘ Hệ thống Cache đã khởi tạo (redis: up)` (badge/icon màu info Metronic).
- `error/cache.failed` hiện badge/icon đỏ và dịch `Hệ thống Cache khởi tạo thất bại`.
- `warn` vàng, `debug` và dòng thường xám. Ngày tháng dạng `HH:mm:ss DD/MM/YYYY`, dùng **giờ UTC từ nguồn ISO** để giữ `04:29Z` tương ứng `04:29` như log gốc (tooltip ghi UTC); không cộng timezone thiết bị.
- Tên sự kiện quen thuộc được chuyển qua khoá `log_format.*` trong locales vi/en, không ghi cứng chuỗi ngôn ngữ trong JS. Đã bổ sung các sự kiện bootstrap `realtime.cluster_initialized`, `realtime.socket_enabled`, `realtime.socket_disabled`, `database.connected`, `server.started`, nhóm server shutdown/process errors cùng các sự kiện request/cache. Sự kiện chưa có bản dịch giữ nguyên `message` để dễ truy vết, không tự suy diễn.
- Trang **Admin → Nhật ký thay đổi** sử dụng cùng formatter để dịch các hành động Docker/Full CI. Trên điện thoại, bảng thu gọn còn một cột hành động, thông tin thời gian/người thực hiện và nút xem chi tiết nằm trong cùng ô; trên desktop giữ bảng bốn cột. Giữ `item.action` kỹ thuật trong thuộc tính title, trong bộ lọc và metadata; không sửa dữ liệu audit.
- Ưu tiên trường `time` trong JSON, sau đó tới Docker log timestamp. Với Cache, tóm tắt `redis` trên cùng dòng; các trường đơn giản khác lấy tối đa 3 cặp và loại các tên key nhạy cảm.

## Bảo toàn dữ liệu và an toàn

- **Không sửa `services/logger.js`, Mongo SystemLog, stdout/stderr JSON, Docker API, socket hoặc file log.** Log máy đọc được giữ nguyên.
- Giao diện Docker có nút `Xem log gốc` / `Xem log dễ đọc`; tìm kiếm so cả raw và thông điệp, download vẫn là dữ liệu gốc do backend cung cấp.
- Dòng văn bản thường và JSON lỗi cú pháp hiển thị nguyên văn, không nuốt log. Không dùng `innerHTML`; chỉ tạo DOM bằng `textContent` nên văn bản HTML trong log không thực thi. Giữ giới hạn 500 dòng, tail 50/100/200/500, pause, autoscroll, reconnect và quyền `docker.logs`.
- System Logs tra cứu cảnh báo và lỗi đã lưu theo trang. Chi tiết tải khi mở và hiển thị JSON đã lọc để xem stack hoặc ngữ cảnh yêu cầu. Bảng dùng giờ trình duyệt, cùng múi giờ với bộ lọc. JSON chi tiết giữ thời gian UTC.
- Bổ sung `log_format.<key>` tương ứng trong cả `locales/vi.json`, `locales/en.json` nếu muốn đặt tên dễ đọc cho sự kiện mới, không sửa formatter.
- Chỉ chạy Fast CI + bài nghiệm thu trình duyệt liên quan. **Không Full CI** nếu chủ dự án chưa yêu cầu.

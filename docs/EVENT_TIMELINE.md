# Event Timeline nâng cao

Core 1.28.0 mở rộng **Event Bus + CoreEvent hiện có**, không tạo event store thứ hai.

## Dữ liệu tương quan

Mỗi CoreEvent mới có thể lưu:

- `requestId`: ID request HTTP đã tạo event.
- `correlationId`: mặc định bằng requestId, có thể truyền riêng cho workflow dài.
- `actor`: user hiện tại nếu event phát sinh trong request đã xác thực.
- `resource.type` + `resource.id`: tài nguyên liên quan.
- `source`, `name`, `payload` và thời gian như trước.

Request context dùng AsyncLocalStorage nên service không phải truyền `req` xuyên qua nhiều lớp chỉ để ghi correlation. Event từ SystemTask vẫn truyền actor/resource rõ ràng.

## Admin UI

**Admin → Hệ Thống Nâng Cao → Job & Event → Event Timeline** hỗ trợ:

- tìm nhanh theo tên event, source, request/correlation ID và resource;
- lọc chính xác theo event name, source, request ID, correlation ID, actor, resource type/id;
- lọc khoảng thời gian;
- xem payload trong details;
- xem số ngày retention, số event đang chờ cleanup và event cũ nhất;
- deep-link sang Audit cùng Request ID;
- deep-link sang Incident hoặc System Task khi event có resource tương ứng;
- bảng tải thêm theo infinite table và action dùng Metronic/App.actionMenu.

## Retention

Timeline dùng trực tiếp cấu hình `coreEvents` của Data Retention Manager. Không có TTL hoặc scheduler riêng. Event cũ được dọn theo job retention hiện có.

## Bảo mật / giới hạn

- API timeline chỉ nằm dưới Core Admin permission hiện có.
- Actor filter bắt buộc ObjectId hợp lệ.
- Chuỗi filter được giới hạn độ dài; quick-search escape ký tự regex trước khi tạo literal regex.
- Payload đi qua logger sanitizer trước khi lưu; không dùng Timeline như kho secret.
- Event lifecycle của SystemTask không fan-out webhook để tránh tạo nhiễu ngoài hệ thống.

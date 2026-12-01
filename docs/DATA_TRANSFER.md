# Data Import / Export Center — core 1.24.0

Admin → Hệ Thống Nâng Cao → Nhập / Xuất dữ liệu. Gói JSON có phiên bản giữ được cấu trúc lồng nhau và HTML. Định dạng CSV dành cho các trường cơ bản của cờ tính năng. Dùng Backup Center để sao lưu và phục hồi toàn hệ thống.

## Resource và quyền

Cần transfer.read để xem/xuất; transfer.write để preview/apply. Mỗi resource còn yêu cầu quyền đọc/ghi tương ứng. Quyền được kiểm tra lại tại apply; grant riêng không thay thế quyền resource.

| Resource | Quyền resource | Trường được phép |
| --- | --- | --- |
| configs | settings.read/write | site_keywords (string ≤500), analytics_enabled (boolean); public/description của bản ghi có sẵn được giữ, type theo schema |
| roles | permissions.read/write | key, name, description, grants đã đăng ký; không builtIn, không assignments của user |
| features | features.read/write | key, name, description, enabled, rollout, roles, users; chỉ bản ghi đang hoạt động |
| site | settings.read/write | appName, description, theme, language, announcementEnabled/Title/Content; không credentials, URL, logo, maintenance/session/auth policy |
| layout | layout.read/write | header/footer/homepage, mỗi khối enabled/html/mode=safe; sanitize như Site Studio |

Feature Flags giữ IDs user mục tiêu: kiểm tra các ID có ý nghĩa trên hệ thống đích trước khi apply. Role grant không biết trên máy đích bị từ chối. Config chỉ nhận hai key trên, không nhận arbitrary nested objects. Layout xuất khối đã sanitize, nhập chỉ thay các khối này trong draft, giữ CSS/JS/head/pages/design/navigation hiện có. Không tự xuất bản; dùng Appearance lưu nháp → xem trước → xuất bản.

Không hỗ trợ plaintext secret, API key, mật khẩu, token, khóa riêng, mã executable/full-mode layout hoặc cấu hình tùy ý trong gói. Trường ngoài schema bị từ chối, không bị bỏ qua âm thầm. Secret đang có không bị đụng.

## Hợp đồng gói và API

JSON format=core-data, version=1, resources là object chứa tên resource và array bản ghi. ExportedAt là metadata tùy chọn. Tối đa 2 MiB UTF-8 và 500 mục sau khi mở rộng thiết lập site thành các key config. Chọn ít resource hơn nếu export vượt giới hạn; không cắt ngầm dữ liệu.

Ví dụ tối thiểu:

```json
{
  "format": "core-data",
  "version": 1,
  "resources": {
    "features": [{
      "key": "new-dashboard",
      "name": "New dashboard",
      "description": "",
      "enabled": false,
      "rollout": 100,
      "roles": [],
      "users": []
    }]
  }
}
```

| API dưới /api/admin/core/data-transfer | Hành vi |
| --- | --- |
| GET / | Resource có thể đọc/ghi + giới hạn |
| POST /export với {resources:[...]} | Trả bundle JSON trong data; cần transfer.read + read grants dù dùng POST, ghi SystemTask/Audit |
| POST /export với {resources:["features"],filter:{q:"…"}} | Xuất toàn bộ cờ khớp tìm kiếm trên bảng Cờ tính năng. Kiểm quyền tài khoản và quyền đọc lần nữa trước khi trả dữ liệu. |
| POST /preview với bundle | Validate toàn gói, chuẩn hóa/sanitize, so sánh create/update/unchanged; valid=false trả lỗi resource/row, không tạo plan |
| POST /preview-csv với {csv:"…"} | Xem trước CSV cờ tính năng qua cùng luồng plan và xác nhận. Lỗi trả số dòng trong tệp. |
| POST /:id/apply với {} | Chỉ nhận plan ID đã preview; không nhận payload thay thế |
| GET /history?page=1&limit=10 | Metadata preview/import của chính tài khoản; không trả nội dung gói |

API dùng auth session + CSRF và admin middleware hiện có. File được đọc ở client rồi gửi JSON; server không nhận đường dẫn hay ZIP tùy ý. UI tải file bằng Blob sau export, textarea đổi nội dung lập tức hủy preview đang hiển thị. Hủy SweetAlert không gọi apply.

CSV dùng UTF-8, chấp nhận BOM và nghỉ dòng trong ô có dấu ngoặc kép. Tiêu đề cột theo thứ tự `key,name,description,enabled,rollout`. Giới hạn CSV là 2 MiB và 500 dòng dữ liệu. `enabled` nhận `true` hoặc `false`, `rollout` từ 0 đến 100. Bản ghi cùng mã cập nhật các trường CSV và giữ nhóm, tài khoản mục tiêu. Mã lặp trong cùng tệp và bản ghi đang ở thùng rác là lỗi. Xem trước có lỗi sẽ chặn xác nhận. Nếu dữ liệu đổi sau khi đã ghi một số dòng, lịch sử và Trung tâm tác vụ ghi số dòng đã áp dụng.

## Preview, conflict và kết quả

- Dry-run không ghi source, chỉ tạo DataTransferPlan và audit metadata. Invalid package không lưu nội dung vào plan, không trả giá trị lỗi ra log/audit.
- Plan gắn actor, hết hạn 10 phút, tối đa 5 preview chưa hết hạn mỗi tài khoản. MongoDB TTL xóa preview; expiry vẫn được kiểm tra ở apply, không phụ thuộc lịch TTL.
- Apply kiểm tra quyền hiện tại, preflight fingerprint tất cả bản ghi trước lần ghi đầu. Mỗi lần ghi còn kiểm tra source và timestamp/revision; key mới dựa unique index, Feature Flag vẫn phải chưa ở Trash.
- Shared OperationLock dùng cùng lease với backup/restore, ngăn import song song và import trong backup/restore. Plan được claim atomic, không thể áp dụng lại dù gửi đồng thời.
- Tạo/cập nhật theo key; không xóa bản ghi khác, không restore Trash và không đổi ID có sẵn. Layout dùng revision CAS và mutate(save) của Site Studio.
- Các row là thao tác atomic riêng; MongoDB standalone không có transaction toàn gói. Conflict trước preflight không ghi row nào; conflict sau đó dừng và ghi số row đã áp dụng. Không tự rollback row khác vì có thể ghi đè thay đổi mới của người dùng. Xem history/SystemTask, xuất lại hiện trạng rồi tạo preview mới.
- Cache config/features/permissions được refresh, role thay đổi xóa user cache, emit Event Bus hiện có và Socket.IO account:data-transfer đúng actor; không polling.
- SystemTask data_import/data_export và audit data_transfer.preview/export/import/import_failed chỉ ghi references/counts, không ghi source values.
- Sau success/failure nội dung plan bị xóa ngay, metadata giữ tối đa 24 giờ bằng TTL; Audit/SystemTask theo retention hiện có. Restart đánh dấu applying bị gián đoạn thành failed, không tự apply lại; đã áp dụng có thể gồm thao tác cuối chưa kịp ghi checkpoint trước khi process dừng.

## Vận hành

Không có dependency hay env mới. Collection datatransferplans có TTL expiresAt=0 và index actor/createdAt. Giữ trong backup cơ sở dữ liệu cùng phần còn lại; preview là dữ liệu tạm, import bị gián đoạn phải review source. TTL index của plan không xóa source config/role/Feature Flag/layout.

Kiểm thử gồm safe export/secret exclusions, version/size/duplicate/type validation, permission/ownership, dry-run, expiry/replay/concurrent apply, preflight conflict, race sau preflight và partial result, draft-only layout, cache, tasks/audit, restart, xác nhận/Hủy, 10-row scroll, text escaping, delegated reader và mobile.

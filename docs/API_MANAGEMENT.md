# API Management Center — 1.22.0

Trong Admin → Hệ Thống Nâng Cao → Quản lý API. api.read cho phép xem inventory và usage, api.write cho phép tạo/sửa/xoay/thu hồi. Trang Bảo mật vẫn quản lý key của chính tài khoản. Admin có thể nhập ID tài khoản chủ key; để trống dùng tài khoản hiện tại. Không đổi chủ key sau tạo. Scope phải được cả chủ key và người thao tác cho phép; quyền cấp cao được kiểm tra lại ở mỗi request. Tài khoản bị tắt/khóa/banned hoặc key hết hạn/thu hồi bị từ chối.

Key qit_ được phát hành riêng với SHA-256 hash trong database, chỉ trả credential thô lúc tạo/xoay, không dùng JWT đăng nhập lâu dài. Danh sách, socket, usage và audit không trả hash/credential. Gửi X-API-Key (hoặc X-Tool-Key), không đặt key vào URL. Ví dụ: curl -H "X-API-Key: <key>" https://quangit.pro/api/core/v1/me

OpenAPI tại /api/core/openapi.json. Các scope hiện tại: profile.read/write, notifications.read/write, config.read, health.read, backups.read, users.read. Các scope quản trị cần quyền system.read/backups.read/users.read tương ứng của chủ key. Key không được dùng để truy cập Admin hay phát hành key khác.

Quota tính theo ID key trong cửa sổ cố định. Trung tâm phòng thủ cho phép đổi cửa sổ dùng chung và quota mặc định cho key mới hoặc key chưa có giá trị. Mặc định là 120 request trong 1 phút. Quản lý API cho phép đặt 1–10.000 request cho một key trong cửa sổ hiện hành. MongoDB atomic chia sẻ giữa replicas; trả RateLimit-Limit/Remaining/Reset, 429 và Retry-After khi vượt quota, 503 khi không lấy được bộ đếm MongoDB. Giới hạn IP chung (mặc định 360 request/phút) vẫn áp dụng và có thể chặn trước quota key; không được tính trong usage per-key. Xoay giữ cùng ID/quota/history, credential cũ mất hiệu lực ở các lần xác thực mới; request đã được xác thực vẫn có thể hoàn tất. Thu hồi giữ metadata, thay hash bằng giá trị ngẫu nhiên không có credential phát hành, không cho bật lại key.

Inventory phân trang 10 dòng, filter owner ID/scope/status. Mỗi key hiển thị lastUsedAt (ghi tối đa mỗi 60 giây), requests/lỗi/429/thời gian trung bình theo hourly buckets trong 24 giờ gần nhất. History hourly được giữ tối đa 30 ngày (MongoDB TTL dọn bất đồng bộ). Thống kê ghi sau response, mang tính quan sát và có thể thiếu mẫu nếu database/process lỗi; quota là synchronous. Chỉ lưu count/status class/duration, không lưu payload/header/query/IP. Key sai/thiếu/hết hạn chưa xác thực không tạo usage record. Usage cho key đã xác thực gồm cả scope denied và quota exceeded.

Lifecycle phát account:api-keys cho chủ key và core:api-management cho người có api.read; usage gom invalidation tối đa một lần mỗi 5 giây trên process. Trình duyệt dùng App.socket và refresh/reconnect, không polling. Audit api_key.create/update/rotate/revoke dùng metadata an toàn.

HTTP quản trị /api/admin/core/api-management: GET inventory, POST create, PATCH /:id config, POST /:id/rotate, DELETE /:id revoke, GET /:id/usage. Cookie session + CSRF như các API Admin khác. Bảng 10 dòng ban đầu, tải thêm 10 ở ngưỡng 80%; lịch sử dùng quy ước tương tự.

Kiểm thử: test/integration/api-management-mongo.test.js, test/browser/api-management.test.js; release:check, bộ integration và browser trên MongoDB riêng app_ci. Phiên bản này không triển khai Trash/Restore.

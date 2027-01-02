# Studio giao diện và vận hành lõi 1.19.0

## Chỉnh sửa giao diện

Mở **Admin → Website → Giao diện**. Admin có toàn quyền chỉnh phần trình duyệt: Header, Footer, Trang chủ, HTML, CSS, JavaScript, Head/SEO, màu/font/kích thước, menu, tài nguyên và trang riêng.

1. Chọn vùng cần sửa và bật nội dung tùy chỉnh.
2. Chỉnh mã nguồn hoặc chọn **Công cụ chỉnh sửa → Chỉnh sửa trực quan**. Có khối mẫu, sửa chữ, thuộc tính, màu và kéo/di chuyển khối. Ctrl/Cmd+S lưu nháp, Ctrl/Cmd+Enter xem trước, Tab thụt mã.
3. **Lưu nháp** hoặc bật tự lưu. Nháp chưa thay đổi website đang chạy.
4. Xem trước máy tính/tablet/điện thoại hoặc nhập chiều rộng riêng. Xem trước trực quan không chạy script; chế độ chạy JavaScript dùng iframe với origin riêng và không được truy cập trang quản trị cha.
5. Chọn **Xuất bản** để xem riêng phần chưa lưu, phần đã lưu và toàn bộ chênh lệch với bản công khai. Áp dụng thay đổi CKEditor trước khi duyệt. Nếu nháp còn thay đổi, chọn **Lưu nháp riêng**. Bản đã lưu được giữ lại khi hủy. Kiểm tra trạng thái xem trước và cú pháp, nhập ghi chú rồi xác nhận đúng revision. Nếu chuẩn hóa thay đổi nội dung hoặc có xung đột, dừng để duyệt lại.

Chọn **HTML đầy đủ** để dùng class/style bất kỳ, script, iframe, form và SVG. Chế độ an toàn vẫn có bộ lọc cũ cho người chỉ được giao sửa nội dung. Domain bên ngoài cho script/style/ảnh/font/kết nối/frame/media/form được thêm trong Thiết kế → CSP và chỉ áp dụng sau xuất bản.

Biến trong HTML: `{{siteName}}`, `{{siteDescription}}`, `{{year}}`, `{{logo}}`, `{{navigation}}`, `{{pageTitle}}`, `{{userName}}`, `{{accountUrl}}`. Giá trị người dùng được escape. Đây là HTML phía client, không phải template EJS thực thi trên server.

Trang riêng có URL `/p/<slug>`, tiêu đề/mô tả SEO và lựa chọn công khai/chỉ người đăng nhập. Tệp Studio là tài nguyên **công khai của website**, khác kho file riêng của từng tài khoản. Người không có quyền code chỉ tải ảnh bitmap; admin/code editor được tải loại tệp khác. Tên file do server sinh, không ghi đè file core.

Lịch sử lưu trong collection riêng, không bị cắt còn 10 phiên bản. Mỗi lần xuất bản giữ lại giao diện trước đó. **Khôi phục** đưa phiên bản cũ vào nháp; xem trước và xuất bản để áp dụng. Nhập/xuất JSON dùng định dạng `app-appearance-v1`. Khi có phiên khác sửa, API trả 409; tải lại nháp hoặc xuất JSON trước để giữ thay đổi của mình. Thời gian, tên người thao tác, revision và ghi chú mô tả lần xuất bản. Nội dung là giao diện ngay trước lần đó. Xem trước lịch sử không chạy script và không thay đổi nháp.

Nháp, xuất bản và lịch sử nằm trong MongoDB; CSS/JS mới được phục vụ từ bản đã xuất bản. CSS/JS trên volume cũ vẫn được đọc làm điểm khởi đầu, không bị ghi đè khi chỉ lưu nháp. Admin dùng giao diện gốc; trang xác thực/bảo trì có phần trình bày riêng trong tab Auth & bảo trì, không nạp CSS/JS công khai. Xem [hướng dẫn](AUTH_SYSTEM_STUDIO.md). Muốn quay về mặc định: **Thao tác bản nháp → Tắt toàn bộ tùy chỉnh → Xuất bản**.

Studio cho lưu tối đa 16 MiB UTF-8 cho mỗi trường mã HTML, CSS hoặc JavaScript. HTML Việt/Anh được tính riêng. Các mẫu HTTP và email chỉ hỗ trợ các loại mã mà trình chỉnh sửa của chúng đã cho phép. Trình duyệt chia request lớn thành từng phần dưới 1,1 MiB, gắn với phiên đăng nhập và thao tác đích. Giới hạn JSON của toàn bộ thao tác là 128 MiB.

Các bản nháp hoặc bản xuất bản lớn lưu mã theo phần trong MongoDB và dùng giao dịch của replica set để tham chiếu bản hoàn chỉnh. Kho sao lưu giữ các phần của phiên bản đã lưu. Dữ liệu tải lên tạm tự hết hạn sau 15 phút và được bỏ khỏi bản sao lưu. Khi hạ cấp xuống bản trước tính năng này, khôi phục bản sao lưu trước đợt nâng cấp vì phiên bản cũ chỉ đọc được cấu hình lưu trực tiếp trong tài liệu.

## Trang Liên hệ

Vào **Admin → Studio giao diện → Website → Liên hệ** hoặc mở `/admin?tab=layout&editor=contact`. Trang công khai nằm tại `/contact`. Trang vẫn hoạt động khi chưa có tùy chỉnh, kể cả trên website đã có bản nháp trước 1.215.0.

1. Bật **Nội dung tùy chỉnh**. Sửa **HTML · VI** và **HTML · EN** cho từng ngôn ngữ. Mỗi ô chứa phần thân của trang bên trong `[data-contact-page]`. Ô HTML trống dùng mẫu mặc định của ngôn ngữ đó. CSS và JavaScript dùng chung cho hai bản dịch. Nhập mã thuần trong từng ô CSS và JavaScript.
2. Dùng công cụ chỉnh sửa để định dạng, tìm và thay thế. Lưu nháp với Ctrl/Cmd+S. Xem trước bằng Ctrl/Cmd+Enter. Chọn khách hoặc thành viên để xem đích của nút gửi và tra cứu. Xem trước mặc định bỏ script. Chế độ chạy JavaScript dùng iframe cô lập, dữ liệu mô phỏng và chặn gửi biểu mẫu, kết nối API.
3. Kiểm tra bản so sánh từng trường rồi xuất bản. Người sửa cần `layout.write` và `layout.code`. Người duyệt thay đổi mã cần `layout.read`, `layout.publish` và `layout.code`. Chỉ dùng mã đáng tin cậy vì mã xuất bản chạy trong phiên thật của người xem. Chuyển giữa trang Liên hệ và trang khác sẽ tải tài liệu mới.
4. Tắt tùy chỉnh, lưu và xuất bản để trở lại mẫu mặc định mà vẫn giữ mã đã sửa. Để khôi phục mã cũ, đưa phiên bản trong lịch sử về nháp và duyệt lại trước khi xuất bản.

| Biến HTML | Nội dung |
| --- | --- |
| `{{contactEmail}}` | Email công khai trong cấu hình website. Mẫu mặc định ẩn mục email nếu bỏ trống. |
| `{{contactMailto}}` | Địa chỉ `mailto:` đã mã hóa để gán vào `href`. |
| `{{newTicketUrl}}` | Thành viên vào `/support/tickets/new`. Khách xác minh email tại `/support/access?mode=new`. |
| `{{ticketsUrl}}` | Thành viên vào `/support/tickets`. Khách tra cứu tại `/support/access?mode=existing`. |

Trang cũng hỗ trợ các biến HTML dùng chung của Studio. Nút hỗ trợ tài khoản dẫn đến `/support/contact`. Mẫu mặc định dùng quy trình phiếu hỗ trợ đã có và không tạo hộp thư riêng.

## Giao quyền quản trị

Admin → Người dùng → Sửa tài khoản → Quyền quản trị được giao. Admin có toàn quyền; User/Moderator có thể vào các mục quản trị được cấp mà không cần đổi role.

| Quyền | Công việc |
| --- | --- |
| `layout.read` | Xem nháp/lịch sử, xem trước và xuất cấu hình. |
| `layout.write` | Sửa và lưu nháp nội dung an toàn, bao gồm đọc. |
| `layout.read` + `layout.publish` | Duyệt và xuất bản nháp đã lưu. Không cần `layout.write`. Khi thay đổi mã cần thêm `layout.code`. |
| `layout.code` + `layout.write` | Sửa và lưu HTML đầy đủ, CSS/JS/head/CSP, phục hồi phiên bản về nháp. Khi xuất bản cần thêm `layout.publish`. |
| `users.read/write` | Xem/sửa tài khoản theo phạm vi; chỉ admin đổi role/grant hoặc quản lý tài khoản admin. |
| `settings`, `languages`, `email`, `backups`, `system`, `updates`, `cron` với `.read/.write` | Đọc/ghi từng phân hệ. Quyền ghi bao gồm đọc. |
| `audit.read`, `analytics.read` | Xem nhật ký hoặc thống kê. |
| `notifications.write`, `addons.manage` | Gửi thông báo hoặc quản lý addon. |

Đổi role/grant, phục hồi DB hoặc triển khai/rollback cần đăng nhập/xác thực lại trong 5 phút gần nhất. Đổi quyền thu hồi phiên để cả HTTP và Socket.IO áp dụng quyền mới. Socket chỉ gửi dữ liệu phân hệ cho người có grant tương ứng. SSH host vẫn chỉ cho admin.

`layout.code` cho phép JavaScript xuất bản chạy với phiên/quyền của người truy cập website; giao quyền này cho người bạn tin cậy quản lý mã giao diện.

## API key và OpenAPI

Hồ sơ → Bảo mật → API key. Chọn scope, hạn dùng, tên; khóa đầy đủ chỉ hiển thị lúc tạo/xoay. Xoay tạo khóa thay thế và vô hiệu khóa cũ trong cùng thao tác. Tài khoản bị khóa/thu hồi quyền không tiếp tục sử dụng API key.

Gửi khóa bằng header `X-API-Key`. Không đưa khóa vào URL hoặc JavaScript công khai. Đặc tả tải tại `/api/core/openapi.json`.

| Endpoint | Scope |
| --- | --- |
| `GET /api/core/v1/me` | `profile.read` |
| `PATCH /api/core/v1/me` (tên hiển thị) | `profile.write` |
| `GET /api/core/v1/notifications` | `notifications.read` |
| `PATCH /api/core/v1/notifications/:id/read` | `notifications.write` |
| `GET /api/core/v1/config` | `config.read` (cấu hình công khai) |
| `GET /api/core/v1/health` | `health.read` và quyền hiện tại `system.read` |
| `GET /api/core/v1/backups` | `backups.read` và quyền hiện tại `backups.read` |
| `GET /api/core/v1/users` | `users.read` và quyền hiện tại `users.read` |

Khóa cũ được gán mặc định `profile.read`, không tự nhận toàn bộ scope mới. API core không nhận session cookie thay cho API key. Token chỉ lưu dưới dạng hash; truy cập gần nhất được cập nhật có giới hạn tần suất.

## Sao lưu, email và kiểm tra vận hành

Xem [DEPLOYMENT.md](../DEPLOYMENT.md#10-backup-phục-hồi-và-rollback) để cài S3/R2/MinIO, giữ khóa, cấp quyền DB kiểm tra phục hồi, sử dụng preflight và cấu hình cảnh báo.

- Sao lưu mới gồm DB EJSON/checksum, source và archive tệp lõi; phục hồi có checkpoint, DB lease và chọn phạm vi DB/tệp. Mọi phiên bị thu hồi sau phục hồi.
- Kiểm tra phục hồi nhập DB tạm rồi xóa; cron `backup_verify` dùng bản mới nhất. Không ghi đè DB đang phục vụ.
- Outbox mã hóa nội dung, worker 15 giây, thử gửi tối đa 5 lần. Thư đã gửi/hủy/hết hạn xóa nội dung; có thao tác thử lại/hủy và cập nhật qua socket.
- Monitor tùy chọn 5 phút kiểm tra disk/RAM, backup/offsite quá hạn, SSL và lỗi thư. Preflight và JSON chẩn đoán không chứa giá trị credential.
- Setup rỗng bị ngắt tự phục hồi lease quá hạn. Cập nhật production đợi CI thành công cho đúng SHA trên `main`.

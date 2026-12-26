# QuangIT MCP P21–P28 · 1.158.0

Mở **Quản trị → Hệ thống nâng cao → API & kết nối → MCP Server**. Xem [hướng dẫn OAuth, giới hạn và dừng khẩn cấp](MCP_SERVER.md) trước khi cấp quyền. Bản cập nhật bổ sung 9 công cụ đọc và 2 đề nghị xem xét. Các đăng ký, lịch, quyền và kết nối cũ giữ nguyên.

## P21–P22 · GitHub trong Admin

1. Đối chiếu kho đang được QuangIT quản lý. Đăng nhập bằng thiết bị đã duyệt, xác minh lại phiên. Cần quyền quản trị MCP, `system.write`, `updates.read` và `secrets.write`. Bật quản trị nâng cao theo quy trình của hệ thống. Kết nối danh sách PR cũ vẫn chỉ xem tối đa 5 PR.
2. Trong phần kết nối ra ngoài, chọn cấu hình rà soát GitHub. Dùng fine-grained PAT riêng với quyền đọc Pull requests và Actions trên duy nhất kho đã chọn. Thử kết nối để xác minh máy chủ cung cấp đủ `pull_request_read`, `actions_get` và `get_job_logs`. Bắt tay thành công chưa xác nhận quyền đọc một PR hoặc log cụ thể.
3. Nhập số PR để xem tối đa 50 tệp đầu tiên. Hệ thống đối chiếu SHA trước và sau, tính cả đường dẫn cũ khi đổi tên và chỉ phân tích dòng thêm trong bản vá không quá 65.536 ký tự. Dấu hiệu như bỏ qua kiểm thử hay ghi HTML cần được người duyệt kiểm chứng. Kiểm tra phần còn lại trên GitHub khi thiếu dữ liệu.
4. Với CI, nhập ID lượt chạy và số lần thử đã hoàn tất. Khi thất bại, công cụ tìm dấu hiệu trong phần cuối log của công việc lỗi, yêu cầu 100 dòng và phân tích tối đa 250.000 ký tự. Thời lượng lấy từ mốc bắt đầu và cập nhật của lượt chạy. Không dùng để tính phút bị tính phí. Nếu SHA hoặc số lần thử đổi, làm mới dữ liệu trước khi đọc lại.
5. Mặc định phân loại cục bộ. Admin có thể chọn hồ sơ AI được phép và xác nhận gửi các bộ đếm cùng mã dấu hiệu để xếp ưu tiên. Không chuyển mã nguồn, đường dẫn, log, SHA hoặc token cho mô hình. Khi hết ngân sách hoặc mô hình lỗi, xem chế độ xử lý cục bộ. Kiểm tra không đăng nhận xét, chạy lại CI hay merge.
6. Đổi kho, đổi cấu hình quản trị nâng cao hoặc ngắt khẩn cấp có thể khiến kết nối cũ mất hiệu lực. Xóa cấu hình, thu hồi PAT cũ tại GitHub rồi kết nối lại nếu cần. Các công cụ ra ngoài chỉ chạy từ Admin.

## P23 · Kiểm tra giao diện theo yêu cầu

Chuẩn bị máy kiểm thử độc lập với MongoDB replica set dùng một lần ở loopback và Chromium. Dùng khóa thử và biến môi trường của bộ test. Cài gói chính của dự án trước khi chạy. Hai gói MCP trình duyệt được khóa phiên bản riêng và chỉ cài trên máy thử.

```sh
npm ci --prefix scripts/mcp-browser --ignore-scripts
export NODE_ENV=test MONGO_URI=mongodb://127.0.0.1:27017/app_ci
export PASSKEY_BROWSER_BIN=/usr/bin/chromium
node --require ./test/helpers/env.js scripts/mcp-browser/check.js
```

Chương trình tạo cơ sở dữ liệu tạm và phiên giả cho khách, người dùng và quản trị. Playwright MCP và Chrome DevTools MCP chạy qua stdio tại hai chiều rộng 390 và 1280 px. Xem 12 kết quả JSON về tải trang, tràn ngang, console và mạng. Mã thoát 0 khi đủ và đạt, 1 khi có lỗi hoặc thiếu kết quả, 2 khi không thể khởi tạo. Kiểm tra lại cấu hình khi thấy `unavailable`. Không truyền URL hoặc cookie bên ngoài. Chỉ dùng `--isolated-container` trong container thử nghiệm dùng một lần cần tắt sandbox Chromium. Thêm `--screenshots` để lưu ảnh nội bộ tạm thời, xóa thư mục ảnh sau kiểm tra. Không chạy trên máy chủ web đang phục vụ người dùng.

## P24–P27 · Đọc dữ liệu theo phạm vi

Chọn từng công cụ hoặc dùng mẫu Triage, Support, Publishing, Mobile hay Restaurant. Xem quyền nguồn trong **Công cụ và quyền**. Dùng bản xem trước và đăng ký OAuth mới với phạm vi tối thiểu. Tham số mặc định là `{}` trừ khi có mô tả riêng.

| Công cụ | Cách đọc kết quả |
| --- | --- |
| `release_assessment` | Nhập `runId`, `attempt`, tùy chọn `threshold` từ 0 đến 100, mặc định 1 điểm phần trăm. Đối chiếu SHA, readiness và các nút báo cáo. So sánh hai cửa sổ 15 phút. Khi thiếu mẫu hoặc chưa đủ thời gian, không kết luận từ mức thay đổi. SHA sai hoặc dịch vụ chưa sẵn sàng vẫn cần xử lý ngay. |
| `task_reconciliation` | Xem tối đa 20 tác vụ GitHub gần nhất trong phạm vi truy cập, đối chiếu tác vụ đang hoạt động chậm cập nhật mới nhất. `jobs_finished` chỉ báo các job đã kết thúc, cần xác minh tại nguồn trước khi sửa trạng thái. |
| `incident_triage` | Đếm tối đa 20 sự cố đang mở theo mức độ và tình trạng xác nhận. Kiểm tra `limited` trước khi kết luận. |
| `support_queue` | Đếm yêu cầu chưa đóng, loại yêu cầu đã gộp. Các nhóm khẩn, quá hạn và chưa giao có thể trùng nhau. |
| `support_reply_draft` | Chọn `category` trong access, payment, technical, general và `lang` vi hoặc en. Người phụ trách kiểm tra mẫu trước khi tự gửi. |
| `translation_health` | Chọn `code`, mặc định en. Xử lý sai biến, kiểm tra nhà cung cấp và bản dịch cũ trước khi duyệt đề xuất. |
| `addon_compatibility` | Kiểm tra khai báo phiên bản lõi, lỗi và cách ly của tối đa 64 tiện ích. Cần kiểm thử thực tế trước khi kích hoạt. |
| `mika_readiness` | Đếm tối đa 64 thiết bị còn quyền của chủ tài khoản, kết nối đã xác nhận, đã kiểm tra và đề nghị chờ duyệt. Không điều khiển điện thoại. |
| `food_order_summary` | Chỉ Admin có quyền quản lý tiện ích. Chọn `days` từ 1 đến 31, mặc định 7 ngày tính cả hôm nay tại Việt Nam. Đơn tạo, tồn và hủy tính theo ngày tạo. Giá trị hoàn tất theo thời điểm phục vụ, dùng lịch sử rồi mốc cập nhật khi thiếu ngày hoàn tất. Thiếu số tiền trả null. Tiện ích chưa tin cậy, tắt hoặc cách ly trả `unavailable`. |

**P25** cung cấp 6 giao diện cho `system_metrics`, `release_assessment`, `task_summary`, `database_statistics`, `incident_triage` và `food_order_summary`. Host hỗ trợ MCP Apps đọc tài nguyên `ui://quangit/<tool>.html` từ metadata của đúng công cụ. Tìm kiếm ngay trên dữ liệu đã nhận. Host thường vẫn nhận văn bản và kết quả có cấu trúc. Kiểm thử host mô phỏng tách biệt với nghiệm thu từng ứng dụng bên ngoài.

## P28 · Báo cáo và phê duyệt

- Chọn một trong sáu mẫu mới cho tác vụ và sự cố, hỗ trợ, bản dịch, tiện ích, thiết bị hoặc đặt món. Chạy thử trước khi lập lịch. AI và NotifyVN là lựa chọn riêng. Báo cáo theo lịch không gửi doanh thu. Kiểm tra nhật ký trước khi xử lý giao nhận chưa rõ kết quả.
- Đăng ký riêng `task_reconciliation_request` với `taskId`, `runId`, `attempt` hoặc `support_triage_request` với `ticketId`. Cần bật đúng loại đề nghị. Gọi bằng `eventId` ổn định, kiểm tra bản xem trước rồi quyết định bằng phiên quản trị đã xác thực. Trạng thái `reviewed` ghi nhận quyết định. Thực hiện bước tiếp theo tại Trung tâm tác vụ hoặc Trung tâm hỗ trợ. Khi dữ liệu đổi, bỏ yêu cầu cũ, đăng ký lại đúng phiên bản dữ liệu và xin cấp quyền mới trước khi đề nghị xem xét.

## Phát hành và khôi phục

Cập nhật đồng bộ web, worker, tài nguyên Admin và bản dịch qua pipeline chính. Không cài hai gói trình duyệt vào production. Xác minh cùng SHA, health, readiness, Fleet, metadata OAuth và từ chối truy cập không có token. Việc phát hành không bật kết nối, cấp quyền hoặc tạo lịch. Khi cần quay lui, ngắt kết nối liên quan, tạm dừng lịch, kiểm tra giao nhận đang chạy, thu hồi quyền mới và dùng bản phát hành đã xác minh trước đó. Giữ nhật ký để đối chiếu.

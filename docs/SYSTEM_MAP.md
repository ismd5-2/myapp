# Bản đồ hệ thống

Trong trang quản trị, vào **Hệ thống nâng cao → VPS & Cân bằng tải → Bản đồ hệ thống**. Chọn **Làm mới bản đồ** để lấy một lần đo mới. Chọn tên trên thẻ để mở nguồn tương ứng. Trên thẻ VPS thành viên, tên máy mở chi tiết ngay trên trang. Chọn **Đóng bản đồ** hoặc nhấn Escape khi đang ở trong bảng để trở về danh sách.

## Đọc các nhánh

- **Ứng dụng** cho biết tiến trình đang trả lời yêu cầu có sẵn sàng không. MongoDB và Redis phản ánh kết nối của tiến trình này. Redis chưa bật là một cấu hình hợp lệ. Vùng Cloudflare chỉ xuất hiện khi tên miền website khớp vùng đã kiểm tra và lưu. Mối liên hệ này không chứng minh yêu cầu cụ thể đi qua proxy hay DNS đang hoạt động.
- **VPS chính** phản ánh tình trạng sẵn sàng của ứng dụng chính khi máy chính trả lời. Máy thành viên dùng lần quan sát định tuyến của Fleet. Dấu **Máy đang trả lời** chỉ xuất hiện trên máy xác định được. Trạng thái ứng dụng không đại diện cho mọi dịch vụ của máy.
- **Container** trên máy chính lấy từ danh mục Docker hiện có. Trên VPS thành viên, bản đồ chỉ nhận mẫu trùng định danh máy và phiên bản đăng ký. Nếu máy mất tín hiệu, trạng thái container thuộc máy đó cũng chuyển sang **Chưa rõ**.
- **Worker** được nhóm theo định danh đã ghi nhận. Worker chưa xác định được máy hiển thị riêng. Không dùng địa chỉ IP, tên gần giống hoặc thời gian trùng nhau để gán máy.
- Dữ liệu có thời điểm đo riêng. Worker hết hạn sau 30 giây, mẫu sẵn sàng sau 90 giây, danh mục container sau 5 phút hoặc sớm hơn nếu máy mất tín hiệu. Thẻ vùng Cloudflare hiển thị lần đối chiếu đã lưu. **Chưa rõ** có thể do thiếu hoặc hết hạn dữ liệu. Kiểm tra lần đo mới trước khi kết luận máy ngừng hoạt động.
- Bản đồ hiển thị tối đa 64 máy thành viên, 32 container mỗi máy và 160 container toàn bản đồ. Quản lý Worker cung cấp tối đa 100 dòng mỗi nhóm. Nếu có giới hạn, xem thêm ở danh sách nguồn.

## Phân quyền và dừng an toàn

Bản đồ dùng API chỉ đọc `GET /api/admin/vps/system-map`. Quyền bắt buộc là `loadbalancer.read` và `system.read`. Mặc định chỉ quản trị viên toàn quyền thấy dữ liệu. Để thử với nhóm khác, tạo cờ `system_map` trong **Hệ thống nâng cao → Cờ tính năng**, chọn tài khoản hoặc vai trò và phạm vi áp dụng. Kiểm tra riêng từng quyền.

| Thành phần | Quyền bổ sung |
|---|---|
| Cloudflare | `cloudflare.read` |
| Container | `docker.read` |
| Worker | `jobs.read` |
| Redis | `cache.read` |
| MongoDB | `database.read` |

Nguồn thiếu quyền được bỏ qua cùng liên kết và số liệu liên quan. Trình duyệt bỏ dữ liệu khi nhận tín hiệu thu hồi quyền hoặc mất kết nối. Khi kết nối được khôi phục, bản đồ đang mở đọc lại một lần. Nếu thiếu một nguồn, các nhánh độc lập tiếp tục hiển thị.

Tắt và lưu cờ để chặn các lượt đọc mới, rồi đóng bảng đang mở. Xóa cờ sẽ khôi phục mặc định cho quản trị viên toàn quyền. Danh sách Fleet và Docker vẫn dùng được theo quyền hiện hành. Bản đồ không thay đổi định tuyến, ghi cấu hình máy, tạo lịch thu thập hoặc chạy lệnh điều khiển container.

## Phạm vi bản 1.146.0

Đã có bản đồ trạng thái hiện tại trong **VPS & Cân bằng tải**. Khi mở rộng phạm vi tài khoản, đối chiếu các nhánh với nguồn chi tiết. Trong môi trường thử, để một máy hết hạn tín hiệu rồi kiểm tra máy khác vẫn giữ trạng thái. Thu hồi quyền một nguồn và kiểm tra thẻ cùng liên kết chi tiết của nguồn đó đã biến mất.

Các phần xem tại mốc sự cố, lọc theo dịch vụ và so sánh thay đổi đường đi dành cho phiên bản sau.

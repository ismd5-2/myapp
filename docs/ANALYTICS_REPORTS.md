# Thống kê truy cập · QuangIT 1.162.0

Mở **Admin → Thống kê** bằng tài khoản có quyền `analytics.read`. Các ứng dụng cũ tiếp tục dùng dashboard và cách đếm cũ. Bộ lọc, phân nhóm ngày và lịch gửi dùng múi giờ tại **Admin Dashboard → Website → Thiết lập website**, mặc định là `Asia/Ho_Chi_Minh`. Khoảng lọc bao gồm mốc đầu và loại trừ mốc cuối. Khi chuyển giờ mùa hè, một ngày có thể dài 23 hoặc 25 giờ. Khi so sánh hôm nay, chỉ tính tới cùng thời điểm của hôm qua. Với kỳ tùy chọn, kỳ trước có cùng độ dài. Chọn cùng kỳ tuần trước để dịch hai đầu kỳ về 7 ngày.

## Xem và kiểm chứng

- Tổng quan hiển thị khách theo mã trình duyệt, phiên theo cookie trượt 30 phút, lượt nội dung 2xx và thời lượng dương có mẫu. Chọn thẻ rồi chọn cột để xem trang. Quay lại khôi phục bộ lọc, trang và vị trí. Bộ lọc lưu trong phiên trình duyệt theo tài khoản. Tạm dừng chỉ dừng hiển thị trên màn hình hiện tại. Công tắc thu thập ảnh hưởng toàn hệ thống.
- Trực tiếp chỉ tính lượt có đồng ý cookie, gắn với đúng phiên và mã lượt. Hai tab có cùng mã khách được tính là một khách với hai kết nối. Khi chọn lại cookie, trình duyệt đồng bộ giữa các tab. Sau khi đồng ý, trang đủ điều kiện kế tiếp khởi tạo lại mã theo dõi. Mất mạng làm kết nối cũ hết hạn sau 45 giây. Khi kết nối cụm gặp sự cố, số online có thể chỉ phản ánh máy cục bộ.
- Nguồn đầu phiên cố định cho một phiên. Nguồn theo từng lượt có thể khác. UTM và referrer là tín hiệu, không xác nhận danh tính. Dữ liệu affiliate chỉ dùng cho phân tích. Lịch sử IP là nhóm quan sát, không đại diện một người. Giữ nguyên quyền của các màn hình cũ theo chính sách hiện hành.
- Hành trình đăng ký xét các bước có trong bộ lọc, theo thứ tự trang đầu thành công, trang đăng ký, tạo tài khoản được máy chủ xác nhận. Không tính lại khi nhận lặp. Thời gian hiển thị là hợp các khoảng nhìn thấy trong phiên, bỏ khoảng mất tín hiệu quá 45 giây, lưu tối đa 3.000 khoảng gần nhất mỗi lượt. Chi tiết hiển thị tối đa 100 bước đầu mỗi phiên.
- Một cột thiếu dữ liệu có thể do chính sách lưu, ngày bắt đầu đo hoặc gián đoạn bộ ghi. Không nội suy lượt xem thành công cho dữ liệu cũ. Kiểm tra hàng đợi và lần cập nhật trước khi so sánh. Bộ đếm ghi theo tiến trình, đặt lại khi khởi động.
- Khi phiên bản cũ thiếu nguồn đầu phiên, Admin có quyền ghi hệ thống chọn **Tính lại nguồn đầu phiên**. Tác vụ xét 300 bản ghi mỗi lần, giữ nguồn sớm nhất và có thể chạy lại. Dùng Trung tâm tác vụ để xem tiến độ, yêu cầu dừng hoặc thử lại theo quyền. Không suy ra đăng ký lịch sử, không sửa ví hoặc hoa hồng.

## Báo cáo và cảnh báo

Báo cáo và cảnh báo theo từng tài khoản. Mặc định tắt gửi. Xem trước theo ngày hoặc tuần rồi chọn lịch. Bản tin gồm số phiên và lượt xem toàn website tới hết ngày trước, chạy từ 7 giờ mỗi sáng hoặc thứ Hai. Thông báo trong Admin lưu riêng theo người dùng. Email dùng hàng đợi có khóa chống trùng. NotifyVN dùng thông báo cá nhân và cấu hình Firebase hiện có. Không gửi IP, email khách, mã định danh hoặc URL trong bản tin.

Cảnh báo mặc định so hai khoảng 15 phút đã kết thúc với cùng giờ tuần trước. Cả hai kỳ gốc phải có ít nhất 30 phiên và cả hai kỳ hiện tại cùng giảm từ 50%. Có thể đổi ngưỡng, lượng mẫu và thời gian chờ. Khi bộ ghi gián đoạn, ưu tiên cảnh báo dữ liệu. Kiểm tra lại lựa chọn kênh khi cấu hình thay đổi.

**Xuất CSV** tạo một tác vụ với bộ lọc báo cáo tại lúc bấm. Trường tìm trong bảng chỉ dành cho điều hướng. Từ 1.162.0, `from` và `to` thay cho `from_utc` và `to_utc`. Hai cột dùng định dạng website tại lúc yêu cầu xuất. Cột `timezone` ghi tên múi giờ IANA. Các cột còn lại gồm `complete` và các số đo tổng hợp, không gồm dữ liệu nhận dạng. Tệp thuộc người tạo, yêu cầu quyền đọc tại lúc tải, hết hạn sau 1 giờ. Lịch gửi và CSV không phụ thuộc nhau.

**Đối chiếu** dùng quyền SEO và bảo mật riêng. So phiên ứng dụng với lượt nhấp Search Console và lượt chặn URL Blocklist. Mỗi nguồn có cửa sổ và độ trễ riêng. Cloudflare có thể trả số ước tính. Chỉ hiển thị dữ liệu đúng phạm vi tên miền. Không cộng các bộ đếm.

## Vận hành

- Dùng MongoDB, Socket.IO, scheduler và Task Center sẵn có. Không cần cổng, khóa hoặc dịch vụ mới. Collection analyticsrecords giữ cấu hình cá nhân, thời điểm bắt đầu đo, trạng thái bộ ghi, lịch sử thông báo và CSV tạm. Áp dụng retention_analytics_days cho lịch sử. Không nâng thời gian lưu khi chọn kỳ dài.
- Báo cáo chi tiết giới hạn 90 ngày mỗi kỳ. Nếu một kỳ vượt 100.000 lượt ứng viên hoặc 300.000 khoảng hiển thị, thu hẹp kỳ hoặc lọc đường dẫn. Báo lỗi thay cho trả số đếm dở dang. Bộ nhớ đệm ngắn hạn phân biệt tài khoản và bộ lọc.
- Khôi phục bằng cách đặt cấu hình boolean analytics_reports_enabled về false để dùng giao diện cũ và analytics_jobs_enabled về false để dừng lịch báo cáo. Công tắc analytics_enabled điều khiển thu thập. Khi cần khôi phục phiên bản, dùng pipeline hiện có, giữ dữ liệu và chính sách đồng ý. Các trường mới bổ sung vào Visit và Session.
- Sau phát hành đối chiếu SHA, health, readiness, chức năng tải trang và ngôn ngữ. Theo dõi chất lượng ghi trong chu kỳ ngày đầu. Tách bằng chứng từ dữ liệu giả lập với quan sát trên Production.

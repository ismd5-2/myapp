# Quản lý Redis · 1.183.0

Vào **Quản trị → Hệ thống nâng cao → Module & bảo trì → Quản lý Redis** hoặc mở `/admin?tab=core&coreTab=redisManager`. Trang Cache cũng có lối tắt. Chọn đúng kết nối rồi thu hẹp tiền tố trước khi đọc dữ liệu. Khi kiểm thử, dùng Redis và MongoDB riêng.

## Quyền và phạm vi

| Quyền | Cho phép |
| --- | --- |
| `redis.read` | Xem danh sách đã che tên nhạy cảm, số liệu máy chủ, nhật ký của mình |
| `redis.inspect` | Mở giá trị được phép và xuất một khóa dữ liệu |
| `redis.write` | Tạo, sửa, nhân bản, đặt TTL, nhập, sao lưu và khôi phục |
| `redis.delete` | Xóa. Đổi tên cần cả quyền ghi |
| `redis.bulk` | Thao tác theo đợt, kèm quyền của từng thao tác |
| `redis.sensitive` | Xem phiên và bộ đếm được phép cùng quyền nghiệp vụ |
| `redis.console` | Dùng bảng lệnh đọc giới hạn |

Quyền đọc là điều kiện vào trang. Các thao tác dữ liệu cần thêm quyền xem nội dung. Máy chủ xác thực lại theo chính sách của hệ thống khi áp dụng, sao lưu, xuất, chạy lệnh hoặc lưu lịch. Quyền `audit.read` mở thêm nhật ký của người khác. Bản sao chỉ hiện cho chủ sở hữu và đúng kết nối.

Trang Cache cũ giữ quyền riêng với dữ liệu thông thường. Cả hai trang đều chặn truy cập trực tiếp khóa hệ thống, bao gồm phiên, token, khóa đồng bộ và revision. Nhận diện dựa trên tên và không gian khóa. Giá trị tùy ý trong vùng dữ liệu thường có thể chứa thông tin riêng tư. Chỉ cấp quyền xem và xuất cho người được phép tiếp cận toàn bộ vùng này.

## Duyệt và sửa

- Tìm bằng tiền tố nguyên văn và kiểu Redis. Mỗi lượt lấy tối đa 40 kết quả bằng SCAN, tối đa 5.000 tên hoặc 1 MiB tên trong một phiên duyệt. Con trỏ hết hạn sau 2 phút không dùng. Khi đổi node hoặc hết hạn, tìm lại từ đầu. Danh sách có thể thay đổi trong lúc quét.
- Bộ lọc dung lượng và TTL, cây nhóm, khóa lớn, tổng theo tiền tố và mục ghim chỉ xét phần đã tải. Dấu sao lưu mã tham chiếu trên trình duyệt. Dung lượng là ước tính.
- Dùng String cho văn bản hoặc JSON. Hash sửa theo trường. List giữ thứ tự và cho di chuyển từng dòng. Set yêu cầu phần tử duy nhất. Sorted Set dùng cặp phần tử và điểm. Stream chỉ cho đọc sự kiện, nhóm tiêu thụ và danh sách đang chờ.
- Giới hạn chỉnh sửa là 64 KiB theo kích thước JSON và 200 phần tử. Từ chối dữ liệu nhị phân, Hash có TTL riêng trên trường và giá trị quá lớn. Thay đổi TTL có thể giữ hạn cũ, bỏ hạn, dùng thời lượng hoặc chọn mốc giờ cục bộ.
- Kiểm tra giá trị trước và sau khi sửa, tên đích và thời hạn. Bản xem trước mã hóa có hiệu lực 120 giây, gắn với tài khoản và kết nối, dùng một lần. Nếu giá trị hoặc thời điểm hết hạn thay đổi giữa lúc đọc và lúc áp dụng, tải lại rồi đối chiếu. Khi mất kết nối, xác minh trạng thái trước khi thử lại.
- Đổi TTL và xóa nhiều khóa cần chọn rõ tối đa 25 tên. Máy chủ xác minh từng khóa riêng. Một phần có thể đã thành công khi phần còn lại gặp xung đột. Bản xem trước của cả đợt tối đa 256 KiB, hãy chia đợt nếu vượt hạn mức.

## Tích hợp QuangIT

Trên kết nối chính, có thể đối chiếu các trường cho phép của người dùng, cấu hình, quyền và cờ tính năng giữa MongoDB, cache L1 tại node xử lý và L2 Redis. Cần quyền đọc của đúng phân hệ. Giá trị trống có thể do node chưa nạp hoặc không có trường được phép hiển thị. Sửa nguồn tại phân hệ gốc. Khi cần, xóa bản đệm của một khóa và phát thông báo vô hiệu hóa, hoặc xem trước rồi nạp lại cả nhóm bằng API Cache. Cả hai cần `cache.write`. Xóa một khóa còn cần `redis.delete`.

Xem bộ đếm cần `security.read`, đặt lại cần `security.write` và `redis.delete`. Phiên đăng nhập và hàng đợi lấy từ MongoDB. Tra cứu ID người dùng cần `users.read`. Nút thu hồi kết thúc **mọi phiên** của tài khoản qua API người dùng. Dùng `jobs.read` để xem tác vụ và `jobs.write` để thử lại tác vụ lỗi. Webhook, Zalo và MCP có lối tắt lọc tiền tố khi có dữ liệu Redis.

## Theo dõi và khôi phục

- Giám sát hiển thị RAM, CPU, kết nối, tỷ lệ trúng, độ trễ và lệnh chậm đã bỏ tham số. CPU và tỷ lệ trúng cần hai mẫu cùng máy chủ. Lịch sử chính có mẫu 5 phút trong 24 giờ và mẫu giờ trong 30 ngày. Chọn đúng nguồn thu. Mất kết nối hoặc dùng từ 90% giới hạn bộ nhớ trên máy chủ chính sẽ ghi cảnh báo khi trạng thái thay đổi.
- Bảng lệnh nhận PING hoặc một lệnh tra cứu kiểu, hạn hay số phần tử của một khóa được phép. Không có đường thực thi lệnh tùy ý.
- Bản sao thủ công và bản tự lưu trước khi sửa, đổi hạn, khôi phục đè hoặc xóa dữ liệu thường nằm trong MongoDB, mã hóa bằng cơ chế quản lý khóa của ứng dụng. Giữ tối đa 100 bản gần nhất mỗi người và kết nối trong 24 giờ. Khi khôi phục, kiểm tra hạn gốc. Nếu đã hết hạn, giao diện yêu cầu xác nhận hạn mới một giờ. Duy trì sao lưu hạ tầng độc lập.
- Tệp JSON xuất ra chứa dữ liệu rõ. Bảo quản tệp trong nơi có kiểm soát truy cập. Nhập tối đa 25 khóa mới theo cấu trúc tệp xuất. Kiểm tra lại mốc hết hạn tuyệt đối trước khi nhập.

## Triển khai và quay lui

Dùng Redis độc lập phiên bản 7 trở lên có hỗ trợ EVAL, PEXPIRETIME, DUMP và MEMORY USAGE. Môi trường Compose dùng Redis 8. Các thao tác ghi dùng khóa tạm và đổi tên nguyên tử, không hỗ trợ Redis Cluster nhiều slot. Máy chủ chính lấy từ `REDIS_URL` và `REDIS_PREFIX`. Biến tùy chọn `REDIS_MANAGER_CONNECTIONS` chứa đối tượng JSON ánh xạ tối đa năm tên sang URL Redis do vận hành cấp. Dùng tên ngắn bắt đầu bằng chữ và giao thức redis hoặc rediss. Giữ bí mật trong cấu hình máy chủ. Trình duyệt chỉ nhận tên, tài khoản admin mới được chọn kết nối phụ. Các kết nối phải có cùng quy ước bảo vệ tiền tố.

### Compose

Bản triển khai [production AWS](AWS_SOURCE_RELEASE.md) dùng kết nối chính đã cấu hình. Phát hành mã giữ nguyên môi trường của ứng dụng, Compose, Redis, MongoDB và tệp khởi tạo. Thay đổi hạ tầng cần quy trình phê duyệt riêng theo [issue #356](https://github.com/ismd5-2/myapp/issues/356).

Chỉ trên **bản cài độc lập**, nếu cần thêm kết nối, cấp `REDIS_MANAGER_CONNECTIONS` cho tiến trình ứng dụng bằng cấu hình bí mật. Compose mặc định không chuyển biến này từ `.env` vào container. Quản trị viên bản cài độc lập có thể dùng tệp Compose bổ sung đặt ngoài kho mã và truyền biến từ môi trường đã cấu hình.

```yaml
services:
  app:
    environment:
      - REDIS_MANAGER_CONNECTIONS
```

Xác minh cấu hình với `docker compose -f docker-compose.yml -f /etc/ismd5/redis-manager.yml config --quiet` rồi dùng cùng cặp tệp khi tạo lại dịch vụ app trên bản cài độc lập. Kiểm tra bằng tên kết nối trong giao diện. Bỏ tệp bổ sung và tạo lại dịch vụ app để trở về kết nối chính. Không ghi URL hay thông tin xác thực vào kho mã hoặc nhật ký.

### Dọn dẹp và nghiệm thu

Mặc định tắt dọn dẹp. Admin có quyền Cron, xem, xóa và thao tác theo đợt mới đặt được một lịch hằng ngày theo giờ Việt Nam trên kết nối chính. Chỉ dùng cho nhóm tạm chuyên biệt dạng `app:data:tmp:ten-nhom:`, thay app theo tiền tố thực tế. Xem trước là mẫu hiện tại. Lịch còn bao gồm các khóa tạo sau này. Mỗi lượt kiểm tra lại chủ sở hữu, kết nối, phiên bản khóa và chỉ xóa tối đa 25 khóa đủ điều kiện **không có TTL** sau khi sao lưu. Kiểm tra kết quả trong Dọn dẹp và Nhật ký.

Triển khai đồng bộ web và worker. Nghiệm thu bằng phiên quản trị chỉ đọc, đối chiếu SHA, health, readiness và provider smoke. Trên môi trường thử, tạo một Hash có hạn, sửa từ hai cửa sổ và xác minh cửa sổ thứ hai bị chặn. Thử xuất, xóa và khôi phục rồi kiểm tra thời điểm hết hạn. Khi quay lui, tắt lịch, chờ tác vụ kết thúc rồi dùng bản ứng dụng trước, giữ MongoDB, Redis và khóa mã hóa. Quay lui mã không đảo ngược dữ liệu đã ghi.

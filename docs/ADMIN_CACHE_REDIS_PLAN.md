# Kế hoạch nâng cấp Bộ nhớ đệm và Redis

Đối chiếu Admin Dashboard → Hệ thống nâng cao → Module & bảo trì → Bộ nhớ đệm trên `ismd5-2/myapp`, nhánh `main` tại `6ddf657`, ngày 30/11/2026.

Màn hình dùng ba nguồn đo. Bảng nhóm và đồ thị lấy số liệu của tiến trình ứng dụng. Trạng thái Redis lấy số liệu máy chủ từ bộ thu thập dùng chung. Lịch sử lưu các mẫu định kỳ và có thể gồm nhiều tiến trình. Thời điểm, phạm vi và đơn vị đo cần đi cùng chỉ số để quản trị viên diễn giải đúng số liệu.

| Ưu tiên | Hạng mục | Phạm vi và tiêu chí nghiệm thu |
| --- | --- | --- |
| P0 | Sửa luồng vận hành và cách hiển thị | Dùng “Bộ nhớ cục bộ”, “Redis dùng chung” và “Giám sát bộ nhớ đệm” trong giao diện và hướng dẫn vi/en. Phân biệt mẫu gần nhất, cập nhật trực tiếp và mất kết nối Redis. Chỉ dựng một bộ giám sát khi chuyển trang nhanh. Bộ lọc đã gửi giữ nguyên trong suốt lượt duyệt khóa. |
| P0 | Kiểm tra thao tác trước khi thay đổi | Giá trị sai kiểu, hạn dùng sai định dạng và chỉ số list ngoài phạm vi bị từ chối. Thao tác bị từ chối giữ nguyên giá trị, phiên bản và kênh thông báo làm mới. Yêu cầu nạp nhóm sai không được chuyển thành nạp toàn bộ. Kết quả nạp lại hiển thị phạm vi tiến trình hiện tại. |
| P1 | Theo dõi và chẩn đoán Redis | Hoàn thiện các mục Tổng quan, Nhóm bộ nhớ đệm, Khóa Redis và Lịch sử trên màn hình hiện có. Ghi rõ trạng thái kết nối, nguồn và thời điểm lấy mẫu, thiếu quyền đọc, chưa đủ dữ liệu tính tỷ lệ trúng hoặc mẫu đã cũ. Bổ sung biểu đồ theo thời gian cho bộ nhớ, loại bỏ mục, lỗi và độ trễ. Giữ cách thu thập tập trung và cập nhật Socket.IO hiện có. |
| P1 | Nạp lại theo nhóm và kiểm chứng kết quả | Xem trước nhóm chịu tác động và phạm vi máy chủ. Ghi nhận kết quả cục bộ và kết quả gửi yêu cầu làm mới qua Redis; xác minh trên từng máy nếu có cơ chế đối soát. Khi Redis mất kết nối hoặc một phần công việc thất bại, trả trạng thái từng phần và hướng dẫn kiểm tra. Dùng Trung tâm tác vụ cho lượt nạp lại dài; khóa yêu cầu lặp trong khi thao tác đang chạy. |
| P2 | Độ bền Redis và các bên phụ thuộc | Kiểm tra riêng bộ nhớ đệm, hàng đợi, giới hạn truy cập, phiên và realtime theo cấu hình từng môi trường. Diễn tập ngắt kết nối, kết nối treo, khởi động lại Redis và nhiều tiến trình làm mới cùng lúc. Đánh giá giới hạn dung lượng, TTL, chính sách loại bỏ và khôi phục theo loại dữ liệu. Xác minh dự báo/cảnh báo bằng số liệu môi trường thật trước khi đặt ngưỡng. |

## Các lỗi xác minh từ mã

- Trình kiểm tra Redis tạo cursor theo quyền sở hữu và bộ lọc, trong khi giao diện đọc lại bộ lọc đang chỉnh ở mỗi lần tải thêm. Bản sửa chụp bộ lọc khi bấm Tìm kiếm.
- Bảng giá trị Redis được khởi tạo trước khi nội dung chi tiết được gắn vào modal. Bản sửa gắn bảng trong modal và tận dụng lượt đọc chi tiết đầu tiên.
- Script ghi Redis cập nhật phiên bản và gửi thông báo trước khi kiểm tra một số tham số. Bản sửa kiểm tra trước khi chạm tới phiên bản hoặc kênh thông báo. Thao tác luôn đối chiếu giá trị và hạn dùng của bản xem trước.
- API nạp lại từng nhóm có thể xem tham số trống hoặc sai kiểu là nạp tất cả. Bản sửa từ chối nhóm không hợp lệ và giữ yêu cầu nạp toàn bộ khi bỏ tham số.
- Bộ nhớ đệm có thể hoàn tất ở tiến trình đang xử lý trong khi đồng bộ Redis vẫn đang chờ hoặc không khả dụng. Bản sửa ghi đúng phạm vi đã xác nhận trong thông báo. Kết quả từng máy thuộc hạng mục P1.

## Kiểm thử và điều kiện phát hành

### Theo dõi và nạp lại bộ nhớ đệm

- Xu hướng Redis lấy mẫu 5 phút đã lưu, tối đa 24 giờ. Chọn từng tiến trình thu thập để xem bộ nhớ, số mục bị loại, lỗi hoặc độ trễ. Độ trễ và lỗi là số đo của ứng dụng. Bộ nhớ và số mục bị loại lấy từ Redis.
- Xem trước liệt kê nhóm và số mục tại thời điểm đọc. Lệnh áp dụng đúng danh sách nhóm đã xác nhận trong vòng hai phút. Nạp tất cả chạy nền khi Redis kết nối. Trung tâm tác vụ và kết quả nạp lại hiển thị tiến trình đã thực thi.
- Kết quả từng nhóm gồm số mục đã xóa tại tiến trình thực thi, kết quả nạp lại và kết quả gửi qua Redis. Tiến trình có hỗ trợ xác nhận phản hồi sau khi xử lý hoặc báo lỗi. Trạng thái từng phần xuất hiện khi Redis không khả dụng, thiếu xác nhận hoặc có lỗi. Các tiến trình đang mất kết nối và các bản cũ có thể vắng mặt trong dữ liệu xác nhận.
- Nếu có kết quả từng phần, đối chiếu trạng thái Redis và thử luồng dùng bộ nhớ đệm trên các máy chủ liên quan. Khi nạp lại sau lỗi, mở bản xem trước mới để kiểm tra phạm vi.

- Kiểm tra vi/en, giao diện sáng/tối và kích thước 320, 390 và 1280 px. Thử đổi nhóm nhanh, mất Socket.IO, giữ bộ lọc khi tải tiếp, khóa hết hạn giữa lúc duyệt và các quyền đọc, xem giá trị, sửa.
- Dùng MongoDB và Redis thử nghiệm để kiểm tra xung đột bản xem trước, bảo toàn TTL, yêu cầu sửa không hợp lệ, mất kết nối và phục hồi. Đối chiếu nhật ký thao tác cùng kết quả thực tế.
- Trước khi merge, đối chiếu `main` hiện tại và kiểm tra các workflow bắt buộc cho đúng commit. Sau triển khai, đối chiếu SHA, health/readiness, mở trang Bộ nhớ đệm và xác minh luồng đọc Redis bằng tài khoản được cấp quyền. Kiểm thử ghi và diễn tập lỗi dùng môi trường thử nghiệm.
- Khi cần rollback bản sửa này, dùng bản ứng dụng trước theo pipeline hiện có và giữ dữ liệu MongoDB/Redis. Nếu Redis chưa kết nối lại, kiểm tra trạng thái của từng tiến trình trước khi kết luận đồng bộ dữ liệu đệm.

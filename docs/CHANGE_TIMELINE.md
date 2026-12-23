# Dòng thời gian thay đổi

Từ phiên bản 1.144.0, mở **Hệ thống nâng cao → Sự cố → Dòng thời gian thay đổi**. Có thể mở bảng này từ các mục khác của Hệ thống nâng cao nếu tài khoản có quyền đọc hệ thống. Trong **Tìm kiếm & xem tác vụ**, chọn một bản ghi kiểm toán hoặc sự cố rồi chọn **Xem các thay đổi quanh mốc này**.

## Đối chiếu một lần lỗi

1. Chọn khoảng 15 phút, 1 giờ, 6 giờ hoặc 24 giờ. **Trước** và **Sau** chuyển từng khoảng liền kề. **Mới nhất** tải lại tới thời điểm hiện tại. Kết quả xếp mới nhất trước.
2. Chọn mã máy, nhãn hoặc mã yêu cầu trên một dòng để lọc, hoặc điền giá trị chính xác rồi chọn **Lọc**. Chọn **Đặt lại** để trở về một giờ gần nhất. **Xem thêm** mở tiếp các dòng trong kết quả đang xem.
3. Đọc **SHA đang chạy** trên chính dòng lỗi của máy cần kiểm tra. Đối chiếu với phiên bản và CPU, bộ nhớ RSS ở các mẫu độc lập. Khi hai bản phát hành cách nhau vài phút, các máy có thể vẫn chạy các SHA khác nhau.
4. **SHA đích phát hành** cho biết đích của một lần phát hành. **SHA của bên ghi nhận** cho biết phiên bản của tiến trình ghi sự cố. Nếu thiếu SHA của sự kiện, giữ kết luận ở mức chưa xác định. Các sự kiện gần nhau chỉ cung cấp bối cảnh.
5. Mở mã sự cố để xem chi tiết với quyền hiện tại. Dòng sự cố dùng mẫu cuối cùng của đợt hiện tại. Nhật ký hệ thống chứa các lần lỗi còn lưu. Hai nguồn có thể phản ánh cùng một lần lỗi.

## Phạm vi dữ liệu

Nguồn đọc | Quyền bổ sung ngoài `system.read` | Giới hạn
---|---|---
Nhật ký hệ thống | Không | Mức lỗi, mã HTTP, máy, mã yêu cầu, SHA nếu được ghi
Sự cố | `incidents.read` | Đợt, trạng thái và mẫu cuối cùng, bỏ qua bản ghi trong thùng rác
Cấu hình | `audit.read` và `settings.read` | Số thay đổi, tên trường được phép, chuyển đổi bật và tắt. Ẩn giá trị tùy ý
Phát hành | `updates.read` | Lịch sử của nguồn Production đang chọn, theo thời điểm ghi nhận kết quả
Mẫu tài nguyên và dung lượng | `capacity.read` | CPU và RSS của tiến trình, dung lượng còn trống từ mẫu lưu sẵn. Ghép dung lượng theo đúng định danh tiến trình trong khoảng xem
Hành trình | `api.read` | Lượt chỉ đọc đã lưu. Ghi nhận máy cho các lượt mới

Mã yêu cầu chỉ lọc nhật ký, sự cố và cấu hình. Bộ lọc máy áp dụng cho các nguồn có thông tin máy. Lịch sử phát hành và cấu hình là dữ liệu chung. Không nội suy dung lượng hay gán SHA từ mốc khác.

Mỗi nguồn trả tối đa 40 bản ghi mới nhất trong khoảng đã chọn. Thu hẹp khoảng thời gian khi có cảnh báo giới hạn. Nếu một nguồn lỗi hoặc hết thời gian chờ, các nguồn khác vẫn hiển thị. **Không có bản ghi** chỉ có nghĩa không tìm thấy kết quả trong phạm vi được phép và còn lưu. Nguồn không có quyền đọc được bỏ qua.

## Triển khai và tắt

Khi chưa có cờ `change_timeline`, chỉ quản trị viên toàn quyền được xem. Để mở cho nhóm khác, tạo cờ trong **Hệ thống nâng cao → Cờ tính năng**, chọn tài khoản hoặc vai trò cần thử, bật cờ và lưu. Quyền đọc hệ thống và quyền từng nguồn vẫn bắt buộc.

Tắt và lưu cờ để ngừng các lần đọc mới. Đóng màn hình đã mở hoặc tải lại để bỏ kết quả cũ. Xóa cờ sẽ đưa tính năng về mặc định dành cho quản trị viên toàn quyền. Đồng bộ lại khi kết nối trở lại. Khi mất quyền, giao diện xóa kết quả đang hiển thị.

Không thêm kho nhật ký, tác vụ nền hoặc chính sách lưu. Phiên bản này bổ sung định danh máy vào mẫu tài nguyên và kết quả hành trình mới. Bản ghi cũ được giữ nguyên.

## Trạng thái và phạm vi tiếp theo

Bản 1.144.0 đã kiểm thử trường hợp hai máy chạy hai SHA khác nhau trong cùng khoảng thời gian, một nguồn không phản hồi, thu hồi quyền và dừng tổng hợp. Khi nghiệm thu, kiểm tra riêng SHA trên dòng lỗi và SHA đích phát hành. Chức năng so sánh hai mốc tùy chọn và xuất báo cáo đã lọc quyền thuộc phần mở rộng sau.

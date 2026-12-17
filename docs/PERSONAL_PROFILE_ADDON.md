# Profile cá nhân 1.2.0

Tiện ích dùng core từ 1.64.0 đến trước 2.0.0. Mở **Thư viện tiện ích → Profile cá nhân** để cài hoặc cập nhật, bật tiện ích rồi vào `/addons/personal-profile`. Bản cài đặt dùng gói riêng. Cập nhật mã nguồn website chưa thay thế gói đã cài.

## Tạo và chỉnh sửa

1. Trong **Hồ sơ**, nhập tên, nghề nghiệp, trạng thái, địa điểm và giới thiệu. Chọn **Tạo từ tên** để đề xuất đường dẫn không dấu. Có thể sửa lại trước khi lưu. Đường dẫn phải bắt đầu bằng chữ cái, dài 3–50 ký tự, chỉ gồm chữ thường không dấu, số hoặc gạch ngang. Tính duy nhất được kiểm tra khi xuất bản.
2. Chọn ảnh PNG, JPEG hoặc WebP tối đa 10 MB. Trình duyệt thu nhỏ cạnh dài xuống tối đa 512 px và chuyển sang WebP. Xóa ảnh ở đây không ảnh hưởng đến ảnh của tài khoản đăng nhập.
3. Trong **Nội dung**, mở nhóm cần sửa rồi chọn **Thêm mục**. Hồ sơ chứa tối đa 30 liên kết, 30 thông tin, 30 kỹ năng, 20 khối kinh nghiệm hoặc dự án và 6 video. Liên kết hỗ trợ HTTPS, `mailto:`, `tel:` và `sms:`. Bật **Hiển thị** để đưa mục vào trang. Dùng **Thao tác** của từng mục để di chuyển, nhân đôi hoặc xóa. Mục ẩn vẫn cần dữ liệu hợp lệ.
4. Trong **Giao diện**, chọn ảnh bìa ban ngày, ban đêm, nền chuyển màu hoặc không ảnh bìa. Chọn màu nhấn có sẵn hoặc dùng bộ chọn màu riêng. Hồ sơ cũ chưa có trường `cover` giữ cách hiển thị không ảnh bìa. Hồ sơ mới mặc định dùng Bình minh.
5. **Xem nhanh** phản ánh nội dung vừa nhập trong trình duyệt, kể cả trước khi lưu. Trên điện thoại, nhấn biểu tượng mắt để đến khung này. Liên kết và video chỉ hiện tên trong khung xem nhanh.
6. Chọn **Lưu nháp → Xem bản đã lưu** để kiểm tra trang đầy đủ trong thẻ riêng. Nếu sửa tiếp, hãy lưu lại trước khi xem phiên bản mới nhất. Khi rời trang hoặc tải lại dữ liệu, xác nhận bỏ thay đổi sẽ làm mất phần chưa lưu.
7. Chọn **Thao tác → Xuất bản** và xác nhận. Nếu có thay đổi chưa lưu, tiện ích lưu nháp trước khi hỏi xác nhận. Hủy xuất bản vẫn giữ bản nháp đã lưu. Chỉ bản đã xuất bản mới xuất hiện tại `/share/personal-profile/duong-dan`.

Nút **Sao chép liên kết** luôn dùng địa chỉ công khai hiện tại. Khi xuất bản với đường dẫn mới, liên kết cũ ngừng hoạt động. Trang công khai có lối tắt khi có từ hai nhóm nội dung đang hiển thị bên dưới phần giới thiệu. Nội dung do chủ hồ sơ viết được giữ nguyên khi đổi ngôn ngữ.

## Trang chủ và quyền riêng tư

Chỉ chủ hồ sơ đã đăng nhập được sửa và xem nháp. Khi có xung đột phiên bản, giữ lại phần vừa nhập cần dùng trước khi chọn **Thao tác → Tải lại dữ liệu**. Nội dung là văn bản thuần. Tiện ích không nhận HTML hay mã iframe tùy ý.

Quản trị viên có thể chọn **Thao tác → Đặt làm trang chủ** sau khi xuất bản. Thao tác này thay thế trang chủ đang chọn sau khi xác nhận. Profile quản trị viên xuất bản đầu tiên được chọn sẵn trong menu trang chủ của Quản lý tiện ích. Dùng **Bỏ đặt làm trang chủ** để giữ trang công khai riêng.

**Ngừng công khai** giữ bản nháp. **Xóa toàn bộ Profile** xóa bản nháp, ảnh và bản công khai, chỉ giữ số phiên bản để cửa sổ cũ không ghi đè dữ liệu tạo lại. Cả hai thao tác đều bỏ chọn trang chủ nếu đang dùng hồ sơ này. Tắt hoặc gỡ tiện ích khiến trang công khai không còn phục vụ. Gỡ kèm tùy chọn xóa dữ liệu sẽ xóa dữ liệu của tiện ích.

## Video YouTube

Dùng liên kết HTTPS dạng watch, youtu.be, Shorts, live hoặc embed. Video nhúng từ youtube-nocookie.com. Tự phát bắt đầu ở chế độ tắt tiếng. Khách có thể bật tiếng trong trình phát. Tùy chọn lặp lại chỉ áp dụng cho video đã chọn. Trình duyệt hoặc chủ kênh có thể chặn phát. Chính sách CSP chỉ cho phép iframe YouTube trên trang công khai và bản xem trước đầy đủ.

## Kiểm tra khi cập nhật

Cập nhật qua trình quản lý gói chính thức, giữ nguyên dữ liệu và quyền. Với bản 1.1.0 hoặc 1.1.1 đang làm trang chủ, quản trị viên có thể kiểm tra trước bằng `node scripts/upgrade-official-profile-footer.js --check`. Lệnh `--apply` chỉ dùng trong quy trình triển khai sau khi đã kiểm tra. Khởi động lại ứng dụng sau khi áp dụng để nạp gói mới. Kiểm tra liên kết cũ, ảnh đại diện, trang chủ, quyền xem nháp và các mục ẩn. Nếu cần quay lui, dùng lịch sử gói trong Quản lý tiện ích.

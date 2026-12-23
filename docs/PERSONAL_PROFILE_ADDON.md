# Profile cá nhân 1.4.0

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

Vào **Nội dung → Video YouTube → Thêm mục**, nhập tiêu đề và liên kết HTTPS dạng watch, youtu.be, Shorts, live hoặc embed. Chọn **Phát thủ công**, **Tự phát tắt tiếng** hoặc **Tự phát có tiếng**. Video cũ giữ chế độ cũ. **Phát lặp lại** áp dụng cho từng video.

Trang chỉ yêu cầu một video tự phát khi hơn nửa khung hình xuất hiện và thẻ đang mở. Khi trình duyệt chặn phát có tiếng, trang thử phát tắt tiếng rồi hiện **Bật âm thanh** bên dưới. Nếu cả hai lần đều bị chặn, nhấn nút này hoặc dùng điều khiển của YouTube. Lựa chọn tắt tiếng được nhớ theo đường dẫn hồ sơ trên trình duyệt khi bộ nhớ trang web khả dụng. Chủ kênh có thể chặn nhúng. Trang có video dùng iframe youtube-nocookie.com và tải YouTube IFrame API để điều khiển phát.

## Nhạc nền từ thiết bị

1. Mở **Nội dung → Nhạc nền → Thêm tệp âm thanh**. Chọn tối đa 5 tệp MP3, M4A, OGG, Opus hoặc WAV, tối đa 8 MiB mỗi tệp, trong giới hạn tải lên được quản trị viên cho phép. Khả năng phát từng định dạng phụ thuộc trình duyệt. Có thể dùng nhạc nền riêng mà không cần thêm video.
2. Nghe thử, đặt tên bài và chọn **Hiển thị**. Dùng **Thao tác** để đổi thứ tự hoặc bỏ bài. Bật **Tự phát nhạc** để thử phát ngay khi mở trang, **Lặp danh sách** để trở về bài đầu sau bài cuối.
3. Chọn **Lưu nháp** để tải tệp lên, rồi **Xem bản đã lưu** để nghe thử. Chọn **Thao tác → Xuất bản** để thay danh sách công khai. Bài hiển thị có thể được khách tải về. Chỉ dùng âm thanh mà bạn có quyền chia sẻ.
4. Trên bản xem trước đã lưu và trang công khai, thẻ nhạc hiện tên bài, tên chủ hồ sơ, thời gian đã phát và thời gian còn lại. Nhấn nút giữa để phát hoặc tạm dừng, kéo thanh tiến trình để tua. Thẻ dùng màu nhấn của hồ sơ và tự đổi theo giao diện sáng hoặc tối. Khi có nhiều bài, nhấn **Danh sách** để chọn bài hoặc dùng hai nút chuyển bài. Khi chỉ có một bài, hai nút này phát lại từ đầu. Nhấn biểu tượng radar bên phải để chỉnh âm lượng hoặc tắt tiếng. Nếu bị chặn tự phát, nhấn nút phát ở giữa thẻ. Video tự phát sẽ ưu tiên tắt tiếng khi nhạc đang phát. Bật tiếng video sẽ tạm dừng nhạc.

Máy chủ lưu tệp riêng theo chủ hồ sơ và kiểm tra bản nháp hoặc bản đã xuất bản cho mỗi lần đọc, kể cả khi tua. Tệp tải lên chưa gắn với bản nháp có hạn dùng 24 giờ. Tệp không còn trong cả hai phiên bản được dọn khi lưu thay đổi. Ngừng công khai sẽ ngắt truy cập công khai và giữ bản nháp.

## Kiểm tra khi cập nhật

Trong **Thư viện tiện ích**, cập nhật **Profile cá nhân** lên **1.4.0**. Bản 1.3.0 đã có các tài nguyên cần thiết. Nếu đang dùng bản cũ hơn, kiểm tra thay đổi cho phép trang công khai tải `assets/playback.js` trước khi cập nhật. Không cần đổi tuyến, cấp quyền mới cho tài khoản hay chuyển đổi dữ liệu. Bản cập nhật không tự bật âm thanh cho hồ sơ đang có.

Với gói chính thức 1.1.0, 1.1.1 hoặc 1.2.0 đang làm trang chủ, có thể kiểm tra bằng `node scripts/upgrade-official-profile-footer.js --check` trong container ứng dụng. Đối chiếu phiên bản và thay đổi tài nguyên công khai duy nhất. Khi đã duyệt, dùng `node scripts/upgrade-official-profile-footer.js --apply <capabilityFingerprint>` với giá trị từ lần kiểm tra. Sau khi ứng dụng nạp gói, kiểm tra trang chủ, đường dẫn cũ, ảnh đại diện, bản nháp, mục ẩn và phát nhạc. Nếu cần quay lui, dùng lịch sử gói trong Quản lý tiện ích.

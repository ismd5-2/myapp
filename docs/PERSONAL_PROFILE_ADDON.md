# Profile cá nhân 1.0.3

Yêu cầu core 1.12.4+. Tiện ích độc lập, model/router chỉ nạp khi cài và bật.

## Sử dụng

1. Thư viện Tiện ích → Profile cá nhân → Cài đặt → Bật → Mở tiện ích.
2. Nhập tên, nghề nghiệp, lời chào, địa điểm, giới thiệu và đường dẫn riêng.
3. Chọn ảnh PNG/JPEG/WebP (tối đa 10 MB); trình duyệt thu nhỏ cạnh dài xuống 512 px và lưu WebP. Xóa ảnh không ảnh hưởng avatar tài khoản đăng nhập.
4. Thêm thông tin, liên kết HTTPS/email/điện thoại, các khối giới thiệu/kinh nghiệm/dự án, kỹ năng hoặc video. Mỗi mục có switch hiển thị và menu đổi thứ tự/xóa.
5. Lưu bản nháp → Thao tác → Xem trước bản nháp đã lưu → Xuất bản. Trang riêng là /share/personal-profile/duong-dan.
6. Quản trị viên: Thao tác → Đặt Profile đã xuất bản làm trang chủ. Website chỉ có một tiện ích làm trang chủ tại một thời điểm. Menu này thay lựa chọn hiện tại sau khi xác nhận.
7. Ngừng công khai hoặc xóa Profile bỏ trang công khai và bỏ chọn trang chủ nếu đang dùng Profile này. Tắt/gỡ tiện ích không nạp trang công khai; website trở về trang mặc định.

## Giao diện trang công khai

Trang Profile dùng trực tiếp ngôn ngữ giao diện của homepage mặc định: hero card bo tròn, avatar có vòng gradient chuyển động, badge trạng thái, tên lớn, nút liên hệ `btn-light-primary`, reveal animation và footer portfolio. CSS/JS `/css/home.css` + `/js/home.js` được dùng chung để khi homepage được tinh chỉnh, phần nền tảng của Profile vẫn đồng bộ. Các khối Thông tin, Kỹ năng, Giới thiệu/Dự án và Video dùng card kính mờ cùng bán kính/giao diện Metronic và vẫn tôn trọng màu nhấn riêng của Profile.

## Video YouTube

Nhập link HTTPS của watch, youtu.be, Shorts, live hoặc embed; không dán HTML iframe. Video được nhúng từ youtube-nocookie.com. Tự phát dùng autoplay=1 và mute=1; khách bật tiếng trong trình phát. Có tùy chọn phát lặp lại và hiển thị/ẩn.

Trình duyệt hoặc video bị chủ kênh chặn nhúng có thể không tự phát; kiểm thử chỉ xác nhận cấu hình iframe, không bảo đảm mọi video sẽ phát. Mỗi Profile tối đa sáu video. Chính sách CSP chỉ mở origin iframe YouTube cho trang Profile/xem trước, không nới chính sách toàn website.

## Dữ liệu

Mỗi người dùng chỉ sửa Profile của mình. Chỉ dữ liệu đã xuất bản được hiển thị công khai; bản nháp và xem trước yêu cầu đăng nhập. Đường dẫn công khai là duy nhất. Khi đổi đường dẫn và xuất bản, link cũ ngừng hoạt động.

Xóa Profile xóa nội dung nháp/công khai và avatar, giữ số phiên bản tối thiểu để cửa sổ cũ không ghi đè Profile tạo lại. Gỡ có chọn xóa dữ liệu xóa collection của tiện ích. Nội dung là văn bản thuần, không cho chèn HTML hoặc iframe tùy ý.

Profile quản trị viên xuất bản đầu tiên được chọn sẵn cho menu trang chủ chuẩn trong Quản lý tiện ích. Chỉ khi bấm đặt trang chủ, trang hiện tại mới được thay thế; không phải nhập ID tài khoản.

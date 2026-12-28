# Facebook & Messenger · 1.177.0 · 28/12/2026

## Thay đổi

Trong Admin Dashboard, mở **API & Kết nối → Facebook & Messenger** để quản lý nhiều Fanpage và tài khoản cá nhân cùng lúc. Chọn tài khoản theo tên và ID đã che. MCP Server giữ chức năng đăng ký ứng dụng, cấp quyền OAuth và giám sát sử dụng.

Máy chủ tự tạo khóa riêng khi lưu tài khoản cá nhân tích hợp. Kiểm tra kết nối khi đang dừng chỉ mở phiên tạm thời. Chọn Khởi động hoặc Dừng trên từng thẻ. Phiên hoạt động trước khi dịch vụ khởi động lại có thể tự kết nối lại. Cầu nối ngoài vẫn dùng khóa do chủ tài khoản cấp.

## Triển khai và xác minh

- Cập nhật đồng bộ web và worker. Ảnh Docker có sẵn phụ thuộc Python đã kiểm tra mã băm. Cài đặt Linux chạy trực tiếp xem [hướng dẫn Messenger](FACEBOOK_MESSENGER.md#vận-hành-cầu-nối-tích-hợp). Giữ nguyên Compose, khóa mã hóa và dữ liệu MongoDB. Không mở cổng mới.
- Giữ nguyên hai cấu hình cũ nếu đã có. Các cấu hình bằng biến môi trường vẫn do máy chủ quản lý. Không tự tạo tài khoản, cấp quyền hay bật cầu nối mới khi cập nhật.
- Kiểm tra phiên bản và mã commit tại health và ready. Đăng nhập bằng tài khoản quản trị sở hữu kết nối để kiểm tra từng tài khoản. Chỉ dùng phiên của chính mình và liên hệ đã đồng ý. Không dùng nội dung thật cho kiểm thử tự động.
- Khóa ký và phiên cá nhân được lưu mã hóa. Tính năng cá nhân dùng thư viện không chính thức. Tin mã hóa đầu cuối vẫn cần tiến trình ngoài đã kiểm chứng. Kiểm tra quyền trước khi bật gửi.

## Quay lui

Dừng cầu nối, đối soát hàng đợi, sao lưu dữ liệu và kho khóa. Thu hồi quyền ứng dụng và gỡ các kết nối mới trước khi quay về phiên bản cũ chỉ đọc được một cấu hình mỗi loại. Không xóa đăng ký hoặc dữ liệu của Zalo, Telegram hay tài khoản khác.

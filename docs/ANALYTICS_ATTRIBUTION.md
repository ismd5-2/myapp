# Thống kê danh tính và nguồn — 1.60.0

Admin > Thống kê hiển thị tài khoản hiện tại, các tài khoản từng thấy trên IP, nguồn phiên và danh tính tại từng lượt truy cập. IP dùng chung không xác nhận cùng người. Khách chưa đăng nhập vẫn là khách; không cập nhật ngược lượt khách khi đăng nhập sau đó. Cookie visitor/session sai định dạng được thay mới. Admin mở trang công khai cũng được nhận diện; trang quản trị/API và bot không tạo page view.

Nguồn được xác định từ link /r/<code> hợp lệ, UTM/click marker hoặc referrer HTTP(S) với domain chính xác. Affiliate hiển thị tên chủ link, khác với tài khoản người đang truy cập. Link có thể được thống kê khi chương trình hoa hồng OFF; thống kê không cấp hoa hồng hay thay điều kiện M4. Chuyển trang nội bộ giữ nguồn acquisition của phiên. Referrer lưu origin/path, bỏ credential/query/fragment.

Google/Facebook/Zalo chỉ nhận domain đúng hoặc marker quảng bá tương ứng; marker là dữ liệu URL, không chứng minh người đó thật sự đến từ nền tảng. Direct/không có referrer bao gồm tự gõ URL, bookmark hoặc referrer bị che; trình duyệt không cung cấp bằng chứng để tách các trường hợp đó. Dữ liệu cũ thiếu bằng chứng là không xác định.

Giao diện cập nhật qua Socket.IO giới hạn quyền analytics, HTTP tải ban đầu/đồng bộ lại; không polling. Tìm IP/tên/username/email/nguồn, mở chi tiết để đối chiếu từng lượt và phiên. Nếu không có dữ liệu mới, kiểm trạng thái bật thống kê, cookie, phiên đăng nhập, bot/path và referrer của yêu cầu thực tế.

Kiểm thử trên VPS2 dùng Mongo/container/database riêng: unit attribution/domain/cookie/logout/remote ordering, HTTP thực với admin/member/guest chung IP, affiliate và response ordering; Chromium vi/en 390/1280 với nguồn realtime và tên chứa HTML an toàn. Browser fixture dùng UA người dùng và bypass service worker để không bị bot filter HeadlessChrome.

Không thêm env/dependency/port/migration. Trường mới additive, không xóa dữ liệu cũ; rollback ứng dụng vẫn phải đáp ứng migration floor M4. Giữ collection analytics khi backup/restore. Fast CI/GitHub CI/main/deploy và runtime SHA phải kiểm riêng trước công bố; Full CI chỉ theo yêu cầu.

VPS2 acceptance: Fast CI 631/631 PASS, 0 FAIL/0 SKIP; syntax/format/static/hygiene PASS. Targeted unit/HTTP Mongo 13/13 PASS; Chromium vi/en 390/1280 PASS. Exact-head GitHub CI, main pipeline và production smoke evidence được ghi riêng trong PR phát hành.

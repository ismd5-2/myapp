# Thống kê danh tính và nguồn · 1.162.0

## Thiết bị và tra cứu theo yêu cầu

Tên hiển thị gồm mẫu máy, hệ điều hành và trình duyệt khi có đủ thông tin, ví dụ `Samsung Galaxy A57 · Android 16 · Chrome 159`. Khi người dùng đồng ý thống kê và tính năng đang bật, trình duyệt hỗ trợ Client Hints có thể cung cấp mã máy và phiên bản hệ điều hành. Với chuỗi Chrome rút gọn `Android 10; K` và thiếu dữ liệu bổ sung, chỉ hiện `Android · Chrome 159`. Không thể suy ra mẫu máy từ bản ghi cũ đã bị rút gọn. Thông tin thiết bị do trình duyệt khai báo, chỉ dùng để tham khảo.

Tại **Đang truy cập**, danh sách IP hoặc chi tiết, bấm **Xem thông tin IP** để tra IPv4 hoặc IPv6 công khai. Máy chủ yêu cầu quyền `analytics.read`, kiểm tra CSRF và giới hạn 30 lần mỗi phút cho mỗi tài khoản. Mở trang, xem lịch sử và nhận cập nhật trực tuyến không gọi IPinfo. Khi bấm, máy chủ gửi địa chỉ đã chọn tới `https://ipinfo.io/<ip>/json`, không chuyển cookie hoặc thông tin tài khoản của khách. Máy chủ chờ tối đa 5 giây. Tùy dữ liệu trả về, kết quả có thể gồm nhà mạng, tên máy chủ, vị trí gần đúng và múi giờ của IP. Nếu hết hạn mức, thử lại sau.

## Tài khoản và nguồn phiên

Admin > Thống kê hiển thị tài khoản hiện tại, các tài khoản từng thấy trên IP, nguồn phiên và danh tính tại từng lượt truy cập. IP dùng chung không xác nhận cùng người. Khách chưa đăng nhập vẫn là khách; không cập nhật ngược lượt khách khi đăng nhập sau đó. Cookie visitor/session sai định dạng được thay mới. Admin mở trang công khai cũng được nhận diện; trang quản trị/API và bot không tạo page view.

Nguồn được xác định từ link /r/<code> hợp lệ, UTM/click marker hoặc referrer HTTP(S) với domain chính xác. Affiliate hiển thị tên chủ link, khác với tài khoản người đang truy cập. Link có thể được thống kê khi chương trình hoa hồng OFF; thống kê không cấp hoa hồng hay thay điều kiện M4. Chuyển trang nội bộ giữ nguồn acquisition của phiên. Referrer lưu origin/path, bỏ credential/query/fragment.

Google/Facebook/Zalo chỉ nhận domain đúng hoặc marker quảng bá tương ứng; marker là dữ liệu URL, không chứng minh người đó thật sự đến từ nền tảng. Direct/không có referrer bao gồm tự gõ URL, bookmark hoặc referrer bị che; trình duyệt không cung cấp bằng chứng để tách các trường hợp đó. Dữ liệu cũ thiếu bằng chứng là không xác định.

Giao diện cập nhật qua Socket.IO giới hạn quyền analytics, HTTP tải ban đầu/đồng bộ lại; không polling. Tìm IP/tên/username/email/nguồn, mở chi tiết để đối chiếu từng lượt và phiên. Nếu không có dữ liệu mới, kiểm trạng thái bật thống kê, cookie, phiên đăng nhập, bot/path và referrer của yêu cầu thực tế.

Kiểm thử trên VPS2 dùng Mongo/container/database riêng: unit attribution/domain/cookie/logout/remote ordering, HTTP thực với admin/member/guest chung IP, affiliate và response ordering; Chromium vi/en 390/1280 với nguồn realtime và tên chứa HTML an toàn. Browser fixture dùng UA người dùng và bypass service worker để không bị bot filter HeadlessChrome.

Không thêm env/dependency/port/migration. Trường mới additive, không xóa dữ liệu cũ; rollback ứng dụng vẫn phải đáp ứng migration floor M4. Giữ collection analytics khi backup/restore. Fast CI/GitHub CI/main/deploy và runtime SHA phải kiểm riêng trước công bố; Full CI chỉ theo yêu cầu.

VPS2 acceptance: Fast CI 631/631 PASS, 0 FAIL/0 SKIP; syntax/format/static/hygiene PASS. Targeted unit/HTTP Mongo 13/13 PASS; Chromium vi/en 390/1280 PASS. Exact-head GitHub CI, main pipeline và production smoke evidence được ghi riêng trong PR phát hành.

## Đọc nhãn mạng trong Thống kê

Trong **Đang truy cập**, danh sách IP và lịch sử, nhãn mạng được tính lại từ IP đã ghi. Việc gắn nhãn tự động dùng các dải mạng cục bộ và không gửi IP của khách ra ngoài. Nhãn không dùng để quyết định quyền truy cập, chặn IP hay xác định danh tính.

- **IP khách** là địa chỉ công khai website nhận được. Tên nhà mạng và ASN chỉ hiện khi có dải khớp. Dữ liệu ban đầu gồm Viettel, VNPT, FPT Telecom và MobiFone.
- **Có thể dùng Cloudflare WARP**, **Có thể dùng VPN** và **Có thể qua proxy** là ước tính theo mạng đầu ra. Dải WARP có thể dùng chung với dịch vụ chuyển tiếp riêng tư. Các mạng VPN và proxy được nhận diện ban đầu gồm Mullvad, Proton VPN và Opera. Không có nhãn VPN cũng chưa đủ để loại trừ VPN.
- **IP proxy Cloudflare** cho biết địa chỉ trùng [dải proxy công bố](https://www.cloudflare.com/ips/). Kiểm tra ngay cả khi đây có thể là lưu lượng hợp lệ từ Worker. So sánh IP một yêu cầu của chính mình tại `/cdn-cgi/trace`, nhật ký Nginx và Thống kê. Kiểm tra [cấu hình Nginx](NGINX_MANAGER.md#cloudflare-visitor-ip-on-a-managed-vhost) và số bước proxy tin cậy trước khi đổi cấu hình. Không tin trực tiếp header từ khách.

Cảnh báo trên trang xét tối đa 50 lượt xem gần nhất trong kỳ và các kết nối trực tuyến. Lượt mới đã lưu có IP thuộc dải proxy tạo sự cố `analytics.cloudflare_proxy_ip` tối đa một lần mỗi 15 phút trên mỗi tiến trình. Kênh email dùng cấu hình cảnh báo hệ thống hiện có. Khi có lượt xem được phép ghi trên Production, ứng dụng làm mới danh sách proxy nền tối đa mỗi sáu giờ, thử lại sau 15 phút nếu lỗi và dùng bản hợp lệ gần nhất hoặc bản kèm mã khi mới khởi động.

Danh sách nhà mạng tham khảo [RIPEstat Announced Prefixes](https://stat.ripe.net/docs/data-api/api-endpoints/announced-prefixes). Chạy `python3 scripts/analytics-network-snapshot.py` trong môi trường phát triển khi cần cập nhật, kiểm tra thay đổi trong `services/analyticsNetworks.json` và chạy kiểm thử trước khi phát hành. Chỉ truy vấn theo ASN công khai.

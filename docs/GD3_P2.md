# Giai đoạn 3 · 19 mục P2

Mốc đối chiếu là `2ba2275` trên main, sau PR #705. Bảng ghi rõ phần đã tách và những đường dẫn cần giữ để tương thích. Số mục là số cảnh báo được xử lý trong đợt rà soát. Công cụ đếm kích thước vẫn có thể báo các tệp dài và thư mục nhiều tệp.

| Mục | Đường dẫn | Quyết định và cách kiểm tra |
|---|---|---|
| P2#011 | `routers/admin.js` | PR #702 tách năm tuyến nhật ký. Kiểm tra thứ tự xác thực, phân quyền và các tuyến cố định trước `/:id`. |
| P2#012 | `services/urlBlocklist.js` | PR #701 tách trạng thái phân phối của Cloudflare và Nginx. Kiểm tra sai lệch, phiên bản cũ và trạng thái giữa các đích. |
| P2#313 | `admin-assets/js/admin-updates.js` | PR #704 tách tiến trình và nhật ký. Kiểm tra hiển thị sau khi kết nối lại và khi chờ xác minh runtime. |
| P2#314 | `admin-assets/js/admin/code-editor.js` | `code-editor-preview.js` quản lý phiên xem trước. Khi đóng, bộ điều khiển hủy lịch chờ, gỡ đăng ký và thu hồi quyền xem của trang đó. Trình soạn thảo giữ bản nháp. |
| P2#315 | `admin-assets/js/admin/system.js` | `admin-email.js` dựng màn hình lịch sử gửi thư. Bộ điều phối giữ phân trang, huỷ yêu cầu và dọn bảng khi đổi mục. |
| P2#316 | `admin-assets/js/core-platform.js` | `core-storage-view.js` dựng thẻ dung lượng, danh sách vùng lưu trữ và tệp. Bộ điều phối giữ quyền, truy vấn, lựa chọn và kết nối. |
| P2#317 | `admin-assets/js/layout-editor.js` | `layout-studio-pro.js` kiểm tra mã màu và kích thước bằng hàm không sửa dữ liệu. Trình soạn thảo vẫn kiểm tra biểu mẫu, quản lý bản nháp và xuất bản. |
| P2#319 | `public/js/scripts.js` | `table-scroll.js` quản lý bảng cục bộ và bảng tải tiếp. Giữ API `App.infiniteTable`, ngưỡng 80% và lô 10 hàng cục bộ. |
| P2#002 | `middleware/` | Giữ thứ tự xác thực và kiểm tra quyền trên router Admin. Hai tệp Admin mới được khai báo quyền tại `services/adminBrowserAssets.js`. |
| P2#004 | `models/` | Giữ đường dẫn model. Đối chiếu tên, chỉ mục và tham chiếu của 186 schema sau khi nạp. |
| P2#005 | `routers/` | Giữ thứ tự 196 mục trên router Admin, kể cả middleware và các tuyến được tách ở PR #702. |
| P2#006 | `scripts/` | Giữ nguyên tệp chạy, lệnh npm, bộ chọn kiểm thử và các đường dẫn cài đặt. |
| P2#007 | `services/` | Giữ API của `services/index.js` với 90 tên xuất. Chỉ bổ sung quyền tải tài nguyên Admin. |
| P2#008 | `services/addons/` | Giữ thứ tự khởi tạo và dừng. Dùng `addon-r6-mongo.test.js` kiểm tra cài đặt, nâng cấp, rollback, vô hiệu hóa và gỡ gói trên hai thư mục độc lập. |
| P2#009 | `services/tasks/` | Giữ 136 loại tác vụ. Kiểm tra trường hợp mất heartbeat và tác vụ chậm vẫn phát heartbeat. |
| P2#010 | `services/tasks/adapters/` | Giữ nguyên 18 adapter đăng ký trong `reconcile` và thứ tự của chúng. |
| P2#306 | `admin-assets/js/` | Giữ các URL cũ. Nạp mô-đun dung lượng khi vào mục lưu trữ và dùng lại theo SHA. |
| P2#307 | `admin-assets/js/admin/` | Chỉ nạp phần xem trước trong Code Editor. Kiểm tra đóng và mở lại, bỏ qua sự kiện của workspace khác và phản hồi đến muộn. |
| P2#311 | `public/js/` | Sáu mẫu trang nạp `table-scroll.js` sau `scripts.js`. Kiểm tra tải trực tiếp và 20 lần điều hướng AJAX, giữ nguyên đối tượng App và hàm phân trang. |

## Kiểm tra lại

- Chạy Fast CI và đối chiếu danh sách kiểm thử đơn vị. Kiểm tra `admin-modularization`, `table-infinite-runtime`, `table-infinite-scroll`, `task-center-stuck-detector` và các bộ nhật ký, URL Blocklist.
- Trong môi trường cô lập, dùng Chrome và MongoDB thử nghiệm cho các bộ trình duyệt Code Editor, Admin, Object Storage, Studio và UI1. Kiểm tra người chỉ có quyền đọc người dùng không tải được hai tài nguyên Admin mới.
- Sau phát hành, đối chiếu SHA và nội dung tài nguyên trên bản đang chạy. Nếu cần hoàn tác, đảo toàn bộ thay đổi qua PR để mã nạp trang và tài nguyên đi cùng nhau.

# UI Component Mapping — Metronic 8.2.1 (UI0)

Nguồn ưu tiên: tài nguyên **thực tế** ở `public/plugins/**`, `public/js/scripts.bundle.js` và tài liệu đúng **Metronic v8.2.1**. Trang tài liệu online có thể mô tả phiên bản khác; phải kiểm tra version trước khi sao chép API.

| Use case | Component ưu tiên | Điều kiện & lưu ý |
| --- | --- | --- |
| Tab/chuyển phân hệ | Metronic Nav Tabs / Pills với `nav-link`, KTMenu/Drawer | Không dùng button `btn-primary` như tab; với ARIA có thể dùng button **nhưng style nav-link**, không phá `App.navigate` |
| Bảng có dữ liệu/danh sách tăng dần | DataTables Metronic custom | Lazy assets `/plugins/custom/datatables/datatables.bundle.{css,js}`; một state machine chung với cursor/page của `App.infiniteTable` 80%, tránh phân trang kép; truy vấn server giữ quyền |
| Textarea | Autosize | Áp dụng textarea thông thường; trường source/code editor, văn bản dài có max height và scrolling là ngoại lệ; `update` sau set value, `destroy` khi AJAX teardown |
| Toast feedback | Toasts kiểu Metronic | Giữ `App.toast` và timeout/stack/accessibility; không ép thay cho thông báo bền vững |
| Trường có giới hạn ký tự | Bootstrap Maxlength | Tái dùng validation backend, field input/textarea; `maxlength` động cần update chính xác |
| Key/Token cần sao chép | Clipboard | Mask secret, hỗ trợ fallback, tránh log/ghi clipboard tự động; không copy hidden secret khi chưa được phép |
| Chọn ngày/giờ | Flatpickr hoặc Tempus Dominus | Múi giờ, locale vi/en, DST và reset validation; load plugin trên demand |
| Upload nhiều file | DropzoneJS | Khống chế size/type và auth/CSRF; hỗ trợ xử lý từng file, retry; native file picker fallback ở nơi cần |
| Select có tìm kiếm/nhóm lớn | Select2 | Không nâng tất cả native select nếu ít mục; xử lý container trong modal và cleanup khi AJAX |
| Nhập thẻ/nhãn | Tagify | Multi-value + validation server |
| Form và mật khẩu | FormValidation, KTPasswordMeter, Inputmask | Hiển thị lỗi cạnh field, preserve accessibility |
| Xác nhận hành động | SweetAlert2 (`App.confirm`) | Giữ recent-auth/CSRF, idempotency; không dùng dialog JS native |
| Navigation/context actions | KTMenu, KTDrawer, KTStepper | ≥3 actions cùng resource thì ưu tiên menu như `docs/UI_CONVENTIONS.md` |
| Dashboard biểu đồ | ApexCharts | Lazy-load khi tab mở, resize/destroy, data visibility |
| Feedback async | BlockUI / Spinner / Skeleton | Tránh layout jump; dùng loader chuẩn được cấu hình |
| Icon | KeenIcons | Nhất quán style/size, hạn chế Font Awesome riêng lẻ |
| Lịch/timeline | FullCalendar / vis-timeline | Chỉ khi nhu cầu nghiệp vụ thực sự |
| Rich editor | CKEditor / TinyMCE / Quill nếu bundled phù hợp | Sanitization nội dung, load theo route, cleanup |

## Quy tắc triển khai

1. UI mới **bắt buộc** tra mapping này trước; chỉ dùng Bootstrap base nếu Metronic chưa có giải pháp phù hợp hoặc có lý do kỹ thuật ghi rõ.
2. Phân biệt **có asset** và **đã dùng runtime**. Bảng trong `UI0_METRONIC_INVENTORY.json` chỉ xác nhận asset tồn tại, không xác nhận plugin hoạt động hoặc version cụ thể.
3. Tạo một lớp mỏng `App.ui`/registry ở UI1, không khởi tạo plugin trên mọi trang; kế thừa `App.onPageCleanup`, `App.navigate`, `App.infiniteTable`, `App.toast`.
4. Không viết `document.addEventListener`, `MutationObserver`, Socket.IO subscription hoặc init plugin theo mỗi lần AJAX mà không có cleanup/lifecycle guard.
5. Tất cả text do `App.t`/i18n; không hard-code chuỗi hiển thị. Đảm bảo mobile 320px, 390px, tablet, desktop, light/dark, keyboard, focus, a11y.
6. Mỗi thay đổi kèm tests liên quan + Fast CI; Full CI chỉ khi yêu cầu; giữ nhánh/PR nhỏ và đo regression trước khi merge.
7. Component không phù hợp (DataTables cho bảng layout tĩnh, Dropzone cho một input file đặc biệt, Autosize trong code editor) được phép ngoại lệ nhưng phải ghi tên màn hình, lý do và bài test.

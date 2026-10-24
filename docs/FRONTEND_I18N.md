## Phạm vi bản dịch theo trang — 2026-10-25

- Server chỉ nhúng các khóa frontend được tham chiếu trong script của trang và các module phụ thuộc. Các khóa server/log không thuộc trang không được gửi kèm. Nhóm khóa động như wallet.${key} được lấy theo namespace của module đang dùng; Admin bao gồm các module lazy có thể mở trong chính trang Admin.
- Giao diện chung đang được giữ lại khi chuyển AJAX cũng được tính vào phạm vi fragment. Client thay dictionary trước khi chạy script trang, không gọi API bản dịch mỗi lần điều hướng. Backend vẫn dịch SSR/API bằng catalog đầy đủ; Quản lý ngôn ngữ giữ phân quyền hiện có.
- GET /api/system/translations cần query scope có chữ ký do server cấp cùng HTML. Scope chỉ cấp quyền đọc những khóa thuộc trang đó, gắn với tài khoản, kiểm lại quyền vào Admin và hết hạn sau 24 giờ. Không nhận danh sách key/file tùy ý; request thiếu/sửa scope trả 403. Reload trang để lấy scope mới sau khi hết hạn.
- Iframe thông báo EJS giữ catalog đầy đủ trong VM máy chủ cho SSR; script App.t của iframe chỉ nhận khóa được tham chiếu trong HTML đã render.
- Service Worker dùng scope=push cố định, chỉ có hai khóa tiêu đề/nội dung thông báo dự phòng công khai. Query keys/file không mở rộng được scope này.
- Cache app:i18n:v1 được xóa; không hydrate từ cache toàn cục cũ. Cache v2 chỉ lưu dictionary hiện tại, bị thay khi chuyển trang; response refresh cũ không được ghi đè trang/ngôn ngữ mới. Cache trình duyệt không phải ranh giới phân quyền: khóa dịch không được chứa bí mật và API nghiệp vụ vẫn cần kiểm quyền độc lập.
- JSON nhúng phải escape <, U+2028 và U+2029; không chạy bản dịch như JavaScript. Khi thêm một cách ghép khóa động mới ngoài template prefix và [namespace,key].join, phải mở rộng bộ chọn trong services/frontendI18n.js và kiểm thử thiếu khóa.
- Test: test/unit/page-i18n.test.js, frontend-i18n.test.js và test/browser/page-i18n.browser.test.js (Mongo riêng tại PAGE_I18N_MONGO_URI). Fast CI kiểm syntax/format/static và regression liên quan. Không tự chạy Full CI.

# i18n cho JavaScript frontend

Đối chiếu 2026-10-08, core 1.43.0.

## Chỉnh chữ trong Dashboard

1. Vào **Quản trị → Website → Quản lý ngôn ngữ**.
2. Mở ngôn ngữ cần sửa, tìm theo nội dung hoặc khóa. Nội dung mới thường có tiền tố **frontend.**; chữ dùng chung tái sử dụng khóa có sẵn như common.*, admin.*, notifications.*.
3. Sửa nội dung và bấm **Lưu ngôn ngữ**. Giữ nguyên các biến được ghi dưới ô nhập, ví dụ {{name}}, {{count}}.
4. Mở lại trang hoặc tải lại trang để dựng lại các thành phần đang hiển thị. Dictionary được refresh theo phạm vi trang sau lưu; fragment AJAX nhúng bản dịch cần thiết trước khi chạy script, không cần rebuild/deploy cho mỗi lần sửa chữ.

Ví dụ thẻ CI: frontend.admin_updates.full_system_tests. Các khóa khác có thể tìm bằng nội dung như Chạy Full CI, Xem log lỗi. Từ điển nền có 2.186 khóa; bản dịch chỉnh trong admin lưu riêng tại locales/runtime và được giữ qua deploy.

Có thể thêm ngôn ngữ mới trong cùng trang; frontend dùng mã ngôn ngữ đang chọn thay vì tự quyết định chỉ vi/en. Ô để trống dùng bản dịch dự phòng.

## Quy ước viết JS

Dùng App.t("frontend.module.label", {name: value}) cho text. Không để câu Việt/Anh trong JS hoặc thêm helper chọn câu bằng biến vi. Thêm cùng một khóa/biến trong locales/vi.json và locales/en.json; schema quản lý ngôn ngữ tự nhận khóa đó.

Dùng textContent cho text và App.escapeHtml khi nội suy vào HTML. Dictionary nhúng qua JSON inert, escape ký tự kết thúc script; không đặt text dịch trong inline executable JS. Preset HTML của Studio là nội dung layout, vẫn đi qua quy trình nháp/xem trước/xuất bản và sanitizer hiện có.

Không dịch mã API, tên trường, enum gửi server, CSS selector, đường dẫn, locale cho Intl, định dạng ngày, tên riêng nhà cung cấp, ví dụ token/header hoặc dữ liệu do người dùng nhập. Text server trả về tiếp tục qua i18n backend.

## Phạm vi rà soát

- Toàn bộ file JavaScript ứng dụng tại public/js/*.js (trừ bundle thư viện) và public/js/admin/*.js; thêm public/sw.js. Những file không có text hiển thị vẫn được kiểm tra.
- Hơn 1.500 text trước đây bị ghi cứng đã được chuyển vào từ điển: quản trị, Core Platform, quản lý tiện ích, ngôn ngữ, layout, credentials, CI/update, SSH, DR operations, thông báo, tìm kiếm, health/SLO/tasks/trash/webhook.
- public/js/custom/, public/js/*.bundle.js, public/plugins/, public/default/ và public/js/vendor/ là bộ Metronic/thư viện hoặc bản tham khảo legacy. Không viết lại mã của nhà cung cấp để ghép vào dictionary ứng dụng; các màn hình ứng dụng dùng API/helper của core.
- JS trong các gói examples/addons/*/assets và _shared/assets là mã tiện ích độc lập, không nằm trong frontend lõi. Chúng có vòng đời cài/cập nhật riêng; thay source mẫu không tự đổi package đã cài. Việc chuyển text của từng tiện ích cần cập nhật package/i18n của tiện ích đó; bản 1.43.0 không tuyên bố đã chuyển toàn bộ các gói này.

## Kiểm tra

frontend-i18n.test.js kiểm mọi khóa JS lõi tồn tại, biến vi/en có parity, không còn literal tiếng Việt trong JS ứng dụng, managed override tới browser, ngôn ngữ thứ ba, escape HTML và refresh không trùng request. Fast CI chạy guard khi frontend thay đổi.

Các test UI cũ đọc nội dung của đúng khóa đang được frontend tham chiếu thay vì yêu cầu câu tiếng Việt nằm trong JS. Test chức năng CI/SweetAlert/push giữ kiểm thao tác, lifecycle và đích điều hướng.

Full CI vẫn theo CI_POLICY.md; thay đổi text frontend không tự khởi chạy Full CI hay bắt đầu R4.

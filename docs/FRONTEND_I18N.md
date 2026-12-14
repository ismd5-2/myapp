## Phạm vi bản dịch theo trang

- Khi tải module theo yêu cầu, truyền đường dẫn đầy đủ cho `loadScript` để bộ chọn theo được phụ thuộc. Ví dụ, `loadScript("/api/admin/assets/js/workflow-studio.js")` giúp trang Admin lấy cả nhóm `workflow_studio.*`. Đường dẫn ghép từ tên module lúc chạy sẽ bị bỏ sót khi quét mã. Kiểm thử trình duyệt cần dùng gói dịch đã lọc cho trang và `public/js/i18n.js`.
- HTML trang và fragment AJAX chứa mã phạm vi. Trang đầy đủ tải từ điển qua tệp JavaScript cùng origin trước khi chạy frontend. Fragment tải JSON qua request riêng trước khi chạy script của trang mới.
- Từ điển gồm các khóa được tham chiếu bởi script của trang, các module phụ thuộc và giao diện chung được giữ lại khi điều hướng AJAX. SSR và API tiếp tục dịch ở máy chủ. Addon có thể dùng thêm bản dịch từ gói đã cài.
- Hai endpoint /api/system/translations.js và /api/system/translations kiểm chữ ký, thời hạn và tài khoản của phạm vi. Phạm vi Admin kiểm lại quyền Admin. Phạm vi addon kiểm phiên bản gói và quyền theo endpoint hoặc view đã cấp. Máy chủ tự chọn khóa cho từng phạm vi.
- Trình duyệt lưu các từ điển đã tải trong bộ nhớ của tài liệu. Khi quay lại cùng phạm vi với cùng ngôn ngữ và phiên bản bản dịch, frontend tái sử dụng từ điển. Làm mới từ trình Quản lý ngôn ngữ xóa bộ nhớ đệm. Response đến muộn không được ghi đè từ điển của trang mới.
- Service Worker dùng scope=push cố định, giới hạn ở hai khóa tiêu đề và nội dung mặc định của thông báo. Nội dung bản dịch công khai vẫn có thể đọc từ tài nguyên riêng của trang.
- Endpoint JavaScript tuần tự hóa dữ liệu với JSON.stringify rồi escape ký tự <, U+2028 và U+2029. Khi thêm cách ghép khóa động mới ngoài template prefix và [namespace,key].join, mở rộng bộ chọn trong services/frontendI18n.js và kiểm thử thiếu khóa.
- Kiểm thử gồm test/unit/page-i18n.test.js, test/unit/frontend-i18n.test.js và test/browser/page-i18n.browser.test.js với Mongo riêng tại PAGE_I18N_MONGO_URI.

# i18n cho JavaScript frontend

Đối chiếu 2026-10-08, core 1.43.0.

## Chỉnh chữ trong Dashboard

1. Vào **Quản trị → Website → Quản lý ngôn ngữ**.
2. Mở ngôn ngữ cần sửa, tìm theo nội dung hoặc khóa. Nội dung mới thường có tiền tố **frontend.**; chữ dùng chung tái sử dụng khóa có sẵn như common.*, admin.*, notifications.*.
3. Sửa nội dung và bấm **Lưu ngôn ngữ**. Giữ nguyên các biến được ghi dưới ô nhập, ví dụ {{name}}, {{count}}.
4. Mở lại trang hoặc tải lại trang để dựng lại các thành phần đang hiển thị. Sau khi lưu, trình Quản lý ngôn ngữ làm mới bản dịch theo phạm vi trang. Điều hướng AJAX tải hoặc dùng lại bản dịch theo phiên bản mới trước khi chạy script.

Ví dụ thẻ CI: frontend.admin_updates.full_system_tests. Các khóa khác có thể tìm bằng nội dung như Chạy Full CI, Xem log lỗi. Từ điển nền có 2.186 khóa; bản dịch chỉnh trong admin lưu riêng tại locales/runtime và được giữ qua deploy.

Có thể thêm ngôn ngữ mới trong cùng trang; frontend dùng mã ngôn ngữ đang chọn thay vì tự quyết định chỉ vi/en. Ô để trống dùng bản dịch dự phòng.

## Quy ước viết JS

Dùng App.t("frontend.module.label", {name: value}) cho text. Không để câu Việt/Anh trong JS hoặc thêm helper chọn câu bằng biến vi. Thêm cùng một khóa/biến trong locales/vi.json và locales/en.json; schema quản lý ngôn ngữ tự nhận khóa đó.

Dùng textContent cho text và App.escapeHtml khi nội suy vào HTML. Dùng bản dịch từ tài nguyên theo phạm vi trang và giữ logic frontend trong tệp JavaScript. Preset HTML của Studio là nội dung layout, vẫn đi qua quy trình nháp/xem trước/xuất bản và sanitizer hiện có.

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

# Auth & system page Studio / Studio Auth và trang hệ thống

## Tiếng Việt
Mở Admin → Website → Giao diện → **Auth & bảo trì**. Chọn trang đăng nhập (gồm 2FA/Passkey/mạng xã hội), đăng ký, quên mật khẩu, đặt lại mật khẩu, xác minh email, CAPTCHA ứng dụng hoặc bảo trì. Bật tùy chỉnh, chọn màu nhấn và bố cục Auth hai cột/căn giữa; nhập tiêu đề, mô tả và HTML giới thiệu riêng cho Việt/Anh. Bố cục hai cột/căn giữa áp dụng cho trang Auth có khung hai cột; các trang xác minh/CAPTCHA/bảo trì giữ khung căn giữa.

Tiêu đề/mô tả là phần giới thiệu bổ sung; tiêu đề và trạng thái nghiệp vụ vẫn được giữ. HTML chỉ là nội dung an toàn, không chạy EJS/script, form, iframe hoặc handler. CSS/JS công khai không được nạp vào Auth. Form, trường/token, 2FA, CAPTCHA, đăng ký đóng và thông báo xác minh giữ hợp đồng backend cũ.

**Lưu nháp → Xem trước → Xuất bản** dùng revision/lịch sử/khôi phục giao diện hiện có. Nháp chưa thay đổi website. Xem trước là template thật trong sandbox không script và không gửi form; không có token/phiên người quản trị. Cần thử luồng Auth thật trên môi trường thử nghiệm để kiểm chức năng. Tắt tùy chỉnh của trang rồi lưu/xuất bản để trở về mặc định; khôi phục lịch sử chỉ tạo nháp. Khi xung đột 409, tải lại hoặc xuất bản nháp trước khi hợp nhất thủ công.

Tab **Trang lỗi HTTP** dùng trình quản lý hiện có, với bản nháp/lịch sử/xuất bản riêng. Nút Xuất bản giao diện không xuất bản trang lỗi. Quyền layout.read/write áp dụng cho giao diện Auth/bảo trì; trang lỗi vẫn cần settings.read/write, mã đầy đủ cần layout.code và đồng bộ Nginx cần system.write. Mất kết nối kho giao diện giữ form mặc định để đăng nhập/khắc phục. Trang Nginx 502/503/504 vẫn phải qua cơ chế đồng bộ hiện có, không tự đổi cấu hình máy chủ.

## English
Open Admin → Website → Appearance → **Auth & maintenance**. Choose sign-in (including 2FA/Passkey/social login), registration, forgot/reset password, email verification, application CAPTCHA or maintenance. Enable customization, select an accent and split/center Auth layout, then enter separate VI/EN introduction titles, descriptions and safe HTML. Layout selection applies to the split Auth shell; verification, CAPTCHA and maintenance retain their centered shell.

The introduction supplements the system heading and state. Safe HTML cannot execute EJS/scripts, forms, frames or event handlers. Public appearance CSS/JS is not imported into Auth. Existing backend forms, tokens, 2FA, CAPTCHA, closed registration and verification states remain authoritative.

Use **Save draft → Preview → Publish** with existing revisions, history and draft restore. Drafts do not affect public pages. Preview renders real templates in an inert, script-free sandbox with no administrator token/session. Test live Auth behavior separately in an isolated environment. Disable a page’s customization and save/publish to restore defaults; history restore only creates a draft. Resolve a 409 by reloading/exporting the draft before manually merging.

**HTTP error pages** embeds the existing manager, retaining independent draft/history/publication. Publish appearance does not publish errors. Auth/maintenance uses layout.read/write; errors retain settings.read/write, full code requires layout.code, and Nginx sync requires system.write. A failed appearance store leaves built-in authentication available. Static Nginx 502/503/504 pages retain the existing sync process.

## Validation — implementation head
- Isolated VPS Node.js 22 Fast CI: 123 PASS, zero FAIL/SKIP; static checks, release hygiene and vi/en Admin guide checks passed.
- Isolated MongoDB HTTP test and presentation contracts: 5 PASS, zero FAIL/SKIP. Covers delegated layout.write, draft isolation, published settings, revision conflicts, preview ownership and inert CSP.
- Real Chromium presentation: seven templates plus split/center login across vi/en × light/dark × 320/390/1280 (96 renders); zero overflow assertion failures.
- Real authenticated Studio matrix: all 12 cases passed, including Auth draft save without publication, scoped translations, embedded error manager, return navigation, CKEditor/Canvas/undo regressions.
- Test MongoDB had no production volumes. An initial fixture hit its default file-descriptor limit; the final browser run uses nofile=65535. Required GitHub head/main/deploy gates remain authoritative. No Full CI was requested or dispatched.

# Auth & maintenance Studio / Studio Auth và bảo trì

## Tiếng Việt
Mở Admin → Website → Giao diện → **Auth & bảo trì**. Chọn đăng nhập (gồm 2FA/Passkey/mạng xã hội), đăng ký, quên/đặt lại mật khẩu, xác minh email, CAPTCHA ứng dụng hoặc bảo trì.

**Chế độ cơ bản:** nội dung giới thiệu Việt/Anh, màu nhấn và bố cục Auth hai cột/căn giữa. Nội dung này được lọc an toàn; form và trạng thái nghiệp vụ giữ nguyên.

**Mã giao diện chuyên sâu:** người có layout.write + layout.code có thể bật template riêng và chỉnh HTML bố cục, CSS, JavaScript cho từng trang. HTML thay phần thân trang; head, nonce và bộ khởi tạo native vẫn được giữ. Với Auth, chèn đúng một khối:
- `{{authContent}}`: toàn bộ bố cục gốc, phù hợp chỉnh dần bằng CSS/JS.
- `{{authForm}}`: chỉ form gốc để đặt vào bố cục HTML mới. Trang không có form dùng nội dung chính hoặc trạng thái gốc.
Trang bảo trì có thể viết HTML hoàn toàn riêng, không bắt buộc khối gốc. Khối trùng hoặc thiếu trên Auth bị từ chối. Các biến siteName, pageTitle, logo, year, siteDescription, userName và accountUrl được escape trước khi chèn. Không chạy EJS/server code.

CSS và JS chỉ được chèn vào trang đã chọn khi bật tùy chỉnh và chế độ template riêng; không dùng bundle tùy chỉnh công khai cho Admin/Auth. **JavaScript xuất bản chạy với phiên/quyền của người truy cập**, nên layout.code dành cho người tin cậy quản lý mã giao diện. Đổi mã, đổi mode và bật/tắt template đầy đủ được kiểm quyền ở server, kể cả khi gọi API trực tiếp.

Nút **Định dạng & kiểm tra cú pháp** định dạng bản nháp bằng parser HTML/CSS/JS. CSS/JS được kiểm lại khi xem trước/xuất bản; lỗi cú pháp không ghi đè giao diện đang chạy. Nháp vẫn cho lưu mã đang viết dở. HTML được xử lý phía client, không phải EJS; author cần xem trước để kiểm cấu trúc và hành vi.

**Lưu nháp → xem trước → xuất bản** tiếp tục dùng revision, audit và lịch sử hiện có. Xem trước mặc định không chạy script. Nút **Xem trước với JavaScript** yêu cầu xác nhận và quyền code: chỉ mã JS riêng của trang chạy trong iframe origin cô lập, không có token/phiên quản trị, không gửi form/kết nối API hoặc tải script ngoài. Không chạy bộ khởi tạo Auth/provider thật trong preview. Bản chạy thật vẫn có bộ khởi tạo native; kiểm chức năng trên môi trường thử nghiệm trước khi xuất bản. Khôi phục lịch sử chỉ đưa phiên bản cũ vào nháp, sau đó xem trước và xuất bản. Tắt tùy chỉnh hoặc chế độ template riêng rồi xuất bản để dùng giao diện gốc.

Trang bảo trì mặc định dùng thiết kế hai cột, SVG máy chủ, theme sáng/tối và responsive 320/390/1280. Nút Thử lại tải lại trang theo thao tác người dùng, không polling hay đếm ngược giả. HTTP 503, Retry-After và đường đăng nhập quản trị/bypass cũ không đổi. Không bật bảo trì trên production để thử giao diện.

Tab **Trang lỗi HTTP** giữ trình quản lý riêng, quyền settings.read/write, layout.code và system.write khi đồng bộ Nginx. Xuất bản giao diện Auth không tự xuất bản hoặc đồng bộ trang lỗi Nginx.

## English
Open Admin → Website → Appearance → **Auth & maintenance** and choose the target page. Basic mode provides safe localized introductions, accent and split/center Auth presentation.

**Advanced page code** requires layout.write and layout.code. Enable the custom template and edit page-body HTML, CSS and JavaScript. Include exactly one `{{authContent}}` (the original composition) or `{{authForm}}` (native form within a new layout) on Auth pages. Form-free pages use their main content/state as the form slot fallback. Maintenance supports entirely custom HTML. Duplicate/missing Auth slots are rejected. Standard appearance variables are escaped; server-side EJS is prohibited. The original document head, nonce policy and native initialization remain available on the published page.

Code only applies to the enabled target page. Public custom bundles are not imported into protected pages. Published JavaScript runs with the visitor’s session/permissions; reserve layout.code for trusted authors. The server checks code/mode/activation changes, including direct API calls.

Use **Format & check syntax**, then **Save draft → Preview → Publish**. CSS/JS syntax is checked again on preview/publication, while drafts may contain unfinished code. Default previews contain no scripts. Confirmed scripted previews require code permission and run only the page’s custom JavaScript in an opaque sandbox, with no administrator token/session, form submission, API connections, external scripts or native Auth/provider bootstrap. Verify actual Auth behavior separately before publication. History restore creates a draft; preview and publish it to apply. Disable customization or full-template mode and publish to recover the built-in presentation. Existing revision conflicts, ACL, audit and history remain.

The built-in maintenance page has a two-column Metronic composition, server SVG illustration, dark/light themes and 320/390/1280 responsiveness. Try again reloads on user action; there is no polling or invented countdown. HTTP 503, Retry-After and existing administrator bypass behavior remain. Do not enable production maintenance merely for visual testing. HTTP error pages retain their separate manager, permissions, publication and Nginx sync.

## Validation — implementation source, 2026-11-16
- VPS Node.js 22 Fast CI: 105 PASS, 0 FAIL/SKIP; syntax/format/static/hygiene and bilingual Admin guide checks pass.
- Contracts cover native form preservation, code ACL/activation, CSS/JS syntax rejection, draft isolation, publish/restore, sandbox restrictions, preview ownership and HTTP 503/Retry-After.
- Real Chromium: 96 presentation renders and all 12 authenticated Studio locale/theme/viewport cases pass, including safe/scripted previews and blocked parent access.
- Published isolated login retains the native form and App.request, executes its scoped custom JS, and does not inject that JS into forgot-password.
- Maintenance screenshots visually reviewed on desktop light and mobile dark. No production maintenance toggle or provider execution for visual preview; no Full CI dispatched. GitHub and production release gates remain outstanding.

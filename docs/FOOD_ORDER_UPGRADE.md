# Menu & Đặt món — nâng cấp toàn diện

Yêu cầu chủ dự án ngày 2026-10-16: nâng cấp toàn diện, chia giai đoạn và triển khai lần lượt. Baseline source 92e70a3, addon mẫu 1.8.2. Không chạy Full CI nếu chưa được yêu cầu.

## Rà soát baseline

Đã có menu/danh mục, size/topping chung và theo đơn vị, mã giảm giá, QR bàn, ba hình thức nhận món, giá tính ở server, khóa chống trùng ở Mongo, trạng thái đơn, thông báo nhân viên, thống kê và góp ý. Tái sử dụng các chức năng này, không xây hệ thống trùng.

Khoảng trống đã đối chiếu mã: khóa checkout frontend chỉ nằm trong biến bộ nhớ và bị xóa khi giỏ thay đổi; tải lại sau khi mất phản hồi có thể sinh khóa mới. Giao diện khách và nhiều thông báo server vẫn ghi cứng tiếng Việt. Trang khách standalone dùng CSS/dialog riêng; cần đánh giá chuyển các thành phần sang Metronic. Khách xem trạng thái bằng nút thủ công. Quản lý đã có Socket.IO; cần kiểm lại cleanup/quyền và luồng thao tác thực tế trước khi mở rộng.

## Lộ trình

| Phần | Phạm vi | Tiêu chí nghiệm thu |
| --- | --- | --- |
| F1 — Đặt món an toàn | Lưu yêu cầu đang gửi, khôi phục sau reload, khóa gửi đồng thời, giữ giỏ và receipt | Mất phản hồi sau khi server nhận đơn rồi reload/retry vẫn cùng token/nội dung; không gửi nếu không lưu được recovery; vi/en 390/1280 |
| F2 — Giao diện khách | Chuẩn hóa Metronic, i18n toàn luồng, menu/tìm kiếm, chọn món/topping, giỏ, form nhận món, dark/mobile | Đặt món hoàn chỉnh ba hình thức; bàn phím; vi/en; không tràn ngang; giữ backend tính tiền |
| F3 — Quản lý menu | Rà workflow danh mục/món/size/topping, ảnh, còn/hết món, coupon; cải thiện thao tác và kiểm lỗi | Không mất cấu hình cũ; sửa đồng thời không ghi đè; dữ liệu nhập sai được giải thích; quyền Admin/nhân viên |
| F4 — Vận hành đơn/bàn | Màn hình đơn theo trạng thái, tìm/lọc, chi tiết, QR bàn; kiểm thông báo và đồng bộ | Chuyển trạng thái hợp lệ, chống cập nhật đồng thời; socket đúng người nhận; cleanup khi rời trang |
| F5 — Thống kê/góp ý | Rà chỉ số, lọc thời gian, món bán chạy, đơn hủy, góp ý | Đối soát số liệu từ đơn thực; vi/en; thời gian nhất quán; không lộ khách hàng |
| F6 — Nghiệm thu/phát hành | Test API/Mongo/browser, nâng package đã cài, migration/rollback nếu cần | Fast CI đúng SHA, addon runtime đúng phiên bản, smoke ba hình thức đặt món; Android thật ghi riêng |

F1 đã phát hành/cài package; trạng thái hiện tại tắt bởi thao tác quản trị, nghiệm thu đặt món production còn chờ. F2 đã triển khai mã và kiểm thử cô lập; F3–F6 chưa triển khai; mỗi phần có kiểm thử và evidence riêng. Không coi kế hoạch là tính năng đã hoàn thành.

## F1: vận hành và giới hạn

Addon mẫu nâng 1.9.0. Yêu cầu được lưu trong sessionStorage **trước** POST; reload cùng tab khôi phục nguyên body/token. Đơn đã tạo được server trả lại theo keyHash trước kiểm revision menu. Nút kiểm tra yêu cầu người dùng thao tác, không tự gửi khi mở trang. Double submit dùng chung promise; đổi giỏ không làm đổi body đang gửi. Receipt phải lưu thành công trước khi xóa recovery; chỉ xóa giỏ nếu vẫn khớp giỏ đã gửi.

Lần gửi đầu nhận JSON từ chối 400/409/422 cho phép sửa lại. Lỗi mạng/5xx hoặc mất phản hồi giữ recovery. Nếu một lần retry sau lỗi không xác định nhận từ chối, vẫn giữ recovery vì request trước có thể còn xử lý: liên hệ quán để đối chiếu. Không có nút tự bỏ khóa và sinh đơn khác trong tình huống này.

Recovery chứa thông tin nhận món và token riêng tư; không đưa lên URL/log, không gửi qua socket công khai. sessionStorage chỉ đảm bảo reload trong cùng tab; đóng tab/xóa storage, đặt từ tab khác hoặc thiết bị khác chưa được bảo đảm bởi F1. Không tuyên bố chống trùng đơn toàn thiết bị. Không thêm thanh toán tự động hoặc liên kết ví.

Core và package addon đã cài là hai bản riêng. Merge source không tự chứng nhận package đang chạy đã được nâng. Nâng package phải đi qua cơ chế quản lý addon hiện có, giữ dữ liệu; rollback code không xóa menu/đơn và phải xử lý đơn đang chờ trước khi quay về frontend cũ.

## Kiểm thử

- Unit: test/unit/food-order-recovery.test.js — loss/reload/replay, double submit, storage failure/corruption, rejection vs unknown, immutable request.
- Browser: test/browser/food-order-recovery.browser.test.js — render template và JavaScript thật, HTTP fixture mô phỏng server nhận đơn nhưng gateway mất phản hồi, vi/en ở 390 và 1280px. Fixture không chứng nhận Mongo/runtime production.
- VPS Fast CI: 53/53 PASS, 0 FAIL/0 SKIP; static/format/hygiene PASS. Browser fixture 4 combinations PASS. PR/runtime gates tracked separately.

## F1 — phát hành đã xác minh · 2026-10-16

PR #82 đã merge: 7f5cae8116c2b1a37e1e5e1d21a72f5e4e9683d3. PR CI 38787012809, main CI 38787144796 và Deploy Production 38787197192 đều completed/success. Kiểm tra ngày 16/10: runtime RELEASE_SHA trùng commit; /api/system/health và /api/system/ready trả HTTP 200.

Package food-order 1.9.0 đã cài qua library lúc 03:01 ngày 16/10 (Asia/Ho_Chi_Minh). Hash của assets/checkout.js, assets/menu.js và views/menu.ejs trong package đã cài khớp source phát hành. Audit sau đó ghi enabled true → false lúc 03:09:36; health healthy, lastError rỗng. Giữ nguyên trạng thái tắt do thao tác quản trị. Trang /share/food-order trả 404 khi tắt; không coi đó là lỗi triển khai, cũng không chứng nhận nghiệm thu đặt món trên production.

Unit 6/6; browser fixture vi/en 390/1280; VPS Fast CI 53/53 đều PASS. Không Full CI. F1 đã phát hành/cài package; nghiệm thu tương tác production và Android thật chưa thực hiện. F2–F6 vẫn PLANNED.


## F2 — giao diện khách · 2026-10-16

- Addon mẫu 1.10.0. Dùng CSS Metronic đã có trong core; CSS riêng chỉ giữ bố cục của trang và được scope dưới data-food-menu, tránh ảnh hưởng Admin.
- Trang khách có card món, danh mục, tìm kiếm không dấu/chữ hoa Đ, xóa tìm kiếm, giỏ desktop và nút giỏ cố định trên mobile. Nút sửa món giữ size/topping/số lượng/ghi chú rồi thay đúng dòng cũ.
- Dùng managed i18n core food_order.guest và food_order.errors cho SSR/JS và lỗi nghiệp vụ công khai. Các tên món/size/topping/giờ mở cửa/giới thiệu do quán nhập là dữ liệu, không tự dịch. Chuyển ngôn ngữ lưu cookie qua route chuẩn và giữ URL/QR bàn.
- Dùng màu nhấn quán, theme sáng/tối theo site/system/kt_theme_mode_value; lựa chọn theme lưu cùng quy ước core. Dialog native giữ focus trong hộp thoại, có aria-labelledby và hỗ trợ Escape; không thêm Bootstrap JS hay listener điều hướng riêng.
- Form hiển thị lại món/topping/ghi chú, phí giao hàng, giảm giá, tổng và mức đơn tối thiểu. Các trường bắt buộc tuân theo ba hình thức hiện có; backend vẫn kiểm dữ liệu/tính giá/chống trùng. Không thêm thanh toán hoặc đổi nghiệp vụ tiền.
- Unit fixture render menu đã được cập nhật để truyền dictionary/t như runtime thật; tiếp tục kiểm escape review và ẩn section khi không có góp ý.
- test/browser/food-order-guest.browser.test.js chỉ chạy với Mongo disposable app_food_f2_ci. Cài addon qua manager thực; 24 đơn vi/en × light/dark × 390/1280 × ba hình thức, kiểm database total/coupon/notes, sửa món, tìm kiếm, XSS, keyboard, ngôn ngữ và lỗi API. test/browser/food-order-recovery.browser.test.js giữ coverage mất phản hồi/reload F1.
- Chỉ nâng package bằng manager hiện có sau CI/deploy; giữ trạng thái enabled hiện tại. Addon production đang tắt do thao tác quản trị, nên không tự bật để QA. Nghiệm thu Android thật và tương tác production phải ghi riêng.

F2 VPS acceptance: Fast CI 47/47 PASS (0 FAIL/0 SKIP), static/format/hygiene PASS. Final browser 2/2 PASS: 24 real Mongo checkout cases across all modes/languages/themes/viewports and 4 F1 lost-response fixture combinations. Dark/light screenshots reviewed. Production package update, exact runtime and enabled state are separate release checks.

## Menu & Đặt món F2 — RELEASED / addon 1.10.0 · 2026-10-16

F2 PR #85 merged tại 8b12bb78e8e2aa062c37adf67983158513db98c4. PR CI 38897325738, main CI 38897414997 và Deploy Production 38897441135 đều completed/success. Runtime RELEASE_SHA trùng commit, /api/system/health và /api/system/ready HTTP 200.

Package production đã nâng qua manager/official example với SystemTask và audit addon.update, có snapshot/ZIP 1.9.0 để rollback. Version 1.10.0, bốn file assets/menu.js, assets/menu.css, views/menu.ejs, services/restaurant.js khớp source phát hành. Hash menu và số lượng đơn trước/sau bằng nhau; enabled=false được giữ nguyên. /share/food-order trả 404 đúng trạng thái tắt do Admin đã chọn.

Fast CI 47/47 PASS, static/format/hygiene PASS. Chromium với addon cài thật/Mongo riêng: 24 checkout vi/en × light/dark × 390/1280 × ba hình thức, coupon/DB totals/edit/XSS/keyboard/language/error translation PASS; F1 loss/reload fixture 4 combinations PASS. Không Full CI. Tương tác production và Android thật chưa nghiệm thu vì addon đang tắt; không tự bật. F3–F6 PLANNED. Chi tiết [FOOD_ORDER_UPGRADE.md](FOOD_ORDER_UPGRADE.md).


# UI2 — Metronic Navigation, Tabs và Drawer

**Baseline:** `main@14073fe`, đã gồm UI1 `App.ui` lifecycle. UI0 audit tiếp tục là reference ở PR #157 (`UI0_CLOSEOUT.md`), không coi việc khảo sát tương đương mọi UI đã chuẩn hóa.

## Công việc trong PR

- **Admin top-level:** `views/themes/default/users/content.ejs` chuyển nhóm tab dạng `btn-primary/btn-light` thành `nav nav-pills` và `nav-link`, dùng `role=tablist/tab/tabpanel`, `aria-selected`, `aria-controls`, `tabindex` đồng bộ trạng thái, vẫn giữ `data-admin-tab` và `App.navigate` hiện tại.
- **Admin subtabs:** `public/js/admin.js` dùng `nav-link active` (không dựng thêm Bootstrap modal hay điều hướng mới), chỉ hiển thị tab được quyền `canView`, đồng bộ panel label với subtab hiện tại, giữ mã/URL `?tab=...` và lịch sử browser.
- **Keyboard:** ArrowLeft / ArrowRight / Home / End trên tablist có roving focus. Chỉ can thiệp khi focus đang ở tab, tránh bắt phím nhập liệu và phần tử khác; giữ focus sau AJAX/URL navigation khi được kích hoạt từ bàn phím.
- **SEO nested tabs:** `public/js/admin/seo.js` dùng Nav Pills tương tự, mỗi tab có tabpanel/aria ID riêng; có keyboard và active indicator, không thay sửa/publish/import nghiệp vụ.
- **Toast interaction safety:** `public/css/ui-feedback.css` cho phép phần toast body nhận click-through, giữ nút đóng tương tác bình thường. Trước sửa, toast lưu thành công che nút Preview khiến click không gọi API; sau sửa chuỗi Save → Preview → Publish qua Chromium SEO full workflow.
- **Mobile fixed footer:** bổ sung `scroll-padding-bottom` và `scroll-margin-bottom` cho Admin tab và SEO controls. Chromium 390px trước sửa đã chạm nhầm tab Thông báo khi nhấn checkbox SEO (mở notification fullscreen); sau sửa vùng click trúng đúng checkbox/tab.
- **KTMenu/KTDrawer:** Shell đã dùng `data-kt-drawer` + `data-kt-swapper` trong `views/themes/default/header/{content,sidebar}.ejs` và được khởi tạo thông qua UI1 lifecycle. **Chưa viết lại** các plugin này, để tránh listener trùng và thay đổi responsive đang hoạt động. Đã kiểm thử KTDrawer mở/đóng ở mobile và KTMenu runtime trên Chromium fixture. Nghiệm thu private production vẫn là bước sau deploy.
- Giữ `App.infiniteTable`, bộ phân quyền Admin và ngôn ngữ qua `App.t` hiện có; không chạy Full CI.

## Tiêu chí QA

1. Nav chính/subtab đổi đúng `active`, `aria-selected`, `tabindex`, không còn cách tô màu bằng `btn-primary` trong tab navigation.
2. Dùng click và keyboard điều hướng tới `?tab=seo`, browser Back/Forward vẫn đồng nhất, không làm mất quyền/role.
3. SEO tabs keyboard chuyển pane tương ứng; dirty form/Save, Publish, Preview giữ nguyên.
4. Viewport 320/390/1280: nav cuộn ngang ở vùng tab, không tràn toàn trang. vi/en, light/dark và drawer/menu phải kiểm tra bằng Chromium/Work trước khi nghiệm thu production.
5. Các nhóm đã có Nav Tabs / KTDrawer không bị sửa không cần thiết.

## Kiểm thử

- `node --test test/unit/ui2-metronic-nav.test.js` — static contract về lớp Metronic, ARIA và roving keyboard.
- `test/browser/admin-modularization.test.js` — **PASS** grants, lazy Admin, deep links, viewport 320/390/1280, tab keyboard, KTDrawer open/close, KTMenu global, light/dark tokens và toast click-through/close.
- `test/browser/seo-management.test.js` — **PASS** full SEO vi/en × 390/1280, Save/Preview/Publish, quyền reader, import/dirty realtime; MongoDB replica-set fixture tạm trên VPS2.
- Fast CI; Full CI chỉ khi chủ dự án yêu cầu.

## Điều kiện bàn giao

UI2 code chỉ được merge/deploy sau GitHub Fast checks và browser smoke. Không tuyên bố đã hoàn thành nghiệm thu production authenticated nếu không có phiên đăng nhập thật. Phần menu theme/mobile drawer và navigation đa màn hình còn phải đối chiếu bằng Work/Cloud Browser; không cấp quyền Android Agent chỉ để QA.

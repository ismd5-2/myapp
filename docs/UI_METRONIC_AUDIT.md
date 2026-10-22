# UI0 — Kiểm kê UI/JavaScript theo Metronic 8.2.1

> **Trạng thái:** Đã chạy quét tĩnh (22/10/2026, baseline `main@22dc85c9`); chưa nghiệm thu trình duyệt/production. Không thay đổi UI runtime.

## 1. Phạm vi và cách chạy

- Repository: `isbase64/myapp`. Chỉ mã UI **first-party** trong `public/js`, `public/custom`, `public/css`, `views`, UI của `examples/addons`, và `routers/pages.ejs`.
- Loại trừ assets vendor/Metronic đóng gói (`public/plugins`, `public/default`), JS demo trong `public/js/custom`, các bundle, backend addon và Android Native/Android Agent (cần một bộ audit native riêng).
- Thực hiện trên VPS2 `quangit02`, worktree biệt lập; không dùng trạng thái production làm baseline.
- `node scripts/audit-ui-metronic.js`: thống kê dễ đọc; `--json`: xuất inventory; `--write`: tạo `docs/UI0_METRONIC_INVENTORY.json`.
- Dòng đánh dấu là **gợi ý truy vết**, quét theo regex từng dòng; không hiểu đầy đủ AST/EJS, code tạo động, plugin khởi tạo gián tiếp, CSS runtime hay addon cài đặt ngoài repository. Số dòng và số lần khớp **không phải** số lỗi và có thể có false positive.

## 2. Baseline đã đo (cập nhật phạm vi addon UI)

| Nhóm file | Số file |
| --- | ---: |
| App JS (`public/js/*.js`, ngoại trừ vendor/demo) | 59 |
| Admin JS (bao gồm `public/js/admin.js`) | 19 |
| Views EJS/HTML | 58 |
| UI ví dụ addon | 101 |
| CSS first-party | 6 |
| **Tổng** | **243** |

| Dấu hiệu tìm kiếm | File có khớp | Số vị trí khớp | Phân loại |
| --- | ---: | ---: | --- |
| Bảng HTML hoặc bảng dựng DOM | 37 | 59 | Kiểm tra DataTables |
| App.infiniteTable | 27 | 45 | Giữ cơ chế 80% |
| Tab/nav nghi vấn đang dựng tay | 90 | 218 | Ứng viên, cần kiểm tra thủ công |
| Textarea | 31 | 66 | Autosize / editor ngoại lệ |
| Select | 37 | 87 | Select2 khi có ích |
| Trường upload file | 15 | 22 | Dropzone / ngoại lệ cụ thể |
| Maxlength HTML/JS | 45 | 152 | Bootstrap Maxlength |
| Bộ đếm ký tự tùy biến | 1 | 6 | Khả năng hợp nhất |
| Clipboard | 16 | 22 | Adapter / fallback |
| Toast API | 75 | 447 | Thống nhất hiển thị |
| DOM listeners | 152 | 686 | Cleanup AJAX |
| HTML mutation | 12 | 24 | Rà sanitization, không tự coi lỗi |
| CSS !important | 6 | 59 | Rà cascade/responsive |

Không phát hiện lời gọi trực tiếp `DataTable()`, `autosize()`, `select2()`, `flatpickr()`, `Dropzone()` trong phạm vi mã tự viết theo các mẫu đã quét. **Không suy ra plugin chưa được sử dụng ở runtime**: có thể có plugin khai báo bằng data attribute, bộ tải chung, mã minify, hoặc mã đặt ở nơi khác.

Các tài nguyên đóng gói được xác nhận là tồn tại trong repo: `public/plugins/global/plugins.bundle.{js,css}`, `public/plugins/custom/datatables/datatables.bundle.{js,css}`, cùng bundle FullCalendar, thư mục CKEditor, TinyMCE, jKanban, vis-timeline. Sự hiện diện của file không chứng nhận thư viện đã được tải tại trang.

## 3. Phát hiện được đối chiếu thủ công từ mã nguồn

| ID | Tệp và điểm vào | Sự thật đã xác nhận | Đề xuất / Giai đoạn |
| --- | --- | --- | --- |
| UI0-01 | `public/js/admin.js:463–479` | Subtab tạo bằng `button` với `btn-primary/btn-light-primary`, quản lý click riêng | Đổi sang `nav-link`/KTMenu phù hợp, giữ URL và quyền; UI2 |
| UI0-02 | `public/js/admin/seo.js:208–253` | SEO tự dựng tab, tự chuyển `btn-primary`, ẩn/hiện pane | Tab chung với aria/focus/active; UI2 |
| UI0-03 | `public/js/admin.js:141–155` và `public/js/admin/users.js` | Hàm dựng bảng và bảng Users dùng HTML DOM; Users có infinite loading | Adapter DataTables + server-side tương thích; UI3 |
| UI0-04 | `public/js/ui-feedback.js:22–83` | Toast custom trên `app-toast-host`, có timer/MutationObserver/close | So sánh Metronic Toasts, giữ `App.toast` và hành vi modal; UI5 |
| UI0-05 | `public/js/admin/website.js:69–72, 793–804, 1423–1433` | Website có `countCharacters` và `maxLength` tự dựng | Maxlength theo Metronic, xét ngoại lệ dynamic limit; UI4 |
| UI0-06 | `public/js/admin/website.js:798`, `public/js/admin/seo.js:33` | Textarea tạo thủ công, chưa thấy autosize ở các vị trí này | Autosize, giới hạn chiều cao và cleanup; UI4 |
| UI0-07 | `public/js/admin/automation.js:669` | Automation hiện có file input cho import | DropzoneJS với preview/validation và fallback; UI5 |
| UI0-08 | `public/js/admin.js:126–136` | Helper `select()` tạo native select | Chỉ nâng cấp Select2 ở select động/lớn, giữ select nhỏ/native khi tốt hơn; UI4 |
| UI0-09 | `public/js/scripts.js:288–325` | Đã có tái khởi tạo `KTComponents` và cơ chế giới hạn event delegation khi AJAX | Mở rộng lifecycle chung, không init trùng; UI1 |
| UI0-10 | `docs/TABLE_PAGINATION_PHASE2.md` | Phase 2 còn TODO, bảng lớn chưa nghiệm thu toàn hệ thống | Kết hợp UI3 với Issue #104, không đóng sớm |

Các số dòng là dòng baseline; cần đối chiếu lại khi source thay đổi. Những điểm nêu trong bảng là **cơ hội chuẩn hóa**, không mặc định là lỗi chức năng hay lỗi bảo mật.

## 4. Bản đồ nhóm màn hình và nguồn code

| Nhóm | Nguồn đại diện | Mục cần audit bằng browser |
| --- | --- | --- |
| Shell/Navigation | `views/themes/default/container.ejs`, `public/js/scripts.js`, `header/*`, `footer/*` | AJAX init/destroy, menu, mobile nav, back/forward |
| Admin chung | `public/js/admin.js`, `public/js/admin/*.js` | Tabs, quyền, cards, forms, phân trang |
| Website/SEO | `admin/website.js`, `admin/seo.js` | Select, Maxlength, textarea, preview, date |
| Hệ thống nâng cao | `public/js/core-platform.js`, `public/js/admin-*.js` | JSON forms, Clipboard, table, log |
| Người dùng | `views/themes/default/account/*`, `public/js/profile-*.js`, `public/js/api-keys.js` | Copy key, forms, security, bảng |
| Ví/Thương mại | `views/themes/default/wallet/*`, `public/js/wallet.js`, `public/js/shop.js`, `public/js/affiliate.js` | Tables, actions, forms |
| Mobile Web/PWA | `views/themes/default/mobile/*`, `public/js/mobile-*.js` | Width 320/390, footer, drawer, scroll |
| Addons (mẫu) | `examples/addons/*/views`, `examples/addons/*/assets` | Standalone styles, upload, permissions, dynamic scripts |
| Android Native / Agent | `android/*` | **Ngoài phạm vi Metronic HTML**; audit Compose/XML riêng |

## 5. Hạng mục phải kiểm tra thực tế trước khi kết thúc UI0

- [x] Kiểm kê tất cả UI first-party trong phạm vi định nghĩa; xuất manifest có số dòng và bộ test.
- [x] Kiểm tra static nguồn gốc helper, tài nguyên plugin đóng gói và tài liệu navigation/table.
- [x] Định nghĩa mapping component, thứ tự UI0–UI9 và quy tắc ngoại lệ.
- [x] Kiểm tra các plugin globals và bundle Metronic trên Admin có đăng nhập trong fixture VPS2; **version production chưa đối chiếu** (xem [UI0_BROWSER_ACCEPTANCE.md](UI0_BROWSER_ACCEPTANCE.md)).
- [x] Kiểm tra plugin runtime trên public production: jQuery 3.7.1, Bootstrap 5.3.2, Dropzone 5.9.3; còn thiếu exact Metronic/Select2/Autosize/Flatpickr version và auth Admin. Xem [UI0_PRODUCTION_REVIEW.md](UI0_PRODUCTION_REVIEW.md).
- [x] Kiểm kê **18 installed addons production**: version, enabled, health, active digest/ui.js (chỉ đọc).
- [x] Đã review màn hình chính riêng tư và 18 installed addons ở vi/en/light; chưa phải full cross-product hoặc mọi tab con. Xem UI0_ACCEPTANCE_RESULT.md.
- [x] Chụp 9 screenshot public production (/, đăng nhập, đăng ký × 320/390/1280).
- [ ] Private production vi/en, light/dark, keyboard, 320/390/desktop cần thêm bằng chứng.
- [x] Lập [ma trận source→API ứng viên 37 file](UI0_TABLE_API_MATRIX.md) và đối chiếu sâu các API core đã có contract trong mã.
- [ ] Xác nhận runtime phân trang production với >10 dòng cho từng bảng, nhất là Addons installed revisions (Issue #104).
- [ ] Xác nhận Chrome runtime: tab keyboard, focus, scroll vùng độc lập, frontend script cleanup, accessibility.
- [ ] Phân công và kiểm tra ngoại lệ cho mỗi table không chuyển DataTables, select native, upload native.

> UI0 tại PR này là **baseline audit tĩnh + kế hoạch**; nghiệm thu runtime còn mở. Không gọi hoàn tất toàn UI0 trước khi giải quyết các mục còn lại. Không chạy Full CI khi chưa yêu cầu.

## 6. Tiếp tục nghiệm thu production

Xem [UI0_PRODUCTION_CONTINUATION.md](UI0_PRODUCTION_CONTINUATION.md) để đối chiếu phạm vi private/18 addons đã kiểm tra, API và Infinite Scroll 80%, kết quả bàn phím, version bundle và các mục còn thiếu. UI0 vẫn chưa hoàn tất; chưa bắt đầu UI1.

## 7. Kết quả cuối lượt kiểm tra

Xem [UI0_ACCEPTANCE_RESULT.md](UI0_ACCEPTANCE_RESULT.md) và [UI0_COMPONENT_DISPOSITIONS.md](UI0_COMPONENT_DISPOSITIONS.md). Bộ quét bao gồm entry UI khai báo trong addon.json/bundle.json, lưu mọi dòng evidence; 243 file và 234 vị trí component đã phân loại. Full production sign-off vẫn CHƯA ĐẠT với defect/BLOCKED cụ thể, không mở UI1.

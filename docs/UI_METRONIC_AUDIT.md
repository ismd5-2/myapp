# UI0 — Kiểm kê UI/JavaScript theo Metronic 8.2.1

> **Trạng thái hiện hành:** UI0 audit/kiểm kê hoàn tất theo phạm vi điều chỉnh; kiểm thử điện thoại còn lại được bỏ qua theo yêu cầu người dùng. Xem [UI0_CLOSEOUT.md](UI0_CLOSEOUT.md). Findings runtime vẫn mở tại phase xử lý, không chứng nhận full production PASS. Không thay đổi UI runtime.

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

## 5. Kết quả audit và bàn giao khi chốt UI0

- [x] Manifest 243 file first-party UI, gồm mọi entry UI từ addon.json/bundle.json, không cắt dòng evidence.
- [x] Mapping component và 234 vị trí đã phân loại cùng ngoại lệ cụ thể.
- [x] Đối chiếu bundle với first_app.zip, ghi version có chứng cứ và phần provenance chưa xác minh.
- [x] Kiểm kê 18 installed addon và review màn hình chính vi/en/light; phạm vi bằng chứng ghi trong báo cáo.
- [x] Ma trận source/API và các phép đo API, Infinite Scroll mẫu đã lưu.
- [x] Lưu fixture/public evidence riêng, không dùng thay private production.
- [x] Bàn giao lỗi và các phép đo chưa đủ bằng chứng sang UI1–UI9 trong UI0_CLOSEOUT.md.
- [x] Dừng/bỏ phần điện thoại thật còn lại theo yêu cầu người dùng; không ghi thành PASS.

Full private matrix, paging từng bảng, accessibility/cleanup và provenance chưa chứng minh được tiếp tục là acceptance của phase xử lý. UI0 hoàn tất công tác kiểm kê và bàn giao; không đồng nghĩa giao diện hiện tại đã đạt toàn bộ chuẩn hóa.

## 6. Tiếp tục nghiệm thu production

Xem [UI0_PRODUCTION_CONTINUATION.md](UI0_PRODUCTION_CONTINUATION.md) để đối chiếu phạm vi private/18 addons đã kiểm tra, API và Infinite Scroll 80%, kết quả bàn phím, version bundle và các mục còn thiếu. Trạng thái chốt hiện hành xem UI0_CLOSEOUT.md; các báo cáo cũ là bằng chứng lịch sử.

## 7. Kết quả cuối lượt kiểm tra

Xem [UI0_ACCEPTANCE_RESULT.md](UI0_ACCEPTANCE_RESULT.md) và [UI0_COMPONENT_DISPOSITIONS.md](UI0_COMPONENT_DISPOSITIONS.md). Bộ quét bao gồm entry UI khai báo trong addon.json/bundle.json, lưu mọi dòng evidence; 243 file và 234 vị trí component đã phân loại. UI0 audit đã hoàn tất theo UI0_CLOSEOUT.md; full production sign-off và các defect/BLOCKED vẫn theo phase bàn giao.

# UI0 — Nghiệm thu production và Addons thực tế (22/10/2026)

> **Cập nhật phạm vi/chốt UI0:** xem [UI0_CLOSEOUT.md](UI0_CLOSEOUT.md). UI0 audit đã hoàn tất; phần kiểm thử điện thoại còn lại bỏ qua theo yêu cầu người dùng. Nội dung dưới đây giữ kết quả và giới hạn tại thời điểm kiểm tra, không phải trạng thái mở/đóng UI0 hiện hành.

> **Phạm vi và quyền:** kiểm tra chỉ đọc production VPS1 (`interdata.1701093923`, source SHA `a0070cc`) và Chromium từ VPS2 truy cập website công khai. Không tạo phiên đăng nhập production, không thay DB, không sửa addon, không deploy. Các màn hình private **chưa có bằng chứng trực quan production**.

## 1. Giao diện production — Chromium truy cập website công khai

9 phép thử **GET public** tại `https://quangit.pro`: trang chủ `/`, đăng nhập `/auth/login`, đăng ký `/auth/register` ở 320, 390 và 1280 px. Kết quả: **9/9 HTTP 200**, **9/9 không tràn ngang**, không có uncaught pageerror ở lần đo. Chromium fixture không có tài khoản production và không đụng tới API nhạy cảm.

### Ảnh bằng chứng

| Route | Mobile | Desktop |
| --- | --- | --- |
| Trang chủ | [390px](evidence/ui0-production-public/public-_-390.png) | [1280px](evidence/ui0-production-public/public-_-1280.png) |
| Đăng nhập | [390px](evidence/ui0-production-public/public-_auth_login-390.png) | [1280px](evidence/ui0-production-public/public-_auth_login-1280.png) |
| Đăng ký | [390px](evidence/ui0-production-public/public-_auth_register-390.png) | [1280px](evidence/ui0-production-public/public-_auth_register-1280.png) |

Screenshots cũng có bản 320px cho cả ba trang. Ảnh không chứa phiên/cookie/bí mật người dùng.

### Các hạng mục cần ghi nhận

1. **P1 / cần xác minh:** trang đăng ký xuất hiện toast `Không tải được CAPTCHA. Vui lòng thử lại.` trong Chromium headless, ít nhất ở lần chụp desktop và lần kiểm tra lặp lại (trong lúc đó request HTTP không trả 4xx/5xx). Chưa kết luận lỗi người dùng thật hay do browser fixture.
2. **P2 / xác nhận:** `document.title` tại `/auth/register` hiện là `Sigup - IsMD5` (thiếu chữ `n` trong Signup).
3. **P2 / review thiết kế:** trang đăng nhập mobile có khoảng trắng lớn trong card, cần đánh giá lại spacing với mobile footer trong UI7; đây là nhận định trực quan, không phải lỗi chức năng.
4. Trang `/` đang hiển thị public profile (khác shell Admin Metronic); không áp đặt thư viện Metronic vào layout công khai này.
5. Các đường dẫn private `/admin`, `/app`, `/addons` trả **302 tới màn hình đăng nhập** khi không có phiên. Không được đánh dấu các màn hình đó là đã qua browser acceptance trên production.

## 2. Plugin được xác minh trên **production public login/register**

| Thành phần | Kết quả browser runtime | Ghi chú |
| --- | --- | --- |
| jQuery | `3.7.1` | Xác nhận `$.fn.jquery` |
| Bootstrap | `5.3.2` | Xác nhận `bootstrap.Tooltip.VERSION` và CSS bundle |
| Dropzone | `5.9.3` | Xác nhận `Dropzone.version` |
| KTComponents, KTMenu, KTDrawer | Có | Metronic global bundle đang thực thi |
| Select2, Autosize, ClipboardJS | Có hàm toàn cục | JS bundle có sẵn, **chưa xác định chính xác version** |
| Flatpickr | Có hàm toàn cục | `flatpickr.version` không được xuất trong runtime; chưa xác định version |
| DataTables | Không có `$.fn.DataTable` tại login/register | Đây là hành vi lazy-load hợp lý, **không** suy ra thư viện thiếu trên toàn production |
| DataTables bundle trên ổ đĩa | Có `public/plugins/custom/datatables/datatables.bundle.js` | Chưa nghiệm thu plugin trong bảng Admin private |
| Metronic bản đóng gói | JS `KTComponents` + assets từ 07/12/2023 | Đúng họ Metronic, nhưng **chưa xác nhận định danh chính xác v8.2.1 chỉ bằng browser globals**; cần kiểm tra nguồn release/manifest gốc |

## 3. Addons đang cài trên MongoDB production

Truy vấn **read-only** model `Addon`, chỉ lấy `_id`, tên, version, enabled và `health.status`. Kiểm tra hiện có **18 Addons được bật**, **15 healthy / 3 unknown**. Cả 18 manifest có `ui.js` trong active package.

| Installed Addon | Phiên bản | Health |
| --- | --- | --- |
| food-order | 1.10.0 | healthy |
| url-shortener | 1.2.0 | healthy |
| website-monitor | 2.0.0 | healthy |
| developer-toolbox | 2.0.0 | unknown |
| telegram-bot | 1.1.0 | healthy |
| banking | 1.2.0 | unknown |
| personal-profile | 1.0.5 | healthy |
| quick-share | 2.0.0 | healthy |
| domain-network | 2.0.0 | healthy |
| api-tools | 2.0.2 | healthy |
| media-studio | 2.0.0 | healthy |
| website-inspector | 2.0.0 | healthy |
| internet-toolbox | 1.0.0 | unknown |
| file-manager | 1.3.1 | healthy |
| osint | 1.0.0 | healthy |
| personal-notes | 2.4.0 | healthy |
| ai-voice-studio | 1.2.1 | healthy |
| website-crawler | 1.1.0 | healthy |

**Không được tự nâng Addon:** version tại production là độc lập với `examples/addons/**` trong repository. So với lộ trình `docs/TABLE_PAGINATION_PHASE2.md`: Food Order đang 1.10.0 (source đề xuất 1.11.0), Banking đang 1.2.0 (source đề xuất 1.3.0), Telegram Bot đang 1.1.0 (source đề xuất tới 1.4.0), OSINT đang 1.0.0 (source đề xuất 1.1.0). Không có cơ sở để đánh dấu API/cursor của các gói mới đã áp dụng production. QR Studio không xuất hiện trong 18 installed packages.

Đã kiểm tra `ui.js` trong **active digest folder** của cả 18 packages, không dùng file nguồn trong `examples/` để giả định version đang hoạt động. Một số addon `ui.js` chỉ là wrapper và renderer nằm ở assets/EJS nên kiểm kê tiếp các file trong active package ở bước browser acceptance.

## 4. Đối chiếu bảng ↔ API

Chi tiết tất cả 37 tệp ứng viên: [UI0_TABLE_API_MATRIX.md](UI0_TABLE_API_MATRIX.md).

- Core Admin đã có các hợp đồng ở code: Users `page/limit=10`; Analytics Visitors `page/limit=25`; Website Configs `limit/cursor`; System Cron + Runs `limit/cursor`; Outbox `limit/cursor`; Addon Manager `limit/cursor`; Webhook Deliveries `paged/limit/cursor`.
- `SEO` dùng `GET /api/admin/seo` để nhận bản nháp cùng danh sách trang và xử lý local; đây là **điểm cần UI3 rà soát** nếu số trang lớn.
- Phân biệt server-side cursor, offset paging, local reveal và table layout tĩnh; token regex trong source không đủ để chứng minh server paging.
- Installed Addon Banking/Telegram/OSINT có version thấp hơn source paging được ghi trong runbook; xem các dòng này là **chưa đạt production acceptance**.

## 5. Các điều kiện còn thiếu trước khi công bố UI0 hoàn tất

- [x] Public production responsive screenshots (9 case) và console/overflow snapshot.
- [x] Runtime plugin globals trên production public login/register, version cụ thể jQuery/Bootstrap/Dropzone.
- [x] Liệt kê package/digest/UI wrapper version **đang cài** và health (read-only), không thay đổi dữ liệu.
- [x] Tạo ma trận source file → API candidate, có danh sách known backend contracts.
- [ ] **Admin authenticated visual QA** trên production: nav, Website, SEO, database, Docker, CI, Wallet, Users, Automation; vi/en light/dark 320/390/1280.
- [ ] **Addon pages authenticated QA** cho 18 gói thực, bao gồm trang quản trị, bảng có >10 record và upload.
- [ ] Exact Metronic 8.2.1 release metadata; Select2/Autosize/Flatpickr/Clipboard version nếu cần báo cáo SBOM chính xác.
- [ ] Verify trực tiếp pagination/cursor/filter/response shape bằng authorized read-only API hoặc fixture browser với dữ liệu >10, kiểm tra retry, concurrent writes, socket, accessibility.
- [ ] Screenshot diff/QA focus, keyboard, modal, dropdown & mobile footer trên private production.

**Kết luận:** đã hoàn tất static + public-production smoke + installed addon inventory. Phần UI0 bao gồm private production browser acceptance vẫn **chưa được nghiệm thu**. Không chạy Full CI, không merge/deploy khi các phần còn thiếu chưa hoàn thành.

# UI0 — tiếp tục nghiệm thu production

> **Cập nhật phạm vi/chốt UI0:** xem [UI0_CLOSEOUT.md](UI0_CLOSEOUT.md). UI0 audit đã hoàn tất; phần kiểm thử điện thoại còn lại bỏ qua theo yêu cầu người dùng. Nội dung dưới đây giữ kết quả và giới hạn tại thời điểm kiểm tra, không phải trạng thái mở/đóng UI0 hiện hành.

Ngày ghi nhận: 2026-10-23 (Asia/Ho_Chi_Minh). PR #157, nhánh `docs/ui0-metronic-audit-20261022`.
**Trạng thái: UI0 chưa hoàn tất; chưa bắt đầu UI1.**

## Phạm vi và bằng chứng đã có

Kiểm tra chỉ đọc production qua Cloud Browser; không lưu cấu hình, không tạo/xóa dữ liệu, không chạy scan/job, không gửi email. Chỉ chuyển ngôn ngữ và kiểm tra điều hướng theo phạm vi được yêu cầu.

Báo cáo chi tiết các màn hình đã mở và các phát hiện:
https://github.com/isbase64/myapp/pull/157#issuecomment-6347802740

- Đã mở 8 nhóm Admin, 21 mục core, 17 mục System, 6 mục Website và các mục cấu hình Website nêu trong báo cáo.
- Đã mở màn hình chính của cả 18 addon cài đặt ở vi/light và en/light. Đây không phải chứng nhận mọi chức năng con hoặc thao tác ghi của addon.
- Addons API: trang đầu 10, cursor tiếp theo 8, tổng 18 duy nhất, không trùng, cursor cuối null.
- Analytics visitors API: 25 + 10 trên tổng 35, không trùng; tìm kiếm không khớp trả 0. Không lưu dữ liệu visitor cá nhân trong báo cáo.
- Infinite Scroll danh sách addon: tại viewport thực đo 1363×936, 78.43% và 79.62% còn 10 mục; qua khoảng 80.21% tăng thành 18. Không suy rộng kết quả này cho mọi bảng.
- Production runtime được thấy là core 1.63.2 / SHA tiền tố 5bfa3715d50; đây là deployment khác commit tài liệu PR. Các phát hiện production không quy là regression do PR #157.

## Bổ sung ở lượt tiếp tục

### Bàn phím trên Admin

Tại `/admin?tab=analytics`, vi/light, chiều rộng thực đo 1363:

1. Nhấn ArrowRight khi focus nút Thống kê: focus và tab đang chọn không đổi.
2. Nhấn Tab: focus sang Người dùng.
3. Nhấn Enter trên Người dùng: sau khi render xong, URL thành `/admin?tab=users`, aria-selected chuyển sang Người dùng và xuất hiện tiêu đề Danh sách người dùng.
4. DOM có `role="tablist"`, nhưng 8 nút con không có `role="tab"` và không có tabindex điều phối focus. Đây là thiếu sót của mẫu tab/accessibility, chuyển UI2 xử lý; Tab/Enter cơ bản hoạt động, chưa đạt đầy đủ keyboard tab pattern.
5. Nhấn Enter trên link Sáng / Tối / Hệ Thống: menu vẫn không hiển thị, `data-bs-theme=light`. Không ép DOM hoặc thay storage để giả lập dark. Dark mode còn bị chặn bởi menu.

### Đối chiếu bundle nguồn

Trên đúng worktree PR trước lượt cập nhật tài liệu:
- `public/plugins/global/plugins.bundle.js`: header xác nhận jQuery 3.7.1, Flatpickr 4.6.13, Tempus Dominus 6.7.16, FormValidation 2.4.0.
- Có mã Select2 và Autosize, nhưng chưa tìm được marker exact version đáng tin cậy. Không gán version từ suy đoán.
- `public/js/scripts.bundle.js` không có header xác nhận exact Metronic 8.2.1. Mục tiêu roadmap 8.2.1 không phải bằng chứng version artifact đang chạy.
- Các version đọc từ file nguồn không thay thế xác nhận artifact production tải cùng nội dung.

## Phát hiện còn mở

| Mục | Trạng thái / hướng xử lý |
| --- | --- |
| Theme menu | Click trước đó và Enter ở lượt này không mở menu; dark chưa nghiệm thu. Chẩn đoán navigation/lifecycle trong UI1–UI2. |
| OSINT | Có 5 tab nhưng vùng nội dung trống sau khi chờ tải ở vi/en; chưa chạy scan. |
| AI Voice Studio | Báo voice service unavailable, danh sách voice loading và generate disabled; chưa tạo job. |
| Backups / Outbox | Chỉ thấy một phần shell; Backups từng có 503 khi tải module. Không đánh dấu PASS đầy đủ. |
| i18n addon | Food Order và Personal Profile còn nhãn chức năng tiếng Việt khi lang=en; phân biệt với tên/mô tả dữ liệu do người dùng cấu hình. |
| 502 tạm thời | Một số addon tải được sau một lần reload; ghi nhận độ ổn định, không suy ra lỗi thường trực. |
| Health warning | Cảnh báo ngưỡng 90% trong khi giá trị cùng thông báo là 85.8% tại thời điểm quan sát; cần xác minh phép đo/ngưỡng. |

## Điều kiện còn thiếu trước khi đóng UI0

- [ ] Ma trận private vi/en × light/dark × đúng 320/390/1280px. Cloud Browser API đang cung cấp không có lệnh đặt viewport; 1363/500 quan sát được không được ghi thành 1280/390/320.
- [ ] Phân trang >10 dòng cho từng bảng, đặc biệt installed revisions theo Issue #104. Không tạo dữ liệu production để đạt số dòng.
- [ ] Keyboard/focus đầy đủ, scroll độc lập và kiểm tra cleanup sau navigation; kiểm tra bàn phím ở trên mới là một phần.
- [ ] Exact Metronic/Select2/Autosize version và đối chiếu artifact production.
- [ ] Phân loại ngoại lệ cho từng native select/upload và bảng không chuyển DataTables.
- [ ] Xác minh các màn hình chưa render đầy đủ và hoàn thiện bằng chứng trực quan còn thiếu.

UI1 chỉ bắt đầu sau khi UI0 đủ điều kiện theo yêu cầu của người dùng. Không đổi Draft để kích hoạt CI, không dispatch workflow có deployment, không chạy Full CI. Fast CI trước lượt này tại commit 45cd907: 33/33 PASS, 0 fail/skip. Fast CI cho commit tài liệu mới sẽ được ghi trong PR sau khi chạy; GitHub CI skipped do Draft không tính là PASS.


## Cập nhật sau lượt này

[UI0_ACCEPTANCE_RESULT.md](UI0_ACCEPTANCE_RESULT.md) thay thế các nhận định chưa rõ: Backups hiện render bảng 4 bản; Outbox API trả 0 và thiếu empty-state; OSINT có App undefined. Kiểm kê mới 243 file và quyết định component theo từng vị trí nằm trong UI0_COMPONENT_DISPOSITIONS.md.

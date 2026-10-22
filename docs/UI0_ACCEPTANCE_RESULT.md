# UI0 — kết quả kiểm tra và bàn giao

> **Cập nhật phạm vi/chốt UI0:** xem [UI0_CLOSEOUT.md](UI0_CLOSEOUT.md). UI0 audit đã hoàn tất; phần kiểm thử điện thoại còn lại bỏ qua theo yêu cầu người dùng. Nội dung dưới đây giữ kết quả và giới hạn tại thời điểm kiểm tra, không phải trạng thái mở/đóng UI0 hiện hành.

Ngày: 23/10/2026 (+07). Repository isbase64/myapp, PR #157.

**Kết luận nghiệm thu production: CHƯA ĐẠT / còn mục bị chặn.** Báo cáo và kiểm kê đã được bổ sung đầy đủ hơn trong lượt này; không gọi các phép thử chưa thực hiện là PASS. UI1 chưa bắt đầu, PR giữ Draft, không merge/deploy. Phạm vi vẫn chỉ đọc production, Fast CI; không Full CI.

## 1. Khép thiếu sót của bộ quét UI0

Baseline 185 file trước đây bỏ qua 57 entry `examples/addons/*/ui.js` và `examples/addons/_shared/osint-ui.js`. Bộ quét nay bao gồm các entry này, vẫn loại backend server/host/services/models và vendor. Không giới hạn 8 dòng evidence nữa; lưu mọi dòng khớp theo feature.

- Manifest mới: **243 file first-party UI**, gồm 101 addon, 59 app JS, 19 Admin, 58 view, 6 CSS.
- Bổ sung kiểm thử đối chiếu **mọi entry UI trong addon.json**, có resolve `bundle.json` (OSINT dùng shared UI), và kiểm tra evidence không bị cắt sau dòng thứ 8.
- Đây là sửa công cụ audit, không thay mã frontend/runtime hoặc gói addon trên production.
- [Quyết định component](UI0_COMPONENT_DISPOSITIONS.md): **234 vị trí** table/textarea/select/fileInput có phase, lý do và kiểm tra tương ứng. Có 59 table, 66 textarea, 87 select, 22 fileInput theo vị trí nguồn.
- Ngoại lệ cụ thể: email presentation; textarea tạm clipboard; code editor có cuộn; enum native ngắn; xử lý file cục bộ; import một tài liệu; ảnh đơn ưu tiên KTImageInput; querySelector input không tính là widget mới.
- Những bảng/helper/danh sách động còn lại là ứng viên chuyển đổi, không cấp ngoại lệ chung. Quyết định từ mã nguồn không thay thế browser acceptance của từng widget.

## 2. Đối chiếu first_app.zip

Đã đọc bản đính kèm trực tiếp; 1.026 entries. Các digest dưới đây khớp byte-for-byte với worktree PR:

| Artifact trong first_app và repository | SHA-256 |
| --- | --- |
| public/js/scripts.bundle.js | f48afa75e12e3986951a918ecc883b37a01cd7f626d8cbd08abf1bf18b4f1de2 |
| public/plugins/global/plugins.bundle.js | 3d73e464d1317239c1fd0a1ca0a373a3490fb1871ee9aa0248980177abfd7e70 |
| public/default/js/scripts.bundle.js | fef66ae29d01d323fa9ca2f9b71b640b93fe92b967d0b7792ca64bfd07510c62 |
| public/default/plugins/global/plugins.bundle.js | a57fe8bf04b3ddee0986979600a46cc9f476523a9ae709dd801fb28ae5be6393 |

Bundle chính có header Flatpickr **4.6.13**; bộ legacy public/default có Flatpickr **4.6.9**, không trộn hai bộ. Bundle chính có header jQuery 3.7.1, Tempus Dominus 6.7.16, FormValidation 2.4.0.

Archive package.json là version ứng dụng 0.0.1, không phải chứng nhận Metronic. Không có provenance/version marker đủ chứng minh exact Metronic 8.2.1, Select2 hoặc Autosize. Digest xác nhận nguồn archive↔repository, **không** tự chứng minh artifact production có cùng byte. Giữ mục version production UNVERIFIED.

## 3. Bằng chứng production bổ sung

Cloud Browser, phiên Admin hiện có, vi/light, viewport thực đo 1363×936. Không chạy thao tác vận hành.

| Phép kiểm | Kết quả và giới hạn |
| --- | --- |
| Backups sau tải trang mới | **PASS render mẫu**: có bảng 4 bản sao, header 4 cột và Disaster Recovery. Gỡ nhận định hiện tại chỉ có shell; lỗi 503 ở lượt cũ vẫn là lịch sử quan sát. Không backup/restore/drill/save. |
| Outbox | API GET /api/admin/outbox?limit=10 trả items=0, nextCursor=null. UI chỉ có heading/mô tả; xác định là **thiếu empty-state**, không còn kết luận chung renderer/API hỏng. Không đọc/gửi/xóa thư. |
| OSINT | Sherlock và SpiderFoot đều không có form; vùng data-osint rỗng. Console của /api/addons/osint/ui.js ghi **ReferenceError: App is not defined**, tại tr → init. Đây là lỗi khởi tạo frontend thực tế trong gói đang chạy; không quy cho commit audit hoặc tự cho rằng source sample mới cũng lỗi. |
| Theme sau hard reload | Click menu Sáng/Tối/Hệ Thống vẫn không hiện lựa chọn; light giữ nguyên. Trước đó Enter cũng không mở. **FAIL thao tác mở menu; dark matrix BLOCKED**. Không ép DOM/storage. |
| Keyboard Admin | Tab và Enter chuyển Thống kê → Người dùng thành công; ArrowRight không chuyển. tablist có 8 button thiếu role=tab và tabindex điều phối. **Thiếu keyboard/ARIA tab pattern**. |
| Lifecycle mẫu | 5 vòng Users ↔ Analytics: chart node 0 ở Users, 1 ở Analytics; scripts ổn định 25 sau lazy module đầu; tablist 1. **PASS tính ổn định DOM ở mẫu này**, không chứng nhận listener/heap leak hoặc tiêu chí 20 lượt của UI1. Đọc số dòng bảng ngay khi heading xuất hiện quá sớm, không dùng mẫu đó chứng nhận dữ liệu/paging. |

Các lỗi extension chrome-extension://... không dùng làm bằng chứng lỗi app.

## 4. Những bằng chứng trước đó vẫn có hiệu lực trong phạm vi đã ghi

Xem [báo cáo nối tiếp](UI0_PRODUCTION_CONTINUATION.md) và [comment production chi tiết](https://github.com/isbase64/myapp/pull/157#issuecomment-6347802740):

- Admin: 8 nhóm, 21 core entry, 17 System entry, 6 Website entry và các panel nêu trong báo cáo.
- Màn hình chính cả **18 installed addons** ở vi/light và en/light; không phải mọi chức năng con hoặc thao tác ghi.
- Addons API cursor: **10 + 8**, 18 duy nhất, không trùng, cursor cuối null.
- Analytics visitors API: **25 + 10**, tổng 35 tại thời điểm đo; không trùng; filter không khớp trả 0.
- Addon Manager tự nạp **10 → 18** khi qua **80.21%**; tại 79.62% vẫn 10, cùng viewport. Chỉ chứng nhận mẫu danh sách này.
- Fixture riêng 5 case và public screenshots 9 case là bằng chứng riêng, không thay private production acceptance.

## 5. Disposition phát hiện và phép thử còn thiếu

| ID | Kết luận UI0 | Phase xử lý / điều kiện đóng |
| --- | --- | --- |
| UI0-R01 | FAIL theme menu, dark bị chặn | UI1–UI2: init/navigation menu; sau sửa thử dark thật qua UI. |
| UI0-R02 | FAIL OSINT init App undefined | UI1/UI7: đối chiếu thứ tự bootstrap của installed package; render tab/form, không chạy scan để chứng minh init. |
| UI0-R03 | FAIL empty-state Outbox | UI6: khi API items=[] phải có thông báo, loading/error phân biệt rõ. |
| UI0-R04 | FAIL keyboard/ARIA Admin tab | UI2: role/tabindex, Arrow/Home/End, focus, deep link. |
| UI0-R05 | FAIL nhãn chức năng vi trong en ở Food Order/Profile | UI7: i18n chức năng, không nhầm với tên/mô tả người dùng cấu hình. |
| UI0-R06 | Provider unavailable ở AI Voice Studio | UI7/provider owner: kiểm trạng thái voices và feedback lỗi; chưa tạo TTS job. |
| UI0-R07 | Cảnh báo Health không khớp ngưỡng tại thời điểm đo | UI6: đối chiếu metric/threshold; chưa gán nguyên nhân. |
| UI0-R08 | BLOCKED private exact viewport 320/390/1280 × vi/en × light/dark | API Cloud Browser hiện không hỗ trợ đặt viewport; mẫu 1363/500 không tính thay. Cần browser có viewport control được hỗ trợ hoặc đo thủ công đúng kích thước. |
| UI0-R09 | NOT TESTED >10 từng bảng/installed addon revision | UI3/#104: dùng fixture có dữ liệu và xác nhận đúng installed package; không tạo dữ liệu production. Bảng ít/trống chỉ kiểm empty-state được. |
| UI0-R10 | UNVERIFIED exact vendor versions/prod byte identity | Cần provenance Metronic và version metadata hoặc source mapping đáng tin cậy; không sửa nhãn để đạt. |
| UI0-R11 | PARTIAL cleanup/a11y/scroll độc lập | UI1–UI3: DOM mẫu đã kiểm; listener/heap, focus và từng vùng cuộn chưa đủ chứng cứ. |

Đây là kết quả kiểm tra với lỗi và giới hạn cụ thể, không phải danh sách TODO được giả định đã đạt. UI0 chưa đủ full production sign-off theo phạm vi người dùng yêu cầu; không tự mở UI1 bằng cách bỏ các gate trên.

## 6. Kiểm thử

Kiểm thử bộ quét sau sửa: **5/5 PASS**. Fast CI cho commit cuối được ghi riêng trong PR với exact SHA sau khi hoàn tất commit. Không chạy Full CI, không thay production, không thay Draft, không merge/deploy.


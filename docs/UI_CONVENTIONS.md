# Quy ước thao tác giao diện

## Quy chuẩn Metronic 8.2.1 (2026-10-22)

Tất cả UI first-party phải ưu tiên element/plugin được **Metronic v8.2.1** tích hợp hoặc tùy biến thay vì dựng component Bootstrap đơn điệu. Không sử dụng `btn-primary/btn-light-primary` như giao diện chuyển tab; ưu tiên Metronic Nav Tabs/Pills (`nav-link`), KTMenu, KTDrawer. Data table dùng DataTables custom Metronic và bảo toàn infinite scroll 80% theo từng bảng (một nguồn phân trang). Textarea: Autosize; giới hạn ký tự: Bootstrap Maxlength; toast: Metronic-styled Toasts qua `App.toast`; key/token copy: Clipboard; date/time: Flatpickr/Tempus Dominus; upload: DropzoneJS khi phù hợp. Xem [mapping](UI_COMPONENT_MAPPING.md), [audit](UI_METRONIC_AUDIT.md) và [roadmap UI0–UI9](UI_STANDARDIZATION_ROADMAP.md).

Giữ nguyên quy định về bảo mật, i18n vi/en, AJAX navigation, lifecycle/cleanup và các ngoại lệ có lý do (ví dụ bảng layout cố định, select ít mục). Kiểm tra asset/version runtime trước khi tích hợp; Full CI chỉ theo yêu cầu.

Áp dụng cho toàn bộ giao diện runtime dùng Metronic/Bootstrap và cho các màn hình viết mới.

## Nhóm thao tác

- Một thao tác chính có thể giữ nút riêng.
- Hai thao tác liên quan trực tiếp như **Lưu / Hủy** có thể để cạnh nhau.
- Từ ba thao tác trở lên trên cùng một tài nguyên, đặc biệt **Sửa / Xóa / Chia sẻ / Tải xuống / Di chuyển / Bật tắt**, phải ưu tiên menu thả xuống.
- Dùng helper toàn cục `App.actionMenu(items, options)` thay vì tự tạo nhiều nút rời.
- Nút và menu thao tác dùng kích thước `btn-sm`, tận dụng class Bootstrap/Metronic hiện có.
- Hành động nguy hiểm nằm cuối menu, ngăn bằng divider và dùng `text-danger`.

Ví dụ:

```js
const menu = App.actionMenu(
  [
    { label: "Sửa", action: edit },
    { label: "Tải xuống", href: downloadUrl, download: true },
    { divider: true },
    { label: "Xóa", danger: true, action: remove }
  ],
  { label: "Thao tác" }
);
```

## Hộp thoại và thông báo kết quả

- Thay hộp thoại JS mặc định bằng SweetAlert2 có sẵn trong Metronic: dùng `await App.alert(message)`, `await App.confirm(message)`, `await App.prompt(message, initialValue)`.
- `App.confirm` trả boolean; `App.prompt` trả chuỗi (kể cả chuỗi rỗng) hoặc `null` khi Hủy/Escape. Chỉ gọi API sau khi xác nhận; không ghi đè `window.confirm/prompt` bằng hàm async.
- Tất cả kết quả thành công/lỗi dùng **toast nổi**: `App.toast(message, isError)`. Không dùng label/banner alert kết quả trong trang/form, không cuộn trang để xem thông báo. Quy tắc toast này thay quy tắc cũ đặt alert ngay phía trên nút.
- `App.actionNotice(anchor, message, isError)` vẫn tương thích và hiển thị toast; `App.clearActionNotice(anchor)` đóng toast của thao tác đó. Màn hình mới ưu tiên `App.toast`.
- Toast dùng text thuần, có nút đóng, tự ẩn sau 5 giây (thành công) hoặc 10 giây (lỗi), tạm dừng khi rê chuột/focus. Toast hiển thị cả khi đang mở modal/dialog, không lấy focus và không đổi vị trí cuộn.
- Trạng thái lâu dài, dữ liệu kết quả, mã khôi phục 2FA, hướng dẫn và thông tin cần thao tác vẫn nằm trong giao diện; chúng không phải thông báo kết quả tạm thời.

```js
if (!(await App.confirm("Xóa mục này?"))) return;
try {
  await remove();
  App.toast("Đã xóa.");
} catch (error) {
  App.toast(error.message, true);
}
```

## Bảng dữ liệu và tải thêm — chuẩn bắt buộc

- Mặc định Infinite Scroll + Lazy Loading + AJAX/server-side pagination: tải thêm khi cuộn tới 80% chiều dài của TỪNG BẢNG, không dùng 80% của toàn trang.
- Dùng App.infiniteTable({ target: tbody, hasMore, loadMore }) cho API page/cursor, kích thước lô ưu tiên 10 dòng. Phải gọi destroy() trong cleanup khi chuyển màn hình.
- Helper hỗ trợ IntersectionObserver và fallback scroll, cuộn window hoặc vùng cuộn nội bộ, chặn request đồng thời, spinner Metronic và lỗi mạng có nút Thử lại (vi/en), không tự retry vô hạn.
- Bộ lọc, tìm kiếm, sắp xếp và refresh phải reset trang/cursor và body, loại response đã cũ theo generation/request-id. Chỉ tăng page/cursor KHI request thành công để không bị mất trang khi retry.
- Table ít dòng chưa có API vẫn được helper chung chia đợt hiện 10 dòng trong DOM; đó KHÔNG PHẢI lazy fetch hay virtual scrolling. Khi dữ liệu lớn phải ưu tiên API server-side. Virtual scrolling chỉ áp dụng sau khi kiểm tra chiều cao dòng, focus, form/action và trợ năng.
- Ngoại lệ bảng chuyên dụng có thể dùng data-infinite-table="off" khi có lý do rõ ràng.
- Kiểm thử: mobile/desktop, vùng scroll độc lập, API lỗi rồi retry, cuộn liên tục, lọc/tìm kiếm, rời trang, i18n và quyền API. Không chạy Full CI khi chưa có yêu cầu.

## Ngoại lệ hợp lý

Thanh định dạng văn bản, breadcrumb, tab điều hướng, bộ lọc và các nút điều khiển media có thể giữ nhiều nút khi mỗi nút là một điều khiển trực tiếp chứ không phải menu thao tác của một tài nguyên.


## Ngôn ngữ

- Admin → Ngôn ngữ: nhập mã hai chữ cái, tên hiển thị và bản dịch bằng các ô nhập. Tìm kiếm nội dung/khóa, lọc ô chưa nhập, chọn văn bản tham khảo và phân trang 25 bản dịch. Nút Sao chép lấy các giá trị từ ngôn ngữ khác. Khóa chỉ đọc; ô trống dùng bản dịch gốc dự phòng. Client và server kiểm tra biến mẫu trước khi lưu; các trang lọc/phân trang vẫn giữ bản nháp trong bộ nhớ.
- Không xóa ngôn ngữ mặc định hoặc ngôn ngữ cuối cùng; đổi mặc định tại Website trước khi xóa.
- Bộ chọn nằm ở footer, kể cả footer tùy chỉnh và màn hình xác thực; lựa chọn dùng cookie `lang` chung.

Admin → Ngôn ngữ: **Thêm key bản dịch** mở form key và textarea cho từng ngôn ngữ. Key đã tạo giữ tên cố định, bản dịch sửa qua trình sửa ngôn ngữ. Key mới có thể là `system` dù có nhóm `system.*`; lưu riêng để không ghi đè nhóm. Key trùng hoặc biến mẫu không thống nhất bị từ chối trước khi ghi.

## Trung tâm thông báo

- Toàn bộ dòng thông báo là một nút, hỗ trợ bàn phím. Bấm để đánh dấu đã đọc; chỉ chuyển tới liên kết nội bộ sau khi lưu thành công. Không có các nút Đánh dấu đã đọc/Mở liên kết riêng trên từng dòng.
- Thông báo do tài khoản gửi dùng avatar/tên người gửi; thiếu avatar dùng chữ cái đầu. Thông báo tự động hoặc thông báo cũ chưa lưu người gửi dùng logo/tên website.
- Hiển thị thời gian tương đối, tooltip chứa thời gian đầy đủ. Dấu chấm và nền nhấn biểu thị chưa đọc; số lượng cập nhật ngay sau thao tác.

- Yêu cầu phê duyệt đăng nhập: theo yêu cầu chủ repository, giữ Chấp nhận / Từ chối / Chi tiết ngay trên thông báo; các nút là phần tử cạnh dòng thông báo. Chi tiết mở trang riêng của chủ tài khoản, thông báo không chứa IP hay thiết bị.

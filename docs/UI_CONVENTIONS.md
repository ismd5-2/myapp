# Quy ước thao tác giao diện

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
- UI3: **màn hình mới** ưu tiên `App.ui.remoteTable({ target: tbody, mode: "cursor" | "page", fetchPage, append, owner? })` với API phân trang server, 10 dòng/lô và ngưỡng 80%. Helper này sử dụng duy nhất `App.infiniteTable` để theo dõi cuộn; quản lý page/cursor, generation, AbortController, retry và destroy khi rời trang. `App.infiniteTable({ target, hasMore, loadMore })` trực tiếp vẫn hỗ trợ các module cũ đang ổn định, chuyển đổi dần theo Issue #104.
- Metronic DataTables chỉ bật **theo nhu cầu** bằng `App.ui.staticDataTable(table, options)` cho bảng tĩnh nhỏ; loader chỉ nạp bundle khi sử dụng. Không gắn DataTables lên bảng có `data-app-infinite-remote` và không dùng hai pagination owners trên cùng bảng. Nếu cần DataTables trên API lớn, trước tiên phải thiết kế một owner server-side thống nhất, không vừa dùng `App.infiniteTable` vừa DataTables paging.
- Phải gọi `destroy()` khi đổi trang hoặc đăng ký qua `owner.onCleanup`. Khi đổi search/sort/filter gọi `reload(query)`; request cũ bị abort và bỏ qua qua generation, cursor/page chỉ tăng sau append thành công. Với DataTables tĩnh phải gọi `destroy()` khi rời màn hình.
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

## Clipboard dùng chung — UI5-1

Dùng `App.copyText(valueOrProvider, { sensitive, signal, isActive })` thay cho gọi Clipboard API rải rác. Với khóa bí mật, đặt `sensitive: true`; hàm lấy giá trị hiện tại sau xác nhận, không đưa khóa vào nội dung hộp thoại. Component khai báo dùng `data-ui-copy` trong `data-ui-copy-scope`, mount/unmount theo App.ui. Xem [UI5_CLIPBOARD.md](UI5_CLIPBOARD.md).

## Upload, ảnh và editor — UI5

Dùng `App.media.upload` với Dropzone chọn nhiều file và transport `App.request` hiện hành; không để Dropzone tự gửi request bỏ qua CSRF/recent-auth. Bắt buộc destroy owner khi rời trang. Ảnh dùng `[data-ui-image]` / KTImageInput, có xem trước và Lưu/Hủy; chỉ ghi sau thao tác rõ ràng. Văn bản định dạng dùng `textarea[data-ui-rich-editor]` / Quill; editor mã HTML/JS/CSS/EJS giữ nguyên để không mất nguồn. vi/en, sáng/tối, 320/390/1280, fallback và cleanup theo [UI5_MEDIA.md](UI5_MEDIA.md).

## Admin — UI6

Admin dùng boundary `[data-admin-root]` / `ui-admin.js` để áp dụng và dọn component cho form động; không tự gửi API khi khởi tạo/đồng bộ model. Dùng `[data-ui-native]` cho widget đặc thù; không biến editor JSON/HTML/JS/EJSON thành rich text hoặc tự suy luận mask tiền/điện thoại. Pane ẩn dùng `data-ui-inactive` + unmount; mở lại gọi `App.adminUI.refresh(pane)`. Ngày giờ giữ giá trị lịch cục bộ; controller chuyển UTC theo `data-ui-date` khi cần. Các tab dài cuộn trong vùng nav và có keyboard/ARIA. Chi tiết, ngoại lệ, ma trận và phạm vi: [UI6_ADMIN_ADOPTION.md](UI6_ADMIN_ADOPTION.md).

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

## Bảng dữ liệu và tải thêm

- Table dữ liệu hiển thị tối đa **10 dòng ở lần đầu**.
- Không dùng nút **Xem thêm / Load more** cho table. Khi người dùng cuộn xuống khoảng **70% chiều dài trang**, tự nạp thêm 10 dòng và append vào `tbody`.
- Table có API phân trang/cursor phải dùng `App.infiniteTable({ target, hasMore, loadMore })` để chỉ gọi API khi cần; mỗi request ưu tiên `limit=10`.
- Table nhỏ chưa có API phân trang được helper toàn cục chia thành từng cụm 10 dòng ở phía client. Có thể đặt `data-infinite-table="off"` cho table đặc biệt không được áp dụng quy tắc này.
- Loader dùng spinner Bootstrap/Metronic ở cuối table, không tạo thêm nút thao tác và không reload trang.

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

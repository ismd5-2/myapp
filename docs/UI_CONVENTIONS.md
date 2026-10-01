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

## Thông báo kết quả

- Thông báo thành công/lỗi phải xuất hiện **ngay phía trên nút Lưu/nút vừa nhấn**, thành **dòng riêng chiếm toàn bộ chiều rộng**, kể cả trong flex/grid. Không để thông báo nằm ngang cạnh nút.
- Nếu render lại giao diện sau thao tác, gắn thông báo vào nút mới tương ứng và giữ nó trong vùng đang xem; không bắt người dùng kéo lên đầu trang để xem kết quả.
- Không đưa kết quả CRUD lên đầu trang nếu người dùng vừa thao tác ở giữa/cuối trang.
- Dùng `App.actionNotice(anchor, message, isError)`; helper tự chèn alert ngay trước `anchor`.
- Dùng `App.clearActionNotice(anchor)` khi cần xóa thông báo cũ.
- Alert toàn trang chỉ dành cho lỗi tải trang, lỗi khởi tạo hoặc trạng thái ảnh hưởng toàn màn hình.

Ví dụ:

```js
try {
  await save();
  App.actionNotice(actions, "Đã lưu.");
} catch (error) {
  App.actionNotice(actions, error.message, true);
}
```

## Ngoại lệ hợp lý

Thanh định dạng văn bản, phân trang, breadcrumb, tab điều hướng, bộ lọc và các nút điều khiển media có thể giữ nhiều nút khi mỗi nút là một điều khiển trực tiếp chứ không phải menu thao tác của một tài nguyên.

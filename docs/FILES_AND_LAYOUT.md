# Upload / Quản lý file, Moderator và trình sửa giao diện

## Cấp quyền

Admin → Người dùng → sửa tài khoản → chọn `moderator`.
Moderator đứng giữa User và Admin về quyền sử dụng addon. Role này không được vào API/Dashboard quản trị, đổi role, cài addon hay sửa giao diện.

Admin → Addon → Quyền sử dụng:

- User và Moderator: cả hai role được dùng, Admin luôn được dùng.
- Chỉ Moderator: Moderator và Admin được dùng.
- Chỉ Admin: chỉ Admin được dùng.

Quyền gói khai báo trong `addon.json.access` là mức tối thiểu. Admin có thể giới hạn chặt hơn nhưng không hạ dưới mức này. Cài cập nhật hoặc rollback không xóa lựa chọn quyền của Admin. Quyền được kiểm tra ở danh sách, menu, trang, JavaScript addon và API; tắt addon sẽ chặn truy cập. Gói cũ không có cấu hình mới vẫn giữ quyền theo manifest.

## Cài addon Upload / Quản lý file

1. Admin → Addon → Tải tiện ích: Upload / Quản lý file.
2. Chọn ZIP vừa tải, kiểm tra và xác nhận nguồn mã tin cậy, cài đặt.
3. Bật addon, chọn quyền sử dụng.
4. Người dùng mở Tiện ích → Upload / Quản lý file.

Chức năng: tải nhiều file lần lượt, danh sách phân trang, tìm trong thư mục hiện tại, tạo thư mục, đổi tên, di chuyển file, tải xuống, chia sẻ công khai và xóa có xác nhận.

- Mỗi tài khoản có kho riêng, kể cả Admin không được dùng API này để đọc kho của người khác.
- Tối đa 10 MiB/file, 100 MiB/tài khoản, 200 file và thư mục, 8 tầng thư mục.
- Chỉ đổi tên/di chuyển/xóa thư mục rỗng; di chuyển các file ra trước nếu cần.
- Không ghi đè khi trùng tên. Không nhận tên chứa dấu phân cách đường dẫn hoặc ký tự điều khiển.
- File lưu trong collection `managedfiles` của MongoDB, không ghi vào thư mục static. Vì vậy cần sao lưu MongoDB để sao lưu cả file.
- Tải xuống luôn là attachment/octet-stream, không thực thi HTML/SVG trong cùng origin.
- Mỗi file hoặc thư mục có thể tạo một link public dạng `/share/files/<custom-slug>`. Custom URL tự chuẩn hóa chữ có dấu/khoảng trắng, phải duy nhất trong File Manager và có thể đặt mật khẩu bcrypt riêng.
- Chia sẻ thư mục là động: trang public liệt kê toàn bộ file/thư mục con hiện có, kể cả nhiều tầng; file được thêm sau khi chia sẻ sẽ xuất hiện, còn file bị di chuyển ra khỏi thư mục sẽ không còn tải qua link đó.
- Link public chỉ lưu tham chiếu tới `ManagedFile`, không nhân đôi byte file. Khi tải, host kiểm tra lại owner + phạm vi thư mục rồi mới trả attachment; người nhận không cần đăng nhập. Xóa file/thư mục gốc sẽ xóa share trực tiếp của tài nguyên đó.
- Tắt/gỡ mặc định giữ nguyên dữ liệu; cài lại sẽ thấy file cũ. Gỡ với “Xóa cả dữ liệu” xóa kho file của addon. Bản sao lưu vòng đời addon chỉ chứa metadata/AddonData, **không chứa binary managedfiles**; dùng Admin → Sao lưu trước khi xóa dữ liệu.
- Hạn mức được kiểm tra trong cùng DB lease với thao tác ghi, tránh upload đồng thời vượt quota. File nhị phân không đi qua JSON body parser; proxy cần cho phép body 10 MiB (mẫu nginx hiện có 32 MiB).

## Sửa giao diện

Admin → Giao diện có ba vùng `Header`, `Footer`, `Trang chủ`.

- Bật “Dùng nội dung tùy chỉnh” cho vùng cần thay.
- Sửa HTML trong ô nguồn. Hỗ trợ các thẻ nội dung, bảng, ảnh, link, class Bootstrap được cho phép và style cơ bản (màu hex, cỡ chữ, khoảng cách, căn chữ).
- Biến: `{{siteName}}`, `{{siteDescription}}`, `{{year}}`; giá trị được escape rồi lọc HTML lại.
- Script, iframe, form, EJS, JavaScript URL, event handler và thuộc tính điều khiển ứng dụng không được phép.
- Dùng ảnh nội bộ như `/uploads/site/...` để tuân theo CSP hiện tại. Kho file riêng không phải kho ảnh công khai.
- Lưu nháp chưa thay đổi website. Xem trước hiển thị các vùng đã bật trong iframe không được chạy script, có chế độ rộng 390px; vùng tắt được ghi chú dùng mặc định.
- Xuất bản lưu nháp hiện tại rồi áp dụng. Nếu một phiên khác sửa trong lúc này, API trả 409 thay vì ghi đè.
- Giữ 10 phiên bản xuất bản trước. Khôi phục chỉ thay bản nháp; xem trước rồi xuất bản để áp dụng.
- “Dùng lại mặc định” tắt ba vùng ở bản nháp; xuất bản để trở về giao diện gốc.
- Header tùy chỉnh giữ menu tài khoản. Admin và các trang xác thực luôn dùng template gốc, giúp quản trị viên sửa hoặc khôi phục khi bố cục không như ý.
- Toàn bộ nháp/lịch sử/bản xuất bản nằm trong MongoDB (`sitelayouts`), không sửa template EJS trên đĩa và không mất khi deploy. Tải lại trang sau khi xuất bản để header/footer mới xuất hiện ở các tab đang mở.

## Bảo trì

- Router: `examples/addons/file-manager/routers/index.js` trong ZIP, nạp bởi `services/addons/native.js`; layout dùng `routers/siteLayout.js`.
- Logic: `examples/addons/file-manager/services/files.js`, `services/siteLayout.js`.
- Quyền addon: `services/addons/manager.js#allowed`.
- Giao diện: `examples/addons/file-manager/assets/file-manager.js`, `public/js/layout-editor.js`.
- Kiểm thử: `test/unit/files-layout-roles.test.js`, `test/helpers/files-layout-regressions.js` chạy trong integration fixture MongoDB dùng riêng.
- Nhật ký kiểm toán: `file.upload`, `file.update`, `file.delete`, `file.folder`, `file.share`, `file.unshare`, `addon.access`, `layout.save`, `layout.publish`, `layout.restore`. Không log nội dung file hoặc HTML vào audit.

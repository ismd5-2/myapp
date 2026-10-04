# Upload / Quản lý file, Moderator và trình sửa giao diện

## Cấp quyền

Admin → Người dùng → sửa tài khoản → chọn `moderator`.
Moderator đứng giữa User và Admin về quyền sử dụng addon. Từ core 1.19.0, Admin có thể cấp grant quản trị riêng cho User/Moderator; role tự nó không cấp quyền quản trị. Chỉ Admin được đổi role/grant.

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

Admin → Website → Giao diện mở Studio 1.19.0: HTML đầy đủ, CSS/JS/head, thiết kế, menu, tài nguyên và trang riêng. Hỗ trợ sửa trực quan, khối mẫu, responsive preview, nhập/xuất JSON và lịch sử không cắt 10 phiên bản. Luôn **lưu nháp → xem trước → xuất bản**; phục hồi phiên bản chỉ đổi bản nháp.

Admin có toàn quyền mã phía client. Có thể giao `layout.read`, `layout.write`, `layout.code` theo công việc; người chỉ sửa nội dung an toàn vẫn dùng bộ lọc cũ. Trang quản trị/xác thực giữ template gốc. Nháp/bản xuất bản/lịch sử nằm trong MongoDB, tài nguyên Studio nằm trong volume `public/uploads/site` và công khai.

Hướng dẫn chi tiết và ma trận quyền: [CORE_STUDIO.md](CORE_STUDIO.md). Yêu cầu hạ tầng, sao lưu và khóa: [DEPLOYMENT.md](../DEPLOYMENT.md).

## Bảo trì

- Router: `examples/addons/file-manager/routers/index.js` trong ZIP, nạp bởi `services/addons/native.js`; layout dùng `routers/siteLayout.js`.
- Logic: `examples/addons/file-manager/services/files.js`, `services/siteLayout.js`.
- Quyền addon: `services/addons/manager.js#allowed`.
- Giao diện: `examples/addons/file-manager/assets/file-manager.js`, `public/js/layout-editor.js`.
- Kiểm thử: `test/unit/files-layout-roles.test.js`, `test/helpers/files-layout-regressions.js` chạy trong integration fixture MongoDB dùng riêng.
- Nhật ký kiểm toán: `file.upload`, `file.update`, `file.delete`, `file.folder`, `file.share`, `file.unshare`, `addon.access`, `layout.save`, `layout.publish`, `layout.restore`. Không log nội dung file hoặc HTML vào audit.

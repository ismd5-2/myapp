# Table record editors — QUANGIT 1.64.2

Only an explicit Edit action for a record in a Table opens an editor modal. Profile, security and notification preferences, language management, Website Studio, general SEO, code editing, addon presentation/settings/limits, card lists and creation forms use their original page layout. SEO page-table records and automation script-table records retain a focused editor modal.

The shared controller requires `App.editors.open(content, { record: true, title, onClose })` for table-record editing. Call it from the record action after loading that record; page initialization and successful creation must not open a modal. The original nodes, listeners, scoped plugin controls and focus restoration remain owned by their page. Close/cancel handlers still belong to the record controller; closing a modal does not roll back a submitted write.

Legacy `data-edit-modal` attributes do not automatically wrap a form. Calls without `record: true` leave the editor in place; legacy `attach()` controllers remain usable as inline controls. This restores installed addon editors without changing packages, data versions or stored data. Future table editors opt in explicitly. Authentication/recent-auth/CSRF, Admin content policy, direct protected-document access, revisions, audit and backups remain enforced by their existing services.

Validate the twelve vi/en × light/dark ×320/390/1280 layouts, direct workspace/form access, legacy addon compatibility, and real Table record open/save/close. Use exact-head related/Fast CI, normal merge/deploy, runtime identity/readiness and provider verification. No addon replacement, migration, Nginx change or Full CI dispatch is required.

## Tiếng Việt

Chỉ thao tác **Chỉnh sửa bản ghi trong Table** mở editor modal. Hồ sơ, bảo mật, thông báo, Ngôn ngữ, Website Studio, SEO tổng thể, mã nguồn, cấu hình/giới hạn addon, danh sách dạng thẻ và biểu mẫu tạo mới hiển thị trực tiếp trong trang như trước. Bản ghi trang SEO và workflow được chọn từ Table dùng modal riêng.

Module mở modal bằng `App.editors.open(content, { record: true, ... })` sau khi nạp bản ghi. Không tự bọc workspace/form bằng thuộc tính `data-edit-modal`; các addon đã cài dùng API cũ hiển thị editor tại vị trí cũ. Đóng/Hủy, trạng thái nháp, plugin và focus do controller hiện có quản lý. Bỏ lớp modal không làm thay đổi hạn mức Admin hoặc quyền sửa bảng hệ thống. Xác thực, phiên bản, sao lưu và audit tiếp tục áp dụng.

Triển khai như bản vá giao diện thông thường; giữ recovery point và image cũ. Không thay gói addon, schema hay Nginx; không tự chạy Full CI.

# S6 — Gói kịch bản / Script packages

## Tiếng Việt

Admin → Android Agent → Kịch bản tự động hóa. Chọn kịch bản đã lưu, không còn nháp.

- Xuất gói .aapkg tải đúng revision đang chọn. Định dạng JSON version1 gồm manifest, workflow S2 chuẩn hóa và SHA-256 nội dung workflow. SHA-256 kiểm tra tính toàn vẹn, không phải chữ ký xác nhận tác giả.
- Nhập .aapkg qua ô chọn file, đặt ID mới rồi xác nhận lại phiên. Bản sao luôn tắt, revision1; trùng ID bị từ chối, không âm thầm ghi đè. JSON/YAML/JavaScript cũ vẫn dùng được.
- Thư viện gói → Đăng gói lấy snapshot revision kịch bản đang chọn. Gói độc lập với những chỉnh sửa sau này của kịch bản nguồn.
- Menu gói: Tải phiên bản; Nhập thành kịch bản mới. Chủ gói có thêm Thêm phiên bản từ kịch bản đang chọn; Chia sẻ/thu hồi; Xóa ở cuối.
- Chia sẻ bằng ID tài khoản chính xác (xem thông tin tài khoản ở màn quản lý người dùng nếu có quyền). Tài khoản nhận cần android.read. Danh sách rỗng thu hồi toàn bộ. Người nhận không xem được danh sách người được chia sẻ và không thể sửa gói.
- Thêm phiên bản giữ 20 bản gần nhất; nhập revision cũ không còn lưu sẽ báo lỗi. Hai thao tác đồng thời dùng CAS revision/accessRevision, bản cũ bị từ chối; tải lại rồi xem xét thay đổi.
- Xác thực gần đây, android.write và CSRF cho mọi thay đổi. Hủy hộp thoại không gửi thay đổi. Nhập bản sao cần android.write và vẫn phải bật riêng mới được chạy.
- Không chuyển thiết bị, lịch, phiên đăng nhập, khóa webhook hoặc quyền trong gói. Gói chứa mã nguồn nên người nhận có thể lưu bản sao; thu hồi chặn truy cập tiếp theo, không xóa bản đã tải. Quyền gói không thay đổi mô hình catalog S3 vốn dành cho quản trị viên có android.read/write.

Bảng thư viện: API cursor10, tự tải ở 80%, shared Socket.IO chỉ báo metadata thay đổi cho chủ/người nhận, không polling. Rời tab hủy listener/pager. Dữ liệu người dùng hiển thị dạng text. Gói tối đa256KiB, workflow vẫn được kiểm tra bởi validator S2; metadata giới hạn mô tả500 ký tự và10 tag ASCII. Tối đa50 gói/chủ,20 người nhận/gói. Đây là giới hạn lưu trữ/thao tác UI, không quyết định thời gian chạy của S7.

## English

Use Admin → Android Agent → Automation Scripts. Select a saved script without unsaved edits. Export .aapkg downloads the selected script revision. Upload .aapkg, choose a new script ID and complete recent authentication to create a disabled revision1 copy. Existing IDs are rejected rather than overwritten. SHA-256 covers the normalized workflow; it is integrity checking, not publisher authentication.

The package library stores independent immutable workflow snapshots. Publish from the selected script; use the action menu to download a particular retained package revision or import it as a new disabled script. Owners may publish a new revision from the current script selection, share/revoke exact recipient account IDs, or delete. Recipients need android.read, cannot modify the package or enumerate its other recipients, and need android.write to import a script. Revocation blocks future access but cannot erase already downloaded copies. Package permissions do not alter the existing administrator-wide S3 script catalog.

Mutations require recent authentication, android.write, CSRF and revision/accessRevision CAS. Cancel performs no mutation. Concurrent stale updates fail; refresh and review before retrying. New package copies inherit no enabled state, devices, sessions, triggers, webhook keys or grants. The latest20 package revisions are retained. Library rows use cursor10 at80%, owner/recipient Socket.IO metadata invalidation and cleanup on exit, without browser polling.

Payload limits: package256KiB, description500 characters,10 ASCII tags,50 packages per owner,20 recipients per package. The S2 validator remains authoritative. S7 continuous execution is separate from these storage/UI bounds.

## Verification and operations

Unit tests cover normalized round-trip, malformed data, oversized input, tampered workflow hashes and unknown fields. Disposable Mongo/HTTP tests cover authenticated revision export/import, disabled copies, ownership, sharing/revocation, CAS, CSRF, read-only recipients and pagination. Real Chromium exercises library rendering, publish cancellation/confirmation and existing S3–S5 regressions across vi/en, light/dark and390/1280.

No new port/environment/key/service. AndroidAutomationPackage has owner/recipient cursor indexes; indexes are additive. Data contains source supplied by its owner; preserve existing Mongo backups/access controls. Rollback server code through the standard pipeline; older versions ignore this collection. No APK changes or Full CI in S6. Exact-head CI and production/runtime evidence belongs to the release PR.

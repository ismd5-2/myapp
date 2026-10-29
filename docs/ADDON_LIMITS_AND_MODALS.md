## Update 1.64.2

Settings, profile forms, addon/card editors and workspaces are inline again. Only Table-record editors explicitly opt into a modal with `record: true`. Legacy attributes/calls remain inline; no addon package replacement is required. This supersedes the general modal behavior described for 1.64 below. See [TABLE_RECORD_EDITORS.md](TABLE_RECORD_EDITORS.md).

## Update 1.64.1

Code Editor is inline again; all other QUANGIT editors retain modals. Full Admin editor content limits and protected-document editing are described in [ADMIN_EDITOR_POLICY.md](ADMIN_EDITOR_POLICY.md).

# QUANGIT 1.64 — Addon limits, File Manager and modal editors

Scope: QUANGIT web/core and bundled addons. Leader Scanner and Android application source/builds are excluded. Existing authentication, owner isolation and draft → preview → publish workflows remain authoritative.

## Tiếng Việt

### File Manager

- DropzoneJS dùng asset Metronic đã đóng gói, chọn/kéo thả nhiều file, tiến độ từng file, Hủy và Tải lên / thử lại. Hàng đợi gửi tuần tự; file đã thành công được bỏ khỏi hàng đợi, file lỗi giữ lại. Mã upload riêng theo tài khoản tránh tạo bản trùng nếu mất phản hồi sau khi server đã lưu.
- Admin mặc định không bị quota dung lượng từng file, tổng dung lượng, số file/thư mục hoặc thời gian request của addon. Đây là quota ứng dụng; dung lượng đĩa/MongoDB, kết nối nhàn rỗi và hạ tầng phía trước vẫn là giới hạn vận hành thực tế.
- Người dùng thường mặc định 10 MiB/file, 100 MiB/tài khoản, 200 file/thư mục. Hạn mức áp dụng ở server, kể cả request chunked và khi nhiều request cạnh tranh. Chủ sở hữu lấy từ phiên xác thực.
- File mới stream vào GridFS, vượt được giới hạn một document MongoDB 16 MiB. Không gom toàn bộ file vào RAM. File cũ dạng Buffer vẫn tải được. Tải riêng tư/công khai dùng cùng cơ chế streaming và giữ kiểm tra chủ sở hữu, phạm vi thư mục, mật khẩu, hạn chia sẻ và attachment/sandbox.
- Upload và xóa file phối hợp lease của chủ tài khoản và background writer để backup không chụp dở. Upload bị hủy được dọn; tham chiếu dọn file mồ côi còn lại được xử lý định kỳ. Danh sách tải 10 mục/lượt tại 80% vùng cuộn, có trạng thái lỗi/thử lại và cleanup khi rời trang.

### Chỉnh hạn mức

Vào **Admin → Tiện ích**, mở **Giới hạn tiện ích** trong menu của addon. **Giới hạn mặc định chung** áp dụng cho addon đã có và addon cài sau; **Cấu hình addon chưa cài** lưu chính sách theo mã addon trước khi cài. Chỉ tài khoản có vai trò Admin được xem/sửa chính sách này; lưu cần xác thực trong 5 phút gần nhất, CSRF hợp lệ và audit intent.

Hai nhóm: **Người dùng thường** (gồm moderator) và **Admin**. Ô trống kế thừa; `0` bỏ quota tương ứng; số nguyên không âm tới `Number.MAX_SAFE_INTEGER` được chấp nhận, không có trần nghiệp vụ tùy tiện. Thứ tự: mặc định engine → `manifest.limits`/mặc định Admin → chính sách chung → chính sách riêng của addon. Xóa giá trị ghi đè bằng cách để trống rồi Lưu. Xung đột phiên bản trả 409, không ghi đè âm thầm.

Ví dụ tăng file của người dùng thường lên 160 MiB: đặt `fileMaxBytes = 167772160`, `uploadBytes` ít nhất bằng giá trị này, `storageMaxBytes` đủ cho dung lượng hiện có cộng file mới, và `fileMaxItems` đủ chỗ. Khi tăng số ghi chú/link, kiểm tra thêm `storageBytes`, `storageKeys`, `bodyBytes` và `responseBytes`. Admin File Manager không cần nhập các giá trị này để có mặc định không quota.

Chính sách lưu riêng trong `addonlimitpolicies`, không bị gói ZIP hoặc việc gỡ/cài lại ghi đè. Socket chỉ phát id/revision; trình duyệt lấy lại giới hạn của chính tài khoản, không nhận chính sách của nhóm khác. File Manager đồng bộ quota bằng kết nối `App.socket`; các client SDK cập nhật ràng buộc đang hiển thị. Request đang chạy giữ snapshot quota lúc bắt đầu.

Các nhóm hạn mức engine gồm upload/JSON/response, runtime, bộ nhớ worker, đồng thời, số host/network call, kho JSON, rate limit, cron và background job. Tùy chế độ worker/process/native, một số trường không được engine đó sử dụng. Giới hạn riêng như số ghi chú/link, file QR, chia sẻ, crawler, formatter, kết quả web/mạng và xử lý file trình duyệt được khai báo trong manifest của các gói đã nâng cấp. **Khóa tự thêm chỉ có tác dụng khi addon đọc khóa đó qua SDK**; hệ thống không tự viết lại mã của addon bên thứ ba. Quyền mạng, chống SSRF, loại file, đường dẫn, mật khẩu và bất biến nghiệp vụ không bị biến thành quota có thể tắt.

### Modal toàn QUANGIT

Helper `App.editors` dùng Bootstrap/Metronic và giữ nguyên node DOM, listener, selector theo chủ sở hữu. Các luồng sửa người dùng, cấu hình, cron, retention, role/feature, credential, API key, webhook, dữ liệu, sản phẩm, affiliate, ngôn ngữ, hồ sơ/cài đặt tài khoản và addon dùng modal. Layout Studio, SEO Studio và trình sửa workflow mở cả workspace trong modal để giữ các nút lưu nháp/xem trước/xuất bản cùng nhau. Các thao tác tìm kiếm, chạy tác vụ, thanh toán, xác nhận nguy hiểm và đăng nhập giữ luồng thao tác tương ứng.

Đóng modal không hoàn tác request đã gửi. Biểu mẫu giữ nháp hoặc reset theo controller hiện có; thay đổi bố cục/SEO vẫn phải Lưu nháp → Xem trước → Xuất bản. Helper cleanup khi rời trang hoặc thay owner, không để backdrop hay listener cũ. Chuỗi mới có vi/en, light/dark và bố cục 320/390/1280.

### Nâng cấp và khôi phục

Core 1.64.0; File Manager 1.4.0; Personal Notes 2.5.0; URL Shortener 1.3.0. Ba gói này có dataVersion 2, đọc được dữ liệu version 1. Gói cũ không đọc đầy đủ GridFS hoặc có thể cắt index theo quota cũ; rollback code-only về dataVersion 1 bị chặn. Giữ backup MongoDB + runtime/addon files và image trước phát hành; nếu phải quay về core/gói cũ, phục hồi cả điểm backup phù hợp, hoặc sửa tiếp trên version 2. Backup tạo trước phát hành không chứa dữ liệu phát sinh sau nó.

Cấu hình proxy và quy trình vận hành ở [DEPLOYMENT.md](../DEPLOYMENT.md). Bộ kiểm thử gồm policy/SDK, upload/download 160 MiB với SHA-256, quota/cách ly/retry/hủy/CSRF/CAS/legacy và Chromium vi/en × light/dark × 320/390/1280. Chứng cứ exact-head CI, PR, release SHA và production được ghi trong lần phát hành; không tự chạy Full CI.

## English

Dropzone uses the packaged Metronic assets. The controller owns authenticated raw XHR streaming, per-file progress, cancellation and explicit retry. Completed files leave the queue; an owner-bound upload ID makes a retry after a lost response idempotent. Admin File Manager defaults disable application file-size, total-storage, item-count and request-runtime quotas. Standard defaults remain 10 MiB/file, 100 MiB/account and 200 items. Server checks cover known-length and chunked requests and serialize owner writes. GridFS stores new large files in chunks; legacy Buffer files remain readable. Hardware/storage capacity and idle/proxy limits still apply.

Admin → Addons exposes a policy modal per installed addon, global defaults for current/future packages and configuration by an uninstalled addon ID. Full Admin role, recent authentication, CSRF, audit intent and revision CAS protect writes. Blank means inherit; zero disables a quota; other values must be safe nonnegative integers. Resolution is engine defaults → manifest defaults (including Admin defaults) → global role policy → addon role policy. Policy records survive package replacement and uninstall/reinstall. Notifications carry only ID/revision; clients retrieve their own effective values. In-flight requests retain their initial budget.

Engine controls apply where supported by the execution mode. Feature-specific limits are declared by upgraded bundled packages. A custom key requires addon SDK consumption; arbitrary third-party constants cannot be rewritten automatically. Permission, SSRF, path, MIME/password and business-integrity validation remain independent. JSON owner storage still uses MongoDB documents and has its physical BSON limit; use File Manager/GridFS for large binary objects. Raising one feature quota may require adjusting its request, response and storage budgets as well.

Record/settings editors across QUANGIT use `App.editors`, retaining real nodes, scoped selectors, existing listeners, draft behavior and backend authorization. Layout/SEO/workflow workspaces open as a unit so their save/preview/publish controls remain together. Search, execution, payment and authentication actions keep their existing interaction flows. Closing a modal does not undo a submitted write. Modal/plugin ownership is cleaned up on navigation or owner replacement.

File Manager, Notes and URL Shortener use dataVersion 2 with legacy read compatibility. Older packages may fail to read GridFS or truncate indexes, so rollback to version 1 is refused. Keep a complete pre-release Mongo/runtime backup plus the previous image; recovery to old code requires its matching data point. See DEPLOYMENT for the exact rollout. Tests cover real 160 MiB streaming/hash integrity, owner isolation, both role quotas, chunked overflow, retry, cancellation, CSRF/CAS/legacy reads and a twelve-case browser matrix. Exact-head CI and production receipts belong to the release; Full CI is not implied.

## Addon author contract

```json
{
  "core": ">=1.64.0 <2.0.0",
  "limits": [{ "key": "maxReports", "unit": "count", "default": 100, "adminDefault": 0 }]
}
```

Keys must be unique safe identifiers; default/adminDefault are nonnegative safe integers. Units: `bytes`, `MiB`, `ms`, `count`, `seconds`; `label` is optional. Zero means unlimited. Do not apply quotas while reading/truncating previously stored indexes: enforce them when adding data.

```js
// Native: values are resolved for the current authenticated request, including hot policy updates.
const cap = host.limits.upper("maxReports", 100); // zero -> Infinity
if (await Reports.countDocuments({ owner: req.user._id }) >= cap) throw quotaError;
const bytes = host.limits.upper("uploadBytes", 32 * 1024 * 1024);
// Supply the effective bound to a streaming/raw parser; check every chunk for custom streams.

// Worker: a request-local immutable snapshot, also available before entry loading.
const cap = api.limits.upper("maxReports", 100);
const raw = api.limits.get("maxReports", 100); // preserves zero
// Process-native factories use host.limits.get/upper with the same request-local snapshot.

// Authenticated addon pages receive their own effective policy, never another role's overrides.
const cap = App.addonLimit(root, "maxReports", 100); // zero -> Infinity
```

Native background work must load the current owner and pass it explicitly to `host.limits.get/upper/values`; do not capture a previous request's role. Explicit stream lease guards are necessary for incoming stream callbacks: event emitters need not preserve the original asynchronous owner context. Register durable writes with the background writer before entering the backup gate. Package policy does not grant undeclared SDK permissions.

`GET /api/addons/:id/limits` returns the caller's effective values after addon/role/commerce checks. Full-policy GET/PUT is `/api/admin/addons/limit-policies/:id`, including `*`. PUT contains `{ revision, standard: {}, admin: {} }`; omission of a previously overridden key removes that override. Clients using `data-addon-limit-key`, optional `data-addon-limit-attribute="maxlength"` and numeric scale can update constraints through the shared socket sync. Never use `Infinity` directly in HTML integer attributes.

For editors, call `App.editors.open(existingNode, { title, onClose })` for an existing edit action; use `App.editors.attach(node, { title })` for a persistent settings editor and retain its destroy function. First-party settings forms can opt in with `data-edit-modal="translation.key"`. Keep one owner, preserve recent-auth/CSRF/error behavior and do not substitute a modal close for a successful save.

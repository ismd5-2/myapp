# Bộ quản lý addon — API v1

## Sử dụng

1. Mở **Admin → Addon**. Có thể tải gói mẫu **Ghi chú cá nhân** hoặc **Rút gọn link**, hoặc chọn ZIP tự phát triển (tối đa 2 MiB).
2. Xem tên, phiên bản, quyền và SHA-256; xác nhận tin cậy tác giả rồi cài. Kiểm tra ZIP không thực thi mã; bước cài/bật mới chạy kiểm tra module.
3. Addon mới mặc định **tắt** ở cấp hệ thống. Chỉnh cấu hình và bật, sau đó user mở từ menu tài khoản → **Tiện ích**. Tiện ích đã mở được ghim vào menu con để truy cập nhanh; mỗi user có thể bật/tắt mục này tại **Quản lý tiện ích** mà không thay đổi trạng thái hệ thống của Admin.
4. ZIP phiên bản cao hơn cập nhật addon cùng ID. Hệ thống lưu snapshot dữ liệu/cấu hình và giữ trạng thái bật/tắt hiện tại. Nếu kiểm tra module thất bại, phiên bản đang dùng không thay đổi.
5. **Quay lại bản trước** khôi phục mã/cấu hình, không ghi đè dữ liệu hiện tại. Trước khi quay lại cũng tạo snapshot. Giữ tối đa 5 mục lịch sử trên Dashboard.
6. Tắt trước khi gỡ. Gỡ mặc định giữ dữ liệu để cài lại; muốn xóa phải tick xóa dữ liệu và nhập chính xác ID. Bản sao lưu được tạo trước khi xóa và có liên kết tải trong kết quả.

## Cấu trúc ZIP

Các file nằm ngay gốc ZIP, không bọc trong một thư mục khác:

```
addon.json
server.js
ui.js
```

Ví dụ đầy đủ nằm ở `examples/addons/personal-notes/` và `examples/addons/url-shortener/`. Nút tải mẫu dựng ZIP trực tiếp từ các file đã commit. Không cài npm package hay chạy install script từ ZIP. Module có thể dùng module Node và thư viện lõi đã có; các thay đổi dependency phải qua quy trình review/deploy của app.

`addon.json`:

```json
{
  "apiVersion": 1,
  "id": "personal-notes",
  "name": "Ghi chú cá nhân",
  "version": "2.2.0",
  "core": ">=1.2.3 <2.0.0",
  "description": "Nhiều ghi chú, tối đa 10 ảnh, mật khẩu, link chia sẻ có mật khẩu và quyền chỉnh sửa.",
  "entry": "server.js",
  "ui": "ui.js",
  "access": "user",
  "permissions": ["storage:own", "storage:large", "public:share"],
  "settings": [{"key":"heading","label":"Tiêu đề","type":"string","default":"Ghi chú của tôi"}]
}
```

- ID: chữ thường/số/gạch ngang, 3–50 ký tự, bắt đầu bằng chữ; dùng như namespace dữ liệu và đường dẫn.
- `version`: semver; cập nhật phải lớn hơn phiên bản đang cài. `core`: semver range tương thích phiên bản app.
- `access`: `user` (mọi tài khoản đang đăng nhập) hoặc `admin`.
- Settings: tối đa 20 trường string/number/boolean. Không dùng để lưu bí mật: hiện cấu hình không có loại secret được mã hóa.
- ZIP từ chối path traversal, symlink, file trùng không phân biệt hoa thường, file ngoài đuôi cho phép, hơn 100 entry, hơn 1 MiB/file hoặc tổng giải nén hơn 4 MiB.

## Backend SDK

Module CommonJS export `handle(request, api)`. Host cung cấp `request.body`, `request.settings`, `request.lang`, `request.user = {id, role}`; không chuyển cookie/JWT. Response mặc định tối đa 128 KiB; addon có `storage:large` được tối đa 2 MiB. API gọi qua `POST /api/addons/:id/run`, luôn có auth, CSRF và rate limit.

| Quyền | SDK | Ràng buộc của host |
| --- | --- | --- |
| `storage:own` | `api.data.get/set/remove/list` | Owner lấy từ phiên đăng nhập, không từ body; mặc định 100 key/64 KiB mỗi owner |
| `storage:large` | Mở rộng quota của `storage:own` | Chỉ hợp lệ khi khai báo cùng `storage:own`; tăng quota lên 6 MiB/owner cho addon có dữ liệu lớn như ảnh |
| `storage:shared` | `api.shared.get/set` | Chỉ tài khoản admin được gọi |
| `notifications:own` | `api.notify(title, message)` | Chỉ gửi tới tài khoản hiện tại; dùng hệ thống thông báo có sẵn |
| `public:share` | `api.publicShare.set(slug, key, data, options)` / `remove(slug, key)` | Tạo snapshot công khai; host quản lý mật khẩu bcrypt, slug 3–64 ký tự và owner + resource key. `options` hỗ trợ `passwordMode/password/allowEdit`; route public chỉ ghi khi core + addon chủ động cho phép |
| Không cần quyền | `api.log(message)` | Log có addon ID, độ dài giới hạn |

Mỗi lần chạy có worker riêng, tối đa 5 giây, heap giới hạn, 30 host calls; giới hạn số worker đồng thời. Lỗi ghi vào Nhật ký hệ thống với `addon` và `version`. Các thay đổi vòng đời ghi Audit Log. Storage dùng revision CAS tránh ghi đè đồng thời. Lease trong Mongo chặn hai thao tác cùng addon đồng thời; client có thể thử lại khi nhận 409/429.

## Personal Notes v2

Addon mẫu `personal-notes` phiên bản 2.2.0 hỗ trợ tối đa 40 ghi chú mỗi tài khoản, sửa/xóa, khóa ghi chú bằng mật khẩu, link chia sẻ tùy chỉnh và tối đa 10 ảnh mỗi ghi chú. Ảnh JPEG/PNG/WebP tối đa 10 MB/ảnh ở phía người dùng được resize/nén trong trình duyệt trước khi gửi; mỗi ảnh sau nén bị giới hạn để tổng request/response nằm trong quota an toàn.

Ghi chú có mật khẩu dùng `scrypt` để dẫn xuất khóa và AES-256-GCM để mã hóa nội dung + toàn bộ ảnh trước khi lưu trong `AddonData`. Tiêu đề và metadata (thời gian, số ảnh, trạng thái khóa, slug chia sẻ) vẫn để plaintext để hiển thị danh sách. Dữ liệu của v1 (`note`) và trường ảnh đơn của v2.0 vẫn được đọc/migrate tương thích.

Khi user bật chia sẻ, addon tạo snapshot trong `AddonPublicShare`. URL mới có dạng `/share/notes/<slug-tu-chon>`; URL cũ `/share/personal-notes/<slug>` redirect sang URL mới. Link có thể đặt mật khẩu riêng (bcrypt ở host). Chủ note có thể bật quyền chỉnh sửa công khai cho note không khóa nội bộ; người nhận sửa tiêu đề/nội dung/ảnh và thay đổi được đồng bộ về note gốc. Note khóa nội bộ không cho bật public edit để không phá lớp mã hóa AES. Trang chia sẻ có nút tải xuống: note chỉ có chữ tải TXT UTF-8, note có ảnh tạo PDF phía trình duyệt bằng canvas để giữ được Unicode và ảnh.

Nếu đổi slug, link cũ bị xóa; nếu cập nhật ghi chú đang chia sẻ, snapshot công khai tự đồng bộ; nếu tắt chia sẻ hoặc xóa ghi chú thì link bị xóa. Khi addon bị tắt/gỡ nhưng giữ dữ liệu, link trả 404 và snapshot được giữ để phục hồi khi cài lại; gỡ kèm xóa dữ liệu sẽ xóa link vĩnh viễn.

Route chạy addon giữ giới hạn 64 KiB mặc định; addon khai báo `storage:large` được phép request và response tối đa 2 MiB để phục vụ gallery ảnh. Quyền này không làm thay đổi quota/request của addon khác.

## URL Shortener v1

Addon mẫu `url-shortener` tạo tối đa 100 link rút gọn mỗi tài khoản. User nhập URL đích http/https, custom slug và mật khẩu tùy chọn. Link công khai có dạng `/share/url/<custom-link>`. Nếu có mật khẩu, trang yêu cầu mở khóa trước; sau đó luôn hiển thị rõ URL đích, đếm ngược 5 giây rồi chuyển hướng, đồng thời có nút **Chuyển hướng ngay**. Xóa link trong tiện ích sẽ xóa luôn public share tương ứng.

## QR Studio 1.0

Tiện ích tích hợp `qr-studio` cung cấp QR động theo mô hình GET-QR nhưng dùng giao diện Metronic của ứng dụng. Mặc định QR dùng URL `/share/qr/<publicId>`; user có thể đặt custom URL dễ nhớ như `/share/qr/menu-quan-quang`. Public ID tự sinh vẫn tiếp tục hoạt động để tương thích QR cũ, còn nội dung/loại QR có thể thay đổi mà không cần tạo lại hình QR miễn là URL đang mã hóa không bị đổi.

QR Studio hỗ trợ 30 loại: Link/URL, PDF, ảnh, menu PDF, Google Docs/Drive/Forms/Sheets/Reviews, Instagram, Facebook, Telegram, TikTok, X/Twitter, YouTube, Spotify, LinkedIn, PayPal, bản đồ, text, Wi-Fi, WhatsApp, ứng dụng, audio, PPTX, điện thoại, email, SMS, vCard và video.

Thiết kế hỗ trợ màu QR/nền, ô vuông/bo/chấm, mắt vuông/bo/tròn, nhiều kiểu khung, chữ CTA, logo tự động hoặc logo tải lên và xem trước trực tiếp. Có thể xuất PNG 512/1024/2048 px, SVG vector hoặc PDF.

Mỗi QR có trạng thái bật/tắt, thời gian bắt đầu, thời gian hết hạn và giới hạn số lượt quét. Dashboard cho phép tìm kiếm theo tên/nội dung, lọc loại/thư mục, nhân bản, chuyển QR cho tài khoản khác, xem tổng lượt quét/unique, theo ngày, trình duyệt, hệ điều hành, thiết bị và lịch sử gần nhất. Scanner dùng BarcodeDetector của trình duyệt để quét bằng camera hoặc ảnh.

File được lưu trên volume `addon-data/qr-studio-files`: PDF tối đa 30 MiB, PPTX/audio tối đa 20 MiB, video tối đa 30 MiB, mỗi ảnh tối đa 5 MiB (tối đa 5 ảnh/QR), logo tối đa 1 MiB. Metadata nằm trong Mongo; gỡ addon mặc định giữ dữ liệu, còn gỡ kèm **xóa dữ liệu** sẽ xóa QR, analytics và file.

## Frontend SDK

Trang `/addons/:id` dùng shell Metronic. Host chứa `[data-addon-page="ID"]` và `[data-addon-mount]`; file `ui.js` được tải qua route kiểm tra quyền/bật-tắt. Dùng `App.request` để giữ auth/CSRF, `textContent` khi hiện dữ liệu và `btn btn-sm` cho nút. Khởi tạo idempotent và dọn listener/timer khi rời trang; mẫu không tạo timer toàn cục.

## Ranh giới tin cậy

Đây là addon **mã tin cậy**, không phải kho cho phép chạy ZIP bất kỳ từ Internet. Node worker giới hạn lỗi/thời gian nhưng không cách ly quyền filesystem, network hay environment. JavaScript UI chạy cùng origin với app. Quyền SDK chỉ ràng buộc các thao tác qua SDK, không ngăn mã Node tự gọi tài nguyên khác. Chỉ admin cài/bật/cập nhật; phải review tác giả/mã trước khi xác nhận. Không có hệ thống chữ ký nhà phát hành hay marketplace trong API v1.

API v1 cung cấp trang, API, cấu hình, dữ liệu và thông báo. Chưa có API đăng ký cron, hook sự kiện toàn hệ thống hay migration tùy ý. Khi cần thêm phải mở rộng SDK và review quyền, không cho addon sửa router lõi.

## Lưu trữ và phục hồi

Docker volume `addons_data` được mount tại `/app/addon-data`. Package nằm trong `packages/ID/SHA256/` bất biến; snapshot nằm trong `backups/`. Mongo lưu các collection Addon, AddonData, AddonLock, UserAddon và AddonPublicShare. Không đưa thư mục này vào image hoặc Git. Có thể đặt `ADDON_ROOT` khi test/chạy ngoài Docker.

Snapshot JSON có metadata/settings và dữ liệu `AddonData` của riêng addon, không gồm `AddonPublicShare` hoặc dữ liệu module khác. Mỗi snapshot giới hạn 1.000 owner và 16 MiB; nếu vượt giới hạn thì thao tác cập nhật/gỡ bị chặn trước khi thay đổi dữ liệu. Mã các revision được giữ trên volume, kể cả sau gỡ, để phục hồi cùng snapshot. Cần sao lưu cả Mongo và volume này; snapshot không chứa bytecode/file gốc, nên không thay cho volume backup. Không tự dọn snapshot trong API v1. Nếu quản trị viên dọn thủ công, phải giữ package đang chạy, 5 revision trong lịch sử và các revision còn tham chiếu bởi snapshot cần phục hồi.

Rollback trên UI chỉ khôi phục code/settings. Khôi phục dữ liệu từ snapshot cần quy trình vận hành riêng, tránh ghi đè dữ liệu mới một cách ngầm định.

## Kiểm thử

`test/unit/addons.test.js`: ZIP, manifest, quyền SDK, worker lỗi/timeout. `test/helpers/addons-regressions.js`: được gọi trong Mongo test dùng một lần `app_ci`, kiểm tra cài → bật → cấu hình → dữ liệu riêng → nâng cấp/snapshot → rollback → tắt/gỡ/giữ hoặc xóa dữ liệu → cài lại, auth/CSRF và khóa cạnh tranh. Không gửi thông báo/email thật trong các test này.


Xem [Upload, Moderator và trình sửa giao diện](FILES_AND_LAYOUT.md) cho quyền `moderator`, kho file và hướng dẫn giao diện mới.

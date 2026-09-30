# Bộ quản lý addon — API v1

## Sử dụng

1. Mở **Admin → Addon**. Có thể tải gói mẫu **Ghi chú cá nhân** hoặc **Rút gọn link**, hoặc chọn ZIP tự phát triển (tối đa 2 MiB).
2. Xem tên, phiên bản, quyền và SHA-256; xác nhận tin cậy tác giả rồi cài. Kiểm tra ZIP không thực thi mã; bước cài/bật mới chạy kiểm tra module.
3. Addon mới mặc định **tắt** ở cấp hệ thống. Chỉnh cấu hình và bật, sau đó user mở từ menu tài khoản → **Tiện ích**. Tiện ích đã mở được ghim vào menu con để truy cập nhanh; mỗi user có thể bật/tắt mục này tại **Quản lý tiện ích** mà không thay đổi trạng thái hệ thống của Admin.
4. ZIP phiên bản cao hơn cập nhật addon cùng ID. Hệ thống lưu snapshot dữ liệu/cấu hình và giữ trạng thái bật/tắt hiện tại. Nếu kiểm tra module thất bại, phiên bản đang dùng không thay đổi.
5. **Quay lại bản trước** khôi phục mã/cấu hình, không ghi đè dữ liệu hiện tại. Trước khi quay lại cũng tạo snapshot. Giữ tối đa 5 mục lịch sử trên Dashboard.
6. Tắt trước khi gỡ. Khi tắt, host dừng tác vụ nền, chờ request đang chạy và dỡ models/module; API, trang và assets không phục vụ request mới. Gỡ luôn xóa thư mục code đang cài và mọi revision của addon. Dữ liệu mặc định giữ lại; muốn xóa phải tick xóa dữ liệu và nhập chính xác ID. Snapshot JSON và ZIP code được tạo trước khi xóa.
7. **Chỉnh giao diện hiển thị** cho phép sửa tên, mô tả và HTML đầu trang của từng addon. HTML được lọc như trình sửa layout; dùng **Dùng giao diện gốc** để bỏ tùy chỉnh. Tên/mô tả áp dụng cả danh sách và menu người dùng.
8. Addon khai báo `native.homepage` có nút **Cho phép làm trang chủ** riêng cho Admin. Chỉ một addon đang bật được chọn; áp dụng tại `/` cho khách, User, Moderator và Admin, không phụ thuộc ghim/bật tiện ích cá nhân. Chọn addon khác sẽ bỏ lựa chọn cũ. Tắt addon tạm trả về homepage gốc; bật lại dùng quyền đã cấp. Gỡ xóa quyền này; cài lại phải cấp lại. Cập nhật/rollback sang gói không hỗ trợ homepage cũng thu hồi quyền.

## Menu & Đặt món — Tần 1618

Gói `food-order` **1.1.0** cần core **1.5.0**. Nếu đã cài bản 1.0.0, tải ZIP mẫu mới và cập nhật cùng ID; giữ menu, đơn, trạng thái bật và quyền homepage. Deploy core không tự thay mã của addon đã cài. Tải trong **Admin → Addon → Tải tiện ích mẫu**, cài và bật. Mở `/addons/food-order` để quản trị và `/share/food-order` để xem menu công khai. Menu đã có tên **Tần 1618**, hotline **0941281618**, ba hình thức **tại bàn / mang về / giao hàng**, danh mục, món mẫu và ảnh minh họa. Các ảnh mẫu từ Unsplash; thay bằng ảnh món thực tế bằng nút tải ảnh JPEG/PNG/WebP. Ảnh được thu nhỏ trong trình duyệt và lưu cùng menu trong Mongo, không phụ thuộc dịch vụ ảnh ngoài khi xem menu.

Menu mặc định **tạm ngừng nhận đơn** để Admin cập nhật giá, ảnh, địa chỉ, giờ hoạt động, phí giao và đơn tối thiểu. Trong **Sửa menu & thông tin quán**, bật **Nhận đơn công khai**, rồi **Lưu menu**. Size/topping cấu hình bằng nhóm lựa chọn, số lượng tối thiểu/tối đa và giá thêm. Hai Admin cùng sửa sẽ nhận 409 nếu bản menu đã thay đổi. Moderator được xem/xử lý đơn nhưng không được sửa menu hay cấp homepage.

Trong trình sửa món, bật **Cho phép số lượng cho topping** ở nhóm topping. Nhập giá **một topping**, giới hạn **Tối đa/phần** cho từng lựa chọn (1–30), và tổng tối thiểu/tối đa của nhóm (tối đa 100). Khách dùng nút −/+ để thêm nhiều cùng một topping; nhóm size/lựa chọn thông thường vẫn dùng radio/checkbox. Ví dụ bào ngư 30.000đ × 3 cộng **90.000đ trên một phần món**; đặt hai phần sẽ có sáu bào ngư và cộng 180.000đ. Giỏ, hóa đơn và danh sách nhân viên đều ghi số topping **/phần**. Máy chủ kiểm tra số nguyên dương, giới hạn từng topping/nhóm và tính lại giá; không tin giá hay tổng do khách gửi. Nhóm cũ giữ cách chọn hiện tại cho đến khi Admin bật số lượng.

Món mới ghi người đăng từ tài khoản Admin đang đăng nhập; sửa món không thay người đăng. **Người nhận thông báo đơn** mặc định là người đăng, Admin có thể chuyển cho Admin/Moderator đang hoạt động. Món cũ chưa ghi người đăng tạm dùng người cài/cập nhật addon; cần kiểm tra lại người nhận trong trình sửa món. ID tài khoản không xuất hiện trong menu công khai hay hóa đơn khách.

Đơn mới gửi thông báo vào chuông của từng người nhận có món trong đơn, kèm Web Push nếu người đó đã đăng ký. Một người nhận một thông báo mỗi đơn, dù có nhiều dòng món; nội dung chỉ liệt kê món thuộc người đó, số lượng topping và hình thức nhận/bàn. Mở liên kết để xem `/addons/food-order`. Hàng đợi nằm trong đơn Mongo, thử lại sau lỗi, mỗi 30 giây và khi addon được bật lại; tắt addon dừng tác vụ. Khóa thông báo duy nhất chống trùng khi gửi lại đơn, chạy nhiều instance hoặc khởi động lại sau khi đã lưu thông báo. Không phát lại đơn cũ từ bản 1.0.0. Tài khoản bị khóa/xóa/hạ xuống User không nhận thông báo mới. Quyền tùy chọn thông báo/Web Push giữ theo cơ chế hệ thống.

Khách xem menu, tìm món, chọn size/topping, ghi chú, số lượng và giỏ mà không cần đăng nhập. Màn hình điện thoại dùng hai cột, ảnh lớn, khoảng bốn món trên viewport 390 × 844. Tại bàn cần tên/số bàn (có thể đưa `?table=7` vào link/QR); mang về cần tên/điện thoại; giao hàng thêm địa chỉ. Máy chủ tính lại giá và kiểm tra món còn bán, nhóm lựa chọn, số lượng, hình thức nhận và mức đơn tối thiểu. Checkout gửi revision menu; nếu menu/giá đã đổi, trả 409 để khách tải lại và kiểm tra trước khi đặt. Thanh toán khi nhận món; addon chưa tích hợp cổng thanh toán, máy in hay đồng bộ POS iPOS.

Đơn mới chờ quán xác nhận. Admin/Moderator chuyển **Mới → Xác nhận → Chuẩn bị → Sẵn sàng → Hoàn tất**, hoặc hủy trước hoàn tất. Chuyển từ trạng thái cũ bị từ chối để tránh ghi đè thao tác của nhân viên khác. Lưu giá/tên món tại thời điểm đặt để menu mới không sửa đơn cũ. Khách có nút **Đơn của tôi** và cập nhật trạng thái; chỉ trình duyệt có khóa đơn mới xem được thông tin. Khóa 256 bit nằm trong localStorage của khách, gửi qua body lúc tạo và header `X-Order-Token` khi tra cứu; DB chỉ lưu SHA-256. Giữ cùng khóa khi gửi lại cùng đơn để không tạo trùng; thay đổi nội dung với khóa cũ trả 409. POST công khai vẫn có CSRF và giới hạn theo IP (12 lần/5 phút).

Models `Menu`/`Order`, router, định giá và toàn bộ frontend thuộc ZIP. Tắt/gỡ không phục vụ trang/menu/đơn/assets; dữ liệu Mongo được giữ mặc định để cài lại tiếp tục dùng. Gỡ kèm **xóa dữ liệu** xóa menu/đơn. Snapshot chung không bao gồm hai collection native này: dùng backup Mongo đầy đủ để phục hồi. Không tự cài addon hoặc thay homepage production khi deploy core; Admin quyết định cài/bật/cấp quyền.

## Cấu trúc ZIP

Các file nằm ngay gốc ZIP, không bọc trong một thư mục khác:

```
addon.json
server.js
ui.js
host.js                   # tùy chọn: factory cho models/routes/middleware/hook
models/
routers/
middleware/
services/
views/
assets/
```

Ví dụ đầy đủ nằm ở `examples/addons/personal-notes/` và `examples/addons/url-shortener/`. Nút tải mẫu dựng ZIP trực tiếp từ các file đã commit. Không cài npm package hay chạy install script từ ZIP. Module có thể dùng module Node và thư viện lõi đã có; các thay đổi dependency phải qua quy trình review/deploy của app.

`addon.json`:

```json
{
  "apiVersion": 1,
  "id": "personal-notes",
  "name": "Ghi chú cá nhân",
  "version": "2.3.0",
  "core": ">=1.3.0 <2.0.0",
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

Addon mẫu `personal-notes` phiên bản 2.3.0 hỗ trợ tối đa 40 ghi chú mỗi tài khoản, sửa/xóa, khóa ghi chú bằng mật khẩu, link chia sẻ tùy chỉnh và tối đa 10 ảnh mỗi ghi chú. Ảnh JPEG/PNG/WebP tối đa 10 MB/ảnh ở phía người dùng được resize/nén trong trình duyệt trước khi gửi; mỗi ảnh sau nén bị giới hạn để tổng request/response nằm trong quota an toàn.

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

SDK worker vẫn cung cấp storage, thông báo và public share qua host. Addon cần models/router/middleware hoặc lịch riêng dùng phần `native` bên dưới. Addon không sửa file hoặc bảng router lõi.

## Lưu trữ và phục hồi

Docker volume `addons_data` được mount tại `/app/addon-data`. Package nằm trong `packages/ID/SHA256/` bất biến; snapshot nằm trong `backups/`. Mongo lưu các collection Addon, AddonData, AddonLock, UserAddon và AddonPublicShare. Không đưa thư mục này vào image hoặc Git. Có thể đặt `ADDON_ROOT` khi test/chạy ngoài Docker.

Snapshot JSON format 2 có metadata/settings/giao diện và dữ liệu `AddonData` của riêng addon; trường `archive` trỏ tới ZIP code đi kèm cùng thư mục `backups`. Không gồm `AddonPublicShare`, dữ liệu native hoặc file QR: cần sao lưu cả Mongo và volume. Mỗi JSON giới hạn 1.000 owner và 16 MiB; nếu vượt giới hạn thì thao tác cập nhật/gỡ bị chặn. Các revision phục vụ rollback được giữ trong `packages` khi addon còn cài; gỡ xóa toàn bộ `packages/ID/`, chỉ giữ bản sao lưu JSON/ZIP không được import. Admin có thể tải **gói code đã sao lưu** bên cạnh snapshot. Backup format 1 trước đây vẫn tải được, nhưng không có ZIP đi kèm. Không tự dọn backups.

Rollback trên UI chỉ khôi phục code/settings. Khôi phục dữ liệu từ snapshot cần quy trình vận hành riêng, tránh ghi đè dữ liệu mới một cách ngầm định.

## Kiểm thử

`test/unit/addon-native.test.js`: core khởi động không import code/model addon; ZIP tự chứa native/asset; ràng buộc khai báo. `test/helpers/addon-native-regressions.js`: models/middleware/routes, giới hạn assets, tùy chỉnh EJS/CSS, trùng route, update lỗi/rollback, restart, tắt khi request đang chạy, gỡ code/giữ hoặc xóa dữ liệu, chuyển QR cũ mà giữ collection và menu. `test/unit/addons.test.js`: ZIP, manifest, quyền SDK, worker lỗi/timeout. `test/helpers/addons-regressions.js`: được gọi trong Mongo test dùng một lần `app_ci`, kiểm tra cài → bật → cấu hình → dữ liệu riêng → nâng cấp/snapshot → rollback → tắt/gỡ/giữ hoặc xóa dữ liệu → cài lại, auth/CSRF và khóa cạnh tranh. Không gửi thông báo/email thật trong các test này.


Xem [Upload, Moderator và trình sửa giao diện](FILES_AND_LAYOUT.md) cho quyền `moderator`, kho file và hướng dẫn giao diện mới.

## Models, router, middleware và tác vụ nền riêng (core 1.3.0)

Lõi chỉ giữ metadata cài đặt (`Addon`, `UserAddon`, `AddonLock`) và các dịch vụ dữ liệu dùng chung (`AddonData`, `AddonPublicShare`). Các models QR/file/monitor và toàn bộ router, middleware, service, public template, JavaScript riêng nằm trong nguồn `examples/addons/ID/` và được đóng vào ZIP. `_shared` chỉ là nguồn dùng chung khi dựng mẫu: `bundle.json` khai báo các file cần copy vào gói, không được đưa vào ZIP. Host không import nguồn mẫu để chạy.

Ví dụ khai báo mở rộng (các trường khác giữ như manifest v1):

```json
{
  "native": {
    "entry": "host.js",
    "routes": [
      {"prefix":"/api/addons/my-tool","export":"api","public":false},
      {"prefix":"/share/my-tool","export":"publicPages","public":true}
    ]
  },
  "display": {
    "template":"views/page.ejs",
    "assets":["assets/ui.js","assets/style.css","assets/public.js"],
    "publicAssets":["assets/public.js"],
    "styles":["assets/style.css"]
  }
}
```

`host.js` export `factory(host)` trả về các Express router đúng tên export đã khai báo, cùng hook tùy chọn `init()`, `stop()` và `removeData()`. Factory chỉ dựng module/schema/router; timer và tác vụ bắt đầu trong `init`, dừng và chờ hoàn tất trong `stop`. `removeData` chỉ chạy khi gỡ kèm xóa dữ liệu. Gói mới mặc định tắt: cài đặt kiểm tra factory rồi dỡ ngay; bật mới nạp module/hook lâu dài. Boot chỉ nạp gói đã cài và đang bật. Router đọc lại metadata mỗi request; bật/tắt/update không cần restart app.

Host cung cấp `express`, `mongoose`, `model(name, schema, collection?)`, `modelName(name)`, `models.User`, `middleware.auth/rateLimit/analytics`, `services.manager/publicShares/validation/audit/logger/notification/AppError`, `libraries.qrcode`, `dataRoot`, `view.page` và `view.document`. `view.document("views/menu.ejs", title, data)` render một tài liệu HTML tự chứa từ ZIP với dữ liệu view chung (user/lang/CSRF), phù hợp menu công khai; đáp ứng AJAX bằng tài liệu đầy đủ để client lõi điều hướng toàn trang. Dùng `host.model` để host theo dõi và dỡ models; tên model được scope `ID:Name`, collection mặc định `addon_ID_name`. Collection của QR/file/monitor cũ được giữ rõ ràng để không mất dữ liệu. Reference giữa models trong cùng gói dùng `host.modelName`. Không require đường dẫn tương đối tới file lõi vì ZIP có thể nằm ngoài thư mục app qua `ADDON_ROOT`.

`native.homepage` (core 1.4.0) là tên export đã khai báo cho router public. Không được tham chiếu router private hay export ngoài danh sách route. Admin cấp quyền qua `POST /api/admin/addons/:id/homepage` với `{ "homepage": true/false }`. Host chỉ dispatch GET/HEAD `/` tới router được chọn; public API vẫn dùng prefix `/share/...` đã khai báo. ZIP không tự cấp quyền homepage.

Router private chỉ mount dưới `/api/addons/ID` (hoặc alias Internet Tools `/api/addons/internet-tools/ID`); host luôn kiểm tra auth và quyền addon trước khi gọi router. Router public chỉ mount dưới `/share/`; addon tự kiểm tra mật khẩu/quyền chỉnh sửa của tài nguyên. Cài/cập nhật/rollback từ chối prefix trùng hoặc chồng lấn với addon khác. Native code chạy trong process host, không có giới hạn worker 5 giây; chỉ dùng mã đã được review và luôn dọn tài nguyên trong hook dừng.

## Giao diện trong gói

`display.template` là EJS cho vùng `[data-addon-mount]`, nhận dữ liệu view chung, `addon` và `settings`. `display.styles` tải CSS; `ui.js` vẫn là entry JavaScript. Assets chỉ tải nếu nằm trong `display.assets`, qua `/api/addons/ID/assets/PATH`; ví dụ file `assets/ui.js` có URL `/api/addons/ID/assets/assets/ui.js`. Mặc định assets yêu cầu quyền sử dụng addon; file công khai phải khai báo thêm `publicAssets`. Tất cả assets bị chặn khi addon tắt/gỡ, đều dùng `no-store`; shell có `data-addon-revision` để loader nạp lại UI khi đổi code. Public views thuộc gói được render bằng `host.view.page("views/public", title, data)` trong layout chung.

## Chuyển gói đã cài trước lần tách này

Khi boot, các gói mẫu chính thức của main trước thay đổi được nhận diện bằng phiên bản và SHA-256 của server/UI trong `legacy.json`. Host sao lưu rồi thay bằng ZIP độc lập mới, giữ nguyên trạng thái bật/tắt, quyền, settings, giao diện, dữ liệu và ghim menu. Gói đã tùy biến hoặc phiên bản khác không tự chuyển. Snapshot lưu code cũ; lịch sử rollback cũ bị xóa vì cần core cũ để chạy. Các cập nhật tiếp theo vẫn giữ tối đa 5 revision độc lập. Lỗi chuyển/nạp được log và tắt addon bị lỗi, không làm mất dữ liệu hoặc chặn các addon khác khởi động.

Từ core 1.5.0, `host.services.notification.create({ userId, dedupeKey, ... })` hỗ trợ khóa tùy chọn (1–200 ký tự) duy nhất theo người nhận. Gọi lại cùng khóa trả thông báo đã lưu, giữ trạng thái đã đọc/ngày tạo và không gửi lại realtime/Web Push. Addon dùng hợp đồng này phải khai báo core tương thích.

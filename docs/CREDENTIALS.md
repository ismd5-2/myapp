# Bí mật / Thông tin xác thực · 1.193.0

Admin → Hệ thống nâng cao → API & kết nối → **Bí mật / Thông tin xác thực** (`/admin?tab=core&coreTab=credentials`).

## Lọc và xử lý

Bốn số đếm luôn tính trên toàn danh sách mà người dùng được xem. Nhấn một số để lọc, nhấn lại để bỏ lọc nhanh. **Đã cấu hình** và **Chưa cấu hình** chia danh sách theo việc đã có giá trị hay chưa. Dịch vụ không dùng có thể để trống. **Chưa mã hóa** và **Cần kiểm tra** là các tập con có thể trùng nhau trong nhóm đã cấu hình.

- **Chưa mã hóa** chỉ tính cấu hình cũ lưu dạng văn bản thuần. Chọn **Thao tác → Mã hóa bản ghi cũ** và xác nhận để giữ nguyên giá trị đang dùng.
- **Cần kiểm tra** gồm mục đã có giá trị nhưng chưa kiểm tra, cần kiểm tra lại sau thay đổi hoặc lần kiểm tra cuối thất bại. Các mục do phân hệ khác hoặc máy chủ tự quản lý không thuộc nhóm này. Chọn **Kiểm tra** và đọc phương thức trong hộp xác nhận trước khi tiếp tục.
- Tìm theo nhà cung cấp, phân hệ, nhãn hoặc ID (ví dụ `smtp_password`). Có thể gõ tiếng Việt không dấu và kết hợp với bộ lọc nhà cung cấp, lưu trữ, kết quả kiểm tra. Không nhập bí mật vào ô tìm kiếm. **Làm mới** giữ bộ lọc và trang hiện tại khi phân trang. **Xóa bộ lọc** đưa về trang đầu.
- Chọn **Thêm** cho mục còn trống hoặc **Thay giá trị** trong menu của mục đã cấu hình. Ô nhập luôn bắt đầu trống. Nếu dịch vụ đang dùng biến môi trường, lưu tại đây tạo cấu hình ưu tiên trong ứng dụng. Biến môi trường gốc giữ nguyên.
- **Khóa mã hóa** đưa tới kho khóa hệ thống và sao lưu bên dưới. Xem ID đang ghi và các ID giữ để đọc. Xem trước chuyển đổi hiển thị khóa đích, máy chủ, thời hạn và số giá trị cần chuyển trên tổng đã mã hóa theo trường. Hủy bản xem trước nếu chưa sẵn sàng. Chỉ xác nhận chạy sau khi bảo quản khóa cũ độc lập. Xem trước lại sau 5 phút hoặc khi kho khóa thay đổi. Lịch sử chỉ gồm các lượt của người đang đăng nhập. Dừng ở ranh giới bản ghi không hoàn tác phần đã đổi.

## Phạm vi và quyền

secrets.read xem inventory metadata; secrets.write bao gồm quyền xem, cập nhật/thay credential, mã hóa bản ghi cũ và kiểm tra. Quyền này độc lập với system.read/write hoặc quyền module. Người được cấp secrets.write có thể quản lý các credential cấu hình trong bảng dưới đây; giao quyền phù hợp với trách nhiệm vận hành.

| Provider | Kho hiện có | Kiểm tra |
| --- | --- | --- |
| SMTP | Config.smtp_password | email.verify: kết nối/xác thực SMTP, không gửi thư |
| Cloudflare | Config.security_cloudflare_api_token | user/tokens/verify: user API token active; không sửa rule |
| Telegram | Config.telegram_bot_token | getMe: xác thực bot, không gửi tin |
| TMProxy | Config.tmproxy_api_key | Cục bộ: đọc/giải mã và định dạng; không gọi proxy |
| S3/R2/MinIO | Config.backup_s3_access_key + backup_s3_secret_key | Cục bộ: đọc/giải mã và định dạng; kiểm tra bucket trong Sao lưu ngoài VPS |
| Pusher | Config.pusher_secret | Cục bộ: đọc/giải mã và định dạng; không phát event |

Các mục đăng nhập, CAPTCHA, webhook, dịch thuật, Search Console và Object Storage dùng kiểm tra cục bộ. Khi có đích lưu trữ đang hoạt động, người có quyền ghi vẫn có thể kiểm tra cục bộ hai khóa của đích đó. Thay đổi khóa của đích đang dùng phải qua [quy trình lưu trữ](OBJECT_STORAGE.md).

Server JWT, khóa mã hóa TOTP/credential, override khóa backup và MongoDB URI chỉ hiển thị có/chưa có từ môi trường, không có thời gian cập nhật đáng tin trong app. Sửa môi trường theo DEPLOYMENT.md rồi recreate app. Không thay khóa mã hóa trực tiếp trong dashboard. Web Push và Webhooks hiển thị inventory theo module; signing key webhook vẫn dùng lifecycle ở tab Webhooks. Không xoay riêng VAPID private key khiến public key/subscription mất tương thích. API Management quản lý key băm một chiều; không chuyển các key đó thành credential có thể đọc.

## Lưu trữ và tương thích

Dùng secretCrypto AES-256-GCM với TOTP_ENCRYPTION_KEY hiện có. Không thêm vault chứa bản sao, dependency, port hoặc env mới. CredentialCheck chỉ chứa fingerprint HMAC nội bộ, status, mode, checkedAt; tối đa một bản ghi/provider có thể kiểm tra.

config.set/setMany mã hóa các key trong allowlist trên ở mọi đường ghi hiện có, kể cả form SMTP/Cloudflare/offsite và Config admin. config.get giải mã trong runtime cho consumer hiện tại. Ciphertext Cloudflare hợp lệ được giữ nguyên, không mã hóa hai lần. Config backup_s3_access_key cũng được che/chặn public và redacted trong audit/logger.

Config cũ chưa mã hóa vẫn đọc được. Inventory ghi rõ trạng thái Chưa mã hóa; thao tác Mã hóa bản ghi cũ dùng cùng credential và không trả giá trị ra UI. Không tự di chuyển/xoay credential production khi deploy. Environment provider vẫn được sử dụng khi chưa có Config; lưu credential mới tạo Config override. Config rỗng hiện có vẫn chặn fallback môi trường như trước.

Giữ nguyên TOTP_ENCRYPTION_KEY cùng toàn bộ database khi backup/chuyển máy. Không mất/đổi master key nếu chưa có quy trình re-encrypt mọi module (TOTP, push, webhook, email outbox, credential). Rollback mã nguồn trước 1.25.0 sau khi mã hóa các config này có thể khiến consumer cũ đọc ciphertext; dùng bản app có hỗ trợ giải mã hoặc phục hồi database + khóa từ backup trước đổi.

## Hành vi và API

`GET /api/admin/core/credentials` hỗ trợ `search`, `provider`, `page` và `limit` (1–100, mặc định API là 10). Bảng `admin.credentials` sử dụng chế độ và kích thước trang hoặc lô của Admin. Ba bộ lọc bổ sung được áp dụng đồng thời trước khi phân trang.

| Tham số | Giá trị |
| --- | --- |
| `scope` | `configured`, `missing`, `legacy`, `needsCheck` |
| `storage` | `encrypted`, `environment`, `legacy`, `missing` |
| `validation` | `valid`, `invalid`, `stale`, `unverified`, `managed` |

Bỏ trống để không lọc. Giá trị không hỗ trợ trả HTTP 400. `total` là số kết quả khớp, còn `summary` chứa tổng toàn danh sách và số lượng từng nhóm `scope`. Mỗi dòng cho biết trạng thái lưu trữ, phiên bản khi áp dụng, dấu che cố định, lần cập nhật, cách kiểm tra, kết quả và khả năng thao tác. Không có API đọc giá trị gốc hoặc bản mã.

PATCH /api/admin/core/credentials/:id nhận value mới và version từ inventory. Không nhận chuỗi rỗng, ciphertext có sẵn hoặc control characters. Secret provider dạng token/key không nhận whitespace; token Telegram kiểm tra cấu trúc. Center không tạo token bên nhà cung cấp: người vận hành thay token ở provider rồi nhập giá trị mới.

POST /api/admin/core/credentials/:id/protect nhận version, mã hóa Config legacy.
POST /api/admin/core/credentials/:id/validate nhận version; thao tác được giới hạn 3 lần/phút/tài khoản/credential. Provider HTTP timeout 5 giây, không redirect, response tối đa 16 KiB. Lỗi provider/crypto chỉ lưu invalid; không lưu thông báo, response, URL chứa token hoặc header xác thực.

Version HMAC gồm giá trị, timestamp và cấu hình liên quan. CAS trên document ngăn stale update; unique Config.key ngăn hai người cùng tạo override. Validation kiểm tra lại version sau provider request; credential/cấu hình đổi giữa chừng trả 409 và không ghi kết quả cũ. Khi provider/config đổi, trạng thái kiểm tra trở thành Cần kiểm tra lại. Valid Cục bộ không chứng minh kết nối/quyền ở dịch vụ ngoài; Valid Nhà cung cấp chỉ xác nhận tại checkedAt.

Cache-Control no-store cho toàn router. Audit credential.update/protect/validate chỉ có provider/storage/status/mode. Socket admin:credentials chỉ invalidation rỗng gửi tới secrets.read; dùng App.socket, hủy listener khi rời tab, tải lại khi reconnect/visible và không polling.

Biểu mẫu xóa giá trị khi hủy, sau mỗi lần gửi và khi rời trang. Thay đổi đồng thời trả HTTP 409, người thao tác cần xem lại dòng mới trước khi nhập lại. Trên điện thoại mỗi dòng chuyển thành thẻ, vẫn dùng cùng bộ lọc, phân trang và quyền truy cập.

# Secrets / Credentials Center — core 1.25.0

Admin → **Hệ Thống Nâng Cao** → **Secrets / Credentials**. Hệ Thống Nâng Cao là tab riêng ở Admin Dashboard, không còn nằm trong Hệ thống. Giữ ID core và đường dẫn /admin?tab=core; các tab chức năng lõi cũ giữ ID/API hiện tại.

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

Google Login Client Secret, Facebook App Secret, Google reCAPTCHA Secret Key và Telegram Webhook Secret bổ sung từ core 1.26.0, dùng validation Cục bộ. Cấu hình/bật chức năng trong Website; xem AUTH_METHODS.md.

Server JWT, khóa mã hóa TOTP/credential, override khóa backup và MongoDB URI chỉ hiển thị có/chưa có từ môi trường, không có thời gian cập nhật đáng tin trong app. Sửa môi trường theo DEPLOYMENT.md rồi recreate app. Không thay khóa mã hóa trực tiếp trong dashboard. Web Push và Webhooks hiển thị inventory theo module; signing key webhook vẫn dùng lifecycle ở tab Webhooks. Không xoay riêng VAPID private key khiến public key/subscription mất tương thích. API Management quản lý key băm một chiều; không chuyển các key đó thành credential có thể đọc.

## Lưu trữ và tương thích

Dùng secretCrypto AES-256-GCM với TOTP_ENCRYPTION_KEY hiện có. Không thêm vault chứa bản sao, dependency, port hoặc env mới. CredentialCheck chỉ chứa fingerprint HMAC nội bộ, status, mode, checkedAt; tối đa một bản ghi/provider có thể kiểm tra.

config.set/setMany mã hóa các key trong allowlist trên ở mọi đường ghi hiện có, kể cả form SMTP/Cloudflare/offsite và Config admin. config.get giải mã trong runtime cho consumer hiện tại. Ciphertext Cloudflare hợp lệ được giữ nguyên, không mã hóa hai lần. Config backup_s3_access_key cũng được che/chặn public và redacted trong audit/logger.

Config cũ chưa mã hóa vẫn đọc được. Inventory ghi rõ trạng thái Chưa mã hóa; thao tác Mã hóa bản ghi cũ dùng cùng credential và không trả giá trị ra UI. Không tự di chuyển/xoay credential production khi deploy. Environment provider vẫn được sử dụng khi chưa có Config; lưu credential mới tạo Config override. Config rỗng hiện có vẫn chặn fallback môi trường như trước.

Giữ nguyên TOTP_ENCRYPTION_KEY cùng toàn bộ database khi backup/chuyển máy. Không mất/đổi master key nếu chưa có quy trình re-encrypt mọi module (TOTP, push, webhook, email outbox, credential). Rollback mã nguồn trước 1.25.0 sau khi mã hóa các config này có thể khiến consumer cũ đọc ciphertext; dùng bản app có hỗ trợ giải mã hoặc phục hồi database + khóa từ backup trước đổi.

## Hành vi và API

GET /api/admin/core/credentials hỗ trợ search/provider/page, luôn limit=10. Trả provider/module/label, fixed mask, presence/source/storage, updatedAt và trạng thái kiểm tra. Không có API đọc plaintext hoặc ciphertext.

PATCH /api/admin/core/credentials/:id nhận value mới và version từ inventory. Không nhận chuỗi rỗng, ciphertext có sẵn hoặc control characters. Secret provider dạng token/key không nhận whitespace; token Telegram kiểm tra cấu trúc. Center không tạo token bên nhà cung cấp: người vận hành thay token ở provider rồi nhập giá trị mới.

POST /api/admin/core/credentials/:id/protect nhận version, mã hóa Config legacy.
POST /api/admin/core/credentials/:id/validate nhận version; thao tác được giới hạn 3 lần/phút/tài khoản/credential. Provider HTTP timeout 5 giây, không redirect, response tối đa 16 KiB. Lỗi provider/crypto chỉ lưu invalid; không lưu thông báo, response, URL chứa token hoặc header xác thực.

Version HMAC gồm giá trị, timestamp và cấu hình liên quan. CAS trên document ngăn stale update; unique Config.key ngăn hai người cùng tạo override. Validation kiểm tra lại version sau provider request; credential/cấu hình đổi giữa chừng trả 409 và không ghi kết quả cũ. Khi provider/config đổi, trạng thái kiểm tra trở thành Cần kiểm tra lại. Valid Cục bộ không chứng minh kết nối/quyền ở dịch vụ ngoài; Valid Nhà cung cấp chỉ xác nhận tại checkedAt.

Cache-Control no-store cho toàn router. Audit credential.update/protect/validate chỉ có provider/storage/status/mode. Socket admin:credentials chỉ invalidation rỗng gửi tới secrets.read; dùng App.socket, hủy listener khi rời tab, tải lại khi reconnect/visible và không polling.

Giao diện Metronic dùng App.actionMenu, input password không điền secret cũ, xác nhận trước ghi/kiểm tra. Hủy không gọi API; clear input sau thao tác và khi rời trang. Bảng tải 10 dòng, append 10 bằng App.infiniteTable. Reader không có thao tác ghi. Kiểm thử gồm MongoDB quyền/CAS/encryption/fallback/stale validation/audit/socket và browser điều hướng/Hủy/Lưu/protect/reader/mobile/cleanup.

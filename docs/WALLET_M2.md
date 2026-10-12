# Nạp tiền thủ công — M2 (1.57.0, 2026-10-12)

## Sử dụng
- User: /wallet > Nạp tiền hoặc /wallet/deposits. Tạo yêu cầu, nhận mã NAP + ID, hướng dẫn và hạn thanh toán; dùng đúng mã khi thanh toán.
- Admin: /admin?tab=deposits. Cấu hình min/max VND, thời hạn 1–168 giờ, hướng dẫn và bật/tắt. Mặc định OFF; cần hướng dẫn trước khi ON.
- User gửi ghi chú/mã giao dịch tùy chọn; đó không phải chứng nhận nhận tiền. Admin kiểm tra khoản thanh toán thực tế trước khi xác nhận.
- Admin có lý do cho cả duyệt và từ chối; duyệt yêu cầu xác nhận đã kiểm tra thanh toán. Yêu cầu hết hạn chỉ được từ chối, không duyệt.
- Giao diện AJAX, Metronic, i18n vi/en, toast và Socket.IO; không polling định kỳ.
- M3 giỏ hàng và M4 affiliate chưa triển khai. M2 không gọi API ngân hàng, OTP, webhook hay cổng thanh toán tự động.

## Dữ liệu và giao dịch
WalletDeposit lưu snapshot amount/instructions/expiresAt, mã tham chiếu duy nhất, trạng thái pending/approved/rejected, người duyệt/lý do/thời gian và ID ledger.
Expired là trạng thái hiển thị từ pending + expiresAt, không cron/xóa dữ liệu. API luôn kiểm hạn tại lúc duyệt.
User chỉ đọc yêu cầu của mình. API không trả replay key/fingerprint. Admin dùng deposits.read/write độc lập wallets.read/write; cấu hình và xử lý cần CSRF/recent-auth.
Tạo yêu cầu có unique(user,idempotencyKey), fingerprint amount/note, replay vẫn trả snapshot gốc sau đổi/tắt cấu hình.
Duyệt dùng cùng Mongo transaction cho yêu cầu, ví, ledger, audit và thông báo; ledger source=deposit và unique(sourceId) cho các deposit.
Hai admin duyệt cùng yêu cầu trả cùng kết quả, chỉ một khoản credit. Hai quyết định trái nhau: một thành công, một 409. Không sửa lại quyết định đã commit.
Cập nhật ví lần đầu đồng thời với khoản khác retry transaction đã abort, không lặp khoản đã commit.
Lỗi audit/notification sau khi posting ví rollback cả status/balance/ledger. Số tiền lấy từ request trong DB; input review không đổi amount.
Frontend giữ request tạo chưa xác định trong sessionStorage theo user và dùng lại cùng key sau reload; không yêu cầu thanh toán lần nữa.
Quyết định review retry theo ID + trạng thái terminal; đổi quyết định bị từ chối. Sửa sai bằng giao dịch bù M1 có tham chiếu, giữ sổ gốc.

## API
GET /api/wallet/deposits/settings
GET /api/wallet/deposits?status=all|pending|approved|rejected|expired&before=ObjectId
POST /api/wallet/deposits {amount: integer, note?: string, idempotencyKey: UUID}
GET /api/admin/deposits/settings
PUT /api/admin/deposits/settings {enabled: boolean, minimum: integer, maximum: integer, hours: integer, instructions: string}
GET /api/admin/deposits?status=...&before=ObjectId
POST /api/admin/deposits/:id/review {status: approved|rejected, reason: string, paymentVerified: true khi approve}
API JSON chuẩn core. Cursor 20 dòng/lần, filter pending không gồm hết hạn. Không endpoint xóa/sửa số tiền hoặc lịch sử.

## Vận hành và rollback
Giữ replica, volumes và các khóa M1; không thêm biến env. Cấu hình wallet_deposit_settings private trong configs.
Backup/restore tất cả collection liên quan cùng thời điểm, không chỉ wallets. Đối soát mỗi deposit approved có một wallettransactions sourceId đúng amount/user và transaction ID.
Rollback M1 giữ ledger và yêu cầu, không xóa collection/index; frontend nạp không hoạt động trên M1, lịch sử ví vẫn giữ.
Evidence local Mongo/browser/Fast CI và final CI/runtime được ghi trong PR nhánh feat/wallet-deposits-m2 và Deploy Production. Không mượn Full CI của bản trước.

VPS acceptance: Fast CI 620 unit PASS, 0 FAIL, 0 SKIP; syntax/format/static/hygiene PASS. Wallet + deposit unit/Mongo checks 11/11 PASS, including different reviewers, first-wallet race, opposite decisions, expiry, replay, notice rollback and deposit-audit failure after wallet posting. M2 Chromium user/Admin vi/en 390/1280 PASS including settings save, cancellation, XSS text, realtime and lost-response/reload retry; M1 Chromium regression PASS. Pre-M2 production Mongo archive created and gzip integrity verified. GitHub CI and rollout identity are recorded separately in the M2 PR.

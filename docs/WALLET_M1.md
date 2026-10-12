# Ví người dùng — M1 (core 1.56.0, 2026-10-12)

## Phạm vi
- Người dùng: /wallet, số dư VND, lịch sử theo cursor, thông báo trong ứng dụng và Socket.IO.
- Admin: /admin?tab=wallets, tìm tài khoản, xem ví/lịch sử, cộng hoặc trừ tiền có lý do.
- Quyền wallets.read / wallets.write độc lập với users và system; write cần recent-auth 5 phút và CSRF.
- M2 nạp tiền, M3 giỏ hàng/đơn hàng, M4 affiliate chưa triển khai. Không có rút/chuyển tiền hoặc API công khai chi tiêu.

## Sổ giao dịch
Wallet lưu số dư và revision; WalletTransaction là sổ append-only của service, không có endpoint sửa/xóa.
Một transaction MongoDB ghi Wallet + WalletTransaction + AuditLog + Notification; writeConcern majority.
Số tiền là number nguyên dương, VND, tối đa 1.000.000.000.000 mỗi giao dịch và tổng số dư.
Unique(actor,idempotencyKey) chống ghi trùng; fingerprint khóa người thực hiện/người nhận/loại/số tiền/lý do/đơn vị.
Unique(user,sequence) và transaction conflict bảo vệ giao dịch đồng thời. Thiếu tiền trả 409.
Sửa nhầm bằng giao dịch bù có lý do tham chiếu mã cũ; không sửa lịch sử.
User chỉ đọc ví của chính mình; không lộ actor, key/fingerprint. Admin xem ID người thực hiện.
Thông báo in-app tuân theo tùy chọn account.inApp; M1 không gửi email/Web Push.
Socket phát invalidation riêng user và quyền wallets.read; HTTP tải ban đầu/lấy lại sau reconnect.
Gửi lại cùng key/payload trả giao dịch gốc; reuse key khác payload/đích trả 409.
Frontend giữ key qua lỗi quyền/reauth/rate-limit; không mở payload mới khi kết quả còn chưa xác định.
Frontend giữ yêu cầu chưa xác định kết quả trong sessionStorage, khóa payload và dùng lại key khi mở lại/refresh cùng tab.
Nếu mất cả tab/trạng thái trình duyệt, kiểm lịch sử với admin trước khi tạo yêu cầu mới.

## MongoDB và triển khai
Compose chuyển MongoDB 8 sang replica set một node app-rs, member mongodb:27017, oplog 128 MiB phù hợp VPS nhỏ (không chứng nhận PITR/HA).
Giữ nguyên volume mongodb_data; không xóa database, không expose port mới.
Healthcheck /opt/app/mongo-init.js chỉ initiate khi NotYetInitialized, không reconfig set đã có; chỉ healthy sau writable primary.
URI nội bộ mongodb://mongodb:27017/... hiện có cho phép driver tự phát hiện replica. URI directConnection vẫn dùng transaction với node primary.
URI ngoài Docker phải truy cập được hostname member hoặc dùng directConnection phù hợp. Mongo bên ngoài/HA có replica set riêng không dùng healthcheck Compose này.
M1 không chứng nhận HA: replica một node chỉ cung cấp transaction, không dự phòng máy.
Wallet trả 503 và không ghi tiền nếu database chưa hỗ trợ transaction.
Trước rollout lưu mongodump archive và inventory collection/count; giữ các khóa core/volume/backups hiện có.
Có ngắt kết nối DB ngắn khi container Mongo được recreate; deploy chờ primary trước khởi chạy app mới.
Nếu rollback core cũ: giữ dữ liệu/volume, dừng app, khôi phục Compose/source qua pipeline; Mongo chạy standalone lại không xóa collection wallet.
Khôi phục lại 1.56.0 bật replica set trên cùng volume; không rs.reconfig, không xóa local database hoặc oplog thủ công.
Backup/restore phải giữ cả Wallet, WalletTransaction, AuditLog và Notification; không chỉ phục hồi số dư.
Đối soát: sequence liên tục từ 1, balanceBefore nối balanceAfter, tổng credit-debit bằng Wallet.balance, revision bằng sequence cuối.

## API
GET /api/wallet
GET /api/wallet/transactions?before=sequence
GET /api/admin/wallets?search=...&page=1
GET /api/admin/wallets/:userId
GET /api/admin/wallets/:userId/transactions?before=sequence
POST /api/admin/wallets/:userId/adjustments
Body: { type: "credit" | "debit", amount: integer, reason: string, idempotencyKey: UUID }
Lịch sử 20 dòng/lần, cursor theo sequence, danh sách tài khoản 20/lần. API JSON chuẩn core.

## Kiểm thử
Unit: số nguyên/giới hạn/validation/fingerprint/serializer/grants.
Integration Mongo replica riêng: replay đồng thời, first-wallet race, debit đồng thời, rollback lỗi từng store, owner isolation, permissions/recent-auth, notification/audit, pagination, tìm literal.
Chromium: vi/en 390/1280, cộng/trừ, owner realtime, reason XSS, read-only, lost-commit-response retry sau reload.
Full CI workflow có Mongo replica disposable tại port 27018 cho test ví; service Mongo standalone cũ của suite khác giữ nguyên.
Full CI chỉ dispatch khi chủ repository yêu cầu; không tự chạy do thêm ví.

## Evidence VPS trước rollout
- Fast CI: 617 unit PASS, 0 FAIL, 0 SKIP; syntax/format/static/hygiene PASS.
- Mongo disposable: unit + integration ví 6/6 PASS, gồm replay/rollback/cách ly/quyền/đồng thời.
- Chromium: user và Admin vi/en 390/1280 PASS; lost committed response, reload và lỗi reauth vẫn giữ key, không ghi trùng.
- Mongo 8 cùng volume disposable: standalone → app-rs → standalone rollback → app-rs PASS, users/config giữ nguyên.
- Backup production trước rollout: archive gzip tạo và integrity PASS; không commit database/khóa.
- Release CI/runtime evidence: PR nhánh feat/wallet-m1 và workflow Deploy Production; không dùng chứng nhận Full CI của SHA trước. Full CI chưa được yêu cầu cho M1.

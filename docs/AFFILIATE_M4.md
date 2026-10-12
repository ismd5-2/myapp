# Giới thiệu và hoa hồng M4

Core 1.59.0. Chương trình một cấp, chuyển hoa hồng vào ví VND; không rút tiền ra ngân hàng, không hoa hồng nạp tiền, không đa cấp.

## Bắt đầu sử dụng

1. Admin → Giới thiệu và hoa hồng: bật chương trình, đặt số ngày (mặc định 30).
2. Tạo sản phẩm trong Cửa hàng/Admin trước; tại M4 chọn phần trăm (tối đa 2 số thập phân, 0.01–100%) hoặc VND nguyên mỗi sản phẩm; mặc định Off. Mức cố định nhân số lượng, cap bằng subtotal. Làm tròn xuống VND bằng BigInt, không float.
3. Người dùng mở /affiliate, sao chép link /r/CODE. Lượt mở là bộ đếm truy cập, không chứng nhận người thật hoặc lượt duy nhất. Rate limit 30/phút theo cơ chế core; không lưu IP/UA trong click M4.
4. Khách mở link trước khi đăng ký. Lần click hợp lệ cuối trước tạo tài khoản được lưu vào cookie HttpOnly/SameSite Lax; chỉ một buyer có thể nhận click đó. Gắn bất biến ở đăng ký; social/passkey dùng phiên đầu chung. Tài khoản cũ/đã có phiên, tự giới thiệu, token giả/hết hạn/đã nhận không có referrer. Cookie bị chặn/xóa hoặc không còn tại lần đăng ký/phiên đầu thì không được gắn thủ công; không ghi hồi tố.
5. Đơn thanh toán ví hoàn tất trong hạn giới thiệu và chương trình đang bật mới có hoa hồng; hết hạn không có hoa hồng cho đơn mới. Snapshot sản phẩm, quantity, subtotal, mode/value/revision và amount giữ nguyên khi Admin thay chính sách.
6. Admin có affiliate.write duyệt hoặc từ chối pending, nhập lý do và xác thực gần đây. affiliate.read chỉ xem. Quyết định terminal không bị sửa bởi retry khác người duyệt.
7. Chủ hoa hồng quyết toán available vào ví, xác nhận và recent-auth. Mỗi commission là khóa chuyển tiền ổn định; mất phản hồi → tải lại để đọc paid rồi thử cùng ID nếu còn available. Không tạo khoản ví riêng khi net sau bù trừ bằng 0.

## Hoàn tiền và bù trừ

Commerce vẫn hoàn toàn bộ đơn. Pending/available chuyển canceled cùng refund. Với paid: thu hồi min(số dư ví hiện tại, khoản đã credit); phần còn thiếu và phần offset cũ thành debt. Ví không âm. Lần chuyển tiếp dùng min(debt, commission) để bù trừ trước; paidAmount là net thực vào ví, offset là số bù. Nếu chính khoản quyết toán này bị refund, offset được cộng lại debt và net được thu hồi/bù tiếp. Tắt chương trình không bỏ các khoản tồn tại hoặc đối soát refund.

Order affiliateRevision và writes của commission/account/wallet serialize payout/approval/refund. Mọi amount/ledger/audit/notice và trạng thái được commit hoặc rollback cùng transaction; unique affiliate sourceId+source chống ghi credit/reversal trùng qua actors. Khi referrer đã bị xóa, không thu hồi tiền của user không tồn tại; vẫn ghi khoản cần đối soát để refund người mua không phụ thuộc tài khoản đó. Không sửa/xóa ledger hoặc cộng bù bằng tay để xử lý một retry.

## Triển khai và phục hồi

Không thêm dependency, port, env, service hoặc volume production. Giữ replica app-rs của M1/M2/M3, khóa và data hiện tại. Backup bổ sung affiliateaccounts, affiliateclicks, affiliatereferrals, affiliatepolicies, affiliatecommissions cùng ví/đơn/audit/notification/CoreMigration. Click có TTL; attribution và commission giữ lịch sử.

Migration 20261012_002_affiliate_access khai báo backward-compatible, tự chạy startup, tạo index order/buyer và mốc source enforcement. Không đổi file/checksum sau apply. Gate source cũ M3 bị chặn vì không biết hủy/thu hồi hoa hồng khi refund; phục hồi bằng bản sửa tiếp M4, hoặc backup đồng bộ data+history trong maintenance theo DISTRIBUTED_MIGRATIONS.md. Không chạy mixed source hoặc xóa marker để mở gate.

Mốc M3 20261012_001_commerce_access đã áp dụng trên VPS này. Artifact M3 gốc thiếu compatibility metadata nên cài mới/upgrade từ trước M3 cần dừng app, list rồi apply đúng file bằng CLI với --confirm "MIGRATE 20261012_001_commerce_access" theo runbook distributed migration; không sửa checksum lịch sử. Nếu runner đã in completed/applied nhưng giữ audit/cache handle, xác nhận trạng thái rồi dừng riêng runner đó trước startup.

Production smoke dùng tài khoản tạm, không tạo đơn/hoa hồng hay thử cộng-trừ tiền thật. Chương trình OFF và policy Off tới khi chủ hệ thống nhập chính sách thật. Test local dùng database riêng; không Full CI khi chỉ yêu cầu tiếp tục.

## Kiểm chứng

Evidence local và GitHub/runtime được ghi trong PR M4. Mongo integration bao gồm attribution/signup/session, nguồn cũ không hồi tố, chính sách snapshot, concurrent approval/payout, owner/grant checks, clawback/debt/offset/refund và fault injection audit sau wallet writes. Browser vi/en 390/1280 gồm form thật, realtime, cancellation/reauth/lost response, XSS-safe text và read-only Admin. Kiểm core wallet/deposit/commerce regression và Fast CI trước push; runtime đúng SHA sau deploy.

VPS acceptance: Fast CI 626 unit PASS/0 FAIL/0 SKIP; syntax/format/static/hygiene PASS. Targeted wallet/deposit/commerce/M4 unit and real-Mongo 16/16 PASS, including real signup/session attribution, uppercase product ID normalization, policy pagination/snapshot, duplicate/cross-owner decisions/transfers, payout/refund races, partial recovery/debt/offset restoration and audit fault rollback. Chromium M4 user/Admin vi/en 390/1280 PASS with actual policy/approval forms, live signup counters/program toggle/approval/refund, cancellation, ordinary-user reauth/cancel, committed-response loss/reload, XSS-safe text and reader grants; M3 Chromium regression PASS. Migration index up repeated, older-source gate refusal and pre-M4 Mongo backup gzip integrity PASS. GitHub/main/runtime evidence is a separate gate recorded in the M4 PR.

## Lệnh cho migration M3 trên cài mới

Chỉ trong maintenance, dùng image/env của release và giữ Mongo/Redis:

```bash
docker compose stop app
docker compose run --rm --no-deps app node scripts/migrations.js list
docker compose run --rm --no-deps app node scripts/migrations.js apply 20261012_001_commerce_access --confirm "MIGRATE 20261012_001_commerce_access"
docker compose run --rm --no-deps app node scripts/migrations.js apply-pending
docker compose up -d app
```

Nếu CLI in completed nhưng chưa thoát, kiểm status applied/checksum bằng runner list độc lập, dừng đúng container one-off đó rồi tiếp tục; không chạy lại hoặc dùng RECOVER cho bản đã applied. Production hiện tại đã apply M3, không cần chạy lại các lệnh maintenance này khi cập nhật M4.

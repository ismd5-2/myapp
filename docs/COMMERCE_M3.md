# Cửa hàng — M3 (1.58.0, 2026-10-12)

## Phạm vi
User /shop: sản phẩm, thêm/xóa/đổi số lượng giỏ, xác nhận tổng tiền, thanh toán ví, lịch sử đơn/nội dung/quyền đã cấp.
Admin /admin?tab=commerce: sản phẩm/giá/trạng thái/nội dung riêng và đơn hàng/hoàn tiền toàn bộ có lý do. commerce.read/write riêng, write cần recent-auth/CSRF.
Digital: nội dung text riêng cấp vào đơn; số lượng 1–99. Service: entitlement theo SKU và thời hạn; đây là quyền nội bộ có API kiểm tra, không tự gọi nhà cung cấp bên ngoài. Addon: quantity 1, addon đã cài, còn bật/không quarantine và role cho phép; checkout cấp entitlement và bật UserAddon.
Tối đa 20 sản phẩm trong giỏ; addon/service quantity 1, digital không hết hạn. Catalog 200 dòng/lần có cursor, đơn 20 dòng/lần.
Không coupon, tồn kho hữu hạn, vận chuyển, gateway, thanh toán ngoài ví, partial refund hoặc affiliate trong M3.
Không có sản phẩm/giá tự tạo trên production; các tiện ích miễn phí không tự chuyển sang trả phí.

## Giá, retry và atomicity
Product revision thay đổi khi admin lưu; cart revision CAS chống ghi đè giữa tab. Quote hash bao gồm revision/line prices/quantities/current availability/currency.
Checkout tải lại sản phẩm trong transaction; phải khớp cart revision/hash đã xác nhận. Giá mới hoặc cart khác trả 409 trước trừ tiền. Body total không được sử dụng.
Giá/tên/loại/delivery/addon/duration/expiry được chụp vào Order; đổi catalog không sửa receipt. SKU/kind/addon không được đổi khi đã có sales.
Mongo transaction ghi Wallet + WalletTransaction order_payment + Order fulfilled + Entitlement + UserAddon + empty Cart + audit + in-app notice.
Fulfillment nội bộ thất bại rollback toàn bộ; không để lại khoản trừ hay đơn paid nhưng chưa cấp. Không chạy shell/provider/custom hook trong checkout.
Unique(user,idempotencyKey), fingerprint quote và unique(source,sourceId) ngăn debit/credit trùng. Replay trả đơn gốc trước kiểm cart hiện tại; old key khác payload trả 409.
Frontend giữ pending key/quote/total hiển thị theo user trong sessionStorage; readonly cart lúc chưa rõ kết quả, retry sau reload dùng key cũ. Hủy recent-auth không gửi checkout.
Nếu mất trạng thái tab, kiểm lịch sử đơn và ví trước tạo yêu cầu mới.
Service/addon đang có grant còn hiệu lực cho product thì không mua lại; hết hạn có thể mua lại.

## Refund và cấp quyền
Hoàn toàn bộ theo ID đơn, số tiền từ snapshot đã trả. Transaction cộng ví order_refund, đổi status refunded, thu hồi grant của đơn, tắt UserAddon nếu không còn grant khác, audit và notice.
Refund đồng thời khác admin chỉ credit một lần. Đổi/cộng lại khoản refund không có endpoint. Receipt sau refund không phát lại delivery riêng.
Sản phẩm số đã tải/copy không thể xóa bản sao trên thiết bị; UI/API ngừng phát nội dung sau refund.
Addon policy opt-in liên kết duy nhất một product cho addon; policy giữ khi ngừng bán. Tắt requirePurchase là quyết định cho truy cập miễn phí rõ ràng.
Role/global addon enable/quarantine và API-key scope/owner opt-in vẫn phải đạt, purchase không nâng role hoặc bật addon cấp hệ thống.
Kiểm entitlement active/chưa hết hạn trên page, user enable, worker, private native routes/assets và API-key gateway. Admin role giữ quyền vận hành. Public share/public assets là nội dung chia sẻ; không khóa người xem.
Không cấu hình paid addon có public tool route/homepage; nếu upgrade sau đó thêm public execution, route fail closed khi policy paid còn hiệu lực. Không chứng nhận việc hủy job đang chạy khi grant bị thu hồi; gate áp dụng request mới.

## API
GET /api/shop/products?before=ObjectId
GET /api/shop/products?limit=20&cursor=ObjectId&q=search&kind=digital
GET /api/shop/products/:id
GET/PUT /api/shop/cart — PUT {revision, items:[{productId,quantity}]}
POST /api/shop/checkout {revision,quoteHash,idempotencyKey} — recent-auth
GET /api/shop/orders/:id
GET /api/shop/orders?before=ObjectId
GET /api/shop/entitlements — current active/unexpired owner grants
GET/POST /api/admin/commerce/products
PUT /api/admin/commerce/products/:id {revision,...product}
GET /api/admin/commerce/orders?before=ObjectId
POST /api/admin/commerce/orders/:id/refund {reason}
GET /api/admin/commerce/addons — installed addon selector
Responses JSON chuẩn core. Delivery chỉ trả cho admin/receipt của chủ đơn; catalog/cart không có nội dung riêng. Không endpoint xóa/đổi đơn đã commit.

## Backup / rollback
Giữ replica và toàn bộ collection liên quan nhất quán. Đối soát mỗi fulfilled order đúng một debit sourceId order, mỗi refunded order đúng một debit và một credit bằng total.
Backup phải gồm policy/grants/UserAddon cùng wallet/ledger/order; không phục hồi riêng số dư hoặc xóa policy để bỏ gate.
M2 không biết paid policy: nếu đã bật thu phí, dừng app/giữ enforcement tương thích trước rollback. Ưu tiên phục hồi source M3 trên cùng volume; không khởi chạy M2 để rồi làm paid addon miễn phí.
Migration 20261012_001_commerce_access ghi nhận enforcement floor; gate rollback chuẩn chặn artifact M2 thiếu migration này, kể cả khi chưa bật paid policy. Giữ Order/Entitlement/ledger và phục hồi source M3 bằng forward recovery. Không xem lịch sử chat/local PASS là bằng chứng deploy.
Evidence Mongo, browser, Fast CI, GitHub/main/runtime nằm trong PR nhánh feat/commerce-m3 và Deploy Production. Không mượn certification Full CI của SHA trước.

VPS acceptance: Fast CI 623 unit PASS/0 FAIL/0 SKIP; syntax/format/static/hygiene PASS. Targeted unit/API-key/Mongo 13/13 PASS, covering checkout/refund replay across actors, distinct-key same-cart race, price/revision fences, owner-bound quotes, fulfillment/refund-audit rollback, entitlement expiry and paid page/worker/UI/native/API-key gates. Chromium user/Admin vi/en 390/1280 PASS: actual product form, cart/purchase/private delivery/full refund, XSS-safe text/realtime, cancel payment/reauth, regular-user expired-session reauth, cart change during confirmation, lost committed response/reload retry. Migration index up twice and old-source compatibility refusal checked; pre-M3 backup created and gzip integrity PASS. Final GitHub/main/runtime results are recorded separately in the M3 PR.

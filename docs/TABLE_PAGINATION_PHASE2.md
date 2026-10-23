# Giai đoạn 2 — kiểm kê bảng và phân trang thật (Issue #104)

**Tiếp nối UI3 (23/10/2026):** đã khởi tạo shared `App.ui.remoteTable` cho API cursor/page và adapter `App.ui.staticDataTable` lazy-load bundle Metronic, áp dụng pilot Admin → Website → Cấu hình; Chrome fixture >27 bản ghi, 10 dòng/lô, cuộn 80%, cleanup PASS. Xem [UI3_METRONIC_TABLES.md](UI3_METRONIC_TABLES.md) và [UI3_TABLE_INVENTORY.md](UI3_TABLE_INVENTORY.md) (42 file ứng viên, chưa phải toàn bộ bảng runtime). UI3 đợt 2 chuyển **Admin → Ví người dùng** sang `remoteTable` ở chế độ page/limit/search, kiểm thử Chromium >20 tài khoản, page=2, reset tìm kiếm và không thay nghiệp vụ điều chỉnh số dư. UI3 đợt 3 đưa **Admin Users** và **Analytics Visitors** sang `App.ui.remoteTable` với `page/limit/q` và `days/page/limit/q`; giữ quyền, summary, realtime, API hiện có; Chromium 28 tài khoản và search + Analytics 25/lô PASS. Issue #104 **vẫn OPEN**, không tự nâng 18 installed Addons trên production.

Ngày bắt đầu: 17/10/2026. **Đang triển khai, chưa nghiệm thu toàn hệ thống.** Đích: mọi danh sách dữ liệu lớn được phân trang/cursor tại API, tải tiếp khi cuộn 80% theo từng bảng, không chỉ ẩn 10 dòng đã fetch; xem `docs/UI_CONVENTIONS.md`.

## Kiểm kê sơ bộ, tái tạo được

Lệnh `node scripts/audit-table-pagination.js` (hoặc `--json`) tìm các khai báo bảng/DataTable/infiniteTable/native list trong source first-party. Ở snapshot bắt đầu, tìm **31 file ứng viên**. Đây là **số file ứng viên, không phải số bảng đã nghiệm thu**: nhiều bảng tạo động, danh sách dạng card, APIs phân trang không liên kết table và addon cài từ bên ngoài vẫn cần kiểm kê thủ công. Thư viện Metronic, bundle vendor/build bị loại. Bảng trong template email tĩnh là ngoại lệ hợp lý.

| Nhóm                                                                                                                | Phát hiện ban đầu                                                                             | Bước tiếp theo                                                                                           |
| ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Admin users, analytics, email logs, audit, API Management, Core Platform, Trash, Credentials, Data Transfer, Docker | Đã có điểm gọi `App.infiniteTable` ở một số danh sách                                         | Đối chiếu API từng danh sách: thực tải trang hay local reveal; thử nghiệm filter/sort/retry/mobile       |
| Admin System → Email Outbox                                                                                         | Trước đây GET `/api/admin/outbox` lấy tối đa 100 bản ghi, thay toàn bộ UI khi socket cập nhật | **Đợt đầu:** thêm `limit/cursor` và cuộn lô 10; API cũ không query giữ định dạng array                   |
| Admin System/Website → Cron                                                                                         | Legacy API vẫn có fetch-all khi không truyền tham số                                          | **Đợt 2:** Cron job và lịch sử được phân trang tại API 10 dòng/lô; Website chỉ đọc 3 loại lịch cần thiết |
| Admin website/SEO, Wallets, Updates, Addon Manager, Webhooks, Security, SLO                                         | Có bảng tạo động; chưa xác nhận mỗi API có pagination                                         | Kiểm kê số bản ghi/query/filter và giới hạn từng màn hình                                                |
| Examples/Addons (OSINT, banking, QR, food-order, Telegram bot)                                                      | Bảng trong addon sample và UI riêng                                                           | Kiểm tra pagination từng addon, phân biệt bảng nhỏ cố định với lịch sử tăng vô hạn                       |
| Android Native                                                                                                      | Chưa tìm thấy `LazyColumn`/`RecyclerView` theo heuristic này                                  | Kiểm tra toàn bộ danh sách Compose khi A3/A4 hoàn thiện và device acceptance                             |

## Thay đổi đợt đầu: Email Outbox

- `GET /api/admin/outbox?limit=10` → `{items, nextCursor}` theo `_id` giảm dần, đọc `limit+1` để phát hiện trang tiếp, cursor phải là ObjectId hợp lệ. Trang sau chỉ lấy `_id < cursor` nên thêm email mới không làm lệch trang đang cuộn.
- Không thay `GET /api/admin/outbox` không query để tránh phá các caller cũ. Không thay quyền truy cập, nội dung mail hoặc cơ chế gửi.
- UI sử dụng helper Metronic sẵn có, 80% từng danh sách, spinner/retry, refresh theo `email:outbox`, cleanup observer/socket. Không tăng cursor khi API lỗi.
- Kiểm thử riêng `test/unit/email-outbox-pagination.test.js`. Phải xác nhận Fast CI và nghiệm thu trình duyệt thực trước khi khẳng định production hoàn tất.

## Chưa xong — điều kiện nghiệm thu toàn Giai đoạn 2

- [ ] Liên kết từng UI danh sách với route/service thực tế, số dòng khởi tạo, server-side/page/cursor, tìm kiếm/sort/filter, cleanup, ngoại lệ và ước lượng dung lượng.
- [ ] Xóa tất cả fetch-all trên bảng lớn (đặc biệt Cron và các module/addon nêu trên) theo từng PR nhỏ, bảo đảm quyền truy cập/index, tránh thay đổi hợp đồng API đột ngột.
- [ ] Thêm generation/abort cho các danh sách có lọc/sắp xếp; thử mất mạng, retry, cập nhật realtime và đổi tab khi đang tải.
- [ ] Chỉ bật virtual scrolling tại bảng có hàng nghìn dòng, chiều cao dòng ổn định và đã thử focus/keyboard/a11y.
- [ ] Browser acceptance vi/en, light/dark, 320/390px và desktop cho các module; Android thiết bị thật khi danh sách native sẵn sàng.
- [ ] Fast CI + exact-head GitHub CI + merge + deploy + runtime SHA/health theo quy trình; không tự chạy Full CI.

Mỗi PR ghi rõ **đã nâng cấp màn hình nào**, màn hình còn thiếu và bằng chứng kiểm thử. Không đóng Issue #104 vì chỉ hoàn thành một đợt nhỏ.

## Đợt hai — Cron jobs và lịch sử chạy

- `GET /api/admin/cron?limit=10&cursor=...&task=...` trả `items`, `nextCursor`, sắp xếp theo `name` và `_id` tăng. Bộ lọc `task` được giới hạn theo enum hiện có. Khi thiếu các tham số phân trang, API cũ vẫn trả mảng để tương thích các client cũ.
- `GET /api/admin/cron/:id/runs?paged=1&limit=10&cursor=...` trả `items`, `nextCursor`, sắp xếp theo `createdAt` rồi `_id` giảm. Request legacy không có `paged=1` tiếp tục trả mảng tối đa `limit` cũ.
- Admin → Hệ thống → Cron dùng `App.infiniteTable` 80%, chỉ tải 10 bản ghi; lịch sử của từng job cũng tải 10 bản ghi/lô, có retry và cleanup khi ẩn bảng lịch sử hoặc chuyển màn hình. Gác response bằng generation + mounted state.
- Admin → Website → Cơ bản lấy ba task `backup_cleanup`, `audit_cleanup`, `analytics_cleanup` (mỗi task `limit=1`) thay vì toàn bộ danh sách Cron. Thêm Mongo index phục vụ truy vấn `CronJob(task,name,_id)` và `CronRun(job,createdAt,_id)`; kiểm tra index tại môi trường triển khai trước nghiệm thu.
- Kiểm thử riêng `test/unit/cron-pagination.test.js`, cập nhật assertion lịch sử. Chưa nghiệm thu browser/mobile thật, chưa merge/deploy; API không phân trang cho client cũ vẫn cần audit khi các tích hợp đó mở rộng.

## Đợt ba — Wallet (Admin directory và lịch sử giao dịch)

- Rà soát xác nhận backend Wallet **đã** có server-side paging: danh sách Admin dùng `page` cố định 20, lịch sử giao dịch dùng `before` theo `sequence` cố định 20, không cần tạo endpoint mới hoặc sửa nghiệp vụ số dư.
- Bổ sung query `limit=10` (giá trị hợp lệ 1–100) cho `wallet.list` và `wallet.history`; **không thay** kích thước mặc định 20 của API legacy. Truy vấn list vẫn `.skip/.limit` và sort `_id`, history vẫn cursor `sequence` và index `{ user: 1, sequence: -1 }` duy nhất; cả hai đọc thêm một bản ghi để xác nhận `hasMore`/`next`.
- Admin → Người dùng → Ví: thay nút Trước/Sau bằng `App.infiniteTable` theo 80% từng bảng, page 10; giữ tìm kiếm, quyền và mở chi tiết, chống response cũ ghi đè sau search/đổi tab bằng generation. Socket vẫn refresh danh sách khi ví thay đổi. Page chỉ tăng sau request thành công, có spinner/retry và cleanup.
- Cả ví cá nhân và chi tiết ví trong Admin: thay nút Xem thêm bằng `App.infiniteTable` 80%, 10 giao dịch/lô; giữ số dư/revision, quyền actor của admin và cơ chế idempotency của thao tác cộng/trừ tiền. Stale load-more bị loại theo `historyGeneration`/revision; trường hợp socket update trong lúc scroll được kiểm tra riêng.
- Kiểm thử mới `test/unit/wallet-pagination.test.js` cho 27 tài khoản/giao dịch, không lặp/mất dòng, lọc/tìm kiếm, xác nhận default API cũ, validation, quyền actor admin. Browser/real-Mongo acceptance vẫn chưa thực hiện; xem Issue #104. Chỉ đánh giá virtual scrolling khi bảng có số lượng hàng đủ lớn và kết quả a11y phù hợp.

## Đợt bốn — Website configs, Addon Manager và Webhook deliveries (18/10/2026)

- **Website → Cấu hình động:** `GET /api/admin/configs?limit=10[&cursor=...]` đọc `limit + 1` theo `key` tăng, trả `{items,nextCursor}`. Mọi bản ghi đều dùng `configService.maskConfig` như API cũ — không tiết lộ token/password. UI Metronic tải tự động ở 80% từng bảng, spinner/retry, generation + cleanup. API không truyền paging tiếp tục trả mảng để tránh phá các client cũ.
- **Addon Manager:** `GET /api/admin/addons?limit=10[&cursor=...]` trả danh sách đã qua `manager.adminView`, sort `_id` tăng. UI tải 10 thẻ cấu hình/lô, không xóa/re-render thẻ cũ khi cuộn; chỉ reset sau thao tác quản trị. `App.infiniteTable` có cleanup khi rời tab; API không tham số vẫn giữ mảng cho caller legacy. Bảng báo cáo compatibility/replica mang tính tổng hợp, cần rà soát nếu hệ thống nhiều node/tiện ích hơn quy mô hiện tại.
- **Webhook → Lịch sử gửi:** `GET /api/admin/core/webhooks/deliveries?paged=1&limit=10[&cursor=...][&status=...][&endpoint=...]` dùng `createdAt,_id` giảm, đọc `limit + 1`, bỏ trường nhạy cảm (`body`, `history`, `dedupeKey`) khỏi list. Giao diện tải khi cuộn 80%, reset sau đổi bộ lọc hoặc tín hiệu Socket.IO, chống phản hồi lỗi thời, cleanup observer/socket. API cũ (`page`, `total`, `limit`) còn hoạt động. Thêm index Mongo cho thứ tự/endpoint/status; kiểm tra khi deploy.
- **Chưa trong đợt:** Bảng _Webhook endpoints_ hiện còn fetch-all để điền đầy đủ danh sách lựa chọn trong bộ lọc; cần tách endpoint selection khỏi list và nâng cấp sau. Addon compatibility report và các trang SEO/SLO/Wallet/Android/addon UI khác còn cần nghiệm thu. Không áp dụng Virtual Scrolling cho thẻ addon có chiều cao biến thiên/form/action khi chưa bảo đảm a11y.
- **Kiểm thử:** `test/unit/table-pagination-phase2-part4.test.js` bao phủ 27 configs, 24 addons, 25 deliveries, phân trang hết, bản ghi mới chen vào, cursor lỗi, quyền ẩn dữ liệu nhạy cảm/legacy và source contract. Chưa coi unit fixture là nghiệm thu real Mongo/Browser/Android. Không chạy Full CI.

### Gate Fast CI đợt 4 — lỗi nền xác nhận

- Targeted tests cho đợt 4 + webhook + helper: **10/10 PASS**.
- Fast CI local trên VPS1: syntax/Prettier/project static/release hygiene PASS; unit **55/56 PASS, 1 FAIL**. Test lỗi: `test/unit/addons.test.js` → `ERR_WORKER_INVALID_EXEC_ARGV` do `--permission` trong `services/addons/runtime.js` khi tạo `Worker`.
- Đã **tái hiện cùng lỗi trên checkout main sạch** (`bb07aa0`) với cùng file runtime SHA-256. Tạo [Issue #108](https://github.com/isbase64/myapp/issues/108) sửa sandbox Worker an toàn riêng. Không sửa sandbox/không bỏ permission flags để làm CI xanh; PR đợt 4 vẫn Draft và chờ gate.

## Đợt năm — Webhook Endpoints + bộ lọc tìm kiếm (18/10/2026)

- `GET /api/admin/core/webhooks?limit=10[&cursor=...]` trả `{items,nextCursor}`, sắp xếp `_id` giảm, chỉ đọc `limit+1`. Không trả `secretEncrypted`; API không có tham số vẫn trả `{items,events}` như cũ cho client legacy.
- `GET /api/admin/core/webhooks/events` trả danh sách sự kiện phục vụ form (không tải endpoint); `GET /api/admin/core/webhooks/options?search=...&limit=20` chỉ trả `{_id,name}` theo tiền tố tên (escape regex, tối đa 20 tùy chọn trên giao diện, tối đa 30 ở API). Người quản trị có thể tìm và lọc lịch sử theo endpoint _chưa xuất hiện_ trong lô đầu của bảng. Quyền hiện hành áp dụng cho cả 3 endpoint, không thay đổi write permissions.
- Bảng endpoint tải 10 dòng mỗi lượt qua `App.infiniteTable` ở 80%, spinner/retry và dọn observer; lịch sử gửi vẫn có phân trang cursor riêng, thay đổi bộ lọc chỉ refresh lịch sử. `GET /options` giới hạn dữ liệu để không phát tán URL hoặc signing keys.
- Socket.IO reload nhận diện cùng dữ liệu trang đầu bằng snapshot để giữ menu hành động đang mở và form chưa hoàn thành. Khi tạo/sửa/xóa hoặc người quản trị ấn Refresh, bắt buộc refresh bảng. Có generation guard cho các request đang chạy và khi rời tab. Không phải mọi thay đổi ở trang sau đều được phản ánh realtime nếu trang đầu không đổi; cần real browser acceptance cho hành vi này.
- Thêm index `{name:1,_id:1}` trên model WebhookEndpoint phục vụ chọn lọc; kiểm tra index thật ở staging trước deploy. Browser test cũ được cập nhật điều kiện đợi API `/?limit=10`; vẫn cần chạy với MongoDB test độc lập để xác thực dropdown/socket, form quyền vi/en, mobile/dark.
- Kiểm thử thêm `test/unit/webhook-endpoints-pagination.test.js` (28 endpoints, cursor, object ID, chọn lọc tên, regex injection, che khóa ký, API legacy) và HTTP assertions vào `test/integration/webhooks-mongo.test.js` (chỉ chạy trên MongoDB `app_ci` tách biệt). Đang chờ GitHub exact-head CI, real-Mongo/browser và giải quyết blocker Addon Worker ở #108.

## Đợt sáu — Addon Menu & Đặt món (source template, 18/10/2026)

- Kiểm kê: server đã có phân trang `page` cho danh sách đơn hàng và góp ý, nhưng kích thước lô cố định 30; UI Admin cũ bắt người dùng chọn Trang trước/Sau. **Không tạo endpoint mới, không thay đổi cách xử lý đơn, tự nhận đơn, thống kê, quyền hoặc trạng thái thanh toán.**
- Server hỗ trợ thêm `limit=10` (validate 1..100), mặc định vẫn 30 cho caller cũ và luồng tự nhận đơn từ socket (đang kiểm tra `items.length === 30`). Ở hai truy vấn, page skip/limit và phép tính `pages` dựa trên limit, không fetch-all.
- Giao diện Admin addon: `App.infiniteTable` tại ngưỡng 80% cho thẻ đơn hàng và thẻ góp ý, tải thêm 10/lô, append chứ không dựng lại trang thống kê mỗi khi cuộn; cleanup trên đổi tab, thay thế danh sách và unmount; giữ filter, `food-order:changed`, nút Lưu/Làm mới, retry/thông báo lỗi từ helper Metronic.
- Giữ `orderSignature` để socket refresh **không dựng lại danh sách nếu trang đầu không đổi**. Nếu trang đầu đổi, danh sách được tải lại để đồng bộ. Đây vẫn là **offset paging**, nên có khả năng trùng/lệch trang ở lưu lượng cao nếu đơn mới thêm khi đang cuộn; đánh giá chuyển sang cursor (`createdAt,_id`) ở đợt riêng khi cần. Không khẳng định đạt snapshot semantics.
- Các thẻ đơn/góp ý chiều cao biến thiên, có action và trạng thái form → **không áp dụng Virtual Scrolling** trước khi có a11y/device QA.
- Thay đổi trong `examples/addons/food-order` chỉ là **gói Addon mẫu trong repo**. Addon đã cài trên hệ thống không tự cập nhật nguồn khi deploy core; cần quy trình cập nhật gói Addon riêng, backup/kiểm thử và quyền chủ sở hữu trước khi nâng cấp bản đang sử dụng.
- Test unit: 25 đơn/góp ý qua 3 lô, validation/mặc định 30, không trùng dòng, UI load-more, feedback visibility và thống kê giữ nguyên. Chưa nghiệm thu browser/mobile, addon staging thật hoặc đường cập nhật addon hiện hữu.

## Đợt bảy — Lịch sử OSINT chung (18/10/2026)

- Rà soát 5 bộ công cụ OSINT (Sherlock, SpiderFoot, theHarvester, Amass và Epieos; cả gói hợp nhất `osint`): chúng dùng chung `examples/addons/_shared/osint.js` và `osint-ui.js`, nhưng `GET /` chỉ trả 30 lần quét gần nhất, không có cách xem bản ghi cũ hơn.
- Bổ sung `GET /api/addons/{id}/?limit=10` trả metadata công cụ, trạng thái provider, `{items,nextCursor,hasActive}`. Các lần tải sau gọi `GET /api/addons/{id}/scans?limit=10&cursor=...`, không kiểm tra lại worker health/token mỗi trang. API legacy `GET /` không tham số vẫn trả đúng danh sách tối đa 30 và metadata cũ.
- Scan history dùng cursor `createdAt,_id` giảm, query `limit + 1`, index `{owner:1,createdAt:-1,_id:-1}`, có validation (limit 1–100, cursor base64url ISO time/ObjectId) và **filter owner bắt buộc**. `result` vẫn `select:false` trong list; xem/tải kết quả chỉ qua endpoint cũ có quyền sở hữu. `hasActive` truy vấn riêng để tránh cho phép khởi tạo scan thứ hai khi active scan nằm ngoài trang đầu.
- Giao diện Metronic 8.2.1 tải 10 bản ghi/lô qua `App.infiniteTable` 80%, giữ nút refresh/hủy/xóa, không thay đổi job queue/network/permission. Khi thông báo Socket.IO nhưng page đầu không đổi, giữ danh sách đã tải/scroll hiện tại; khi mutation/force refresh, dựng lại trang một. Generation fence, destroy khi đổi trang/unmount, spinner/retry dùng helper chung.
- Có unit regression cho 26 bản ghi, timestamps trùng, thêm bản ghi mới giữa trang, tách hai owner, active scan ngoài trang đầu, contract legacy, che `result`, invalid limit/cursor, UI helper và cleanup. Chưa chạy browser/real Mongo của addon đã cài. Thay đổi này nằm ở **source addon mẫu/đóng gói**, không tự nâng cấp addon đã cài trên production; cần kiểm thử gói, dữ liệu, khả năng rollback trước nâng cấp cài đặt thực.
- Tránh Virtual Scrolling cho bảng OSINT nhỏ, có menu hành động và dữ liệu chỉ giữ 7 ngày qua TTL; chỉ áp dụng khi có bằng chứng dữ liệu lớn/khả năng truy cập phù hợp. Issue #104 vẫn OPEN.
- Đã tăng version package `osint` hợp nhất và 5 manifest legacy từ `1.0.0` lên `1.1.0`, vì addon manager yêu cầu version lớn hơn khi cập nhật gói đã cài. Đây là thay đổi **catalog/source**, không tự nâng version/data trong MongoDB production. Bản nâng cấp vẫn yêu cầu tin cậy gói (`trust`), backup, staged validation và duyệt capability theo workflow đang có.

## Đợt tám — Addon Banking: lịch sử giao dịch và lệnh chuyển khoản (18/10/2026)

- Rà soát: Banking `transactions(owner,query)` đã có cursor `_id` giảm nhưng API giới hạn 50 và UI vẫn dùng nút Xem thêm; `transfers(owner)` chỉ trả 100 lệnh gần nhất, không thể xem lệnh cũ hơn.
- Server: cho `transactions` nhận `limit` 1–100 (mặc định legacy 50), giữ bộ lọc account/from/to và `_id < before`. `transfers(owner,{limit:10,cursor:...})` trả `{items,nextCursor}`, query `owner` bắt buộc với `_id` giảm và đọc thêm một record để xác định trang tiếp theo. API `GET /transfers` không tham số vẫn trả **mảng 100 bản ghi theo `createdAt` giảm**. Không thay đổi giao dịch, số tiền, lệnh chuyển, OTP, ngân hàng, idempotency hoặc logic đối soát.
- UI Banking: dùng `App.infiniteTable` ngưỡng 80% cho bảng transaction và danh sách transfer, 10 bản ghi mỗi lần; bộ lọc lịch sử giữ nguyên, chống response cũ ghi đè sau refresh (generation), dọn observer khi rời trang; retry/spinner dùng helper chung Metronic 8.2.1. Đọc thêm transfer chỉ append, không đóng/mất form đối soát đã mở; mutation vẫn gọi `load()` để tải lại trạng thái.
- Mongo index `{owner:1,_id:-1}` cho cả Transaction/Transfer (truy vấn không làm mất filter ownership). Manifest Banking sample tăng version `1.2.0` → `1.3.0` cho khả năng nâng cấp an toàn qua addon manager. **Không tự cập nhật gói Banking đã cài ở production**.
- Unit fixture kiểm thử >100 bản ghi, thêm lệnh mới khi cuộn, owner isolation, input limit/cursor xấu, old response 50/100, helper 80%, cleanup và chuẩn đóng gói. Dữ liệu ngân hàng là nhạy cảm, cần real Mongo test database tách biệt + browser QA + kiểm tra quy trình backup/trust/rollback trước khi nâng cấp addon thực.
- Vẫn còn các addons/danh sách khác và Android Native. Không đánh dấu toàn Giai đoạn 2 hoàn tất.

## Đợt chín — Addon Telegram Bot: lịch sử gửi (18/10/2026)

- API `/api/addons/telegram-bot/deliveries` trước đây chỉ trả **100 bản ghi** theo `createdAt` giảm. Client không có tham số vẫn giữ **array tối đa 100** để tránh thay đổi hợp đồng cũ. Client mới `?limit=10&cursor=...` dùng cursor `_id` giảm, đọc `limit+1`, trả `{items,nextCursor}`; limit được kiểm tra trong khoảng 1–100, cursor chỉ chấp nhận ObjectId hex 24 ký tự. Giữ `recordsFor(settings)` để không xuất lịch sử thế hệ token/bot khác; middleware quyền admin không thay đổi. Không đọc token/secret vào danh sách, không thay luồng gửi tin hoặc webhook.
- Giao diện nhật ký **lịch sử gửi** dùng `App.infiniteTable` 80% từ Metronic, 10 bản ghi/lô và trả loading/retry status; response cũ bị bỏ theo generation, observer được destroy khi refresh/unmount. Template vi/en nói rõ lịch sử gửi có thể cuộn tải tiếp, trong khi nhật ký cập nhật nhận vẫn giới hạn 100 và cần nâng cấp riêng.
- Gói Addon mẫu tăng version từ `1.1.0` lên `1.2.0` cho nâng cấp được xác nhận qua addon manager. Không tự nâng cấp Addon đã cài production. Test HTTP fixture 123 bản ghi qua 13 trang, insert mới giữa trang, tách thế hệ bot, quyền admin và legacy response; regression Telegram hiện có được giữ.
- Bảng chat + cập nhật nhận hiện vẫn có giới hạn 100, phụ thuộc cách chọn đối tượng broadcast và `_id` loại Mixed; cần thiết kế cursor/selection an toàn trước khi chuyển sang remote paging. Virtual Scrolling không dùng cho một bảng nhật ký chỉ 10 dòng/lô nếu chưa có nhu cầu và nghiệm thu a11y.

## Đợt mười — Telegram Bot nhật ký cập nhật nhận (18/10/2026)

- **Vấn đề:** API `GET /api/addons/telegram-bot/updates` chỉ trả 100 sự kiện, giao diện chỉ cuộn cục bộ trong 100 sự kiện này. Schema `_id` là Mixed: bản cũ lưu số nguyên Telegram `update_id`, bản mới lưu chuỗi `{sha256-giao-thế-hệ}:{update_id}`. Dùng ObjectId cursor hoặc `$lt` query thường sẽ làm mất sự kiện cũ khi cùng thời gian.
- **API:** opt-in `?limit=10&cursor=...` (1–100 bản ghi) với cursor base64url `{at:<ISO UTC>,id:<number|string>}` được kiểm tra rõ kiểu, giới hạn độ dài. Sort `{createdAt:-1,_id:-1}`, query `$and` với `recordsFor(settings)` (thế hệ bot) và `$or` theo `createdAt` cũ hơn hoặc cùng thời điểm sử dụng Mongo `$expr $lt` để so sánh ID khác kiểu theo thứ tự BSON, thay vì `$lt` query có type bracketing. Index `{generation:1,createdAt:-1,_id:-1}`; chỉ fetch `limit+1`. API không có tham số vẫn trả mảng tối đa 100 như trước, không thay quyền admin, token/secret redaction, lưu webhook hoặc dedupe.
- **UI:** dùng `App.infiniteTable` 80% trên bảng nhật ký cập nhật nhận, 10 dòng/lô, trạng thái loading/retry và generation guard/cleanup. Tiếp tục sử dụng helper tương tự lịch sử gửi của PR #115; template vi/en chỉnh thông báo. Version Addon mẫu Telegram `1.2.0 → 1.3.0` để nâng cấp **có kiểm soát**, không tự cập nhật gói đã cài.
- **Kiểm thử:** fixture HTTP 127 sự kiện lẫn ID số/chuỗi và các timestamp trùng nhau, xác minh không lặp/mất, thêm sự kiện mới giữa các trang, bot-generation isolation, quyền admin, giới hạn API cũ, validation cursor, che token và UI lifecycle. Đây là kiểm thử giả lập MongoDB semantics; **MongoDB staging thật với index và `$expr` cùng browser/mobile acceptance vẫn phải làm** trước khi merge/deploy.
- **Chưa trong đợt:** 100 chat gần đây phục vụ chọn đối tượng broadcast; cần bảo toàn checkbox đã chọn và kết quả tìm kiếm trước khi chuyển sang phân trang server. Không chạy Full CI.

## Đợt mười một — Telegram Chats + chọn người nhận Broadcast (18/10/2026)

- **Trước đây:** `GET /api/addons/telegram-bot/chats` trả mảng tối đa 100 chat theo `lastSeenAt`; giao diện vẫn nạp cả mảng và cuộn cục bộ, khiến không thể tìm hoặc chọn chat cũ hơn. Cả bảng chat quản trị và checkbox chọn chat phát tin cùng sử dụng mảng này.
- **Backend:** opt-in `/chats?limit=10[&cursor=...][&search=...]` trả `{items,nextCursor}`. Giữ API cũ không tham số trả array tối đa 100. Truy vấn giới hạn `limit=1..100`, search tối đa 100 ký tự, prefix regex escape để chống regex injection, lọc theo chat ID/tên/username; chuẩn hóa index `{generation:1,lastSeenAt:-1,_id:-1}`. Cursor URL-safe `{at,id}` dùng `lastSeenAt,_id` và Mongo `$expr $lt` cho `_id` Mixed kiểu số legacy và chuỗi có generation. Mọi truy vấn vẫn bắt buộc `recordsFor(settings)` để giới hạn thế hệ bot; không trả token, không thay gửi tin/broadcast/permissions.
- **Giao diện:** hai bảng danh sách chat và chọn người nhận cùng chia sẻ duy nhất một `chatCursor` và một `chatPending` request. Cuộn ở bảng nào cũng append 10 chat vào cả hai, không gửi hai request trùng; sử dụng `App.infiniteTable` Metronic 8.2.1, ngưỡng 80%, spinner/retry và generation cleanup. Hai ô tìm kiếm vi/en đồng bộ trên tab Broadcast và Chat. `selected` là `Set` độc lập với trang dữ liệu; checkbox/menu được đồng bộ sau tải thêm, tìm kiếm, làm mới; validation tối đa 20 người nhận và danh sách ID thủ công không thay đổi. Socket refresh so sánh snapshot 10 chat đầu: nếu không thay đổi, giữ các bảng đã cuộn và lựa chọn. Nếu thay đổi, tải lại trang đầu nhưng **không xóa `selected`**.
- Manifest Addon Telegram sample tăng từ `1.3.0` lên `1.4.0` cho explicit upgrade. Không tự nâng Addon đã cài production và không thay số lượng phát tin tối đa 20.
- **Unit/HTTP regression:** 127 chat có `_id` Mixed và timestamp trùng; insert mới khi paging, không bỏ sót/lặp; tìm chat nằm ngoài 100 bản ghi, tiền tố tên/chatId/username, regex injection, 403 không phải admin, cursor sai, khả năng chọn người nhận duy trì xuyên hai bảng. **Cần chạy Mongo staging thật để nghiệm thu `$expr` và index**; browser vi/en light/dark 320/390 desktop, socket thay đổi khi đang cuộn, tìm kiếm/broadcast confirm, addon sample upgrade/rollback còn chờ.
- **Virtual Scrolling:** chưa áp dụng cho hai bảng có menu/checkbox cần giữ state; chỉ cân nhắc sau browser/a11y evidence và khi số dòng đủ lớn. Issue #104 giữ mở.

### Telegram Browser Acceptance — isolated targeted workflow

- Bài thử `test/browser/telegram-broadcast-selection.browser.test.js` render EJS Telegram thật (vi/en), chạy JS `ui.js` thật trên Chrome headless với API fake chỉ dành cho test (không cần Telegram token, không gọi endpoint production).
- Kiểm tra 390px tiếng Việt / 320px tiếng Anh: 10 chat đầu, hai bảng share một request tải tiếp khi cuộn 80%, chọn chat trang 1 và trang 2, tìm chat trang xa vẫn giữ 2 lựa chọn, clear bộ lọc và đổi tab, refresh socket không đổi vẫn giữ 20 bản ghi đã tải, không phát tin thật, cleanup khi rời trang và không có pageerror.
- Workflow `.github/workflows/telegram-phase2-browser.yml` chỉ target kiểm thử UI Telegram, **không phải Full CI**; PR test riêng xếp sau #117 để chạy không auto-merge vào main. Merge/gate của package Telegram vẫn cần xác minh bản Addon thực và đúng phiên bản đã cài.

## Đợt mười hai — QR Studio quản lý mã QR

- QR Studio backend đã có server-side `page/limit`, mặc định 24. Giao diện Admin quản lý trước đây chỉ đọc trang đầu. Đã chuẩn hóa giao diện qua `App.infiniteTable` 80%, 10 thẻ/lô, dựa trên `result.total`, giữ filter tìm kiếm/loại/thư mục; request lỗi có spinner và Retry, lọc hoặc rời tab huỷ observer và dùng `generation` loại response cũ.
- Mọi action chỉnh sửa/tắt/bật/nhân bản/chuyển quyền/xóa vẫn ở thẻ QR hiện có và refresh danh sách sau mutation; không sửa nghiệp vụ tạo QR hoặc tracking. Sort server ổn định `updatedAt,_id` giảm, có index `{owner:1,updatedAt:-1,_id:-1}`. Vì dùng offset, có thể có dịch trang khi đồng thời cập nhật nhiều QR; cần đánh giá cursor riêng nếu tải cực lớn.
- Giữ API legacy `page=1,limit=24` và phân quyền theo `owner`; version QR Studio mẫu `1.4.0` → `1.5.0`, không tự cập nhật Addon đã cài. Chưa Virtual Scrolling vì thẻ QR cao biến thiên và có menu thao tác. Browser/QA addon cài và backup/rollback trước phát hành.

### Ghi chú phiên bản Food Order trong release Addon

- Addon Food Order đang cài ở production có manifest `1.10.0` (đã kiểm tra chỉ-đọc, không đọc dữ liệu đơn). Gói nguồn phân trang trước đây cũng `1.10.0`, nên trong release tăng thành `1.11.0` để quản lý nâng cấp theo semver. **Chỉ gói mẫu/source**, không nâng gói đang cài khi deploy core. Việc nâng cấp thực phải dùng addon manager, tạo backup/trust/rollback và nghiệm thu trên staging, bảo toàn dữ liệu đơn hàng.

# Giai đoạn 2 — kiểm kê bảng và phân trang thật (Issue #104)

Ngày bắt đầu: 17/10/2026. **Đang triển khai, chưa nghiệm thu toàn hệ thống.** Đích: mọi danh sách dữ liệu lớn được phân trang/cursor tại API, tải tiếp khi cuộn 80% theo từng bảng, không chỉ ẩn 10 dòng đã fetch; xem `docs/UI_CONVENTIONS.md`.

## Kiểm kê sơ bộ, tái tạo được

Lệnh `node scripts/audit-table-pagination.js` (hoặc `--json`) tìm các khai báo bảng/DataTable/infiniteTable/native list trong source first-party. Ở snapshot bắt đầu, tìm **31 file ứng viên**. Đây là **số file ứng viên, không phải số bảng đã nghiệm thu**: nhiều bảng tạo động, danh sách dạng card, APIs phân trang không liên kết table và addon cài từ bên ngoài vẫn cần kiểm kê thủ công. Thư viện Metronic, bundle vendor/build bị loại. Bảng trong template email tĩnh là ngoại lệ hợp lý.

| Nhóm | Phát hiện ban đầu | Bước tiếp theo |
| --- | --- | --- |
| Admin users, analytics, email logs, audit, API Management, Core Platform, Trash, Credentials, Data Transfer, Docker | Đã có điểm gọi `App.infiniteTable` ở một số danh sách | Đối chiếu API từng danh sách: thực tải trang hay local reveal; thử nghiệm filter/sort/retry/mobile |
| Admin System → Email Outbox | Trước đây GET `/api/admin/outbox` lấy tối đa 100 bản ghi, thay toàn bộ UI khi socket cập nhật | **Đợt đầu:** thêm `limit/cursor` và cuộn lô 10; API cũ không query giữ định dạng array |
| Admin System/Website → Cron | Legacy API vẫn có fetch-all khi không truyền tham số | **Đợt 2:** Cron job và lịch sử được phân trang tại API 10 dòng/lô; Website chỉ đọc 3 loại lịch cần thiết |
| Admin website/SEO, Wallets, Updates, Addon Manager, Webhooks, Security, SLO | Có bảng tạo động; chưa xác nhận mỗi API có pagination | Kiểm kê số bản ghi/query/filter và giới hạn từng màn hình |
| Examples/Addons (OSINT, banking, QR, food-order, Telegram bot) | Bảng trong addon sample và UI riêng | Kiểm tra pagination từng addon, phân biệt bảng nhỏ cố định với lịch sử tăng vô hạn |
| Android Native | Chưa tìm thấy `LazyColumn`/`RecyclerView` theo heuristic này | Kiểm tra toàn bộ danh sách Compose khi A3/A4 hoàn thiện và device acceptance |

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
- **Chưa trong đợt:** Bảng *Webhook endpoints* hiện còn fetch-all để điền đầy đủ danh sách lựa chọn trong bộ lọc; cần tách endpoint selection khỏi list và nâng cấp sau. Addon compatibility report và các trang SEO/SLO/Wallet/Android/addon UI khác còn cần nghiệm thu. Không áp dụng Virtual Scrolling cho thẻ addon có chiều cao biến thiên/form/action khi chưa bảo đảm a11y.
- **Kiểm thử:** `test/unit/table-pagination-phase2-part4.test.js` bao phủ 27 configs, 24 addons, 25 deliveries, phân trang hết, bản ghi mới chen vào, cursor lỗi, quyền ẩn dữ liệu nhạy cảm/legacy và source contract. Chưa coi unit fixture là nghiệm thu real Mongo/Browser/Android. Không chạy Full CI.

### Gate Fast CI đợt 4 — lỗi nền xác nhận

- Targeted tests cho đợt 4 + webhook + helper: **10/10 PASS**.
- Fast CI local trên VPS1: syntax/Prettier/project static/release hygiene PASS; unit **55/56 PASS, 1 FAIL**. Test lỗi: `test/unit/addons.test.js` → `ERR_WORKER_INVALID_EXEC_ARGV` do `--permission` trong `services/addons/runtime.js` khi tạo `Worker`.
- Đã **tái hiện cùng lỗi trên checkout main sạch** (`bb07aa0`) với cùng file runtime SHA-256. Tạo [Issue #108](https://github.com/isbase64/myapp/issues/108) sửa sandbox Worker an toàn riêng. Không sửa sandbox/không bỏ permission flags để làm CI xanh; PR đợt 4 vẫn Draft và chờ gate.

## Đợt năm — Webhook Endpoints + bộ lọc tìm kiếm (18/10/2026)

- `GET /api/admin/core/webhooks?limit=10[&cursor=...]` trả `{items,nextCursor}`, sắp xếp `_id` giảm, chỉ đọc `limit+1`. Không trả `secretEncrypted`; API không có tham số vẫn trả `{items,events}` như cũ cho client legacy.
- `GET /api/admin/core/webhooks/events` trả danh sách sự kiện phục vụ form (không tải endpoint); `GET /api/admin/core/webhooks/options?search=...&limit=20` chỉ trả `{_id,name}` theo tiền tố tên (escape regex, tối đa 20 tùy chọn trên giao diện, tối đa 30 ở API). Người quản trị có thể tìm và lọc lịch sử theo endpoint *chưa xuất hiện* trong lô đầu của bảng. Quyền hiện hành áp dụng cho cả 3 endpoint, không thay đổi write permissions.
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

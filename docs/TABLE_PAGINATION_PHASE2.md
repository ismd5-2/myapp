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

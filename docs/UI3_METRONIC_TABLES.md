# UI3 — Khởi tạo DataTables + Remote Pagination + Infinite Scroll 80%

**Repository:** isbase64/myapp. **Base:** `main@ecba122`. **Liên kết:** [Issue #104](https://github.com/isbase64/myapp/issues/104). **Trạng thái:** giai đoạn đầu, chưa hoàn tất UI3 trên toàn hệ thống và chưa triển khai production.

## 1. Phân quyền sở hữu state (không có hai paginator)

| Loại bảng                             | Điều khiển cuộn/phân trang                                          | Tải tài nguyên                                      | Nên dùng                            |
| ------------------------------------- | ------------------------------------------------------------------- | --------------------------------------------------- | ----------------------------------- |
| Dữ liệu nhiều, API hỗ trợ cursor/page | `App.ui.remoteTable`, bên trong chỉ tạo **một** `App.infiniteTable` | Metronic shell đang có, không tự thêm DataTables    | Mặc định cho bảng/danh sách mới     |
| Tĩnh, nhỏ, đã giới hạn tại nguồn      | `App.ui.staticDataTable`                                            | Lazy-load `datatables.bundle.css/js` Metronic 8.2.1 | Khi cần tìm kiếm/sắp xếp tại client |
| Bảng từ addon cũ đã ổn định           | `App.infiniteTable` hiện tại                                        | Không thay đổi tự động                              | Chuyển dần theo Issue #104          |
| Nhiều nghìn hàng, cao đều             | Thiết kế riêng sau performance/a11y measurement                     | Chưa bật virtual scroll                             | Chưa nằm trong đợt khởi tạo         |

**Không kết hợp** DataTables nội bộ với `App.infiniteTable` trên cùng bảng. Không tải tất cả records vào DOM để ẩn/hiện 10 dòng rồi tự gọi là server-side pagination.

## 2. API component dùng chung

`App.ui.remoteTable({target,mode,limit,fetchPage,append,query?,reset?,onEmpty?,onError?,isActive?,owner?})`:

- Mặc định **10 bản ghi/lô**, kiểm soát khoảng 1–100; theo dõi scroll qua `App.infiniteTable` ngưỡng **80%** của bảng.
- Chế độ `cursor`: hợp đồng `{items,nextCursor}`; cursor không tiến hoặc sai hợp đồng gây lỗi và Retry (không tăng trang). Chế độ `page`: `{items,total}` hoặc `{items,hasMore}`.
- `reload(query)`: abort request cũ, tăng generation, xóa DOM/bộ đếm/cursor, tạo một observer mới; callback cũ dù không chịu abort cũng không được render dữ liệu cũ.
- Request thành công nhưng `append` lỗi thì không được tăng cursor/page. Khi thất bại, dùng spinner + nút Retry Metronic của `App.infiniteTable`; không retry vô hạn.
- `destroy()`: abort request đang tải, hủy observer/listeners; `owner.onCleanup` có thể nhận `destroy` để tự dọn khi chuyển route.
- `fetchPage` nhận `{cursor,page,limit,query,signal}` và phải truyền `signal` vào API GET. Không tự gắn URL/API từ DOM, không đổi grant/owner validation ở backend.

`App.ui.staticDataTable(table, options)`:

- Chỉ cho bảng DOM static; lazy-load bundle DataTables gói sẵn, dùng tìm kiếm/sắp xếp client. Mặc định tắt client paging vì danh sách đã giới hạn.
- Từ chối `ajax`, `serverSide` hoặc `paging` ở adapter này, từ chối bảng có `data-app-infinite-remote` và instance plugin trùng.
- `destroy()` hủy instance; owner lifecycle có thể đăng ký cleanup. **Đây không phải cách thay thế phân trang API cho bảng lớn.**

Ví dụ:

```js
const pager = App.ui.remoteTable({
  target: tbody,
  mode: "cursor",
  limit: 10,
  fetchPage: ({ cursor, limit, signal }) => {
    const query = new URLSearchParams({ limit: String(limit) });
    if (cursor) query.set("cursor", cursor);
    return App.request("/api/admin/configs?" + query, { signal }).then(r => r.data);
  },
  append: items => items.forEach(renderRow),
  onEmpty: () => showEmptyState()
});
// Sau bộ lọc thay đổi: await pager.reload({ search: search.value });
// Khi rời trang: pager.destroy();
```

## 3. Pilot hoàn thành trong đợt khởi tạo

- **Admin → Website → Cấu hình** (`public/js/admin/website.js`): thay logic cursor/thêm trang riêng bằng `App.ui.remoteTable`. Không đổi API `GET /api/admin/configs?limit=10&cursor=...`, không thay phân quyền/hiển thị secret, không thay form mutate hoặc action menu.
- Chromium authenticated fixture VPS2 đã kiểm tra >27 records trong MongoDB, **trang đầu đúng 10**, cuộn viewport 390px nạp trang kế bằng cursor và chuyển sang tab Website dọn sentinel/observer.
- Test `test/browser/ui3-remote-table.browser.test.js`: cursor 26 bản ghi, lỗi mạng rồi retry, trang cuối, đổi query khi pending, abort, phân trang offset/page, không request trùng.
- Test `test/browser/ui3-datatables.browser.test.js`: tải **bundle Metronic DataTables thật**, tìm kiếm 3 dòng tĩnh, 1 lần JS/CSS, không song song paging, cleanup plugin.
- Ma trận kiểm kê tái tạo bằng `node scripts/audit-ui3-tables.js --write`: [UI3_TABLE_INVENTORY.md](UI3_TABLE_INVENTORY.md).

### Đợt 2 — Admin Wallets

- **Admin → Ví người dùng** (`public/js/admin/wallets.js`): thay bộ đếm page và `App.infiniteTable` trực tiếp bằng `App.ui.remoteTable({ mode: "page", limit: 10 })`. Giữ nguyên endpoint `GET /api/admin/wallets?page=&limit=&search=`, quyền `wallets.read/write`, search, realtime, xem chi tiết, form điều chỉnh, recent-auth, idempotency key và sự kiện ví.
- `test/browser/ui3-wallets.browser.test.js`: MongoDB fixture có 27 tài khoản + Admin, xác nhận remote paging 10 dòng, cuộn trang kế, search lọc bản ghi ở trang xa và reset trang 1, không overflow ở viewport 390px.
- `test/browser/wallet.test.js` là bài hồi quy nghiệp vụ riêng. Trong VPS2 hiện bài này **timeout tại dòng 82 sau thao tác điều chỉnh số dư**, và đối chứng cùng Mongo replica-set trên **main@ecba122 chưa có UI3** cũng timeout giống hệt. Không coi bài này PASS; không sửa nghiệp vụ tài chính trong UI3 khi chưa xác định nguyên nhân. Test pagination riêng ở trên PASS.
- Cả hai pilot Configs và Wallets giờ dùng cùng một state owner; khi rời màn hình/dừng module đều hủy pager/observer và bỏ request cũ qua AbortController/generation.

### Đợt 3 — Admin Users và Analytics Visitors

- **Admin → Users** (`public/js/admin/users.js`): dùng `App.ui.remoteTable({mode:"page",limit:TABLE_PAGE_SIZE})` thay bộ đếm trang và observer riêng; giữ nguyên summary, presence, editor, permission, account-control actions và `/api/admin/users?page=&limit=10&q=`. Khi search/mutation gọi `reload`, helper abort request cũ và chỉ append dữ liệu đúng bộ lọc.
- **Admin → Analytics Visitors** (`public/js/admin/analytics.js`): dùng cùng một remote pager với `limit:25`, endpoint `/api/admin/analytics/visitors?days=&page=&limit=25&q=`. Tìm kiếm 300ms debounce, realtime refresh qua `reload`, cleanup khi đổi phạm vi ngày/tab. Không thay KPI/charts/top pages vì đây là các aggregate hữu hạn, không áp dụng DataTables.
- **Chromium authenticated** `test/browser/ui3-users.browser.test.js`: 28 tài khoản, trang đầu 10 dòng, scroll trang 2, tìm kiếm bản ghi ở trang xa và đổi từ khóa, summary vẫn hiển thị, 390px không tràn ngang. Sau đó chuyển Analytics, xác nhận remote pager và request API `limit=25`, reload bộ lọc. Không ghi dữ liệu production.
- Unit contracts cập nhật cho `test/unit/table-infinite-scroll.test.js`, `test/unit/admin-mobile-load-more.test.js` và `test/unit/ui3-table-contract.test.js` để kiểm tra helper mới mà vẫn giữ legacy system/email tables.


### Đợt 4 — Admin System và Docker history (VPS2, PR Draft)

- **System → Cron Jobs:** giữ GET /api/admin/cron?limit=10&cursor=; danh sách chính chuyển sang App.ui.remoteTable. Lịch sử Cron Runs giữ paged=1 và cursor riêng theo từng job. Đóng history hoặc rời tab phải abort/destroy, không chia sẻ pagination owner giữa các bảng.
- **System → Emails:** giữ GET /api/admin/emails?limit=10&before=, chuyển từ emailCursor + App.infiniteTable tự quản sang remote pager; nút xem chi tiết, nội dung email và permission hiện có không đổi.
- **Docker → Operations & Build:** API GET không tham số vẫn trả mảng 30 bản ghi cho client cũ. GET có limit=10 và cursor (ObjectId) trả {items,nextCursor}, lọc theo req.user._id và tìm theo _id giảm dần để không lấy trùng giữa các trang. Hai panel lịch sử cùng dùng App.ui.remoteTable, socket invalidation reload + abort/generation, cleanup rời panel; giữ nguyên preview/confirm/recent-auth/execute/watch.
- **Ngoại lệ:** Docker Inventory hiện dùng paging nội bộ từ host agent để tạo snapshot container, rồi lọc/hiển thị client-side. Chưa được chứng nhận là server-side pagination dữ liệu lớn trong UI3; không đổi luồng điều khiển Docker cho tới khi thiết kế API riêng.
- **Browser verification:** test/browser/ui3-system.browser.test.js tạo 26 Cron jobs, 26 Cron runs, 26 Email logs, 26 Operations và 26 Build jobs trên Mongo fixture VPS2; xác nhận API cursor và scroll. Lưu log /tmp/ui3-system-docker-browser-final.log; không kiểm thử dữ liệu production.

### Đợt 5 — Cache ngôn ngữ AJAX và Database Workbench (VPS2)

- **Ngôn ngữ:** hydratePage() không gọi App.refreshTranslations khi chuyển trang AJAX. Dictionary global có sẵn từ dữ liệu SSR được giữ trong RAM; public/js/i18n.js lưu riêng mã ngôn ngữ vào localStorage (app:i18n:v1:<lang>), hỗ trợ fallback khi thiếu embedded, không tự gọi API mỗi lần mở tab.
- **Tính mới của bản dịch:** một lượt full navigation luôn ưu tiên bundle SSR và ghi đè cache; sửa nội dung ở Admin → Language Editor vẫn gọi App.refreshTranslations() có chủ đích sau mutation để ghi đè cache, không làm stale vi/en. Trình duyệt chặn/quá dung lượng localStorage vẫn hoạt động nhờ RAM/SSR.
- **Database Workbench:** Query (POST read-only với cursor/limit=10) và Advisor → Index Usage (GET cursor/limit=10) chuyển về App.ui.remoteTable, vẫn duy trì API server-side, filter/signal, 80% scroll, abort/generation, retry và cleanup. Aggregate limit=20 và index list limit=100 là truy vấn bounded; không áp dụng thêm paginator. Database Explorer/Documents vẫn cần rà soát sâu riêng, không tuyên bố UI3 Database đã nghiệm thu toàn bộ.
- **Nghiệm thu:** unit i18n (test/unit/frontend-i18n.test.js), contract UI3, browser AJAX Users và DB3 Workbench trên dữ liệu fixture. Không cập nhật sản xuất, không Full CI.

### Đợt 6 — Outbox & Audit Log (VPS2)

- **Admin → System → Email Outbox:** duy trì API cursor \`GET /api/admin/outbox?limit=10&cursor=...\`, chuyển state/observer/abort/retry vào \`App.ui.remoteTable\` duy nhất. \`email:outbox\` và reconnect dùng \`reload()\`; giữ nguyên đọc chi tiết, modal Metronic, lệnh gửi lại, gửi ngay, hủy, xóa và tất cả guard xác nhận. Legacy API không có tham số vẫn trả array.
- **Admin → System → Audit:** duy trì bộ lọc \`resource/action/actor/requestId/target/from/to\` qua \`remoteTable.reload(query)\`, cursor server và dòng chi tiết/mobile; sự kiện \`admin:audit\` và reconnect đồng bộ lại danh sách từ trang đầu, không còn bộ đếm cursor/busy/generation DOM riêng. Khi rời tab, hủy pager và tháo socket listeners.
- **Nghiệm thu:** API cursor Outbox, audit sanitizer, hợp đồng remoteTable, Chromium với 27 outbox + 27 audit documents trên fixture MongoDB tách biệt. Đảm bảo trang đầu 10 dòng, cuộn 80% nạp tiếp, bộ lọc reset, tháo listeners khi chuyển tab. Không gọi các API mutate email trong nghiệm thu.
- **Ngoại lệ đang theo dõi:** System Tasks hiện là realtime snapshot tối đa 50 job, đồng bộ Socket.IO; chưa chuyển thành lịch sử phân trang. Cần tách API lịch sử khỏi snapshot summary để tránh xung đột giữa cập nhật tiến độ realtime và lịch sử cũ. Không tuyên bố toàn bộ System hoàn thành.

### Đợt 7 — System Tasks và Database Explorer (VPS2)

- **System Tasks:** Giữ \`GET /api/admin/system/tasks\` và Socket.IO \`system:tasks-watch\` snapshot realtime cho summary/progress. Bổ sung \`GET /api/admin/system/tasks/history?limit=10&cursor=\` read-only, ObjectId giảm dần, \`{items,nextCursor}\`; dùng \`App.ui.remoteTable\` 10 tác vụ/lượt, 80% cuộn. Tiến độ trên các hàng đang hiển thị được cập nhật từ snapshot realtime mà không reset phân trang; khi có tác vụ mới thì reload trang đầu. Các API task execution/lease không thay đổi. \`signal\`, cleanup socket và pager khi rời tab.
- **Database Explorer:** Hai danh sách databases và collections đã có GET server-side cursor, nay chuyển về \`App.ui.remoteTable\` lần lượt 30/20 hàng mỗi lần. Tìm kiếm dùng debounce và \`reload(query)\`, abort/generation guard; không gọi API ghi, không dùng client-side paging. Giữ nguyên privilege scope và luồng mở Workbench/Governance.
- **Nghiệm thu:** unit hợp đồng UI3 + system tasks; Chromium System Tasks 27 bản ghi, cuộn trang kế, tiến độ realtime 57% không mất trang đã tải, tác vụ mới xuất hiện và dọn socket listener; Chromium Database Explorer 27+ collections vi/1280 và en/390, page 2, lọc/mở Workbench và masking. MongoDB fixture biệt lập trên VPS2.
- **Còn lại:** Docker Inventory host-agent snapshot (cần bảo toàn giám sát realtime/compat legacy trước khi chuyển API), User Dashboard, 18 installed Addons runtime và Android Native cùng matrix visual/production; UI3 vẫn Draft.

### Đợt 8 — Docker Inventory server cursor + metadata watch (VPS2)

- **API tương thích:** \`GET /api/admin/core/docker/inventory\` không có tham số vẫn trả snapshot host-agent đầy đủ (tối đa 20 × 100 host page), giữ \`docker.read\` và phân quyền cũ.
- **API remote mới:** \`GET /api/admin/core/docker/inventory?limit=10&cursor=...&q=...&state=...&project=...\` chỉ trả \`{items,nextCursor,filteredTotal,status,total,host,collectedAt,hasMore,projects}\`. Lọc trên snapshot đã được agent thu thập ở server, sắp xếp theo containerId cố định để phân trang không bị trùng trong tình huống host update. Đây không phải MongoDB query; cần lưu ý snapshot của host có thể đổi giữa các lần tải và agent có giới hạn 2000 container.
- **Socket.IO backward-compatible:** watch \`true\` giữ payload full cho client cũ; watch \`"summary"\` chỉ gửi metadata và danh sách project để giao diện mới reload qua API trang đầu mỗi kỳ cập nhật; dừng theo \`false\`. Giữ authorization \`docker.read\` và reconnect.
- **Frontend:** chuyển khỏi bộ đếm \`shown/filtered\`, chỉ một \`App.ui.remoteTable\` (10 dòng, cuộn 80%, abort/retry, cleanup). Giữ thao tác approval/run/build, Docker logs/details và menu hành động, không thay đổi cơ chế quản lý Docker.
- **Nghiệm thu:** unit service cursor/filter/legacy/summary watch và Chromium UI 27 container, page 2, filter state, metadata Socket.IO, viewport 390px, cleanup. Không gọi Docker mutable operations.

### Đợt 9 — Tài khoản người dùng / Activity (VPS2)

- **Profile → Hoạt động:** giữ API cá nhân \`GET /api/auth/activity?limit=25&before=...\`, chỉ lấy dữ liệu của \`req.user._id\`. Frontend \`public/js/profile-activity.js\` sử dụng \`App.ui.remoteTable\` cursor 25/lượt, auto-load tại 80%, abort/generation và cleanup; bỏ nút \`Xem thêm\`.
- **Realtime:** \`account:activity\` chỉ prepend sự kiện mới (dedupe theo id), không làm mất các trang cũ. Socket reconnect \`reload()\` từ trang đầu và hủy listeners khi rời tab. Không thay đổi recording, retention, masking hay quyền truy cập.
- **Nghiệm thu:** unit \`test/unit/user-activity.test.js\`; Chromium \`test/browser/ui3-profile-activity.browser.test.js\` với 53 events, 390px, cursor page2, event mới qua Socket.IO, cleanup. Không đụng dữ liệu user production.
- **UI3 chưa hoàn tất:** các luồng còn lại (User Wallet/affiliate/cart, 18 Addons installed runtime, Android Native, matrix visual/production), cần kiểm tra theo module trước khi tuyên bố xong.

### Đợt 16 — Core API Management (VPS2)

- Bảng API Management sử dụng `App.ui.remoteTable` mode `page`, 10 dòng mỗi lượt, tự tải 80% và API `page/limit/status/user/scope` đã có. Trạng thái trang, filter, abort, retry và cleanup do một pager sở hữu.
- Giữ nguyên tạo, sửa, rotate, revoke, kiểm tra quyền và chỉ hiển thị secret khi tạo/xoay. Lịch sử usage đã bounded theo giờ vẫn dùng local infinite list; không tự đổi sang server pager.
- Cập nhật test browser vào đúng route `/admin?tab=core&coreTab=api` để loại bỏ click race của navigation. Nghiệm thu tạo/sửa/xoay/revoke, xem danh sách 17 khóa và mobile 390px trên Mongo fixture VPS2.

### Đợt 17 — Webhooks Endpoint & Delivery History (VPS2, PR riêng)

- **Endpoint:** giữ API \`GET /api/admin/core/webhooks/?limit=10&cursor=...\` read-only và \`GET /api/admin/core/webhooks/options?search=...\` để tìm endpoint. Danh sách Endpoint chuyển về \`App.ui.remoteTable\` cursor, 10 dòng/lượt và Infinite Scroll 80%; một pager sở hữu abort/generation/cleanup. Kiểm tra snapshot trang đầu trên socket event để không đóng menu thao tác đang mở nếu dữ liệu không đổi; cache response snapshot để không tải lại trang đầu hai lần.
- **Delivery History:** giữ API \`GET /api/admin/core/webhooks/deliveries?paged=1&limit=10&status=&endpoint=&cursor=...\` (server cursor theo timestamp và ID), dùng \`App.ui.remoteTable\` cursor riêng; \`reload(query)\` đặt lại từ trang đầu khi đổi bộ lọc. Không sửa payload, replay, signature HMAC, endpoint secret một lần, phân quyền hay các hành động write.
- **Nghiệm thu:** \`test/browser/ui3-webhooks-paging.browser.test.js\` fixture 28 endpoints + 33 deliveries, cả hai pager, cursor page 2, filter trạng thái, 390px và AJAX cleanup. Chromium hồi quy \`test/browser/webhooks.test.js\` kiểm tra create, cancel delete, menu còn mở sau Socket.IO, reader permissions và 390px; test dùng URL \`coreTab=webhooks\` tránh race của tab click. Kiểm thử trên Mongo fixture biệt lập VPS2, không tạo endpoint production.

### Đợt 18 — Core Data Transfer History (VPS2)

- Chuyển lịch sử import/preview của Admin Core sang \`App.ui.remoteTable\`, \`mode:"page"\`, 10 dòng/lượt và ngưỡng cuộn 80%. API cũ \`GET /api/admin/core/data-transfer/history?page=&limit=\` trả \`{items,total,page,limit}\` được giữ nguyên.
- Một pager quản lý state trang, phản hồi cũ, abort/retry và cleanup. Socket \`account:data-transfer\`, nút refresh và reconnect gọi \`reload()\`. Bảng preview tối đa 500 bản ghi là dữ liệu bounded, vẫn giữ local infinite, không cần thêm API mới.
- Nghiệm thu mới: \`test/browser/ui3-data-transfer-history.browser.test.js\` với 27 plans + 1 realtime mới trên Mongo fixture, trang 2, mobile 390, cleanup. Contract UI3, Fast CI trên VPS2. **Hồi quy đầy đủ PASS:** test/browser/data-transfer.test.js với preview, xác nhận, Apply 12 Feature Flags, export, reader ACL và mobile. Bài test cuộn nút Export ra khỏi vùng che của mobile bottom navigation trước khi click.

### Đợt 12 — Deposit History người dùng và Admin (VPS2, PR Draft)

- \`public/js/deposits.js\` dùng chung ở \`/wallet/deposits\` và Admin Deposits. Chuyển history list từ cursor + nút tải thêm thủ công sang **một \`App.ui.remoteTable\`**, 20 bản ghi/lần, tải tự động khi cuộn 80%, abort/cleanup, lọc trạng thái giữ cursor qua \`before=ObjectId\`.
- Socket.IO \`deposit:changed\` và \`admin:deposit-changed\` gom lượt cập nhật để tránh refresh đua nhau; nút Refresh dùng lại cùng pager. Giữ nguyên thao tác tạo/duyệt/hủy, \`ensureRecentAuth\`, idempotencyKey, giao diện settings và chính sách quyền.
- **Nghiệm thu mới:** \`test/browser/ui3-deposits.browser.test.js\`, Mongo replica set fixture 43 yêu cầu, vi/390, user/Admin 20 dòng/trang, tải trang 2, sự kiện realtime mới, cleanup và không overflow, PASS 1/1.
- **Hồi quy tài chính đầy đủ PASS:** test/browser/wallet-deposits.test.js kiểm tra vi/en 390/1280, tạo và duyệt có recent-auth, không cộng tiền khi hủy, chống cộng trùng, realtime, retry khi mất phản hồi và ACL read-only. Bài test cuộn nút duyệt vào hit area nhìn thấy thực sự để tránh fixed mobile bottom nav che điểm click.

### Đợt 10 — Admin Addons installed runtime (VPS2, PR tách riêng)

- **Kiểm kê thực tế:** ngày 23/10/2026 kiểm tra read-only collection \`Addon\` trên MongoDB production VPS1: **18 Addons cài đặt, 18 đang bật**. Đây là installed runtime, không suy từ \`examples/addons\`. Không đọc/ghi cài đặt bí mật, không thay dữ liệu addon production.
- **UI:** \`public/js/addon-manager.js\` chuyển danh sách cài đặt sang **một \`App.ui.remoteTable\`** (\`mode:"cursor"\`, 10 addon/lượt, tự tải khi scroll 80%, abort signal, retry, destroy). API \`GET /api/admin/addons?limit=10&cursor=...\` đã có sẵn; không sửa endpoint và không thay nghiệp vụ install/uninstall/enable/disable/trust/setting/presentation/backup.
- **Chromium fixture:** \`test/browser/ui3-addon-runtime.browser.test.js\` kiểm tra 27 Addons phân trang theo cursor, viewport 390, không trùng card và cleanup sau khi chuyển tab. \`test/browser/addon-governance-admin.test.js\` hồi quy hiển thị trust/budget/quarantine với vi/en trên mobile.
- **Ranh giới:** UI3 vẫn còn 18 Addons *riêng* cần đánh giá các bảng nội bộ khi đang được cài đặt; việc chuẩn hóa danh sách cài đặt trong Admin không chứng minh các bảng của từng Addon đã đạt.

### Đợt 19 — Admin Credentials (VPS2, PR độc lập)

- **Ưu tiên Admin trước hệ thống khác và cuối cùng Addons nội bộ.** Core → Credentials là bảng có sẵn server pagination 10 mục/trang, filter provider + search. Chuyển từ state tự quản \`page/loading/pending/total\` và \`App.infiniteTable\` sang một \`App.ui.remoteTable({mode:"page",limit:10})\` để ổn định phân trang 80%, abort, retry, cleanup và không tạo owner thứ hai.
- **Không đổi secret backend:** giữ mask, version optimistic concurrency, recent auth/confirm, protect/encrypt, validate, update, ACL \`secrets.read/secrets.write\`, không đưa raw credentials vào browser list, không đổi API; các provider options vẫn lấy từ metadata server.
- **Nghiệm thu:** Chromium \`test/browser/credentials.test.js\` trên Mongo fixture, vi/390, nhiều trang, bảo vệ và thay khóa, cancel, stale request tab teardown, read-only 403; unit contract và Fast CI.

### Đợt 20 — Admin Core Tracing / Slow API Alerts (VPS2, PR riêng)

- Ưu tiên Admin Dashboard: **Tracing → Slow API Alerts** chuyển từ cursor/loading tự quản và \`App.infiniteTable\` sang một \`App.ui.remoteTable({mode:"cursor",limit:20})\`, tự tải khi cuộn 80%, signal/abort/retry/cleanup.
- Giữ \`GET /api/admin/core/tracing/alerts?limit=20&cursor=...\` và khóa cấu hình cảnh báo, rate-limit, policy permissions, tra Trace ID và Waterfall không đổi. Socket \`system:log\` (chỉ sự kiện \`tracing.slow_api\`) làm mới pager ở trang đầu, coalesce 500ms và cleanup khi thoát tab.
- Nghiệm thu: Unit trace observability và UI3 contract, Chromium với 45 slow API records, 390px, page 2, realtime, permission và cleanup, Fast CI. Không thêm log production.

### Đợt 21 — Admin Core Jobs / Event Timeline / Incidents (VPS2)

- Admin Core → Jobs và Event Timeline sử dụng **hai pager \`App.ui.remoteTable\` độc lập**, mode page, 10 dòng/lượt, server-side, Infinite Scroll 80%; loại bỏ \`jobPage/jobRows/jobTotal\` và \`eventPage/eventRows/eventTotal\` với \`App.infiniteTable\` thủ công. Giữ bộ lọc Event, liên kết audit/incident/task, payload hiển thị an toàn, xem trạng thái job, Retry/Cancel/Test Job và mọi quyền.
- Admin Core → Incidents dùng một pager server page (10/lượt, 80%), bộ lọc trạng thái/mức độ gọi \`reload(query)\` có hủy yêu cầu cũ. Giữ summary (open, critical, filtered, loaded), view sample và hành động Resolve/Ignore/Reopen cùng ACL.
- Nghiệm thu: unit contract, Fast CI và Chromium 27 jobs / 29 events / 27 incidents, chuyển tab cleanup, filter, 390px, không lộ payload nghiệp vụ ngoài UI quy định. Không thay backend hay dữ liệu production.

### Đợt 22 — Admin Android Automation Batches (VPS2)

- Admin Dashboard → Android Automation Batches: **thiết bị**, **danh sách batch** và **chi tiết batch** dùng ba \`App.ui.remoteTable\` cursor độc lập, ngưỡng cuộn 80%, signal/abort/retry/cleanup và API hiện có \`items/cursor/hasMore\`.
- Giữ lựa chọn thiết bị qua reload, loại revoked device, ACL \`android.read/write\`, recent-auth và xác nhận trước Start/Cancel, CAS revision, requestId idempotency, continuous, parallel và offline policy. Không thay đổi backend thực thi Agent.
- Nghiệm thu: Unit contract 25/25, Chromium phân trang 43 thiết bị / 24 batch / 25 jobs chi tiết mobile 390 PASS, Chromium hồi quy S3 nghiệp vụ Android Automation PASS, Fast CI 57/57. Pager vùng cuộn 220px dùng scrollRoot chỉ định (chia sẻ qua ui-components) để không nhận nhầm window khi khởi tạo bảng rỗng. Không đụng dữ liệu production.

### Đợt 23 — Admin Android Automation Script, Run History, Triggers và Package Library (VPS2)

- Admin Dashboard → Android Automation: **Script Catalog**, **Run History**, **Triggers**, **Package Library** chuyển sang \`App.ui.remoteTable({mode:"cursor",limit:10})\`; script/history sở hữu hai state độc lập, triggers/package có pager riêng; Infinite Scroll 80%, \`AbortController\`, reload khi Socket.IO/reconnect và cleanup khi rời tab.
- Bảng script/history giữ chống trùng ID khi dữ liệu thay đổi giữa các trang và reset ID set khi reload; các nút xem, sửa, validate, publish/import/export/share/rotate/delete, confirm + recent auth, CAS revision, ACL \`android.read/write\` và mã hóa webhook secret không thay đổi.
- **VPS2 PASS**: Chromium mới 1/1 (28 Scripts, 27 Runs, 26 Triggers, 26 Packages, 390px, 4 trang 2 và cleanup), Chromium hồi quy S3 1/1 (vi/en, 390/1280, light/dark, nghiệp vụ, ACL), Fast CI 63/63 sau rebase lên main Android Agent #192; test riêng cổng MongoDB 27018 (không chạm fixture 27017), dọn khi xong.\n- API đã có sẵn cursor \`/api/admin/android-automation?limit=10\`, \`/runs?limit=10\`, \`/triggers?cursor=...\`, \`/packages/library?cursor=...\`; không thay backend Agent, không truy cập dữ liệu production khi nghiệm thu.

### Đợt 24 — Admin Android Devices / Command History (VPS2)

- **Admin Android Devices** dùng \`App.ui.remoteTable\` cursor, 20 thiết bị/lượt, cuộn 80%, hủy stale request và cleanup khi đổi tab.
- **Command History của từng thiết bị** dùng pager cursor riêng (20/lượt); khi mở thiết bị khác hoặc xóa log, hủy pager cũ và lấy trang đầu; giữ mask, recent auth, quyền android.read/write, claim/release và giao thức ADB/Agent.
- Giữ nguyên Network Inspector và Notifications trong đợt này để tách kiểm thử nghiệp vụ; xử lý hai lịch sử lớn ở UI3-25. Không thay API backend, Android APK hay dữ liệu production.

### Đợt 25 — Admin Android Network Inspector / Notifications (VPS2)

- Hai bảng còn lại của Admin Android Devices: Network Inspector và Notification History dùng \`App.ui.remoteTable\` cursor server-side (20/lượt, cuộn 80%), filter theo hostname/transport hoặc ứng dụng, tự abort yêu cầu cũ khi đổi filter, hủy pager khi đổi thiết bị.
- Giữ dedupe realtime Socket.IO (\`networkRows\` theo flowId/seq, \`notificationRows\` theo eventId), hiển thị an toàn title/text, quyền android.read/write và cơ chế mã hóa nội dung thông báo trên server. Export network metadata giới hạn 1000 vẫn giữ endpoint cũ. Không thay đổi backend hoặc Android Agent.

### Đợt 11 — User Wallet và Admin Wallet chi tiết (VPS2, PR tách riêng)

- **Lịch sử ví chung:** \`public/js/wallet.js\` dùng cho cả \`/wallet\` và nút mở chi tiết trong \`Admin → Wallets\`. Chuyển sang một \`App.ui.remoteTable\` với cursor \`sequence\`, 10 dòng/lần, Infinite Scroll 80%, \`AbortController\`, cleanup. Dùng API hiện có \`/api/wallet/transactions?limit=10&before=...\` hoặc \`/api/admin/wallets/:userId/transactions\`; giữ \`next\` số của service và ánh xạ thành \`nextCursor\` trong frontend.
- **Revision & realtime:** chỉ hiển thị số dư khi revision từ server không cũ hơn revision đã xác nhận; sự kiện \`wallet:changed\`/\`admin:wallet-changed\` reload trang đầu và cập nhật số dư, không còn bộ đếm \`next/historyGeneration/loadingMore\` cạnh tranh. Các thao tác ghi/approve recent auth/idempotencyKey \`wallet-adjustment\` hoàn toàn giữ nguyên.
- **Nghiệm thu:** \`test/browser/ui3-wallet-history.browser.test.js\`: fixture 27 giao dịch, cursor page2, viewport 390, cập nhật giao dịch 28 và revision mới qua Socket.IO, reset về 10 dòng, clean listeners sau AJAX navigation. \`test/unit/wallet-pagination.test.js\` và \`test/unit/ui3-table-contract.test.js\` cập nhật hợp đồng remote. Không sửa dữ liệu ví production.
- **Chưa hoàn tất:** giao dịch nạp tiền, Affiliate, giỏ hàng, và các bảng trong 18 Addons installed runtime cần rà soát riêng.


- **Nghiệm thu tích hợp cuối:** Fast CI và unit contract sau rebase; Chromium wallet transaction cursor page2/realtime/cleanup và Chromium ví đầy đủ vi/en 390/1280 (cộng/trừ, reader ACL, XSS safe text, lost-response retry) PASS trên MongoDB fixture riêng. Bài test cuộn nút Xác nhận vào vùng click thực sự thay vì thanh điều hướng mobile cố định che nút. Không thay backend giao dịch.

### Đợt 13 — Affiliate Commissions User/Admin (VPS2, PR tách riêng)

- \`public/js/affiliate.js\` giữ phần tổng quan, form chỉnh policy, nút chuyển tiền/duyệt hoa hồng và real-time. Danh sách hoa hồng dùng một \`App.ui.remoteTable\` \`mode:"cursor"\` 20 bản ghi/lượt, tự tải khi cuộn 80%, \`AbortController\`, cleanup/reconnect. API vẫn là \`GET /api/affiliate/commissions?before=...\` hoặc \`GET /api/admin/affiliate/commissions?before=...\` trả \`{items,next}\`; frontend chỉ ánh xạ \`next\` sang \`nextCursor\`.
- Tách host card hoa hồng khỏi header chứa forms để các lượt tải mới không thay thế form/dirty state; policy sản phẩm dùng API cursor riêng theo nghiệp vụ, chưa thay đổi trong đợt này. Giữ permission/recent auth, settlement, transfer idempotency và logic ghi nguyên vẹn.
- **Nghiệm thu:** Chromium 43+ commissions trên trang user và Admin, cursor page 2, Socket.IO reload, viewport 390, cleanup; unit contract + Fast CI. Kiểm thử affiliate nghiệp vụ vi/en/390/1280 hồi quy, chú ý \`localhost\` resolve \`::1\` trên VPS2 trong khi fixture bind \`127.0.0.1\`; chỉ sửa test HTTP helper sang loopback IPv4.
- **Ranh giới:** Cart hiện có giới hạn nghiệp vụ, không áp Infinite Scroll cho giỏ hàng chưa tới giới hạn lớn; UI3 vẫn cần đánh giá Shop Orders, sản phẩm, các bảng nội bộ Addons, visual production và mobile native.
- **Hồi quy Affiliate đầy đủ PASS:** Chromium vi/en × 390/1280 kiểm tra policy, phê duyệt, settlement, hủy, recent auth, read-only và lost committed response; Chromium riêng UI3 kiểm tra 43 commissions, cursor page2, realtime, AJAX cleanup và mobile 390. Fast CI cùng unit contract sau rebase đều PASS. Không sửa backend thanh toán hoa hồng.

### Đợt 14 — Shop Orders User/Admin (VPS2, PR tách riêng)

- **Đơn hàng:** \`public/js/shop.js\` dùng chung ở \`/shop?tab=orders\` và \`Admin → Commerce → Orders\`. Chuyển nút “Xem thêm” và biến \`orders/next\` tự quản thành \`App.ui.remoteTable\` (\`mode:"cursor"\`, 20 đơn/lượt, cuộn 80%, signal/abort và cleanup), giữ API \`GET /api/shop/orders?before=...\` / \`GET /api/admin/commerce/orders?before=...\` sẵn có.
- **Tách lifecycle:** giữ vùng \`ordersList\` ổn định, không thay DOM của đơn đã tải mỗi khi user thực hiện thao tác; sau sự kiện Socket.IO \`shop:changed\` / \`admin:commerce-changed\` hoặc checkout/refund thành công, \`reload()\` từ trang đầu. Không fetch \`/products\` và \`/cart\` vô ích khi đang ở tab Orders; ở Catalog/Cart giữ hành vi cũ. Không sửa payment/refund/cart API, idempotency, recent-auth, masking delivery, phân quyền hay giao diện product editor.
- **Nghiệm thu mới:** \`test/browser/ui3-shop-orders.browser.test.js\`: 47 order records, User/Admin, cursor page 2, viewport 390, realtime order mới, cleanup và không overflow. **Hồi quy:** \`test/browser/commerce.test.js\` vi/en, 390/1280, checkout/refund/reauth/idempotency. Unit contracts và Fast CI.
- **Ranh giới:** Product Catalog/Admin Products API dùng legacy array tối đa 200 và cần cursor metadata/backward compatibility trong đợt sau; Cart có giới hạn nghiệp vụ, không tự thêm Infinite Scroll không cần thiết.

### Đợt 15 — Product Catalog & Admin Products (tích hợp UI3-14 Shop Orders)

- \`GET /api/shop/products\` và \`/api/admin/commerce/products\` không có \`limit\` vẫn trả mảng legacy tối đa 200; với \`?limit=20&before=...\` trả \`{items,nextCursor}\` có lookahead và giới hạn 1..100. Bảo toàn ACL Addons, trạng thái active và ẩn delivery với User.
- \`public/js/shop.js\` dùng **hai remote cursor pager độc lập** cho **Catalog/Admin Products** và **Shop Orders** đã merge. Cả hai 20 bản ghi/lượt, ngưỡng cuộn 80%, abort/retry/cleanup/realtime; không phục hồi biến \`orders/next\` hoặc nút “Xem thêm” cũ. Product editor và form dirty state được giữ ngoài danh sách product paging.
- Kiểm thử: Chromium 55 sản phẩm (53 active + 2 inactive) trên User/Admin, legacy compatibility, cursor trang 2, editor, realtime và 390px; đồng thời kiểm thử 47 orders cursor và commerce nghiệp vụ vi/en × 390/1280. Không sửa logic checkout, refund hoặc dữ liệu production.

## 4. Chưa hoàn tất — các đợt UI3 tiếp theo

1. **Core Admin & User còn lại:** di chuyển những bảng lớn đang fetch-all, đối chiếu route/data contract, cập nhật index & cursor nếu chưa có; chống race khi search/sort/filter, socket update, permission, retry.
2. **Installed Addons:** kiểm tra đúng gói `ui.js` và version đang cài, không nhận source trong `examples/addons` là đã chạy; nâng cấp từng addon bằng backup/trust/rollback riêng.
3. **Lớp DataTables phức tạp:** nếu dùng server-side DataTables, thiết kế **một state owner** riêng (sorting/search API + infinite-scrolling integration) và test trước, không bật dual paging.
4. **Virtual scrolling:** chỉ sau khi đo bảng hàng nghìn dòng, hàng cố định, overscan và hỗ trợ bàn phím/focus, tooltip/KTMenu.
5. **Đầy đủ nghiệm thu:** vi/en light/dark 320/390/1280, scroll window và container, API offline/online, sort/filter, dữ liệu thay đổi giữa trang, quyền 403, mobile, a11y. Android Native cần danh sách riêng (LazyColumn/RecyclerView).

**Quy tắc release:** Fast CI và kiểm thử liên quan; Full CI chỉ theo yêu cầu. PR đầu tiên là bước nền tảng **không phải UI3 complete**. Không merge hoặc deploy production chỉ vì các bài fixture đã PASS.

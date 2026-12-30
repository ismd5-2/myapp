# Trash / Soft Delete / Restore Center — 1.23.0

Admin → Hệ Thống Nâng Cao → Thùng rác. Cần trash.read để xem, trash.write để khôi phục/xóa vĩnh viễn; đồng thời phải có quyền đọc/ghi resource. Hiện core.features dùng features.read/write. Thao tác xóa Feature Flags (features.write) đưa bản ghi vào thùng rác, làm flag không còn hiệu lực trong cache. Key unique bị giữ để không ghi đè bản đã xóa; cần khôi phục hoặc xóa vĩnh viễn trước khi tạo lại key.

Không sao chép rồi hard-delete nguồn. Field _trash trong document gốc có deletion UUID, thời gian, actor/name và snapshot chọn lọc đã sanitize. Full data vẫn ở document gốc. Discard dùng CAS updatedAt và điều kiện chưa xóa; restore/purge dùng deletion UUID. UUID thay đổi mỗi lần xóa, nên request cũ không xóa nhầm bản đã khôi phục rồi xóa lại. Không cần MongoDB transaction/replica set. Khôi phục giữ ID và mọi cấu hình trước khi xóa, kể cả trạng thái enabled. Request đọc đã chạy trước khi xóa có thể hoàn tất.

TrashResource giữ collection/owner/grants của resource. Registry này bền vững khi addon tắt; restore chỉ cho provider đang nạp, purge vẫn được phép theo chủ sở hữu. Không có TTL trên nguồn: dọn qua retention trash (mặc định 30 ngày, 1–3650), cron retention_cleanup hiện có hoặc thao tác manual tại Lưu giữ dữ liệu. Mỗi resource tối đa 20 batch × 500 bản ghi/lượt; phần còn lại được xử lý ở lượt tiếp theo. Purge kiểm tra lại UUID/cutoff để không xóa bản vừa khôi phục. Audit trash.discard/restore/purge/retention_purge; realtime core:trash theo quyền resource và account:trash cho chủ dữ liệu addon. Không HTTP polling.

Admin API /api/admin/core/trash: GET list; POST /:resource/:deletionId/restore; DELETE /:resource/:deletionId. Account addon API tương tự ở /api/auth/trash, chỉ resource có ownerField và chỉ tài khoản hiện tại; không truy cập core.features qua API tài khoản. Các API dùng cookie/session và CSRF như phần còn lại. Bảng tải 10 dòng, append 10 ở ngưỡng 80%; snapshot là preview giới hạn, không phải bản backup đầy đủ.

## Native addon API

Trong factory(host), đăng ký sau host.model và luôn await:
```js
const Note = host.model("note", new host.mongoose.Schema({
  user: { type: host.mongoose.Schema.Types.ObjectId, required: true },
  title: String, content: String
}, { timestamps: true }));
const trash = await host.trash.register("notes", {
  model: Note, label: "Notes", ownerField: "user", fields: ["title"]
});
// Mọi read/update/count phải dùng filter active và owner, không bỏ qua điều kiện.
const items = await Note.find(trash.active(req.user._id)).lean();
await trash.discard(req, noteId);
// Sau account:trash, đồng bộ lại view riêng nếu addon đang hiển thị dữ liệu.
```

Chỉ model tạo qua host.model trong namespace collection addon_<id>_ được đăng ký. Owner phải là ObjectId, model có timestamps/updatedAt; field snapshot top-level tối đa 20, không nhận password/token/secret/hash/credential. Snapshot tối đa 16 KiB, sanitizer có giới hạn text/depth/array; full content không trả qua thùng rác trừ khi addon chọn trường đó. Addon phải áp dụng trash.active cho mọi read/update/count; SDK không tự sửa các query của addon. Không đăng ký credential/user/role/system collection, không cho caller đổi collection hoặc owner policy của resource đã tồn tại. host.release gỡ provider và model; registry/dữ liệu được giữ để bật lại.

Phạm vi ban đầu là Feature Flags và API cho addon đăng ký. Xóa user, file, role, webhook và secret giữ luồng cũ cho đến khi có adapter xử lý các quan hệ/phụ thuộc riêng. Thùng rác không thay thế backup.

Kiểm thử: test/integration/trash-mongo.test.js, test/browser/trash.test.js và retention registry test; dùng MongoDB riêng app_ci. Chỉ hoàn thành mục này, không tự bắt đầu Import/Export.


## Nâng cấp trung tâm thùng rác
- Tìm kiếm literal không phân biệt hoa thường trong tên, key, loại, trạng thái, người xóa và ID nguồn (tối đa 100 ký tự).
- Dung lượng logic BSON của các document đã xóa, theo bộ lọc hiện tại; không phải dung lượng có thể thu hồi trên filesystem.
- Chọn tối đa 100 mục mỗi lượt; API POST /api/admin/core/trash/batch nhận deletion ID cụ thể, kiểm tra quyền toàn bộ lượt trước khi thực thi, trả thành công/thất bại từng mục. Purge yêu cầu confirm PURGE.
- Dọn bộ lọc chụp danh sách tối đa 100 mục mỗi lượt; xác nhận trước khi xóa. Không xóa bản ghi mới phát sinh ngoài danh sách.
- Tác vụ hệ thống đã thất bại và có finishedAt có thể đưa vào thùng rác (system.write + trash.write). Khôi phục chỉ hiện lại lịch sử, không chạy lại. Tác vụ running/success không được xóa qua thao tác này; retention tác vụ thường bỏ qua bản ghi trong thùng rác.
- Các danh mục có phụ thuộc (user, role, media, backup, commerce, cron, webhook...) vẫn dùng luồng cũ cho đến khi có adapter chuyên biệt.

## Cron HTTP và retention riêng
- Cron HTTP chưa lưu trữ và không chạy có thể được chuyển vào thùng rác bằng DELETE hiện tại nếu người dùng có cron.write và trash.write. Lịch hệ thống vẫn dùng cơ chế archive cũ; cron đã archive trước đây không được chuyển đổi tự động.
- Xóa mềm đặt archivedAt, enabled=false, nextRunAt=null một cách nguyên tử. Khôi phục đưa cron về danh sách nhưng giữ disabled; quản trị viên phải bật lại. Lịch sử CronRun không bị xóa.
- Mỗi resource có thể đặt retention 1–3650 ngày hoặc null để kế thừa mặc định, yêu cầu retention.write, trash.write và quyền ghi resource. Cleanup preview bị vô hiệu hóa nếu chính sách thay đổi. Dung lượng thống kê là BSON logic, không phải dung lượng filesystem.

## Webhook và sản phẩm
- Webhook được đưa vào thùng rác qua DELETE hiện tại với webhooks.write và trash.write. Secret mã hóa không xuất hiện trong snapshot; khôi phục giữ disabled. Generation tăng khi xóa, mọi delivery thuộc generation cũ bị hủy khi worker kiểm tra và không được replay. Yêu cầu HTTP đã gửi trước khi xóa không thể thu hồi.
- Sản phẩm digital/service đã tắt, sales=0 và không có Affiliate Policy được đưa vào thùng rác. Admin phải xác thực gần đây; có commerce.write và trash.write. Khôi phục giữ inactive, SKU vẫn được giữ chỗ cho tới khi purge. Sản phẩm addon, đang bán hoặc đã có giao dịch không được đưa vào thùng rác. Giỏ hàng cũ báo sản phẩm không khả dụng; không sửa đơn hàng, entitlement hoặc số dư.
- Cấu hình hiện dùng Config Center history/restore preview (không đưa secret vào snapshot thùng rác).


## Thùng rác thông báo cá nhân
- Chủ tài khoản có thể chuyển thông báo messages/addons đã đọc, không có dedupeKey hay approvalId, vào thùng rác. Không áp dụng với thông báo bảo mật, tài khoản hoặc hệ thống.
- Inbox và bộ đếm loại trừ bản ghi đã xóa. Khôi phục chỉ hiện lại thông báo, không gửi email/push. Account API bảo vệ theo owner; admin trash không hiển thị danh mục này.


## Sự cố đã xử lý
- Chỉ sự cố resolved có resolvedAt, không có repair running/observing/unknown, có thể xóa mềm. Yêu cầu recent auth, incidents.write và trash.write.
- Sự cố trong thùng rác không được sửa trạng thái/phân công hoặc chạy runbook. Capture cùng fingerprint tự gỡ tombstone khi ghi nhận lần xuất hiện mới, mở lại episode như luồng recurrence hiện có. Timeline/repair attempt giữ nguyên TTL độc lập; purge chỉ xóa bản ghi sự cố.


## Vai trò tùy chỉnh chưa sử dụng
Chỉ admin với xác thực gần đây có thể đưa vai trò không phải built-in và chưa gán cho bất kỳ tài khoản nào vào thùng rác. Vai trò đang được sử dụng phải được xử lý qua quy trình phân quyền hiện có trước. Tên, khóa, mô tả và danh sách quyền trước khi xóa có trong snapshot chỉ admin xem được; khôi phục chỉ phục hồi định nghĩa vai trò với danh sách grants rỗng. Cần xem lại snapshot trước khi khôi phục, sau đó cấu hình quyền và gán tài khoản một cách riêng biệt. Giao dịch gán vai trò và đưa vai trò vào thùng rác dùng cùng document làm write fence. Không cấp lại quyền cho tài khoản tự động.


## Khu cách ly backup Local (TR7)

[Chế độ xác thực lại của Admin](ADMIN_REAUTH.md) áp dụng cho cả kho Local và R2. Khi bật, mỗi lần xác thực thành công có hiệu lực 5 phút cho mọi thao tác Admin trên cùng phiên và thiết bị, kể cả xóa sớm. Khi tắt, Admin bỏ qua bước xác thực lại. Cả hai chế độ đều giữ kiểm tra quyền, bước xác nhận xóa và các điều kiện bảo vệ bản sao lưu.

- Trong **Admin → Sao lưu**, từng dòng hiển thị lý do bảo vệ bản mới nhất, bản Local được xác minh gần nhất và bản đang dùng cho tác vụ phục hồi. **Xác minh bản sao lưu thay thế** chạy xác minh cách ly cho bản mới nhất qua Trung tâm tác vụ. Biên nhận cũ thiếu dấu nhận dạng tệp hoặc có tệp đã thay đổi cần được xác minh lại.
- **Chuyển vào thùng rác** yêu cầu `backups.delete` và `trash.write`. Trong khóa thao tác backup, máy chủ đối chiếu biên nhận có chữ ký và metadata tệp của bản thay thế rồi đổi tên thư mục trên cùng filesystem. Kiểm tra metadata phát hiện thay đổi tệp quan sát được. Việc xác minh nội dung dùng quy trình kiểm tra đầy đủ.
- Thùng rác đang mở tự cập nhật. **Hoàn tác** và **Khôi phục** đưa thư mục về danh sách Local sau khi kiểm tra trùng ID và toàn vẹn. Hai thao tác yêu cầu `backups.restore` và `trash.write`. Phục hồi cơ sở dữ liệu và mã nguồn dùng quy trình Backup Recovery riêng.
- **Xóa vĩnh viễn** sau 30 ngày yêu cầu `backups.delete`, `trash.write` và xác nhận đúng mã cách ly. Trong khóa thao tác, máy chủ đối chiếu biên nhận đã ký và dấu nhận dạng tệp của bản Local mới nhất một lần cho cả lượt. Biên nhận này chỉ được tạo kèm dấu nhận dạng khi bản thay thế đã qua kiểm tra khả năng phục hồi. Nếu thiếu hoặc không khớp, xác minh lại bản mới nhất. Kiểm tra metadata không phát hiện được hỏng dữ liệu âm thầm nếu metadata vẫn giữ nguyên. Tiếp tục xác minh và diễn tập định kỳ.
- **Xóa vĩnh viễn ngay** áp dụng cho bản Local chưa đủ 30 ngày. Kiểm tra mã các bản cần xóa và mã bản thay thế trước khi xác nhận. Máy chủ đối chiếu lại bản thay thế đó khi nhận lệnh. Giao diện bỏ bước quét dung lượng. API xem trước từng bản vẫn dùng được khi cần ước tính.
- Nhật ký được ghi trước khi chuyển từng thư mục sang `.backup-purging-`. Nếu bị gián đoạn, mục này chỉ cho thử xóa lại. Chính sách dọn tự động vẫn độc lập.

### Xóa nhiều bản trong cùng kho

1. Mở thùng rác Local hoặc R2 với `backups.read` và `trash.read`. Chọn từng dòng hoặc chọn tối đa 50 bản đã tải đủ điều kiện. **Tải thêm** giữ lựa chọn cũ và để các dòng mới chưa chọn.
2. Bấm **Xóa vĩnh viễn đã chọn**, đối chiếu danh sách rồi xác nhận. Hủy để giữ nguyên dữ liệu. Thao tác cần hai quyền xóa như khi xóa từng bản.
3. Các bản được xử lý lần lượt. Kiểm tra số bản đã xóa, số bị chặn và nhật ký. Nếu lỗi kho, mất khóa thao tác, lỗi ghi nhật ký hoặc mất phản hồi, tải lại danh sách trước khi thử lại. Các bản đã xóa không thể hoàn tác.

API nhận `POST /api/admin/backups/trash/purge` hoặc `POST /api/admin/backups/trash/early-purge` với `handles` và `confirm` gồm tiền tố `PURGE ` hoặc `PURGE EARLY ` rồi các handle theo thứ tự, cách nhau bằng khoảng trắng. Xóa sớm yêu cầu thêm `replacement` do danh sách trả về. R2 dùng `POST /api/admin/backups/offsite/trash/purge` với `items` gồm `id`, `deletion`, `scope` cùng kho và `confirm` gồm `PURGE ` rồi các cặp ID và UUID theo thứ tự, cách nhau bằng khoảng trắng. Kết quả từng mục là `purged` hoặc `blocked` kèm lý do bị chặn.

## Khu cách ly Cloudflare R2
- Khi xóa, máy chủ đọc trực tiếp marker và thông tin đối tượng của bản thay thế đã xác minh, một lần cho mỗi lượt. Từng bản vẫn cần đủ 30 ngày và đúng kho, UUID, trạng thái, nội dung nhận dạng và điều kiện ghi.
- R2 sử dụng marker JSON riêng trong prefix .qit-trash/, không di chuyển hay xóa object backup mã hóa. Marker cập nhật bằng conditional PutObject với If-None-Match hoặc If-Match; không dùng conditional DeleteObject. Xem https://developers.cloudflare.com/r2/api/s3/conditional-operations/.
- API archive và restore yêu cầu quyền backup tương ứng, trash.write, scope endpoint/region/bucket/prefix; restore còn kiểm tra deletion UUID và fingerprint ETag + kích thước của object. Đây là kiểm tra nhận dạng object, không thay thế việc verify giải mã và phục hồi.
- Bảo vệ bản mới nhất và bản offsite đã verify gần nhất. Danh sách, import, verify, upload và prune loại trừ/chặn object cách ly. Marker còn lại sau khôi phục để tránh ABA; hiện giới hạn 1.000 marker mỗi prefix, fail closed khi vượt giới hạn hoặc marker không hợp lệ. Purge thủ công sau 30 ngày cần bằng chứng verify offsite mới, recoveryReady, đúng scope và fingerprint object mới hơn; không dùng bằng chứng cũ thiếu scope/fingerprint. Marker CAS chuyển quarantined → purging → purged. PutObject If-Match thay payload mã hóa bằng object rỗng, không DeleteObject vô điều kiện. Retry đối chiếu tombstone theo deletion UUID; không restore hoặc ghi lại ID đã purge. Marker và object rỗng được giữ để chống ABA, vẫn tính vào giới hạn marker; chưa tự động dọn. Bucket lock có thể chặn ghi; không bypass. Các tác nhân bên ngoài phải không sửa prefix backup trong lúc vận hành.
- Quy tắc lifecycle, bucket lock và thao tác trực tiếp ngoài ISMD5 không do ứng dụng kiểm soát. Backup cách ly vẫn tính vào chi phí lưu trữ; cần cấu hình lifecycle phù hợp. Cần kiểm thử thật trên bucket riêng trước khi production.


## Retention riêng cho backup cách ly (TR7C)
- Mặc định off, 90 ngày; giới hạn 30–3650 ngày. Chỉ cấu hình qua biến môi trường máy chủ BACKUP_TRASH_LOCAL_MODE, BACKUP_TRASH_LOCAL_DAYS, BACKUP_TRASH_R2_MODE, BACKUP_TRASH_R2_DAYS. Các chế độ off, preview, auto; không bật từ Config Center.
- GET /api/admin/backups/trash-retention?kind=local hoặc r2 yêu cầu backups.read + trash.read; giao diện có nút xem trước. Số đủ tuổi chỉ là ứng viên, không chứng minh có backup thay thế; purge kiểm tra lại mọi điều kiện. Không ghi từ preview.
- R2 auto cần BACKUP_TRASH_R2_SCOPE khớp chính xác scope SHA-256 trong preview; đổi endpoint, bucket hoặc prefix sẽ chặn. Local chỉ single node. Cấu hình lỗi hoặc scan bị cắt fail closed. Không tự retry bản đang purging, phải xử lý thủ công.
- Sau khi retention_cleanup thông thường thành công, cron chạy policy cách ly; tối đa 5 lần thử mỗi loại/lượt, tối đa 1.000 mục Local, ưu tiên bản cách ly cũ nhất. Lỗi nghiêm trọng dừng loại đó và cron ghi thất bại; các bản bị chặn ghi reason. Audit dùng actor null, automatic=true và ghi admission nghiêm ngặt; lease cron và backup được kiểm tra lại.
- Chỉ bật auto sau nghiệm thu backup/restore, preview và thử bucket riêng; R2 tombstone không được tự xóa. Không có chính sách tự xóa backup cách ly mặc định khi deploy.

## Media Studio trên AWS S3 / Cloudflare R2 (TR9B)
- Chỉ namespace site/studio, tên UUID do ứng dụng cấp, tối đa 100 MiB, một node, không có fallback Local tại URL đó; endpoint AWS chuẩn hoặc R2. Không tự nhận diện tương thích conditional write ở nhà cung cấp khác.
- Record và bản sao payload nằm trong prefix ẩn .studio-trash/ của bucket media; checksum SHA-256 được đọc lại. Kiểm tra orphan và hai observation cách nhau 24h, nguồn ETag không đổi, audit bắt buộc trước mutation. Conditional PutObject If-Match thay nguồn bằng tombstone 0 byte; public route không fallback nếu gặp tombstone. Không dùng DeleteObject vô điều kiện.
- Trạng thái archiving/quarantined/restoring/restored/purging/purged, CAS record, phục hồi bản gốc đúng ETag và checksum, không ghi đè object khác. Sau restore/purge, payload cách ly được thay bằng tombstone; purging chỉ sau 30 ngày và kiểm tra lại tham chiếu. Gián đoạn hiển thị trong trash, có thể retry thao tác tương ứng; nếu thiếu bản gốc và bản sao hoặc xung đột thì fail closed.
- Storage inventory loại tombstone, kể cả fallback cùng URL. Migration/cutover/rollback S3 bị chặn nếu còn mục cách ly chưa xử lý ở nguồn hoặc đích; không tự di chuyển quarantine. Record giữ lại, giới hạn 1.000 record/prefix. Bucket có versioning/retention có thể vẫn giữ phiên bản cũ, không bảo đảm xóa mọi version hoặc giảm phí. Bucket phải private, không public listing/quarantine prefix; lifecycle/ghi trực tiếp bên ngoài không được can thiệp. CDN/browser cache cũ có thể còn dữ liệu đã phục vụ trước đó.
- Chưa mở rộng avatar, logo, addon private hay multi-node; chưa nghiệm thu bucket thật, mặc định không bật tự động xóa.

## Trung tâm điều hướng phục hồi
Thùng rác có liên kết theo quyền đến lịch sử Config Center và trang Sao lưu Local/R2. Config Center mở trực tiếp modal lịch sử khi nhận configHistory=1; việc khôi phục vẫn sử dụng preview, xác thực gần đây và apply có kiểm tra revision. Không lưu giá trị cấu hình hoặc thông tin bí mật trong snapshot thùng rác, không bổ sung purge cấu hình.


## Tài khoản và bản nháp email
- Tài khoản: chỉ admin mới lưu trữ tài khoản thường đã vô hiệu hóa hoàn toàn, không có grants hoặc role tùy chỉnh. Giữ nguyên ID, email, dữ liệu liên quan; chặn truy cập kể cả khi trạng thái bị thay đổi nhầm, thu hồi phiên, khôi phục về disabled và không tự cấp quyền. Không hỗ trợ purge thủ công/hàng loạt/retention cho tài khoản.
- Studio email: lưu tối đa 5 bản nháp cách ly mỗi template, giới hạn 512 KiB/bản và tổng archive 4 MiB, không tự động xóa bản cũ. Archive/restore/purge dùng revision, recent auth, email.write và trash.write; bản HTML đầy đủ cần layout.code. Khôi phục chỉ khi draft hiện tại vẫn giống nội dung thay thế lúc archive. Không đổi bản published hoặc Config runtime. Thùng rác bản nháp nằm trong Studio, không tham gia retention trung tâm.

## Media Studio Local
- Studio giao diện → Assets có khu cách ly Local cho namespace site/studio, chỉ single-node. Yêu cầu layout.write, trash.write, recent auth, storage lease và không có transition đang commit/rollback.
- Tệp phải có bằng chứng orphan từ hai lần quét Storage Center cách nhau ít nhất 24 giờ, SHA-256 khớp, tuổi tệp ít nhất 24 giờ. Kiểm tra lại tham chiếu trong cấu hình, giao diện, bản nháp/lịch sử email và error pages, nội dung sản phẩm. Tham chiếu động hoặc bên ngoài hệ thống vẫn cần admin tự kiểm tra.
- Metadata nằm trong thư mục ẩn .studio-trash ở STORAGE_ROOT; payload chuyển cùng filesystem, không public. Restore kiểm tra checksum, không ghi đè tên, chỉ cùng local generation. Không tự động phục hồi qua migration. Purge thủ công sau tối thiểu 30 ngày, cùng generation, kiểm tra SHA-256, tham chiếu hiện tại, recent auth và xác nhận đích; chỉ xóa payload, giữ metadata tombstone. Chưa hỗ trợ avatar, logo hay tệp riêng addon; dung lượng cách ly vẫn được sử dụng cho đến khi purge.

## Retention Media Studio (TR9C)
- Chỉ namespace site/studio đang hoạt động; một node; Local, AWS S3 chuẩn và Cloudflare R2. Chính sách độc lập với backup và chỉ cấu hình máy chủ: MEDIA_TRASH_MODE=off|preview|auto, MEDIA_TRASH_DAYS (mặc định 90, 30–3650), MEDIA_TRASH_SCOPE. Mặc định off. Không cho bật qua API hay Config Center.
- GET /api/admin/site-assets/trash-retention yêu cầu layout.read + trash.read; Studio có nút xem trước. Preview không sửa object hoặc payload; số đủ tuổi chỉ là ứng viên, chưa chứng minh đủ điều kiện purge. Scope SHA-256 gắn với Local root/generation hoặc endpoint/region/bucket/prefix S3; bắt buộc pin đúng scope để auto. Đổi đích phải xem lại và pin mới.
- Cron retention_cleanup gọi sau core cleanup, dùng storage lease độc lập, tối đa 1.000 mục và 5 lần thử mỗi lượt; cũ nhất trước. Không tự retry archiving/restoring/purging. Không đụng tới generation khác. Mỗi lần purge đọc lại record, đối chiếu snapshot, scope, tuổi, SHA-256 và tham chiếu hiện tại; chặn Local fallback hoặc file được tạo lại. Audit admission strict, actor null, automatic=true. Lỗi không rõ kết quả dừng lượt; tham chiếu còn tồn tại thì bỏ qua. Cron ghi số mục bị chặn/thất bại.
- Chỉ bật auto sau nghiệm thu khôi phục, preview, kiểm tra tham chiếu động/bên ngoài và bucket thật. Tombstone không tự xóa; bucket versioning có thể giữ phiên bản cũ. Không có tác vụ tự động purge mặc định khi deploy.

## Danh mục sản phẩm
- Model CommerceCategory độc lập với loại digital/service/addon. Sản phẩm có category tùy chọn; API cũ không truyền trường category giữ nguyên gán hiện tại khi cập nhật. Mỗi danh mục có tên, slug duy nhất, mô tả và revision. Admin quản lý tại Cửa hàng → Sản phẩm; khách hàng đã đăng nhập lọc theo danh mục.
- API danh mục có cursor tối đa 100 mục/trang; UI tải tối đa 1.000 danh mục một lượt. Danh mục chưa xóa là nội dung công khai trong cửa hàng đã xác thực. Xóa mềm yêu cầu recent auth, commerce.write và trash.write; slug vẫn được giữ chỗ. Chỉ cho xóa khi không còn sản phẩm tham chiếu, bao gồm sản phẩm trong thùng rác. Gán danh mục và xóa dùng chung write fence trong transaction.
- Khôi phục giữ ID/slug và tăng revision; không khôi phục/gán sản phẩm tự động. Purge và retention theo cơ chế trung tâm vì lúc archive đã xác minh không có tham chiếu và danh mục trong thùng rác không thể được gán mới.


## TR10 — Nghiệm thu provider thật
- Tạo bucket private dành riêng kiểm thử có tên qit-trash-acceptance-*; cấp credential chỉ cho bucket đó, không tái sử dụng credential production. Không đưa secret vào chat, log hoặc GitHub.
- Trên lab, cung cấp TRASH_ACCEPTANCE_BUCKET, TRASH_ACCEPTANCE_CONFIRM (trùng tên bucket), TRASH_ACCEPTANCE_ENDPOINT, TRASH_ACCEPTANCE_REGION (AWS), TRASH_ACCEPTANCE_ACCESS_KEY, TRASH_ACCEPTANCE_SECRET_KEY bằng secret environment an toàn. Chạy node scripts/trash-provider-acceptance.js.
- Script từ chối bucket ngoài mẫu tên/confirmation, không đọc config ứng dụng, tạo prefix UUID riêng, chỉ thao tác fixture tổng hợp; kiểm If-None-Match/If-Match sai và đúng trước khi thử archive/restore/purge. Với R2 kiểm cả backup marker; AWS kiểm Studio. Chỉ làm già hóa record do chính script tạo. Giữ lại tombstone/record trong prefix fixture in ra, không tự dọn bucket hay dữ liệu khác. Không thay thế kiểm thử khôi phục database/code từ backup thật đã được xác minh.
- Gate: không coi mock provider là nghiệm thu thật; cần kết quả PASS của provider riêng, Chromium/API liên quan và CI bắt buộc đúng SHA trước merge. Không bật AUTO chỉ vì deploy thành công.


### Bằng chứng R2 thực tế — 2026-11-25
- Chủ hệ thống cho phép dùng production để nghiệm thu. Đã xác minh endpoint R2, dùng credential trong bộ nhớ process biệt lập (không xuất secret), không đổi cấu hình, không thay app đang chạy. Không có bucket acceptance riêng truy cập được; chỉ thử fixture trong prefix UUID qit-trash-acceptance/ nằm ngoài prefix backup đang hoạt động; xác minh storage media hiện không dùng bucket đó.
- Probe thực tế: If-None-Match và If-Match sai bị từ chối, If-Match đúng thành công. Ba module storageS3.js, studioAssetS3Trash.js và backupR2Trash.js đối chiếu Git blob SHA tại head edf229b. Kiểm archive/restore nguyên byte, chặn purge chưa đủ 30 ngày, conditional purge Media và Backup R2 đều PASS. Fence trên mọi S3 request chỉ cho phép prefix/key fixture, 25 conditional writes, không DeleteObject. Giữ marker/tombstone tổng hợp, không đụng backup thật. Health/readiness trước và sau HTTP 200.
- Prefix chứng cứ: qit-trash-acceptance/7025b965-958b-4d21-b3d5-61e4f35d5086/ (conditional probe), qit-trash-acceptance/2b674dc9-3237-45fa-98bb-8fbf6f79c3d7/ (module fixture). Đây là nghiệm thu provider R2 trên prefix cô lập theo phê duyệt, không thay đổi yêu cầu mặc định của script bucket riêng. Không chứng nhận AWS S3 thật, không chứng nhận restore dữ liệu production, không bật AUTO.
- Chromium Studio Local trên replica CI và thư mục tạm PASS 12 tổ hợp vi/en × light/dark × 320/390/1280, API archive với hai observation, preview chỉ đọc, cancel/restore/purge, tuổi và ACL. Bài test được thêm vào Admin operations and Studio acceptance.

### TR10 — Tách cấu hình retention khỏi AWS source release
- Giữ docker-compose.yml byte-for-byte như release production trước TR10; không sửa workflow, AWS Compose đang chạy, blueprint, môi trường container, MongoDB, Redis hay volume. Các API Thùng rác, preview, archive/restore/purge thủ công và bộ máy retention vẫn được phát hành. Khi không truyền biến mới, mọi policy tự động vẫn OFF (90 ngày).
- Các biến BACKUP_TRASH_* và MEDIA_TRASH_* trong .env.example là tham số cho môi trường process native hoặc Compose override riêng dành cho standalone. Chỉ đặt chúng vào .env không tự truyền vào container nếu Compose chưa khai báo. AWS source release không áp dụng override; mọi thay đổi env/Compose production phải được nghiệm thu và phê duyệt riêng theo hợp đồng AWS_SOURCE_RELEASE.md / issue #356. Không bật AUTO trong đợt phát hành TR10.
- Ví dụ override chỉ cho standalone đã được nghiệm thu, lưu riêng ngoài Compose mặc định và dùng với docker compose -f docker-compose.yml -f <override> config để kiểm tra trước khi triển khai:

```yaml
services:
  app:
    environment: &trash-retention-environment
      BACKUP_TRASH_LOCAL_MODE: ${BACKUP_TRASH_LOCAL_MODE:-off}
      BACKUP_TRASH_LOCAL_DAYS: ${BACKUP_TRASH_LOCAL_DAYS:-90}
      BACKUP_TRASH_R2_MODE: ${BACKUP_TRASH_R2_MODE:-off}
      BACKUP_TRASH_R2_DAYS: ${BACKUP_TRASH_R2_DAYS:-90}
      BACKUP_TRASH_R2_SCOPE: ${BACKUP_TRASH_R2_SCOPE:-}
      MEDIA_TRASH_MODE: ${MEDIA_TRASH_MODE:-off}
      MEDIA_TRASH_DAYS: ${MEDIA_TRASH_DAYS:-90}
      MEDIA_TRASH_SCOPE: ${MEDIA_TRASH_SCOPE:-}
  vps-manager:
    environment: *trash-retention-environment
```

- PR #464 đã được merge với CI 20/20 PASS. Bản tách cấu hình cần CI/main release gate riêng đúng SHA. Không suy ra đã deploy từ kết quả merge.

# Disaster Recovery & Restore Drill

Core foundation: **1.36.0**; R3 follow-up **1.42.0**.

Current operational verification/status and explicit offsite/escrow/RTO limits: [VERIFIED_RECOVERY_OPERATIONS.md](VERIFIED_RECOVERY_OPERATIONS.md).

P3 biến hệ thống Backup hiện có thành một quy trình Disaster Recovery có thể kiểm chứng lặp lại, thay vì chỉ lưu file sao lưu.

## Mục tiêu mặc định

- **RPO: 24 giờ** — recovery point mới nhất phải là backup DR-ready không quá 24 giờ.
- **RTO: 120 phút** — mục tiêu khôi phục dịch vụ sau sự cố nghiêm trọng.
- Có thể thay đổi bằng DR_RPO_HOURS và DR_RTO_MINUTES.

DR Center tại **Admin → Hệ thống → Sao lưu** hiển thị tình trạng đạt/chưa đạt thay vì giả định backup tồn tại là đủ.

## Một backup P3 chứa gì

Mỗi backup mới có:

1. mongodb/: MongoDB Typed EJSON NDJSON; số document, số byte và SHA-256 cho từng collection.
2. source.tar.gz: source ứng dụng; loại trừ .env, .git, node_modules, backups và runtime volume.
3. files.tar.gz: public/uploads, public/custom, addon-data và locales/runtime cho backup mới.
4. backup.json: metadata backup.
5. recovery.json: manifest Disaster Recovery cấp cao.

recovery.json lưu SHA-256 + byte size của backup.json, Mongo manifest, source archive và runtime archive.

Backup cũ format v2 vẫn có thể restore Mongo theo cơ chế tương thích trước đây, nhưng chỉ backup mới có recovery.json hợp lệ mới được đánh dấu **DR-ready**.

## Secret và cấu hình

Backup **không đóng gói .env và không ghi giá trị secret** vào recovery.json.

Manifest chỉ ghi tên biến cấu hình cần thiết, biến đó bắt buộc hay không, và đang được cấu hình hay chưa.

Các secret phải được lưu độc lập với VPS:

- JWT_SECRET
- TOTP_ENCRYPTION_KEY
- BACKUP_ENCRYPTION_KEY nếu dùng riêng
- S3/R2 credentials nếu không lấy từ DB đã mã hóa
- SSH update key/fingerprint nếu cần chức năng cập nhật từ xa.

**Quan trọng:** credential lưu trong Mongo được mã hóa bằng khóa hệ thống. Nếu mất TOTP_ENCRYPTION_KEY, có thể restore database nhưng không giải mã được các credential đã lưu.

Nếu không cấu hình BACKUP_ENCRYPTION_KEY, offsite backup dùng TOTP_ENCRYPTION_KEY làm khóa mã hóa. Khi đó phải giữ nguyên khóa này khi đổi VPS.

## Offsite S3 / R2 / MinIO

Biến môi trường hỗ trợ clean-machine recovery:

- BACKUP_OFFSITE_ENABLED
- BACKUP_OFFSITE_RETENTION_COUNT — mặc định 30
- BACKUP_S3_ENDPOINT
- BACKUP_S3_REGION
- BACKUP_S3_BUCKET
- BACKUP_S3_PREFIX
- BACKUP_S3_ACCESS_KEY
- BACKUP_S3_SECRET_KEY

Bản offsite được đóng gói, mã hóa AES-256-GCM (QITB1), tải lên S3/R2/MinIO và tự động prune theo retention.

Admin có thể test kết nối, liệt kê backup từ xa, verify restore trực tiếp từ bản mã hóa, import về local, xóa bản offsite và prune retention thủ công.

Verify offsite không cần import lâu dài: hệ thống tải vào staging tạm, giải mã, kiểm checksum, giải nén cách ly, restore Mongo vào DB tạm rồi xóa staging.

## Restore drill

DR drill kiểm tra toàn bộ chuỗi:

1. chọn recovery point;
2. xác thực manifest/checksum;
3. nếu offsite: tải xuống + giải mã AES-GCM;
4. kiểm tra tar path traversal;
5. cấm symlink/special file;
6. giải nén thử source.tar.gz;
7. giải nén thử files.tar.gz;
8. restore Mongo vào database tạm có tên ngẫu nhiên;
9. đếm lại document;
10. xóa database/staging tạm;
11. đối chiếu BSON sau restore, inventory file và giải mã giá trị mã hóa;
12. đo thời gian verification và đối chiếu target drill. Full-service RTO cần clean-host exercise riêng, không suy ra từ verification.

Kết quả đi qua SystemTask, Audit Log, Event Timeline và Incident Center khi drill fail (alert=true).

Không có dữ liệu production nào bị thay đổi trong restore drill.

## Lịch drill

Bộ lập lịch trong ứng dụng tự kiểm tra cấu hình mỗi phút, không cần thêm cron của hệ điều hành. Khi kho ngoài máy được bật và đã có bucket cùng thông tin truy cập, bản cài mới tự lên lịch sao lưu và diễn tập. Có thể đặt `DR_DRILL_ENABLED=true` cho máy chỉ dùng bản cục bộ. Giá trị mặc định `false` không bật chế độ chỉ dùng bản cục bộ. Nếu kho chưa sẵn sàng, tác vụ mới chờ cấu hình. Phải chuyển đúng khóa mã hóa và thông tin truy cập kho qua kênh bí mật khi chuyển máy.

Hai lịch mặc định chạy sau một nửa RPO, tối đa 24 giờ. Với RPO 24 giờ, chu kỳ là 12 giờ tính từ khi hoàn thành. Khi kích hoạt, hệ thống tính lịch sao lưu đầu tiên theo tuổi bản gần nhất. Khi chưa có dữ liệu, lần sao lưu đầu tiên được đặt sau một phút. Sau mỗi lần sao lưu qua cron, hệ thống đưa lần diễn tập tới về trong vòng một phút. Cần tính dung lượng, thời gian hạn chế ghi khi sao lưu và thời gian lưu thực tế theo số bản giữ lại.

Hệ thống chỉ chuyển lịch cũ đang bật nếu trùng mẫu mặc định Daily backup hoặc Weekly disaster recovery drill. Lịch riêng, lịch đã tắt, lưu trữ hoặc có nhiều tác vụ cùng loại được giữ nguyên. Khi quản trị viên sửa lịch, chu kỳ do quản trị viên quyết định. Muốn tạm dừng, tắt tác vụ trong quản lý cron. Khi quay về bản cũ, các lịch đã lưu vẫn là lịch khoảng lặp thông thường.

Tác vụ kiểm tra dung lượng và điểm khôi phục rồi xác minh bản ngoài máy và bản cục bộ lần lượt trong cơ sở dữ liệu riêng. Chỉ dùng lại kết quả còn hạn và khớp đúng bản. Khi thất bại hoặc hết quyền chạy, lịch tự quản thử lại sau 5, 10, 20, 40 rồi tối đa 60 phút, không dài hơn chu kỳ chính. Thành công đặt lại thời gian chờ. Kiểm tra kết quả từng nguồn ở Trung tâm khôi phục. Nếu thiếu dung lượng, lỗi khóa hoặc kho không truy cập được, xử lý nguyên nhân được ghi trong lịch sử. Không nới RPO để bỏ qua cảnh báo.

## Clean-machine restore CLI

Lệnh mặc định chỉ dry-run:

    npm run dr:restore -- --source local --id latest

Offsite:

    npm run dr:restore -- --source offsite --id latest

CLI sẽ chọn recovery point, import offsite về local nếu cần, verify manifest/checksum, in recovery plan và từ chối apply nếu backup chưa DR-ready.

Apply thật yêu cầu đồng thời --apply và confirmation chính xác:

    --confirm "RESTORE CLEAN ENVIRONMENT"

Ví dụ:

    npm run dr:restore -- --source offsite --id latest --apply --confirm "RESTORE CLEAN ENVIRONMENT"

Apply thực hiện full isolated verification một lần nữa trước khi restore thật, rồi tạo rollback checkpoint, restore Mongo, restore public/uploads + public/custom + addon-data, revoke active sessions và giữ Maintenance Mode bật.

## Runbook — mất toàn bộ VPS

1. Tạo VPS mới, cài Docker + Docker Compose + Git.
2. Clone repository vào /www/wwwroot/quangit.pro.
3. Tạo .env từ secret store ngoài VPS.
4. Phải có đúng TOTP_ENCRYPTION_KEY/BACKUP_ENCRYPTION_KEY cũ.
5. Khởi tạo MongoDB/Redis volumes bằng Compose.
6. Nếu backup ở offsite, cấu hình S3/R2 env.
7. Chạy dry-run: npm run dr:restore -- --source offsite --id latest.
8. Chỉ khi output báo recoveryReady=true, chạy apply với confirmation.
9. Nếu cần khôi phục source đúng snapshot thay vì Git: dùng backup đã verify, giải nén source.tar.gz vào một release directory sạch, không chép đè .env, rồi build image từ release đó.
10. docker compose up -d --build.
11. Kiểm tra /api/system/health và /api/system/ready.
12. Kiểm tra dữ liệu quan trọng, uploads, custom code và addon.
13. Chỉ tắt Maintenance Mode sau khi kiểm tra xong.

## Runbook — mất Mongo volume

1. Không xóa backup/offsite.
2. Đưa website vào Maintenance Mode.
3. Khởi tạo Mongo volume mới.
4. Dùng backup DR-ready mới nhất.
5. Chạy dry-run.
6. Chạy apply với confirmation.
7. Health/readiness + dữ liệu nghiệp vụ.
8. Tắt maintenance.

Restore thật luôn tạo rollback checkpoint trước khi thay dữ liệu hiện tại. Trên Mongo volume hoàn toàn mới checkpoint có thể gần như rỗng nhưng quy trình vẫn nhất quán.

## Runbook — Object Storage lỗi

Nếu S3/R2/MinIO tạm lỗi, ứng dụng chính vẫn hoạt động, local backup vẫn dùng được, DR Center báo offsite RPO không đạt, upload/prune lỗi được ghi log và local backup không bị xóa chỉ vì offsite lỗi.

Khi provider hồi phục:

1. test connection;
2. upload backup DR-ready mới nhất;
3. chạy offsite verify;
4. kiểm tra DR Center chuyển trạng thái.

Nếu mất hoàn toàn bucket/provider, tạo bucket/provider mới rồi cập nhật settings; không cần đổi format backup.

## Runbook — rollback source/version

Nếu release mới lỗi nhưng dữ liệu không hỏng, ưu tiên rollback bằng System Updates/deploy pipeline về commit đã biết tốt; không restore database nếu không cần.

Nếu release mới đồng thời đã migration dữ liệu không tương thích:

1. bật Maintenance Mode;
2. chọn backup trước release;
3. inspect + verify/drill;
4. rollback source về version tương ứng;
5. restore data/runtime nếu cần;
6. health/readiness;
7. mở maintenance.

recovery.json ghi application version để đối chiếu snapshot với source version.

## Điều kiện mở lại website

Không tắt Maintenance Mode cho đến khi:

- app container healthy;
- MongoDB healthy;
- Redis healthy hoặc fallback đúng thiết kế;
- /api/system/health trả status=ok;
- /api/system/ready trả ready=true;
- collection quan trọng có dữ liệu;
- uploads/avatar/site media đọc được;
- custom code tồn tại;
- addon-data tồn tại và addon cần thiết khởi tạo được;
- không có error/fatal mới trong startup log;
- admin đăng nhập được.

## RPO vận hành

Mục tiêu 24h chỉ có ý nghĩa khi cron backup thực sự bật.

P3 không tự ghi đè lựa chọn cron hiện có ở mỗi lần restart. DR Center dùng backup DR-ready mới nhất để báo chính xác RPO đạt hay chưa.

Sau rollout production P3 cần:

1. tạo một backup 1.36.0;
2. chạy local restore drill;
3. nếu offsite có cấu hình, upload + offsite drill;
4. kiểm tra hai lịch tự động sau khi kết nối kho;
5. xác minh kết quả cục bộ và ngoài máy sau lần chạy đầu tiên.

## Những thứ không cần backup

Redis là cache/distribution layer, không phải source of truth. Khi mất Redis volume, cache/realtime state được tái tạo từ Mongo/app runtime nên Redis không nằm trong recovery payload.

node_modules, Docker image cache và .git cũng không nằm trong backup vì có thể tái tạo từ source/package lock.

## Kiểm thử P3

Regression bao gồm backward compatibility backup v2, top-level recovery manifest/checksum, addon-data, source/runtime safe extraction, Mongo isolated restore, checksum tamper detection, CronJob/CronRun task enums, DR route/CLI wiring và offsite retention/delete/remote verify.

Integration test dùng database riêng và không restore vào database production.

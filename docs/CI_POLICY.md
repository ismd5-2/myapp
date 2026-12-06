## Phạm vi test Android từ 30/11/2026

CI chung, Fast CI, Quangpro và Full CI bỏ qua các bộ test riêng của Android. Các bài web trên trình duyệt di động, Assistant, database và những chức năng khác vẫn chạy theo phạm vi thông thường. Danh mục test giữ cả các bài có thể chạy thủ công. Chạy lệnh npm kiểm thử ở máy local với biến `CI` chưa bật vẫn bao gồm bài test Android.

Android Automation chạy khi chọn **Run workflow**. PR sửa mã đóng gói Android Agent tiếp tục build và lint APK. PR sửa Native Android tiếp tục chạy lint. Để chạy test thiết bị, transport, JVM hoặc Automation, chọn thủ công workflow Android tương ứng. Các lệnh phát hành và xác minh APK có chữ ký tiếp tục dùng quy trình riêng.

## Giảm các lượt test GitHub Actions ngoài phạm vi PR

- PR chỉ sửa workflow Android, Nginx, deploy hoặc các lab phục hồi sao lưu không chạy bộ kiểm thử Assistant. Thay đổi mã, phụ thuộc và workflow Assistant vẫn được kiểm tra theo phạm vi hiện có.
- Nginx bỏ qua phần Mongo, Chromium và kiểm tra host nếu thay đổi chỉ gồm nhóm bản dịch độc lập mà bộ lọc nhận biết. Các bản dịch Nginx, bản dịch dùng chung, mã nguồn liên quan và trường hợp không xác định vẫn chạy đầy đủ.
- Fast CI chạy các unit test liên quan cho thay đổi phần Sự cố. Thay đổi không xác định được nhóm kiểm thử vẫn chạy bộ unit test chung.

## Phạm vi browser CI — 2026-10-28

## Full CI browser synchronization — 2026-11-16

Full CI `43752557827` on `384b60d` completed with unit 1662, e2e 2 and integration 131 PASS (56 fixture-gated SKIP), but two browser failures (122 PASS, 2 FAIL, 33 SKIP). Production browser smoke was skipped. Keep this run recorded as failed.

The Outbox/Audit regression now navigates directly through the existing System sidebar instead of starting a redundant parent AJAX navigation that can detach the Audit link. The release matrix waits for the Admin view and responsive layout/fonts to settle, retains the one-pixel overflow assertion and reports offending element geometry on failure. Both existing browser tests now run in required UI9 with matching path registration. Exact-head CI, deployed-main Full CI, production browser smoke and release evidence remain separate verification gates; no fixture SKIPs or runtime permissions were added.

UI5 và UI8 có bước lọc nhẹ trước browser job. Chỉ bỏ browser khi các thay đổi khớp workflow đều là bản dịch Admin Updates hoặc thông báo hồ sơ Admin AI; thay đổi mã, bản dịch khác, workflow hoặc trường hợp không xác định vẫn chạy. Fast CI tiếp tục kiểm tra toàn bộ PR; UI6 và UI9 vẫn chạy khi mã Admin liên quan thay đổi. Workflow thủ công vẫn chạy đầy đủ. Bộ lọc dùng base/head SHA, so sánh JSON theo key, và fail-open khi không đọc được dữ liệu.

## Full CI execution budget — 2026-10-13

Giới hạn hiện tại trong full-ci.yml là 360 phút (đối chiếu ngày 2026-11-15); workflow vẫn chỉ chạy theo yêu cầu chủ repository. Chạy release checks, integration và ma trận Chromium; không bỏ assertion hoặc coi skipped là PASS. MongoDB integration dùng replica set riêng có kiểm chứng rollback transaction, tách khỏi replica ví và dữ liệu production. Fixture integration có giới hạn RAM 1536 MiB và oplog 128 MiB; trạng thái/OOM và log giới hạn được lưu trước cleanup. Cả hai container replica được dọn bằng bước always(). Replica ví giữ giới hạn RAM hiện có và đặt nofile=65535 để tránh WiredTiger hết file descriptor khi chạy nhiều fixture. Full CI chỉ fetch thêm commit baseline File Manager đã ghim (03e219bc1a815be049eed006374db27c5252f35d), không tải toàn bộ lịch sử Git. Gate UI9 hiện có chạy N3 và browser regression cho page loader với Chromium được chọn rõ; path registry khớp workflow, gồm file kiểm thử loader. Fixture loader giữ khai báo EJS scope chung trước fragment body để kiểm đúng protected shell.

# Quy tắc kiểm thử và triển khai

## Full CI chỉ theo yêu cầu — 2026-10-09

Quyết định mới của chủ repository thay thế quy tắc Full CI tuần/labeled PR/thay đổi lớn trước đây: chỉ dispatch khi có yêu cầu rõ hoặc thao tác bấm nút của chủ repository. Fast CI, test liên quan và deploy checks vẫn giữ. Lịch sử R4/R5 ghi nhận kiểm thử đã thực hiện theo quy tắc cũ, không phải chỉ dẫn để tự chạy lại.

## Quy trình mặc định: làm và kiểm thử trên VPS — 2026-10-09

Theo lựa chọn của chủ repository: làm và kiểm thử trên VPS, sau đó lưu lên GitHub.

1. Tạo branch/worktree riêng trên VPS từ main đã đối chiếu; giữ `/www/wwwroot/quangit.pro` cho bản đang triển khai. Không sửa thử trực tiếp checkout production.
2. Sửa mã, chạy syntax/format/static và test liên quan ngay tại worktree; sửa lỗi và chạy lại ở VPS trước khi push. Gom một thay đổi hoàn chỉnh, tránh push từng lần thử.
3. Test dùng container, MongoDB/Redis, volume, port loopback và khóa test riêng; không dùng database hoặc writable volume production. Kiểm RAM/disk trước; chạy tuần tự, giới hạn tài nguyên và không chạy đồng thời bộ test nặng với build/deploy. Với VPS 2 vCPU/khoảng 2 GB hiện tại, chỉ chạy nhóm phù hợp; Full CI chỉ dùng GitHub khi chủ repository yêu cầu rõ; thiếu tài nguyên local không tự cho phép chạy Full CI, ghi rõ phần chưa kiểm local.
4. Khi local checks đạt, cập nhật tài liệu/CHANGELOG, commit và push nhánh ổn định lên GitHub; mở PR. CI bắt buộc vẫn phải completed/success trên head mới nhất trước merge. Local PASS không thay thế chứng nhận GitHub hoặc bypass branch protection.
5. CI PASS thì merge theo quyền đã được cấp; deploy bằng pipeline/deploy.sh hiện có từ commit main đã kiểm chứng. Giữ runtime SHA, health/readiness, provider smoke và phương án rollback hiện có. Không tự đổi sang deploy mã chưa lưu Git hoặc bỏ gate.
6. Báo rõ local tests, CI, commit/PR và runtime sau deploy; cleanup chỉ container/volume test thuộc công việc khi dùng xong. Giữ công việc chưa commit trong worktree để tiếp tục nếu bị dừng.

GitHub là nơi lưu mã nguồn/lịch sử và kiểm tra cuối; VPS là nơi phát triển và kiểm thử trước push. Không cần cài self-hosted runner hoặc mở public port test. Chi tiết CI: `CI_POLICY.md`.


## Theo dõi CI trong Trung tâm tác vụ

Trong **Trung tâm tác vụ → GitHub**, chọn **Xem** trên lượt chạy của `ci.yml`, `full-ci.yml` hoặc `quangpro-lab-ci.yml`, sau đó chọn **Các bước** để xem tên, trạng thái và nhật ký của từng job. Trang cập nhật từ bộ đồng bộ Trung tâm tác vụ theo đúng lượt chạy và lần thử. Số bước và phần trăm dựa trên danh sách GitHub đã cung cấp. Khi job đang chờ chưa có danh sách bước, hệ thống dùng số job và tính phần đã chạy của job hiện tại vào tỷ lệ. Ước tính giờ hoàn thành dùng thời gian đã đo được và chỉ hiện khi có đủ mẫu.

Người có quyền đọc nhật ký tác vụ xem được thông báo lỗi đã lọc từ GitHub Checks. Khi GitHub chưa trả chi tiết lỗi, xem bước thất bại và mở nhật ký job qua liên kết trong tác vụ. Tính năng theo dõi dùng các job và runner sẵn có.

## Tối ưu chi phí CI — 2026-10-09

- Credential Browser không cấp runner cho draft hoặc PR đã có `full-ci-required`: bốn file browser này vẫn chạy trong Full CI; merge cần Full CI completed/success đúng head. Skipped không phải bằng chứng PASS.
- Auto Merge chỉ cấp runner sau CI của PR; CI main vẫn kiểm merge SHA và kích hoạt deploy.
- Thêm nhãn ngoài `full-ci-required` không chạy lại hoặc hủy Full CI đang chạy.
- Log/screenshot artifact giữ 7 ngày; log Actions theo retention của repo. Xóa artifact không hoàn lại phút đã dùng.
- Workflow changes được Fast CI chọn regression `ci-auto-merge`. Giữ cancellation commit cũ, cache npm và gate deploy.
- Soạn PR dạng draft, test/format local và gom sửa trước push; chỉ gắn `full-ci-required` khi chủ repository yêu cầu Full CI trước merge. Nếu bỏ nhãn này, đồng bộ commit mới hoặc reopen PR để Credential Browser chạy lại khi thuộc paths của workflow.
- Không tăng ngân sách billing, không chuyển runner sang VPS production, không bỏ kiểm tra bắt buộc. Savings phụ thuộc số PR/run thực tế.

## CI cadence — 2026-10-09

- Mỗi thay đổi: test liên quan và Fast CI trên commit mới nhất trước merge.
- Mỗi deploy: health/readiness, kiểm đúng runtime SHA và smoke provider hiện có.
- Full CI chỉ chạy khi chủ repository yêu cầu rõ “chạy Full CI” hoặc “test toàn bộ”, hoặc chủ động bấm Chạy Full CI/Run workflow. Không tự chạy theo lịch, PR, nhãn, deploy hoặc độ lớn/rủi ro thay đổi. “Tiếp tục”, “triển khai”, “test liên quan” không phải yêu cầu Full CI.
- Chỉ gắn nhãn full-ci-required khi chủ repository yêu cầu Full CI trước merge. Nhãn chỉ chặn merge chờ kết quả, không dispatch workflow. Dispatch trên main với sha=head đầy đủ và production=false; kiểm completed/success cho đúng SHA đã checkout. Nếu yêu cầu mới đến sau Fast CI, agent kiểm kết quả rồi merge bằng công cụ hiện có; callback manual không tự merge. Không coi skipped là PASS.
- Full CI pre-merge kiểm source trên môi trường riêng, không ghi certification cho SHA chưa deploy.
- Full CI thủ công trên main: SHA đầy đủ hoặc để trống lấy main hiện tại; production=true kiểm browser production và ghi evidence. SHA chưa deploy dùng production=false.
- Deploy thường không gọi Full CI. Health/readiness có thể PASS khi certification awaiting_evidence; không mượn evidence SHA cũ. Không có lịch Full CI tự động.



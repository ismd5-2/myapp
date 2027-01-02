## Thời gian kiểm thử khôi phục Docker · 20/12/2026

`Backup recovery image lab` chạy song song ba job GitHub-hosted trên cùng SHA, tối đa 45 phút mỗi job. Mỗi máy tự dựng hai image, tạo mạng nội bộ, MongoDB, Redis, volume, khóa và bản sao lưu riêng. MongoDB và Redis được tải trong khi dựng image ứng dụng. Hai image ứng dụng vẫn dựng lần lượt vì dùng chung thư mục Git.

- `scoped` kiểm tra quay lui riêng cơ sở dữ liệu, khôi phục tùy chọn và chặn migration không tương thích. Chỉ nhóm này tạo thêm bản sao lưu có migration lạ và kiểm tra ba vòng tạo, xác minh ngay, xóa bản tạm.
- `rollback` kiểm tra quay lui riêng tệp, gián đoạn giữa hai bước ghi và quay lui từ checkpoint bất biến sau khi ứng dụng sửa bản sao trên volume.
- `full` kiểm tra khôi phục riêng tệp, cứu tác vụ sau sự cố và dựng lại image đã xóa để khôi phục toàn bộ. Kịch bản cuối sửa bản gốc sau khi duyệt để kiểm tra đầu vào đã đóng băng.

Mỗi nhóm kiểm tra giao thức, Task Center, danh tính container và dọn môi trường. Hai nhóm `scoped` và `rollback` phải kết thúc với image hiện hành. Nhóm `full` phải kết thúc với image đã dựng lại. Check tổng hợp bắt buộc `Disposable Docker recovery image and data lab` chỉ đạt khi cả ba job thành công và từng job trả đúng ba kịch bản theo thứ tự sau khi dọn xong. Job lỗi, bị hủy, bị bỏ qua hoặc thiếu kết quả đều chặn xác nhận.

Đọc bảng thời gian trong Summary của từng job hoặc các dòng `LAB_TIMING` trong log (mili giây). Các bước con nằm trong thời gian kịch bản và một số bước chuẩn bị chạy đồng thời. Đo thời gian chờ từ lúc job đầu tiên bắt đầu đến khi check tổng hợp kết thúc. Cộng thời gian từng job để theo dõi mức sử dụng runner. So sánh trung vị ít nhất ba lượt cùng SHA và ghi riêng thời gian xếp hàng. Với hai job, cả bốn lượt #132–#135 đều đạt ngay lần đầu trên cùng SHA, trung vị 15 phút 21 giây.

## Giai đoạn 5 · Kiểm tra vòng phụ thuộc trên PR

Fast CI chạy [ci-module-cycles.js](../scripts/ci-module-cycles.js) trước bộ quét cảnh báo. Cả lượt theo phạm vi và lượt chạy toàn bộ unit trên PR đều kiểm tra cây hợp nhất thử của GitHub. Bộ kiểm tra xác nhận hai commit cha lần lượt là SHA nhánh đích và SHA đầu PR.

PR nháp cùng repository chạy kiểm tra theo phạm vi dưới tên `Draft Fast checks`. Khi chuyển sang Ready for review, workflow chạy lại với tên check bắt buộc `Fast checks` và xác minh các bộ kiểm thử cần thiết để xét merge.

**Điều kiện chặn.** Bộ kiểm tra đọc cú pháp từ hai cây Git mà không chạy mã của chúng. Nếu một liên kết mới từ A sang B có đường quay về A trong cây kết quả, Fast CI trả mã lỗi. Dòng báo lỗi chỉ đến A và liệt kê đường ngắn nhất tìm được từ B về A. Mỗi liên kết mới chỉ tính một lần, tối đa 10 đường đi được in. Vòng chỉ có liên kết cũ vẫn được giữ. Khi Git nhận diện đổi tên, các đường dẫn cũ được quy về tên mới trước khi so sánh.

**Auto Merge và main.** Sau các check bắt buộc, Auto Merge đọc SHA hiện tại của main, tải cây hợp nhất thử và kiểm lại bằng bộ dò từ checkout tin cậy. Cây có vòng mới, thiếu ref hoặc sai một trong hai SHA cha đều dừng lượt merge. Nếu main hoặc thông tin đủ điều kiện của PR đổi trong lúc quét, chạy lại Auto Merge với trạng thái mới. Dùng bảo vệ nhánh yêu cầu PR cập nhật theo main để GitHub chặn thay đổi nhánh đích giữa lần đọc cuối và lệnh merge. Trên main, CI dùng SHA trước push hoặc commit cha thứ nhất khi dispatch để kiểm cây đã hợp nhất trước bước đưa bản dựng vào luồng phát hành.

**Phạm vi.** Kiểm tra tệp nguồn ở gốc, services, models, routers, middleware, config, locales, scripts, admin-assets/js, public/js và examples/addons. Phân tích import, export có đường dẫn tương đối và require trực tiếp ở cấp mô-đun. Bỏ qua khai báo chỉ có kiểu, nạp động, lời gọi trong thân hàm, bộ thử, thư mục vendor, tệp minify và liên kết tượng trưng. Không suy diễn alias, nội dung gói bên ngoài, đường dẫn tính lúc chạy hoặc các ánh xạ tùy chỉnh của trình đóng gói. Đây là kiểm tra tĩnh, không chứng minh một vòng sẽ gây lỗi khi chạy.

**Cách kiểm tra lại.** Với Node 22 và phụ thuộc từ lockfile, dùng `node scripts/ci-module-cycles.js <base-sha> <merge-candidate-sha> <pr-head-sha>` cho cây hợp nhất thử. Dùng hai SHA để quét từ tổ tiên chung đến SHA thứ hai, chẳng hạn SHA trước và sau khi squash trên main. Chạy `node --test test/unit/ci-module-cycles.test.js` để thử trường hợp hai PR độc lập, sửa vòng và đổi tên. Lỗi đọc Git hoặc thiếu bộ phân tích làm bước kiểm tra thất bại. Cảnh báo kích thước, đồng hồ trong kiểm thử và kết quả riêng của deslop-please không chặn PR.

### Đối chiếu sau khi squash

Auto Merge chỉ gọi CI nếu commit mới có đúng một cha là SHA `main` đã kiểm tra và cây Git trùng với cây hợp nhất thử. Khi báo `Cannot verify the squash`, PR đã hợp nhất nhưng Auto Merge dừng trước khi gọi CI.

Đối chiếu commit cha và cây Git của SHA đã squash với SHA nền và cây đã quét. Nếu nội dung thay đổi, kiểm tra phần chênh lệch và sửa qua PR khi cần. Sau khi xác minh, kiểm tra các lượt CI đang có và chạy CI trên `main` hiện tại nếu thiếu. Giữ nguyên các điều kiện Lab và triển khai.

## Giai đoạn 4 · Cảnh báo chất lượng trên PR

Fast checks gọi [ci-deslop.py](../scripts/ci-deslop.py) trên GitHub Actions khi chạy Fast CI cho PR có đủ SHA. Lượt phát hành trên main và kiểm thử chọn tệp bằng `CI_CHANGED_FILES` không gọi bộ quét. Không có workflow hoặc quyền GitHub bổ sung.

**Cách đọc kết quả.** Tìm `deslop-please 0.3.0` trong nhật ký Fast checks. Báo cáo so sánh điểm chung của hai nhánh với đầu PR. Mỗi nhóm ghi số cảnh báo trước và sau, số mới và số đã hết. Khóa so sánh gồm quy tắc, tệp, khóa chẩn đoán và thứ tự lặp cùng khóa. Thay đổi số dòng đơn thuần giữ nguyên khóa. Đổi tên tệp có thể tạo cặp cảnh báo mới và đã hết. Một cảnh báo giữ nguyên khóa có thể chứa thêm lệnh gọi, nên vẫn cần đọc phần mã đã sửa.

**Phạm vi.** Quét tuần tự các nhóm JavaScript và TypeScript có thay đổi. Nhóm `tests` lấy từ `test/`, `ui` từ `public/`, `admin-assets/` và `examples/`, `backend` gồm phần còn lại. Dùng tệp thường từ Git. Bỏ qua liên kết, thư mục đầu ra, phụ thuộc, `android/`, `public/plugins/` và `public/default/plugins/`. Không phân tích PHP hoặc quan hệ xuyên nhóm. Mốc 319 cảnh báo cũ dùng để tham khảo.

**Giới hạn.** Bộ quét tải [bản Linux x86_64 đã ghim](https://github.com/deterministic-machines/deslop-please/releases/tag/v0.3.0) và đối chiếu SHA-256 trước khi chạy. Mỗi nhóm giới hạn 96 MiB mã mỗi phía, 30 giây mỗi lượt quét, 1.400 MiB không gian địa chỉ và 12 chú thích mới. Tiến trình gọi có giới hạn 110 giây. Nếu không có mã phù hợp, bỏ qua tải công cụ. `incomplete` hoặc `unavailable` nghĩa là chưa xác minh được. Cảnh báo và sự cố quét không quyết định kết quả PR. Các kiểm thử hồi quy cho mã báo cáo vẫn phải đạt khi sửa hai tệp Python.

**Kiểm tra lại.** Chạy `python3 -IB scripts/ci-deslop.test.py` để thử ngoại tuyến. Để quét thật trên Linux x86_64, chạy `python3 -I scripts/ci-deslop.py "$(git rev-parse origin/main)" "$(git rev-parse HEAD)"` trong bản sao có đủ lịch sử. Kiểm tra cả SHA và nhóm trong nhật ký trước khi đối chiếu với lần trước.

## VPS Lab đã nghỉ — 2026-12-18

VPS Lab cũ không còn là nguồn CI, runner hay nguồn telemetry. Các job kiểm thử
và cổng exact-head hiện hữu tiếp tục trên GitHub-hosted, giữ nguyên tên check
được bảo vệ. Các lựa chọn isolated cũ không được kích hoạt bởi biến/lease
tồn dư; Full CI vẫn chỉ được dispatch khi chủ repository yêu cầu rõ ràng.
Observer Admin đọc tối đa 30 lượt Actions bằng updater read-only và GitHub App
đã áp dụng, kiểm lại binding nguồn/revision và độ mới. Không dùng trạng thái
quan sát để cấp quyền merge/deploy, xác nhận runtime hoặc tính billing.
Tài liệu Lab, biên nhận ký và tên lịch sử vẫn được bảo toàn. Archive Standalone
chỉ nhận artifact lịch sử đã lưu và xác minh lại, không lấy từ VPS đã nghỉ.
Sau khi phiên bản mới hoạt động, tắt timer sync cũ trên Production; giữ file và
bằng chứng phục hồi. Không bypass gate dung lượng, SHA, CI hoặc phục hồi.

## Thời gian chạy Lab, Operations, UI và Security CI

Lab dùng `NODE_COMPILE_CACHE` của Node.js 22 tại thư mục tạm của runner trong bước `Unit and static checks`. Các tiến trình dùng lại mã đã biên dịch trong cùng job. Lab vẫn chạy từng file unit tuần tự, không lưu kết quả test vào cache và không chia sẻ cache giữa các lượt chạy.

Job `NC operational Mongo and browser acceptance` chạy tối đa hai file kiểm thử Chromium cùng lúc trên một runner. Mỗi file dùng cổng tự cấp và tên database riêng khi cần MongoDB. Bài tải bản sao lưu 260 MiB dùng thư mục tạm riêng và vẫn phải nhận HTTP 429, chờ đủ `Retry-After`, xác minh số byte và kiểm tra tệp lỗi không kích hoạt khôi phục. Các bài tích hợp về lưu trữ và phục hồi vẫn chạy tuần tự.

Khi thêm file `test/browser/nc-*.browser.test.js`, chọn tên database riêng, dùng cổng 0 cho máy chủ thử nghiệm và tách thư mục ghi dữ liệu. Khi điều tra lỗi chạy song song, chạy lại cùng danh sách file với `--test-concurrency=1` để đối chiếu.

Các bài giao diện tải tệp, cấu hình, Studio, biểu mẫu và clipboard chờ trang tải xong và kiểm tra thành phần cần thao tác. Khi đo kích thước, chờ `document.fonts.ready` để tránh đo trước khi phông chữ hiển thị. Giữ nguyên các tổ hợp ngôn ngữ, giao diện và kích thước màn hình.

## Nguồn CI từ GitHub App · 1.109.0

CI đối chiếu ID repo, nhánh và SHA theo GitHub, hỗ trợ repo public và private của cá nhân hoặc tổ chức. Chỉ dùng runner nội bộ cho luồng đã được cấp quyền. Xem [nguồn, quyền và đường chạy](ISMD5_REPOSITORY.md).

## Dùng lại Lab CI của PR sau merge — 2026-12-07

Theo quyết định của chủ repository, PR tiếp tục chạy đầy đủ Lab bắt buộc trên đúng commit cuối cùng: static, release hygiene, unit, MongoDB integration và Chromium. Thiếu bài kiểm tra bắt buộc phải thất bại; không dùng nhánh bỏ qua bài test để tạo kết quả thành công. Các điều kiện Fast CI, feature suites và Auto Merge trước merge vẫn áp dụng.

Lab dùng runner Ubuntu 24.04 do GitHub cấp, giới hạn 35 phút và giữ nguyên các bộ kiểm tra. Node.js 22 được cài bằng Setup Node. Mỗi job cần kiểm thử database dùng một MongoDB replica set riêng trên loopback và Chrome/Chromium trên runner. PR mới cập nhật chỉ hủy lượt cũ của chính PR đó. Lượt release và dispatch thủ công chạy độc lập.

Giữ nguyên tên workflow `ISMD5 lab CI (quangpro)`, tên check `Quangpro system validation` và đường dẫn `quangpro-lab-ci.yml` để các quy tắc bảo vệ nhánh và công cụ theo dõi nhận đúng check. Bằng chứng mới được xác minh bằng nhãn GitHub-hosted `ubuntu-24.04` và các bước kiểm tra bắt buộc. Full CI vẫn chỉ chạy thủ công theo yêu cầu.

Với repository public, **CI Admission Shadow** tự đánh giá bằng chứng của PR đủ điều kiện khi workflow kiểm tra hoàn tất. Job chỉ đọc GitHub API trên runner GitHub. Bảng Theo dõi điều phối trong Admin đọc GitHub Actions trực tiếp từ nguồn đã áp dụng; [quy trình observer](CI_OBSERVER_BROKER.md) là tài liệu lịch sử.

Mở **Summary** của CI Admission Shadow để xem trạng thái `Ready`, `Not ready` hoặc `Skipped` cùng lý do. Màu xanh của job xác nhận bước báo cáo chạy thành công. `Not ready` cho biết bằng chứng CI chưa đủ. `Skipped` dùng cho sự kiện cũ, sự kiện không hợp lệ hoặc PR không đủ điều kiện. Lỗi đọc hoặc xử lý bằng chứng vẫn làm job thất bại. Auto Merge dùng kết quả kiểm tra nghiêm ngặt và chỉ tiếp tục khi có đủ bằng chứng bắt buộc.

Sau merge, `ci.yml` vẫn kiểm tra commit thực tế trên `main`. Job điều phối phát hành chỉ bắt đầu khi Fast checks đạt và Assistant contract đã đạt hoặc được bỏ qua đúng phạm vi. Job này xác minh bằng chứng Lab của PR trước khi chọn một trong hai đường:

- **Dùng lại:** PR đã merge vào đúng target, do tác giả đủ quyền tạo trong cùng repository; commit PR được Lab kiểm tra có Git tree giống target main. Lượt Lab mới nhất phải khớp workflow, repository, branch, commit, run ID và attempt; job Lab cùng mọi bước bắt buộc phải hoàn tất thành công. Bằng chứng chỉ được dùng sau khi đọc lại trạng thái hiện tại, không dùng lượt thành công cũ thay cho lần chạy mới đang chờ hoặc thất bại.
- **Chạy Lab trên main:** cây mã khác, thiếu hoặc không đủ bằng chứng PR, hoặc định nghĩa workflow Lab thay đổi so với first parent thực tế của target main. Lab chạy `suite=release` trên đúng target và chỉ gọi Deploy Production sau khi đạt. PR do Code Editor App tạo vẫn tuân theo giới hạn runner hiện có; nếu không có Lab PR hợp lệ thì dùng đường này.

So sánh Git tree bao gồm nội dung và chế độ tệp được Git quản lý; SHA commit khác do squash merge không tự làm mất khả năng dùng lại. Riêng thay đổi workflow Lab phải đi qua lượt Lab main để xác minh chính sách mới. Vì đợt triển khai cơ chế này sửa workflow Lab, lượt phát hành đầu tiên dự kiến chạy fallback một lần; những PR sau có workflow không đổi mới có thể dùng lại bằng chứng theo điều kiện trên.

Lỗi GitHub API hoặc không thể xác minh phản hồi làm dừng điều phối; không coi lỗi đọc là bằng chứng đạt hoặc tự dùng cache cũ. Nếu đã có lượt Lab main cho target, lần chạy hiện hành phải được tôn trọng: trạng thái thất bại, bị hủy hoặc chưa hoàn tất không được che bằng kết quả PR cũ. Xử lý hoặc chạy lại lượt đó trước khi tiếp tục.

Deploy Production và Portable GHCR Build dùng chung cổng phát hành, kiểm chứng lại bằng chứng độc lập với quyết định điều phối. Target phải còn là main hiện tại, CI main phải thành công, provenance PR và các điều kiện production tiếp tục đạt. Ghi run ID/attempt thật của Lab đã dùng; không tạo một lượt Lab main thành công giả và không đổi nhãn bằng chứng PR thành bằng chứng đã chạy trên main. Build, migration, runtime SHA, health/readiness và smoke sau deploy vẫn được kiểm riêng.

Full CI tiếp tục chỉ chạy khi chủ repository yêu cầu rõ hoặc bấm chạy thủ công. Chính sách này thay thế yêu cầu cũ luôn chạy lại Lab trên main, không thay thế Full CI hay nới điều kiện merge.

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



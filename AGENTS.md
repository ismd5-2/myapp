## CI Android — 30/11/2026

Theo yêu cầu của chủ repository, test Android là bước thủ công. Đối với PR và CI chung, thực hiện build APK Agent và lint theo phạm vi đường dẫn hiện có. Các hướng dẫn Android cũ yêu cầu tự chạy test trước mọi lần merge đã được cập nhật bằng chính sách trong `docs/CI_POLICY.md`. Khi phát hành APK, áp dụng quy trình ký và kiểm tra bản phát hành của ứng dụng.

## Rà soát mã khi mở PR · Giai đoạn 5

- Fast CI chặn liên kết nạp tĩnh mới tạo vòng phụ thuộc. Đọc đường đi trong lỗi `New module cycle`, xác định liên kết mới và tách phần dùng chung hoặc truyền phụ thuộc từ nơi khởi tạo. Không đổi sang nạp động chỉ để né kiểm tra.
- Đối chiếu [phạm vi kiểm tra và cách chạy lại](docs/CI_POLICY.md). Báo cáo `deslop-please` vẫn mang tính tham khảo. Khi báo cáo thiếu dữ liệu, ghi nhận phạm vi chưa xác minh.
- Với `time-in-test`, ưu tiên chờ tín hiệu hoàn thành, điều kiện quan sát được hoặc đồng hồ giả. Giữ giới hạn chống treo và kiểm tra hành vi khi tín hiệu không đến. Nêu lý do khi cần đo thời gian thực.
- Với `long-file` hoặc `wide-directory`, chỉ tách khi có ranh giới trách nhiệm rõ và kiểm thử hành vi tương ứng. Bảo toàn thứ tự đăng ký, API, bộ chọn kiểm thử và checksum migration đã phát hành. Dựng lại tệp vendor từ nguồn và lockfile.
- Kiểm tra vòng phụ thuộc, truy cập trực tiếp trạng thái nội bộ và các lớp chuyển tiếp khi công cụ báo vấn đề kiến trúc. Ghi nhận quyết định trong PR. Giữ nguyên các bước CI và phát hành bắt buộc.

## GitHub repository selection — 2026-12-13

The application supports public and private repositories. Resolve the current
source from the verified GitHub App selection or the trusted Actions run.
Recheck the installation before accepting a transfer. See
[the migration guide](docs/ISMD5_REPOSITORY.md). Repository-specific approval
remains limited to its original scope.
Preserve existing certified registry namespaces and the approved external publisher
key/pin, exact-main/manual publication, image/source checks, transparency,
readiness and migration gates. Historical releases keep their historical issuer;
never relabel old proofs. Owner authorized ordinary merges after required CI and
the existing production pipeline. Full CI still requires explicit owner request.
VPS Lab (Quangpro) is retired as of 2026-12-18. All active CI execution and
observation use GitHub-hosted Actions; retain historical receipts and signatures.
Do not re-enable isolated runners or Lab sync timers. ismd52 is maintained by the owner.
Preserve any historical backups and volumes. No agents requested.

## Archify — 2026-10-24

Skill tạo sơ đồ tương tác đã cài tại `.agents/skills/archify/SKILL.md` (upstream/version/hash: `upstream.json` cùng thư mục). Khi được yêu cầu vẽ kiến trúc, luồng API, workflow hoặc ERD, đọc skill này; chạy CLI bằng `node .agents/skills/archify/bin/archify.mjs`. Node.js >=18. Giữ bằng chứng source cho sơ đồ repository và các gate validate/check/browser-check theo skill; không gọi sơ đồ đạt kiểm tra khi gate thất bại. Đây là công cụ phát triển, không thay thế UI Metronic/Morphe và không nạp vào runtime.

## Native A4 fresh-install path — 2026-10-24

Owner accepts fresh installation without retaining old native app data. Continue with the preserved Morphe review signer and package com.ismd5.app; original A3 signer recovery is no longer a blocker for this path. First A3 Dashboard increment is implemented; broader Admin API migration remains incremental. A4 starts with verified APK/device tooling and real Android emulator evidence, not a claim of physical-phone or authenticated/provider acceptance. See docs/ANDROID_A4_ACCEPTANCE.md and docs/ANDROID_A4_EMULATOR.md. No Full CI.

## Native A3 — môi trường khôi phục trên VPS2 (2026-10-24)

Áp dụng riêng `com.ismd5.app`, khác Android Agent/TWA. Phát triển trong worktree riêng trên VPS2. Toolchain hiện có: JDK17, Gradle8.13, SDK36, Build Tools35.0.0 và adb. Quy trình: `bash scripts/android-native-vps2.sh doctor review` rồi `bash scripts/android-native-vps2.sh build review`. Helper tạo source snapshot/log/receipt ở `/opt/ismd5/native-work`, chạy core/app tests + assemble/lint và kiểm package/chữ ký; không tự publish. Tham khảo [docs/ANDROID_A3_RECOVERY.md](docs/ANDROID_A3_RECOVERY.md).

Profile mặc định `a3` chỉ dùng khóa gốc khớp `android/native/debug-certificate.json`; hiện private key A3 cũ chưa khôi phục. Thiếu/sai khóa phải dừng, không tự sinh khóa hoặc sửa pin/assetlinks để làm test qua. Profile `review` phải chọn rõ, dùng khóa Morphe đã bảo tồn tại `/opt/ismd5/signing/native-review/debug.keystore`, fingerprint công khai riêng trong `review-certificate.json`; bản sao cùng máy ở `/opt/ismd5/backups/signing/native-review` chưa là offsite backup. Không commit/in khóa hoặc mật khẩu, không dùng khóa Agent/TWA thay native. Giữ quy trình GitHub CI trước merge; không chạy Full CI khi chưa được yêu cầu. Không tự áp dụng timer/pipeline Agent cho Native. Chưa có khóa A3 thì vẫn phát triển/test được bằng review, nhưng không chứng nhận cài đè A3 cũ hoặc nghiệm thu điện thoại thật.

## Chuẩn OTA Morphe cho ba APK (2026-10-24)

Android Agent, NotifyVN và Native Android đều dùng chuẩn docs/MORPHE_OTA_STANDARD.md: màn hình phiên bản, release notes nhóm mới/sửa lỗi/tối ưu hóa, lịch sử phát hành, tải tiến trình vòng tròn %/MB và cài đặt có xác nhận từ Android. Giữ SHA-256, signer, package/version, HTTPS và i18n vi/en. Đóng UI không hủy tải nền. Không thay signing key và không cài APK âm thầm.

## Android Agent — Postman mở rộng, Recorder, footer Morphe (2026-10-24)

Từ v0.6.14, Android Agent có **6 mục footer** với **Postman** và **Tự động hóa** tách thành hai mục chính, điều hướng qua lại được ngay cả khi nhập request/kịch bản. Không quay lại UI tab bằng button hoặc nhét hai mục trong Cài đặt. Phong cách Android Morphe, vi/en, theme tùy chỉnh, safe-area, responsive 320/390.

**API Client gần Postman PC:** giữ HTTP methods, Basic/Bearer, API Key header/query, OAuth2 token thủ công, Query Params, JSON/raw/form-urlencoded/multipart text-file SAF/GraphQL, cookies phiên, redirects, Collection Runner có xác nhận, status/substring/JSONPath assertions và biến trích xuất, lịch sử không lưu response body, import/export Postman v2.1 có giới hạn. Khóa và request lưu Android Keystore, clipboard export luôn cảnh báo. Không được báo full parity nếu OAuth2 code flow/PKCE, gRPC/WebSocket, Postman scripting/monitor chưa triển khai. Không tắt xác thực TLS, không âm thầm phát request thay đổi dữ liệu.

**Recorder UIAutomation:** chỉ khi người dùng chủ động bật Accessibility recording, thông báo trạng thái đang ghi và tùy chọn Stop/Discard. Thu sự kiện click/scroll thành bước tọa độ/độ trễ để người dùng duyệt/chỉnh/sửa/xóa trước khi chạy, không thu text/password/screenshot hay các thao tác bên trong Agent. Ghi mẫu yêu cầu AutomationGate khóa local; Admin workflow không được chạy đồng thời. Do Accessibility chỉ thấy semantic events, không hứa ghi được mọi cử chỉ raw touch, Canvas/game, hoặc bàn phím. Không triển khai ghi bí mật/chạy kịch bản ngay khi dừng.

Tài liệu chi tiết: [docs/ANDROID_AGENT_POSTMAN_RECORDER.md](docs/ANDROID_AGENT_POSTMAN_RECORDER.md), tiếp tục [docs/ANDROID_AGENT_LOCAL_TOOLS.md](docs/ANDROID_AGENT_LOCAL_TOOLS.md). Kiểm thử Native/Gradle + Fast CI + Android Agent CI, ký cùng signer trên VPS2, không Full CI nếu chưa có yêu cầu.

## Android Agent — API Client và 2 loại kịch bản độc quyền thực thi (2026-10-24)

Áp dụng cho tính năng Android Agent từ v0.6.13: hỗ trợ API Client kiểu Postman và kịch bản UIAutomator chạy **ngay trên APK**, không phụ thuộc Admin Dashboard. Mọi request/script và token lưu trong Android Keystore AES-GCM; không tự đồng bộ về server. API Client hỗ trợ HTTP methods, headers, body, Basic/Bearer, biến môi trường, response/tests, collections và import/export chủ động. Giao diện theo chuẩn Android Morphe, i18n vi/en, tránh ghi chú thừa.

**Hai nguồn kịch bản giữ nguyên nhưng chỉ một loại chạy tại một thời điểm**: (1) workflow Admin Dashboard giữ các lease/quyền cũ và bắt buộc gửi lệnh automation_begin trước mọi thao tác và automation_end trong finally; (2) workflow cục bộ xin khóa local trên thiết bị. Android là chủ sở hữu khóa cuối cùng (AutomationGate) và chặn loại còn lại bằng AUTOMATION_BUSY, bao gồm các lệnh UI từ xa khi local đang chạy. Không nhả khóa trước khi lệnh Binder/Accessibility đang xử lý hoàn tất; tự nhả khi stop/fail/complete hoặc xử lý disconnect. Không xóa/tắt dữ liệu kịch bản của bên không chạy; hai loại có thể được cấu hình đồng thời. Kịch bản cục bộ chạy foreground, hỗ trợ repeat=forever và nút Dừng, giữ tính năng không-root, OCR offline và xác thực backend ADB/Shizuku/Accessibility. Không thêm arbitrary shell execution.

**Nguồn mã**: android/agent/app/src/main/java/com/ismd5/agent/{AutomationGate,LocalAutomation,LocalApiClient,LocalToolStore,LocalToolsActivity,AgentService}.kt; dịch vụ Admin services/androidAutomationDeviceHost.js và services/androidProtocol.js. Tài liệu thao tác: docs/ANDROID_AGENT_LOCAL_TOOLS.md. Thử nghiệm đồng thời khóa local/Admin (kể cả disconnect/cancel), test Android/Node và Fast CI/Android Agent/Android Automation trước merge. APK vẫn ký/publish qua VPS2 signer cũ. Không chạy Full CI nếu chưa yêu cầu.

## Android Agent — build/ký/phát hành tự động trên VPS2 (2026-10-24)

Áp dụng mặc định cho **Android Agent** (`com.ismd5.agent`) ở repository đã chọn. Sau khi sửa APK, dùng branch/worktree riêng, chạy test liên quan + Fast CI và **Android Agent CI** cho head PR, sau đó merge vào `main` đúng quy trình. **Không chạy Full CI** nếu chủ repository chưa yêu cầu.

- **VPS build/phát hành**: VPS2 `ismd52`; worktree phát hành riêng `/opt/ismd5/worktrees/agent-release-main` đồng bộ `origin/main`. Không sửa source trực tiếp trong worktree này, không ghi đè các nhánh APK khác đang làm song song.
- **Pipeline đã cài**: `ismd5-android-agent-release.service` và `ismd5-android-agent-release.timer` (systemd, kiểm tra khoảng **2 giờ/lần**). Script chuẩn: `scripts/android-agent-release.cjs`, cấu hình versioned: `ops/android-agent-release/`. Khi cần phát hành ngay: `systemctl start ismd5-android-agent-release.service`; theo dõi `journalctl -u ismd5-android-agent-release.service -n 100 --no-pager`.
- **Điều kiện phát hành**: chỉ build mã Android Agent trên `main`, không có khác biệt nguồn; yêu cầu `versionCode` tăng; Gradle `:app:testDebugUnitTest :app:lintDebug :app:assembleDebug` PASS. Xác minh package/version và chữ ký rồi mới cập nhật kho. Nếu cùng phiên bản đã được phát hành hợp lệ thì bỏ qua, không build/ký lặp.
- **Khóa ký**: ưu tiên giữ chứng chỉ đang dùng, SHA-256 fingerprint `bf4eefeb8c705aed4c474c4d5722208484ae92cc1ac7dc1a73dbef3f200880fd` (khớp APK v0.6.9, v0.6.10 và v0.6.11). Khóa riêng chỉ nằm trên VPS2 tại `/opt/ismd5/signing/android-agent/`; không commit, xuất ra chat hay truyền sang GitHub. **Không đổi khóa ký** nếu chưa có kế hoạch chuyển đổi tương thích, vì APK khác chữ ký không thể cài đè bản đã cài.
- **Kho tải**: sau xác minh, APK được xuất bản tới `/opt/ismd5/artifacts/ismd5-android-agent-X.Y.Z-debug.apk`, danh mục tại `https://test.quangit.pro` (quản trị cần đăng nhập); cập nhật thiết bị dùng feed `https://test.quangit.pro/api/updates/android-agent/latest.json`. Kiểm tra feed trả versionCode/URL/hash và endpoint APK thực tế HTTP 200 trước khi báo đã phát hành.
- **Cập nhật trên Android**: chỉ cài đè cùng package/chứng chỉ để giữ token, cài đặt và ghép nối ADB; không hứa cài âm thầm vì Android yêu cầu xác nhận cài. Nghiệm thu thực tế ADB Wireless (tự khởi động, popup chỉ khi lỗi) trên điện thoại là bước riêng, không thay thế bằng test JVM. Không áp dụng pipeline Android Agent cho NotifyVN hoặc ứng dụng Native nếu chưa cấu hình pipeline và chứng chỉ riêng.

**Nguồn chi tiết**: [docs/ANDROID_AGENT_RELEASE_VPS2.md](docs/ANDROID_AGENT_RELEASE_VPS2.md), [docs/ANDROID_AGENT_OTA.md](docs/ANDROID_AGENT_OTA.md), `scripts/android-agent-release.cjs`. Mốc phát hành đã xác minh: **Android Agent v0.6.11**, versionCode 18, APK SHA-256 `399ec2976793b03fe35e724cc4f5aa7fb65239df6c1d2507696555ec7546771b`, PR #179 (tự khởi động ADB) và PR #180 (pipeline phát hành).

## Quy tắc UI mới — Web Metronic 8.2.1 & Android Morphe (2026-10-24)

**Áp dụng mặc định** cho các giao diện mới và khi chỉnh sửa giao diện hiện có: Website/Admin dùng **Metronic v8.2.1**; ứng dụng Android native (**Android Agent**, **Trợ lý thông báo/NotifyVN**, **ismd5/ISMD5 Native**) dùng **Morphe-inspired UI** đã duyệt. Hai hệ thống giao diện riêng: không dùng HTML/Bootstrap Metronic cho Android native, không thay hàng loạt component Metronic website bằng Morphe. Giữ nguyên backend, phân quyền, chức năng, dữ liệu và luồng điều hướng.

### Web/Admin — ưu tiên component và plugin Metronic chính thức

- Tra cứu https://preview.keenthemes.com/html/metronic/docs/ và các asset/plugin đã tích hợp trước khi viết UI riêng. Điều hướng dùng **Nav Tabs, Menu, Drawer, KTStepper**, không dùng nhóm button giả tab; nhiều thao tác trên một tài nguyên dùng **KTMenu/App.actionMenu**.
- Bảng dữ liệu Web/Admin mới dùng **Metronic DataTables** theo [docs/UI_CONVENTIONS.md](docs/UI_CONVENTIONS.md), có tìm kiếm từ xa, số dòng và cấu hình chế độ tải trong Admin Dashboard.
- Form: **Autosize** cho textarea; **Select2** cho ô chọn; **Tagify** cho tags; **Bootstrap Maxlength** cho ô giới hạn; **Clipboard** cho API key/token; **Flatpickr/Tempus Dominus** cho ngày giờ; **DropzoneJS** (multiple upload khi cần); **FormValidation, Password Meter, Inputmask, KTImageInput** đúng ngữ cảnh. Dùng **KeenIcons, ApexCharts, BlockUI/Overlay**, **Metronic Toasts** (qua App.toast) và **SweetAlert2** (qua App.confirm/App.alert/App.prompt) thay vì tự tạo alert đơn điệu.
- Bảo đảm i18n **vi/en**, light/dark, responsive **320/390/1280px** đối với màn hình liên quan; tên/nhãn quá dài phải wrap/truncate hợp lý. AJAX navigation **nạp từ điển ngôn ngữ một lần và cache in-memory/trình duyệt**, tái dùng qua các lượt chuyển trang; vô hiệu hóa cache khi ngôn ngữ/bản dịch thay đổi, không load lại mỗi lần. Lazy-load bundle/plugin, hủy listener/observer/DataTable khi rời trang; tránh request trùng và mất trạng thái tìm kiếm/bộ lọc.
- Dùng đúng thành phần Metronic khi đã có sẵn, hạn chế tự dựng button/tab/select đơn điệu hoặc tái khởi tạo plugin gây lỗi giao diện. Kiểm tra loading, empty, error/retry, vi/en, dark/light, mobile/desktop và quyền API.

### Android native — phong cách Morphe đã duyệt

- Thiết kế **native/Compose**, lấy cảm hứng Morphe: nền dịu/gradient tinh tế, card chuyển sắc nhẹ bo tròn, nút bo tròn, icon trực quan, bottom navigation gọn, chữ/tương phản rõ và khoảng trắng hợp lý. Không thay UI bằng WebView giả lập.
- Hỗ trợ chọn **Theo hệ thống / Sáng / Tối** và **màu chủ đạo tùy chỉnh** (màu dựng sẵn hoặc mã #RRGGBB); lưu cục bộ và áp dụng đồng bộ. Tất cả tùy chọn chức năng đã có phải tiếp tục chỉnh được, không khóa cứng theo giao diện mặc định.
- **Giảm ghi chú, hướng dẫn dài và thông số kỹ thuật rối mắt**; chỉ hiển thị thông tin cần hành động, đưa hướng dẫn sâu vào phần trợ giúp khi cần. Ưu tiên tự động hóa thao tác đủ điều kiện rồi chỉ bật popup khắc phục khi lỗi (ví dụ Android Agent bật điều khiển ADB Wireless -> thử khởi động trước -> popup khi thất bại).
- Giao diện phải tôn trọng safe area, status bar, gesture navigation, bàn phím mềm, dark mode, tên dài, màn hình nhỏ và trợ năng. Giữ nguyên logic login, ADB/Shizuku/Accessibility, TTS, quyền thông báo, lưu tùy chọn, cập nhật APK. Khi cập nhật: tăng versionCode, cùng package/chữ ký cũ để cài đè; Android vẫn yêu cầu người dùng xác nhận cài.
- Tham khảo mã hiện hành android/agent/app/src/main/java/com/ismd5/agent/AgentAppearance.kt, MorpheStyle.kt, AgentUi.kt và docs/ANDROID_NATIVE_MORPHE.md. Đây là **quy tắc UI cho cả ba APK** chứ không có nghĩa mọi UI đã hoàn thành hoặc NotifyVN/Native đã có pipeline; **chỉ Android Agent** đang dùng pipeline VPS2 nêu ở phần trước. Mỗi ứng dụng khác cần signer và quy trình phát hành riêng đã xác minh.
- Nghiệm thu light/dark, màu tùy chọn, responsive trên điện thoại, luồng quyền/cập nhật và kiểm thử giao diện. Nếu chưa thử trên điện thoại thật, báo rõ chưa nghiệm thu thật; Robolectric/fixture không thay thế thiết bị.

## DataTables — chuẩn Web/Admin cho tính năng mới (2026-11-29)

- Đăng ký `tableId` ổn định, quyền, phạm vi dữ liệu, cột tìm/lọc/sắp xếp và chế độ tương thích cho mỗi bảng dữ liệu mới. Dùng bundle Metronic hiện có và thành phần chung trong `public/js/ui-components.js`.
- Mặc định phân trang phía máy chủ, 50 dòng/trang. Hiển thị số dòng của trang hiện tại, tổng kết quả lọc và bộ điều hướng có số trang ở dưới bảng. Nhảy tới trang đích bằng một truy vấn đọc trực tiếp. Tìm kiếm trên dữ liệu người xem được phép truy cập và dùng thứ tự ổn định.
- Cho Admin đặt chế độ phân trang/cuộn tải thêm, kích thước trang/lô và mẫu Metronic tương thích ở Website → Cài đặt bảng dữ liệu. Bảng dùng cursor tuần tự cần có truy vấn vị trí và tổng chính xác trước khi bật nhảy trang.
- Khi cuộn tải thêm, giới hạn vùng cuộn trong bảng và dùng một bộ điều khiển tải. Danh mục và báo cáo có snapshot hữu hạn có thể dùng `App.ui.snapshotTable` để áp dụng cấu hình và tìm trong phạm vi snapshot. Bảng nội dung tĩnh dùng `App.ui.staticDataTable` khi cần lọc cục bộ. Module cũ chuyển dần theo danh mục UI3, giữ tương thích các API và thao tác hiện có.
- Kiểm thử mobile/desktop, tiếng Việt/Anh, trang sâu, tìm kiếm toàn bộ tập dữ liệu, retry, hủy request cũ, cleanup khi rời tab/modal và quyền đọc/thao tác. Android native dùng UI native theo quy ước hiện có.

## Quy tắc mới bắt buộc — Hướng dẫn Hệ Thống / Hệ Thống Nâng Cao (2026-10-15)

Mọi chức năng mới hoặc nút/trạng thái/kiểu tác vụ mới trong **Admin → Hệ Thống** hoặc **Admin → Hệ Thống Nâng Cao** phải có hướng dẫn sử dụng thực tế, đầy đủ **tiếng Việt và tiếng Anh** cùng thay đổi mã. Hệ Thống dùng `system_guide.<id>` (8 phần); Hệ Thống Nâng Cao dùng `core_help.<id>` (10 phần). Nút **Hướng dẫn sử dụng** tự gắn theo tab và quyền hiện có. Không để placeholder; phải mô tả từng nút, điều kiện, quyền, các bước, trạng thái, lỗi, xác minh thành công và rủi ro/rollback. Nếu bổ sung chức năng con trong tab cũ, cập nhật hướng dẫn của tab đó.

**Bắt buộc chạy** `node scripts/check-admin-guides.js`, các kiểm thử liên quan và Fast CI: checker được gọi trong `scripts/check-project.js` trên PR và main, tự lấy danh sách tab từ mã nguồn, FAIL khi thiếu bản dịch/hướng dẫn hoặc cơ chế nút help. Developer/reviewer phải đối chiếu tính chính xác với code; checker không thể thay thế hiểu biết nghiệp vụ. Quy trình và schema: `docs/ADMIN_GUIDE_POLICY.md`. **Không chạy Full CI** nếu không có yêu cầu rõ.

## Full CI navigation assertion — 2026-10-13

Full CI xác nhận 38412786092 phát hiện assertion cũ yêu cầu ví/nạp tiền/affiliate ở menu chính sau thay đổi nhóm Người dùng. Cập nhật kiểm tra HTML render thật cho parent/child và đưa các bài Admin/core-platform vào Fast CI khi frontend đổi. Giữ hành vi menu đã yêu cầu; không đổi nghiệp vụ. VPS1 Fast CI 18/18 PASS. Full-unit local 642 PASS, bốn assertion deploy bị thiếu Bash trong container; sau bổ sung Bash, ba file liên quan 14/14 PASS. Không còn assertion chưa xử lý. CI/Full CI/runtime evidence theo PR phát hành; R8 PAUSED.

## Full CI browser repair — 2026-10-13

Lượt 38404455617 trên c153952: unit 646/646, e2e 2/2 và integration 84/84 PASS; browser 42/45 với ba lỗi. Ví/nạp tiền tự tạo thư mục ảnh; affiliate chờ network idle và xác minh request policy/HTTP trước checkout, dùng PASSKEY_BROWSER_BIN chung và assertion commission rõ. Giữ kiểm tra số tiền, ledger, replay, quyền và XSS. Timeout Full CI tăng 15→25 phút để đủ thời gian khi ba bài chạy hết ma trận. Không đổi nghiệp vụ hoặc dữ liệu production. R8 PAUSED. VPS1: Fast CI 6/6 PASS; ba bài Chromium vi/en 390/1280 3/3 PASS trên replica Mongo riêng (223.97s), không FAIL/SKIP. Full CI xác nhận trên main sau rollout để áp dụng timeout workflow mới và kiểm browser production; CI/runtime evidence theo PR phát hành.

## Native addon revision — core 1.63.2, 2026-10-13

Runtime probe identified empty settings minimized out of Mongo: hydrated document.settings={} but lean reconcile snapshot lacks settings. Previous fingerprints differed, causing reload every 5s and interrupting longer crawler jobs. Canonical revision normalizes absent settings/trust to empty objects and preserves actual digest/settings/trust changes. Website Crawler remains 1.1.0 with original-path/origin-only/no asset-count ceiling behavior. Runbook WEBSITE_CRAWLER.md; targeted/Fast CI/runtime evidence in release PR, no Full CI, R8 PAUSED.

VPS1 acceptance: Fast CI 646 unit PASS/0 FAIL/0 SKIP; isolated installed-addon Mongo/API with real reconcile during an active job PASS; Chromium vi/en 390/1280 PASS with periodic reconcile enabled. Real metadata probe on 1.63.1 confirmed hydrated settings={} versus missing lean settings and unequal old revisions. Final CI/main/runtime proof is recorded separately at the release PR.

## Website Crawler — core 1.63.1 / addon 1.1.0, 2026-10-13

Theo yêu cầu mới: chỉ tài nguyên cùng origin; URL ngoài giữ nguyên, redirect ngoài không được fetch. ZIP giữ tên/cây thư mục gốc, không hash; query/path collisions dùng thư mục biến thể dễ đọc. Bỏ trần số tài nguyên và hai field maxAssets/externalAssets; giữ budget byte/time/page hiện có, loader có version cho SPA. ZIP đã tạo trước đây không đổi. Full CI không yêu cầu, R8 PAUSED. Runbook WEBSITE_CRAWLER.md; acceptance/CI/runtime evidence ghi tại PR phát hành.

VPS1 acceptance: Fast CI 645 unit PASS/0 FAIL/0 SKIP; original paths/Unicode/query collision/off-origin retention and >1000 references without count ceiling PASS. Real installed-addon Mongo/API and Chromium vi/en 390/1280 PASS, including removed options, socket/form/owner/secrets/download/cancel/delete/disable regression. GitHub/main/deploy/runtime evidence are recorded separately in the release PR.

## Website Crawler — core 1.63.0, 2026-10-13

Tiện ích riêng crawl HTML/JS/CSS và tài nguyên khai báo, trang con cùng origin, GET/POST, headers/cookie/Basic/Bearer và request đăng nhập tùy chọn; ZIP raw/offline/manifest. Job Mongo/queue với owner/replay, credentials mã hóa/xóa ở terminal, public DNS pinning, origin isolation, giới hạn tài nguyên, hủy/xóa/24h cleanup và Socket.IO chung. Metronic vi/en. Không chạy JS/browser hay lấy backend/database; không chứng nhận bypass CAPTCHA/MFA/WAF. Runbook [WEBSITE_CRAWLER.md](docs/WEBSITE_CRAWLER.md). Full CI không yêu cầu; R8 PAUSED. Kiểm thử và CI/runtime evidence cuối ghi tại PR phát hành.

VPS1 isolated acceptance: Fast CI 643 unit PASS/0 FAIL/0 SKIP, syntax/format/static/hygiene PASS; real installed-addon Mongo/API/queue/socket/CSRF/owner/replay/secret-erasure/download/cancel/delete/disable PASS; Chromium vi/en 390/1280 real forms, realtime, secret clearing, delete-cancel and XSS text PASS; mobile visual QA checked. GitHub/main/runtime identity are separate gates recorded in the release PR.

## Quản lý SEO — core 1.62.0, 2026-10-13

Admin → Website → SEO: metadata toàn site/từng trang và Việt–Anh, canonical/hreflang/OG/Twitter, robots/sitemap, redirect nội bộ, xác minh nhà cung cấp, schema/JSON-LD, kiểm tra HTML công khai thật, import/export và lịch sử phục hồi. Metadata áp dụng phía máy chủ cho core/standalone addon; mặc định OFF giữ baseline đang chạy. Không tự chứng nhận Google index hay thứ hạng.

Lưu nháp → xem trước → xuất bản; receipt HMAC 5 phút ràng buộc chủ/phiên/revision/hash, quyền seo.read/write, CSRF/recent-auth, revision CAS/receipt retry và Mongo transaction với audit. Private URLs không được quản lý; inspector public-DNS, không cookie/redirect. Socket giới hạn quyền, giữ bản nháp khi có thay đổi từ phiên khác. Runbook [SEO_MANAGEMENT.md](docs/SEO_MANAGEMENT.md). Test/CI/runtime evidence cuối ghi tại PR phát hành; Full CI không được yêu cầu; R8/HA PAUSED.

VPS2 acceptance: Fast CI 637 unit PASS/0 FAIL/0 SKIP; syntax/format/static/hygiene PASS. SEO unit/HTTP 6 PASS, real-Mongo transaction/API PASS (CAS/replay/proof/CSRF/recent-auth/audit rollback/private/sitemap/restore), Chromium vi/en 390/1280 PASS (save/preview/cancel/publish/import/reader/realtime conflict/XSS); mobile visual QA checked. CI/deploy/runtime evidence is recorded separately in the release PR.

## Google indexing — core 1.61.0, 2026-10-13

Public robots.txt và sitemap.xml hoạt động độc lập guard đăng nhập, canonical Link header cho trang chủ core/addon với origin từ site_url/APP_URL tin cậy. Sitemap chỉ liệt kê trang chủ công khai; không đoán các URL cần đăng nhập hoặc tiện ích chưa được đánh giá. X-Robots-Tag noindex/nofollow cho API/quản trị/xác thực/hồ sơ/ví/cửa hàng/affiliate; bảo vệ quyền truy cập hiện có giữ nguyên.

Tệp xác minh Google tùy chọn từ config google_search_console_verification: tên google<hex>.html hợp lệ, nội dung cố định chính xác, không nhận arbitrary HTML/path. Mặc định chưa cấu hình. Không thêm dependency/env/port/migration. Kiểm thử HTTP thực gồm Host injection, fallback origin, sitemap whitelist, private noindex, verification match/404 và setup chưa xong.

Search Console acceptance ngày 2026-10-13: thuộc tính HTTPS tự xác minh bằng nhà cung cấp tên miền; URL Inspection báo trang chủ đã lập chỉ mục (URL nằm trên Google), và yêu cầu cập nhật chỉ mục đã được Google nhận vào hàng đợi. Sitemap đã gửi; báo cáo ban đầu không thể tìm nạp, nhưng Live Test lúc 00:56 (Asia/Ho_Chi_Minh) xác nhận crawl allowed Có và page fetch Thành công. Đã gửi lại một lần; trạng thái xử lý sitemap cần đối chiếu riêng, không gộp với kết quả trang chủ. Google quyết định việc lập chỉ mục; sitemap hoặc HTTP200 không chứng nhận đã index. Full CI không được yêu cầu; R8/HA PAUSED. Runbook [GOOGLE_INDEXING.md](docs/GOOGLE_INDEXING.md). CI/runtime evidence ghi trong PR phát hành.

## Thống kê danh tính và nguồn — core 1.60.0, 2026-10-12

Sửa nhận diện bằng tài khoản đã xác thực trên từng lượt truy cập và phiên realtime; đăng xuất xóa danh tính hiện tại nhưng giữ lịch sử tài khoản đã thấy. IP có thể dùng chung, không đồng nhất IP với một người; lượt khách cũ không được gắn ngược vào tài khoản. Nhận diện cả Admin trên trang công khai, vẫn loại trang quản trị/API/bot/tài nguyên.

Nguồn phiên gồm affiliate (link hợp lệ và tên người giới thiệu), Google, Facebook, Zalo, website khác, trực tiếp/không có referrer và không xác định. Link affiliate được thống kê dù chương trình hoa hồng OFF; không thay attribution tài chính. Giữ nguồn khi chuyển trang nội bộ, loại query/credential khỏi referrer, kiểm domain chính xác và chống phản hồi chậm ghi đè nguồn/danh tính mới. Direct không đủ bằng chứng phân biệt tự gõ URL, bookmark hay trình duyệt che referrer.

Metronic vi/en, bảng IP/tài khoản/lịch sử/nguồn, tìm theo tên/email/nguồn và Socket.IO theo quyền. Kiểm thử Mongo xác thực/đăng xuất/chung IP/affiliate/legacy/response ordering và Chromium vi/en 390/1280 PASS trên VPS2. Fast CI và exact-head GitHub/main/deploy/runtime là gate riêng, evidence ghi trong PR phát hành. Không Full CI; R8/HA PAUSED. Runbook [ANALYTICS_ATTRIBUTION.md](docs/ANALYTICS_ATTRIBUTION.md).

M4 đã hoàn tất: PR #11, main/runtime db1098fca075ddfe9c8f3ff7fda52571f8fe1a57 (1.59.0), main CI 38269039315 và Deploy Production 38269088913 PASS, health/readiness và browser production vi/en 390/1280 PASS.

## Giới thiệu / M4 — core 1.59.0, 2026-10-12

Affiliate một cấp: link riêng, lượt mở link/tài khoản/đơn hợp lệ; cookie HttpOnly token ngẫu nhiên với record máy chủ, thời hạn mặc định 30 ngày. Link phải được mở trước khi tạo tài khoản; gắn một lần ở đăng ký hoặc phiên đầu chung cho password/social/passkey. Không gắn lại tài khoản cũ, tự giới thiệu hoặc tái sử dụng click đã nhận tài khoản. Không tính nạp tiền; chỉ checkout đơn fulfilled. Admin cấu hình phần trăm (basis point nguyên) hoặc VND mỗi đơn vị theo sản phẩm, cap theo tiền dòng và snapshot chính sách khi mua. Pending → Admin approve/cancel → available → chủ hoa hồng quyết toán vào ví.

Checkout/refund/duyệt/quyết toán cùng Mongo transaction: order fence, commission terminal state, unique ledger source, wallet/debt, audit, notification; replay không ghi tiền lần hai. Hoàn tiền hủy pending/available; hoa hồng paid thu hồi phần ví còn đủ, phần đã tiêu ghi debt rồi bù trừ vào lần quyết toán tiếp theo. Hoàn đơn sau quyết toán có offset phục hồi đúng phần debt đã bù trừ. Ví không âm, không có rút tiền ra ngân hàng hoặc tự trả provider. Chương trình mặc định OFF, sản phẩm mặc định không có chính sách hoa hồng.

Metronic/i18n vi-en, owner-scoped API/socket, grant affiliate.read/write, recent-auth/CSRF và rate limits. Chính sách/sản phẩm phân trang cursor, nội dung người dùng hiển thị bằng text. Migration 20261012_002_affiliate_access additive/backward-compatible với checksum cố định; gate chặn downgrade về source thiếu đối soát/refund M4. Runbook [AFFILIATE_M4.md](docs/AFFILIATE_M4.md). R8/HA vẫn PAUSED; Full CI không được yêu cầu. CI/deploy/runtime của 1.59.0 phải ghi evidence đúng SHA trong PR, không dùng kết quả 1.58.0.

VPS acceptance: Fast CI 626 unit PASS/0 FAIL/0 SKIP; syntax/format/static/hygiene PASS. Targeted wallet/deposit/commerce/M4 unit and real-Mongo 16/16 PASS, including real signup/session attribution, uppercase product ID normalization, policy pagination/snapshot, duplicate/cross-owner decisions/transfers, payout/refund races, partial recovery/debt/offset restoration and audit fault rollback. Chromium M4 user/Admin vi/en 390/1280 PASS with actual policy/approval forms, live signup counters/program toggle/approval/refund, cancellation, ordinary-user reauth/cancel, committed-response loss/reload, XSS-safe text and reader grants; M3 Chromium regression PASS. Migration index up repeated, older-source gate refusal and pre-M4 Mongo backup gzip integrity PASS. GitHub/main/runtime evidence is a separate gate recorded in the M4 PR.

## Cửa hàng / M3 — core 1.58.0, 2026-10-12

Products (digital/service/addon), owner cart with revision CAS and server quote hash, wallet checkout, immutable receipts, internal entitlements and full Admin refunds. Checkout/refund atomically update wallet/ledger/order/grants/cart/audit/notices; no charged-but-unfulfilled state for internal DB delivery. Recent-auth/CSRF, stable checkout keys through reload/reauth cancellation, unique source/order ledger and scoped Socket.IO. Addon purchase policy is explicit and keeps free addons unchanged; paid access checked in user enable/page, worker, private native routes/assets and API-key gateway. Public shares/static public assets remain public; paid public tool/homepage execution is unsupported and fails closed. Metronic user/Admin vi/en 390/1280. VPS and exact CI/main/runtime evidence are recorded in the M3 PR. No Full CI requested; M4 affiliate not started, R8/HA PAUSED. Runbook [COMMERCE_M3.md](docs/COMMERCE_M3.md).

VPS acceptance: Fast CI 623 unit PASS/0 FAIL/0 SKIP; syntax/format/static/hygiene PASS. Targeted unit/API-key/Mongo 13/13 PASS, covering checkout/refund replay across actors, distinct-key same-cart race, price/revision fences, owner-bound quotes, fulfillment/refund-audit rollback, entitlement expiry and paid page/worker/UI/native/API-key gates. Chromium user/Admin vi/en 390/1280 PASS: actual product form, cart/purchase/private delivery/full refund, XSS-safe text/realtime, cancel payment/reauth, regular-user expired-session reauth, cart change during confirmation, lost committed response/reload retry. Migration index up twice and old-source compatibility refusal checked; pre-M3 backup created and gzip integrity PASS. Final GitHub/main/runtime results are recorded separately in the M3 PR.

## Nạp tiền M2 — core 1.57.0, 2026-10-12

Manual deposits: user creates an owner-scoped request with stable replay key, unique payment reference, immutable amount/instruction/deadline snapshot; Admin configures limits/instructions and approves/rejects with deposits.read/write + recent-auth. Approval atomically writes status, Wallet, WalletTransaction(source=deposit/sourceId), audit and in-app notices; no automatic banking/provider callback. Expired requests cannot be approved. Concurrent decisions are terminal; same decision retries return the committed result. Metronic vi/en 390/1280, scoped Socket.IO, reload-safe creation keys. Existing wallet posting primitive reused and M1 regression covered. VPS integration/browser acceptance and Fast CI are recorded in the M2 PR; release gates require exact-head GitHub CI and main/runtime SHA/health/readiness. Deposits default OFF until an administrator supplies real payment instructions and enables them. M3 cart/orders and M4 affiliate not started; no Full CI requested; R8/HA remain PAUSED. Runbook [WALLET_M2.md](docs/WALLET_M2.md).

VPS acceptance: Fast CI 620 unit PASS, 0 FAIL, 0 SKIP; syntax/format/static/hygiene PASS. Wallet + deposit unit/Mongo checks 11/11 PASS, including different reviewers, first-wallet race, opposite decisions, expiry, replay, notice rollback and deposit-audit failure after wallet posting. M2 Chromium user/Admin vi/en 390/1280 PASS including settings save, cancellation, XSS text, realtime and lost-response/reload retry; M1 Chromium regression PASS. Pre-M2 production Mongo archive created and gzip integrity verified. GitHub CI and rollout identity are recorded separately in the M2 PR.

## Ví người dùng M1 — core 1.56.0, 2026-10-12

Ví VND/sổ giao dịch, admin cộng-trừ có lý do và quyền wallets.read/write riêng, recent-auth/CSRF; transaction atomic Wallet + ledger + audit + in-app notification, chống trùng và trừ đồng thời. Metronic vi/en, socket giới hạn chủ ví/quyền admin; giữ key yêu cầu chưa xác định qua reload/lỗi reauth và cách ly theo admin. Compose replica app-rs một node, oplog 128 MiB, giữ volume; không là HA. VPS Fast CI 617 PASS/0 FAIL/0 SKIP; real Mongo integration PASS; user/Admin Chromium vi/en 390/1280 và retry PASS; chuyển đổi/rollback cùng volume PASS. Backup trước rollout đã tạo, integrity PASS. Trạng thái CI/merge/deploy/runtime cuối phải đối chiếu workflow và PR nhánh feat/wallet-m1. M2 nạp tiền, M3 giỏ hàng, M4 affiliate chưa triển khai; không tự bắt đầu trong cùng lượt. Không Full CI; R8/HA PAUSED. Runbook [WALLET_M1.md](docs/WALLET_M1.md).

## Admin Full CI trực tiếp/realtime — core 1.55.1, 2026-10-12

Sửa lỗi cold lazy load: App.ensureRecentAuth tải admin-operations khi cần, không chụp helper undefined lúc mở Admin. Nút CI khóa trước xác thực, toast lỗi và không gửi trùng. Thêm job/step GitHub hiện tại, duration, kết quả và tail test qua socket; HTTP cũ không lùi trạng thái đang chạy. Workflow gửi log TAP đã lọc bằng GitHub OIDC, kiểm issuer/audience/repository/workflow/main/event/runtime SHA/run/attempt; Mongo CAS/TTL 24h, giới hạn tail và quyền updates.read. Không thêm secret SSH/root vào Full CI. Giữ các lệnh test, exit code, artifact và recorder. Browser cold-load/API/audit vi-en 390/1280 PASS; Mongo signed callback/replay/expiry PASS. Local Fast CI 607 PASS/0 FAIL/0 SKIP (PHP 8.4), 20 targeted PASS; hai integration cũ đã chạy lại PASS. GitHub CI/deploy và một lượt acceptance Full CI từ luồng Admin trên release mới PENDING tới khi rollout. R8/HA PAUSED. Runbook [ADMIN_FULL_CI.md](ADMIN_FULL_CI.md).

Baseline 1.55.0 đã merge/deploy ở PR #3, SHA 3bf6b19ac55dcc770086b32ac757759296db1691: GitHub CI/browser/deploy/health/readiness PASS. Full CI 38158887674 do chủ repository chạy trực tiếp trên GitHub FAIL vì hai assertion integration cũ (Web Push nội dung thật và trường announcementFormat); cập nhật assertions theo source/changelog hiện tại, không thay hành vi production để làm test qua. AI thật vẫn HTTP429 thiếu số dư; token host tạo PR vẫn HTTP403 cần Pull requests write.

## AI sửa mã và kiểm tra Admin Full CI — core 1.55.0, 2026-10-11

AI chọn tối đa 5 file JavaScript hiện có trong phạm vi cho phép, đọc source đúng release và tạo bản sửa có cấu trúc; admin xem trước/xác nhận. Worker host tạo nhánh riêng, kiểm thử trong Docker không mạng/secret/socket rồi push và mở PR. Không sửa checkout production; GitHub Fast CI/main CI/pipeline vẫn là gate. Owner/expiry/CAS/audit và receipt chống chạy trùng; mất phản hồi là UNKNOWN, không replay. Full CI Admin có audit gate trước dispatch và giữ kết quả dispatch nếu đồng bộ trạng thái lỗi. Live OpenAI probe vẫn HTTP 429 credit_balance_exhausted; fixture không chứng nhận AI thật. VPS targeted 41 PASS, browser trợ lý và Admin Full CI vi/en 390/1280 PASS; Mongo owner/expiry/concurrent CAS PASS; worker thật trên repository/remote cục bộ đạt 602 unit + static/hygiene, PR API fixture; sandbox boundary probe PASS. Local Fast CI 605 PASS, 0 FAIL, 0 SKIP (PHP 8.4); CI/rollout baseline đã xác nhận tại PR #3; Full CI chủ repository chạy sau đó xem mục 1.55.1, R8/HA PAUSED. Runbook ADMIN_AI_ASSISTANT.md.

## Tiến độ hồ sơ phát triển — core 1.54.0, 2026-10-11

Bổ sung lịch sử tiến độ do admin tự ghi nhận cho từng bước của hồ sơ, dùng không cần API key. Bản ghi append-only, owner/expiry, CAS revision chống lưu trùng hoặc ghi đè, audit trước cập nhật, che thông tin nhạy cảm và socket invalidation. Trạng thái reported_complete cần SHA 40hex và ghi chú; không là chứng nhận test/CI/deploy. Baseline vẫn giữ nguyên, không tự chạy provider/shell. Head đã cập nhật từ main 1.53.1: VPS targeted 29 PASS; Mongo thật owner/expiry/concurrent CAS/history PASS; browser vi/en 390/1280 có/không key PASS. Local Fast CI 596 PASS, 0 FAIL, 0 SKIP với PHP 8.4 riêng. GitHub CI/deploy/runtime đúng SHA phải kiểm trước báo deployed. Full CI không được yêu cầu; R8/HA PAUSED. [Runbook](ADMIN_AI_ASSISTANT.md).

## Lịch sử chuyển GitHub — core 1.53.1, 2026-10-11

Lần chuyển này đã sao chép mã, lịch sử và 226 nhánh. Giữ nguyên remote lưu trữ và quyền truy cập lịch sử. Nguồn cho lần chạy hiện tại do GitHub xác nhận.

# Quy tắc làm việc với ISMD5

## Full CI chỉ theo yêu cầu — 2026-10-09

Quyết định mới của chủ repository thay thế quy tắc Full CI tuần/labeled PR/thay đổi lớn trước đây: chỉ dispatch khi có yêu cầu rõ hoặc thao tác bấm nút của chủ repository. Fast CI, test liên quan và deploy checks vẫn giữ. Lịch sử R4/R5 ghi nhận kiểm thử đã thực hiện theo quy tắc cũ, không phải chỉ dẫn để tự chạy lại.

Các yêu cầu dưới đây do chủ repository cung cấp. Áp dụng cho toàn bộ repository và các phiên làm việc sau.

## Tiếp tục công việc giữa các phiên

Trước khi bắt đầu một yêu cầu tiếp tục/phát triển mới:

1. Đọc `AGENTS.md`.
2. Đọc `docs/PROJECT_STATUS.md`.
3. Đọc `docs/ROADMAP.md`.
4. Kiểm tra `git status`, `git log` gần nhất và source hiện tại để xác nhận trạng thái thực tế.
5. Khi nhiệm vụ phụ thuộc runtime/production/CI, kiểm tra trạng thái đó trước khi kết luận công việc đã hoàn tất.

Thứ tự nguồn sự thật khi có khác biệt:

1. Source hiện tại + Git.
2. CI/CD và runtime/database thực tế khi liên quan.
3. `docs/PROJECT_STATUS.md`.
4. `docs/ROADMAP.md`.
5. Lịch sử hội thoại.

Không đoán tiến độ từ lịch sử chat nếu source/Git cho kết quả khác. Nếu tài liệu bị cũ, cập nhật tài liệu trong cùng PR/commit.

Khi chủ repository nói **“tiếp tục”** mà không chỉ định chức năng:

- Chọn mục chưa hoàn thành có độ ưu tiên cao nhất trong `docs/ROADMAP.md`.
- Rà source trước để chắc chức năng đó chưa tồn tại hoặc chưa hoàn chỉnh; tận dụng foundation có sẵn, không tạo hệ thống trùng.
- **Mỗi lượt chỉ triển khai một chức năng lõi.**
- Hoàn tất test liên quan/Fast CI/merge/deploy/health/readiness cho chức năng đó; Full CI theo docs/CI_POLICY.md, cập nhật `docs/PROJECT_STATUS.md` và `docs/ROADMAP.md`, rồi **dừng và chờ chủ repository nói “tiếp tục”**.
- Không tự bắt đầu mục roadmap kế tiếp trong cùng lượt.

## Quy trình mặc định: làm và kiểm thử trên VPS — 2026-10-09

Theo lựa chọn của chủ repository: làm và kiểm thử trên VPS, sau đó lưu lên GitHub.

1. Tạo branch/worktree riêng trên VPS từ main đã đối chiếu; giữ `/www/wwwroot/quangit.pro` cho bản đang triển khai. Không sửa thử trực tiếp checkout production.
2. Sửa mã, chạy syntax/format/static và test liên quan ngay tại worktree; sửa lỗi và chạy lại ở VPS trước khi push. Gom một thay đổi hoàn chỉnh, tránh push từng lần thử.
3. Test dùng container, MongoDB/Redis, volume, port loopback và khóa test riêng; không dùng database hoặc writable volume production. Kiểm RAM/disk trước; chạy tuần tự, giới hạn tài nguyên và không chạy đồng thời bộ test nặng với build/deploy. Với VPS 2 vCPU/khoảng 2 GB hiện tại, chỉ chạy nhóm phù hợp; Full CI chỉ dùng GitHub khi chủ repository yêu cầu rõ; thiếu tài nguyên local không tự cho phép chạy Full CI, ghi rõ phần chưa kiểm local.
4. Khi local checks đạt, cập nhật tài liệu/CHANGELOG, commit và push nhánh ổn định lên GitHub; mở PR. CI bắt buộc vẫn phải completed/success trên head mới nhất trước merge. Local PASS không thay thế chứng nhận GitHub hoặc bypass branch protection.
5. CI PASS thì merge theo quyền đã được cấp; deploy bằng pipeline/deploy.sh hiện có từ commit main đã kiểm chứng. Giữ runtime SHA, health/readiness, provider smoke và phương án rollback hiện có. Không tự đổi sang deploy mã chưa lưu Git hoặc bỏ gate.
6. Báo rõ local tests, CI, commit/PR và runtime sau deploy; cleanup chỉ container/volume test thuộc công việc khi dùng xong. Giữ công việc chưa commit trong worktree để tiếp tục nếu bị dừng.

GitHub là nơi lưu mã nguồn/lịch sử và kiểm tra cuối; VPS là nơi phát triển và kiểm thử trước push. Không cần cài self-hosted runner hoặc mở public port test. Chi tiết CI: `docs/CI_POLICY.md`.

## Frontend

- Text hiển thị trong JavaScript frontend lõi dùng App.t(key, vars), định nghĩa tại locales/vi.json và locales/en.json để sửa được qua Quản lý ngôn ngữ. Không thêm helper vi ? chữ Việt : chữ Anh hoặc từ điển riêng trong JS.
- Giữ mã API, CSS selector, locale/date format và dữ liệu người dùng ngoài bản dịch. Chèn bản dịch vào HTML phải escape; dùng textContent cho text thông thường. Hướng dẫn và phạm vi kiểm tra: docs/FRONTEND_I18N.md.

- **Website/Admin** dùng template Bootstrap **Metronic v8.2.1**, theo mục **Quy tắc UI mới — Web Metronic 8.2.1 & Android Morphe** ở đầu tài liệu; ưu tiên tối đa component/plugin có sẵn thay vì tự dựng nút/tab/select đơn điệu.
- Giao diện Android native theo chuẩn **Morphe-inspired**, không áp dụng Metronic HTML cho APK.
- Tuân theo quy ước thao tác trong `docs/UI_CONVENTIONS.md`.
- Từ ba thao tác trên cùng một tài nguyên, ưu tiên menu thả xuống và dùng `App.actionMenu`.
- Dùng SweetAlert2 cho hộp thoại thay `alert`, `confirm`, `prompt` mặc định: `await App.alert(message)`, `await App.confirm(message)`, `await App.prompt(message, initialValue)`. Luôn chờ kết quả xác nhận/nhập liệu trước khi gọi API; Hủy/Escape không thực hiện thao tác. Không ghi đè API đồng bộ mặc định bằng hàm trả Promise.
- Toàn bộ thông báo kết quả thành công/lỗi sau thao tác dùng **toast nổi** qua `App.toast(message, isError)`, không thêm label/banner alert vào form/trang và không cuộn trang để xem kết quả. `App.actionNotice` là helper tương thích cho addon cũ và cũng hiển thị toast. Nội dung thông báo dùng text, hỗ trợ bàn phím/trình đọc màn hình. Giữ dữ liệu, trạng thái và hướng dẫn lâu dài trong giao diện khi người dùng cần đọc hoặc sử dụng chúng.
- Hành động nguy hiểm nằm cuối menu.

## Cập nhật liên tục

- Chức năng cần cập nhật liên tục dùng **Socket.IO** trên kết nối chung `App.socket`; không dùng AJAX polling mỗi vài giây.
- Phát sự kiện khi dữ liệu thay đổi, giới hạn người nhận theo tài khoản/quyền; không phát dữ liệu riêng tư ra kênh công khai.
- HTTP/AJAX dùng cho tải ban đầu, thao tác người dùng và đồng bộ lại một lần khi socket kết nối lại hoặc trang được mở lại. Không bật vòng polling dự phòng mặc định.
- Hủy listener khi rời trang; tránh listener trùng, request đồng thời và bỏ lỡ sự kiện lúc đồng bộ. Giữ timer cục bộ cho đồng hồ/đếm ngược và socket heartbeat; tác vụ định kỳ ở máy chủ vẫn dùng scheduler khi cần.

## Chuyển đổi giao diện

- Website/Admin giữ thiết kế dựa trên Metronic 8.2.1 và backend hiện tại; Android native áp dụng chuẩn Morphe theo mục UI mới ở đầu tài liệu. Không thay đổi nghiệp vụ khi chỉ làm lại giao diện; tham khảo `docs/MIGRATION_V1_1.md`.
- Banking được phép dưới dạng tiện ích riêng trong `examples/addons/banking` theo yêu cầu mới của chủ repository ngày 2026-10-03: Techcombank và Vietcombank gọi API trực tiếp theo app cũ; MB chờ hoàn thiện. Không dùng connector. Không nạp banking vào core; chỉ nạp khi tiện ích được cài/bật.
- Tiếp tục loại trừ cơ chế RSA/AES truyền tải giữa trình duyệt và core. Giao thức mã hóa API Vietcombank được phép riêng trong addon; tạo khóa client mới, không nhập khóa riêng cũ. Tiếp tục loại trừ JWT lưu trong `localStorage`.

## File, phân quyền và chỉnh giao diện

- Mỗi tài khoản có kho file riêng; bảo đảm cách ly dữ liệu giữa các tài khoản.
- Tôn trọng giới hạn quyền addon; tham khảo `docs/FILES_AND_LAYOUT.md`.
- Chỉnh giao diện theo quy trình **lưu nháp → xem trước → xuất bản**.

## Phát hành

- Git là nguồn chuẩn; tham khảo `RELEASE.md`.
- Khi phát hành thay đổi tính năng hoặc hành vi core, tăng phiên bản semantic bằng `npm version <version> --no-git-tag-version --ignore-scripts` để đồng bộ package.json và lockfile; ghi CHANGELOG trong cùng thay đổi. Các build cùng phiên bản vẫn phải phân biệt bằng Git SHA.
- Không sửa lockfile thủ công; dùng công cụ quản lý dependency để tạo hoặc cập nhật.
- Không commit bí mật, kể cả trong môi trường dev.
- Chạy `npm run release:check` trước khi đóng ZIP. Deploy thường dùng test liên quan + Fast CI; Full CI theo docs/CI_POLICY.md.
- Cập nhật `CHANGELOG.md` khi thay đổi hành vi người dùng hoặc vận hành.

## Hướng dẫn cài đặt VPS

- `DEPLOYMENT.md` là hướng dẫn chuẩn để cài mới, chuyển VPS, cập nhật và phục hồi hệ thống lõi.
- Khi thay đổi yêu cầu hoặc bước cài đặt/vận hành, cập nhật `DEPLOYMENT.md` trong cùng PR/commit; giữ đúng ngày và phiên bản đã đối chiếu. Áp dụng cho Docker/runtime/dependency, biến môi trường và khóa, port/volume/proxy/HTTPS, setup, backup/restore, passkey và script/workflow triển khai/updater.
- Đối chiếu hướng dẫn với mã nguồn và cấu hình hiện tại; ghi các thay đổi vận hành vào `CHANGELOG.md`. Không đưa bí mật thật vào tài liệu hoặc bỏ qua dữ liệu/khóa cần giữ khi chuyển máy.

## Phong cách mã nguồn

- Viết code tối giản, dễ đọc và dễ debug; tránh thêm lớp trừu tượng không cần thiết.
- Hạn chế `require` rải rác ở nhiều nơi. Ưu tiên tập trung việc nạp và kết nối module tại các điểm chung, tương tự `routers/index.js`, khi phù hợp với cấu trúc ứng dụng.
- `first_app.zip` là ứng dụng cũ và là tài liệu tham khảo về phong cách viết mã của chủ repository. Khi có file này, đọc cấu trúc thư mục, cấu trúc dữ liệu và cách tổ chức mã để giữ phong cách quen thuộc, dễ debug và bảo trì.
- Nếu không tìm thấy `first_app.zip`, không giả định đã đọc nó; sử dụng tài liệu và mã hiện có, đồng thời nêu rõ khi việc thiếu file ảnh hưởng đến công việc.

## Môi trường phát triển

- Chủ repository xác nhận ứng dụng đang ở môi trường dev và chấp nhận việc lộ key, khóa bí mật hoặc env trong môi trường này; không dùng rủi ro giả định đó làm lý do tự động chặn công việc hoặc hỏi lại.
- Vẫn tránh in hoặc sao chép giá trị bí mật khi không cần thiết cho yêu cầu; không commit bí mật theo quy tắc phát hành ở trên. Đây không phải yêu cầu công khai mọi bí mật, và không tự động áp dụng cho môi trường production.

## CI và merge

## CI cadence — 2026-10-09

- Mỗi thay đổi: test liên quan và Fast CI trên commit mới nhất trước merge.
- Mỗi deploy: health/readiness, kiểm đúng runtime SHA và smoke provider hiện có.
- Full CI chỉ chạy khi chủ repository yêu cầu rõ “chạy Full CI” hoặc “test toàn bộ”, hoặc chủ động bấm Chạy Full CI/Run workflow. Không tự chạy theo lịch, PR, nhãn, deploy hoặc độ lớn/rủi ro thay đổi. “Tiếp tục”, “triển khai”, “test liên quan” không phải yêu cầu Full CI.
- Chỉ gắn nhãn full-ci-required khi chủ repository yêu cầu Full CI trước merge. Nhãn chỉ chặn merge chờ kết quả, không dispatch workflow. Dispatch trên main với sha=head đầy đủ và production=false; kiểm completed/success cho đúng SHA đã checkout. Nếu yêu cầu mới đến sau Fast CI, agent kiểm kết quả rồi merge bằng công cụ hiện có; callback manual không tự merge. Không coi skipped là PASS.
- Full CI pre-merge kiểm source trên môi trường riêng, không ghi certification cho SHA chưa deploy.
- Full CI thủ công trên main: SHA đầy đủ hoặc để trống lấy main hiện tại; production=true kiểm browser production và ghi evidence. SHA chưa deploy dùng production=false.
- Deploy thường không gọi Full CI. Health/readiness có thể PASS khi certification awaiting_evidence; không mượn evidence SHA cũ. Không có lịch Full CI tự động.


- Chủ repository đã cho phép **tự động merge các thay đổi được yêu cầu sau khi CI pass, không cần hỏi lại**.
- Kiểm tra CI bắt buộc đã chạy và pass trên commit mới nhất của PR trước khi merge; không coi CI chưa chạy hoặc bị bỏ qua là pass.
- Tuân thủ branch protection và quy trình của repository; không bỏ qua kiểm tra bắt buộc, không force push hoặc dùng quyền vượt bảo vệ để thực hiện merge.
- Nếu CI thất bại, sửa lỗi trong phạm vi công việc và chạy lại. Nếu merge bị chặn bởi quyền truy cập hoặc yêu cầu của nền tảng, báo rõ trở ngại.

# GitHub App và vòng đời hồ sơ production

Từ core 1.86.0, vào Admin → Hệ thống nâng cao → GitHub → Công cụ → Cấu hình GitHub để quản lý Repository production, GitHub App và hồ sơ. Cập nhật, Push GitHub và Deploy production dùng cấu hình đang kích hoạt.

## Duyệt repository

Trong Admin → Hệ thống nâng cao → GitHub, đối chiếu tên repository và nhánh mặc định trước khi thao tác. Mở **Kiểm thử toàn hệ thống** để xem kết quả, job và nhật ký. Mở bảng này không chạy kiểm thử. Cập nhật và triển khai vẫn ở **Quản lý cập nhật**.

- Chọn một trong tám tab. Tìm theo tên, số, nhánh, tên workflow hoặc SHA. Chọn trạng thái để lọc thêm. Số đếm tính trên các mục đã tải. **Xóa bộ lọc** đặt lại cả hai điều kiện.
- **Tải trang tiếp** đọc tối đa 15 mục từ GitHub. API Issues cũng trả về PR nên một trang có thể không có issue. Chọn **Thử lại** nếu tải lỗi. **Làm mới** lấy lại trang đầu và giữ bộ lọc.
- Mỗi tab giữ tối đa 75 mục trong 30 giây khi chuyển tab. Việc ghi dữ liệu làm mất hiệu lực các danh sách đã lưu. Đổi repository hoặc rời trang xóa dữ liệu trong bộ nhớ. Chi tiết job và diff được đọc khi mở.
- Bấm mã commit để sao chép đủ 40 ký tự. Mở **So sánh nhánh** hoặc dùng **So sánh** trên dòng nhánh, tag hay commit. Đổi chiều sẽ xóa kết quả cũ. Chọn **So sánh** để đọc lại. Mở từng tệp để xem dòng thêm, dòng xóa và cảnh báo rút gọn nếu có.
- Trong **Actions**, đối chiếu mã lượt chạy, nhánh, SHA và lần thử. Chỉ lượt PR thuộc workflow cho phép mới có nút hủy hoặc chạy lại job lỗi. Cần `updates.write`, xác nhận và xác thực gần đây. Nếu GitHub đã chuyển lần thử, làm mới danh sách trước khi quyết định lại.

## Cấu hình App

Đọc metadata cần `updates.read` và `secrets.read`. Lưu/thử/áp dụng/khôi phục cần `updates.write`, `secrets.write`, CSRF và xác thực gần đây. Chọn App ID, Installation ID và PEM của App đã được cài vào repository production; quyền phải được GitHub cấp và phê duyệt, không thể tự tăng qua form.

1. Nhập App ID và Installation ID. Dán PEM hoặc chọn tệp tối đa 16 KiB; để trống giữ khóa active.
2. **Lưu nháp**: server tự khởi tạo vault nếu thiếu. Cấu hình đang chạy chưa đổi.
3. **Kiểm tra GitHub App**: xác minh chữ ký RSA, App/installation, tình trạng suspension, repository ID và quyền cần cho quản lý cập nhật. Form hiển thị fingerprint và quyền, không hiển thị khóa đã lưu.
4. **Áp dụng**: kiểm tra lại bộ credential và tác vụ đang chạy, rồi chuyển toàn bộ revision. App ID và PEM không thể được đọc ở hai revision khác nhau. Hủy xác nhận/xác thực không gửi thao tác.
5. **Khôi phục cấu hình trước**: kiểm tra lại credential trước khi chuyển. Không tự bỏ gate hoặc gọi Full CI.

Một phiên khác lưu trước sẽ làm revision cũ bị từ chối. Giữ bản nháp để đối chiếu; Tải lại trạng thái yêu cầu xác nhận nếu có nội dung chưa lưu. Mất phản hồi không tự gửi lại lệnh. Kiểm tra trạng thái và operation ID trước khi tiếp tục.

## Lưu trữ và phục hồi

Host giữ `/www/server/app-update/production-vault` root:root 0700. `github-app-state.json` 0600 chứa active, draft, previous, revision và biên nhận thao tác, bao gồm PEM; không đưa vào Git, container, log hay backup công khai. Các API, audit và Socket.IO chỉ có metadata được phép. Tệp legacy `github-app.json`/`github-app.pem` được đọc khi chưa có active mới; App ID dạng số trong tệp cũ được chuyển thành chuỗi khi đọc.

Backup vault bằng quy trình backup host có mã hóa và giới hạn quyền. Khôi phục cả bộ thay vì một PEM riêng lẻ. Giữ owner/mode, từ chối symlink. Các tệp PEM ngoài danh sách quản lý không bị tự xóa. Nếu khóa đã bị thu hồi trên GitHub, bản sao local không làm khóa đó hợp lệ trở lại.

## Code Editor

Lưu bản nháp, xem diff rồi chọn Push GitHub. Publisher kiểm đúng repository public/private đã được chấp thuận, lấy bot login từ App được xác thực, kiểm cả head/base và giữ gate CI trên đúng SHA trước merge. Sai repository/fork/bot/SHA bị chặn. Lỗi hiển thị nguyên nhân và bước thực tế; không cần xóa bản nháp để sửa cấu hình App.

Áp dụng Docker tiếp tục theo luồng riêng hiện có. Thay cấu hình App bị chặn khi publisher giữ khóa hoặc còn tác vụ phát hành. Với trạng thái chưa xác định sau push/merge, đối soát trước khi thử thao tác mới.

Khi áp dụng hoặc khôi phục, host đối chiếu bot ID/login bằng API GitHub rồi đồng bộ metadata công khai vào biến repository `ISMD5_EDITOR_APP_IDENTITY`. CI lấy biến qua `vars`, xác minh đúng bot, repository, đường dẫn source và SHA; PR không tự cung cấp danh tính. Thiếu biến dùng danh tính App legacy đã ghim; biến sai định dạng bị từ chối. Gate public vẫn kiểm repository/chủ sở hữu đã duyệt và giữ CI, Lab, Fleet, Production.

Host lưu dấu tác vụ trước khi đổi biến GitHub. Nếu mất phản hồi, credential bị khóa ở trạng thái chờ đối soát; mở lại form và thử lại đúng thao tác Áp dụng/Khôi phục để tiếp tục cùng operation ID. Chỉ sau khi đọc lại đúng metadata GitHub mới chuyển bộ App ID/PEM nguyên tử. Không sửa biến thủ công để bỏ qua lỗi.

## Danh sách repository và kiểm tra sơ bộ

Trong **Repository Production**, mở **Repository GitHub App có quyền truy cập** để xem các repository Public và Private theo từng trang. Chọn kết nối đang dùng hoặc bản nháp GitHub App do mình lưu. Khi bấm repository, host xác minh lại phạm vi installation rồi đọc ID, owner, main SHA, bảo vệ nhánh và trạng thái các workflow. Nguồn Public được kiểm tra thêm môi trường ismd5-production-public.

Kiểm tra sơ bộ dùng token chỉ đọc. Kết quả được hiển thị riêng với kiểm tra kết nối Production có biên nhận. Nguồn đang được phép phát hành có thể điền vào form thiết lập hiện có. Nguồn mới có thể lưu thành bản nháp riêng của quản trị viên. Mỗi lần lưu lấy lại danh tính repository, main SHA và kết quả kiểm tra từ GitHub với App đã chọn. Nếu thông tin khác bước kiểm tra sơ bộ, kiểm tra lại trước khi lưu.

Bản nháp hiển thị lại sau khi tải trang. Dùng **Kiểm tra lại** rồi **Lưu nháp nguồn** để giữ kết quả mới. Dùng **Bỏ bản nháp** để xóa lựa chọn. Trạng thái hết hạn xuất hiện sau một giờ hoặc khi revision của GitHub App đã đổi. Bản nháp dùng dữ liệu từ GitHub và mã tham chiếu App. Mã token và PEM chỉ nằm trong cơ chế App hiện có. Lưu và bỏ bản nháp yêu cầu hai quyền ghi và xác thực gần đây. Hồ sơ phát hành đang dùng tiếp tục lấy từ quy trình kích hoạt hiện có.

## Mốc xác minh nguồn Production đang dùng

Trong danh sách repository, chọn **Xác minh nguồn đang dùng**. Máy chủ lấy repository ID và hồ sơ đã kích hoạt từ nhật ký provision, rồi dùng GitHub App đang dùng để đối chiếu repository, trạng thái kiểm tra và biến hồ sơ Production trên GitHub. Luồng này áp dụng cho Public và Private.

Kết quả lưu trong bản ghi riêng mode 0600 và tách **main của GitHub tại lúc xác minh** khỏi SHA của lần kiểm tra kết nối đã ghi trong nhật ký. Nếu hồ sơ hoặc GitHub App đổi revision, biến hồ sơ khác lúc kiểm tra lại, hoặc kết quả đã quá một giờ, Dashboard hiện trạng thái cần xác minh lại. Nếu chưa có hồ sơ active kèm run và attempt của lượt kiểm tra kết nối, Dashboard báo thiếu bằng chứng. Thao tác chỉ ghi nhận mốc đối chiếu bằng quyền đọc GitHub.

## Kiểm tra điều kiện chuyển nguồn

Sau khi xác minh nguồn đang dùng và lưu bản nháp đích, chọn **Kiểm tra chuyển nguồn**. Host quan sát runtime cùng Fleet bằng bộ xác minh release hiện có, đối chiếu biến hồ sơ ở nguồn đang dùng và kiểm tra lại repository đích bằng App đã chọn. GitHub so sánh SHA runtime với SHA chính xác của main đích. Kết quả phân biệt cùng commit, nối tiếp, đi lùi, phân nhánh và chưa đủ bằng chứng. Một commit không đọc được qua GitHub thuộc nhóm chưa đủ bằng chứng.

Phiếu ghi nhận gắn với revision của bản nháp và mốc nguồn đang dùng. Main hoặc runtime đổi trong lúc kiểm tra làm lượt đó dừng. Sau một giờ hoặc khi bản nháp, App hay mốc nguồn đang dùng đổi, cần kiểm tra lại. Màn hình hiển thị mốc quan sát đã lưu. Kiểm tra kết nối host, gate phát hành và kích hoạt vẫn đánh giá riêng trước khi chuyển nguồn.

Chọn **Kiểm tra kết nối đích** khi bản nháp đã qua kiểm tra GitHub và main đích chứa commit đang chạy. Máy chủ đối chiếu lại SHA và kiểm tra lượt phát hành đang hoạt động ở nguồn hiện tại và đích. Với nguồn khác ID chưa có phê duyệt trên host, phiếu hiển thị kết quả GitHub API. Sau khi đủ điều kiện SSH, chạy lại để ghi bằng chứng máy Production đọc được đúng SHA của `refs/heads/main`. Kích hoạt cần bằng chứng phát hành riêng.

Phiếu hiện lý do nếu chính sách phát hành hiện hành từ chối danh tính của đích đã kiểm tra kết nối. Nếu GitHub trả về danh tính khác nhau giữa danh sách installation và kết quả tra theo ID, kiểm tra lại bản nháp sau khi thông tin repo ổn định.

### Phê duyệt nguồn trên host

Với repository khác ID, phần kiểm tra sơ bộ và phiếu chuyển nguồn hiển thị thêm kết quả đối chiếu phê duyệt của người vận hành phát hành. Host đọc `repository-approval-<repositoryId>.json` trong vault từ tệp root:root mode 0600. Quản trị viên chọn nguồn qua Dashboard. Người vận hành phát hành quản lý tệp phê duyệt bên ngoài repository và GitHub Actions.

Tệp JSON phiên bản 1 gồm `version`, `repository` theo tên đầy đủ GitHub trả về, `repositoryId`, `ownerId`, `ownerType`, `visibility`, `appId`, `installationId`, `mainSha` và `expiresAt`. Các ID là chuỗi số dương, `ownerType` là `User` hoặc `Organization`, `visibility` là `public` hoặc `private`, và `expiresAt` dùng giây Unix. Thay thế nguyên tử tệp đã được duyệt để cập nhật hoặc bỏ tệp để thu hồi.

Phê duyệt gắn với SHA main đã đối chiếu khi chọn nguồn. Sau khi có hồ sơ active của nguồn mới, host kiểm tra theo SHA trong biên nhận kết nối của hồ sơ khi xác minh CI, cấp quyền Push GitHub và gửi workflow. Mỗi bản phát hành tiếp tục dùng bằng chứng CI, Lab và Production theo SHA riêng. Sau khi phê duyệt đúng SHA và SSH chỉ đọc đã khớp, host áp dụng chính sách cho danh tính đích đã xác minh. Phiếu vẫn chặn chuẩn bị hồ sơ nếu biến repository `ISMD5_PRODUCTION_REPOSITORY_ID` của workflow kết nối thiếu, không đọc được hoặc không khớp ID đích. Host kiểm tra lại biến này trước khi cấp thông tin kết nối.

### Kết nối Git từ Production đến đích khác ID

Người vận hành đăng ký public key Ed25519 làm deploy key chỉ đọc ở đúng repository đích. Lưu private key tương ứng vào `github-read-<repositoryId>` và các host key GitHub đã được đối chiếu vào `github-read-known-hosts` trong vault Production. Cả hai tệp do root sở hữu và có mode 0600. GitHub App cần `Administration: read` trên repository đích để máy chủ đối chiếu public key với deploy key đã đăng ký.

Lượt kiểm tra dùng khóa riêng của đích, xác thực host key và đọc `refs/heads/main` bằng SSH. Phiếu chỉ lưu ID deploy key và fingerprint khi SHA trả về khớp SHA đã kiểm tra. Luồng này giữ nguyên Git remote của bản đang chạy. Kết nối từ GitHub Actions vào Production dùng cổng phát hành riêng.

### Kiểm tra Actions tại nguồn đích

Sau khi xác minh kết nối đích và phê duyệt trên host, chọn **Chạy kiểm tra Actions tại đích**. `main` của đích cần có bản đã duyệt của [repository-source-check.yml](../.github/workflows/repository-source-check.yml). Host kiểm tra SHA-256 của nội dung workflow tại đúng commit và gửi yêu cầu bằng token App giới hạn `Actions: write` cho đúng repository ID.

Workflow chạy trên GitHub-hosted runner với `Contents: read`. Khi chọn **Làm mới kiểm tra Actions**, host đối chiếu repository, App bot, commit, workflow, run, attempt và bước kiểm tra thành công. SHA của job phải khớp SHA của lượt chạy. Biên nhận lưu ID repository và SHA main đã đối chiếu. Nếu phiếu cũ thiếu hai trường này, chọn **Làm mới kiểm tra Actions** để đọc lại lượt cũ trước khi kiểm tra hồ sơ. Cùng phiếu chỉ gửi một yêu cầu. Nếu mất phản hồi, làm mới để tìm lượt đã gửi. Nếu lượt thất bại hoặc bị chạy lại trực tiếp trên GitHub, kiểm tra chuyển nguồn để lập phiếu mới. Kết quả này xác minh nguồn GitHub. Kiểm tra kết nối SSH và quyền triển khai vẫn theo luồng Production.

Sau khi đích qua chính sách phát hành và dùng App đang kích hoạt, chọn **Kiểm tra hồ sơ nguồn đã xác minh**. Lượt kiểm tra gắn với phiên bản bản nháp, SHA main đích, runtime và hồ sơ đang dùng đã đối chiếu. Kích hoạt kiểm lại các mốc này trước khi ghi biến hồ sơ trên GitHub. Mất phản hồi sau khi đã ghi được đối soát theo biên nhận của đúng thao tác.

**Nguồn Production trước** hiển thị bằng chứng kết nối độc lập của hồ sơ trước khi đổi hồ sơ đang dùng. Đối chiếu SHA, lượt chạy, lần thử và hạn giữ hồ sơ. Hồ sơ cũ thiếu bằng chứng, hết hạn hoặc đang chờ đối soát được đánh dấu để kiểm tra lại trước bước khôi phục.

Khi bản nháp đã qua kiểm tra chuyển nguồn và khớp hồ sơ còn hạn của repository trước, chọn **Kiểm tra hồ sơ trước** trong phiếu chuyển nguồn. Yêu cầu gắn với cả revision phiếu và revision hồ sơ. Host kiểm tra lại ID, danh tính chủ sở hữu, chế độ Public hoặc Private và biến hồ sơ ở từng repository trước khi kiểm tra kết nối mới. Lượt kích hoạt đang chờ đối soát tạm chặn phát hành từ nguồn khác ID.

Cổng trên host kiểm tra main được bảo vệ và SHA hiện hành qua App của nguồn active. Lượt Deploy cho nguồn khác ID phải có bằng chứng job gate ở đúng repository, SHA và lần thử. Luồng Public còn kiểm tra môi trường triển khai riêng. Workflow Deploy và cấp thông tin SSH cho nguồn khác ID vẫn cần được nghiệm thu độc lập trước khi sử dụng.

## Hồ sơ production

Khi kích hoạt, host lưu danh tính repository đã xác minh gồm ID, owner, loại owner và chế độ hiển thị cùng biên nhận kết nối. GitHub Center, quản lý cập nhật, xác minh CI và Code Editor lấy phạm vi GitHub App từ hồ sơ active. Khi tên repo, owner, ID hoặc revision nguồn đổi, lượt đang chờ cần đối chiếu lại. Cache và biên nhận vẫn gắn với danh tính của lượt đã kiểm tra.

Hồ sơ cũ trên repository hiện hành tiếp tục đọc được. Hồ sơ ghi ID mới cần danh tính đầy đủ khớp biên nhận kết nối. Các điều kiện phê duyệt độc lập của workflow Public, GHCR và Standalone tiếp tục áp dụng cho nguồn đích.

- **Thiết lập** tái sử dụng prefix khi bộ thông tin kết nối không đổi. Nhập lại App hoặc đổi tên repository cùng ID không ngầm xoay khóa SSH.
- **Kiểm tra kết nối** dùng cùng prefix nhưng có operation ID mới. Workflow xác minh digest host/user/port/public SSH key để việc tiếp nhận hồ sơ legacy không nhận nhầm credential.
- **Tạo hồ sơ thay thế** ghi một nhóm secrets ứng viên riêng; chưa đổi prefix đang dùng.
- **Kiểm tra hồ sơ trước** dùng prefix và digest đã lưu của hồ sơ trước nếu cùng repository, cùng chế độ Public/Private và còn hạn giữ. Lượt kiểm tra mới dùng SHA hiện tại của `main`. Khi kết quả đạt, **Kích hoạt** áp dụng lại hồ sơ đó qua quy trình đối soát. Việc khôi phục phiên bản đang chạy thực hiện qua luồng rollback runtime.
- **Kích hoạt** chỉ nhận đúng operation, profile, repository, SHA, run và attempt đã thành công. Trước khi kích hoạt, thông tin kết nối và biến active được đối chiếu lại.
- Khi GitHub đã đổi biến active nhưng yêu cầu mất phản hồi, **Kích hoạt** lại để đối soát đúng operation. Host lưu SHA, run và attempt đã kiểm tra trước khi ghi GitHub. Nếu đọc lại đúng prefix đã ghi, host hoàn tất hồ sơ cục bộ bằng biên nhận đó, kể cả khi `main` đã tiến hoặc lượt kiểm tra đã hết hạn. Nếu GitHub vẫn giữ prefix cũ, mọi điều kiện kích hoạt còn hiệu lực được kiểm tra lại trước khi ghi.
- Prefix public nằm trong environment `ismd5-production-public`; private và public giữ khóa và đường bảo vệ riêng.

### Chuẩn bị hồ sơ đã cấp riêng cho repository đích

Người vận hành chuẩn bị trước một nhóm credential riêng tại repo đích đã được duyệt. Với repo Public, nhóm phải nằm trong môi trường phát hành chỉ cho phép nhánh main. Với repo Private, dùng nhóm candidate riêng của repo được duyệt. Host đăng ký và kiểm tra hồ sơ này mà không đọc giá trị secret từ GitHub hoặc sao chép nhóm credential của repo gốc.

Ngoài phê duyệt nguồn theo SHA, host yêu cầu tệp `candidate-approval-<repositoryId>.json` trong vault do root quản lý, mode 0600. Tệp khai báo `version: 1`, `purpose: "prepare_destination_profile"` và các trường sau.

| Trường | Giá trị cần đối chiếu |
| --- | --- |
| `identity`, `sha` | Danh tính đích do `productionVerifiedSetupSource` xác minh, gồm repository ID, tên, owner ID, loại owner, visibility, và SHA main |
| `app` | Tham chiếu App có App ID, installation ID, revision và fingerprint khóa công khai, cùng cấu trúc với hồ sơ xác minh nguồn |
| `selection`, `anchorDigest` | Actor, revision và digest của bản chọn đích, cùng digest SHA-256 của biên nhận nguồn active được mã hoá JSON theo `productionSourceCurrentDigest` |
| `operationId` | 32 ký tự hex thường, duy nhất cho lần đăng ký này. Host chọn operation. Request ID của Dashboard dùng để chống gửi lặp |
| `profile`, `configDigest` | Prefix mới của nhóm đã chuẩn bị và SHA-256 của host, user, port và public key chuẩn hoá, mỗi giá trị cách nhau bằng newline |
| `expiresAt` | Thời điểm hết hạn tính bằng giây Unix |

Host dùng bản xác minh đang có để đối chiếu các trường trên, rồi kiểm byte của `production-connection-check.yml` tại chính SHA trước khi dispatch. Khi đã ghi nhận việc dùng operation, yêu cầu lặp lại cùng request trả về ứng viên đã lưu. Một lượt dispatch mới cần request và phê duyệt mới. Giữ nhật ký operation để ngăn tái sử dụng.

Kích hoạt vẫn là thao tác riêng trên Dashboard. Host kiểm lại phê duyệt, SHA, profile, operation và kết quả kết nối do đúng App chạy ở attempt đầu tiên, cùng bằng chứng kiểm digest và SSH có pin. Chỉ sau đó host mới ghi biến chọn hồ sơ cho repo đích. Nguồn trước được lưu cho đường khôi phục hiện có. Bằng chứng fixture tổng hợp không được dùng tại bước kích hoạt này.

## Dọn hồ sơ

Xem trước liệt kê nhóm public nhận diện được. Nhóm chưa có trong sổ quản lý hoặc thuộc repository hay môi trường khác được giữ lại. Dọn chỉ xóa các tên suffix đã biết `SERVER_HOST`, `SERVER_USER`, `SERVER_PORT`, `SERVER_SSH_KEY` thuộc nhóm đã quản lý. Không xóa secret khác cùng prefix hoặc các nhóm private cũ.

Bảo vệ active, candidate chưa hết hạn, previous trong 24 giờ và mọi trạng thái chưa xác định. Có workflow queued/running/waiting hoặc metadata chưa đầy đủ thì hoãn dọn. Xóa được ghi từng secret; lần sau tiếp tục phần còn lại. Lỗi dọn không hủy một activation đã xác minh thành công.

`ismd5-profile-cleanup.timer` được pipeline cài và bật, chạy mỗi giờ, sau boot và bù lịch bị lỡ. Các bước dùng khóa provision/deploy để tránh đua với activation. Dọn thủ công dùng cùng chính sách, không có nút vượt bảo vệ. Source rollback không có helper khiến service được bỏ qua; vault và các nhóm cần rollback được giữ.

## Xác minh sau phát hành

Kiểm đúng runtime SHA, health/readiness và CI/Production của commit phát hành. Kiểm form Việt/Anh, sáng/tối và 320/390/1280. Thiết lập lặp cùng cấu hình không tăng nhóm secrets. Một connection check mới không dùng lại bằng chứng run cũ. Không coi kết quả fixture là bằng chứng Push/merge/deploy thực tế; ghi nhận các lượt thật riêng. Full CI chỉ chạy khi chủ repository yêu cầu.

# MCP Server · 1.196.0

Xem [Facebook & Messenger cho AI Agent](FACEBOOK_MESSENGER.md#ai-agent-qua-mcp) để chọn quyền, chờ sự kiện, kiểm tra và duyệt câu trả lời. Tin mới đủ điều kiện bắt đầu sau OAuth, không cần lệnh mở AI.

Xem [Telegram Bot và MCP](TELEGRAM_BOT.md#cấp-quyền-mcp-hai-chiều) để cấu hình ứng dụng Telegram, ghép chủ đề, cấp từng quyền đọc, ACK và trả lời gốc. Bộ 10 công cụ dùng phạm vi mcp.telegram riêng. Các công cụ này không thuộc gói chỉ đọc.

Xem [Zalo Bot](ZALO_BOT.md) để xác minh bot và [MCP hai chiều](ZALO_MCP_DIALOGUE.md) để cấp quyền theo nhóm, chat riêng, long polling và webhook sự kiện. Đăng ký cũ giữ nguyên bốn công cụ cho đến khi chủ tài khoản thay đổi quyền và kết nối lại.

Xem [trợ lý vận hành P29–P40](MCP_DESK.md) để tạo quy trình, nhập báo cáo, đặt lịch và quản lý dữ liệu riêng.

Xem [hướng dẫn P21–P28](MCP_WORKSPACE.md) về rà soát GitHub, kiểm thử trình duyệt, báo cáo, MCP Apps và đề nghị xem xét.

Mở **Quản trị → Hệ thống nâng cao → API & kết nối → MCP Server** tại `/admin?tab=core&coreTab=mcp`. Bản cài và bản nâng cấp chưa có cấu hình đều bắt đầu ở trạng thái tắt. Có thể tạo đăng ký trước khi bật. Không cần thêm tiến trình, cổng, thông tin đăng nhập dùng chung hoặc nhà cung cấp AI.

## Thành phần và giới hạn

Admin gọi `/api/admin/core/mcp` bằng phiên quản trị hiện có. Ứng dụng MCP bên ngoài thực hiện OAuth rồi gọi `POST /mcp` bằng access token. Hai đường này tách biệt. Cookie đăng nhập và API key cũ không cấp quyền cho MCP. Ứng dụng chat có thể nhận thông báo qua webhook được cấu hình riêng. Ứng dụng đọc nhóm Zalo cũng có thể chủ động chờ tin bằng HTTP.

Ứng dụng bên ngoài dùng MCP Client để xin quyền vào QuangIT. QuangIT cũng có thể chạy một MCP Client riêng để tra tài liệu OpenAI và PR GitHub. Bộ lập lịch chạy báo cáo, theo dõi sự kiện và quy trình đã được chủ tài khoản cho phép. Tác nhân AI tùy chọn xếp ưu tiên trong báo cáo. Tắt máy chủ nhận kết nối vào không dừng lịch và không xóa thông tin xác thực kết nối ra ngoài.

Nâng cấp giữ nguyên quyền cũ. Chủ tài khoản phải chủ động cấp quyền mới, thêm kết nối hoặc đặt lịch. Phiên bản này không cung cấp trình chạy lệnh, truy cập giao diện điện thoại, tự khôi phục dữ liệu hoặc tự đăng bài chưa được duyệt. Để trả lời tin nhắn riêng qua Fanpage hoặc tài khoản cá nhân, xem [Facebook Messenger](FACEBOOK_MESSENGER.md). Trong **API & Kết nối → Facebook & Messenger**, chủ kết nối có thể thiết lập từng kênh và mở đăng ký ứng dụng AI. Quyền hộp thư nhóm tin mới đã được đồng ý chia sẻ theo cuộc trò chuyện và cung cấp thống kê. Quyền riêng cho tài khoản cá nhân tích hợp cho phép xem tên và loại của tối đa 50 hội thoại gần đây, kể cả nhóm và người chưa nhắn cho AI. Cả hai tùy chọn đều tắt khi đăng ký mới.

| Công cụ đăng ký riêng | Phạm vi OAuth | Đối số | Dữ liệu trả về |
| --- | --- | --- | --- |
| `task_status` | `mcp.tasks.status.read` | `taskId` gồm 24 ký tự hex thường, khớp ID đã đăng ký | `taskId`, `status`, `progress` (0–100 hoặc null), `isTerminal`, `stale`, `updatedAt` |
| `system_health` | `mcp.system.health.read` | Đối tượng trống | `ready`, `observedAt`, `stale` |
| `task_watchlist` | `mcp.tasks.watchlist.read` | Đối tượng trống | `tasks` gồm 2 đến 5 bản ghi cùng cấu trúc với `task_status`, số đã kết thúc `finished` và số bản ghi cũ `stale` |
| `system_version` | `mcp.system.version.read` | Đối tượng trống | `coreVersion`, `releaseSha` hoặc null, `environment` và `sourceModified` |
| `notifyvn_send` | `mcp.notifyvn.send` | `eventId`, `message`, có thể kèm `title` | `id` của thông báo đã lưu cho chủ tài khoản |
| `task_retry_request` | `mcp.tasks.retry.request` | `eventId` ổn định | ID và trạng thái đề nghị xác minh lại bản sao lưu, thời hạn duyệt |
| `addon_report` | `mcp.addon.report.read` | Đối tượng trống | `report` của đúng khai báo tiện ích đã chọn |

**Nhóm tác vụ.** Nhập 2 đến 5 ID SystemTask khác nhau, mỗi ID một dòng hoặc cách nhau bằng dấu phẩy. Thứ tự cố định lúc đăng ký. Máy chủ xác minh từng nguồn tại đăng ký, cấp quyền và mỗi lần đọc. Nếu bất kỳ tác vụ nào đổi nguồn, vào thùng rác, bị lưu trữ hoặc không còn được phép đọc, máy chủ từ chối toàn nhóm. Không trả một phần kết quả. Công cụ này nhận `{}`. Không truyền ID mới khi gọi. Muốn đổi nhóm cần tạo đăng ký mới.

**Phiên bản.** Đọc nhận dạng phát hành của tiến trình hiện tại. Khi thiếu SHA hợp lệ, kết quả chứa `releaseSha: null`. `sourceModified` cho biết tiến trình có dấu hiệu bản dựng từ Code Editor theo thông tin phát hành. Không dùng trường này để chứng nhận toàn vẹn mã nguồn hoặc thay kết quả kiểm tra CI. Không trả đường dẫn, tên máy, khóa hoặc nội dung cấu hình.

**Gửi qua NotifyVN** cần cả `mcp.write` và `notifications.write` cùng một đăng ký OAuth riêng. Công cụ chỉ tạo tin trong hộp thư chủ đăng ký. Nội dung có thể được đọc to trên điện thoại. Không cấp quyền đọc hộp thư. Mỗi lần thử lại phải giữ nguyên mã sự kiện và nội dung, kể cả khi mất phản hồi. Xem [cách kết nối với điện thoại và ví dụ API](../android/notifyvn/README.md#quangit).

Trạng thái tác vụ lấy từ bản ghi trong Trung tâm tác vụ. Dùng ID của bản ghi SystemTask, khác với ID của công việc gốc. Kiểm tra quyền với loại tác vụ, chủ sở hữu khi nguồn yêu cầu và dấu nhận dạng của bản ghi gốc. Không tải nhật ký, kiểm tra trực tiếp tài nguyên hay trả tiêu đề, lỗi, kết quả, người thực hiện và thông tin khách hàng. Cờ cũ của nguồn được giữ nguyên. Tác vụ chưa kết thúc mà quá 90 giây chưa cập nhật cũng được đánh dấu cũ. Với hệ thống, chỉ phản ánh tiến trình phục vụ yêu cầu. Quan sát quá 30 giây hoặc có thời điểm trong tương lai sẽ trả `stale=true` và `ready=false`.

## Quyền và thao tác

- `mcp.read` xem trạng thái và các đăng ký thuộc tài khoản hiện tại. `mcp.write` bao gồm quyền đọc, tạo và xóa đăng ký, duyệt hoặc từ chối, thu hồi kết nối của chính mình. Không giới hạn tổng số đăng ký MCP. Danh sách hiển thị các ứng dụng mới nhất trước. Chọn **Xem thêm ứng dụng** để xem các đăng ký cũ hơn. Các giới hạn công cụ, tần suất, phiên và quyền riêng của từng kênh vẫn áp dụng.
- Bật hoặc ngắt toàn bộ kết nối vào cần cả `mcp.write` và `system.write`. Bật, tạo, xóa, xem thử, cho phép kết nối lại và đồng ý cấp quyền cần bằng chứng xác minh Admin trong 5 phút trên đúng phiên và thiết bị. Có thể ngắt hoặc từ chối ngay khi không còn bằng chứng gần đây, vẫn cần phiên, thiết bị, CSRF và quyền tương ứng.
- Với sức khỏe và phiên bản cần thêm `system.read`. Với tác vụ cần quyền theo `services/tasks/access.js`. Ví dụ người được ủy quyền đọc CoreJob cần `tasks.read` và `jobs.read`. Chính sách của Trung tâm tác vụ vẫn áp dụng cho tài khoản có `system.read`.
- Mỗi lần gọi kiểm tra chủ tài khoản, phạm vi, nguồn và công tắc. Với quyền gắn đăng nhập, kiểm tra thêm thiết bị, phiên bản tin cậy, phiên và chính sách phiên đơn. Kiểm tra lại khi chuẩn bị trả kết quả thành công, sau khi ghi nhật ký. Ứng dụng không thể tự tạo bằng chứng phê duyệt.
- `Thu hồi kết nối` giữ Client ID, đổi thế hệ và chặn cả mã, token và yêu cầu chờ trước đó. `Xóa ứng dụng` bỏ đăng ký. `Ngắt kết nối vào` vô hiệu hóa mọi quyền MCP kết nối vào website. Sau khi bật lại phải duyệt lại từng kết nối. Xử lý ngắt trước khi ghi nhật ký để lỗi ghi không cản trở thu hồi.
- **Tạm dừng ứng dụng** cần `mcp.write`. Ngắt quyền hiện có và chặn cả yêu cầu cấp quyền mới cho riêng ứng dụng. **Cho phép kết nối lại** cần xác minh, quyền nguồn và đúng lần tạm dừng. Ứng dụng phải bắt đầu lại OAuth. Không phục hồi mã cũ hoặc đặt lại hạn mức.
- Chọn từ 1 đến 30 lượt mỗi phút khi đăng ký. Hạn mức mặc định của đăng ký cũ và mới là 30. Mỗi lần đọc cả nhóm tính một lượt. Số đã dùng là số lượt trong 60 giây ở thời điểm máy chủ tạo bản xem. Dùng **Tải lại** để cập nhật. Muốn đổi giới hạn, tạo đăng ký mới rồi thu hồi đăng ký cũ.

## Chi tiết và kiểm tra

1. Mở **Chi tiết và kiểm tra** trên thẻ ứng dụng của bạn. Tab **Kết nối** cung cấp hai mẫu JSON. Một mẫu mô tả thông số OAuth và mẫu còn lại là phần `params` của `tools/call`. Chép các giá trị vào trường tương ứng của client. Định dạng cấu hình của từng client có thể khác nhau. Mẫu không chứa token, mã duyệt, khóa bí mật hoặc trình xác minh PKCE.
2. **Xem thử** chỉ áp dụng cho công cụ đọc. Với NotifyVN, tab **Kết nối** cung cấp mẫu gọi và cảnh báo gửi tin. Để xem thử dữ liệu, cần bảo đảm máy chủ bật, ứng dụng không bị tạm dừng và URL đúng. Dùng `mcp.write`, quyền nguồn, phiên và thiết bị quản trị vừa xác minh. Dùng tham số mẫu hoặc nhập đối tượng JSON theo lược đồ công cụ. Máy chủ xác minh ràng buộc và kiểm tra lại quyền sau khi ghi nhật ký. Xem thử DNS có thể gọi dịch vụ Cloudflare đã cấu hình. Không cấp token, không gọi URL chuyển hướng và không gửi kết quả tới ứng dụng. Mỗi đăng ký được xem thử một lần trong 5 giây, tách khỏi hạn mức MCP. Mẫu tự ẩn sau 60 giây hoặc khi đổi tab. Dùng **Ẩn dữ liệu** để xóa ngay. Kết quả này chưa xác nhận việc kết nối OAuth của ứng dụng bên ngoài.
3. **Hoạt động** cần cả `mcp.read` và `audit.read`. Chỉ hiển thị các yêu cầu MCP của đăng ký do chính bạn sở hữu. Lấy tối đa 10 quyết định gần nhất từ nhật ký đã lọc, gộp quyết định trùng cùng yêu cầu. Thời gian trung bình tính trên các dòng có số đo ở máy chủ. Số liệu gồm cả liệt kê công cụ, không gồm xem thử và kết nối không xác định được ứng dụng. Chọn **Cập nhật hoạt động** để nạp lại. Không hiển thị nội dung yêu cầu, kết quả, địa chỉ IP hoặc thông tin người dùng.
4. Dùng **Đóng** để quay lại thẻ ứng dụng. Nếu nghi ngờ quyền bị dùng sai, tạm dừng ứng dụng ngay. Kiểm tra kết quả thu hồi trước khi quyết định bật lại.

## Kết nối một ứng dụng

1. Kiểm tra URL chính của website. Đặt HTTPS chính xác theo hostname và cổng mà client truy cập. Máy thử có thể dùng HTTP trên loopback. Mở trang quản trị từ đúng website trên thiết bị tin cậy.
2. Chọn **Thêm ứng dụng**. Đặt tên dễ nhận biết và dán URI chuyển hướng khớp hoàn toàn. Dùng HTTPS hoặc HTTP với IP loopback và cổng cố định cho ứng dụng cục bộ. Không dùng ký tự đại diện, thông tin đăng nhập, truy vấn hoặc fragment. Chọn công cụ riêng hoặc gói chỉ đọc, nhập các ID khi cần, đặt giới hạn rồi **Đăng ký**.
3. Chọn **Sao chép** để lấy URL máy chủ. Dùng **Thao tác** để sao chép Client ID và đúng phạm vi. Cấu hình ứng dụng dạng public client đăng ký trước, phương thức xác thực token `none`, authorization code với PKCE S256. Ứng dụng chỉ hỗ trợ đăng ký tự động hoặc đòi client secret sẽ cần cấu hình tương thích trước khi kết nối.
4. Khi được phép, chọn **Bật máy chủ**. Bắt đầu kết nối từ ứng dụng qua trình duyệt đã đăng nhập cùng tài khoản. Đối chiếu tên, Client ID, phạm vi, tác vụ và địa chỉ chuyển hướng. Chỉ duyệt yêu cầu chính mình đã khởi tạo. Mã yêu cầu có hạn 5 phút. Chọn **Từ chối** nếu thông tin không khớp.
5. Kiểm tra lại phạm vi, nguồn và cảnh báo chạy nền trước khi đồng ý. Client kiểm tra `state` và `iss` trước khi đổi mã dùng một lần trong 60 giây. Access token tối đa 300 giây. Luôn thay refresh token sau mỗi lần đổi, lưu an toàn và tránh đổi song song. Tái sử dụng mã hoặc refresh token cũ có thể hủy phiên liên quan.
6. Gọi `tools/list`, so khớp chính xác tập quyền rồi gọi `tools/call`. Với gói có tài liệu hoặc mẫu, kiểm tra cả truy cập được phép và bị từ chối. Sau thử nghiệm thu hồi và kiểm tra token cũ. Không gửi mã OAuth, cookie, khóa hoặc dữ liệu nghiệp vụ qua chat, GitHub hay nhật ký.

## P0–P2 · Quyền, phiên và danh mục

Mọi ứng dụng kết nối vào máy chủ MCP đều có thời hạn OAuth riêng. Gói chỉ đọc cho phép chọn 1–12 công cụ đủ điều kiện, tối đa 5 phiên riêng đang hoạt động. Tên phạm vi cách nhau bằng một dấu cách. Không tự cấp thêm khi nâng cấp. Sai tập phạm vi hoặc đổi tác vụ đã đăng ký đều bị từ chối. Quyền gửi NotifyVN, đề nghị xác minh và báo cáo tiện ích cần đăng ký riêng.

- Mặc định 8 giờ, kết thúc sớm khi phiên đăng nhập hoặc thiết bị hết hiệu lực. Các lựa chọn 24 giờ, 7 ngày, 30 ngày, 90 ngày và Liên tục cần thêm `system.write` và xác nhận chạy nền. Khi cấp quyền và đổi mã lần đầu vẫn cần phiên quản trị và thiết bị tin cậy. Sau khi cấp, quyền nền mới hoạt động cả khi đăng xuất, thiết bị hết hạn hoặc bị thu hồi tin cậy. Dùng Tạm dừng hoặc thu hồi OAuth để ngắt ngay.
- Trong Chi tiết và kiểm tra → Kết nối, chọn thời hạn và bấm Đổi thời hạn. Thao tác này ngắt mọi phiên và hủy yêu cầu OAuth của ứng dụng. Với Zalo, hộp thư và lượt gửi đang chờ của thế hệ cũ cũng bị hủy. Kết nối lại bằng cùng client ID. Phiên cũ giữ ràng buộc ban đầu đến khi cấp lại OAuth. Khi quay lui hãy ngắt phiên mới và cấp lại sau khi khôi phục đồng bộ máy chủ và worker.
- Liên tục không có ngày hết hạn cố định. Mỗi access token tối đa 5 phút. Ứng dụng phải hỗ trợ làm mới, lưu ngay refresh token mới và tránh đổi song song. Phiên mới không giới hạn số lần đổi. Dùng lại mã cũ sẽ thu hồi phiên. Sau 30 ngày không làm mới hoặc khi đến hạn riêng của ứng dụng, cần cấp lại quyền. Máy chủ kiểm tra lại tài khoản, quyền nguồn, quyền quản trị và chính sách hiện hành khi sử dụng và làm mới.
- Danh sách cho phép gồm tối đa 8 IP chính xác, không nhận CIDR. Chỉ khai báo khi đã kiểm tra cấu hình proxy. Giới hạn giờ và ngày tùy chọn đến 1.800 và 43.200 lượt, theo cửa sổ UTC. Tất cả phiên chia sẻ giới hạn trượt 60 giây. `tools/call`, `resources/read`, `prompts/get` đều chiếm lượt. Với 429 kiểm tra thêm giờ và ngày trước khi thử lại.
- Lưu lượng xem tối đa 2.000 biên nhận của 24 giờ qua trên các ứng dụng hiện có của chủ tài khoản, chia 24 khoảng. Xem cờ cắt bớt và thời điểm lấy mẫu. Chẩn đoán trong Admin không thử trực tiếp URL chuyển hướng.

Bốn công cụ đọc đầu bảng có thể đưa vào gói. Các công cụ dưới đây chỉ có trong gói. Quyền nền `mcp.write` và kiểm tra nguồn luôn đi kèm. Xem [danh mục](../services/mcp/catalog.js) và [lược đồ dữ liệu](../services/mcp/observations.js) để đối chiếu tên, tham số và cấu trúc đầu ra. Với nhóm dưới đây tên scope là `mcp.` + tên công cụ thay dấu gạch dưới bằng dấu chấm + `.read`.

| Công cụ | Quyền nguồn | Giới hạn dữ liệu |
| --- | --- | --- |
| `task_list`, `task_summary`, `task_failures` | Trung tâm tác vụ | Lọc theo quyền nguồn và chủ sở hữu. Chỉ trả trạng thái hoặc số đếm, bỏ tiêu đề, nội dung lỗi và log. |
| `github_ci_status`, `deployment_history`, `deployment_status` | `updates.read` và quyền tác vụ | Dữ liệu GitHub Actions đã ghi nhận cho kho cấu hình. Xác minh triển khai bằng SHA đang phục vụ. |
| `github_pr_status` | `updates.read` | Sự kiện PR còn hiệu lực. Sự kiện đóng chưa đủ để kết luận đã merge. |
| `vps_list`, `vps_health`, `vps_metrics` | `loadbalancer.read`, `vps.inspect`, thêm `capacity.read` cho số liệu | Tham chiếu, trạng thái, độ mới và số liệu đã thu thập. |
| `system_overview`, `system_metrics` | `system.read`, thêm `capacity.read` cho số liệu | Dữ liệu tổng hợp, không chứa cấu hình. |
| `docker_list`, `docker_health` | `docker.read`, `loadbalancer.read` | Ảnh chụp Fleet, không gọi lệnh điều khiển. |
| `backup_list`, `backup_health` | `backups.read` | Danh mục cục bộ và độ mới. Cần xác minh toàn vẹn riêng. |
| `logs_summary`, `logs_search` | `audit.read` | Quyết định MCP của tài khoản trong 24 giờ, tối đa 500 dòng, không có log thô. |
| `notification_list`, `notification_status` | `notifications.write` | Trạng thái thông báo của chủ tài khoản, không có nội dung. |
| `android_list_devices`, `android_device_health` | `android.read` | Trạng thái của thiết bị thuộc chủ tài khoản, không ảnh chụp hoặc thao tác. |
| `cloudflare_zones`, `dns_list` | `cloudflare.read` | Mã vùng đã đăng ký. Tra DNS gọi tích hợp Cloudflare bằng `zoneRef`, chỉ trả loại và trạng thái proxy. |
| `addon_list`, `addon_status` | `addons.manage` | Kiểm kê bật, tắt và cách ly. |
| `knowledge_search`, `knowledge_fetch`, `prompt_catalog` | `system.read` | Hướng dẫn vận hành, bài hỗ trợ công khai và mẫu báo cáo. |

## P3 · Phê duyệt một thao tác cụ thể

Đăng ký `task_retry_request` cho duy nhất một SystemTask `backup_verify` thất bại hoặc bị hủy, có mã bản sao lưu và đang được phép thử lại. Cần quyền đọc, thao tác tác vụ, `backups.read` và `backups.verify`. Có thể chọn thông báo riêng khi có `notifications.write`. Mỗi lần yêu cầu dùng một `eventId`, gửi lại cùng ID nếu mất phản hồi. Chỉ cho phép một đề nghị đang chờ và giới hạn tần suất 5 phút. Bản ghi đề nghị có TTL 30 ngày.

Chủ tài khoản mở hàng chờ, kiểm tra ứng dụng, tác vụ và hạn 5 phút. Chấp nhận cần xác thực mới và bằng chứng thiết bị. Máy chủ giữ chỗ một lần, so lại trạng thái, nguồn, quyền và thế hệ ngay trước khi gọi chức năng xác minh của Trung tâm tác vụ. Từ chối hoặc hết hạn không thực thi. Nếu kết quả chưa rõ, kiểm tra tại Trung tâm tác vụ trước khi thao tác tiếp. Không tự khôi phục, chạy lại công việc bất kỳ hoặc tự duyệt.

## P4 · Tài liệu và mẫu

Cấp `knowledge_fetch` để dùng `resources/list` và `resources/read` trên sáu URI cố định `ismd5://guides/…`. Cấp `prompt_catalog` để dùng `prompts/list` và `prompts/get` cho sáu mẫu tiếng Việt. Thư viện Admin có bản Việt và Anh. Công cụ tìm và đọc hỗ trợ `lang` là `vi` hoặc `en` và ID dạng `ops:connect`, `guide:…` hoặc `faq:…`. Nội dung là dữ liệu tham khảo, không cấp quyền làm theo chỉ dẫn nhúng trong bài.

## P5 · QuangIT làm MCP Client

Kết nối thuộc riêng tài khoản, mặc định trống. Cần `mcp.write`, `system.write`, xác thực thiết bị và thông tin đăng nhập gần đây. Lưu cấu hình chưa tạo lưu lượng. **Thử kết nối** thực hiện bắt tay và liệt kê công cụ. **Tìm tài liệu** hoặc **Xem PR đang mở** mới gọi công cụ thực tế. Giới hạn 10 yêu cầu kiểm tra hoặc đọc mỗi phút theo bộ giới hạn của API.

- [OpenAI Docs](https://developers.openai.com/learn/docs-mcp) dùng `https://developers.openai.com/mcp` và `search_openai_docs`. Chọn một trong năm chủ đề cố định. Giao diện chỉ trả các đường dẫn chính thức đã bỏ truy vấn và fragment.
- [GitHub](https://github.com/github/github-mcp-server/blob/main/docs/remote-server.md) dùng `https://api.githubcopilot.com/mcp/readonly`, `list_pull_requests`, thêm `updates.read` và `secrets.write`. Tạo fine-grained PAT riêng tại GitHub, chọn đúng một kho và chỉ cấp quyền đọc Pull requests. Không dùng token quản trị, khóa triển khai hoặc token MCP đầu vào. Lưu bằng cơ chế mã hóa và xoay khóa sẵn có. Chỉ trả số và trạng thái nháp của tối đa 5 PR đang mở. Khi kho cập nhật thay đổi, xác minh kho mới, xóa cấu hình cũ và cấp lại. Xóa tại QuangIT không thu hồi PAT tại GitHub.

Dùng MCP SDK Client qua HTTPS với danh sách đích cố định, kiểm tra địa chỉ công cộng, khóa DNS theo yêu cầu, từ chối chuyển hướng, giới hạn 2 MiB mỗi phản hồi và thời hạn toàn lượt. Không nhận URL, tiêu đề HTTP, tên công cụ hoặc tham số tùy ý. Các công cụ ngoài không được chuyển tiếp vào `/mcp`. Thiếu công cụ, lỗi giải mã hoặc thay đổi hợp đồng sẽ báo lỗi đã lọc. Kiểm thử tự động dùng phản hồi mô phỏng qua SDK thật.

## P6 · SDK khai báo báo cáo tiện ích

Gói có thể thêm phần sau vào `addon.json`. Không thay đổi các trường bắt buộc khác.

```json
{
  "mcp": {
    "version": 1,
    "tools": [
      { "name": "runtime", "projection": "health" },
      { "name": "version", "projection": "release" },
      { "name": "access", "projection": "capabilities" }
    ]
  }
}
```

Có thể tạo trường `mcp` bằng `require("./services/addons/mcp").defineTools(tools)` trong mã đóng gói tại thư mục gốc. Chấp nhận 1–3 tên phân biệt theo `^[a-z][a-z0-9_]{1,31}$`, loại trừ `constructor` và `prototype`. Hệ thống kiểm tra thay đổi khai báo khi nâng cấp. Chỉ liệt kê tối đa 48 bản cài bật, có khai báo và đủ tin cậy. Chủ tài khoản có `addons.manage` tạo một đăng ký riêng cho đúng một báo cáo. Mã MCP bên ngoài dùng tên cố định `addon_report` với `{}`. Kết quả có ID tiện ích, tên báo cáo, phiên bản và một trong ba nhóm dữ liệu sau.

- `health` trả số lần lỗi liên tục và mốc thành công gần nhất.
- `release` trả phiên bản dữ liệu.
- `capabilities` trả cờ native và số quyền khai báo.

QuangIT đọc siêu dữ liệu đã lọc. Không chạy mã, mạng, shell hay hook của tiện ích qua MCP. Kiểm tra bản cài, khai báo, dấu băm, trạng thái cách ly và phê duyệt tin cậy mỗi lần. Sau đổi ràng buộc cần tạo đăng ký mới.

## P7 · Tác nhân và lịch chạy

Mỗi chủ tài khoản có tối đa một lịch cho từng loại sức khỏe, tác vụ, sao lưu, kết nối và báo cáo ngày. Cần `mcp.write`, `system.write` và quyền từng nguồn. Lịch khác báo cáo ngày chạy mỗi 1 hoặc 6 giờ. Báo cáo ngày dùng giờ nguyên tại Việt Nam (UTC+7). Mặc định tắt, không cần bật máy chủ nhận kết nối vào. Chọn **Bật lịch chạy** và xác nhận ủy quyền nền từ thiết bị tin cậy. **Chạy ngay** giữ nguyên lịch và giới hạn một lượt thủ công/phút cho mỗi loại. **Dừng lịch** chặn lượt sau và vô hiệu hóa việc ghi kết quả muộn. Yêu cầu đã gửi có thể vẫn hoàn tất.

- Mỗi tiến trình web thường kiểm tra tối đa 12 lịch đến hạn mỗi phút. Không chạy trong chế độ xem trước hoặc worker thuần. MongoDB giữ chỗ theo chủ sở hữu, phiên bản và thời hạn 90 giây. Đặt lịch kế tiếp trước khi thực hiện, bỏ qua kỳ bị lỡ và không tự phát lại lượt có kết quả chưa rõ. Tôn trọng khóa sao lưu và kiểm tra lại tài khoản, thiết bị, URL, quyền, hồ sơ AI và quyền chạy trước khi gửi hoặc lưu. Giữ bảy báo cáo gần nhất cho mỗi lịch.
- Mặc định dùng kết quả cục bộ. Chỉ tài khoản quản trị viên mới được chọn hồ sơ Trợ lý AI đã bật, có hạn mức lượt/ngày và đã cấu hình. Yêu cầu xác nhận riêng việc gửi số đếm và cờ trạng thái. Dùng ngân sách chung, đầu ra giới hạn 256 token, không cấp công cụ cho mô hình. AI chỉ chọn một ưu tiên trong các vấn đề đã đo được. Lỗi nhà cung cấp, phản hồi ngoài danh sách hoặc hết ngân sách dùng kết quả cục bộ. Hồ sơ bị đổi hoặc quyền hết hiệu lực khiến lịch dừng.
- Báo cáo kết nối đếm quyền làm mới còn hạn sắp hết trong 24 giờ và ứng dụng đã dùng ít nhất 80% hạn mức phút tại lúc đo. Đây là số liệu theo lần lấy mẫu. Khả năng hoạt động thực tế còn phụ thuộc phiên và quyền. Tùy chọn NotifyVN cần `notifications.write`. Chỉ tạo tin cho chủ tài khoản khi trạng thái cảnh báo thay đổi hoặc đến kỳ báo cáo ngày. Không gửi số liệu, liên kết kích hoạt hay văn bản do mô hình sinh.

## Quản trị nâng cao P8–P20

### Cấp quyền có giới hạn

1. Mở **Công cụ và quyền**, tìm theo tên hoặc phạm vi OAuth. Đối chiếu quyền nguồn, vai trò, cấp rủi ro và cách đăng ký. Danh mục được tạo từ [mã đăng ký](../services/mcp/directory.js). Bản 1.159.0 có 116 phạm vi, trong đó 94 công cụ có thể vào gói đọc. Metadata mô tả khả năng của phần mềm. `tools/list` chỉ trả công cụ được phép cho phiên hiện tại.
2. Các nhóm mới tắt mặc định. Muốn dùng, người có `mcp.write` và `system.write` xác thực lại rồi bật quản trị nâng cao. Bật từng loại đề nghị riêng khi cần. Bật một nhóm không đổi quyền ứng dụng cũ, không bật máy chủ kết nối vào và không đặt lịch.
3. Chọn mẫu Viewer, Monitor, Developer, DevOps, Database, Security hoặc Operator rồi bỏ các quyền không cần. Có thể giới hạn gói theo môi trường `production` hoặc `test`, thời hạn 1–129600 phút và mã tham chiếu 16 ký tự hex từ danh sách đã cấp. Thời hạn này có thể kết thúc trước phiên. Khi tăng quyền, tạo đăng ký và lấy chấp thuận mới.
4. Gói giới hạn một tài nguyên chỉ dùng các công cụ tương thích trong [cùng nhóm](../services/mcp/limits.js) VPS, Docker, vùng Cloudflare, thiết bị Android hoặc tiện ích. Không trộn với tổng toàn cụm hay công cụ khác nhóm. Nếu đổi chủ, mất quyền, không còn đúng một kết quả hoặc mã vùng khác đích đã chọn thì kiểm tra lại đăng ký. Không tự nới giới hạn khi không tìm thấy đích.
5. So sánh bản xem thử trong Admin với ứng dụng cùng quyền. Theo dõi quyết định cho ứng dụng của mình và các thay đổi gần đây bằng `audit.read`. Khi đang xem, bảng làm mới sau 15 giây. Đóng bảng khi không cần. Thiếu số liệu hoặc nguồn quá cũ thì đối chiếu dịch vụ gốc.

### Dùng báo cáo để ra quyết định

| Nhóm | Cách dùng | Khi nào cần kiểm tra thêm |
| --- | --- | --- |
| P8 | Tra tình trạng định tuyến, phân phối tải, dung lượng VPS, tải và chẩn đoán Docker. Xem trước khi bảo trì. | Dự báo cần ít nhất 6 mẫu trong khoảng từ một ngày. Kiểm tra nút cuối còn nhận tải. Số đo Docker cục bộ yêu cầu vai trò admin. |
| P9 | Xem mức tăng MongoDB, chỉ mục, nhóm truy vấn chậm, Redis, cache và migration. | `repair_preview` đọc kết quả dự kiến. Cần vào Repair Center để lập và duyệt kế hoạch. |
| P10 | Đối chiếu tên miền, lưu lượng, cache, DNS, Nginx và hạn TLS. | So sánh bản ghi hiện tại và dự kiến bằng mã vùng, mã bản ghi và phiên bản. Xác minh DNS đang phục vụ độc lập sau thay đổi. |
| P11 | Gọi `deployment_verify` với `runId` và `attempt`. Đọc PR, bước CI lỗi, lịch sử, so sánh hai bản, điều kiện phát hành và quay lui. | Chỉ kết luận `verified` khi đúng kho, biên nhận kích hoạt, SHA đang chạy, readiness và đủ số nguồn báo cáo còn mới theo cấu hình. Thiếu nguồn thì kiểm tra Fleet. Đối chiếu lỗi, p95 và sự cố trong hai cửa sổ 15 phút. |
| P12 | Gọi `backup_recovery_readiness` với đối tượng trống. So sánh từng kho, tuổi dữ liệu, điểm diễn tập, lịch sử tạo và kiểm tra bản sao. | Kết quả phải khớp đúng kho và bản mới nhất. Đo thời gian khôi phục toàn dịch vụ riêng với thử dữ liệu. Bản xem trước không tải, khôi phục hay diễn tập thật. |
| P13 | Rà soát sự cố, phiên quản trị, quyền, thông tin xác thực và quyết định truy cập. | Chỉ xác nhận đã tiếp nhận sự cố còn hiệu lực sau khi duyệt. Xử lý và đóng sự cố tại Trung tâm sự cố. |
| P14 | Đối chiếu cờ, phụ thuộc, phiên bản, cách ly, API, webhook, NotifyVN, dung lượng và chi phí AI. | Số liệu chi phí chỉ là ước tính theo nguồn hiện có. Xem hạn mức ở dịch vụ gốc. |

### Duyệt đề nghị và dừng khẩn cấp

R0 dùng để quan sát, R1 để xem trước. Với thao tác mới R2 hoặc R3, quản trị viên bật cờ tương ứng rồi tạo đăng ký riêng gắn đối số cố định. Kiểm tra đích và bản xem trước khi duyệt trong vòng 5 phút. Cần đúng chủ, quyền hiện hành, phiên tin cậy, xác thực lại và cùng trạng thái tài nguyên. Nếu hai người hoặc hai tab cùng bấm, chỉ một lượt được nhận xử lý. Đọc lại kết quả khi mất phản hồi. Không phát lại chỉ vì thiếu phản hồi.

- P13 và P17 cho phép `incident_acknowledge_request` ghi nhận người tiếp nhận và sự kiện của đúng lần phát sinh. Cơ chế đề nghị kiểm tra lại bản sao ở P3 giữ giới hạn cũ.
- 13 loại R3 trong [danh sách đề nghị](../services/mcp/reviews.js) dừng ở `reviewed`. Mở màn hình gốc để áp dụng chính sách của dịch vụ, xem lại đích và tự quyết định. Duyệt MCP không tự đổi DNS, khởi động lại dịch vụ, chạy CI, tạo bản sao, phục hồi, phát hành hoặc quay lui.
- Tạm dừng một ứng dụng khi cần cô lập. Tắt quản trị nâng cao thu hồi thế hệ quyền nâng cao và cờ thao tác. **Dừng khẩn cấp** chặn kết nối vào, vô hiệu hóa lịch, kết nối ra và đề nghị chờ. Gỡ dừng vẫn giữ máy chủ và các nhóm mới tắt. Kiểm tra biên nhận ở dịch vụ gốc cho thao tác đã bắt đầu trước khi cấp quyền lại.

### Tác nhân, sự kiện và trình dựng

- **P18** có tám mẫu chẩn đoán về hạ tầng, dữ liệu, sao lưu, DevOps, bảo mật, hiệu năng, chi phí và tổng hợp. Đọc bằng chứng, độ mới và bước đề nghị. Chẩn đoán cục bộ hoạt động khi tắt AI.
- **P19** theo dõi CPU hoặc đĩa máy chính, TLS, lỗi xác thực của chủ tài khoản, CI, sao lưu và triển khai. Đặt ngưỡng và thời gian duy trì cho tín hiệu đo được, khoảng nghỉ, giờ yên lặng theo Việt Nam, thông báo hồi phục và kênh Admin hoặc NotifyVN của mình. Thiếu mẫu liên tiếp làm mất bằng chứng duy trì. Sự kiện lấy từ nguồn hệ thống theo chu kỳ.
- **P20** kéo thả đổi thứ tự hai bước đọc trong mẫu sau triển khai, chọn ngưỡng tăng tỷ lệ lỗi theo điểm phần trăm, thông báo và cặp yêu cầu duyệt với chờ quyết định. Chạy thử ba tình huống hoặc một lượt triển khai cụ thể trước khi lưu. Không có tác động khi chạy thử. Cần cho phép chạy nền riêng.
- Luồng đợi 15 phút để có dữ liệu sau triển khai. Chỉ chọn lượt đủ bằng chứng trong giờ gần nhất khi không có lượt mới hơn hoặc đang chạy. Kết quả có thể tốt, suy giảm hoặc chưa đủ dữ liệu. Đề nghị chờ xét tối đa 5 phút. Duyệt chỉ chuyển sang xem xét thủ công. Tạm dừng trước khi tạo phiên bản kế tiếp. Xem tối đa 10 lần gần nhất và trạng thái từng bước. Nếu giao nhận là `unknown`, đối chiếu tại kênh nhận trước khi gửi lại.
- API Admin dưới `/api/admin/core/mcp` dùng `PUT /control`, `PUT /action`, `GET /watch`, `PUT /watch/:name`, `DELETE /watch/:name/:revision`, `GET /flow`, `POST /flow/preview`, `PUT /flow`, `DELETE /flow/:revision`, `POST /flow/decision`. Tải lại trạng thái khi nhận 409. Giữ CSRF, xác thực lại và quyền nguồn tại máy chủ.

### Phát hành và quay lui

Kiểm thử SDK OAuth với PKCE, hai tài khoản, quyền ngoài phạm vi, thu hồi, mất phản hồi, lịch trùng và giao diện Việt–Anh trên dữ liệu giả. Phát hành chung ứng dụng, worker, mã quản trị, bản dịch và bộ đọc thông tin phát hành của máy chủ qua pipeline. Giữ nguyên cấu hình quyền. Đối chiếu SHA, health, readiness, Fleet, hai metadata OAuth và các đường từ chối ẩn danh. Chỉ thử có đăng nhập với phiên Admin tin cậy và ứng dụng chỉ đọc đã duyệt.

Nếu thấy đọc chéo, ghi lặp hoặc sai quyền, dừng khẩn cấp. Đối soát tác vụ và lưu biên nhận trước khi quay lui. Dừng lịch và thu hồi cả đăng ký mới lẫn phiên liên quan trước khi chạy mã cũ vì mã cũ có thể chưa hiểu cờ hoặc giới hạn mới. Kiểm tra tương thích dữ liệu và bản sao đã xác minh. Dùng pipeline với bản tốt đã xác nhận, đo lại các chỉ số và quyền cũ. Xử lý riêng tác động đã xảy ra tại dịch vụ gốc.

## Hợp đồng kỹ thuật

Ví dụ nếu URL gốc là `https://app.example.com`, đặt cả endpoint và `resource` thành `https://app.example.com/mcp`. Lấy URL thật từ giao diện. Không tự thêm dấu gạch chéo cuối.

| Đường dẫn | Chức năng |
| --- | --- |
| `GET /.well-known/oauth-protected-resource/mcp` | Metadata tài nguyên, issuer và danh mục phạm vi hỗ trợ |
| `GET /.well-known/oauth-authorization-server` | Metadata issuer, PKCE và các endpoint OAuth |
| `GET /mcp/oauth/authorize` | `response_type=code`, `client_id`, `redirect_uri`, `scope` khớp toàn bộ tập đã đăng ký, `resource`, `state` ngẫu nhiên, `code_challenge` và `code_challenge_method=S256`. Trình duyệt tới Admin với mã yêu cầu tạm ở fragment |
| `POST /mcp/oauth/token` | Form URL encoded gồm `client_id`, `resource`, `grant_type=authorization_code`, `code`, `code_verifier`, `redirect_uri`. Gia hạn dùng `grant_type=refresh_token`, `client_id`, `resource`, `refresh_token` và có thể kèm lại cùng phạm vi |
| `POST /mcp/oauth/revoke` | Form URL encoded gồm `client_id`, `token` và tùy chọn `token_type_hint` |
| `GET /mcp/zalo/events/wait` | [Chờ sự kiện theo từng kênh](ZALO_MCP_DIALOGUE.md#chờ-tin-nhóm-bằng-long-polling) bằng Bearer. Mặc định chờ tin nhóm. Dùng `kind=private` và scope đọc tin riêng để chờ chat riêng. Thời gian chờ nhóm mặc định 25 giây, tối đa 300 giây theo cấu hình ứng dụng. Chat riêng tối đa 30 giây. [Chờ cả hai](ZALO_MCP_DIALOGUE.md#chờ-cả-nhóm-và-chat-riêng) bằng `kind=all` với đủ hai quyền đọc và hai cursor riêng. |
| `GET /mcp/zalo/inbox/status` | [Kiểm tra tin chưa ACK](ZALO_MCP_DIALOGUE.md#kiểm-tra-hộp-thư-tức-thời) bằng Bearer với `kind=private`, `group` hoặc `all`. Chỉ trả trạng thái và mốc thời gian. |
| `GET /mcp/telegram/events/wait` | [Chờ tin nhóm Telegram](TELEGRAM_BOT.md#chờ-tin-nhóm-qua-oauth) với scope `mcp.telegram.messages.read`. Cùng cách tính thời gian chờ nhóm. Dùng [`kind=all`](TELEGRAM_BOT.md#chờ-chung-hai-hộp-thư) với cả hai quyền đọc. |
| `GET /mcp/facebook/events/wait` | [Chờ Messenger](FACEBOOK_MESSENGER.md#chờ-chung-trên-messenger) qua OAuth. Ứng dụng cá nhân được cấp quyền nhóm có thể chọn `group` hoặc `all`. |
| `GET /mcp/facebook/inbox/status` | Kiểm tra tin chưa ACK theo `kind`. Fanpage chỉ đọc `private`. |
| `GET /mcp/telegram/inbox/status` | Kiểm tra tin chưa ACK cho `kind=private`, `group` hoặc `all`. |
| `POST /mcp/zalo/assets` | [Tải nhị phân đến 10 MiB](MCP_ATTACHMENTS.md) với Bearer và scope `mcp.zalo.assets.upload`. Nhận mã tệp tạm trong đúng cuộc trò chuyện. |
| `POST /mcp/telegram/assets` | [Tải nhị phân đến 10 MiB](MCP_ATTACHMENTS.md) với Bearer và scope `mcp.telegram.assets.upload`. |
| `POST /mcp/facebook/assets` | [Tải ảnh đến 10 MiB](MCP_ATTACHMENTS.md) để trả lời một tin Fanpage với Bearer và scope `mcp.facebook.photo.upload`. |
| `POST /mcp` | Streamable HTTP, một JSON-RPC cho mỗi POST, phản hồi JSON. Không mở kênh SSE thường trực. Gửi Bearer trong header và Accept gồm application/json, text/event-stream |

SDK MCP 2.5.0 xử lý khung 2026-07-28 với `server/discover` và metadata chuẩn. Có đường tương thích không giữ phiên cho client cũ dùng `initialize`, đã kiểm thử 2025-11-25. Không dùng batch, đăng ký client động hay token qua query. Ưu tiên SDK để sinh đúng header và metadata phiên bản. Giới hạn 16 KiB cho JSON MCP, 4 KiB cho biểu mẫu token, từ 1 đến 30 lần gọi công cụ trên một đăng ký trong 60 giây trượt. Quota chia sẻ trên MongoDB, gồm cả yêu cầu đã chiếm lượt nhưng sai công cụ hoặc tham số. Hạn trả lời `POST /mcp` mặc định là 3 giây. Các công cụ Zalo đọc tệp, tải tạm, phiên âm và báo đang nhập có tối đa 50 giây.

### API quản trị theo ứng dụng

Các đường dẫn sau dùng chung tiền tố `/api/admin/core/mcp/clients/:id` với phiên Admin, quyền theo chủ sở hữu, bảo vệ thiết bị và CSRF cho thao tác thay đổi dữ liệu. Đọc mã lần tạm dừng từ `pauseId` của đăng ký đã dừng. Nếu dữ liệu đã thay đổi, tải lại trước khi tiếp tục.

| Đường dẫn | Tham số | Điều kiện bổ sung |
| --- | --- | --- |
| `POST /preview` | `{}` hoặc `{ "tool": "system_health", "arguments": {} }` | Công cụ đọc, xác minh gần đây, quyền quản lý và quyền nguồn, chưa bị dừng |
| `GET /activity` | Không có | Quyền đọc MCP và nhật ký |
| `GET /zalo-webhook` hoặc `GET /telegram-webhook` | Không có | Trả thêm `waitTimeoutSeconds`, mặc định `null`. Cần quyền sửa MCP, sửa kênh và đọc tin. |
| `POST /zalo-policy` hoặc `POST /telegram-policy` | `{"action":"wait","previous":null,"timeout":12}` | Cùng quyền đọc cấu hình, ứng dụng có nhóm và xác minh gần đây. Gửi giá trị cũ trong `previous`, giá trị mới từ 2 đến 300 giây hoặc `null` để đặt lại. Khi gặp 409, tải lại cấu hình. |
| `PUT /duration` | `{"revision":"…","durationHours":0}` | Dùng `durationRevision` hiện tại. Cần `mcp.write`, `system.write` và xác minh gần đây. Chấp nhận 8, 24, 168, 720, 2160 hoặc 0 (Liên tục). Sau khi lưu phải cấp lại OAuth. |
| `POST /pause` | `{}` | Quyền quản lý, có thể dừng ngay |
| `POST /resume` | `{"pauseId":"…"}` | Xác minh gần đây, quyền quản lý và quyền nguồn |
| `DELETE /sessions/:ref` | Mã phiên hiển thị cho chủ sở hữu | Chỉ thu hồi một phiên trong gói. |

Các API còn lại dùng tiền tố `/api/admin/core/mcp`. Thay đổi trạng thái cần CSRF. Máy chủ kiểm tra quyền cụ thể tại [router quản trị](../routers/mcpAdmin.js) và service tương ứng.

| Đường dẫn | Công dụng |
| --- | --- |
| `GET /dashboard`, `GET /clients/:id/diagnostics` | Lưu lượng và kiểm tra cấu hình |
| `GET /approvals`, `POST /approvals/:id` | Liệt kê, duyệt hoặc từ chối bằng `accept` |
| `GET /library`, `GET /extensions` | Tài liệu và khai báo báo cáo được phép |
| `GET /remotes`, `POST /remotes/:provider`, `DELETE /remotes/:provider/:revision` | Đọc, cấu hình hoặc xóa đích cố định |
| `POST /remotes/:provider/read` | Kiểm tra theo `revision` hoặc gọi công cụ với `topic` cố định |
| `GET /agents`, `PUT /agents/:kind`, `DELETE /agents/:kind/:revision` | Xem lịch sử, bật hoặc dừng lịch |
| `POST /agents/:kind/run` | Chạy một lượt với `revision` hiện tại |

## Triển khai 1.159.0

Cập nhật đồng bộ ứng dụng, worker, Admin, bản dịch và tệp khóa. Gói chạy chính thức cần SDK Client 2.5.0. Giữ URL chính HTTPS, proxy tin cậy và khóa mã hóa hiện có. Không cần thêm biến môi trường hay cổng.

Đối chiếu [mô hình MCP](../models/Mcp.js) với chỉ mục phiên trên `mcpclients`, chỉ mục duy nhất trên `mcpapprovals`, `mcpremotes`, `mcpagents` và thời hạn TTL của đề nghị. Giữ nguyên quyền đã cấp. Không tự bật dịch vụ hoặc tạo kết nối để thử.

Lịch báo cáo chạy ở tiến trình web, độc lập với máy chủ MCP. Khi cô lập hoặc quay lui, dừng lịch, ngắt kết nối vào, kiểm tra thao tác đang chạy và xóa kết nối ra ngoài. Thu hồi PAT tại GitHub khi cần. Làm theo các bước xác minh và phục hồi bên dưới.

## Vận hành và nghiệm thu

- Giữ Host, giao thức HTTPS ban đầu, Authorization, Origin khi có, Accept, Content-Type, Content-Length, X-MCP-Meta và header `MCP-*`. Chỉ tin proxy đã cấu hình. Không thay Host bằng địa chỉ upstream. Cho phép hai đường dẫn metadata qua quy tắc chặn tệp ẩn. Tắt caching và không ghi header, query hay body OAuth/MCP tại CDN và proxy.
- Nhật ký `mcp.*` ghi người thao tác, định danh ứng dụng đã băm, quyết định, loại công cụ và mã lý do. Bản ghi `admit` mô tả quyết định trước khi thay đổi, kiểm tra lại trạng thái thực nếu có lỗi. Nội dung trả về của API quản lý được loại khỏi bản xem trước trong API Monitor. Không lưu token, mã cấp quyền hoặc PKCE verifier dạng rõ trong MongoDB. Dữ liệu xin quyền tạm có TTL. Loại các collection MCP khỏi trình tra cứu và chuyển dữ liệu thông thường. Bảo vệ bản sao lưu như dữ liệu xác thực.
- Nếu 401, kiểm tra Bearer, thời hạn, cấp lại hoặc kết nối lại. Nếu 403, kiểm tra nguồn, Host, Origin, phiên, thiết bị và quyền nguồn. Nếu 409, tải cấu hình mới nhất. Nếu 429, đợi 5 giây với xem thử hoặc ít nhất 60 giây với lượt gọi công cụ rồi giảm tần suất. Nếu 503, kiểm tra URL, MongoDB, nhật ký và thời gian đáp ứng. Nếu không chắc thao tác đã hoàn tất, tải lại trước khi thử lại.
- Trước phát hành, chạy Fast CI và các bộ bắt buộc theo phạm vi trên đúng SHA qua GitHub Actions. Các tệp kiểm thử tích hợp và trình duyệt bên dưới chỉ dùng MongoDB thử nghiệm trên loopback, tự xóa cơ sở dữ liệu riêng `app_ci_mcp`, `app_ci_mcp_platform`, `app_ci_mcp_reports`, `app_ci_mcp_browser`, `app_ci_mcp_panels` và `app_ci_mcp_bundle`. Dùng biến bí mật ngẫu nhiên cho môi trường test. Kiểm tra số bài thực chạy và số bị bỏ qua.

```sh
node scripts/check-admin-guides.js
node --require ./test/helpers/env.js --test test/unit/mcp.test.js
NODE_ENV=test MONGO_URI=mongodb://127.0.0.1:27017/app_ci PASSKEY_BROWSER_BIN=/usr/bin/chromium \
  node --require ./test/helpers/env.js --test --test-concurrency=1 \
  test/integration/mcp-mongo.test.js test/browser/mcp.browser.test.js
```

- Sau deploy, đối chiếu SHA tại health, readiness và trạng thái di động. Kiểm tra cả hai metadata trả đúng tập phạm vi từ `services/mcp/catalog.js`, issuer và resource, POST không có Bearer trả 401 với `WWW-Authenticate`, GET MCP trả 405 và API Admin chặn người chưa đăng nhập. Metadata công khai vẫn hoạt động khi máy chủ đang tắt.
- Chỉ nghiệm thu có đăng nhập khi có phiên và thiết bị được phép. Thử tài khoản chỉ đọc trước. Nếu mở thử trên production, dùng một ứng dụng sức khỏe được duyệt, xác minh đúng ba trường, thu hồi rồi kiểm tra token cũ. Dọn đăng ký thử và khôi phục trạng thái ban đầu. Không dùng dữ liệu khách hàng hoặc tự tạo phiên quản trị để nghiệm thu.
- Nếu phát hiện trả thừa dữ liệu, sai quyền hoặc không thu hồi được, ngắt toàn bộ ngay. Khi không vào được Admin, tạm chặn các đường MCP bên ngoài ở proxy theo quy trình sự cố. Quay lui bằng pipeline về bản tốt đã xác minh. Giữ dữ liệu và nhật ký để đối chiếu. Dừng từng lịch, xóa cấu hình ra ngoài và thu hồi token nhà cung cấp khi cô lập. Trước khi phục hồi bản sao lưu, cô lập cả đường vào và ra, ngăn bộ lập lịch chạy trên bản phục hồi. Sau phục hồi, vô hiệu hóa phiên cũ và tắt MCP trước khi mở lưu lượng. Chỉ gỡ chặn khi đã kiểm tra lại quyền và thử thu hồi thành công.

Tham chiếu chuẩn [Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http), [ủy quyền](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) và [công cụ](https://modelcontextprotocol.io/specification/2026-07-28/server/tools).

## Giám sát long-poll

Khi thiếu quyền đọc ở chế độ cũ của `GET /mcp/{zalo,telegram,facebook}/events/wait`, ứng dụng đã xác thực nhận HTTP 200, `Retry-After: 60` và `{"events":[],"nextCursor":null,"hasMore":false,"reason":"insufficient_scope"}`. Dừng listener và kiểm tra lại quyền. Khi hết hạn OAuth, xử lý 401 bằng luồng làm mới. Với 409 `wait_replaced`, dừng listener cũ. Với 503, đợi theo `Retry-After` rồi thử lại bằng cursor đã xử lý xong.

Web ghi `<kênh>.inbox.completed` cho từng lượt. `clientRef` là mã đã băm do máy chủ xác định sau khi kiểm tra quyền. Lỗi trước xác thực chỉ cộng vào tổng ẩn danh. Hai 401 trong một phút chưa có lượt thành công xen giữa, ba 503 liên tiếp, 409 thay lượt và ba lần quét bù có tin trong một phút được ghi chẩn đoán theo ứng dụng, loại yêu cầu và chế độ chờ.

### Tự phục hồi hộp thư

Áp dụng từ 1.205.0 cho Zalo, Telegram và Messenger. Cập nhật web và worker cùng SHA. Cập nhật [bộ lắng nghe dùng chung](../examples/inbox-listener.js) cùng [Agent Zalo và Telegram](../examples/zalo-events-wait.js) hoặc [Agent Messenger](../examples/facebook-agent.js) ở nơi chạy Agent. Mỗi đăng ký dùng một tiến trình xử lý. Agent cũ có thể tiếp tục chờ và ACK. Muốn nhận biết lúc đang xử lý, chuyển tiếp header `X-MCP-Processing` qua proxy tới tuyến status.

- Dùng chung một hàm `getAccessToken({ refresh })` cho mỗi đăng ký. Hàm trả chuỗi token hoặc `{ access_token, expiresAt }` với thời điểm hết hạn theo mili giây Unix. Có thể dùng `expires_in` tính bằng giây. Mẫu gia hạn trước 30 giây, mặc định vòng đời 300 giây kể từ lần đầu thấy token nếu chỉ có chuỗi. Hàm phải lưu an toàn cả hai token mới trước khi trả về. Dùng `tokenManager(getAccessToken)` cho SDK để chia sẻ lượt gia hạn trong tiến trình. Khi có nhiều tiến trình, kho OAuth cần khóa theo đăng ký và đọc lại phiên hiện tại trong khóa. Dùng lại refresh token có thể thu hồi cả phiên.
- Mất mạng, HTTP 429 hoặc 5xx khi chờ sẽ thử lại sau 2, 5, 10, 30, rồi 60 giây, tôn trọng `Retry-After` dài hơn. 401 thử lại một lần với token mới. Nếu vẫn bị từ chối hoặc gặp `invalid_grant`, kiểm tra quyền và kết nối lại OAuth. 409 dừng listener bị thay thế. Khi kết nối lại, đối soát từ đầu hộp thư. Giữ một khóa bền vững theo đăng ký và `messageRef` (thêm phiên bản với Messenger) cùng kết quả xử lý để chống trùng qua lần khởi động lại.
- Trong lúc xử lý, cứ 30 giây Agent gọi `GET /mcp/{zalo,telegram,facebook}/inbox/status?kind=…` với Bearer và `X-MCP-Processing: 1`. Chỉ lần kiểm tra hợp lệ với lượt chờ trong 5 phút gần nhất mới cập nhật heartbeat. Lượt status thường giữ nguyên hành vi. Mẫu giới hạn một trang xử lý trong 5 phút. Hàm `handle(message, blocks, signal)` cần tuân thủ tín hiệu hủy, chỉ hoàn thành khi đã lưu kết quả và chỉ đánh dấu `error.retryable` nếu an toàn khi thử lại. Sau lỗi mạng lúc ACK, Agent thử lại ACK với cùng danh sách. Đối chiếu trạng thái gửi chưa rõ trước khi thử gửi lại.
- Adapter `callTool(name, args, signal)` cần chuyển `signal` tới SDK nếu transport hỗ trợ. Khi SDK không trả header HTTP trong lỗi, adapter có thể cung cấp `retryAfter` từ phản hồi HTTP để giữ đúng thời gian chờ máy chủ yêu cầu. Giữ nguyên mã HTTP và mã OAuth `invalid_grant` để listener xử lý đúng.
- Mẫu Messenger mặc định dùng `kind: "private"`. Messenger cá nhân có quyền đọc nhóm có thể chọn `kind: "group"` hoặc `kind: "all"` khi đã có đủ hai quyền đọc. Với `all`, `loadCursor` và `saveCursor` làm việc với `{ private, group }` hoặc `null` khi cần đọc lại từ đầu. Lưu cursor theo đăng ký và loại hộp thư. Nếu một cursor hết hạn, Agent giữ lại cursor còn hiệu lực của hộp thư kia.
- Worker kiểm tra tối đa 20 đăng ký mỗi 30 giây, theo dõi các đăng ký đã chờ trong 24 giờ gần nhất. Nhật ký `<kênh>.inbox.health` có `wait_active`, `processing`, `idle_seconds` và `oldest_unacked_seconds`. Chỉ tính tuổi tin còn hiệu lực và thuộc phạm vi ACK. Cảnh báo nhẹ sau 2 phút mất liên lạc hoặc 3 phút tồn tin khi thiếu heartbeat mới trong 75 giây. Từ 5 phút mất liên lạc hoặc tồn tin, worker báo nghiêm trọng kể cả khi có heartbeat. Thu hồi OAuth báo ngay cho đăng ký đang được theo dõi. Hết hạn gia hạn được phát hiện ở lượt quét kế tiếp.
- MongoDB lưu một đợt sự cố cho mỗi đăng ký. Nếu bật email hệ thống, SMTP đã cấu hình và nhóm sự cố được phép thông báo, hàng đợi nhận một thư nghiêm trọng và một thư khi phục hồi. Kiểm tra `clientRef`, `inboxEpisode` và hàng đợi email nếu chưa thấy thư. Khi quay lui, chuyển Agent về phiên bản trước rồi cập nhật đồng bộ web và worker. Các trường giám sát bổ sung là tùy chọn.

#### Kiểm thử tương thích Agent

Chạy `node --test test/unit/inbox-client-compatibility.test.js` với Node.js 22 trở lên. [Bộ kiểm thử dùng chung](../test/helpers/inbox-client-compatibility.js) giả lập long-poll, OAuth, heartbeat, gián đoạn và ACK trên dữ liệu mẫu. Để thử một Agent Node.js khác, đăng ký adapter `start(options, work, ack)` như [ba adapter mẫu](../test/unit/inbox-client-compatibility.test.js). Adapter chạy đúng listener của ứng dụng, nối `work(signal)` vào bước xử lý và `ack(args, signal)` vào transport giả lập. Agent dùng ngôn ngữ khác có thể áp dụng cùng kịch bản ở lớp transport của nó.

Trên môi trường nghiệm thu, dùng một đăng ký thử cho mỗi ứng dụng và mỗi chế độ hộp thư được cấp. Lưu phiên bản Agent, SHA web và worker, thời điểm heartbeat đầu tiên, kết quả gia hạn sau 401, và vết đọc bù sau khi ngắt kết nối. Lặp một ACK đã được chấp nhận rồi đối chiếu số lần xử lý và biên nhận gửi. Khởi động lại Agent giữa lúc xử lý đã lưu kết quả và lúc nhận ACK để kiểm tra kho chống trùng bền vững. Dùng `clientRef` để nối nhật ký, tránh ghi Bearer hoặc nội dung thật vào bằng chứng.

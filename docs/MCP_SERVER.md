# MCP Server · 1.121.0

Mở **Quản trị → Hệ thống nâng cao → API & kết nối → MCP Server** tại `/admin?tab=core&coreTab=mcp`. Bản cài và bản nâng cấp chưa có cấu hình đều bắt đầu ở trạng thái tắt. Có thể tạo đăng ký trước khi bật. Không cần thêm tiến trình, cổng, thông tin đăng nhập dùng chung hoặc nhà cung cấp AI.

## Thành phần và giới hạn

Admin gọi `/api/admin/core/mcp` bằng phiên quản trị hiện có. Ứng dụng MCP bên ngoài thực hiện OAuth rồi gọi `POST /mcp` bằng access token. Hai đường này tách biệt. Cookie đăng nhập và API key cũ không cấp quyền cho MCP. Máy chủ không gửi dữ liệu tới ứng dụng khi chưa có yêu cầu.

MCP Client là phía kết nối tới máy chủ này. Tác vụ định kỳ cần bộ lập lịch và quyết định của AI cần một dịch vụ riêng. Bản này không điều khiển hạ tầng, chạy lệnh, thay đổi tác vụ, gọi addon tùy ý, truy cập điện thoại hoặc đăng bài hay gửi tin nhắn mạng xã hội.

| Công cụ duy nhất của đăng ký | Phạm vi OAuth | Đối số | Dữ liệu trả về |
| --- | --- | --- | --- |
| `task_status` | `mcp.tasks.status.read` | `taskId` gồm 24 ký tự hex thường, khớp ID đã đăng ký | `taskId`, `status`, `progress` (0–100 hoặc null), `isTerminal`, `stale`, `updatedAt` |
| `system_health` | `mcp.system.health.read` | Đối tượng trống | `ready`, `observedAt`, `stale` |
| `task_watchlist` | `mcp.tasks.watchlist.read` | Đối tượng trống | `tasks` gồm 2 đến 5 bản ghi cùng cấu trúc với `task_status`, số đã kết thúc `finished` và số bản ghi cũ `stale` |
| `system_version` | `mcp.system.version.read` | Đối tượng trống | `coreVersion`, `releaseSha` hoặc null, `environment` và `sourceModified` |
| `notifyvn_send` | `mcp.notifyvn.send` | `eventId`, `message`, có thể kèm `title` | `id` của thông báo đã lưu cho chủ tài khoản |

**Nhóm tác vụ.** Nhập 2 đến 5 ID SystemTask khác nhau, mỗi ID một dòng hoặc cách nhau bằng dấu phẩy. Thứ tự cố định lúc đăng ký. Máy chủ xác minh từng nguồn tại đăng ký, cấp quyền và mỗi lần đọc. Nếu bất kỳ tác vụ nào đổi nguồn, vào thùng rác, bị lưu trữ hoặc không còn được phép đọc, máy chủ từ chối toàn nhóm. Không trả một phần kết quả. Công cụ này nhận `{}`. Không truyền ID mới khi gọi. Muốn đổi nhóm cần tạo đăng ký mới.

**Phiên bản.** Đọc nhận dạng phát hành của tiến trình hiện tại. Khi thiếu SHA hợp lệ, kết quả chứa `releaseSha: null`. `sourceModified` cho biết tiến trình có dấu hiệu bản dựng từ Code Editor theo thông tin phát hành. Không dùng trường này để chứng nhận toàn vẹn mã nguồn hoặc thay kết quả kiểm tra CI. Không trả đường dẫn, tên máy, khóa hoặc nội dung cấu hình.

**Gửi qua NotifyVN** cần cả `mcp.write` và `notifications.write` cùng một đăng ký OAuth riêng. Công cụ chỉ tạo tin trong hộp thư chủ đăng ký. Nội dung có thể được đọc to trên điện thoại. Không cấp quyền đọc hộp thư. Mỗi lần thử lại phải giữ nguyên mã sự kiện và nội dung, kể cả khi mất phản hồi. Xem [cách kết nối với điện thoại và ví dụ API](../android/notifyvn/README.md#quangit).

Trạng thái tác vụ lấy từ bản ghi trong Trung tâm tác vụ. Dùng ID của bản ghi SystemTask, khác với ID của công việc gốc. Kiểm tra quyền với loại tác vụ, chủ sở hữu khi nguồn yêu cầu và dấu nhận dạng của bản ghi gốc. Không tải nhật ký, kiểm tra trực tiếp tài nguyên hay trả tiêu đề, lỗi, kết quả, người thực hiện và thông tin khách hàng. Cờ cũ của nguồn được giữ nguyên. Tác vụ chưa kết thúc mà quá 90 giây chưa cập nhật cũng được đánh dấu cũ. Với hệ thống, chỉ phản ánh tiến trình phục vụ yêu cầu. Quan sát quá 30 giây hoặc có thời điểm trong tương lai sẽ trả `stale=true` và `ready=false`.

## Quyền và thao tác

- `mcp.read` xem trạng thái và các đăng ký thuộc tài khoản hiện tại. `mcp.write` bao gồm quyền đọc, tạo và xóa đăng ký, duyệt hoặc từ chối, thu hồi kết nối của chính mình. Mỗi tài khoản tối đa 12 đăng ký.
- Bật hoặc ngắt toàn bộ cần cả `mcp.write` và `system.write`. Bật, tạo, xóa, xem thử, cho phép kết nối lại và đồng ý cấp quyền cần bằng chứng xác minh Admin trong 5 phút trên đúng phiên và thiết bị. Có thể ngắt hoặc từ chối ngay khi không còn bằng chứng gần đây, vẫn cần phiên, thiết bị, CSRF và quyền tương ứng.
- Với sức khỏe và phiên bản cần thêm `system.read`. Với tác vụ cần quyền theo `services/tasks/access.js`. Ví dụ người được ủy quyền đọc CoreJob cần `tasks.read` và `jobs.read`. Chính sách của Trung tâm tác vụ vẫn áp dụng cho tài khoản có `system.read`.
- Mỗi lần gọi kiểm tra chủ tài khoản, phiên, phiên đơn nếu có, thiết bị, phiên bản tin cậy, phạm vi, nguồn và công tắc. Kiểm tra lại khi chuẩn bị trả kết quả thành công, sau khi ghi nhật ký. Ứng dụng không thể tự tạo bằng chứng phê duyệt.
- `Thu hồi kết nối` giữ Client ID, đổi thế hệ và chặn cả mã, token và yêu cầu chờ trước đó. `Xóa ứng dụng` bỏ đăng ký. `Ngắt toàn bộ` vô hiệu hóa trên toàn website. Sau khi bật lại phải duyệt lại từng kết nối. Xử lý ngắt trước khi ghi nhật ký để lỗi ghi không cản trở thu hồi.
- **Tạm dừng ứng dụng** cần `mcp.write`. Ngắt quyền hiện có và chặn cả yêu cầu cấp quyền mới cho riêng ứng dụng. **Cho phép kết nối lại** cần xác minh, quyền nguồn và đúng lần tạm dừng. Ứng dụng phải bắt đầu lại OAuth. Không phục hồi mã cũ hoặc đặt lại hạn mức.
- Chọn từ 1 đến 30 lượt mỗi phút khi đăng ký. Hạn mức mặc định của đăng ký cũ và mới là 30. Mỗi lần đọc cả nhóm tính một lượt. Số đã dùng là số lượt trong 60 giây ở thời điểm máy chủ tạo bản xem. Dùng **Tải lại** để cập nhật. Muốn đổi giới hạn, tạo đăng ký mới rồi thu hồi đăng ký cũ.

## Chi tiết và kiểm tra

1. Mở **Chi tiết và kiểm tra** trên thẻ ứng dụng của bạn. Tab **Kết nối** cung cấp hai mẫu JSON. Một mẫu mô tả thông số OAuth và mẫu còn lại là phần `params` của `tools/call`. Chép các giá trị vào trường tương ứng của client. Định dạng cấu hình của từng client có thể khác nhau. Mẫu không chứa token, mã duyệt, khóa bí mật hoặc trình xác minh PKCE.
2. **Xem thử** chỉ áp dụng cho bốn công cụ đọc. Với NotifyVN, tab **Kết nối** cung cấp mẫu gọi và cảnh báo gửi tin. Để xem thử dữ liệu, cần bảo đảm máy chủ bật, ứng dụng không bị tạm dừng và URL đúng. Dùng `mcp.write`, quyền nguồn, phiên và thiết bị quản trị vừa xác minh. Máy chủ tự chọn tham số từ đăng ký và kiểm tra lại quyền sau khi ghi nhật ký. Không cấp token, không gọi URL chuyển hướng và không gửi kết quả tới ứng dụng. Mỗi đăng ký được xem thử một lần trong 5 giây, tách khỏi hạn mức MCP. Mẫu tự ẩn sau 60 giây hoặc khi đổi tab. Dùng **Ẩn dữ liệu** để xóa ngay. Kết quả này chưa xác nhận việc kết nối OAuth của ứng dụng bên ngoài.
3. **Hoạt động** cần cả `mcp.read` và `audit.read`. Chỉ hiển thị các yêu cầu MCP của đăng ký do chính bạn sở hữu. Lấy tối đa 10 quyết định gần nhất từ nhật ký đã lọc, gộp quyết định trùng cùng yêu cầu. Thời gian trung bình tính trên các dòng có số đo ở máy chủ. Số liệu gồm cả liệt kê công cụ, không gồm xem thử và kết nối không xác định được ứng dụng. Chọn **Cập nhật hoạt động** để nạp lại. Không hiển thị nội dung yêu cầu, kết quả, địa chỉ IP hoặc thông tin người dùng.
4. Dùng **Đóng** để quay lại thẻ ứng dụng. Nếu nghi ngờ quyền bị dùng sai, tạm dừng ứng dụng ngay. Kiểm tra kết quả thu hồi trước khi quyết định bật lại.

## Kết nối một ứng dụng

1. Kiểm tra URL chính của website. Đặt HTTPS chính xác theo hostname và cổng mà client truy cập. Máy thử có thể dùng HTTP trên loopback. Mở trang quản trị từ đúng website trên thiết bị tin cậy.
2. Chọn **Thêm ứng dụng**. Đặt tên dễ nhận biết và dán URI chuyển hướng khớp hoàn toàn. Dùng HTTPS hoặc HTTP với IP loopback và cổng cố định cho ứng dụng cục bộ. Không dùng ký tự đại diện, thông tin đăng nhập, truy vấn hoặc fragment. Chọn một công cụ, nhập các ID khi cần, đặt giới hạn rồi **Đăng ký**.
3. Chọn **Sao chép** để lấy URL máy chủ. Dùng **Thao tác** để sao chép Client ID và đúng phạm vi. Cấu hình ứng dụng dạng public client đăng ký trước, phương thức xác thực token `none`, authorization code với PKCE S256. Ứng dụng chỉ hỗ trợ đăng ký tự động hoặc đòi client secret sẽ cần cấu hình tương thích trước khi kết nối.
4. Khi được phép, chọn **Bật máy chủ**. Bắt đầu kết nối từ ứng dụng qua trình duyệt đã đăng nhập cùng tài khoản. Đối chiếu tên, Client ID, phạm vi, tác vụ và địa chỉ chuyển hướng. Chỉ duyệt yêu cầu chính mình đã khởi tạo. Mã yêu cầu có hạn 5 phút. Chọn **Từ chối** nếu thông tin không khớp.
5. Chọn **Cho phép đọc** hoặc **Cho phép gửi** đúng theo công cụ và xác minh. Client cần kiểm tra `state` và `iss` trước khi đổi mã dùng một lần trong 60 giây. Token truy cập tối đa 300 giây. Refresh token thay mới mỗi lần, đến tối đa 8 giờ kể từ lần cấp đầu, 120 lần đổi hoặc hạn của phiên và thiết bị, tùy điều kiện đến trước. Không làm mới song song. Dùng lại mã hoặc refresh token đã thay có thể ngắt phiên cấp quyền đó.
6. Gọi `tools/list` rồi `tools/call`. Đối chiếu một công cụ duy nhất và đúng các trường ở bảng trên. Sau khi thử, thu hồi và kiểm tra mã cũ bị từ chối. Không gửi token hoặc mã OAuth qua chat, GitHub hay nhật ký.

## Hợp đồng kỹ thuật

Ví dụ nếu URL gốc là `https://app.example.com`, đặt cả endpoint và `resource` thành `https://app.example.com/mcp`. Lấy URL thật từ giao diện. Không tự thêm dấu gạch chéo cuối.

| Đường dẫn | Chức năng |
| --- | --- |
| `GET /.well-known/oauth-protected-resource/mcp` | Metadata tài nguyên, issuer và năm phạm vi hỗ trợ |
| `GET /.well-known/oauth-authorization-server` | Metadata issuer, PKCE và các endpoint OAuth |
| `GET /mcp/oauth/authorize` | `response_type=code`, `client_id`, `redirect_uri`, một `scope`, `resource`, `state` ngẫu nhiên, `code_challenge` và `code_challenge_method=S256`. Trình duyệt tới Admin với mã yêu cầu tạm ở fragment |
| `POST /mcp/oauth/token` | Form URL encoded gồm `client_id`, `resource`, `grant_type=authorization_code`, `code`, `code_verifier`, `redirect_uri`. Gia hạn dùng `grant_type=refresh_token`, `client_id`, `resource`, `refresh_token` và có thể kèm lại cùng phạm vi |
| `POST /mcp/oauth/revoke` | Form URL encoded gồm `client_id`, `token` và tùy chọn `token_type_hint` |
| `POST /mcp` | Streamable HTTP, một JSON-RPC cho mỗi POST, phản hồi JSON. Không mở kênh SSE thường trực. Gửi Bearer trong header và Accept gồm application/json, text/event-stream |

SDK MCP 2.5.0 xử lý khung 2026-07-28 với `server/discover` và metadata chuẩn. Có đường tương thích không giữ phiên cho client cũ dùng `initialize`, đã kiểm thử 2025-11-25. Không dùng batch, đăng ký client động hay token qua query. Ưu tiên SDK để sinh đúng header và metadata phiên bản. Giới hạn 16 KiB cho JSON MCP, 4 KiB cho biểu mẫu token, từ 1 đến 30 lần gọi công cụ trên một đăng ký trong 60 giây trượt. Quota chia sẻ trên MongoDB, gồm cả yêu cầu đã chiếm lượt nhưng sai công cụ hoặc tham số. Hạn trả lời MCP là 3 giây.

### API quản trị theo ứng dụng

Các đường dẫn sau dùng chung tiền tố `/api/admin/core/mcp/clients/:id` với phiên Admin, quyền theo chủ sở hữu, bảo vệ thiết bị và CSRF cho thao tác POST. Đọc mã lần tạm dừng từ `pauseId` của đăng ký đã dừng. Nếu dữ liệu đã thay đổi, tải lại trước khi tiếp tục.

| Đường dẫn | Tham số | Điều kiện bổ sung |
| --- | --- | --- |
| `POST /preview` | `{}` | Công cụ đọc, xác minh gần đây, quyền quản lý và quyền nguồn, chưa bị dừng |
| `GET /activity` | Không có | Quyền đọc MCP và nhật ký |
| `POST /pause` | `{}` | Quyền quản lý, có thể dừng ngay |
| `POST /resume` | `{"pauseId":"…"}` | Xác minh gần đây, quyền quản lý và quyền nguồn |

## Vận hành và nghiệm thu

- Giữ Host, giao thức HTTPS ban đầu, Authorization, Origin khi có, Accept, Content-Type và header `MCP-*`. Chỉ tin proxy đã cấu hình. Không thay Host bằng địa chỉ upstream. Cho phép hai đường dẫn metadata qua quy tắc chặn tệp ẩn. Tắt caching và không ghi header, query hay body OAuth/MCP tại CDN và proxy.
- Nhật ký `mcp.*` ghi người thao tác, định danh ứng dụng đã băm, quyết định, loại công cụ và mã lý do. Bản ghi `admit` mô tả quyết định trước khi thay đổi, kiểm tra lại trạng thái thực nếu có lỗi. Nội dung trả về của API quản lý được loại khỏi bản xem trước trong API Monitor. Không lưu token, mã cấp quyền hoặc PKCE verifier dạng rõ trong MongoDB. Dữ liệu xin quyền tạm có TTL. Loại các collection MCP khỏi trình tra cứu và chuyển dữ liệu thông thường. Bảo vệ bản sao lưu như dữ liệu xác thực.
- Nếu 401, kiểm tra Bearer, thời hạn, cấp lại hoặc kết nối lại. Nếu 403, kiểm tra nguồn, Host, Origin, phiên, thiết bị và quyền nguồn. Nếu 409, tải cấu hình mới nhất. Nếu 429, đợi 5 giây với xem thử hoặc ít nhất 60 giây với lượt gọi công cụ rồi giảm tần suất. Nếu 503, kiểm tra URL, MongoDB, nhật ký và thời gian đáp ứng. Nếu không chắc thao tác đã hoàn tất, tải lại trước khi thử lại.
- Trước phát hành, chạy Fast CI, Lab và các bộ bắt buộc theo phạm vi trên đúng SHA. Hai tệp kiểm thử tích hợp và trình duyệt bên dưới chỉ dùng MongoDB thử nghiệm trên loopback, tự xóa cơ sở dữ liệu riêng `app_ci_mcp` và `app_ci_mcp_browser`. Dùng biến bí mật ngẫu nhiên cho môi trường test. Kiểm tra số bài thực chạy và số bị bỏ qua.

```sh
node scripts/check-admin-guides.js
node --require ./test/helpers/env.js --test test/unit/mcp.test.js
NODE_ENV=test MONGO_URI=mongodb://127.0.0.1:27017/app_ci PASSKEY_BROWSER_BIN=/usr/bin/chromium \
  node --require ./test/helpers/env.js --test --test-concurrency=1 \
  test/integration/mcp-mongo.test.js test/browser/mcp.browser.test.js
```

- Sau deploy, đối chiếu SHA tại health, readiness và trạng thái di động. Kiểm tra cả hai metadata trả đúng năm phạm vi, issuer và resource, POST không có Bearer trả 401 với `WWW-Authenticate`, GET MCP trả 405 và API Admin chặn người chưa đăng nhập. Metadata công khai vẫn hoạt động khi máy chủ đang tắt.
- Chỉ nghiệm thu có đăng nhập khi có phiên và thiết bị được phép. Thử tài khoản chỉ đọc trước. Nếu mở thử trên production, dùng một ứng dụng sức khỏe được duyệt, xác minh đúng ba trường, thu hồi rồi kiểm tra token cũ. Dọn đăng ký thử và khôi phục trạng thái ban đầu. Không dùng dữ liệu khách hàng hoặc tự tạo phiên quản trị để nghiệm thu.
- Nếu phát hiện trả thừa dữ liệu, sai quyền hoặc không thu hồi được, ngắt toàn bộ ngay. Khi không vào được Admin, tạm chặn các đường MCP bên ngoài ở proxy theo quy trình sự cố. Quay lui bằng pipeline về bản tốt đã xác minh. Giữ dữ liệu và nhật ký để đối chiếu. Trước khi phục hồi bản sao lưu, cô lập đường MCP. Sau phục hồi, vô hiệu hóa phiên cũ và tắt MCP trước khi mở lưu lượng. Chỉ gỡ chặn khi đã kiểm tra lại quyền và thử thu hồi thành công.

Tham chiếu chuẩn [Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http), [ủy quyền](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) và [công cụ](https://modelcontextprotocol.io/specification/2026-07-28/server/tools).

## Android Agent 0.7.0 · Morphe

### Tiếng Việt

- **Tổng quan** tách trạng thái điều khiển trên máy với phiên Dashboard. **Kết nối** cho phép chọn ADB Wireless, bật tự nối lại và chọn chất lượng ảnh tự động hoặc chu kỳ cũ. Bật Gỡ lỗi không dây nếu Android đã tắt. Khi mất mạng, đợi ảnh mới rồi kiểm tra điện thoại trước khi gửi lệnh tiếp. Tắt phiên để dừng tự nối lại. Vào **Thêm** để mở Network Inspector, Thông báo hoặc Cài đặt.
- **Ghi thao tác → Bắt đầu ghi** cần Trợ năng và thông báo. Kéo bộ đếm để dịch thanh nổi. Tạm dừng, tiếp tục, dừng để xem hoặc hủy có xác nhận. Ghi tối đa 200 bước chạm, cuộn dọc và chờ. Trợ năng ước lượng vị trí từ phần tử nên có thể bỏ sót thao tác. Kịch bản bỏ qua ảnh, bàn phím, mật khẩu và chữ nhập. Kiểm tra trước khi dùng.
- **Tự động hóa** giữ bản nháp trong bộ nhớ khi xoay máy hoặc chuyển mục. Lưu trước khi thoát tiến trình. Giữ và kéo một bước hoặc mở bước để chuyển lên, xuống, sửa tọa độ, thời gian và ID phần tử. Nếu phần tử không khả dụng, bước có điều kiện sẽ được bỏ qua. **Thử bước này** chạy một lần sau xác nhận. Lặp từ 1 đến 100000 lần hoặc nhập `forever`. Khi bật hỏi lại lúc lỗi, dùng thông báo để bỏ qua bước hoặc dừng. Sau 60 giây không trả lời, kịch bản dừng. JSON cũ vẫn mở được.
- **Dashboard → Thiết bị Android** cần quyền xem, quyền `android.write`, xác thực gần đây và phiên điều khiển của thiết bị. Mở thiết bị, bật ghi. Một nguồn điều khiển giữ khóa. Chỉ lệnh chạm, vuốt, quay lại, trang chủ và gần đây đã thành công mới tạo bước. Kết quả chưa rõ sẽ tạm dừng ghi. Xem lại, xóa bước thừa rồi lưu thành kịch bản Admin đang tắt. Giới hạn 60 bước, mỗi lần chờ tối đa 10 giây, tổng chờ tối đa 30 giây. Dừng hoặc mất kết nối giữ các bước đã xác nhận trong màn hình đang mở. Lưu trước khi rời trang.
- **Video** mặc định tắt. Bật trước khi ghi trên máy hoặc mở thông báo ghi Dashboard trên điện thoại để thêm video. Chọn nội dung chia sẻ rồi xác nhận trong Android cho từng phiên. Có thể từ chối và chỉ ghi thao tác. Video có thể chứa tin nhắn và chữ nhập. Tạm dừng đồng thời hai luồng. Hủy xóa video của phiên. Mất quyền quay, gần hết chỗ hoặc ngắt phiên từ xa sẽ kết thúc quay. Tệp ngắn hoặc bị gián đoạn có thể không phát được. Trong **Tự động hóa → Video trên máy**, xem lại, chạm mốc bước, xuất MP4 không âm thanh bằng trình chọn tệp hoặc xác nhận xóa. Agent không tự gửi video lên Dashboard.

### English

Open **Overview** to check ADB and Dashboard separately. **Connection** offers automatic image quality, a manual interval and bounded reconnection. Re-enable Wireless debugging if Android turns it off. After a disconnect wait for a new frame and verify uncertain actions on the phone. Switching off the session cancels reconnect. **More** opens Network Inspector, Notifications and Settings.

Choose **Record actions** and enable Accessibility and notifications. Drag the floating timer to move it. Pause, resume, stop to review or confirm discard. Accessibility estimates taps and vertical scrolls and may miss events. The draft excludes typed content, passwords, keyboards and screenshots. The local limit is 200 steps including delays.

Use **Automation** to drag or move steps up or down, edit coordinates, adjust timing or set a required element ID. Missing elements skip conditional steps. Confirm a single-step test before running it. Choose 1 to 100000 repeats or `forever`. With ask on error enabled, skip or stop in the notification. No reply for 60 seconds stops execution. Existing JSON scripts still work. Save in-memory drafts before closing the app.

**Dashboard** recording requires read and write access, recent authentication and an exclusive control session. Confirmed taps, swipes, Back, Home and Recents are eligible. Unknown outcomes pause recording. Review and remove steps before saving a disabled Admin script. Allow at most 60 steps and 30 seconds of delays, with 10 seconds per delay. Save before leaving the device view.

**Video** starts off. Enable it locally or use the phone notification during Dashboard recording. Choose what to share in Android for each session. Declining still allows script-only recording. Video may include private text. Pause affects both streams. Discard removes the clip. Revocation, low storage and remote disconnect end capture. Incomplete clips may be unusable. Under **Automation → Local videos** preview a clip, seek to actions and export a silent MP4 or confirm deletion. Video stays on the phone until manually exported.

## v0.6.20 — đăng nhập OAuth2 qua trình duyệt / external-browser authorization

**Tiếng Việt.** Postman → Thao tác khác → Token OAuth2 → Yêu cầu. Chọn **Authorization Code + PKCE (S256)** và **Public client (không secret)** cho ứng dụng native đã đăng ký. Nhập Token URL HTTPS, URL đăng nhập HTTPS, Client ID và Scope do provider cung cấp. Đăng ký chính xác redirect URI **com.ismd5.agent:/oauth2/callback** trong cấu hình OAuth của provider; không dùng callback của Postman PC. Provider phải cho phép private-use URI scheme này. Các trường dùng được {{variable}} của môi trường đang chọn. Basic/body authentication vẫn có cho client thử nghiệm do người dùng cấu hình; không có secret nhúng trong APK.

Nhấn **Lấy token** để lưu hồ sơ mã hóa rồi mở trình duyệt hệ thống. Đăng nhập/chấp thuận ở provider; callback hợp lệ đưa về màn hình Token và đổi authorization code qua HTTPS một lần. Không hiện hoặc lưu code/verifier vào hồ sơ, clipboard, Bundle hoặc Intent nội bộ. State/verifier ngẫu nhiên 256-bit, S256 bắt buộc; callback phải đúng URI và state, không fragment/tham số lặp. Tham số OAuth chuẩn trong URL đăng nhập không được ghi đè; query tùy chọn như audience/prompt do người dùng nhập vẫn được giữ. Token receipt ràng buộc cả URL đăng nhập; sửa cấu hình làm mất lựa chọn token cũ.

Phiên trình duyệt tối đa 10 phút; quay về màn hình chỉ để chờ hoặc nhấn **Hủy yêu cầu**. Đóng/tạo lại Activity, xoay màn hình, đổi cấu hình hoặc ứng dụng bị Android kết thúc sẽ hủy phiên, cần bắt đầu lại. Không tự thử lại sau callback lặp, lỗi mạng, từ chối quyền hoặc mất tiến trình; callback không có phiên phù hợp bị từ chối, không gửi token request. Lỗi provider chỉ hiển thị mã đã lọc, không hiển thị error_description. Trình duyệt có thể còn mở sau Hủy; callback đến muộn bị bỏ qua.

Tab **Token → Dùng token** tiếp tục xác nhận cập nhật một biến môi trường và chọn OAuth2/Bearer trong request đang soạn. Token/refresh token nhận được giữ trong hồ sơ mã hóa. Muốn refresh, đổi grant sang Refresh Token, giữ/nhập refresh token và nhấn Lấy token; không có refresh tự động. Profile PKCE cũ đã lưu có thể tải lại token còn hạn mà không mở trình duyệt.

**English.** Choose Authorization Code + PKCE (S256), public client, HTTPS token/authorization endpoints, client ID and scope. Register the exact native redirect URI **com.ismd5.agent:/oauth2/callback** with your provider. Get token saves the encrypted profile and opens the system browser; successful login returns to a single HTTPS exchange and the existing Token/Use token confirmation. State and verifier are random per attempt, S256 only, memory-only and never exported. Existing provider URL query options are retained, but reserved OAuth parameters cannot be supplied twice. Cancel, 10-minute expiry, Activity recreation or process death discard the attempt. Restart explicitly; no background recovery or automatic replay/refresh. The encrypted receipt binds both endpoints and the current client configuration.

Limitations: provider must support this custom redirect; there is no claimed HTTPS App Link for arbitrary providers, discovery, OIDC identity/id_token verification, device flow, automatic refresh or browser-session logout. This is an OAuth access-token helper, not an OpenID Connect sign-in identity assertion. The custom scheme can be registered by other apps; PKCE protects redemption of an intercepted code, but cannot guarantee callback delivery. Real provider/phone acceptance remains separate from HTTPS fixtures and native rendering. Do not claim full Postman parity.

Standards: [RFC8252](https://www.rfc-editor.org/rfc/rfc8252), [RFC7636](https://www.rfc-editor.org/rfc/rfc7636).

## v0.6.19 — OAuth2 token grants

Postman → Thao tác khác → Token OAuth2. Môi trường đang chọn được lưu trước khi mở. Ba tab Yêu cầu / Token / Hồ sơ. Cấu hình HTTPS Token URL, grant Client Credentials hoặc Refresh Token, Client ID/Secret, kiểu xác thực client (Basic / body / public client không secret chỉ dành refresh) và Scope. Các trường có thể dùng {{variable}} từ môi trường đang chọn. Đây là công cụ API thử nghiệm với credentials do người dùng cấu hình; không nhúng client secret vào APK hoặc tự nhận ứng dụng native là confidential client.

**Lấy token** là thao tác chủ động, lưu hồ sơ mã hóa trước khi gửi rồi giữ token nhận được trong hồ sơ mã hóa Android Keystore. Mặc định tên hồ sơ OAuth2; đổi tên trong Hồ sơ để tạo hồ sơ khác. Thao tác khác có Lưu/Tải/Xóa; không export credentials/token ra clipboard. Không tự gửi khi mở/tải hồ sơ. Chỉ nhận phản hồi JSON HTTP200 có token_type Bearer, access token hợp lệ, expires_in không âm nếu có; hiển thị hạn dùng và Scope, không in raw access/refresh token hoặc lỗi error_description trên màn hình OAuth2. Access token vẫn có thể được người dùng xem/sửa trong JSON biến môi trường Postman sau khi áp dụng.

Nếu server trả refresh token mới, thay refresh token cũ trong hồ sơ khi lưu kết quả; nếu không trả token mới thì giữ refresh token đã dùng. Sau lỗi mạng/hủy/Android hủy Activity, server có thể đã xử lý yêu cầu hoặc xoay refresh token; không tự retry. Provider có thể yêu cầu cấp quyền lại khi kết quả không xác định. Yêu cầu giới hạn 45 giây; tác vụ ngắn có thể hoàn tất khi Activity xuống nền, không có vòng refresh nền; hủy khi Activity bị destroy. Hủy yêu cầu ngăn kết quả muộn áp dụng vào UI/kho.

**Dùng token** xác nhận ghi access token vào biến của môi trường đã chọn (mặc định access_token); chỉ cập nhật một khóa trên bản môi trường mới đọc, giữ các khóa khác, không đưa refresh token vào môi trường. Khi trở về Postman, tự chọn OAuth2/Bearer và credential {{access_token}} (hoặc tên biến đã chọn), cập nhật phần biến trong editor, giữ phần request đang soạn. Token hết hạn không được áp dụng; không có expires_in thì hiển thị hạn dùng chưa biết. Sửa endpoint/client/scope/auth/grant làm mất lựa chọn token cũ, token receipt phải khớp cấu hình đã lấy trước khi dùng lại.

Chỉ HTTPS, xác minh TLS mặc định, không follow redirect hoặc retry request tự động. Basic xác thực client URL-encode riêng Client ID/Secret trước khi Base64 theo RFC6749. Profile/token lưu riêng, tối đa 50 hồ sơ và dùng giới hạn kho mã hóa hiện có. Token không đồng bộ Admin. Chưa có browser authorization-code/PKCE, device flow, auto refresh, revocation, discovery, mTLS/private_key_jwt, DPoP/MAC token hoặc phục hồi request đang chạy sau process death. Không tuyên bố đầy đủ OAuth2/Postman PC.

Tham chiếu giao thức: [RFC6749 §2.3.1, §4.4, §5–6](https://www.rfc-editor.org/rfc/rfc6749), [RFC9700](https://www.rfc-editor.org/rfc/rfc9700). Nghiệm thu provider OAuth thật/điện thoại là bước riêng, không thay bằng fixture.

## v0.6.17 — WebSocket

Postman → Thao tác khác → WebSocket. Môi trường đang chọn trong Postman được lưu trước khi mở, URL/headers có thể dùng {{variable}}. Ba tab Kết nối / Tin nhắn / Sự kiện; kết nối thành công tự mở tab Tin nhắn. Nhập ws:// hoặc wss://, bấm Kết nối, chọn Văn bản hoặc Nhị phân (Base64), nhập tin nhắn và Gửi. Hiển thị handshake HTTP, trạng thái, thời gian và sự kiện gửi/nhận. Không tự kết nối hoặc gửi lại tin khi mở màn hình.

Thao tác khác trong tab Kết nối có Lưu/Tải/Xóa profile kết nối trong kho Android Keystore riêng (tối đa 50 profile), không trộn vào HTTP Collection Runner. Chỉ lưu tên, URL và headers, không lưu tin nhắn hoặc lịch sử vào ổ đĩa. Sao chép sự kiện có xác nhận; mỗi bản ghi hiển thị tối đa 12.000 ký tự, tối đa 100 sự kiện/65.536 ký tự. Tin nhắn gửi/nhận hỗ trợ đến 64 KiB; dữ liệu nhận lớn hơn bị ngắt sau khi thư viện giải mã, không phải một giới hạn buffer mạng cứng trước khi nhận frame. Hàng đợi gửi riêng được kiểm tra ở 256 KiB, không có tự động replay. Sự kiện gửi nghĩa là thư viện đã nhận vào hàng đợi, không xác nhận server đã nhận.

Ngắt kết nối hủy socket ngay; Back hoặc đưa màn hình xuống nền cũng hủy, không chạy WebSocket nền và không bảo đảm graceful close handshake khi người dùng ngắt. Server đóng bình thường được phản hồi close frame. TLS dùng xác minh mặc định của Android/OkHttp, không tùy chọn bỏ qua chứng chỉ; redirect handshake bị từ chối để tránh chuyển headers sang host khác. Sec-WebSocket-Protocol được phép khai báo, các header handshake do thư viện quản lý bị chặn. Không tự chia sẻ cookie phiên HTTP.

Đây là WebSocket chuẩn RFC6455, chưa phải client giao thức Socket.IO, GraphQL subscriptions, gRPC hoặc OAuth2 code/PKCE. Chưa import/export WebSocket profile hoặc lưu/khôi phục bản nháp qua Android process death. Nghiệm thu điện thoại thật/provider vẫn là bước riêng.

## v0.6.16 — không gian làm việc API

- Footer: Postman → Tự động hóa → Cài đặt ở ba vị trí cuối; đường dẫn cập nhật vẫn mở đúng Cài đặt.
- Nhập tên và URL/method, dùng tab Tham số / Headers / Nội dung / Xác thực / Kiểm thử / Cài đặt. Nội dung JSON chấp nhận object hoặc array. Các trường Params/Headers vẫn nhập bằng JSON; chưa có trình sửa key/value từng hàng.
- Trong tab Cài đặt, đặt Tên môi trường và JSON biến, bấm Lưu môi trường để tạo/lưu; chọn tên trong danh sách để đổi môi trường. Dữ liệu mã hóa bằng Android Keystore, không đồng bộ server. Biến thiếu báo lỗi trước khi gửi.
- Gửi và Lưu ở ngoài; Thao tác khác chứa tải request đã chọn, chạy collection, lịch sử, nhập/xuất và xóa. Lưu request mới cập nhật ngay danh sách. Bản nháp hợp lệ giữ trong bộ nhớ khi chuyển Postman ↔ Tự động hóa; chưa phục hồi sau khi Android hủy Activity/process.
- Phản hồi chia Nội dung / Headers / Kiểm thử; thanh kết quả hiển thị HTTP, ms và byte nội dung đã giải mã (không phải tổng dung lượng truyền trên mạng). JSON tự định dạng, Sao chép nội dung phản hồi cần xác nhận clipboard.
- Sửa lỗi ICU/Android regex: escape cả dấu mở và dấu đóng của mẫu {{variable}}.
- Chưa tương đương toàn bộ Postman PC; các giới hạn giao thức/OAuth2/script bên dưới tiếp tục áp dụng. Kiểm thử render JVM không thay nghiệm thu điện thoại thật.

# Android Agent v0.6.14 — Postman, kịch bản và Recorder

## Navigation (Morphe)
Footer có 6 mục: Kết nối, Network Inspector, Thông báo, **Postman**, **Tự động hóa**, **Cài đặt**. Hai mục sau thay thế đường dẫn Công cụ trong Cài đặt, có thể chuyển qua lại ngay trên footer và giữ giao diện sáng/tối/màu chủ đạo.

## Postman trên điện thoại
- HTTP: GET/HEAD/OPTIONS/POST/PUT/PATCH/DELETE, URL và Query Params JSON (có thể lặp query đã có sẵn trong URL), headers, body raw, JSON, form-urlencoded, multipart text/file, GraphQL (query và variables).
- Android Storage Access Framework chọn file, quyền đọc URI được lưu theo hệ thống. Tệp tối đa 10 MiB để tránh thiếu RAM. Không hỗ trợ upload tệp nếu app không còn quyền truy cập URI.
- Auth: Basic, Bearer Token, **OAuth2 access token nhập thủ công hoặc lấy bằng trợ giúp token từ v0.6.19**, API Key dạng header/query; đăng nhập trình duyệt PKCE S256 từ v0.6.20; chưa có refresh tự động.
- Variables trong môi trường `{{base_url}}`; tùy chọn redirect, cookie phiên được OkHttp giữ trong bộ nhớ. Không bỏ kiểm tra TLS hoặc certificate Android. App có thể gửi HTTP plain text — chỉ dùng với API đáng tin.
- Response status, thời gian, headers và body giới hạn 512 KiB; assertions status / substring / JSONPath đơn giản; trích một giá trị JSONPath vào biến môi trường, mã hóa trong Android Keystore.
- Lưu tối đa 50 request, lịch sử status/thời gian (không lưu response body hoặc mật khẩu); chạy toàn Collection **chỉ sau khi xác nhận** vì POST/PATCH/DELETE có thể thay đổi dữ liệu.
- Import/export định dạng riêng của Agent và định dạng **Postman Collection v2.1** (subset: HTTP request, raw JSON, form fields, GraphQL, header và Basic/Bearer/API Key). Postman collection v2.1 phức tạp có script/pre-request hoặc auth inherited chưa hỗ trợ đầy đủ; kiểm tra lại request sau import.
- Clipboard có thể làm lộ token khi xuất Collection; có hộp xác nhận.

**Không tuyên bố tương đương hoàn toàn Postman PC**: chưa có OAuth2 discovery/OIDC/device flow, gRPC, test JavaScript sandbox, Mock Server, Monitor, OpenAPI Sync hay proxy intercept/certificate override. Đây là phiên bản mở rộng có giới hạn rõ ràng.

## Tự động hóa trực quan và ghi mẫu
- Kịch bản cục bộ dùng JSON như v0.6.13 nhưng có **form thêm bước**: tap, swipe, wait, tapText, waitText, nhập văn bản, OCR, Back/Home/Recent, launchApp và gọi API đã lưu; nút hoàn tác.
- **Ghi thao tác mẫu:** bật Android Accessibility của Agent. Chọn Tự động hóa → **Bắt đầu ghi** → thao tác trên app khác → quay lại từ notification → **Dừng ghi**. Agent thu click/scroll có bounds và khoảng chờ, tạo kịch bản JSON để người dùng xem/sửa/lưu. Không tự chạy ngay sau ghi.
- Sự kiện `TYPE_VIEW_CLICKED`, `TYPE_VIEW_SCROLLED` là **semantic accessibility events**, không phải raw touch stream: vuốt tự do, chạm trên Canvas/game, nhập bàn phím và một số ứng dụng có thể không ghi đầy đủ. Kết quả tọa độ phụ thuộc layout/kích thước màn hình và cần thử trước khi chạy lặp.
- Recorder không lấy text, screenshot, mật khẩu, cây UI, token; bỏ qua event của chính Android Agent, không tự đồng bộ lên Admin. Giới hạn 200 bước để tránh lưu thiếu kiểm soát. Khi bắt đầu recorder, yêu cầu khóa local; workflow Admin hoặc local đang chạy sẽ từ chối ghi. Khi dừng/hủy hoặc dịch vụ Accessibility bị tắt thì nhả khóa.
- Hiển thị notification ongoing khi đang ghi. Người dùng chủ động dừng hoặc bỏ bản ghi. Không có hidden/background recording.
- Hai workflow Admin/local tiếp tục dùng **AutomationGate**, chỉ một loại thao tác tại thời điểm bất kỳ. Không dùng record để bỏ qua cơ chế cấp quyền Android.

## Kiểm thử và phát hành
- Unit tests: import/export Postman, JSONPath/response, HTTP variables/API Key/form, recorder lock, regression các chức năng hiện có.
- Gradle: `./gradlew :app:testDebugUnitTest :app:lintDebug :app:assembleDebug` trên VPS2. CI: Fast + Android Agent, không Full CI khi chưa yêu cầu.
- Nghiệm thu trên điện thoại thật: responsive 320/390, sáu mục footer, record click/scroll/stop, không ghi input nhạy cảm, chạy script từ bản ghi, API file upload và Collection Runner; chưa thử thật thì phải báo rõ.
- Phiên bản: v0.6.14, versionCode 21, signer Android Agent cũ và pipeline phát hành trên VPS2 khi CI đạt.

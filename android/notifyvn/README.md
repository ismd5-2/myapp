# NotifyVN — Android Notification Reader

Ứng dụng Android Native độc lập cho gói `com.ismd5.notifyvn`. Phiên bản 0.1.24 (code 25).

## Chống đọc lặp 0.1.24

- Bộ lọc chạy trước khi lưu lịch sử và xếp hàng đọc. Ứng dụng đối chiếu hồ sơ Android, ứng dụng gửi, kênh, cuộc trò chuyện, tiêu đề và nội dung gốc đã chuẩn hóa khoảng trắng. Hai tin có cùng câu đọc vẫn được phân biệt nếu nội dung gốc hoặc thời điểm gửi trong dữ liệu tin nhắn khác nhau.
- Mặc định, nội dung từ 80 ký tự hoặc tin có thời điểm gửi riêng được kiểm tra trong 60 giây, kể cả khi Android đổi mã thông báo. Tin ngắn thiếu thời điểm gửi dùng 30 giây nếu giữ nguyên mã và 2 giây nếu đổi mã. Cấu hình `dedupeSeconds` đã ký có thể điều chỉnh mốc 30 và 60 giây. Tin trùng không kéo dài khoảng chặn.
- Bộ lọc giữ tối đa 200 mục gồm mã băm và mốc thời gian trong bộ nhớ tiến trình, dùng chung khi Android tạo lại dịch vụ. Bộ lọc vẫn hoạt động khi tắt Lịch sử. Khởi động lại toàn bộ tiến trình sẽ xóa bộ nhớ này. Hai tin giống hệt nhau, thiếu dữ liệu phân biệt và đến quá gần nhau vẫn có thể bị gộp.
- Khi thử trên điện thoại, kiểm tra cả lịch sử lẫn số lần phát âm thanh. Thử đăng lại tin sau 1 giây và tin dài sau 42 giây với một thông báo khác xen giữa. Sau đó gửi hai tin ngắn giống nhau có thời điểm gửi riêng và kiểm tra cả hai đều được đọc.

## Dịch vụ đọc 0.1.23

- Trang chủ hiển thị riêng quyền và kết nối nhận tin, trạng thái giọng đọc và số tin chờ (không tính câu đang phát). **Chờ tai nghe**, **Đang gọi điện** và **Giờ yên lặng** giải thích vì sao không đọc. **Nghe thử** thay thế hàng chờ. **Khởi động lại** tạo lại bộ đọc, bỏ qua câu đang phát, giữ tin đang chờ và yêu cầu kết nối lại nếu đã cấp quyền mà dịch vụ đang ngắt.
- Chạm **Nhật ký** để xem hoặc xóa 24 sự kiện gần nhất. Mỗi sự kiện chỉ lưu mốc thời gian và mã sự kiện trong bộ nhớ riêng của ứng dụng. **Lịch sử** là tùy chọn riêng, có thể lưu nội dung tin đã xếp hàng.
- Tự khởi tạo lại khi bộ đọc không sẵn sàng sau 12 giây hoặc quá thời hạn từng câu (15–190 giây tùy độ dài và tốc độ). Thử lại sau 1, 4 và 12 giây. Khi hết lượt, bỏ tin còn chờ để tránh phát muộn. Tin mới hoặc thao tác khởi động lại sẽ thử mở bộ đọc lần nữa. Chỉ phát lại một lần nếu yêu cầu bị từ chối ngay. Không phát lại câu đã bắt đầu hoặc không xác định được đã phát hay chưa.
- Khi mất quyền ưu tiên âm thanh, rớt thiết bị trong chế độ chỉ tai nghe hoặc khi nhận tín hiệu cuộc gọi, ứng dụng dừng đọc và xóa hàng chờ. Android 12 trở lên hỗ trợ sự kiện đổi chế độ âm thanh. Máy cũ dựa vào quyền ưu tiên âm thanh và kiểm tra trước mỗi câu. Không có quyền mới.
- Khi dịch vụ ngắt, thử kết nối lại tối đa 4 lần nếu còn quyền. Mở lại ứng dụng để kiểm tra sau khi đổi quyền. Android có thể chặn chạy nền hoặc buộc dừng toàn bộ tiến trình. Ứng dụng không thể tự phục hồi bên trong tiến trình đã bị dừng.
- Cài đè 0.1.22 cần bản ký cùng chứng chỉ. Giữ nguyên package, cấu hình, khóa ghép nối và địa chỉ cập nhật. Không dùng APK ký tạm để nâng cấp máy đang dùng.

### Kiểm tra trên điện thoại

1. Kiểm tra tên NotifyVN, giao diện sáng, tối, màu tùy chọn, cấp quyền đọc, nghe thử và gửi tin từ ứng dụng được phép.
2. Khóa màn hình, gửi nhiều tin. Thử cuộc gọi và ngắt tai nghe giữa câu. Xác nhận không phát lại nội dung cũ khi kết nối lại. Gửi tin mới sau khi kết thúc cuộc gọi.
3. Tắt quyền nhận thông báo rồi cấp lại. So sánh trạng thái tại Trang chủ với Nhật ký. Kiểm tra bộ đọc bị dừng, luồng tin máy chủ, tín hiệu nền và giờ yên lặng. Theo dõi qua đêm trên máy đích.
4. Chạy `gradle :app:testDebugUnitTest :app:assembleDebug` từ thư mục này để kiểm tra lại logic và giao diện.


## QuangIT

1. NotifyVN 0.1.22 (code 23) dùng chứng chỉ mới. Nếu đang dùng bản ký cũ, hãy xuất cài đặt và bảo đảm có thể cấp lại khóa QuangIT trước khi gỡ bản cũ. Gỡ ứng dụng sẽ xóa dữ liệu trên máy. Cài mới, nhập lại cài đặt và ghép lại QuangIT. Cấp quyền đọc thông báo, bật đọc tự động và kết nối tai nghe nếu đang dùng chế độ chỉ đọc qua tai nghe.
2. Trên QuangIT từ 1.115.0, vào **API key và tích hợp** và tạo một khóa riêng cho điện thoại. Chỉ chọn `notifyvn.read`. Trong NotifyVN mở **Cài đặt → Thông báo từ máy chủ → Kết nối máy chủ**, nhập địa chỉ gốc HTTPS của chính máy chủ và khóa. Khóa được mã hóa bằng Android Keystore và gắn với địa chỉ đã nhập. Chờ trạng thái **Đã kết nối**.
3. Để một hệ thống gửi tin cho bạn, tạo khóa thứ hai chỉ có `notifyvn.send`. Giữ khóa trong biến môi trường trên máy gửi. Đổi mã sự kiện cho mỗi tin mới. Ví dụ khi `QUANGIT_ORIGIN` chứa URL gốc không có dấu gạch chéo cuối, chạy lệnh sau trên máy gửi.

```sh
curl --fail-with-body "$QUANGIT_ORIGIN/api/core/v1/notifyvn" \
  -H "X-API-Key: $QUANGIT_SEND_KEY" -H "Content-Type: application/json" \
  --data '{"eventId":"backup-20261215-01","title":"Sao lưu","message":"Đã sao lưu xong."}'
```

4. Với AI hỗ trợ OAuth PKCE S256, làm theo [hướng dẫn MCP](../../docs/MCP_SERVER.md). Đăng ký công cụ **Gửi thông báo cho tôi qua NotifyVN**, phạm vi `mcp.notifyvn.send`, duyệt **Cho phép gửi** rồi gọi `notifyvn_send` với cùng cấu trúc JSON. Không đưa khóa đọc điện thoại vào mô hình AI.
5. Khi nhận đúng tin, so sánh nội dung trong hộp thư với lời đọc. Tắt đọc nội dung để chỉ nghe thông báo chung. Có thể **Kết nối lại** sau khi sửa quyền. Khi đổi điện thoại, chọn **Ngắt kết nối và xóa khóa trên máy** rồi thu hồi khóa ở QuangIT. Thu hồi ứng dụng AI riêng trong MCP Server.

Chỉ gửi văn bản một dòng. Trường `eventId` gồm 1–80 chữ cái ASCII, số, dấu chấm, gạch ngang hoặc gạch dưới. Giới hạn `title` 80 và `message` 350 ký tự. Không gửi bí mật. API và MCP không cho chọn người nhận. Mã sự kiện chống trùng theo tài khoản và từng khóa hoặc ứng dụng. Cùng mã khác nội dung trả 409 qua REST. Phản hồi có ID xác nhận tin được lưu, không xác nhận điện thoại đã phát âm thanh. Tin được lưu trực tiếp cho chủ tài khoản và không chuyển tới email hoặc Web Push.

Kênh `GET /api/core/v1/notifyvn/events` dùng SSE qua HTTPS, tối đa 5 kết nối trên mỗi tài khoản ở mỗi tiến trình. Giữ X-API-Key, tắt bộ đệm phản hồi và cache nếu dùng proxy. Ứng dụng nhận tin hệ thống và tiện ích hiển thị được cho chủ khóa cùng tin API/MCP. Bỏ qua tin tài khoản, bảo mật, phê duyệt đăng nhập và các mẫu xác thực đã biết. Kết nối lần đầu bỏ qua tin cũ. Sau khi đã lưu mốc, ứng dụng lấy tiếp các tin còn trong hộp thư mà tài khoản vẫn được phép xem. Android có thể trì hoãn kết nối nền. Tin bị lọc bởi giờ yên lặng, tai nghe hoặc từ khóa sẽ không được phát lại. Thiết bị không tự đánh dấu đã đọc trên web.

### Đồng bộ sau khi mất mạng

Cập nhật máy chủ lên 1.147.0 trước, kiểm tra chỉ mục Notification theo user, createdAt, _id và giữ nguyên header `Last-Event-ID` qua proxy cho cả `events` và `snapshot`, rồi cài mới NotifyVN 0.1.22. Khi ghép mới, ứng dụng gửi `init` để bắt đầu từ thời gian máy chủ. Khi nâng cấp thiết bị đã ghép mà chưa có mốc, lần đầu gửi `recent` để áp dụng cửa sổ cũ (20 tin trong 5 phút). Nếu máy chủ cũ chưa hỗ trợ, ứng dụng tiếp tục dùng cửa sổ này. Không thể khôi phục đầy đủ giai đoạn trước khi có mốc. Ngắt và xóa khóa hoặc đổi kết nối sẽ xóa mốc.

Từ lần sau, SSE và FCM dùng chung mốc `createdAtMs:objectId` theo thứ tự tăng dần. Máy chủ gửi tối đa 20 bản ghi mỗi trang, kể cả khi một số tin bị ẩn vì có nội dung nhạy cảm. SSE tự gửi trang kế tiếp. Với FCM, ứng dụng gọi tiếp khi `more=true`. Tin thử Firebase không thay đổi mốc hộp thư. Ứng dụng chờ khi hàng đợi đọc QuangIT đầy. Mốc được lưu khi tin được xếp vào hàng đợi hoặc bị loại theo cài đặt. Nếu Android dừng ứng dụng giữa lúc đọc, âm thanh chưa phát xong có thể bị mất.

Để nghiệm thu, chờ kết nối thành công, tắt mạng 10 phút, gửi 45 tin đánh số có eventId khác nhau, rồi bật mạng. Kiểm tra lịch sử theo thứ tự và âm thanh, ngắt mạng lần nữa trong khi nhận bù. Lặp lại khi bật Firebase, thử đổi kết nối và thu hồi quyền đọc. Kiểm tra riêng giờ yên lặng, bộ lọc và tin thử.

### Nhận tin nền tùy chọn bằng Firebase

Trong **Cài đặt → QuangIT**, bật **Nhận tín hiệu nền qua Firebase** sau khi quản trị viên [cấu hình và bật FCM](../../DEPLOYMENT.md). Dùng một khóa riêng cho mỗi điện thoại. Nếu vừa bật ở máy chủ, chọn **Kết nối lại** hoặc chờ lần kết nối SSE kế tiếp. Cần dịch vụ Google Play. Không cần cài từ CH Play hoặc tạo tài khoản Firebase trên từng điện thoại.

Ứng dụng lấy cấu hình Android công khai sau khi xác thực. Khóa dịch vụ ở máy chủ. Google nhận token định tuyến và tín hiệu đồng bộ, không có tiêu đề hoặc nội dung tin trong gói FCM. Khi có tín hiệu, một tác vụ Android dùng HTTPS để lấy dữ liệu. Hệ điều hành có thể trì hoãn tín hiệu nền hoặc tác vụ. Hai kênh dùng chung bộ lọc và 200 mã tin đã xử lý gần đây cho từng kết nối. Tắt FCM vẫn giữ SSE. Nếu ngắt khi ngoại tuyến, hãy thu hồi khóa đọc trên web để chắc chắn hủy đăng ký.

Trong quản trị, chọn **Gửi thử** ở thiết bị đã đăng ký. Kiểm tra trạng thái đồng bộ và lịch sử đọc trên điện thoại. Kiểm tra kết nối chỉ thử quyền gửi ở Google. Nhật ký gửi thành công chưa xác nhận đã phát âm thanh. Chế độ yên lặng, quyền đọc và bộ lọc vẫn áp dụng. Tin thử có hiệu lực tối đa 5 phút, không vào hộp thư hoặc luồng SSE.

## Cấu hình mặc định
- Bật đọc tự động.
- Cho phép `com.zing.zalo`, `com.facebook.katana`, `com.facebook.orca`.
- Ưu tiên giọng nữ tiếng Việt, tốc độ 1.0x.
- Chỉ đọc khi Android báo có âm thanh ngoài (tai nghe dây, USB, Bluetooth).
- Giao diện thay đổi các lựa chọn và lưu trong SharedPreferences.

## Cách hoạt động
`NotificationListenerService` → lọc ứng dụng, nhóm, OTP và nội dung ẩn → tạo câu tiếng Việt → kiểm tra trùng theo tin gốc → lưu lịch sử nếu đã bật → xếp hàng đọc bằng Android TextToSpeech.

Ứng dụng dùng INTERNET để kiểm tra cập nhật và nhận thông báo QuangIT khi bạn chủ động kết nối. Nội dung thông báo của các app trên máy không được gửi về QuangIT.

## Cài và sử dụng
1. Cài APK.
2. Mở NotifyVN, bấm **Mở cài đặt cấp quyền** và cho phép đọc thông báo.
3. Cài dữ liệu giọng đọc tiếng Việt trong TTS của máy nếu cần.
4. Kết nối tai nghe rồi chọn **Nghe thử giọng đọc**.
5. Cho người quen nhắn Zalo / Messenger hoặc tương tác Facebook để kiểm thử.

## Build trên VPS2
```sh
cd /opt/ismd5/src/notifyvn-reader
ANDROID_HOME=/opt/android-sdk gradle --no-daemon :app:assembleDebug
```

## Giới hạn của v0.1
- Chỉ đọc văn bản Android cung cấp trong notification, không truy cập tin nhắn đã bị ẩn và không đọc ngược lịch sử.
- TTS Android không có API chung đảm bảo giới tính của giọng; chương trình ưu tiên giọng được đặt tên nữ, nếu không có sẽ dùng giọng tiếng Việt mặc định.
- Android không phân biệt chắc chắn loa Bluetooth và tai nghe A2DP; Bluetooth có thể là loa hoặc hệ thống âm thanh ô tô. Muốn bảo vệ tối đa, chỉ dùng tai nghe dây/USB.
- Android quyết định định tuyến TTS, có thể chuyển loa nếu rớt kết nối giữa lúc đọc; ứng dụng dừng phát khi nhận sự kiện ngắt thiết bị.
- Dịch Anh-Việt mới có các mẫu sự kiện Facebook thông dụng; dịch câu tự do chưa có.
- Chưa kiểm thử trực tiếp trên điện thoại Zalo/Facebook thực tế, cần nghiệm thu bằng thiết bị.


## Phiên bản 0.1.1
- Có thể chọn thêm/bỏ các ứng dụng có biểu tượng khởi chạy trên điện thoại, ngoài Zalo/Facebook/Messenger.
- Tùy chọn đọc tên người gửi, đọc nội dung, cao độ, âm lượng, khoảng thời gian yên lặng.
- Giữ mặc định bật đọc, 3 app, giọng nữ ưu tiên, tốc độ 1x và chỉ đọc khi tai nghe kết nối.
- Chỉ Việt hóa các mẫu thông báo thường gặp; thông báo tiếng nước ngoài bất kỳ chưa được dịch tự động.
- Debug APK: ký bằng khóa debug để thử nghiệm, chưa phải bản release cho Play Store.


## v0.1.2 — Giọng đọc, mẫu theo ứng dụng và cài đặt pin
- Chọn giọng tiếng Việt từ danh sách Android TTS, tùy nguồn giọng đã cài trong máy. Danh sách báo giọng ngoại tuyến/cần mạng. "Ưu tiên nữ" là lựa chọn dự phòng khi chưa chọn giọng cụ thể.
- Chọn ứng dụng hiển thị icon gốc, tên, package và công tắc; mục mỗi app có nút "Tùy chỉnh nội dung đọc".
- Mẫu đọc mỗi app với biến {{seeder}} / {{sender}}, {{name_application}}, {{title_notification}}, {{nội dung}} / {{content}}; hỗ trợ xem trước, chèn biến, lưu và khôi phục mặc định. Zalo và ChatGPT có mẫu mặc định riêng. Khi tắt đọc nội dung, trình xử lý không đưa nội dung tin nhắn vào mẫu.
- Chạy nền và tối ưu pin: hiển thị trạng thái miễn tối ưu hóa pin (Android), nút mở danh sách tối ưu pin và nút mở App Info để cấu hình pin không hạn chế. Người dùng phải tự cấp phép; miễn tối ưu pin không đảm bảo ngăn mọi cơ chế tắt ứng dụng từ hãng sản xuất.
- Cài đặt được lưu trong SharedPreferences trên điện thoại, không gửi nội dung lên server.
- Test: MessageFormatterTest + NotificationTemplatesTest. Chưa có thiết bị ADB kết nối VPS2 nên chưa có nghiệm thu phần cứng.

## v0.1.3 — Giao diện 2 tab
- Header trạng thái và footer Trang chủ / Cài đặt.
- Bộ chọn phạm vi Đọc toàn bộ ứng dụng / Đọc các ứng dụng được chọn.
- Chế độ toàn bộ vẫn loại trừ chính ứng dụng đọc; không bỏ qua lớp lọc nội dung nhạy cảm.
- Danh sách app chỉ hiển thị trong chế độ Đọc các ứng dụng được chọn.
- Nút bánh răng nhỏ mở mẫu đọc của từng ứng dụng.

## v0.1.4 — Xem thử giọng & hướng dẫn tải dữ liệu offline
- Mỗi giọng tiếng Việt có nút phát thử độc lập, không thay đổi lựa chọn đã lưu.
- Phân biệt Ngoại tuyến, Cần Internet, Cần cài dữ liệu theo các thuộc tính của Android TTS.
- Mở trình cài dữ liệu giọng từ TTS engine (có phương án dự phòng mở Android TTS Settings).
- Sau khi người dùng quay lại, khởi tạo lại engine TTS và kiểm đếm giọng tiếng Việt offline.
- Không giả định một giọng chỉ có máy chủ sẽ tải về offline được. Khả năng này phụ thuộc nhà cung cấp.
- Nghe thử vẫn tuân theo điều kiện tai nghe trong thiết lập âm thanh.

## v0.1.5 — Kênh tự cập nhật (không cần gỡ ứng dụng)
- Cài đặt > Cập nhật ứng dụng: tùy chọn tự kiểm tra, tự tải, URL HTTPS nguồn JSON; chọn Kiểm tra ngay, Tải APK, Cài bản đã tải.
- Khi mở ứng dụng, kiểm tra nếu đã qua khoảng 6 giờ từ lần kiểm tra trước. JobScheduler kiểm tra định kỳ 6 giờ/lần khi có mạng, thời gian thực tế do Android quyết định.
- Tải APK có giới hạn kích thước; yêu cầu HTTPS, cùng host với metadata, không theo chuyển hướng. Kiểm tra SHA-256, package name, versionCode tăng và chứng chỉ ký APK trùng bản đang cài.
- Không gọi cài đặt từ nền. Khi có APK mới tải xong sẽ thông báo và mở ứng dụng để người dùng xác nhận cài qua hệ thống Android. Tùy thiết bị phải cấp quyền "Cài ứng dụng không rõ nguồn gốc" cho NotifyVN.
- Các cài đặt SharedPreferences vẫn được giữ khi nâng cấp in-place với cùng package và signer.
- Nguồn chuẩn: https://test.quangit.pro/api/updates/notifyvn/latest.json
  Schema JSON: schemaVersion, packageName, versionCode, versionName, apkUrl, sha256, sizeBytes, notes.
  Dữ liệu phiên bản/URL APK của riêng NotifyVN là endpoint công khai để điện thoại tải mà không phải đăng nhập Build Center.
  Danh sách file khác và trang quản lý vẫn cần tài khoản Build Center.
- Lưu ý: debug signing key của VPS2 phải giữ nguyên để các bản sau có thể cập nhật đè.
- Tự tải không phải tự cài không cần sự đồng ý; lịch nền có thể bị Android trì hoãn.
- Trên VPS2 không có điện thoại gắn ADB nên bước xác nhận cài trên điện thoại thật cần nghiệm thu.

## v0.1.6 — Danh sách loại trừ, lọc thông báo, lịch sử, ưu tiên âm thanh
- Chế độ đọc toàn bộ: có danh sách ứng dụng loại trừ, bật/tắt blacklist theo từng package, giữ chế độ whitelist trước đó khi đổi qua lại.
- Mọi chế độ: lọc cụm từ trong title/text/bigText/subText/textLines trước khi định dạng, ghi lịch sử và đọc. So khớp không phân biệt chữ hoa/chữ thường, dấu tiếng Việt. Mặc định loại trừ cụm "đang hiện trên các ứng dụng khác" và "đang hiển thị trên các ứng dụng khác". Có thể chỉnh/xóa các từ khóa trong Trang chủ.
- Footer Lịch sử: công tắc bật/tắt (mặc định tắt), lưu tối đa 100 bản văn đã qua xử lý trên máy, không gửi server, có nút nghe lại tuân theo thiết bị phát, xóa toàn bộ có xác nhận. Tắt ghi không xóa lịch sử cũ.
- Cài đặt > Thiết bị phát: công tắc bật/tắt xin quyền ưu tiên âm thanh AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK (mặc định bật), trả quyền khi hoàn tất hoặc dừng TTS. Android và ứng dụng phát ngoài quyết định có giảm âm hay không; không ghi cứng thay đổi âm lượng hệ thống.
- Không thêm mới quyền Android, package com.ismd5.notifyvn và chứng chỉ APK giữ nguyên để nâng cấp đè.
- Kiểm thử tĩnh/đơn vị: NotificationFiltersTest, NotificationScopeTest, MessageFormatterTest, NotificationTemplatesTest, Android Lint, assembleDebug. Kiểm thử âm thanh đa ứng dụng trên điện thoại thật vẫn đang chờ nghiệm thu.


## v0.1.8 — Fix crash lúc khởi động Android
- Từ crash log thực tế (com.ismd5.notifyvn, 23/10/2026): SecurityException android.permission.ACCESS_NETWORK_STATE required for jobs with a connectivity constraint, tại UpdateManager.schedule gọi từ MainActivity.onCreate.
- Khai báo quyền ACCESS_NETWORK_STATE cho JobScheduler có network constraint; đây là quyền normal, không hiện hộp thoại xin quyền.
- Chặn ngoại lệ khi Android từ chối việc lên lịch từ cả khởi động và màn Cài đặt; ghi chẩn đoán cục bộ, cho phép cập nhật thủ công.
- Bổ sung unit test kiểm tra manifest có quyền quan trọng, cùng bài kiểm tra khởi động Activity (Robolectric).
- Phiên bản 0.1.8 (code 9), cùng package com.ismd5.notifyvn và cùng signer để cài đè không mất dữ liệu.


## v0.1.9 — Thanh Lưu / Hủy cố định cho danh sách loại trừ
- Màn chọn ứng dụng loại trừ dùng footer Lưu và Hủy đặt ngoài vùng cuộn, hiển thị khi có nhiều app trên màn hình nhỏ.
- Có ô tìm kiếm app, số ứng dụng đang chọn, ứng dụng đã loại trừ được đưa lên đầu.
- Thay đổi công tắc được giữ tạm trong bộ nhớ. Hủy/Back/đóng ngoài hộp thoại không ghi dữ liệu; Lưu một lần toàn bộ danh sách exclusions vào SharedPreferences.
- Khi Lưu, Trang chủ hiển thị ngay danh sách và số lượng mới; giữ nguyên package, signer và toàn bộ cài đặt từ bản trước.


## v0.1.10 — Signed Hot Update không cần cài APK
- Gói JSON ECDSA P-256/SHA-256 từ VPS2, xác thực theo khóa công khai trong APK.
- Chỉ cho phép cập nhật dedupeSeconds (15–60 giây) và notice (120 ký tự). Không tải mã hoặc thay đổi quyền Android.
- Kiểm tra theo JobScheduler (~6 giờ), khi mở app, thủ công và khôi phục cấu hình trước.
- Không ghi đè cài đặt cá nhân hoặc lịch sử.

## v0.1.11 — Tải APK trong nền, thông báo trong ứng dụng
- Snackbar có Cập nhật / Hoãn khi có bản mới, Cài đặt / Hoãn sau khi APK tải và xác minh.
- Hoãn tối đa 24 giờ; hỏi lại khi mở app lần kế tiếp hoặc hết thời hạn hoãn.
- Foreground dataSync service tải APK có tiến trình %, có thông báo Android khi ứng dụng chuyển nền.
- Khi phiên bản mới khởi động sau nâng cấp, xóa APK cache và tệp tải dở; giữ thiết lập/lịch sử.
- Hot Update có JobScheduler riêng, không phụ thuộc nút tắt tự kiểm tra APK.

## v0.1.13 — UI lời đọc theo app và giao diện tùy chỉnh
- Chế độ Đọc toàn bộ hiển thị danh sách mẫu lời đọc theo package (Zalo, Facebook, Messenger, app đã có mẫu), kèm trình tìm ứng dụng khác. Mẫu đọc áp dụng y hệt trong hai chế độ; không thay đổi filter hoặc quyền NotificationListenerService.
- Cài đặt > Giao diện: sáng, tối, theo hệ thống, 6 màu có sẵn và mã HEX #RRGGBB tùy chỉnh. Lưu riêng lựa chọn giao diện, giữ nguyên sau khởi động lại.
- Nền, header, card, footer, chữ, icon và thông báo cập nhật trong ứng dụng thích ứng với dark theme và màu nhấn; header thấp xuống nhẹ và icon Cài đặt hiện đại.
- Ẩn toàn bộ phần Hot Update khỏi giao diện, các lịch chạy nền và xử lý gói cấu hình ký số vẫn hoạt động.
- Rút gọn ghi chú trùng lặp, không thay đổi các thiết lập âm thanh, quyền riêng tư và cập nhật APK.

## v0.1.14 — Tìm kiếm ứng dụng và mở quyền trực tiếp
- Chung bộ tìm kiếm tên gói/tên hiển thị (hỗ trợ không dấu) cho chọn ứng dụng, loại trừ, và chỉnh mẫu đọc. Kết quả được dựng lại, không để lại dòng phân cách rỗng; chiều cao hộp thoại co theo số kết quả và có thông báo khi không tìm thấy.
- Mở chi tiết cấp quyền NotificationListener cho riêng NotifyVN trên Android 11+, fallback danh sách cấp quyền khi ROM không hỗ trợ.
- Mở yêu cầu loại trừ tối ưu hóa pin theo đúng package NotifyVN, không cần cuộn danh sách; fallback trang thông tin ứng dụng trên OEM không hỗ trợ. Người dùng vẫn xác nhận cấp quyền.
- Bỏ nút mở thông tin ứng dụng dư thừa trong màn hình Cài đặt, giữ nguyên dữ liệu/thông báo/cấu hình.

## v0.1.15 — Morphe stable UI
- Port giao diện Morphe từ nhánh thử nghiệm feat/android-morphe-preview-20261023 lên nguồn NotifyVN v0.1.14; giữ nguyên quản lý quyền, tải APK, NotificationListener/TTS và cơ chế lọc.
- Nền gradient, thẻ bo tròn, trạng thái pill, navigation 3 mục dạng viên thuốc và icon vector; dark/light/system với màu nhấn tùy chỉnh.
- Giữ sửa lỗi v0.1.14: tìm kiếm tiếng Việt không dấu, lọc gọn ba hộp thoại chọn ứng dụng, trang cấp quyền NotificationListener và tối ưu hóa pin trực tiếp.
- Phân phối code16 để có thể cài đè cả v0.1.14 ổn định và v0.1.14 Morphe preview, không xóa dữ liệu.

## v0.1.16 — Quản lý từng từ khóa không đọc
- Trang chủ → Lọc thông báo nhiễu hiển thị từng từ khóa thành một hàng dạng bảng, Sửa/Xóa riêng cho mỗi hàng, có xác nhận trước khi xóa.
- Có nút Thêm từ khóa với ô nhập một dòng. Chặn từ khóa rỗng, quá 180 ký tự, trùng nhau (không phân biệt dấu/chữ hoa) hoặc chứa dấu phân cách; giới hạn 100 từ khóa.
- Giữ danh sách đã lưu từ các bản trước; thao tác lưu cập nhật ngay bộ lọc và hàng đợi TTS. Không thay đổi cơ chế kiểm tra cập nhật.
- Giao diện giữ thẻ Morphe và dark theme, các nút thao tác có mô tả trợ năng.

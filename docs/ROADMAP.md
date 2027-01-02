## [Nghiệm thu Trung tâm phòng thủ · 1.217.0](ADMIN_SYSTEM_USER_GUIDE.md#23-trung-tâm-phòng-thủ)

Sau triển khai, đối chiếu tiến trình, mốc đồng bộ và trạng thái Cloudflare trên các máy phục vụ. Thử tra IP có địa chỉ gần giống nhau và lọc theo mức độ với quyền chỉ đọc. So sánh số liệu trong cùng cửa sổ thời gian. Dùng môi trường thử riêng để kiểm tra thao tác thay đổi chính sách.

## [Kiểm tra hộp thoại cập nhật · 1.216.3](PRODUCTION_UPDATE.md)

Trong lần triển khai kế tiếp, theo dõi tiến trình bằng tài khoản Admin trên điện thoại và giữ một bản nháp ở phiên người dùng thường. Kiểm tra Admin vẫn dùng được trang sau khi kết nối lại và người dùng tiếp tục nhập đúng vị trí khi hộp thoại tự đóng.

## [Theo dõi Proxy & VPN · 1.216.2](OUTBOUND_PROXY_VPN.md)

Sau cập nhật, đối chiếu số hồ sơ đang bật với các tiến trình `vpn-worker`, IP đầu ra và lần bắt tay WireGuard. So sánh RAM bằng cùng công cụ trong các khoảng tải tương đương. Dùng môi trường thử riêng khi mô phỏng lỗi đường hầm.

## Nghiệm thu Fleet · 1.216.1

Kiểm tra mất đầu dò một và hai vòng với Nginx tách biệt, phục hồi, sai SHA, hết hạn mẫu, lỗi backend và trạng thái rút node. Sau triển khai đối chiếu SHA của Fleet và ứng dụng, nhật ký watcher và trạng thái truy cập công khai.

## [Nghiệm thu gateway VPN dùng chung · 1.216.0](OUTBOUND_PROXY_VPN.md)

Trên VPS thử có hỗ trợ WireGuard, chạy đồng thời WireGuard và OpenVPN với hồ sơ được phép sử dụng. Đối chiếu IP từng tuyến, thử mất bắt tay, tắt một hồ sơ và khởi động lại toàn bộ gateway. Kiểm tra số container sau chuyển đổi và đo RAM, CPU dưới cùng tải.

## Kiểm tra hồi quy Liên hệ · 1.215.0

Mở `/contact` bằng phiên khách và thành viên, có và không có email công khai. Kiểm tra tạo và tra cứu yêu cầu, chuyển ngôn ngữ, chỉnh bốn trường mã, xem trước an toàn và có JavaScript, quyền xuất bản, khôi phục và chuyển sang trang khác.

## [Khôi phục triển khai AWS · 1.214.0](AWS_SOURCE_RELEASE.md#automatic-source-recovery-12140)

Đối chiếu ít nhất ba lượt triển khai bình thường sau khi cài bộ giám sát. Chỉ mở lần lượt xác nhận, quay lui dịch vụ và hàng đợi sau khi kiểm tra dữ liệu, định tuyến, hạn mức và cảnh báo.

## [Nghiệm thu quản lý ngôn ngữ · 1.213.0](FRONTEND_I18N.md#quản-lý-khóa-và-dịch-tự-động-từ-12130)

Kiểm tra tên và cờ theo thị trường thực tế. Khi mở thêm ngôn ngữ, kiểm tra chi phí dịch trước khi bật, duyệt thử một nhóm qua nhiều trang và đối chiếu nội dung đã xuất bản. Trước khi xóa khóa tự tạo, kiểm tra nơi đang dùng khóa và giữ bản sao bản dịch.
## [Android Agent P0 đến P1.4 · 1.213.0](ANDROID_AGENT_POSTMAN_RECORDER.md)

Đã triển khai giao diện Morphe, ảnh thích ứng, ghi độc quyền từ hai nguồn, chỉnh sửa bước và video tùy chọn. Nghiệm thu thiết bị còn cần Samsung Android 16 dùng ADB Wireless. Đo trung vị và p95 trong 100 thao tác cho mỗi điều kiện mạng, kiểm tra 10 lần ngắt kết nối, tạm dừng, thu hồi MediaProjection, bộ nhớ đầy và xuất MP4. Đối chiếu APK do VPS2 ký trước khi xác nhận OTA.

## [Nghiệm thu cửa hàng · 1.212.0](COMMERCE_M3.md)

Trên bản phát hành, kiểm tra quyền xem ảnh bản nháp, sửa mã bị trùng, lọc và mở lại liên kết chi tiết, tăng giảm số lượng và thanh toán. Thử hủy thao tác xóa, khôi phục sản phẩm rồi bật bán lại. Xác nhận danh mục có sản phẩm vẫn được bảo vệ. Kiểm tra thêm bàn phím và thanh điều hướng dưới trên điện thoại thật.

## Kiểm tra hồi quy đăng nhập · 1.211.1

Từ phiên khách, mở `/support/tickets` và đăng nhập bằng tài khoản thường hoặc quản trị viên đã xác minh. Kiểm tra cả liên kết có tham số và phần sau dấu `#`, phiên đã đăng nhập, 2FA, duyệt thiết bị và đích ngoài website. Giữ thứ tự xác minh email, đổi mật khẩu bắt buộc rồi mới về trang đích.

## [Muse và Messenger Fanpage · 1.210.0](FACEBOOK_MESSENGER.md#hộp-thư-fanpage-cho-muse)

- **P0 · Q01–Q04.** Nghiệm thu T01–T05 bằng một Trang thử và một ứng dụng Muse được phép. Xác minh webhook, OAuth, chạy nền, số mã và nội dung thực đọc được khi yêu cầu 5, 15, 25 tin, dấu đã xem và nháp có duyệt. Đã có luồng thử phía máy chủ và phần lấy N tin của Q06A, Q09A.
- **P1 · Q05–Q12.** Đã có xử lý sự kiện, đồng bộ bù, bộ lọc Admin và MCP, bảo vệ lệnh gửi và duyệt ảnh. Nghiệm thu T06–T17, T20–T29 trên Trang thử. Đối chiếu số tin, dấu đọc, echo nhân viên và biên nhận với Business Suite. Thử mất kết nối, chuyển người, dừng riêng Trang và gửi chữ, ảnh có duyệt.
- **P2 · Q13–Q14.** Đã có quyền riêng cho FAQ khớp chính xác và báo đang nhập. Giữ tắt đến khi P1 đạt và Muse cho phép. Nghiệm thu T18–T19 với nguồn hết hạn, thiếu quyền, tắt tự gửi và lỗi đang soạn. Các tùy chọn trích dẫn, đánh dấu đã xem trên Meta, album và chuỗi chữ kèm ảnh cần xét riêng.

## [Nghiệm thu Sức khỏe hệ thống · 1.208.0](ADMIN_SYSTEM_USER_GUIDE.md#22-sức-khỏe-hệ-thống)

Đối chiếu số đo và thời gian trên hai mẫu liên tiếp. Mở chi tiết khôi phục, tìm lỗi theo ID yêu cầu, thử mất kết nối rồi kết nối lại và rời trang trong khi đang tải. Kiểm tra tài khoản chỉ đọc không thể thực hiện thao tác SMTP. Lịch sử tài nguyên dài hạn và dự báo dung lượng nằm ngoài phiên xem này.

## [Nghiệm thu tải mã theo tab](LARGE_FILES.md)

Đo dung lượng và thời gian tải lần đầu trên mạng di động. Khi đổi tab nhanh, kiểm tra tab vừa rời không ghi đè nội dung, người chỉ đọc nhận đúng quyền và lần mở lại dùng được mã của cùng phiên bản. Đo riêng lần tải đầu và khi trình duyệt đã có bộ nhớ đệm.

## [Nghiệm thu tự động thêm tuyến · 1.207.0](OUTBOUND_PROXY_VPN.md)

Trên máy thử, mở Định tuyến rồi cài tiện ích có quyền mạng. Kiểm tra mỗi mã có một dòng, đặt quy tắc, gỡ và cài lại. Thử dịch vụ mới ở worker khi chưa có quy tắc, xác nhận tìm được sau khi khởi động lại. Chọn VPN thử, kiểm tra IP đích nhận và chặn gửi khi ngắt tuyến nghiêm ngặt. Kiểm tra riêng Graph API và Webhook với Fanpage thử được phép.

## [Nghiệm thu Admin → GitHub · 1.206.0](GITHUB_APP_MANAGEMENT.md#duyệt-repository)

Sau cập nhật, đối chiếu repository, nhánh, SHA, số lần thử và trạng thái PR với GitHub. Kiểm tra tài khoản chỉ đọc không có thao tác ghi. Xác minh việc từ chối lần thử cũ bằng fixture, tránh hủy lượt kiểm tra đang chạy trên production.

## [Tự phục hồi hộp thư MCP · 1.205.0](MCP_SERVER.md#tự-phục-hồi-hộp-thư)

Trên tài khoản thử từng kênh, kiểm tra gia hạn OAuth, ngắt mạng giữa xử lý và ACK, đối chiếu một phản hồi và một cặp email khi khôi phục. Xác nhận tiến trình Agent bên ngoài đã cập nhật cùng bộ lắng nghe.

## [Nghiệm thu chat riêng · 1.204.0](TELEGRAM_BOT.md#thông-báo-một-lần)

Với bot thử đã được phép, đối chiếu tin đầu, gửi trùng, thông báo tùy chỉnh và phản hồi. Thử dừng, kết nối lại rồi bật lại. Kiểm tra nhóm và tài khoản ngoài phạm vi vẫn bị cách ly.

## [Quét tệp Zalo · 1.203.1](ZALO_CLAMD.md)

Sau khi bật máy quét, kiểm tra PING và quét 10 MiB ngay trong app. Dùng từng tin riêng khác nhau để thử thoại AAC, tệp MP3 và PDF. Đối chiếu trạng thái với người nhận. Kiểm tra quá cỡ, sai định dạng và từ chối khi mất máy quét trong môi trường cô lập.

## [Tải tệp gốc qua MCP · 1.203.0](MCP_ATTACHMENTS.md)

Trên tài khoản thử có đồng thuận, đối chiếu byte tải được với mẫu thoại, video và ảnh của từng kênh. Kiểm tra quyền sau ACK, hạn dùng và số byte dọn được. Phép thử dùng CDN mô phỏng không xác nhận kết nối thực tế với nhà cung cấp.

## [Nghiệm thu tệp MCP · 1.202.0](MCP_ATTACHMENTS.md)

Kiểm thử tự động bao gồm HTTP, OAuth, hạn mức, lưu trữ, duyệt và chuyển tệp tới bộ gửi giả lập. Với tài khoản thử được phép trên từng kênh, đối chiếu mã yêu cầu và kết quả nhận ảnh 1, 5 và 10 MiB, tệp quá cỡ, sai định dạng, tệp hết hạn và thu hồi quyền. Kiểm tra máy quét tệp và sức chứa bộ nhớ, ổ đĩa của từng máy chủ.

## [Messenger Go/E2EE · 1.201.1](FACEBOOK_MESSENGER.md#chi-tiết-lỗi-go-và-e2ee)

Dùng tài khoản thử được phép, đối chiếu bước và mã lỗi mới trên thẻ với nhật ký worker cùng thời điểm. Kiểm tra lại sau khi xử lý nguyên nhân và xác nhận thẻ không còn hiển thị kết quả cũ.

## [Nghiệm thu đăng nhập Facebook · 1.201.0](FACEBOOK_MESSENGER.md#đăng-nhập-và-theo-dõi-phiên)

Với tài khoản thử được phép, kiểm tra đăng nhập, hủy và hết hạn 2FA, xác minh thiết bị qua ứng dụng chính thức, theo dõi khi dừng và cảnh báo một lần. Đối chiếu hai UID, quyền MCP, chế độ E2EE và trạng thái hộp thư trước và sau khi đổi phiên. Không ghi dữ liệu đăng nhập vào biên bản.

## [Nghiệm thu Go/E2EE · 1.200.1](FACEBOOK_MESSENGER.md#khi-messenger-thường-chạy-nhưng-goe2ee-chưa-kết-nối)

Xác nhận bằng tài khoản thử được phép dùng E2EE. Chọn Kiểm tra kết nối một lần, đối chiếu thời gian và kết quả hai kênh. Kiểm tra đạt vẫn dừng. Nếu có lỗi, chỉ ghi nhận thời gian và bước gặp lỗi trên thẻ.

## [Nghiệm thu Proxy & VPN · 1.197.0](OUTBOUND_PROXY_VPN.md)

Đối chiếu dữ liệu sau nâng cấp, xuất VPN theo giới hạn Admin, trạng thái timer và tài nguyên thực. Trên máy thử có cấu hình được phép sử dụng, kiểm tra WireGuard, OpenVPN, TMProxy và nhóm dự phòng. Ngắt một tuyến, đối chiếu ba lượt kiểm tra, thông báo, thu hồi container và tuyến nghiêm ngặt. Bật lại và xác nhận IP trước khi khôi phục tác vụ.

## [Nghiệm thu Sao lưu · 1.196.1](BACKUP_LIBRARY.md)

Trên kho thử có nhiều trang, đối chiếu số bản ghim, bản trùng và số byte chưa đo khi lọc. Kiểm tra xem trước khôi phục, thử lại sau lỗi, giữ lựa chọn khi đổi thẻ và nhận cập nhật ở phiên khác. Thử quyền chỉ đọc và trường hợp không có quyền xem thùng rác. Kiểm tra tiếng Việt và tiếng Anh ở giao diện sáng, tối trên điện thoại và máy tính.

## [Nghiệm thu AI Agent · 1.196.0](FACEBOOK_MESSENGER.md#ai-agent-qua-mcp)

Kiểm tra với tài khoản thử đã thông báo trước. Nhắn không cần lệnh mở AI, sửa hoặc thu hồi trong lúc soạn, thử ngắt bằng /ai off. Kiểm tra hạn nguồn, gửi một lần, dừng khi nhân viên tiếp nhận và đối chiếu biên nhận trên Messenger.

## [Xác nhận lỗi kết nối Messenger · 1.195.1](FACEBOOK_MESSENGER.md#khi-tài-khoản-báo-không-thể-kết-nối)

Chủ tài khoản kiểm tra một lần với hồ sơ được phép sử dụng. Đối chiếu thời điểm kiểm tra và hướng xử lý ở cả kết nối thường và Go/E2EE. Chỉ ghi nhận mã nguyên nhân khi cần hỗ trợ. Xác nhận kiểm tra đạt vẫn dừng và chỉ khởi động khi chủ tài khoản yêu cầu.

## [Nghiệm thu hội thoại Messenger · 1.195.0](FACEBOOK_MESSENGER.md)

Trên tài khoản thử được cấp phép, xác minh kết nối thường và E2EE, tên hội thoại riêng và nhóm, chọn đích trước khi gửi. Đối chiếu dữ liệu MCP khi chỉ cấp quyền hộp thư, khi thêm quyền xem tên hội thoại gần đây và sau khi thu hồi. Kiểm tra lại danh sách UID khi chuyển về chế độ giới hạn.

## [Nghiệm thu đa phương tiện và Trung tâm API · 1.194.0](CHANNEL_API.md)

Dùng bot và hội thoại thử có sự đồng ý. Kiểm tra tệp trước và sau ACK, thu hồi OAuth khi đang chờ, quyền Fanpage khi chuyển sang tài khoản cá nhân, ảnh rồi chữ đúng chủ đề Telegram và hủy xem trước API. Đối chiếu nhật ký khi nhà cung cấp chưa xác nhận. Không thử gửi trên tài khoản thật nếu chưa được phép.

## [Nghiệm thu Bí mật / Thông tin xác thực · 1.193.0](CREDENTIALS.md)

Dùng tài khoản chỉ xem và tài khoản được phép ghi trên môi trường thử. Đối chiếu số đếm sau khi lọc, thay giá trị ở phiên thứ hai và kiểm tra kết quả cũ. Với khóa thử, xác minh việc ưu tiên cấu hình so với biến môi trường, thử kết nối nhà cung cấp và hủy bản xem trước chuyển đổi. Giữ bản sao độc lập của khóa cũ khi diễn tập khôi phục.

## [Nghiệm thu công cụ Facebook · 1.192.0](FACEBOOK_MESSENGER.md)

Trên tài khoản thử được phép, kiểm tra UID, xác minh phiên, theo dõi nhóm và đọc trạng thái. Đối chiếu từng thay đổi thật trong Messenger. Thử riêng Go 2.4.3 theo nền tảng và kiểm tra tình huống phiên hết hạn, từ chối quyền và ngắt khi đang xử lý. Kiểm tra lại danh mục khi thư viện phát hành bản mới.

## [Nghiệm thu xác thực lại trong Admin · 1.191.1](ADMIN_REAUTH.md)

Trên điện thoại, thử thiết bị chưa tin cậy rồi chọn Tắt và tạo mã liên kết ở mục Người nhận của Zalo Bot. Bật lại, xác thực một lần rồi đổi tác vụ, đổi tab và tải lại trang trong 5 phút. Kiểm tra lần hỏi tiếp theo khi hết hạn và xác nhận phiên khác vẫn dùng mặc định.

## [Nghiệm thu Sự cố · 1.191.0](ADMIN_ROADMAP_COMPLETION.md#sự-cố)

Trên bản triển khai, đối chiếu hồ sơ quá hạn theo múi giờ website, thử hai người cùng nhận một hồ sơ kiểm thử và so sánh nhật ký. Kiểm tra tài khoản chỉ đọc, kết nối lại khi đang chỉnh phân công và điều hướng từ nhóm đến từng hồ sơ trên điện thoại.

## [Nghiệm thu trình soạn tin Zalo · 1.190.0](ZALO_BOT.md#soạn-và-gửi-từ-admin)

Dùng nhóm thử có sự đồng ý của thành viên để đối chiếu ảnh xoay, màu và cỡ chữ trên thiết bị nhận. Kiểm tra lịch sử khi hết hạn mức sau tin đầu, đổi quyền hoặc mất phản hồi. Trước khi quay lui, xử lý hết các yêu cầu hai tin còn trong hàng đợi.

## [Nghiệm thu cài VPS vào cụm · 1.189.0](VPS_LIFECYCLE_AUTOMATION.md)

Dùng VPS thử riêng, xác nhận fingerprint độc lập và kiểm tra cài đặt bằng khóa SSH có passphrase. Đối chiếu SHA, dữ liệu dùng chung và định tuyến qua proxy. Kiểm tra bộ đếm khi rút máy và đưa lại vào cụm.

## [Nghiệm thu triển khai Production · 1.188.0](PRODUCTION_UPDATE.md)

Trên môi trường thử, kiểm tra quyền chỉ đọc, dữ liệu quá hạn, CI sai SHA, khóa khôi phục và tình huống đổi bản đích lúc xác thực. Đối chiếu lượt đang chạy khi lọc lịch sử theo ngày của website. Kiểm tra kết nối lại, nhật ký và biên nhận trên điện thoại và máy tính. Khi phát hành, đối chiếu SHA trên main với SHA ứng dụng, health, readiness và kết quả kiểm tra dịch vụ.

## [Nghiệm thu Sửa chữa tự động · 1.187.0](REPAIR_TOOLS.md)

Kiểm tra tài khoản chỉ đọc và tài khoản được cấp quyền chỉnh chính sách. Trên cụm thử nghiệm, mở Sự cố và Sửa chữa ở hai phiên, kiểm tra xung đột, đổi máy khi xem trước và xác nhận bộ lọc vẫn giữ sau khi quét. Đối chiếu lịch Redis khi tắt tự sửa tại máy. Giữ nguyên cấu hình sản xuất khi nghiệm thu.

## [Nghiệm thu Agent nhận tệp Zalo · 1.186.0](ZALO_MCP_DIALOGUE.md#nhận-trực-tiếp-qua-mcp)

Với bot thử và người tham gia đồng ý, kiểm tra ảnh có chữ, tài liệu có dữ liệu mẫu và tin thoại AAC khi VPS không có clamd hoặc dịch vụ phiên âm. Xác nhận Agent đọc đúng nội dung, không chỉ tên tệp. Thử thu hồi quyền, từ chối tệp sai định dạng, thử lại khi Agent lỗi và kiểm tra không đọc lại được sau ACK.

## [Nghiệm thu Quản lý Database · 1.184.0](DATABASE_EXPLORER_DB6.md)

Kiểm tra bằng tài khoản được ủy quyền và tài khoản Admin. Đối chiếu các công cụ hiển thị, chuyển từ trang hai vào một collection rồi quay lại, kiểm tra tên dài trên điện thoại và thử lọc khi có cả view và collection. Dùng dữ liệu thử khi kiểm tra thao tác ghi.

## [Nghiệm thu Quản lý Redis · 1.183.0](REDIS_MANAGER.md#triển-khai-và-quay-lui)

Đối chiếu Compose và tệp khởi tạo MongoDB với bản đang chạy trước khi phát hành. Xác minh phân quyền của tài khoản chỉ đọc và kiểm tra biểu đồ sau hai mẫu. Trên môi trường thử, đối chiếu xung đột TTL, khôi phục, chặn ghi vào cache được quản lý và chạy lịch đồng thời từ hai node. Xác minh các chỉ báo triển khai trên đúng SHA trước khi cấp quyền ghi.

## [Nghiệm thu chờ tin nhóm MCP · 1.182.0](ZALO_MCP_DIALOGUE.md#chờ-tin-nhóm-bằng-long-polling)

Kiểm tra qua proxy với ứng dụng thử. Đặt 300 giây, kiểm tra qua cả hai lớp proxy, xóa để trở về 25 giây. Đặt 2 giây và yêu cầu 300 giây, đo lượt trống, sau đó kiểm tra tin đến trên node khác, khi mất tín hiệu và sau khi nối lại. Đối chiếu một lần xử lý và ACK theo mã tin, xác nhận quyền cũ vẫn dùng được rồi khôi phục cấu hình ban đầu.

## [Nghiệm thu Zalo Bot và MCP · 1.179.0](ZALO_MCP_DIALOGUE.md)

Dùng bot thử, người tham gia đồng ý và quyền tối thiểu. Thử ảnh có chữ ngẫu nhiên ở nhóm và chat riêng, đọc trước ACK, đối chiếu ảnh và chú thích ở màn hình duyệt rồi kiểm tra tại Zalo. Kiểm tra thu hồi, mất clamd, giới hạn tệp, trạng thái chưa rõ và quyền riêng của ứng dụng thứ hai trước khi mở rộng.

## [Webhook hai chiều · 1.176.0](WEBHOOKS.md)

Nghiệm thu bằng endpoint thử riêng. Xác minh chữ ký, lọc dữ liệu, từ chối mã trùng ở bên nhận, thăm dò sau lỗi và thông báo trên kênh cá nhân đã liên kết. Xác nhận mẫu JSON phù hợp với workflow trước khi dùng cho nghiệp vụ thật.

## [Nghiệm thu Telegram và MCP · 1.175.0](TELEGRAM_BOT.md)

Ưu tiên một bot thử tách OTP và addon, xác minh tin trả lời theo chủ đề, tệp với clamd, thu hồi khi đang chờ và ứng dụng nhận sự kiện. Theo dõi 24 giờ. Sau nghiệm thu mới cân nhắc thêm nút thao tác, bản tin theo lịch, sửa trạng thái CI và các quyền MCP sửa tin hoặc phản ứng.

## [Tiện ích · 1.173.1](ADDONS.md)

Khi nghiệm thu trên nhiều node, cho hai tài khoản chạy đồng thời rồi yêu cầu tắt tiện ích khi còn một lượt chưa xong. Kiểm tra trạng thái sẵn sàng trước thao tác tắt, thời điểm giải phóng khóa, số lượt từ chối vì hết chỗ và lịch sử cách ly. Đối chiếu danh mục, menu nhanh và trang đang mở sau khi đổi quyền và kết nối lại.

## [Nghiệm thu chờ tin nhóm Zalo · 1.173.0](ZALO_MCP_DIALOGUE.md)

Xác minh trên bot và Agent thử đã được cấp quyền. Kiểm tra không gọi mô hình khi rảnh, chỉ xử lý một lần sau khi nối lại, gia hạn OAuth, dừng kết nối cũ và quyền nhóm trên các máy chủ khác nhau. Đối chiếu ACK trước khi bỏ lịch kiểm tra cũ.

## [Nghiệm thu Facebook Messenger · 1.172.0](FACEBOOK_MESSENGER.md)

Thử riêng Fanpage và tài khoản cá nhân đã được phép. Xác nhận sự kiện HTTPS, quyền OAuth, mã tin, trạng thái gửi và rút đồng ý trên thiết bị. Chỉ cấp quyền gửi sau khi nghiệm thu đọc và xem trước.

## [Nghiệm thu Zalo Bot và MCP · 1.169.0](ZALO_MCP_DIALOGUE.md)

Dùng bot thử và đầu nhận do ứng dụng cung cấp để đối soát từng mốc giao, đọc, xác nhận và trả lời. Xác minh yêu cầu duyệt của Muse, giới hạn nhóm và thời hạn OAuth trước khi mở tự động. Thử riêng từng định dạng tệp với clamd.

## [Kiểm tra trang lỗi HTTP · 1.168.1](EP3_ERROR_PAGE_MANAGER.md)

Đối chiếu nội dung các tệp sẵn có sau khi nâng cấp. Thử tạo lại trang đã xuất bản trên thư mục thử, kiểm tra phản hồi Nginx khi ứng dụng dừng trong môi trường cô lập và xác nhận Dashboard hiển thị đúng khi thư mục chỉ đọc.

## [Nghiệm thu Quản lý Package · 1.168.0](PACKAGE_MANAGER.md)

Thử chu trình PR trên kho thử nghiệm có worker mới, giả lập rớt SSH, hủy quyền chủ lịch, xem log và quay lui. Kiểm tra nguồn dùng proxy bắt buộc, chế độ chỉ đọc trên Standalone và cảnh báo ở điện thoại. Chỉ bật lịch theo lựa chọn quản trị viên.

## Kiểm tra sau cập nhật Admin · 1.167.0

Đối chiếu [nhóm Cấu hình](ADMIN_GROUPED_NAVIGATION.md) trên máy tính và điện thoại với tài khoản quản trị và tài khoản chỉ có quyền đọc. Kiểm tra đường dẫn cũ, tải lại sau khi đổi múi giờ, khôi phục giá trị cũ vào biểu mẫu và kiểm tra phạm vi riêng của bảng đã tùy chỉnh.

## [Zalo Bot · 1.166.2](ZALO_BOT.md)

Kiểm tra cả sáu thẻ trên điện thoại ở 320, 384 và 390 px. So sánh chiều rộng toàn trang với màn hình sau khi ô chọn tải xong. Thử đăng ký mới, kiểm tra khi thiếu webhook, địa chỉ khác, khóa sai, lỗi mạng và HTTP 404 bằng dữ liệu thử.

## [Studio Giao diện · 1.166.0](LAYOUT_STUDIO_PRO.md#website-workspace)

Khi nghiệm thu, tìm trang bằng tiếng Việt không dấu, đổi kích thước màn hình, đóng mở hai cột bằng bàn phím và kiểm tra trạng thái bản nháp. Thử chuyển giữa sửa mã, CKEditor và chế độ trực quan, xem trước rồi quay lại. Kiểm tra riêng bố cục chung, mẫu email và trang lỗi HTTP với dữ liệu thử.

## [Zalo Bot và MCP · 1.165.0](ZALO_BOT.md)

Nghiệm thu một bot và nhóm thử có phép. Kiểm tra webhook hai chiều, biên nhận, đọc trạng thái, chặn gửi trùng, thu hồi quyền, cảnh báo hạn mức và theo dõi 24 giờ trước khi mở rộng.

## Ngôn ngữ website · 1.164.0

Khi nâng cấp, đối chiếu lựa chọn trên website với các công tắc trong [Ngôn ngữ](FRONTEND_I18N.md). Dùng khóa thử và dữ liệu riêng để kiểm tra nhập lại tệp Lara, thứ tự khóa, gỡ khóa và hạn mức. Kiểm tra một ngôn ngữ đang tắt vẫn xuất được tệp và không nhận kết quả của tác vụ cũ sau khi bật lại.

## Proxy & VPN · 1.163.0

Theo [kế hoạch P0–P3 và tiêu chí nghiệm thu](OUTBOUND_PROXY_VPN.md), đối chiếu IP thực của từng nhà cung cấp và từng loại công việc, kiểm tra dự phòng, thông báo, cài mới, nâng cấp, ngắt và khôi phục VPN. Không bật quy tắc mặc định trong khi thử một hồ sơ.

## Nghiệm thu giờ website và Thống kê · 1.162.0

Thử [lưu và tải lại thiết lập](../test/browser/site-time.browser.test.js) trên máy có múi giờ khác website. Đối chiếu mốc qua nửa đêm, ngày đổi giờ mùa hè và các cột mới trong CSV. Khi kiểm tra [Thống kê](../test/browser/analytics-attribution.test.js), so sánh máy có và thiếu mã mẫu. Xác minh tải trang và cập nhật trực tuyến không gọi IPinfo, bấm tra IP công khai mới tạo truy vấn.

## Giám sát sau phát hành · 1.161.2

Theo dõi tuổi bản sao đã xác minh, thời gian xuất MongoDB và cảnh báo mốc gia tăng hỏng. Khi diễn tập, đối soát ví với sổ giao dịch và kiểm tra lần ghi tiếp theo ở môi trường cô lập. Kiểm tra lại số lô thư trước khi cho phép gửi sau khôi phục.

## Trung tâm tác vụ · 1.161.1

Khi kiểm tra Trung tâm tác vụ, đối chiếu bộ đếm trên thanh trên cùng và trong trang với tài khoản giới hạn quyền. Thử mất kết nối, nối lại và đổi tab theo [hướng dẫn](DISTRIBUTED_REALTIME.md#trung-tâm-tác-vụ-11611).

## SSH Terminal · 1.161.0

Khi nghiệm thu trên điện thoại, mở bàn phím ở chế độ mở rộng, xoay màn hình, tìm trong đầu ra và thử ngắt kết nối. Đối chiếu khóa máy chủ qua kênh tin cậy trước khi mở phiên. [Kiểm thử giao diện](../test/browser/ssh-terminal-visual.test.js) dùng Chromium và mô phỏng phản hồi Socket.IO.

## Máy chủ và tự động hóa · 1.160.1

Khi kiểm tra sau nâng cấp, theo dõi `management:changed` và hai API `nodes`, `runs` trong Network. Trang ổn định qua nhiều nhịp heartbeat phải giữ im lặng. Kiểm tra thêm khi đổi tab, kết nối lại và khi một máy mất liên lạc trên 20 giây.

## MCP P29–P40 · 1.159.0

Đối chiếu [mẫu báo cáo](MCP_DESK.md) với nguồn thực khi có quyền. Xác minh APK trên máy có Android Build Tools, pin và RAM trên điện thoại thật, chi phí theo hóa đơn và số liệu ngân hàng tại nguồn riêng. Đánh giá kết nối trực tiếp từng nhà cung cấp sau khi có nhu cầu và quyền phù hợp.

## MCP P21–P28 · 1.158.0

Sau khi cấp quyền riêng, đối chiếu một PR và một lượt CI với GitHub, kiểm tra thu hồi trên host MCP Apps đang sử dụng và so sánh số liệu Mika cùng đặt món với nguồn. Xem [phạm vi nghiệm thu](MCP_WORKSPACE.md). Không cấp thêm quyền cho đăng ký cũ khi phát hành.

## Nhập OTP · 1.157.4

Khi thay đổi màn hình xác thực, chạy lại [kiểm thử OTP](../test/browser/ui-otp.browser.test.js). Trên điện thoại, kiểm tra thêm gợi ý tự điền của hệ điều hành và bàn phím khi đổi sang mã khôi phục. Nâng cấp riêng Banking lên 1.5.1 ở những nơi đang dùng tiện ích này.

## Hộp thoại nhập liệu · 1.157.3

Khi nâng cấp Metronic hoặc SweetAlert2, chạy lại [kiểm thử căn lề](../test/browser/ui-feedback.browser.test.js) và kiểm tra ô mật khẩu trong Hồ sơ → Bảo mật khi bàn phím điện thoại mở.

## Thông báo cập nhật qua Socket.IO · 1.157.2

Khi nghiệm thu bản mới, lọc `native-status` trong Network trên trang chính và trang standalone. Kiểm tra cả lúc đổi tab, mất kết nối và kết nối lại theo [hướng dẫn kiểm tra](PRODUCTION_UPDATE.md).

## Socket.IO · 1.157.1

Sau khi triển khai, đối chiếu băng thông, độ trễ cập nhật, truy vấn MongoDB và số bản tin Redis ở cùng mức kết nối. Kiểm tra riêng khi mở và đóng API Monitor ở máy khác trong cụm. Xem [kịch bản đo](DISTRIBUTED_REALTIME.md#socketio-11571).

## Tự cài Pusher · 1.157.0

Khi nghiệm thu một VPS mới, đối chiếu bản nguồn và gói Standalone đã ký, thử cả trường hợp DNS trễ, khởi động lại VPS, cập nhật và quay lui. Giữ nguyên cụm AWS đang dùng cấu hình riêng. Xem [Pusher](REALTIME_APPS.md).

## Hạn mức Lara · 1.156.0

Đã bổ sung số dư ước tính theo chu kỳ, trạng thái từng khóa và giờ có thể thử lại. Đối chiếu số dư với API Overview khi dùng chung tài khoản. Nếu SDK Lara hỗ trợ truy vấn hạn mức, ưu tiên số liệu và thời gian cấp lại từ nhà cung cấp.

## Lara Translate · 1.155.0

Đã bổ sung nhập nhiều cặp khóa và thử lại câu đang dịch với khóa tiếp theo khi hết hạn mức. Khi mở rộng số ngôn ngữ, kiểm tra hạn mức dùng chung và chi phí ở từng tài khoản Lara.

## Dịch tự động · 1.154.0

Đã hỗ trợ chọn chế độ từng ngôn ngữ và dịch các khóa mới. Khi triển khai thêm thị trường, theo dõi hạn mức, kiểm tra chất lượng dịch bằng người bản ngữ và rà soát chi phí trước khi bật tự xuất bản. [Hướng dẫn quản trị](FRONTEND_I18N.md).

## Đa ngôn ngữ · 1.153.0

Đã bổ sung danh mục phân trang, luồng duyệt, lịch sử, thuật ngữ và gói dịch theo module Admin. Theo dõi dung lượng kho bản dịch, tỷ lệ câu chờ duyệt và dung lượng gói khi mở thêm tab. Ưu tiên rà soát bằng người bản ngữ, màn hình RTL, mẫu thư và nội dung riêng của từng tiện ích trước khi mở thêm thị trường.

## Pusher · 1.152.0

Đối chiếu ba khoảng thời gian theo từng ứng dụng trên Admin và tài khoản. Kiểm tra menu hàng cuối trong bảng cuộn, cửa sổ hẹp và giao diện tối trước khi mở rộng nhóm dùng thử.

## Quản trị MCP · 1.150.0

Sau phát hành chung P8–P20, đối chiếu SHA, Fleet và OAuth công khai. Theo [quy trình nghiệm thu](MCP_SERVER.md), chỉ thử quyền một tài nguyên với đăng ký chỉ đọc được duyệt. Theo dõi lỗi, độ trễ và tác vụ trùng trước khi mở rộng.

## Realtime · 1.149.0

Xác minh SHA và TLS sau phát hành, thử hai ứng dụng của Admin rồi tăng dần nhóm người dùng. Theo dõi thời gian thu hồi, tài nguyên, độ trễ và khoảng trống số liệu. Cụm nhiều VPS và tính phí cần nghiệm thu riêng. [Các bước triển khai](REALTIME_APPS.md).

## Chuyển VPS · 1.148.1

Khi chuyển máy, kiểm tra mô-đun njs với Nginx thực tế, chạy lại bộ cài để xác nhận không cài trùng, sau đó xác minh HTML và JSON khi tín hiệu hết hạn. Xem [quy trình](PRODUCTION_UPDATE.md).

## Theo dõi bảo trì từ bước 1 · 1.147.1

Khi phát hành, đối chiếu bước xác minh với thời điểm tab khách và quản trị nhận thông báo. Kiểm tra trường hợp mất Socket.IO, tải lại và dừng ở bước xác minh.

## Kiểm tra cài mới NotifyVN · 1.146.2

Khi cấp VPS, kiểm tra qua tên miền thật, chạy lại bộ cài để xác nhận không nạp lại Nginx khi cấu hình đã đúng. Với proxy do bên ngoài quản lý, kiểm tra riêng thời điểm nhận khung đầu tiên và nhịp giữ kết nối.

## Theo dõi NotifyVN · 1.146.1

Sau khi cập nhật Fleet, đối chiếu thời điểm nhận dữ liệu đầu tiên trên điện thoại với log ứng dụng, kiểm tra nhịp 20 giây và kết nối lại sau 5 phút. Theo dõi riêng các lượt 499, 503 khi chuyển bản và cảnh báo chậm lúc mở luồng.

## Nghiệm thu Profile cá nhân 1.5.0

Trên điện thoại, chọn Mini hoặc Ẩn, lưu nháp rồi kiểm tra bản xem trước. Thử trong phiên trình duyệt mới, kiểm tra nút phát khi tự phát bị chặn, ẩn và mở lại khi đang nghe, đổi bài và bật tiếng video. Xác nhận bài riêng tư không xuất hiện trong bản công khai.

## Nghiệm thu Profile cá nhân 1.4.0

Sau khi cập nhật gói, kiểm tra thẻ nhạc trên điện thoại với một bài và nhiều bài. Thử chặn tự phát, phát lại, tua, chỉnh âm lượng và bật tiếng YouTube. Kiểm tra sóng nhạc và thời gian dừng khi nhạc tạm dừng.

## Kiểm tra DNS Cloudflare · 1.145.1

Trên một zone thử được phép ghi, so sánh giá trị MX, CAA và TTL trước và sau khi sửa từ điện thoại. Thử một thay đổi đồng thời trên Cloudflare Dashboard, kiểm tra cảnh báo xung đột và đối chiếu Lịch sử trước khi khôi phục bản ghi.

## Theo dõi cập nhật production · 1.145.0

Ở lần phát hành tiếp theo, giữ một bản nháp thử trên thiết bị di động và mở trang ở tab khác trong khi chuyển bản. Kiểm tra hộp thoại tự đóng, bản nháp còn nguyên và trang tải mới trở lại bình thường. Đối chiếu với thời điểm kết thúc triển khai và trạng thái bảo trì thủ công.

## Kiểm tra thông báo khách truy cập · 1.143.3

Trên điện thoại, mở bản xem thử tiếng Việt và tiếng Anh với tiêu đề dài, văn bản nhiều dòng và mẫu EJS. Kiểm tra cuộn nội dung, đóng bằng bàn phím và chạm nút khi xoay ngang. Trên môi trường thử, kiểm tra ẩn 1 hoặc 3 ngày, chỉnh nội dung và tùy chọn hiện lại cho người đã ẩn.

## Kiểm tra xác thực lại trên điện thoại · 1.143.2

Dùng tài khoản đã đăng ký Passkey trên đúng tên miền. Sau khi hết hạn xác nhận, thử Thư viện tiện ích, Quản trị và Hồ sơ. Kiểm tra chọn Passkey, hủy yêu cầu của thiết bị, chuyển sang mật khẩu, ẩn và hiện bằng biểu tượng mắt khi bàn phím mở. Xác nhận hủy hộp thoại không thực hiện thao tác.

## Kiểm tra tìm kiếm trên điện thoại · 1.143.1

Trên thiết bị có bàn phím ảo, kiểm tra thao tác cuộn đến mục cuối và chạm mở kết quả trong cả hai ô tìm kiếm. Thử lại sau khi chuyển trang và đối chiếu các lối tắt với quyền của tài khoản.

## Kiểm tra chuyển mục quản trị · 1.140.2

Trên Chrome di động, chuyển từ Người dùng qua Thiết lập và SEO rồi quay về. Kiểm tra số lượt tải `admin.js`, trạng thái thiết bị và nội dung theo quyền. Khi phiên bản thay đổi hoặc lần tải trước lỗi, kiểm tra mã được nạp lại. Đối chiếu hiệu năng với số liệu trên thiết bị nếu Chrome tự đóng.

## Theo dõi CPU sau bản 1.140.1

Đối chiếu CPU của tiến trình web và tệp đang mở khi nhàn rỗi, khi mở Tổng quan và khi sao lưu. Kiểm tra riêng chi phí đóng gói, thời gian chuyển bản, lỗi 5xx và các tiến trình kiểm thử ngoài ứng dụng. Chỉ điều chỉnh lịch và tài nguyên của tác vụ sao lưu sau khi có số đo riêng cho tác vụ này.

## Nghiệm thu Trung tâm tác vụ · 1.139.1

Đối chiếu từng bộ đếm với danh sách theo quyền, kể cả GitHub và tác vụ trực tiếp. Kiểm tra một lần chạy thất bại rồi chạy lại thành công. Kiểm tra cảnh báo chưa xác minh vẫn còn trong lịch sử và các lượt chờ khôi phục vẫn mở.

## Theo dõi sau nâng cấp Website · 1.139.0

Đối chiếu SHA, thời gian khởi động trong nhật ký và phản hồi công khai trong lần triển khai. Theo dõi lịch gửi đến hạn và kiểm tra lượt cài từ trình duyệt hỗ trợ. Khi có dữ liệu Search Console, so sánh cùng truy vấn ở hai kỳ. Xem [hướng dẫn quản trị](ADMIN_WEBSITE_UPGRADE_PLAN.md).

## Theo dõi sau giai đoạn 5

Khi Fast CI báo `New module cycle`, xác minh đường đi trên cây hợp nhất thử và sửa liên kết gây vòng. Theo dõi trường hợp hai PR riêng lẻ đều đạt nhưng tạo vòng khi cùng vào `main`. Ghi nhận báo nhầm bằng ví dụ tối thiểu trước khi điều chỉnh cách phân giải đường dẫn. Tiếp tục đánh giá thủ công các cảnh báo về kích thước và thời gian.

## Kiểm tra cấu trúc sau giai đoạn 3

[Đối chiếu P3](GD3_P3.md) hoàn tất 11 mục còn lại. Khi chuyển tệp kiểm thử, đối chiếu cả bộ chọn cục bộ và CI. Khi thay đổi gói, kiểm tra manifest, quyền sở hữu thành phần và nội dung ZIP.

## Đối chiếu sau khi tách các phần giao diện P2

Dùng [danh sách P2](GD3_P2.md) để kiểm tra lại khi thay đổi bộ nạp Admin hoặc cách điều hướng AJAX. Giữ đường dẫn đăng ký model, tác vụ, adapter và các lệnh cài đặt. Các mục P3 thuộc đợt riêng.

## Kiểm tra hiệu năng quản trị trên điện thoại · 1.138.2

Trên Chrome di động, chuyển qua Người dùng, Tác vụ, Thống kê, Sao lưu và quay lại Tổng quan. Kiểm tra bộ lọc ở cả tác vụ hệ thống và GitHub. Nếu Chrome tự đóng, đối chiếu thời điểm, phiên bản trình duyệt và nhật ký thiết bị để xác định nguyên nhân.

## Kiểm tra tiến trình triển khai trên trang Cập nhật

Dùng `admin-modularization.test.js` để kiểm tra tải lại hai tệp giao diện khi SHA thay đổi. Chạy `ui6-update-management.browser.test.js` với dữ liệu mô phỏng. Kiểm tra bước xác minh CI thất bại, lượt không đổi ứng dụng và lượt đang chờ xác minh runtime. Nhật ký phải bỏ qua bản ghi chỉ số, giữ vị trí cuộn khi đọc dòng cũ và cập nhật đúng sau khi kết nối lại. Đối chiếu SHA khi triển khai vì phiên bản lõi giữ nguyên.

## Nghiệm thu Profile cá nhân 1.3.0

Kiểm tra nhạc nền không có video, yêu cầu chạm để phát trên điện thoại và chuyển giữa nhạc với tiếng video. Xác nhận bài ẩn, bản nháp và đường dẫn sau khi ngừng công khai không phục vụ tệp cho khách. Đối chiếu phiên bản gói đã cài riêng với [hướng dẫn cập nhật](PERSONAL_PROFILE_ADDON.md).

## Kiểm tra nhật ký hệ thống khi thay đổi router Admin

Chạy `system-logs-ui.test.js` và `audit-history-mongo.test.js` để kiểm tra thứ tự tuyến, phân trang, tải tiếp sau khi kết nối lại và quyền xem nhóm lỗi. Xác nhận người có `system.read` vẫn so sánh được nhật ký và chỉ thấy mã liên kết sự cố trong nhóm lỗi khi có thêm `incidents.read`. Đối chiếu SHA sau triển khai vì phiên bản ứng dụng giữ nguyên.

## Đối chiếu trạng thái chặn URL sau khi tách mã

Khi thay đổi cơ chế phân phối, chạy bộ kiểm thử URL Blocklist. Đối chiếu trạng thái từng đích khi phiên bản cũ còn hoạt động, đổi vùng Cloudflare, thiếu bằng chứng Nginx hoặc tác vụ chờ thử lại. Kiểm tra cả trường hợp hai tên miền có đích trùng tên. Sau triển khai, đối chiếu SHA vì phiên bản ứng dụng giữ nguyên.

## Nghiệm thu điều hướng hồ sơ · 1.138.1

Sau khi lưu ảnh, kiểm tra hai trường hợp ở lại hồ sơ và mở ngay tab Bảo mật trên mạng chậm. Khi chuyển tab, xác nhận điều hướng AJAX giữ nguyên tài liệu và mở đúng nội dung. Khi ở lại, xác nhận trang tải lại để hiển thị dữ liệu mới. Đối chiếu phiên bản và SHA sau triển khai.

## Nghiệm thu dung lượng VPS · 1.138.0

Kiểm tra trên một máy, so sánh mức tải, tệp có liên kết cứng, số liệu thiếu và khả năng dừng. Xác minh cấu hình từng máy, phiên bản hai tệp hỗ trợ và SHA đang chạy. Chỉ ghi nhận chênh lệch 24 giờ và 7 ngày thực sau khi có đủ mẫu cùng phạm vi. Xem [điều kiện mở rộng](ADMIN_OPERATIONS.md#disk-insights).

## Nghiệm thu Website · 1.137.0

Đối chiếu SHA, phiên bản, health, readiness và ba đường dẫn công khai trong [kế hoạch Website](ADMIN_WEBSITE_UPGRADE_PLAN.md). Kiểm tra liên kết TWA riêng trên thiết bị Android dùng chứng chỉ phát hành. Dùng môi trường tách biệt để thử bảo trì, gửi thông báo, xung đột bản dịch và xuất bản.

## Nghiệm thu sao lưu · 1.136.0

Sau phát hành, đối chiếu SHA ứng dụng và bộ điều phối, health, readiness, nhà cung cấp và Fleet. Dùng kho R2 thử riêng để đo phân trang và đối soát dung lượng. Diễn tập khôi phục trên đích cách ly, xác nhận cảnh báo qua kênh đã cấu hình và thu đủ lịch sử trước khi đánh giá dự báo 7/30/90 ngày. [Quy trình](BACKUP_LIBRARY.md).

## Nghiệm thu điều phối phát hành · 1.135.0

Đối chiếu 12 phần trong [hướng dẫn](RELEASE_CENTER.md). Sau khi có đủ lịch sử, so sánh thời gian, cache và gián đoạn với mốc trước cập nhật. Trước khi bật từng tùy chọn, kiểm tra việc chuyển chủ điều phối, chứng thực GHCR, đồng bộ các máy, giao dịch đang hoạt động và thử quay lại trong môi trường tương đương production. Xác nhận thông báo thực nhận theo từng kênh đã cấu hình.

## Nghiệm thu thùng rác sao lưu · 1.134.0

Dùng dữ liệu thử tách biệt để kiểm tra chọn xuyên nhiều trang, hủy, xác thực mạnh và các bản đang được bảo vệ. Đối chiếu nhật ký với từng bản đã chọn. Trước khi nghiệm thu R2 thực tế, xác minh trên kho thử riêng và giữ nguyên các bản đang sử dụng.

## Nghiệm thu Deploy Production · 1.133.1

Theo dõi lần dựng đầu tiên và lần phát hành tiếp theo trên cùng máy khi chỉ đổi số phiên bản trong hai tệp npm. Đối chiếu thời gian cài dependency và xuất image, bản phát hành thực tế của App và VPS Manager, readiness, provider smoke và kết quả đồng bộ khôi phục.

## Nghiệm thu Hồ sơ và Open API · 1.133.0

Kiểm tra bốn thẻ, điều hướng bàn phím, xem trước và hủy đổi ảnh, lối tắt bảo mật, trạng thái kết nối, bốn nhóm thông báo và mục lục API. Đối chiếu ở màn hình hẹp và rộng, sáng và tối, tiếng Việt và tiếng Anh. Trên Production kiểm tra phiên bản, sức khỏe dịch vụ và trang hướng dẫn, tránh ghi dữ liệu thử vào tài khoản thật.

## Nghiệm thu Trung tâm tác vụ · 1.132.0

Đối chiếu phần trăm và trạng thái kết nối giữa trang và bảng trên thanh đầu trang. Kiểm tra khi không có tác vụ, tác vụ chưa có tổng số, tên dài và quyền giới hạn. Xác minh menu, bộ lọc và chọn nhiều bản ghi trên màn hình nhỏ, giao diện sáng và tối.

## Nghiệm thu Code Editor · 1.130.1

Sau deploy, đối chiếu SHA main, origin/main và nguồn của bản nháp trên phiên Admin thử; xác minh kết nối host mặc định không cần biến SSH khai báo rõ, đồng bộ nháp cũ và giữ file sửa, kiểm tra xung đột và bước xác minh SHA riêng. Không đẩy mã thử lên production. Quay lui theo pipeline hiện có nếu health/readiness không đạt.

## Theo dõi khả năng phục hồi sau chuyển máy

Đối chiếu hai mốc dữ liệu đã khôi phục thử với RPO. Kiểm tra lần chạy tiếp theo sau khi thay kho hoặc đổi RPO. Tiếp tục kiểm chứng việc lấy khóa từ nơi lưu giữ độc lập và thời gian dựng toàn bộ dịch vụ trên máy sạch.

## Nghiệm thu email sau phát hành

Kiểm tra email mới trên Gmail di động và Outlook ở chế độ sáng và tối. Đối chiếu dòng Thông báo với trang giám sát vận hành, thời gian UTC và mã phát hành. Kiểm tra liên kết xác thực và mã phê duyệt bằng tài khoản thử. Kiểm tra riêng lịch diễn tập khôi phục so với RPO nếu vẫn còn cảnh báo.

## Nghiệm thu giao diện quản trị QuangIT

Sau khi triển khai, kiểm tra SHA và trạng thái dịch vụ. Với tài khoản được cấp quyền, mở trực tiếp và chuyển qua lại giữa Người dùng, Website, Hệ thống và Hệ thống nâng cao. Kiểm tra danh mục theo quyền, tab đang chọn, bộ lọc, bảng rộng và hộp thoại trên điện thoại thật. Riêng SSH, Nginx và Studio cần kiểm tra với kết nối hoặc bản nháp thử riêng, tránh thay đổi cấu hình đang dùng.

## Nghiệm thu giao diện QuangIT sau phát hành

Trên điện thoại, vuốt ngang bảng người dùng, phiếu hỗ trợ và tùy chọn thông báo. Kiểm tra chữ không bị tách, trang không tràn ngang và nút hoặc công tắc ở cột cuối vẫn dùng được.

Đối chiếu SHA, kiểm tra tải CSS khi mở trực tiếp và chuyển trang. Kiểm tra logo, màu chủ đạo, nội dung Studio đã xuất bản và menu theo quyền trên bản cài thực tế. Thử bàn phím, thanh điều hướng dưới, chế độ sáng và tối trên điện thoại, nhất là khi mở biểu mẫu và chuyển từ cửa hàng sang ví.

## Nghiệm thu MCP P0–P7 · 1.127.0 · 16/12/2026

Sau phát hành, kiểm tra SHA, hai tài liệu OAuth đủ 36 phạm vi và việc chặn truy cập chưa xác thực. Trong phiên Admin được phép, xác minh đăng ký cũ, phân quyền nguồn, làm mới tuần tự, thu hồi một phiên và ngắt toàn bộ kết nối vào. Dùng dữ liệu mẫu trong Lab để kiểm tra đề nghị trùng, bản cài tiện ích thay đổi, báo cáo chạy đồng thời, dừng khi đổi quyền và hết ngân sách. Các tài khoản thử bên ngoài, phê duyệt thực thi và thông báo thật cần được cấp riêng cho môi trường định kiểm tra.

Các đợt tiếp theo chỉ cân nhắc thêm nhà cung cấp, mẫu báo cáo và thao tác mới sau khi có yêu cầu, chính sách quyền và kiểm thử riêng. Xem [hướng dẫn](MCP_SERVER.md).

## Nghiệm thu cập nhật và khôi phục · 1.126.0 · 16/12/2026

Sau phát hành, đối chiếu SHA, health, readiness, Fleet, kiểm tra nhà cung cấp và đồng bộ bộ điều phối. Khi thay điểm sao lưu, kho lưu hoặc bộ khóa, vận hành cần diễn tập lại trên đích mới cách ly theo [hướng dẫn](RECOVERY_CENTER.md). Ghi thời gian thực tế và kết quả đối soát trong biên nhận có chữ ký. Giữ trạng thái chưa xác minh khi thiếu bằng chứng từ môi trường vận hành.

## DB11 · Hiệu năng và vòng đời chỉ mục · 1.125.0 · 16/12/2026

DB11 đã bổ sung phân tích theo phạm vi quan sát, thử chỉ mục và đối chiếu trạng thái. Cần tích lũy đủ lịch sử thực tế trước khi đánh giá cả kỳ 30 ngày. DB12 mở rộng Backups tới từng collection và diễn tập phục hồi.

## Nghiệm thu Code Editor · 1.124.0 · 16/12/2026

Ba sửa lỗi L01–L03 và mười hai nâng cấp T01–T12 đã có mã và kiểm thử. Khi phát hành, đối chiếu SHA và phiên bản tại health, readiness và biên nhận triển khai. Dùng tài khoản thử được phép để kiểm tra quyền, mở lại phiên, xem khác biệt và xác nhận phạm vi PR mà không phát hành dữ liệu mẫu.

Theo dõi dung lượng bản sao, lỗi phục hồi, thời gian phân tích dự án và kết nối lại sau khi mất mạng. Ghi riêng kết quả gõ tiếng Việt trên điện thoại thật. Giữ thử nghiệm cộng tác ở hai người trên một tiến trình cho đến khi có cơ chế điều phối nhiều máy và kiểm thử thu hồi quyền tương ứng. Chỉ thử nhà cung cấp AI với đoạn mã mẫu đã được phép gửi.

## DB10 · Nhập, xuất và sao chép dữ liệu lớn · 1.122.0 · 15/12/2026

DB10 hỗ trợ nhập theo lô, xuất theo bộ lọc và sao chép chèn mới giữa hai database. Bước tiếp theo dùng lịch sử đo được của DB8 để phân tích hiệu năng và diễn tập chỉ mục trên bản sao cô lập.

## Nghiệm thu MCP Server · 1.121.0 · 16/12/2026

Đối chiếu SHA và năm phạm vi OAuth trên bản đã triển khai. Kiểm tra đăng ký cũ chỉ còn đúng công cụ đã cấp. Với tài khoản thử được phép, đối chiếu xem thử với kết quả thực, thử hạn mức, tạm dừng và xin cấp lại. Chỉ kiểm thử nhóm bằng tác vụ mẫu. Xem [quy trình](MCP_SERVER.md).

## Code Editor · 1.119.2 · 16/12/2026

Đã bổ sung kiểm thử khởi động với bản nháp lớn cho Admin và kiểm tra hạn mức riêng của tài khoản được ủy quyền. Khi thay đổi giao thức Terminal, duy trì kiểm tra đồng thời ứng dụng, trình nhận trên máy chủ và môi trường Docker.

## DB9 · Thay đổi và khôi phục theo lô · 1.119.0 · 15/12/2026

DB9 cung cấp chốt phạm vi, phê duyệt theo mã băm, mốc tiếp tục và kiểm tra quyền lại cho mỗi lô. DB10 dùng cùng luồng điều khiển để nhập, xuất và sao chép dữ liệu lớn. Duy trì giới hạn giao dịch riêng cho tệp nhỏ.

## DB8 · Phân tích cấu trúc collection · 1.118.0 · 15/12/2026

DB8 dùng mẫu theo ID, phân biệt kiểu BSON, null và trường thiếu, đối chiếu model và cung cấp gợi ý truy vấn. Đã đặt bộ thu số liệu theo giờ cho DB11. DB9 tập trung phục hồi trường và tác vụ hàng loạt có kiểm soát.

## DB7 · Thư viện truy vấn · 1.117.0 · 15/12/2026

DB7 bổ sung mẫu truy vấn, lịch sử riêng và phân trang theo khóa. DB8 sẽ phân tích kiểu BSON, trường thiếu, quan hệ model và bổ sung gợi ý từ các mẫu đã được phép đọc.

## DB6 · Quản lý bản ghi · 1.114.0 · 15/12/2026

DB6 bổ sung ba chế độ xem và sửa ô. Tiếp theo là thư viện truy vấn, bộ lọc thời gian và phân trang theo nhiều khóa ở DB7, sau đó đối chiếu cấu trúc và kiểu BSON ở DB8.

## Code Editor · 1.113.3 · 15/12/2026

Đã thống nhất cách khớp ký tự, hỗ trợ phân biệt hoa thường và hiển thị riêng số vị trí, số tệp. Chỉ mở lại ghi nhiều tệp sau khi kiểm tra xung đột, ngắt tiến trình, khôi phục và hoàn tác cả lô.

## Code Editor · 1.112.4 · 15/12/2026

Nghiệm thu tab chưa lưu, hủy thao tác, tệp bị xóa ở nguồn và gõ trong lúc chờ phản hồi. Tiếp theo là đồng nhất tìm kiếm và thay thế, bảo đảm tính toàn vẹn khi ghi nhiều tệp, sau đó khôi phục phiên và nâng cấp giao diện.

## Nghiệm thu CI/CD · 1.112.2 · 15/12/2026

Kiểm tra thao tác chạm và quay lại trường đang nhập trên thiết bị thật. Theo dõi riêng kết quả diễn tập cùng digest và giữa các digest. Chỉ xác nhận bước thứ hai khi có ảnh trước đã kiểm định và bằng chứng tương ứng.

## Nghiệm thu quyền quản trị · 1.112.1 · 14/12/2026

Đối chiếu kết quả kiểm thử với SHA của PR trước khi duyệt. Khi có lịch nâng cấp, xác nhận danh sách vai trò cần tải bản sao, quy trình tự cấp khóa của chủ tài khoản và khả năng xác thực lại của người vận hành theo [hướng dẫn nâng cấp](../DEPLOYMENT.md).

## CI/CD · 1.112.0 · 14/12/2026

Đối chiếu các ca chọn tệp, chọn tên bài, đổi SHA và nhấn đúp trong [Quản lý CI/CD](WORKFLOW_STUDIO.md). Kiểm tra trên thiết bị thật, theo dõi dung lượng máy dựng GHCR, xác nhận digest và trạng thái khôi phục trước khi dùng ảnh.

## Nghiệm thu CI/CD · 1.111.0 · 14/12/2026

Sau khi xác nhận đúng SHA trên máy chủ, kiểm tra luồng sửa nháp và xem lần chạy trên điện thoại thật. Đo số yêu cầu GitHub, kiểm tra phục hồi kết nối và diễn tập khôi phục trong môi trường riêng trước khi mở thêm quyền. Xem [quy trình](WORKFLOW_STUDIO.md).

## Nghiệm thu MCP Server · 1.110.0 · 14/12/2026

Đối chiếu SHA, health, readiness, metadata OAuth, chặn truy cập ẩn danh và quyền Admin theo [hướng dẫn MCP](MCP_SERVER.md). Thử kết nối được phê duyệt trên môi trường có tài khoản được phép. Theo dõi tỷ lệ từ chối và thời gian đọc trước khi tăng số ứng dụng. Tách quyết định phát triển MCP Client, tác vụ theo lịch, trợ lý AI và công cụ ghi có duyệt khỏi bản chỉ đọc.

## Nghiệm thu mô tả công khai · 1.109.1 · 14/12/2026

Sau triển khai, đối chiếu SHA ở health, readiness và API di động. Kiểm tra tên và mô tả trong manifest PWA, trang đăng nhập và đăng ký. Đối chiếu tiêu đề riêng, các liên kết và biểu tượng với bản trước.

## Nghiệm thu GitHub App và ISMD5 · 1.109.0 · 13/12/2026

Khi có môi trường GitHub được phép thử, kết nối một repo public và một repo private theo [hướng dẫn](ISMD5_REPOSITORY.md). Kiểm tra PR, thay đổi tên và owner, thu hồi installation, xác minh callback cũ không tác động nguồn mới. Đối chiếu job thực chạy, SHA, lần thử, quyền tải từ GHCR và dữ liệu sau khi quay lui. Chỉ phát hành theo quy trình đã phê duyệt.

## Nghiệm thu Quản lý Worker · 1.108.1 · 13/12/2026

Sau triển khai, đối chiếu SHA của ứng dụng, Core và Fleet với bản phát hành. Kiểm tra nhịp, trạng thái và số tác vụ trên từng tiến trình. Khi cần thử rút quyền, ngắt kết nối hoặc dừng tiến trình, dùng dữ liệu và dịch vụ cách ly. Chỉ cân nhắc phân trang khi cần tra cứu ngoài giới hạn 100 dòng mỗi nhóm.

## Nghiệm thu 1.106.5 · 13/12/2026

Sau phát hành, kiểm tra SHA, health, readiness và trạng thái tác nhân. Dùng tài khoản thử đã có phương thức xác minh để kiểm tra Hủy, hết hạn và đổi phiên. Đối chiếu bản ghi yêu cầu và kết quả khi thao tác bên ngoài. Nếu chỉ có bản ghi yêu cầu, kiểm tra trạng thái đích trước khi quyết định thử lại. Kiểm tra phương án đăng nhập dự phòng trước khi thu hồi thiết bị cũ. Thống nhất thời hạn lưu ba nhóm nhật ký trước khi đổi cấu hình.

## Nghiệm thu 1.106.2 · 12/12/2026

Cập nhật đồng bộ dịch vụ ứng dụng và tác nhân máy chủ để cùng đọc được phiên bản cấu hình. Đối chiếu nguồn CI, SHA của ứng dụng, lịch sử tác vụ và biên nhận thư sau triển khai. Nếu thiếu bằng chứng nguồn, kiểm tra trạng thái GitHub App và tác nhân. Giữ nguyên dữ liệu lịch sử, tránh phát lại hàng đợi thư. Không đổi repository hoặc quyền hiển thị trên Production để thử.

## Nghiệm thu 1.106.1 · 12/12/2026

Đối chiếu SHA triển khai, health, readiness và Fleet. Trên dữ liệu thử, đối chiếu danh sách dọn với biên nhận Local, xem lại collection sau khi thay đổi, thử khôi phục bản MongoDB từ thùng rác, ngắt tải và chuẩn bị lại. Nâng File Manager lên 1.4.2 trên bản cài thử, giữ dữ liệu chủ sở hữu và đối chiếu byte tải qua Fleet. Tách việc đổi nguồn CI thành đợt độc lập.

## Sự cố hàng loạt và tải file qua Fleet — 12/12/2026

Nghiệm thu trên bản phát hành đã đối chiếu SHA: thử xóa và khôi phục một sự cố kiểm thử trong Admin, rồi tải trọn vẹn file chia sẻ lớn qua HTTPS và đối chiếu số byte với Content-Length. Xem nhật ký proxy Fleet khi tải.

## Trình quản lý Cloudflare · nghiệm thu

Đối chiếu hai zone độc lập, nghiệm thu DNS, khôi phục, Nginx/HTTPS và xóa cache bằng hostname thử. Mở production theo quyền sau khi đạt các phép kiểm tra. [Điều kiện nghiệm thu](CLOUDFLARE_MANAGER.md)

## Dùng lại Lab CI của PR · nghiệm thu — 2026-12-07

Hoàn tất kiểm chứng [chính sách dùng lại Lab](CI_POLICY.md#dùng-lại-lab-ci-của-pr-sau-merge--2026-12-07) theo các tình huống:

- Lab đầy đủ trên PR cuối cùng và cây mã main trùng nhau: dùng đúng bằng chứng run ID/attempt, tiếp tục deploy mà không chạy lặp Lab.
- Cây mã khác, workflow Lab thay đổi so với first parent, hoặc bằng chứng PR thiếu/không hợp lệ: gọi Lab release cho đúng target main.
- GitHub API lỗi, lượt chạy/attempt thay đổi trong lúc xác minh, hoặc Lab main hiện hành chưa đạt: chặn dùng bằng chứng cũ và đối soát theo trạng thái thực tế.
- Giữ Main Fast CI, Assistant theo phạm vi, provenance PR, các điều kiện production và Full CI thủ công; giữ giới hạn runner cho Editor App.
- Ghi test, PR/head, SHA merge, run/attempt Lab đã dùng, Deploy, runtime SHA và health/readiness trong PR phát hành. Lượt đầu thay workflow đi qua fallback; không dùng kết quả fallback để tuyên bố đã nghiệm thu nhánh reuse.

## Trung tâm phòng thủ · Nghiệm thu URL Blocklist

Nghiệm thu đồng bộ tự động trên vhost Nginx Manager đã chuẩn bị, bằng chứng Cloudflare Security Events và tính bền vững qua deploy. Kiểm tra quyền ghi WAF, probe hostname Cloudflare proxied, đối chiếu Security Events và thử tắt/khôi phục trước khi bật lớp biên rộng hơn. Cấu hình ứng viên và điều kiện lọc log nằm trong [hướng dẫn URL Blocklist](URL_BLOCKLIST.md).

Sau phát hành, đối chiếu capability 7, revision và digest trên các node phục vụ trước khi mở RE2. Thử probe đối chứng ở từng lớp, chuyển lớp hai chiều, TTL và rollback trên hostname cách ly. Đối chiếu bố cục Tổng quan và số liệu của các nguồn với Production sau phát hành. Xác minh nguồn tổng hợp riêng cho Nginx và Cloudflare, bao gồm mức độ bao phủ của mẫu, trước khi đưa số đếm của lớp biên vào biểu đồ.

## Website Crawler · nghiệm thu Chromium

Chạy fixture Chromium có sandbox, xác minh mạng trực tiếp bị khóa, API/Socket.IO, hủy và ZIP offline. Đo mức tải song song HTTP/Chromium trên VPS đích trước khi bật cho nhóm thử nghiệm. [Phạm vi bản đầu](WEBSITE_CRAWLER.md#chromium-thử-nghiệm)

## Giám sát & sự cố — nghiệm thu

Tiêu hao ngân sách lỗi, biểu đồ công suất, lưu lịch sử kiểm tra và liên kết Trace ID giữa các màn hình thuộc phạm vi [Giám sát & sự cố](ADMIN_MONITORING_UPGRADE.md#mở-rộng-trong-cùng-đợt). Bằng chứng cần đối chiếu trên production gồm độ phủ số liệu của cụm, lịch sử MongoDB và một Trace ID thật trong Tempo.

## Nhật ký quản trị và hệ thống · Giai đoạn 2

Các hạng mục nâng cấp gồm liên kết kết quả tác vụ, ngữ cảnh nguồn phát log, nhóm lỗi, lịch sử tài nguyên, so sánh phát hành, cảnh báo quản trị, sức khỏe ghi log và giữ bằng chứng. Xem [hợp đồng nghiệp vụ và vận hành](ADMIN_JOURNALS_PHASE2.md).

## Tóm tắt thay đổi bản cập nhật — 2026-12-01

Bổ sung tóm tắt theo khoảng SHA, xem thay đổi cho 12 commit main gần đây và nội dung tương ứng trong email. Đối chiếu kiểm thử Git thật, SMTP outbox và Chromium trước khi merge; xác minh CI/Lab/Production trên đúng commit phát hành.

## Tài khoản và Open API — 2026-12-01

Triển khai đăng xuất tất cả phiên, mở rộng lịch sử cá nhân, sửa/xem thống kê API key, đổi email trực tiếp dành riêng cho admin và trang `/open-api`. Dùng MongoDB giao dịch cho email/token/phiên/audit; giữ phiên hiện tại khi admin tự đổi email. [Hướng dẫn Việt/Anh](ACCOUNT_SECURITY_OPEN_API.md) mô tả quyền, xác nhận, trạng thái và cách xử lý lỗi. Bằng chứng kiểm thử lab, CI đúng commit và production được ghi riêng trong PR phát hành.

## Core ISMD5 C0–C6 — 2026-11-30

C0 xác định đường gọi trên mã nguồn, nguồn trạng thái và fixture lab. C1 tập trung phiên đăng nhập, quyền hiệu lực và liên kết nhật ký. C2 dùng khôi phục bản sao cách ly để kiểm luồng từ xác nhận đến tác vụ và biên nhận. Xem [điểm tích hợp Core](PROJECT_STATUS.md#core-ismd5-c0c2--2026-11-30).

C3 đối chiếu cấu hình theo phiên bản, Feature Flags và việc xác minh deploy/rollback. C4 cung cấp Việc cần xử lý và thông báo trong ứng dụng cho người yêu cầu đủ quyền. Xem [phạm vi C4](PROJECT_STATUS.md#core-c4--thông-báo-và-việc-cần-xử-lý--2026-12-01). C5 chuẩn hóa luồng upload, nhập/xuất và thùng rác. C6 dùng lại Studio cho nội dung và Việt–Anh. Ghi bằng chứng Git, lab, CI và runtime riêng cho từng mốc.

Đợt cuối đối chiếu runtime sau hoàn tác, chạy lại tải tiếp và phục hồi tệp cách ly, đưa CSV cờ tính năng vào luồng xem trước, xuất theo bộ lọc và nghiệm thu xuất bản Việt–Anh bằng quyền Studio riêng.

## Metronic DataTables — phần còn lại

Đối chiếu [ma trận nguồn](UI3_TABLE_INVENTORY.md) với danh mục cấu hình và bằng chứng trên quangpro. Kiểm thử hồi quy các danh sách trong kế hoạch. Xác minh luồng nâng cấp Addon với package đã cài và chạy kiểm thử phát hành theo commit của nhánh khi có quyền đồng bộ. Mở một PR sau khi hoàn tất phạm vi chuyển đổi.

## Sửa chữa — xác minh máy chủ đích — 2026-11-30

Đối chiếu luồng đổi máy, duyệt phương án, ngắt Socket.IO và bấm Làm mới trên cụm thử nghiệm nhiều máy. Ghi nhận cùng ID lệnh, máy chạy thực tế, kết quả và lịch sử tác vụ. [Hướng dẫn Sửa chữa](REPAIR_TOOLS.md)

## Quản lý Database — nâng cấp truy vấn và chỉ mục — 2026-11-29

Đợt này bổ sung xây dựng và phân tích truy vấn BSON theo cùng tùy chọn, cùng xem trước chỉ mục nhiều trường. Các bước tiếp theo gồm cursor theo khóa, thư viện truy vấn, vòng đời index có diễn tập và đối soát, di chuyển dữ liệu theo tác vụ, cùng diễn tập phục hồi giữa máy chủ.

## Admin Dashboard — phạm vi hoàn thiện — 2026-11-23

Các thay đổi về nhóm Sự cố, hồ sơ phát hành, SEO, theo dõi tích hợp, cấu hình, quyền và Cửa hàng dùng cùng bảng mốc và hướng dẫn trong [Admin Dashboard](ADMIN_ROADMAP_COMPLETION.md). Ghi bằng chứng diễn tập, truy cập Google và production theo nguồn và phiên bản thực tế.

## Incident assignment and deadlines — 2026-11-23

The incident ownership increment covers record-level assignment, deadlines, history and workload filters. Remaining incident work includes time-limited alert muting by group, release-linked recurrence and expanded operational timeline.

## Admin Dashboard — Sự cố, Tác vụ lỗi và kiểm tra SEO — 2026-11-23

First increment covers duplicate preview/grouping/splitting, selection and bulk incident status, removal of failed jobs and technical SEO checks by URL. Remaining work includes incident ownership and alert controls, Overview and release timeline, recovery drills, bulk SEO editing and Search Console, followed by the role, integration and Commerce items in the Admin plan.

## GitHub Center and editor production apply — 2026-11-22

The current increment covers production repository browsing, issue creation, existing Update Management/CI/Deploy controls, and separated editor Apply and Push GitHub operations. The remaining roadmap includes delegated GitHub identity and review operations, extended repository/workspace commands, advanced release administration and per-module connection capability migration. See [source editor publishing](CODE_EDITOR_PUBLISH.md).

The [repository source transition](GITHUB_APP_MANAGEMENT.md#kiểm-tra-điều-kiện-chuyển-nguồn) checks Public and Private candidates. The host binds Code Editor publication and release evidence to the activated identity. Host approval binds a new repository ID to the owner, App and reviewed main commit. The host verifies the candidate's main over SSH with a dedicated read-only deploy key before requesting the read-only Actions check. The host checks separate approval and exact workflow evidence before activating a profile for a different repository ID. Restoration checks the retained profile revision against a verified transition. Release acceptance still requires verification of the Deploy workflow and runner permissions with a real GitHub App for both visibility modes.

## Source release continuity after GitHub transfer — 2026-11-21

Admin P0 is live through `issha4/myapp` and repository ID
`1414460988`. The AWS source release uses the existing pinned host and
verified `6ade7b0` through the required GitHub and Quangpro checks.
Existing source and registry rollback images retain their original provenance.

## Metronic Admin, User and Commerce UX — 2026-11-20

Admin P0 covers the desktop sidebar and the mobile drawer, grant-aware navigation, Overview, Incident Center, Configuration Center, user profiles and permissions, Logs, Backups, Update Management, and Admin Commerce. The deployment pipeline records acceptance for the exact release commit. Support and Studio share the established UI components and keep their draft, preview, publication and history lifecycle.

P1 covers the signed-in homepage and `/app`, profile and security, wallet, Corporate authentication and Support. The Shop flow provides catalog search and type filtering, product details, a reviewable cart and order receipts. Acceptance covers changed quotes, insufficient balance, wallet return, idempotent payment recovery and mobile keyboard layout. The release PR tracks exact-commit pipeline evidence and the physical-device check separately.

Performance acceptance starts with same-origin Inter for the shared web shell and cold and warm Chromium measurements. Core Web Vitals p75 and Android hardware checks need field samples and a physical device, respectively.

## Maintenance redesign & deep Auth templates — 2026-11-16

Redesign maintenance with an isolated responsive Metronic/SVG composition, manual retry and light/dark tokens. Add per-page HTML/CSS/JS template editors to Auth & maintenance Studio, server-side layout.code enforcement, native content/form slots, syntax validation and opaque scripted previews with no form/API/provider access. Draft/publication/history remain intact. See [usage and recovery](AUTH_SYSTEM_STUDIO.md). Final exact-head CI and runtime release evidence belong to the release PR; no Full CI dispatched.

## Auth & maintenance Studio — 2026-11-16

Implementation adds safe localized per-page introductions, accent and Auth layout settings to the existing draft/preview/publication lifecycle. HTTP error pages reuse their existing manager inside Studio, retaining separate ACL/publication/Nginx sync. Shared Metronic Auth/verification/CAPTCHA/maintenance styling preserves forms and protected-shell isolation. See [usage and recovery](AUTH_SYSTEM_STUDIO.md). Exact-head CI and deployed runtime evidence remain required before claiming released; no Full CI dispatched for this task.

## Management automation Q1–Q4 — implementation branch, 2026-11-15

## Full CI browser synchronization — 2026-11-16

Full CI `43752557827` on `384b60d` completed with unit 1662, e2e 2 and integration 131 PASS (56 fixture-gated SKIP), but two browser failures (122 PASS, 2 FAIL, 33 SKIP). Production browser smoke was skipped. Keep this run recorded as failed.

The Outbox/Audit regression now navigates directly through the existing System sidebar instead of starting a redundant parent AJAX navigation that can detach the Audit link. The release matrix waits for the Admin view and responsive layout/fonts to settle, retains the one-pixel overflow assertion and reports offending element geometry on failure. Both existing browser tests now run in required UI9 with matching path registration. Exact-head CI, deployed-main Full CI, production browser smoke and release evidence remain separate verification gates; no fixture SKIPs or runtime permissions were added.

The implementation branch adds final-sample incident verification, node/process recovery ownership and token fencing; atomic event delivery obligations with deduplicated jobs; independent automation workers, node heartbeats and the Servers & automation dashboard; and three opt-in rules for overdue backups, process-local Redis recovery and diagnostic-only Fleet drift. Existing combined installations remain the default. Mixed-version recovery rollout must pause old automatic writers before switching ownership.

Checkpoint lab evidence includes the real Mongo lease/delivery matrix and incident recurrence/final-sample regression. Final source acceptance is recorded on the implementation PR, separately from the planning-only Draft PR #406. Dedicated tests cover real backup verification, Redis outages, actual worker/web restart and the vi/en light/dark browser matrix. A read-only GitHub workflow collects this evidence even while the implementation PR remains Draft. Skipped/missing runs are not PASS. Merge and production release require successful exact-head tests and the existing pipeline. No Full CI was requested. See [operations and validation](ISMD5_MANAGEMENT_AUTOMATION.md).

## Full CI loader browser follow-up — 2026-11-15

Full CI [43717968176](https://github.com/isrsa/myapp/actions/runs/43717968176)
on main `2b36f82b80defe982aafd4743f41b8aee1f90b89` passed unit 1662/1662,
e2e 2/2 and integration (131 PASS, 52 existing fixture-gated SKIP, zero failures).
Browser regression reached 123 PASS, 1 FAIL and 32 existing fixture-gated SKIP.
The sole failure was the loader browser fixture rendering a body-only EJS
fragment without the shared `allowCustomAppearance` scope setup. The original
browser failures, including N3/N5/N6, Affiliate and protected-shell isolation,
passed. Both disposable MongoDB containers remained running with oom=false.
This failed run is not certification; production browser smoke did not run.

Render the real shared EJS setup before the loader fragment and supply the
protected profile context. Retain both loading modes, the three viewport sizes,
responsive layout, slow-load actions and browser-error assertions. Add this
existing browser regression to the required UI9 gate and its matching path
registry, so future template changes exercise it before merge. No runtime,
production database, trigger policy, assertion bypass or additional skip.
Targeted Node.js 22 template rendering and admission/scope checks pass. Real
Chromium on the exact PR head and a fresh production Full CI remain required.

## Full CI browser repair and protected-shell isolation — 2026-11-15

Full CI 43652655746 on c84236a8 passed 1662 unit tests, 2 e2e tests and integration
(131 PASS, 52 fixture-gated SKIP, zero failures), then exposed 16 failing browser
cases (20 failures including nested cases; 32 existing fixture-gated skips).
That run is failed evidence, never a release certification.

Align browser fixtures with current contracts: isolated Assistant database names;
protected mobile profile AJAX versus genuine cross-scope native handoff; owned
addon cleanup within one scope and context replacement across scopes; ARIA tab
selection; verified-email happy-path users; explicit delegated Studio/Trash
routes; translated incident severity; eight SLO groups including the three BFF
groups; persisted SSH preference keys; native select interaction in Crawler;
and canonical Core Docker routing with existing pagination/lifecycle assertions.
Affiliate physically clicks only after scrolling the action to the center and
verifying the center hit target, so fixed mobile navigation cannot consume the
click. Retain approval, cancellation, reauthentication and lost-response checks.

Fix a real protected-shell boundary: use the same resolved CSP scope for
navigation metadata and admission of custom appearance CSS, JavaScript and
layout blocks. Protected profile/Admin shells do not inherit public custom code.
R5 proves public custom script execution, native handoff to Admin, its removal,
and safe protected profile-to-Admin navigation without custom asset loading.

Full CI fetches only the exact pinned historical File Manager baseline commit
needed by the upgrade test; a shallow checkout no longer omits that Git object.
The disposable wallet replica uses nofile=65535 after a local WiredTiger crash
reported Too many open files; retain its existing memory limit. N3 joins the
existing required UI9 browser gate with matching scope paths and an explicit
Chromium binary. No trigger, billing tier, production database or assertion bypass.

Targeted Node.js 22/real Chromium checks pass with no added skips. Fast CI 92/92
and required-suite/production-gate/scope tests 11/11 PASS. The final combined
N5/N6 navigation check passes 2/2 with zero skips after protected-shell isolation.
The Lab follow-up loader unit renders the real shared EJS scope setup before its
body fragment and checks public/protected body classes in both loader modes and
languages (4/4 PASS). Fast CI now selects this regression for view/asset changes.
The broad local unit attempts used non-CI environments and are not PASS evidence;
exact-head Node.js 22 Lab validation remains mandatory.
Fresh exact-release GitHub Full CI remains required before claiming certification;
local checks do not replace required PR/main/deploy gates.

## Full CI clean-fixture follow-up — 2026-11-15

Full CI on main 1831f1fd exposed a clean-checkout retention assertion: the only
backup is correctly preserved by the newest-backup rule. Seed a recent witness
and assert both old-backup deletion and newest-backup preservation. Database
Health cleanup now retains the original error and always disconnects, including
after a lost fixture connection; its test has an explicit deadline.
Give the disposable integration MongoDB 1536 MiB headroom and a 128 MiB oplog,
and retain container state/OOM flags plus bounded logs before removal. The hosted
runner type, production MongoDB and runtime behavior are unchanged. Include Database
Health in the existing exact-head Admin operations CI gate, with matching path scope.
Local Node.js 22 Admin/Database Health checks with a clean backup root: 2/2 PASS,
no failures or skips. Replica startup and transaction-abort probe PASS. Fast CI 11/11
and required-suite/production-gate/scope checks 11/11 PASS. Injected loss of the owned
test MongoDB exits with the original MongoPoolClearedError (expected failure) in
3 seconds, instead of masking it during cleanup or retaining open connections.
Local and exact-head GitHub validation are recorded separately; cancelled runs
are not successful evidence.

## Full CI maintenance — 2026-11-15

Owner-requested Full CI exposed a standalone MongoDB fixture that could not execute
current audited transactions, plus integration expectations predating device trust,
configuration revisions, archived Cron history, unlimited full-Admin editors,
confined unverified-email sessions, the retired restore HTTP route and GridFS uploads.
Use a dedicated MongoDB replica with an actual aborted-transaction probe and explicit
cleanup. Keep the wallet replica, all release/integration/browser commands, assertions,
exit codes, artifacts and production evidence gates. Seed isolated assistant source
identity and initialize audit collections before transactional fixture writes.
Legacy audit shapes remain covered as historical records; current grouped writes are
checked through their durable audit/history references. The Food Order sample advances
from 1.12.0 to 1.12.1 and declares a 16 MiB response budget matching its request budget:
valid menus above the generic 2 MiB response default must remain readable after save.
The menu's 12 MiB document limit and stored operator quota overrides remain in force.
Core runtime behavior is unchanged; installed-addon rollout is a separate owner action.
Local validation: Fast CI 99/99 PASS; final Admin/HTTP 2/2 PASS; all initially failing
integration contracts passed their targeted reruns, including real Mongo transactions,
AD1-AD6, credentials, native migrations and large-menu/checkout regressions. The initial
complete local integration pass had 129 PASS, 2 failures subsequently corrected, and
52 optional fixture-gated skips (not PASS). Exact-head GitHub Full CI and production
results remain separate gates and are recorded in the PR/pipeline.

## Preserve early API errors through Fleet — 1.81.1, 2026-11-14

Production verification after 1.81.0 found a second transport edge case: Node.js
could reject a large unauthenticated request before reading its complete body,
and the forced upstream Connection: close caused an intermittent Nginx 502
Broken pipe. Keep the Upgrade mapping for WebSockets but omit Connection for
ordinary HTTP/1.1 upstream requests. Request streaming and application security
checks remain in place. The real Nginx/Node regression requires twenty early
JSON 401 responses for alternating 256 KiB/2 MiB bodies, plus the original
permission-denied reproduction and preserved application JSON 500 checks.
Local validation: Fast CI 1,662/1,662 PASS, no failures/skips; PHP syntax,
Admin guides and real Nginx/Node transport checks PASS. Exact-head CI and
deployed acceptance are recorded separately by the PR/pipeline.

## Nginx transport and manager usability — 1.81.0, 2026-11-14

Fix Fleet request buffering that failed before Node.js with Permission denied
under /var/lib/nginx/body when the system and Fleet workers use different users.
Stream requests through Fleet and preserve application JSON errors and body limits.
Add ten basic nginx.conf controls using revision-bound existing-file previews,
real syntax validation, backups and postflight rollback. Move service actions into
Overview and remove the Service tab; expose process/service observations.
Expose the fixed Fleet proxy error log beside the system logs, explain empty
windows and parse native error timestamps/IPs for filters. Upgrade shows installed
and cached repository candidate versions without refreshing repositories or
claiming the latest upstream release. Vietnamese/English guides updated.
Local validation: 1,662 Fast CI tests passed (zero failed/skipped); 34 Python
host cases, 29 targeted Node checks, 13 Mongo/API/Chromium tests (12 vi/en
light/dark layouts at 320/390/1280), and real Nginx transport regression passed.
The latter reproduces legacy HTML 500 and preserves application JSON 500 for
256 KiB and 2 MiB bodies after the fix. Exact-head GitHub CI and deployed
runtime remain pending and are recorded by the PR/pipeline. No Full CI.

## Configuration Center mobile layout — 1.80.1, 2026-11-14

Keep readable table columns with horizontal scrolling and bounded middle-truncated
value previews; full values remain available in an accessible modal. Edit/create
uses the existing Bootstrap record modal. Deletion uses SweetAlert confirmation
before staging and retains preview/apply, grants, recent-auth and atomic CAS.
Place pending changes above the final table section. History opens on demand in
a modal, retains cursor pagination, and cancels/unmounts on close or navigation.
Vietnamese/English and light/dark 320/390/1280 acceptance accompanies this change.
Final exact-head CI, lab and production identity are separate release gates.

## Operational upgrades NC1–NC15 — 1.80.0, 2026-11-14

Add atomic audit admission, retained keyrings and portable recovery tooling, scoped
operational search, targeted repair dispatch, native important notices, shared
upload cards and streamed large backup handling. Deep email/HTTP Studio supports
chosen-recipient tests and revision-bound static publication. Configuration Center
uses typed consumers, masked atomic changes and history; SMTP health persists
scheduled probes and actual-send outcomes.

Released through PR #399 at 1980b666ddd08c8cfc1673fa309026cea8c2cc70.
All 22 selected PR workflow runs and the exact-main CI/lab passed; production
deployment succeeded and public readiness verified core 1.80.0 on that SHA.
The recorded large-transfer, baseline recovery and outage evidence retains its
original scope; production escrow and real multi-node host-tool acceptance are
not certified by those lab witnesses. APK work and physical Android acceptance
remain deferred by owner instruction. No production key rotation is implied.
PITR remains deferred and R8/HA remains paused.

## Nginx editor line count — 1.79.1, 2026-11-13

Use the existing i18n interpolation syntax for the Nginx editor line count in
Vietnamese and English. Chromium regression asserts the rendered numeric count
in every supported language, theme and viewport. Root provisioning, formatting
and isolated syntax validation retain the 1.79.0 behavior.

## Nginx Advanced System, formatting and isolated syntax checks — 1.79.0, 2026-11-13

Move Nginx Manager to Advanced System → Infrastructure with grant-aware navigation,
legacy-link redirect and the ten-section vi/en guide. Configuration supports formatting,
undo, line count, wrapping and real nginx -t diagnostics. Root validation bind-mounts
the draft only inside a private mount namespace; live files/workers are unchanged.
The existing config SSH action carries read/write-authorized checks; root provisioning
remains outside browser/SSH access. Logs offer bounded JSON/combined/error formatting,
original presentation and wrapping; export retains original redacted data. Deployment
automatically provisions the owner-authorized root policy with transactional rollback.
Raw configuration edits retain SELinux enforcement without changing network port policy.
Validation and release evidence are recorded against the exact final source separately.

## Nginx existing-file editing — 1.78.0, 2026-11-13

System capabilities now verify the systemd ExecStart binary, so a legacy aaPanel
vhost directory alone cannot disable system Nginx operations. Root configRoots may
adopt up to four trusted, explicitly scoped include directories outside /etc/nginx;
only files discovered by nginx -T become editable. Controller binaries stay separate.

Add per-file editors and private CAS drafts for discovered system Nginx configuration,
including nginx.conf, mime.types and existing sites. Root existingConfig opt-in plus
nginx.config.write is required. Bind file ID/revision/content to host/release preview;
preserve permissions, back up, test before reload, require new workers and three
origin checks, and restore under the same deploy lock on failure. No arbitrary file
path is accepted. Redacted values cannot be accidentally saved over private data.
VPS1 service/config/packages activation is an operator policy change; capabilities
still respect OS/instance ownership. Package upgrades retain signed recovery checks.
Full CI is not requested; exact local/CI/release/runtime evidence is separate.

## Nginx host transport — 1.77.2, 2026-11-13

Preserve top-level JSON object identity across the PHP → Python host bridge.
An empty snapshot request must encode as {}, while nested lists remain arrays.
Cover the actual PHP command and Python decoder with a black-box round-trip
regression. Host status/log reads require this correction; runtime identity,
permissions, root policy and all release gates remain unchanged.

## Nginx Manager N0–N6 — 1.77.1, 2026-11-13

Add System Nginx inventory, scoped logs/live/export, six background service actions,
private drafts and actor/release/host-bound plans. Persist receipts/SystemTask history,
audit admission, capacity/deploy locks, exact owned-file rollback and Unknown rescue.
Signed apt/dnf previews retain recovery packages. Fresh install stays stopped/disabled;
upgrade preserves service policy; AlmaLinux keeps scoped SELinux Enforcing.
aaPanel/Fleet/controller ownership remains delegated. Additive indexes preserve rollback.
See [Nginx Manager](NGINX_MANAGER.md). Local acceptance and exact-head CI/runtime evidence
are recorded separately. Full CI is not requested.

AWS source deployment now installs the Nginx Python helper and exact release marker
through its existing private atomic helper transaction. The release journal restores
previous helper/marker bytes or removes newly introduced files during rollback.

Release lab review: historical 1.72.0 rollback images predate later migrations.
Cross-digest tests now retain a checksummed BSON checkpoint with all lab writers stopped,
continue to reject old code on a newer ledger, validate current checksums/status, then
restore the exact disposable database before the unchanged old-source audit and readiness.
No production rollback rule, image identity, migration record or provenance gate is relaxed.

Final review expands OAuth/session and sensitive Nginx-header redaction, clears stale
observations on host failure with explicit Retry, and adds the Nginx fixture to the
complete Admin route matrix without making real SSH calls.

## Repair Center SR1–SR5 — 1.76.0, 2026-11-12

Replace one-shot Repair buttons with diagnostics, five-minute actor/release/host-bound
plans, background execution, before/after verification and 90-day cursor history.
Keep approved auth record IDs/cutoff and Config/index scopes fixed, recheck expiry
and permissions, fail closed on audit admission and share Incident/backup locks.
Interrupted effects are Unknown and never replayed. Media cleanup delegates to
Storage's existing two-scan/24-hour manifest flow; TTL repairs retain explicit risk.
Metronic tabs, shared Socket.IO updates, cleanup and complete vi/en contextual help.
The additive repairruns migration is backward-compatible and retains rollback evidence.
See [Repair Center](REPAIR_TOOLS.md). Local and exact-head release evidence are recorded
in this entry and the release PR after checks complete. No Full CI requested.

Local acceptance: Fast CI 1,634/1,634 PASS, no failures/skips. Repair HTTP/Mongo
and Chromium suite 14/14 PASS, including the full vi/en × light/dark ×
320/390/1280 matrix, actual Config/index/auth mutations on disposable data,
CSRF/reader grants, duplicate admission, fixed scope, partial/unknown outcomes,
shared-lock conflicts, history, cancellation and navigation cleanup. Related
Incident/Module Auto-Recovery real-Mongo regressions 2/2 PASS. Static,
format, Admin guide and diff checks PASS. Exact-head GitHub/lab/production
identity evidence is verified separately in the release PR.


## Cleanup and Cron management — 1.75.1, 2026-11-12

Move automatic cleanup into System → Tasks & schedules and reuse the existing
retention policy registry. Add fixed-cutoff actor/revision-bound previews,
background cleanup, bounded shared predicates, per-group/backup leases and
persisted per-group results. Protect active tasks and webhook-pending events.
Cron adds filters, missed-run policy, background run identities, linked task
progress, archive/restore with preserved history, atomic edits and permission-scoped
realtime. Manual runs preserve automatic schedules; unknown interrupted effects
are never blindly replayed. Existing policy/schedule state is retained.
See [Data Retention and Cron](DATA_RETENTION.md).

Local acceptance: Fast CI 1,634/1,634 PASS, no failures/skips; final real-Mongo
cleanup/Cron checks 17/17 PASS. Cleanup and existing Cron browser matrices pass
vi/en × light/dark × 320/390/1280, including real synthetic policy-save/cleanup,
legacy redirect, duplicate schedules, draft preservation, archival/history and
reader API grants. Fixture Mongo uses a dedicated container/anonymous volumes,
loopback 37099 and explicit 65536 descriptor limits; no production data was used.
Static, format, Admin guide and diff checks pass. Exact-head GitHub CI, trusted
VPS3 gates, merge and production runtime verification remain separate release gates.
No Full CI was requested or dispatched.

Final review adds fail-closed audit admission and bounded Cron history by count/bytes
as well as age. CI fixture asset origins now match their ephemeral ports without
relaxing CSP. UI6 all-route vi/en/light/dark/320/390/1280 matrix PASS; the Incident
Center recurrence regression waits for both persisted terminal states and PASS.
The capacity-slot fixture waits for execution cleanup before acquiring its slots.


## Recovery approval snapshot binding — 2026-11-12

A recovery confirmation carries the exact preview digest and current release SHA.
Re-importing/re-verifying a different backup under the same ID or deploying a
new release invalidates that approval. The host also checks the signed queued
current SHA before preflight/mutation, so a deployment between enqueue and
execution cannot silently change the approved source state. Stale requests
require a fresh preview. Covered by a verified-replacement/current-release unit
regression and host preflight rejection test; CI and rollout stay gated.

## Backup recovery SL1–SL5 — 1.74.0, 2026-11-12

Complete EJSON backups now retain MongoDB indexes/options and authenticate code
artifacts. Add bounded, owner-scoped resumable uploads, isolated verification
bound to exact content, scope/commit preview and a durable root-host recovery
coordinator. Full recovery switches only previously deployed immutable images
whose actual source inventory matches the backup, retaining CI/Fleet/migration,
Compose/mount/data-container gates and the shared deployment lock. Checkpoint,
postflight rollback and explicit crash rescue preserve maintenance and journals.
Runtime restoration preserves nested upload-volume mount points.

Metronic vi/en UI adds upload/resume, readable details, separate grants and live
cursor-paged recovery history. Legacy backups remain inspectable; incomplete or
unrecognized code archives cannot activate code. Original environment/encryption
keys and retained images remain separate recovery prerequisites. This is
single-node AWS recovery, not multi-node/PITR or clean-VPS provisioning.
See [operations and rescue](BACKUP_RECOVERY.md). Related/Fast CI, real Mongo7,
HTTP/browser and real Docker recovery/rollback evidence must pass before merge;
GitHub exact-head CI and production runtime/host-service evidence are separate
release gates. No destructive production recovery or Full CI is dispatched.

Local acceptance: 1,627 regression units PASS; final targeted 29 PASS and six host transaction cases PASS; real MongoDB7/HTTP roundtrip, 12 Chromium combinations with populated recovery history, and real Docker full recovery/post-apply rollback/crash rescue PASS. Exact scope and synthetic image/source identities: [evidence](evidence/backup-recovery-20261112.json). Production restore was not used as a smoke test. GitHub/rollout results belong to the release PR.

## Incident Center startup compatibility — 2026-11-12

Review the exact original SHA-256 of the additive incident index migration using
its existing checksum-pinned compatibility mechanism. Preserve the original
migration file, applied checksums, migration leases and strict rollback gate.
The missing compatibility classification caused startup to fail with
`migration_maintenance_required`; the AWS release controller restored the prior
source and images. A real production-mode server/Mongo regression now exercises
startup, automatic index migration, preserved incident data and HTTP readiness.
Local evidence: production-mode HTTP/Mongo bootstrap PASS after reproducing
the failure; migration unit checks 5/5 PASS; distributed migration and rollback
CLI integrations 2/2 PASS; Fast CI 12/12 PASS. GitHub/lab and production rollout
outcomes are verified separately.

## Incident Center SC1–SC5 — 2026-11-12

Add a deep-linked Metronic incident inspector, bounded episode history, host/code/
release/time filters and 30-day remediation outcomes. Preview plans bind actor,
incident episode, release and expiry; execution uses persisted attempts, shared
resource/backup locks, recent auth, extra component grants and SystemTask audit.
Three postflight checks over 30 seconds plus occurrence-count CAS prevent false
closure. Interrupted work is Unknown and never replayed as a successful repair.

Existing module recovery is reused for Redis/config/permission caches, with
persisted global/per-rule pause controls and its cooldown/circuit breaker.
Email resumes only due/expired queue work; jobs recover only expired leases.
Nginx manual repair supports only the primary recognized Ubuntu/www-data managed
temp-path configuration, with revision check, deploy/capacity fence, backup,
syntax validation, reload, CSS download and rollback. Disk cleanup delegates to
the existing exact managed-untagged-image preview/execute flow. Other hosts,
credentials, database and Fleet issues remain explicitly manual diagnostics.
History/attempt evidence has a 90-day TTL; legacy incident records are retained.
Local evidence: Fast CI 89/89, syntax/static/format/admin-help/diff checks PASS;
actual Mongo HTTP/concurrency/recurrence/unknown/policy and email-backoff checks
PASS; existing module recovery integration PASS; PHP revision/rollback regression
3/3 PASS; Chromium vi/en × light/dark × 320/390/1280 PASS. GitHub, quangpro and
production outcomes are verified separately in the PR and release pipeline.

## Email verification after sign-in — 2026-11-12

Remove anonymous resend from the login page. After successful credential/2FA
proof, unverified accounts land on the verification page; resend is available
only there for the signed-in unverified account and ignores supplied identifiers.
Required-verification accounts remain confined to verification, session status,
CSRF and logout until confirmation. API keys and sockets retain the default
verification check. Existing cooldowns, CSRF, account locks and rate limits stay.
Local/GitHub validation and production completion are recorded separately.

## Frontend doctype preservation — 2026-11-12

Translation bundles for standalone full documents are inserted inside the head,
or after the existing HTML doctype when no head is present. This prevents
fallback translation injection from switching the browser into quirks mode.
Existing markers and AJAX fragment hydration retain their current behavior.
Targeted/Fast CI and production rollout evidence are verified separately.

## Transferred-owner host CI credential — 2026-11-11

The normal AWS pipeline can consume optional repository secret
`ISMD5_UPDATE_GITHUB_TOKEN` when the existing host credential cannot read the
transferred repository. It stages the candidate through strictly pinned ECDSA
SSH stdin into a private Ubuntu-owned temporary directory; no secret value is
passed in argv, remote environment or logs. A verified-main helper, under the
existing deployment lock, checks token owner `isbase64`, private repo ID1414460988,
current main and the same installed exact-CI verifier before atomic rotation.
The old credential remains in a root-private backup; same-token retries preserve
inode/mtime. An always-run pinned cleanup removes only the validated owned
candidate. Missing/invalid credentials keep the existing CI gate blocked; Fleet,
readiness/migrations, source/GHCR and data-plane gates remain unchanged.

## Cross-owner legacy GHCR read access — 2026-11-11

A transferred repository's GITHUB_TOKEN can publish/pull new `isbase64` images
but may be rejected by the old private `ismd5` package installation. Before any
build, the trusted lab builder now pulls the fixed historical rollback digest
using repository secret `GHCR_LEGACY_READ_TOKEN`: an old-owner classic PAT with
read:packages only. Credential input uses login stdin and a temporary private
Docker config, removed on success/failure; the job's write-token config remains
unchanged. All three rollback labs use that verified local digest and retain
original SHA/source-label/platform checks. Missing credentials or a failed raw
access step block evidence publication; nothing is skipped or made public.
This does not change the signed standalone b86 artifact or production runtime.

## Existing host CI context after transfer — 2026-11-11

The AWS entry point explicitly exports the canonical `isbase64/myapp` context
before invoking an already installed CI verifier. That verifier can predate the
owner transfer; its default must not send the host gate to the old repository.
The controller inherits the same context. The host token file, failed-gate exit,
Fleet policy, exact-main readiness/migrations and all data-plane gates remain
unchanged. No credential is replaced or printed. Related Ubuntu regression
exercises both the successful preflight and a rejected CI gate.

## GitHub owner transfer — 2026-11-11

The existing private repository is now `isbase64/myapp`, unchanged ID
`1414460988`. Current CI/PR author/manual actor, live CI links, source labels and
future image/evidence publication bind the new owner. Historical signed releases
retain their original issuer. The public b86/core1.72.3 installer and native lab
data remain unchanged; no b86 rebuild or new OS/VM acceptance is performed.
New regular GHCR images use `isbase64`; certified legacy rollback stays `ismd5`
with its original immutable SHA/digest/source label. Production Git origin
migration uses only the existing reviewed CI/deploy path and preserves all gates.
Owner transfer is verified; test/merge/runtime certification must use exact new
run results recorded in the migration PR, not the previous owner's Billing-failed
run. [Operations](GITHUB_OWNER_TRANSFER.md).

## GHCR retention log decoding — 2026-11-10

GitHub CLI rejects Actions logs containing terminal color escapes, including when stdout is captured. The receipt reader enables `--allow-escape-sequences` only for the authenticated hosted retention log download, then parses the bytes privately; it never prints or strips the log. Exact timestamped receipt, source/run/attempt/job identity, asset hash/schema and inactive-production checks stay enforced. ANSI-prefixed or malformed receipt records remain invalid. No verifier permissions change; AWS remains in source deployment mode.

## Read-only GHCR evidence visibility — 2026-11-10

GitHub can hide private Draft Releases from a read-only GITHUB_TOKEN even after the trusted hosted retention job created and verified them. The publisher now emits one versioned receipt only after checking the API asset SHA-256. Readers can consume that authenticated successful hosted job log when the draft is invisible, while retaining current-main/private-repo, workflow, run/attempt, required-step, payload hash/schema and inert activation checks. Builder logs and ambiguous receipts are rejected. A visible changed asset still fails; the log fallback cannot mask its error. No workflow permission, registry visibility or production gate changes.

## Deployment gate diagnostics and lab VM cleanup — 2026-11-10

AWS source releases distinguish CI admission failures from Fleet admission
failures. Only known error codes are reported, including a paused auto-update,
incomplete rollout, active operation or unavailable policy. Raw PHP output,
private details and command arguments remain hidden. Nonzero exits still block
before image build or source activation; no Fleet policy is changed or bypassed.
Unknown/malformed/oversized output retains a generic failure for that gate.

The portable GHCR lane also retains its small build/independent/preactivation/
admission manifests in private Draft Releases when Actions storage is exhausted.
A separate Ubuntu 24.04 hosted job has Contents write only for that retention;
Docker builders and read-only certificate jobs keep their previous permissions.
Readers bind the canonical private repo ID, workflow, current main, run/attempt,
all mandatory producer checks and the API asset SHA-256 before parsing JSON.
Historical successful Actions artifacts remain readable. No publication gate,
rollback check, activation restriction or production permission is waived.

The owner explicitly authorized removing the retained OS test VMs after lab
acceptance: 25 cold disks, six base images and 39 seeds (80.63 GiB). Native users,
nine volumes, Phase16 data, host/publisher/SSH keys, signed releases and all logs,
receipts, screenshots and backup evidence are retained. The former cold VM
images are intentionally unavailable for restoration. The standalone public
channel remains signed b86/core 1.72.3 and is not rebuilt by this change.

## Standalone 1.72.3 Ubuntu lab delivery — 2026-11-10

The public `lab.quangit.pro/install.sh` channel serves existing signed source
`b86cf76334dcf05e128007b7035eeab832ebba88` / core 1.72.3; unrelated later main
changes do not rebuild or replace that artifact. Exact-source runtime passes
155 Node/385 Python; main CI/quangpro and signed release 42842399773 pass.
Owner-selected acceptance is Ubuntu 24.04 LTS x86_64 with clean system Nginx on
quangpro only, not a new multi-OS/aaPanel matrix.

Actual HTTPS failure/retry, normal public curl → bash, existing web `/setup`,
backup/isolated restore, corruption controls, restart and two-signed-image
rollback pass. Original 6c66 recovery through the new public client preserves
account/secrets/nine volumes/DB starts. Browser observer failures, real form/201
and separate Chrome postflight evidence are retained explicitly. Native lab's
two users/nine volumes/ingress and Phase16 volumes/DB starts are unchanged.
No manual production/Fleet/LB change or Full CI; the b86 production attempt
stopped at its Fleet gate without bypass. [Measured evidence](../standalone-installer/LAB_ACCEPTANCE_2026-11-10.md).

## AWS source release contract — 2026-11-10

GitHub-to-AWS ubuntu + pinned ECDSA + sudo is certified by deploy 42861530106. The source deployment controller selects the active AWS Compose file and permits only App/Manager image changes, keeping MongoDB 7, Redis, all eight volumes, file limits, mounts and environment intact. It retains exact-main CI/lab, Fleet, source/GHCR, capacity, provider and migration gates; backups and durable journals support migration-aware image/source rollback. Ubuntu lab exercises the real transaction and post-readiness failure recovery. CI/rollout results must be verified from their exact runs; this entry does not certify a live version. GHCR signing/activation Draft PRs remain separate. [Operations](AWS_SOURCE_RELEASE.md).

## 1.73.0 — AI Assistant đợt 1–4, 2026-11-10

AWS deploy dùng Repository secret SERVER_USER=ubuntu và khóa đăng nhập ubuntu. Root SSH đang bị ràng buộc lệnh; sudo -n bash của ubuntu đã được xác minh. Các tham số release/host/app-dir được truyền qua positional arguments vào sudo, không phụ thuộc giữ biến môi trường và không thực thi nội dung tham số.

SSH client drone-ssh 1.8.0 (x/crypto 0.29) ưu tiên ECDSA. Pin được đối chiếu với public key trực tiếp trên AWS và probe Ubuntu trước xác thực; test kiểm tra SHA256 của ops/production/aws-host-ecdsa.pub. Không đổi khóa riêng hoặc cấu hình SSH server.

AWS production là ip-172-31-31-107 (54.251.95.15), SSH ECDSA P-256 pin đã đối chiếu trực tiếp. Pipeline kiểm tra đích trước SSH và kiểm tra Compose/image/mount/nofile chỉ đọc trước thay đổi source. Runtime sau di chuyển vẫn khác Compose repository; issue #356 còn giữ Fleet auto-update tạm dừng. Không tự bật lại Fleet, thay Compose hoặc khởi động DB. Quyền GitHub Actions Secrets/Variables hiện trả 403; cần cấu hình/handshake AWS được chứng nhận trước phát hành. CI trợ lý dùng một Ubuntu 24.04; không bổ sung ma trận OS hoặc chạy Full CI.

Kiểm chứng trước commit trên worktree VPS2 riêng: Fast CI 1588 unit PASS/0 FAIL/0 SKIP; 12 HTTP/Mongo PASS; Chromium vi/en × sáng/tối × 320/390/1280 đạt đủ 12 tổ hợp; browser hồi quy trợ lý và Mongo hồ sơ không key PASS. Static, locale parity và hướng dẫn Admin PASS. Ollama thật đạt chat Việt/JSON/streaming; cloud provider dùng fixture. Không chạy Full CI. Kết quả GitHub và runtime phải đối chiếu SHA sau merge.

Bốn đợt được gom thành một bản nâng cấp theo yêu cầu chủ repository: no-key diagnostics/search/snapshot/incident; profile/endpoint/adapter dùng chung; guided workflows/streaming/usage/budgets; local models và native Anthropic/Gemini. Truy xuất tài liệu dùng chỉ mục từ khóa cục bộ có nguồn/hash, chưa có nhu cầu triển khai embeddings. Chất lượng/tools/JSON phải nghiệm thu theo model thật; hỗ trợ giao thức không chứng nhận mọi nhà cung cấp tương thích. [Phạm vi và giới hạn](ADMIN_AI_ASSISTANT_V2.md).

## 1.72.3 — durable recovered readiness, 2026-11-10

Recovery now records the first successful compatible-readiness checkpoint before
HTTPS is attempted again, including installations that originally stopped before
local readiness. Subsequent retries require every original data volume instead
of treating an already recovered app as an incomplete first startup. A completed
HTTPS rerun also promotes a stale checkpoint; existing healthy checkpoints keep
their original bytes and timestamps. Missing volumes still block recovery.

Five regression cases cover HTTPS interruption, stopped-app recovery, missing
volumes, completed reruns and idempotence. Neutral y/n confirmation, browser
`/setup`, original signed release, secrets and database continuity are preserved.
Exact-head CI, signed publication and new-source lab acceptance remain mandatory
before channel activation; historical `afee1cc7` observations remain separate.

## Standalone post-merge browser gate — 2026-11-10

The exact-main 1.72.2 lab run exposed a Chromium regression-test race when reopening
the import dialog immediately after Cancel. The test now waits for the modal to
close and the apply control to become enabled, and joins response observers with
their UI actions so cleanup cannot hide the original error as `Page closed!`.
All import/export, cancellation, data, permissions, XSS and CSRF assertions remain.
Three consecutive actual Chromium/MongoDB runs passed on the isolated quangpro
fixture (vi/en, 320/390/1280). Exact-head and post-merge CI still gate signing;
public installer/source remains the previously measured release until activation.
This changes verification only, with no app runtime or production modification.

## 1.72.2 — private evidence transport, 2026-11-10

The manually approved standalone release can retain its digest-bound seven-file
evidence ZIP in a private GitHub Draft Release when Actions Artifact storage is
exhausted. The default Actions transport remains available. Freshly provisioned
Docker and system Nginx are enabled for boot so the installed app survives a
server restart; existing operator-managed services are reused without changing
their startup policy. Exact-main/hosted-run
identity, canonical repository ID/private visibility, external permit, Sigstore,
publisher signing, OCI and runtime/migration acceptance remain mandatory.
The draft is never published or used to activate a channel automatically; no
account budget or historical evidence is changed. See the
[private release guide](../standalone-installer/GITHUB_PRIVATE_RELEASE.md).

## 1.72.1 — terminal confirmation, browser setup and owned recovery, 2026-11-10

The standalone installer uses neutral display text and a single y/n confirmation,
without the JSON plan or a copied domain/SHA phrase. First-admin creation now uses
the existing HTTPS `/setup` page; no account, email or password is collected in
terminal. Readiness, compatible migrations and signed app/ZIP provenance remain
mandatory.

Rerunning a recognized failed installation authenticates its original release,
checks private ownership/configuration and retains accounts, secrets and named
volumes. Healthy databases stay running while HTTPS is retried. Certificate,
renewal-unit and SELinux-policy recovery requires exact ownership/content checks;
missing data volumes are never silently recreated empty. Unknown installs, Fleet
and unrelated sites remain blocked. No shared-package uninstall or volume prune
is performed. New behavior must pass CI and actual signed-release acceptance
before public-channel activation; historical 6c66c04 evidence remains separate.

[Recovery and terminal instructions](../standalone-installer/RECOVERY.md).

## Selective database import/export — 2026-11-06

Implementation on feat/database-import-export-20261106: database/collection JSON
transfer with per-collection field selection, recent auth, separate permissions,
preview and transactional insert-only application. See DATABASE_TRANSFER.md.
31 related unit/regression checks (including five transfer-specific checks) and
the disposable MongoDB transaction suite passed.
Chromium vi/en at 320/390/1280 passed, including selected import/export fields,
cancel, XSS, API permissions and CSRF. Local Fast CI static/format/hygiene passed;
the shared-core unit sweep also exposed unavailable host capacity/tools in the
runtime-only container; exact-head GitHub CI remains the merge gate. No Full CI
was requested or dispatched. Production deployment is not certified by this entry.

## 1.71.1 — standalone online lab delivery, 2026-11-05

Signed installer/app source `6c66c04131e47418558fd332eb4d623d71fd25a8` completed
all twelve fresh Ubuntu/Debian/AlmaLinux system-Nginx/real-aaPanel cases, the
additional normal public-command case and the preserving native-lab upgrade.
https://lab.quangit.pro now runs that exact source with compatible migrations,
both existing users and the same nine named volumes. Private backup/isolated
restore, admin access, session/file persistence and two-signed-release rollback
passed. Phase 16 volumes/database starts and unrelated sites remain preserved.

PR #326 fixes Mongo backup passwords beginning with `-` using attached option
values and a real regression in CI. Runtime 42019127585 passed 152 Node/337 Python;
Fast/Native 42019135708, main CI 42020151542 and signed release 42020747856 passed.
The lab channel uses the actual tested source even after documentation-only merges.

Run in a root shell on a new supported server with its own new app hostname:

```bash
curl -fsS https://lab.quangit.pro/install.sh -o ismd5-install.sh && bash ismd5-install.sh --distribution-host lab.quangit.pro
```

No GitHub login/source checkout is required. Existing/partial projects require
explicit recovery; the fresh installer never replaces their data. The private
GitHub variable is already enabled; signing/identity/readiness/migration gates
remain required. ismd52 stays under maintenance. The normal `6c66c04` production
attempt is separately blocked by `fleet_rollout_incomplete`; no manual Fleet or
Load Balance repair was performed and no production certification is claimed.

[Measured delivery](../standalone-installer/LAB_ACCEPTANCE_2026-11-05.md) · [Install guide](../standalone-installer/ONLINE_INSTALL.md) · [GitHub setup](../standalone-installer/GITHUB_PRIVATE_RELEASE.md).

Earlier entries preserve prior source states and superseded blockers.

## 1.71.1 — canonical GitHub identity, 2026-11-05

The owner confirmed transfer of the same private repository to `ismd5/myapp`,
immutable repository ID `1414460988`, and resolved Actions Billing availability.
Current CI, GHCR namespace, publication permits and signed SLSA inputs now bind
that canonical identity and ID. The publisher key/pin and immutable upstream
Node/Mongo/Redis approvals stay unchanged. Historical issha-1 release evidence
keeps its original issuer; new builds do not accept an arbitrary old-name signer.
GitHub app integrations use the new name, normalize the explicitly configured
old alias, and reject cached old-repository PASS. Readiness/migrations remain
mandatory. The completed final-source delivery is recorded in the newer lab
entry above; earlier pending/Billing entries below are historical.

## Standalone candidate and Actions availability — 2026-11-05

PR324 implementation72ef15c6 has152Node/333Python local PASS and actual native
Alma system-Nginx ACME/CA-HTTPS/renewal/scoped-SELinux PASS on the exact proposed
module bytes. Its runtime job41981662265 received no runner and executed zero
steps because the owner account's Actions Billing/spending gate blocked startup.
Keep required checks and signed-release gates; rerun the current exact PR HEAD
when the owner resolves availability. Main84e5f5f9 CI, signed release and normal
production pipeline PASS. Final-source twelve-case matrix/channel/default-command
acceptance and data-preserving lab upgrade remain pending. See
[consolidated installer delivery status](../standalone-installer/REMAINING_ACCEPTANCE.md).

## Standalone long-hostname Nginx regression — 2026-11-05

Signed84e5f5f9 completed real Alma9+aaPanel install, HTTPS, persistence,
isolated Mongo/Redis restore, corruption controls and two-signed-image rollback.
The next clean-Alma case exposed Nginx's default server_names_hash bucket64
limit for a valid long hostname. Size only an unconfigured hash inside the new
owned vhost, retain that setting through ACME/TLS, and honor every existing
operator/aaPanel directive. Keep a private actionable error for an explicitly
undersized existing setting. Native clean-Alma Nginx and public ACME-route
regression passed; CI now compiles the real253-character case too. Final-source
fresh matrix is still pending; older-SHA results remain historical evidence.

## Standalone native SELinux compilation — 2026-11-05

Real Alma9+aaPanel recovery testing obtained its CA certificate, then exposed
checkmodule's required output-basename match: module ismd5_standalone cannot
be compiled as policy.mod. Match the .te/.mod/.pp filenames and add a real
native compilation gate on the disposable CI runner, without loading any host
policy. Regression tests preserve the one-port allow rule and reject failed
compilation before policy installation/port labeling. Full final-source matrix
and live lab upgrade remain pending; retain original failed disks and data.

## Standalone RPM CE/CLI package pins — 2026-11-05

Actual signed7b2bd506 Alma9+aaPanel cold installation stopped before Docker:
CE is epoch3 but CLI is epoch1. Select a complete matching version-release pair
from one checksum-verified official catalog, preserve each package epoch and bind
both exact pins into the approved provisioning plan. A missing/mismatched CLI
must fail before repository writes. This is a measured source correction, not
a completed OS matrix; publish the newly verified main candidate and repeat
fresh-host acceptance. Existing lab users/volumes and Phase16 remain preserved.

## Standalone real AlmaLinux provisioning follow-up — 2026-11-05

Signed release6a3bfb74 passed actual Ubuntu24.04+real-aaPanel installation,
first-admin/HTTPS/session/upload persistence, isolated full Mongo/Redis restore,
corruption controls and two-signed-release rollback. Its complete case evidence
is retained under the corresponding lab release. Real AlmaLinux9 then stopped
before Docker installation because the official primary metadata is zstd,
where the parser only allowed gzip. Add bounded system-libzstd decoding and
repomd checksum verification; a read-only native Alma probe passed with SELinux
Enforcing. Revalidate the final source through related/runtime/Fast CI, then
publish/sign the new exact main candidate and run its full real matrix. Do not
reuse older-SHA evidence as a completed final matrix. Preserve the two existing
lab users and all existing lab volumes when upgrading the live lab image.

## Standalone actual cold-install progress — 2026-11-05

Fresh Ubuntu 24.04 public HTTPS command completed on signed `20a9f957` without
GitHub credentials/source checkout, including Docker provisioning, first admin,
verified HTTPS and scheduled certificate renewal. Actual proxy chain verification
required depth 3; the first failed disk/volumes were preserved. PR #320's digest
repair merged as `8b4bd5b7`; its exact-head runtime #41938088709 and main CI
#41938376203 succeeded. Real post-install probes exposed a second stale acceptance
assumption about Compose command arrays. Fix that and enforce the common exact-SHA
readiness/migration contract before final matrix/restore/rollback/channel claims.

## Standalone signed release and cold-install acceptance — 2026-11-04

Owner variable enablement is confirmed by actual release #41907619521 SUCCESS
on main 20a9f957: image publication, real public Sigstore image/ZIP proofs,
1,461 unit tests, 2 e2e tests and zero npm findings. Independent quangpro
verification matched the private artifact digest, exact clean source and both
proofs; the external publisher signed the candidate and staged 18 verified OCI
blobs. No GitHub credential is required on installation targets.

Fresh Ubuntu 24.04 VM testing reached official Docker provisioning, exact-SHA
app readiness, first-admin creation and certificate issuance. The first HTTPS
attempt stopped at the lab forwarding proxy certificate-chain check; retain
that failure and repeat on a fresh guest after fixing the harness. Real Docker
also exposed familiar official Hub RepoDigests (`mongo@sha256:…`), now covered
by strict alias/digest regression tests. Cold-install completion, backup/restore,
actual release rollback and the full OS/aaPanel matrix remain measured gates;
the public channel stays unavailable. Preserve all Phase 16 source volumes.

## Registration controls and consent — 1.71.0, 2026-11-04

Complete the Website/Admin increment requested by the owner: save/reload the new-member switch, enforce closed registration at all public creation paths, require affirmative per-registration consent and preserve existing-member access. Cover stale forms, OAuth state, consent types/receipts and Vietnamese/English mobile/light/dark browser behavior. Native APK UI remains a separate follow-up by the owner's scope choice. Record final CI/deploy evidence in the release PR; no unrelated roadmap or Full CI work. [Runbook](REGISTRATION_POLICY.md).

## Admin trusted-device isolation repair — 1.70.2, 2026-11-04

The Admin gate previously enrolled every fresh credential login automatically, so unfamiliar browsers entered without a separate Admin verification. Require explicit per-browser entry verification and accept only `verificationVersion: 1` device records; legacy browser proofs require one verification after rollout. Preserve ordinary account sessions, familiar-browser login reuse, permissions and revocation. Real Mongo/HTTP and independent Chromium-context regressions cover the reported scenario. Exact-head related/Fast CI and production identity/readiness remain release gates recorded in the repair PR; no Full CI.

## Standalone actual one-command installation — 2026-11-04

Finish the current installer, not another source-preview handoff: verify the
final exact source through regression/Fast CI and the nonpublishing runtime;
configure the protected manual release with owner access; sign the actual
installer using the separate quangpro publisher; verify both GitHub provenance
bundles and publish only the identical immutable app content through the public
mirror. Complete actual cold install, first-admin/login/uploads/restart, HTTPS,
isolated backup/app rollback and real OS/aaPanel acceptance before reporting the
whole installer complete. Public channel stays unavailable until its actual
release is verified. Preserve source lab volumes, other Build Center resources,
Fleet/Load Balance and existing sites. Earlier Draft/no-merge boundaries below
are historical; the owner's merge and normal production-pipeline approval stands.

## Standalone completion and merge authorization — 2026-11-04

The owner now requests completing outstanding standalone acceptance, merging
PR #310 and enabling the existing production pipeline after verified merge,
then providing a working test URL on `test.quangit.pro`. Earlier Draft-only /
no-merge notes below are historical. Require exact-head runtime + normal PR CI,
reviewed signed release, actual isolated lab install/restore/rollback, and real
OS/aaPanel evidence; never infer these from fixtures. Preserve Build Center
routes/data on the existing test hostname and the Phase 16 lab volumes.

## Standalone Installer follow-up — Draft PR #310, 2026-11-04

Continue the verified `641e156` / Actions #41806573160 baseline, without
restarting P0. Source follow-up now includes the npm patch, built-image
dependency checks, live audit, real synthetic CI backup/restore and target
database restart recovery, plus the disabled release gate auth fix. Use the
[single remaining acceptance checklist](../standalone-installer/REMAINING_ACCEPTANCE.md)
for outstanding publication, authorized VPS install, full app rollback,
OS/aaPanel evidence and reviewed branch conflict resolution. CI-only evidence
does not complete these operational gates.

P0 acceptance requires one exact Draft-branch SHA to pass all standalone regressions, full-source image build, authenticated Mongo/Redis health, replica initialization, real Redis Pub/Sub/shared counters, Docker app healthy and loopback HTTP 200 with compatible migrations and matching release identity. Record the final result in PR #310; retain failure diagnostics and fail-closed gates. See [CI runtime contract](../standalone-installer/CI_RUNTIME_SMOKE.md).

P1 signed/provenance-verified lab OCI and signed bundle require the appropriate publisher approval; npm advisories remain a release review gate. P2 real app installation on `quangpro` requires separate approval. P3 backup/restore must use new isolated target volumes, followed by the real OS/aaPanel certification matrix. Preserve the existing Phase 16 canary volumes. No production/Fleet/Load Balance operations, merge or Ready transition are authorized by this roadmap.

## Security Defense repair — 1.70.1, 2026-11-04

Complete all six reviewed defects in one increment: distributed quarantine convergence and fenced lifecycle, preserved throttle/monitor semantics, completed-window threat evaluation and verified/recoverable Cloudflare ownership. Keep existing enable flags unchanged; reuse OperationLock/Core Cache/shared sockets. [Runbook](SECURITY_DEFENSE_REPAIR.md). Isolated behavior/Mongo/Redis/browser gates plus exact-head GitHub CI and deployed runtime evidence are required before completion; no Full CI or agents.

## Admin email batches and incident diagnostics — 1.70.0

Implement richer escaped/redacted incident emails and grouped administrative HTML email with recipient selection, durable bounded fanout, per-recipient SMTP history/retry and rolling-worker compatibility. Reuse EmailOutbox, existing ACL/audit and shared sockets; preserve ordinary transactional priority. Local Mongo/browser tests use only disposable data and transport fixtures. Exact-head CI/deploy/runtime evidence belongs to the release PR. [Runbook](ADMIN_EMAIL_BATCHES.md). No Full CI.

## Managed helper companion convergence — 1.69.7

PR308 implements automatic Overview discovery. Upgrade compatibility also requires the freshly installed helper to reconcile its own companion-file manifest: a legacy installer copies only the two files it knows, so the first refresh cannot deliver a newly added collector. Run the same verified, fenced, idempotent helper update through the new entrypoint before network/admission. The real-Mongo coordinator fixture models this legacy transition; final runtime evidence belongs to the follow-up PR.

## VPS → Tổng quan vận hành tự động — 1.69.7

PR304–307 completed real VPS3 install/LB repair on main5c3957b; its automatic rollout, readiness and two-backend traffic passed. Implement automatic Overview discovery for managed VPS, reuse its pinned read-only telemetry transport, and reconcile names/removals through the existing socket collector. Keep manual Capacity Center writes and bounded history slots unchanged. Release CI/deploy and real VPS3 Dashboard evidence are recorded in the release PR; no Full CI or unrelated roadmap work.

## Prepared fleet release synchronization — 1.69.6

Real VPS3 admission succeeded after PR306, then automatic reconciliation exposed a historical release retained in the prepared profile. Successful deploy end hooks must refresh that profile even before ingress is active. Preserve exact CI/readiness checks, avoid starting ingress, and leave failed-readiness profiles unchanged. Final automatic rollout convergence and two-backend checks remain required.

## VPS package hydration filesystem correction — 1.69.6

The first real local-cache deployment exposed EPERM while hydration still used shared NFS staging; moving from that staging area to the package cache would also cross filesystems. Stage beside the final package directory and retain trusted-archive/content verification and atomic rename. A real two-filesystem regression covers hydration, temporary cleanup and corrupt-cache refusal. Exact-head CI and real VPS3 admission remain release gates.

The isolated real NFS regression reproduced EPERM with the old capability set and with CHOWN alone. Adding only FOWNER permits UID1000 create, chmod, rename and remove. The owned storage-service contract hashes its capability list so prepare recreates an old container; export IDs, anonymous UID/GID and shared data are retained.

## AD2-P cold-start readiness — 1.69.6

Complete the real VPS3 follow-up: its SSH/NFS repair works, while cold addon verification required333seconds and exposed the120second readiness limit. Move immutable package verification into each node's local Mongo-hydrated cache to avoid repeated NFS scans and stale readiness. Keep mutable addon data shared. Use a bounded600second startup wait with existing lease, cancellation and shared-state/routing gates; record final CI and actual enrollment evidence in the release PR.

## AD2-P SELinux SSH follow-up — 1.69.5

Fix the real AlmaLinux9 Enforcing `init_t → ssh_exec_t` denial using the standard shell service transition, with unchanged positional SSH arguments in the preflight and owned tunnel. Preserve Enforcing and binary labels. Retain the failing probe's own journal and stop presenting Docker image Size as an archive transfer total. Complete related/Fast CI, exact-head GitHub/deployment and real VPS3 enrollment verification before claiming the reported installation is repaired.

## AD2-P diagnostic retention — 1.69.3

Real pending VPS cleanup is complete via PR296/1.69.2. Correct the nested snapshot serialization loss, retain the last bounded redacted network diagnostic after cleanup, and verify retention with the real Mongo coordinator. Historical missing content is not reconstructed or treated as root-cause evidence.

## AD2-P transfer follow-up — 1.69.2

Use a compact derived helper artifact for removal upgrades and compress dedicated image streams to recover over slow links. Keep source provenance, pinning, capacity and existing cleanup guards. PR295/1.69.1 has deployed; the actual pending VPS removal and initial NFS diagnosis remain open until target-side evidence is read.

## AD2-P recovery follow-up — 1.69.1, 2026-11-02

Repair VPS enrollment/removal recovery: wait for private SSH listeners, retain mount diagnostics, update verified helpers before storage and when an older cleanup helper needs upgrading, cancel stale revisions without changing replacement routing, and remove empty failed installs without requiring NFS. Partial or unknown old-host provisioning still requires cleanup. Validation and production outcome are tracked in the release PR.

## AD2-P implementation — 1.69.0, 2026-11-02

AD2-P1–P5 implementation and isolated two-host/fresh-VM acceptance are complete in core1.69.0. [Runbook and evidence](VPS_LIFECYCLE_AUTOMATION.md) cover automatic enrollment, rolling updates, physical moves, shared-state/outage checks and offline removal. Final exact-head CI and existing production rollout/identity/provider gates are tracked in the release PR. Earlier PLANNED entries below record the design baseline; they do not supersede this status. Infrastructure HA/PITR gates remain independent.

## AD2-P — VPS lifecycle tự động, 2026-11-02

Yêu cầu mới: nhập thông tin VPS một lần, tự cài dependency/helper, build/deploy ISMD5, cấu hình shared state/network và gia nhập Load Balancer; Sửa & Rebuild, Chi tiết/kiểm tra kết nối và Xóa tự drain/leave/cleanup. Đây là mở rộng Capacity Center sau v1 AD1–AD6, không chỉ sửa host inventory. Chi tiết: [VPS_LIFECYCLE_AUTOMATION.md](VPS_LIFECYCLE_AUTOMATION.md).

Thứ tự của phần bổ sung: **AD2-P1 Registry/CRUD/jobs → AD2-P2 Bootstrap/rebuild → AD2-P3 Multi-VPS LB admission → AD2-P4 Edit/move/remove → AD2-P5 Nghiệm thu/rollout**. Tất cả còn PLANNED. Controller A/B hiện tại không tự trở thành N VPS; shared files/addon packages, Mongo/Redis, Socket.IO/queue/migration semantics phải được tự cấu hình và kiểm chứng trước nhận traffic.

Sau một lần xác nhận create/rebuild/delete, task chạy độc lập browser, có progress, checkpoint/retry/rollback phù hợp. Xóa theo exact ownership manifest sau drain và kiểm consumer/data; host offline giữ cleanup_pending, không báo đã dọn sạch. Giữ tài nguyên không thuộc ISMD5, dữ liệu chung/backup retention và control node cuối. Không tự kích hoạt topology production hoặc gọi HA/PITR đạt chỉ từ cập nhật kế hoạch. Giữ trạng thái/evidence của AD1–AD6 và các thay đổi 1.68.0 hiện có.

## Admin Operations và Studio — 1.68.0, 2026-11-01

Chủ dự án đã yêu cầu thực hiện AD1–AD6 cùng đợt, sau đó bổ sung Studio Giao diện và CKEditor. AD0 được đo lại trên VPS1/VPS2; các module đã triển khai trên worktree VPS2 và đang qua gate release. Chi tiết, hạn chế coverage và bằng chứng: [ROADMAP_ADMIN_OPERATIONS.md](ROADMAP_ADMIN_OPERATIONS.md), [ADMIN_OPERATIONS.md](ADMIN_OPERATIONS.md), [LAYOUT_STUDIO_PRO.md](LAYOUT_STUDIO_PRO.md).

| Phần | Trạng thái mã | Gate còn lại trước khi gọi deployed |
| --- | --- | --- |
| AD0 | Baseline/two-host resource/collector budget đã đo | Đo lại tài nguyên trước build production |
| AD1 | Tổng quan, collector/BFF/socket, 8 KPI, freshness, quyền | Exact-head CI/runtime |
| AD2 | Capacity/host inventory/history/lease/cleanup preview | Exact-head CI/runtime, cấu hình host helper |
| AD3 | Redis Inspector, CAS/TTL, server metrics, history | Exact-head CI/runtime |
| AD4 Performance | Query shapes/pool/currentOp/replica/oplog/history | Exact-head CI/runtime; capability phụ thuộc topology/quyền |
| AD4 Recovery/PITR | BLOCKED riêng | Consistent backup, oplog/offsite, full-service/timestamp restore drill |
| AD5 | Branch/PR/draft merge/drift/CVE/private staging | Nghiệm thu staging cuối, exact-head CI/runtime |
| AD6 | Browser storage/IDB/Cache/SW/opt-in diagnostics | Exact-head CI/runtime |
| Studio | CKEditor5/code/canvas, layers/properties/undo/preview/audit | Browser 12/12 PASS; exact-head CI/runtime |

R8/HA vẫn PAUSED. Full CI chỉ theo yêu cầu rõ. Các mục lịch sử bên dưới không thay đổi trạng thái tự động.

## API monitoring tab styling — 1.67.1, 2026-11-01

Production screenshot review found the initial Live button retained primary styling after selecting another API tab. Use native Metronic nav-item/nav-link styling and verify the selected underline, text distinction and ARIA state across the real browser matrix. Complete VPS checks, exact-head CI and normal deployment before closing this follow-up. VPS Fast CI1213PASS/0FAIL/0SKIP and real Chromium2PASS/0FAIL/0SKIP; all12layouts verify all four selected-tab styles/ARIA. Exact-head GitHub and production evidence belong to the release PR. No Full CI or Android/Leader Scanner source changes.

## API/cache video review follow-up — 1.67.0, 2026-11-01

Owner explicitly requested all necessary review fixes in one increment, then added unified Advanced API monitoring/management, actual JSON details with adjacent copy, grouped catalogue and corrected history: Redis deadlines/recovery and expired cleanup, socket-only cache monitoring, OpenAPI/cursor count contracts and actual web/PWA dashboard BFF consumption. Shared addon visibility/entitlement services remain authoritative. See [API_CACHE_COMPLETION.md](API_CACHE_COMPLETION.md). VPS targeted/Redis/Mongo/browser gates, exact-head GitHub CI and release/runtime evidence are required before completion; no Full CI. Do not start unrelated roadmap/native/Leader Scanner work.

## Grouped Admin navigation — 1.66.0, 2026-11-01

System now groups monitoring/incidents, logs, tasks/schedules, email, releases and backups. Advanced System groups infrastructure/defense, database, data/storage, integrations, module maintenance and development. Permissions appears under Users; the existing PWA/TWA settings appear under Website. Feature URLs, grants, API and editor semantics remain unchanged. Context help retains existing direct links. Navigation uses a desktop sidebar and a mobile drawer, with an Advanced tools catalog as default instead of opening the source editor. Only the selected Advanced renderer dependencies load. See [ADMIN_GROUPED_NAVIGATION.md](ADMIN_GROUPED_NAVIGATION.md); exact-head CI and production evidence belong to the release PR. No Full CI requested.

## Admin device trust / Docker / tracing — 2026-10-29

Current requested increment 1.65.0: trusted-device entry verification including Passkey, Docker under Advanced System, and Trace & Performance fixes. Complete related VPS checks, exact-head CI, merge and runtime verification before another roadmap item. See [ADMIN_DEVICE_TRUST.md](ADMIN_DEVICE_TRUST.md). Previous Table-record-only modal scope and unlimited full-Admin editor policy remain in force; native/Android work is excluded.

## Table record modal scope — 2026-10-29

Complete 1.64.2: restore inline editors and restrict modals to record edits originating from a Table; verify workspace and table behavior, CI and production before another increment. See [TABLE_RECORD_EDITORS.md](TABLE_RECORD_EDITORS.md). Leader Scanner and Android application changes remain excluded.

## Admin editor follow-up — 2026-10-29

Complete 1.64.1: full-Admin editor policy, authorized protected-document editing, accurate read-only reasons and inline Code Editor. Preserve modal behavior elsewhere and finish related VPS/CI/runtime verification before another increment. Runbook: [ADMIN_EDITOR_POLICY.md](ADMIN_EDITOR_POLICY.md).

## ISMD5 addon limits and modal editors — 2026-10-29

Requested increment: core 1.64 / File Manager 1.4, durable limits for installed/future addons and modal editors throughout ISMD5. Implementation and operational plan: [ADDON_LIMITS_AND_MODALS.md](ADDON_LIMITS_AND_MODALS.md). Complete the exact-head CI and production rollout before any further roadmap increment. Existing native/Android roadmap work is outside this change.

## ISMD5 audit follow-up — 2026-10-28

The 1.63.3 fix set is documented in [ISMD5_AUDIT_FIXES.md](ISMD5_AUDIT_FIXES.md). Monaco is now rebuilt from ESM with DOMPurify 3.4.17, with browser worker/XSS evidence; dependency audit reports zero. Multi-node consistent backup/PITR needs a separate distributed drain and database backup design; current in-app backup explicitly supports one application node. After normal release, upgrade immutable installed inspector/File Manager packages and verify their actual versions. Leader Scanner and Android apps are outside this audit.

## UI8 — visual and performance · 2026-10-27

UI9 regression and rollout evidence: [UI9_REGRESSION_RELEASE.md](UI9_REGRESSION_RELEASE.md). Exact-head CI, screenshot review and deployment evidence are recorded in the UI9 PR; no Full CI or physical-phone acceptance is implied.

UI7 User, PWA and Addon work: see [UI7_USER_PWA_ADDONS.md](UI7_USER_PWA_ADDONS.md). Existing installed composite packages require the normal administrator upgrade flow after deployment; deployment and runtime evidence belong to the completion PR. UI9 remains separate.

UI8 is performed before UI7 by owner request. Responsive skeleton cascade, keyboard focus, Analytics ApexCharts theme/reduced motion and cleanup, Admin KeenIcons and auth stylesheet release cache keys are covered by the targeted browser gates and [UI8_VISUAL_PERFORMANCE.md](UI8_VISUAL_PERFORMANCE.md). Performance measurements are fixture baselines, not a claimed production speedup; final CI and deployment evidence belongs to the PR. After UI7, review new User/PWA/Addon screens again before UI9 certification. No Full CI requested.

## Code Editor publication merge ownership — 2026-10-27

The general Fast-CI auto-merger skips editor/<24-hex-id> branches so the Code Editor release worker retains exclusive ownership of its stricter all-triggered-CI, exact-head merge and production verification. CI/deploy evidence belongs in the release PR; no Full CI requested.

## Code Editor PTY and EJS — 2026-10-27

Add a real PTY and locally served xterm.js with direct keyboard input, resize and Ctrl+C, secured per-session Socket.IO input and bounded offline workspace. Add EJS HTML/JavaScript highlighting; retain Node debugger, CSS/JS validation and explicit draft import/publish. Python 3 and nano added to the runtime image. Full browser, security, Docker and deployment evidence belongs in the release PR. No Full CI requested.

## Code editor Git / terminal / debugger — 2026-10-27

Adds readonly deployed-versus-draft Monaco diffs, latest20 deployed commits and confirmed per-file discard. Explicit Push GitHub remains batch-only. Account-private disposable offline Docker workspace supports a persistent pipe shell (stdin/output, restart), explicit revision-checked text import with history, and real Node.js Inspector breakpoints/continue/pause/step/call stack/local variables/evaluation. system.write is required alongside layout.code for execution; recent-auth/CSRF/audit precede actions. Bounded resources/lifetime, no host credentials/socket/production writable mounts, owner-private Socket.IO and cleanup. Node.js debugging only; no PHP/Xdebug/browser/production attach or full TTY claim. vi/en Core guide updated. Image adds Bash/Git/PHP CLI; deploy syncs the fixed tools helper. Runbook docs/CODE_EDITOR_TOOLS.md. Exact test/CI/deploy/runtime evidence belongs to feature PR; no Full CI requested.

## Code editor batch publication — 2026-10-27

Owner request: move editor to Advanced System; clickable / → services → addons breadcrumbs; Save stays draft-only, one explicit Push GitHub submits all saved changed files. Adds host-isolated source checks, PR/exact-head CI/guarded merge/existing production rollout and owner-private receipts/live status. vi/en ten-part Core guide included. Runtime/GitHub acceptance must be verified in the feature PR; implementation is not release evidence. No Full CI requested. See CODE_EDITOR_PUBLISH.md.

## Code editor v1 — 2026-10-27

New System → Code editor uses locally hosted Monaco in the existing Metronic Admin lifecycle. Account-private persistent source drafts support file/folder creation, multi-file Dropzone upload, rename/move/copy, file/ZIP download, staged ZIP extraction, multi-tab editing, syntax diagnostics/format where supported, project text search, revision conflict protection and ten prior versions per path. Uses layout.code on every API/vendor read, recent-auth/CSRF/audit intent on writes and the existing private addons_data volume. Source drafts do not execute, patch running source or deploy; the source-copy scope is documented in CODE_EDITOR_V1.md. Single application node only; PHP lint is conditional on an installed CLI and no PHP is added to the production image.

Separate feature from UI7/UI8/UI9. Browser fixture covers vi/en × light/dark ×320/390/1280 with actual Monaco, models/tabs/check/format/save/conflict/history/departure and isolated Mongo; additional real prompts, Dropzone/ZIP, upload-size and permission boundaries are included. Filesystem tests cover CAS races, owner isolation, symlink/traversal, ZIP cleanup, history and seed exclusions. Final local/Fast CI, exact-head GitHub CI and main/deployment/runtime evidence must be checked in this feature PR; implementation alone is not deployed acceptance. No Full CI or physical-phone certification.

## UI6 — Admin component adoption · 2026-10-26

Verified GitHub/VPS2/production baseline b676b4fb1ae74de0cb32ed9a6482887a9d96eb83. Adopt UI1–UI5 across the34 Admin views and21 Core sections through an explicit, owned Admin boundary, plus7 DB workbench/governance modes. Dynamic Select2/model synchronization is silent; FormValidation retains unnamed/dynamic native constraints and native-backed date validation; Core Events preserves browser-local→UTC conversion after Flatpickr changes the input type. Hidden settings panes cannot remount during global hydrate/resume. Source/code/credential semantics, all API/CSRF/ACL/recent-auth/financial and UI3 paging owners remain intact.

Concrete integrations: Website logo/ICO preview→Save/Cancel/PWA conversion, installer ZIP and automation/data-transfer imports through selection-only Dropzone, advisory User password meter, Feature Flag CSV Tagify, shared OCR/diagnostics Clipboard, semantic Website/Layout tabs and Core/DB keyboard/ARIA navigation. Late Core/Addon owners, favicon decoding and removed fragments release their resources. Guide controls updated in vi/en. UI6_ADMIN_ADOPTION.md and UI6_ADMIN_INVENTORY.json record dispositions/source evidence; exact final local/head CI/main/deploy/runtime evidence belongs to the UI6 PR. Read matrix covers all declared sections at vi/en ×light/dark ×320/390/1280; targeted fixtures intercept mutations instead of changing customer/provider state. No Full CI or physical phone.

This request explicitly authorizes the whole UI6 phase in one turn. UI7 User/PWA/installed Addon runtime, UI8 polish/performance and UI9 broader regression/certification remain separate; do not start UI7 automatically.

## UI5 — component foundation complete · 2026-10-26

Continue from verified main/production96af31abc (Clipboard PR240; CI/main/deploy success and production-asset matrix12/12). This completion adds lifecycle-owned Dropzone selection, KTImageInput preview/cancel and Quill rich text, plus real Profile avatar Save/Cancel and Layout Studio multiple assets/rich-block draft integration. Upload transport remains the existing App.request/CSRF/ACL path; known successes are removed before explicit retry, pending reads stop on departure, and submitted writes retain server completion semantics. Source code editors remain intact; rich insertion is explicit and does not publish. Existing Toast/SweetAlert/Clipboard remain shared. vi/en, dark/light,320/390/1280, native fallback and scoped i18n are covered.

UI5 is the reusable feedback/copy/upload/image/editor foundation from UI0–UI9, not blanket migration of every Admin or Addon field. Broad Admin adoption is UI6; User/PWA/Addons adoption is UI7. Runbook docs/UI5_MEDIA.md. Exact final local/GitHub/deploy/runtime evidence is recorded in the completion PR; no Full CI or phone/customer/provider acceptance. Next phase UI6 waits for the owner; this request explicitly authorizes completing all UI5 in one turn and supersedes the earlier one-increment continuation limit.

## UI5-1 — shared Clipboard · 2026-10-26

Fresh GitHub/main, VPS2 and production baseline229bb071 verified. Existing Toast/SweetAlert helpers retained. Add App.copyText plus App.ui-owned declarative copy buttons: current value after secret confirmation, native Clipboard API with actual bundled ClipboardJS fallback, truthful denied-copy feedback, focus/selection/scroll restoration, busy/abort/late-result cleanup and vi/en messages. Initial integrations: once-visible API-key secret and Affiliate link; API-key cleanup unmounts the copy owner and clears the secret. No backend/ACL/recent-auth/CSRF/financial changes or new dependency.

Actual-vendor Chromium and actual app fixture cover locale/theme/viewport, permission denial, missing API/plugin, secret cancellation/departure and repeated mount/unmount. Dedicated Mongo37239/app_ci_ui5/directConnection only; API-key creation transport intercepted to inspect CSRF/payload, no backend key created. Fast CI, exact-head GitHub and release/runtime evidence recorded in PR. No Full CI, real-phone or production customer/provider mutation. Runbook UI5_CLIPBOARD.md.

This is UI5-1, not all UI5. Next core increment: Dropzone upload adapter, followed by image/editor ownership; do not automatically start it in the same turn.

## UI4 trusted-submit follow-up · 2026-10-26

Credential Browser CI exposed a real Chromium trusted-click submit regression after PR238: reentrant requestSubmit at the submit event microtask checkpoint is ignored. Defer the valid replay to the next task and recheck owner/revision/submitter there. Keep CAPTCHA execution, auth APIs and duplicate/reset/edit/departure guards. The unchanged existing login-methods browser test now passes its actual fixture registration/CAPTCHA action/redirect flow. Add a trusted pointer submit to the 12-combination UI4 matrix and run that matrix in Credential Browser CI whenever ui-forms.js changes. This follow-up changes a workflow, so merge manually only after all exact-head checks pass; no Full CI. See UI4_METRONIC_FORMS.md and the follow-up PR for rollout evidence.

## UI4 — reusable Metronic form/input foundation · 2026-10-26

Fresh main/VPS2/production baseline 58d4792827d35bfccea1d602945f5b159031c251 verified; existing Android worktrees and release tools untouched. UI4 adds explicit lifecycle adapters for bundled Autosize, Bootstrap Maxlength, Select2, Flatpickr, Inputmask, Tagify, FormValidation and KTPasswordMeter, using the existing App.ui owner. Registration/profile are initial real integrations. vi/en inline feedback, invalid-field focus/ARIA, calendar-local date/time, modal dropdown/calendar ownership, reset and destruction are covered. Existing API/CSRF/recent-auth/backend rules retained; password score is advisory.

Real vendor Chromium matrix: 12/12 vi/en × light/dark ×320/390/1280, 20 lifecycle cycles each; no duplicate vendor DOM/window resize handlers, external ownership retained, native fallback and original submitter preserved. Real register/profile fixture uses Mongo37219/app_ci_ui4/directConnection; registration transport is intercepted after recording CSRF/payload, profile tabs exercise real AJAX teardown/remount. Fixture nofile limit corrected before the successful run; earlier failed attempts are not PASS. No production customer-data/provider mutation or physical-phone acceptance. Page i18n tests and Fast CI/exact-head GitHub/deploy/runtime remain distinct gates, recorded in the release PR. No Full CI.

Runbook: [UI4_METRONIC_FORMS.md](UI4_METRONIC_FORMS.md). UI4 is the reusable forms foundation; broad Admin adoption remains UI6, feedback/upload/editor UI5 and User/PWA/Addons UI7. Original UI0 roadmap is UI0–UI9 (not UI0–UI6). Do not automatically begin another phase.

## UI3-40 — remaining Admin and user-flow integration · 2026-10-26

Fresh GitHub main, VPS2 source and production Git/container/readiness matched 5e89781662ed120020286e30873bc122de362926 before work. No overlapping PR/deploy; unrelated Android worktrees untouched. Worktree ui3-completion-20261026 and dedicated Mongo37179 replica ui3-completion40 with directConnection=true only; no production fixture data. Removed only three clean, released worktrees owned by prior UI3 stages to recover development capacity.

Updates: grant-aware controls, local read Retry, GET cancellation, live-event/watch acknowledgement ordering, departed-confirmation guards and late-result suppression. Release Smoke now returns cleanup synchronously, cancels reads, rejects superseded snapshots, exposes local retry and prevents overlapping run submissions. Submitted deployment/smoke writes keep their server completion semantics. Existing backend grants and provider behavior retained. Recent versions12, changes30, initial managed history20/client retained30, CI jobs3/steps40 and log tails are bounded snapshots, not full histories. Providers/gates are fixed sets; no artificial cursor on these summaries. vi/en System guide updated.

Analytics IP/visitor history gains opt-in server page/limit with stable createdAt/_id sorting, totals and remoteTable10/80% in the detail view; legacy callers without page retain arrays. Read generations, per-detail ownership and early pager cleanup prevent stale rendering and cancel requests. Existing analytics.read tracking policy is preserved rather than inventing analytics.write. Configs follow settings.write and reject departed delete confirmations. User/Wallet/Deposits/Shop/Affiliate read ownership and late notifications are isolated per view; cancelled recent authentication cannot submit wallet/deposit mutations. Shop navigation uses Metronic Nav Tabs. Backend money/ledger/replay/receipt/ACL rules unchanged.

Final targeted units 86/86 PASS. Exact Fast CI and GitHub gates belong to the release PR. Dedicated Chromium matrix covers Updates/Smoke/Audit/Configs/Users plus paged Analytics history, vi/en x light/dark x320/390/1280, safe text, real API pages, Retry, abort/cleanup, departed rollback confirmation and reader/outsider denial. Real Wallet/Deposits/Shop/Affiliate business regressions were expanded to the same12 combinations, including reauth/cancellation, live updates and lost committed-response retry. Viewport-independent counters reset between fixture cases; production limits are unchanged. Final Admin Chromium matrix: 12/12 combinations PASS, including real Socket.IO-before-HTTP/watch ordering; earlier failed harness attempts are not PASS.

Read-only production desktop review used an existing authenticated browser session at1363x936: Analytics, Updates, Health, Capacity, Release Smoke, Audit, Emails, Outbox, Cron, Docker, Tasks, Backups, Operations, Configs, Languages, Notifications and Layout rendered without document overflow. This is baseline visual evidence, not a mobile matrix or validation of unreleased changes. The Metronic theme menu now has a Chromium interaction regression across full and AJAX navigation; the production interaction check follows deployment. No customer financial/provider actions or Full CI dispatched.

Installed Addons: actual18 enabled package records plus versions/digests and immutable archives captured read-only, verified and copied into the disposable fixture. Inventory: docs/UI3_INSTALLED_ADDONS_20261026.md and JSON source-file hashes. The exact installed sources pass 216 entry/internal-navigation combinations (18 packages × vi/en × light/dark × 320/390/1280), including visible internal table headers/responsive wrappers and post-tab error/overflow checks. Provider submissions and destructive operations remain intentionally outside visual acceptance; existing module business tests remain regression gates. Targeted Addon unit regressions pass 141/141 with no skip. UI3 closes only after exact-head CI and production verification.

## UI3-39 — System Health snapshot/lifecycle acceptance · 2026-10-25

Fresh GitHub/main, VPS2 and production4ebbc1a9ac8b79728cb55818dc5bbaca1f5c8905 verified; no overlapping PR/deploy. Health adds local snapshot Retry, aborts superseded/departed GETs and rejects HTTP/watch acknowledgements older than live health/log updates. Watch generations invalidate hidden/disconnected/departed acknowledgements; transient busy acknowledgements do not report offline. SMTP action and guidance reflect system.write while backend ACL/audit/cooldown/shared verification remain unchanged. Submitted SMTP checks keep completion semantics; late results cannot toast or render a departed view. vi/en guide updated.

Classification: five service/resource cards plus one runtime snapshot; recent errors are at most8 groups from the latest50 stored records within24 hours (memory fallback retained), not complete error history or totals. Existing realtime error cap8 remains. No fake API cursor/infinite pager on these bounded snapshots. Open Logs remains the route to more history. Backend diagnostic bounds, credentials redaction, cache/resource thresholds and provider behavior unchanged.

Dedicated Mongo37169/app_ci_ui3_health39, memory cache/default disabled cluster transport. Chromium vi/en ×light/dark ×320/390/1280 covers11 fixture errors→8 groups, long safe text, no HTTP polling, Retry, old HTTP/ACK/log ordering, read abort/listener cleanup, real permission-scoped health subscriptions, valid-CSRF reader/outsider denial and actual SMTP route/audit with controlled verify transport. No email sent, production fixtures or live provider calls. Unit SMTP sharing/redaction/resource checks and Fast CI are additional gates; release PR records exact-head GitHub/deploy/runtime evidence. Production authenticated visual/live SMTP UI acceptance remains separate. No Full CI.

Next Admin: Updates/Release Smoke, then route-specific Audit/Website Configs/Analytics evidence; other-system integration and actual installed Addons remain later. No manual production image/cache cleanup this stage.

## UI3-38 — System Tasks paging/realtime acceptance · 2026-10-25

Fresh main/VPS2/production83460abd626040ae8ff5a0efc846fe19097bfab2 verified; concurrent Android PR232 merged to9f0b5926a56358e76c43237d71adb9d09569fe7a while inventory ran. This worktree starts from that merged main; no Android sources/worktrees are edited. Its existing CI/deploy pipeline completed/success; production Git/container/readiness now9f0b592 with8.1GB free, verified before this release. No manual production image/cache cleanup performed this stage. System Tasks history retains one App.ui.remoteTable cursor owner (10 rows,80%, retained-data pagination; existing30-day configurable retention). Summary remains a bounded snapshot; socket payload covers latest50 tasks. Older loaded rows require explicit Refresh; no claim that all history is live.

Add summary Retry/Refresh and read cancellation. Newer socket data supersedes old HTTP/watch acknowledgements; pending initial history reconciles a new head and overlays latest progress. Fix empty-to-first-task and retention-empty transitions. Same-head progress does not reset loaded cursors. Teardown aborts summary/pager reads and removes socket/visibility listeners. Task worker lease/status/event/audit/ACL/backend APIs unchanged. Long titles/messages wrap at320px; vi/en guide documents scope and refresh.

Dedicated Mongo37159/app_ci_ui3_tasks38, memory cache/default disabled cluster transport; no production fixtures or actual backup/export jobs. Chromium vi/en ×light/dark ×320/390/1280 checks27-row cursor traversal,503/Retry, summary failure/Retry, safe text/long names, late HTTP ordering, real task start/update/success, empty-to-live transition, scoped reader/outsider sockets and HTTP, abort/cleanup. Exact-head Fast/GitHub/deploy/runtime evidence belongs to release PR; authenticated production visual remains separate. No Full CI.

Fresh remaining Admin inventory: Tasks addressed here; Health has bounded8 recent error groups plus runtime/service snapshots and still needs read/SMTP grant/Retry/lifecycle matrix; Updates has retained history/CI/log snapshots and pending-confirmation/cleanup review; Release Smoke is a fixed provider/gate set with matrix still open. Audit, Website Configs and Analytics already have helper candidates but still need route-specific acceptance evidence, not a blanket PASS. Admin Users/Wallet/Shop/Affiliate integration remains after Admin. Installed Addons are not inventoried from examples or a historical count.

## UI3-37 — SEO load/preview/confirmation lifecycle · 2026-10-25

Fresh main/VPS2/production9a5095894960e858d6536bd46c2e21cfcdb70713 verified; no overlapping UI3 PR/deploy. SEO subscribes before awaiting initial state, so initial-load departure cannot install late socket listeners. Superseded loads abort and existing load generation/draft-epoch safeguards remain. Failed state loads expose local Retry while retaining the current draft. Read-only preview/validate POSTs share read cancellation; cleanup removes sockets/guards and cancels reads. Restore confirmation is rechecked after departure before submitting a mutation. Submitted save/publish/restore writes keep existing idempotency/unknown-result semantics. Backend CAS, signed preview receipts, recent-auth, SSRF rules, audit transactions and ACL unchanged.

Classification: published-version history is a retained20-entry snapshot, not complete history. Pages/redirects are bounded100-entry configuration editors (128KB document); diagnostics has two crawler resources and page analysis11 fixed checks. No artificial API cursor/infinite pager on these bounded configuration/results. vi/en workflow/history help makes the scope and cleanup behavior explicit.

Dedicated replica fixture Mongo37149 with directConnection prevents driver discovery from reaching another session; databases app_ci_ui3_seo37/app_ci_seo_browser/app_ci_seo_manager only. Existing SEO real transaction/HTTP and browser business regression are gates, plus Chromium vi/en ×light/dark ×320/390/1280 for retained20 history, safe text, reader/outsider ACL, Retry and pending initial/preview/restore-confirmation cleanup. Inspector public transport is controlled loopback in business regressions; authenticated production visual and real crawler/provider acceptance remain separate. No Full CI.

Production capacity: unused UI3-34 imageb75c836 and six exact linked cache records verified by timestamp/chain removed, preserving current9a50958 and rollback798d4c8; no global prune or production volumes/data deletion. Prior Android Automation40193312333 failed Mongo/API step; log connector remains unavailable, not counted as PASS or declared unrelated. Exact-head Fast/GitHub/deploy/runtime evidence belongs in release PR. Next: re-inventory other unaccepted Admin tables before non-Admin integrations; installed Addons remain last.

## UI3-36 — SLO/Capacity snapshot lifecycle · 2026-10-25

Fresh GitHub/main, VPS2 and production798d4c8507fd78d778321848c2af6c99c74ec6f6 verified; no overlapping UI3 PR/deploy. Fix unsupported config type json→object that rejected valid threshold saves, and the save busy flag that prevented its follow-up snapshot request. Refresh supersedes/aborts old reads; newer socket events supersede old HTTP and watch acknowledgements. Snapshot Retry/loading, immediate teardown and socket/visibility cleanup preserve drafts and existing system.read/system.write/recent-auth/audit rules. Submitted saves retain completion semantics and cannot refresh/toast a departed view. No browser polling or backend metric/alert/aggregation changes.

The SLO table has exactly5 fixed service groups. Cluster snapshot is already bounded to64 nodes by services/clusterCapacity.js (65th detects overflow), with150s staleness and24h node TTL; UI now states the limit and warns when limited. This is not full node history or server pagination. Baseline shows an aggregate of the existing bounded2016-sample query, not a history table. Tables retain local horizontal scrolling at320px. No artificial remote/infinite pager for these live bounded snapshots. vi/en guide updated.

Dedicated Mongo37139/app_ci_ui3_capacity36 and app_ci_slo_capacity; memory cache/default disabled cluster transport, no production fixture writes or load tests. Chromium matrix vi/en ×light/dark ×320/390/1280 covers65 fixture nodes/overflow, safe text, save/reload, read-only and denied API/socket grants, Retry, live ordering, draft retention and abort/cleanup. Real service/HTTP/socket and existing browser regression gates run on VPS2; exact-head Fast/GitHub/runtime evidence is recorded in the release PR. Authenticated production visual and real multi-node HA acceptance remain separate. No Full CI.

Production capacity recovered952MB→2.4GB by removing only unused UI3-33 image152d22a and six exact linked cache records verified against its build timestamp/chain; current798d4c8 and rollbackb75c836 retained. No global prune or volume/data deletion. Next Admin: SEO, then other unaccepted Admin tables; broader integrations and installed Addons remain later.

## UI3-35 — Security Defense paging and realtime lifecycle · 2026-10-25

Fresh GitHub/main, VPS2 and production b75c836f2ce8f5fd29860229ec28ca36da1e1834 verified; no overlapping UI3 PR/deploy. PR176 remains closed without merge; Product Catalog205 and Governance210 are merged. Quarantines and persisted defense events now have independent server _id cursors (10 rows, 80%, shared App.ui.remoteTable). Legacy dashboard arrays remain compatible; active quarantine expiry filtering and existing release/Cloudflare cleanup stay intact. Defense events use the existing configurable securityDefense retention (default30 days); they are not a bounded snapshot. Summary/history60 remains an explicit bounded exception, including the existing in-process quarantine-cache metric rather than a new database total.

Browser polling is removed. The existing five-second server evaluation emits sanitized permission-scoped security:defense:metrics; it updates the summary without resetting loaded cursors or unsaved forms. Persisted-event invalidations/reconnect still refresh. Summary Retry, generation ordering, read abort, pager teardown and socket listener cleanup reject obsolete HTTP results. Existing policy/scoring/quarantine/expiry/audit/ACL and submitted-write completion semantics remain unchanged; no real provider calls are made by fixture tests. vi/en help documents paging, Retry, realtime and cleanup.

Acceptance uses only dedicated Mongo37129/app_ci_ui3_defense35, memory cache and controlled Cloudflare transport. Matrix covers vi/en ×light/dark ×320/390/1280, more than100 records per list, invalid cursors, safe text, retry/empty, grants with valid CSRF, real scoped sockets, draft preservation and late-response cleanup. Actual policy/baseline/quarantine/release and sanitized Cloudflare config are exercised; Cloudflare edge enforcement and authenticated production visual remain separate gates. Fixture Mongo initially stopped with FTDC FileStreamFailed; restarted only this owned fixture before rerunning, with failures preserved in logs. No Full CI.

Production capacity: removed only unused UI3-32 image (a394f49) and its six individually verified build-cache records, preserving current b75c836 and rollback152d22a; no global prune or production volume/data deletion. Free space recovered from966MB to2.4GB before deployment. Exact-head Fast/GitHub/deploy/runtime evidence belongs to the release PR. Next Admin: SLO/Capacity, then SEO and other unaccepted Admin tables; non-Admin integration and installed Addons remain later.

## UI3-34 — Offsite inventory/actions · 2026-10-25

Fresh main/VPS2/production152d22a1dd2111b7c574f5a63b3351d9d45b696d confirmed; no overlapping UI3 PR/deploy. Offsite inventory adds native S3 pages (MaxKeys10, opaque continuation scoped to endpoint/region/bucket/prefix) through one App.ui.remoteTable/80% owner. The visible list follows provider page order, explicitly not newest-first. Existing no-query legacy array, newest-first retention, encryption/import/verification/operation-lock/audit/ACL remain unchanged. Filtered-empty provider pages advance within one30s read budget; repeated tokens fail. HTTP close cancels the provider read and destroys its client.

List/re-list, Refresh, settings save and tab cleanup destroy pending pager reads and reject stale rows. Destination save clears old inventory; row actions serialize duplicate submissions; successful delete/prune updates rows. Submitted mutations keep their existing completion semantics. Embedded reader controls remain backups.read with no write actions; no new realtime event/polling.

Dedicated disposable Mongo37119 and loopback HTTP S3 fixture only. Chromium vi/en ×light/dark ×320/390/1280, actual AWS SDK MaxKeys/token/XML transport, settings/HEAD/delete/prune and valid-CSRF API ACL are fixture gates. Import/verify services are controlled receipts; they do not certify remote decryption/restore. Separate units exercise real authenticated encryption/tamper rejection and legacy retention ordering. Live production offsite provider/restore and authenticated production visual remain separate. Next Admin stage: Security Defense, then SLO/Capacity, SEO and other unaccepted Admin tables. No Full CI.

## UI3-33 — Local backup inventory and DR view lifecycle · 2026-10-25

Fresh main/VPS2/production a394f492bbb7ab39ddb1a98b9737729e153134f8 verified; no overlapping UI3 PR/deploy. Local inventory adds a backward-compatible cursor response (10 rows, safe backup-ID cursor) while the no-query legacy API remains an array for recovery/retention consumers. The inventory page enumerates directory IDs but reads metadata/sizes only its selected page; existing DR status and legacy consumers still retain their existing full inventory scans. UI uses one App.ui.remoteTable/80% owner with Retry. Departure/Refresh cancels DR status, local page, inspect and embedded offsite reads; stale results cannot append to a newer view. Submitted writes keep existing completion semantics. Reader controls reflect backups.write; download/read APIs and restore/maintenance/recent-auth/operation-lock/audit safeguards remain unchanged. DR is a bounded status snapshot, not a paged history; no existing backup realtime event, explicit Refresh only.

Dedicated disposable Mongo37109 and worktree-local backup fixtures; no production fixture writes or real offsite calls. Full Chromium12/12 vi/en ×light/dark ×320/390/1280 PASS, including safe text, server pages,503/Retry, reader UI/API ACL with valid CSRF, pending DR/list/offsite teardown, real local delete/cancel and restore-prompt cancellation. DR status/drill and inspect/download are controlled in the new matrix; existing DR browser and actual BSON backup/restore/checksum rollback regression PASS2/2 separately. Provider/production authenticated visual and full live DR restoration remain separate acceptance gates.

Next Admin stage: Offsite inventory/actions, then Security Defense, SLO/Capacity, SEO and other unaccepted Admin tables. Offsite list still uses its legacy response and is not certified as remote pagination here. No Full CI.

## UI3-32 — Cron paging/preview lifecycle · 2026-10-25

Fresh GitHub/main, VPS2 and production baseline 9ac4dc034ec91458c2d0a44f4e28919631fadce3 confirmed; no overlapping UI3 PR/deploy. Jobs and nested run history retain one App.ui.remoteTable cursor owner each, 10 rows and 80% threshold. Preview POST is a read-only calculation: superseded/reset/departed requests are aborted and late responses rejected. Reader controls reflect cron.write without changing backend ACL; deleting a job destroys its open history pager and removes the history row. Refresh job list preserves the form draft and closes nested histories. Cron has no existing realtime event; this stage keeps explicit refresh instead of claiming socket updates or introducing polling. Backend schedule/lease/audit/HTTP/retention semantics unchanged.

Dedicated disposable Mongo loopback37099, app_ci_ui3_cron32 and regression app_ci_core_cron only; no production test writes or external HTTP requests (Cron HTTP transport mocked). Existing lease/race integration accepts this explicit fixture port while retaining the default27017 CI path. Production authenticated visual and real scheduled-host execution acceptance remain separate. Next Admin stage: Backups/DR; Security Defense, SLO/Capacity, SEO and the rest remain open. No Full CI.

## UI3-31 — Operations monitor/diagnostics lifecycle · 2026-10-25

Baseline main/VPS2/production7548013 verified, no overlapping UI3 PR/deploy. Operations returns teardown immediately; snapshot Retry/reconnect, read cancellation, socket-before-HTTP ordering and grant-aware controls retain existing APIs/settings/audit. Monitor is one latest snapshot; Preflight is a fixed set of environment/storage/Mongo/setup/updater/SMTP checks, not growing history, so no fake cursor/infinite pager is introduced. Isolated Mongo37089 and controlled health/backup probes only. Production authenticated visual acceptance remains separate. Next Admin: Cron/Backups. No FullCI. Production storage963MB at baseline requires the existing deploy storage gate; no global manual prune/volume deletion.

## UI3-30 — Outbox paging/detail lifecycle · 2026-10-25

Baseline GitHub/main, VPS2 and production7c6b66b verified; no active UI3 PR/deploy. Outbox returns cleanup before the initial page resolves and cancels old detail requests on selection, modal close and teardown. Reader actions reflect email.write without changing server ACL. Existing remoteTable cursor10/80%, permission-scoped email:outbox/reconnect refresh, encrypted payload handling and backend delivery/lease/audit rules stay intact. Acceptance uses dedicated Mongo37079 and local SMTP transport fixture only; no production messages/data. Next Admin: Operations diagnostics/monitor acceptance, then Cron/Backups. No FullCI; authenticated production visual acceptance remains separate.

## UI3-29 — Docker inventory and history lifecycle · 2026-10-25

Baseline main/VPS2/production 1b159d3 verified. Remove duplicate initial inventory reload; unchanged watch acknowledgements update summary without resetting the pager, and transient watch busy no longer marks a healthy host offline. Operation history heading wraps on narrow screens. All three existing cursor owners, APIs, owner-scoped history, grants and mutation safeguards remain intact. Dedicated Mongo fixture port 37069 and Chromium vi/en × light/dark × 320/390/1280, related Docker regressions and Fast CI are release gates; final evidence recorded in release PR. Next Admin priority: Admin Operations / Outbox. Production authenticated visual acceptance remains separate. No Full CI.

## Android Agent 0.6.20 — browser OAuth2 PKCE · 2026-10-25

Postman OAuth2 adds explicit Authorization Code + PKCE S256 through the system browser, fixed private redirect URI com.ismd5.agent:/oauth2/callback, random per-session state/verifier, strict callback matching and one-shot HTTPS token exchange. Public clients omit secrets; existing Basic/body credentials remain explicit test-client options. Authorization URL and token URL are bound to the encrypted token receipt; code/verifier remain memory-only. Cancel, expiry and Activity destruction discard the browser session; process-death recovery, browser provider acceptance, discovery/OIDC and automatic refresh remain separate. Existing request draft, encrypted environments, navigation and signing identity retained. Native tests/build/lint, Fast CI, exact-head Android Agent CI and signed VPS2 publication are release gates. No Full CI.

## Android Agent 0.6.19 — OAuth2 token grants · 2026-10-25

Postman adds explicit HTTPS client_credentials and refresh_token requests, client_secret_basic/client_secret_post/public-refresh authentication, encrypted named profiles/token receipts, expiry/scope metadata and confirmed application to one selected environment variable. Returned token config binding is checked before reuse; refresh rotation is retained, while failures never silently overwrite an applied environment token. No redirects/TLS override/automatic retry or automatic refresh. Browser authorization-code/PKCE, gRPC and scripting remain future work. Preserve 0.6.18 navigation/updater changes. Native tests/build/lint, Fast/Android Agent CI and VPS2 signing/publish are release gates; physical/provider acceptance remains separate. No Full CI.

## UI3-28 — Explorer initialization / Workbench acceptance · 2026-10-25

Explorer collections wait for valid metadata and use the correct database scope for explicit URLs and Retry; initial request teardown is available immediately. Query/index usage paging and DB3/DB5 guardrails are verified on isolated fixtures before release. Existing APIs/permissions/mutations unchanged. Final Fast CI/GitHub/main/runtime evidence belongs to the release PR. Next Admin priority: Docker Inventory and operations; no Full CI.

## UI3-27 — Database Documents paging/lifecycle · 2026-10-25

Documents and deleted snapshots use shared remote cursor pagers (10 rows, 80%, abort/retry/cleanup). Closing details or switching records aborts old history and rejects late responses. No backend/ACL/masking/CAS/transaction change. Isolated Chromium matrix, DB2 CRUD/rollback regression and Fast CI are release gates; exact-head GitHub/main/deploy evidence recorded in the release PR. Remaining Admin inventory: docs/UI3_ADMIN_ACCEPTANCE.md. No Full CI.

## Push fallback i18n scope — 2026-10-25

The background Service Worker requests a fixed public push scope containing only the two generic notification fallback strings. No page token or complete dictionary is needed; arbitrary key query parameters cannot expand this scope. Announcement template iframes also keep the full catalog inside the server VM and export only keys referenced by the rendered document. Completes the caller audit for page-scoped frontend i18n. No Full CI.

## Page-scoped frontend i18n — 2026-10-25

HTML responses now embed the translations referenced by their core page scripts and dependencies instead of the complete server catalog. AJAX page fragments include the retained shell and apply their scope before scripts execute, without a translations request per navigation. The refresh API requires a signed, account-bound page scope (24 hours); missing/tampered/cross-account scopes and revoked Admin access fail closed. Old full-catalog browser caches are cleared, current page dictionaries replace previous scopes, and delayed refresh responses cannot overwrite a newer page. Core JSON remains inert and script-safe; language management and backend translations retain the full catalog server-side. VPS2: 14 targeted unit/HTTP tests and isolated real-Mongo Chromium vi/en at 390/1280 PASS, including wallet/shop AJAX without dictionary requests and Admin/guest isolation. GitHub CI/merge/deploy evidence is recorded in the release PR. No Full CI.

## Android Agent 0.6.17 — foreground WebSocket client · 2026-10-24

Postman → More actions → WebSocket adds explicit ws/wss connect, templated headers/URL using the active encrypted environment, text and Base64 binary send/receive, handshake status, bounded in-memory events with confirmed clipboard export, and separately encrypted saved connection profiles. Leaving the screen cancels the socket; stale callbacks cannot change a newer session. No auto-connect/reconnect/replay, TLS override, Socket.IO application protocol, script or gRPC support. Fast/Android Agent CI, native tests/lint/build and signed VPS2 publish are release gates; physical-phone/live-provider acceptance is separate. No Full CI.

## UI3-26 — Admin Database Governance · 2026-10-25

Live baseline main/VPS2/production b64e53a verified before work. Admin inventory: [UI3_ADMIN_ACCEPTANCE.md](UI3_ADMIN_ACCEPTANCE.md). Approvals and sanitized audit lists move to one App.ui.remoteTable cursor owner per active table (10 rows, 80%, signal, retry and teardown); existing scoped API, two-person restoration and transaction rules stay intact. Isolated Mongo/Chromium matrix and DB4 regression, local Fast CI and exact-head GitHub checks are release gates. Other Admin tables, then User/Wallet/Shop/Affiliate integration, then installed Addons remain open. No Full CI.

## Android Agent 0.6.16 — Postman workspace · 2026-10-24

Fix Android regex template substitution by escaping both closing braces. Footer order is Connection, Network Inspector, Notifications, Postman, Automation, Settings; existing settings/update deep links keep their meaning. API editor uses native Params/Headers/Body/Authorization/Tests/Settings tabs and response Body/Headers/Tests tabs with status, duration, decoded byte count, JSON formatting and explicit clipboard confirmation. Save/select named encrypted environments, keep the API draft while switching to local automation, accept JSON array bodies, and group secondary actions in a menu. OAuth2 code/PKCE, WebSocket/gRPC and JavaScript scripting remain unimplemented. Targeted JVM/native rendering, lint/build, Fast CI and exact-head Android Agent CI are release gates; physical-device acceptance is separate. No Full CI.

## Native A4 consent and recovery checks — 2026-10-24

Nine operator-driven API35 checks passed on the legacy0.5.0/code12→0.5.1/code13 chain: notification denial, install-source withholding, corrupt cached APK rejection, normal-UI redownload, real percent/MB rendering, installer Cancel and explicit retry, installed-byte/signer checks, benign marker retention and guest reopen. Two download errors and startup/capture limitations are retained; root cause unresolved. A4 remains OPEN for physical/account/provider/current13-close/signing gates; A5 not started. No runtime/APK/feed change or Full CI. See docs/ANDROID_A4_UPDATE_CONSENT.md.

## Native A4 foreground updater acceptance — 2026-10-24

Actual API35 emulator upgrade0.5.0/code12→0.5.1/code13 through the public HTTPS feed, app download, normal install-source permission and Android Update confirmation PASS. Installed bytes/signer independently verified; first-install time and a benign local marker retained; reopen and manual check report current and remove the downloaded cache. Operator-driven positive-path evidence, not physical-phone/authenticated-session or negative-matrix certification. System label Application and progress/close/cancel/deny device checks remain follow-up items. See docs/ANDROID_A4_UPDATER_ACCEPTANCE.md. No APK/source runtime change or Full CI.

## Native A4 unattended emulator acceptance — 2026-10-24

Resolved the emulator acceptance blockage with a fresh software-rendered API35 AVD and a fail-closed guest smoke runner. The unchanged0.5.1-Morphe APK completed12/12 checks unattended, exit0, no cleanup errors or observed ANR. Verified public DAL, Android domain verification and implicit App Link delivery. Added ten runner regressions and Fast CI selection; preserved earlier failures. Physical-phone/authenticated/provider/update-installer acceptance remains pending. See docs/ANDROID_A4_STABLE_EMULATOR.md. No Full CI.

## Native A4 fresh-install path — 2026-10-24

Owner accepts fresh installation without retaining old native app data. Continue with the preserved Morphe review signer and package com.ismd5.app; original A3 signer recovery is no longer a blocker for this path. First A3 Dashboard increment is implemented; broader Admin API migration remains incremental. A4 starts with verified APK/device tooling and real Android emulator evidence, not a claim of physical-phone or authenticated/provider acceptance. See docs/ANDROID_A4_ACCEPTANCE.md and docs/ANDROID_A4_EMULATOR.md. No Full CI.

## A3 native recovery on VPS2 — 2026-10-24

Source and toolchain verified on isrsa/myapp after repository transfer. Added host doctor/isolated build with explicit original-A3 vs preserved-review signer profiles, fail-closed missing/mismatched key checks, environment-only signing passwords and APK/source receipts. Preserved the existing review key with a local byte-verified backup; original A3 private key is still unavailable, so no old-A3 in-place upgrade or binding rotation is claimed. See docs/ANDROID_A3_RECOVERY.md. Related/native/Fast CI evidence is recorded in the recovery PR; no Full CI.

## Native Android 0.5.1-Morphe — 2026-10-23

Closing the update download screen now clears automatic installer handoff without cancelling the foreground transfer. Reopening a completed download requires an explicit Install tap. Added a regression for closing during download, completion and reopening. Version code 13; retains the existing VPS2 review signer. Original A3 key recovery and required GitHub CI remain release blockers; no old-A3 uninstall/data reset, assetlinks rotation or Full CI.

## Native Android 0.5.0-Morphe — 2026-10-23

Applied the approved Morphe appearance to the Compose native app: light/dark/system modes, saved accent, gradient cards, rounded fields/buttons and permission-filtered floating group navigation. Server siteName and existing A3 auth/Admin actions are retained. Added bounded HTTPS update checks, foreground download with percent/MB, SHA-256/package/version/current-signer verification and Android's normal installation confirmation. No silent installation. See docs/ANDROID_NATIVE_MORPHE.md.

The old A3 signing key from VPS3 has not been recovered. The VPS2 review APK uses its existing debug signer and cannot update the old A3 in place; the pinned original certificate and website assetlinks are unchanged. Device install-over-A3/passkey acceptance remains blocked on that key. New-build updates require the same new signer. Build/unit/lint, rendered UI and Fast CI evidence are recorded in the PR; no Full CI requested.

## Android Agent 0.6.5 — shell launch lifetime and select fields · 2026-10-21

Fixes a launch-stage failure possible after successful ADB authentication: libadb3.1.1 can throw on normal remote shell closure, including InputStream.available() called by Kotlin readBytes(). The starter now opens the persistent interactive shell service first, writes the one validated fixed background command, and keeps that stream alive while waiting for the verified shell-UID IUiShell Binder. It never waits for shell EOF. Cleanup runs after success/cancellation/timeout and cannot mask a verified handoff. Open/write rejection still fails; dispatch is never blindly replayed, and an absent Binder never reports Ready. The encrypted pairing identity and signing certificate are retained.

The real-library CI fixture also exposed an upstream lost-notification race: AdbConnection sent OPEN before entering its wait monitor. A fast OKAY could be missed and a subsequent disconnect misreported as remote rejection. The local source patch holds the stream monitor before OPEN, records acknowledgement state, loops through spurious wakeups and times out after10s. Only AdbConnection is replaced; the pinned upstream3.1.1 AAR checksum is verified and exactly its original connection and nested Builder classes are stripped during build. Pairing, TLS and native SPAKE2 remain upstream. BSD/Apache notices ship in APK assets. Regressions cover immediate acknowledgements across25 opens, spurious wakeups and no-ack timeout. The initial PR head failed these newly added transport checks on CI; the corrected exact-head result is the release gate.

Select controls now render one rounded full-width field with a transparent selected child, an explicit chevron, reserved text space and themed dropdown. This fixes the opaque selected row covering all but the right edge of the field, affecting both control mode and image interval. Day/night native rendering checks cover the field fill and visible arrow.

VPS2 acceptance uses the actual libadb connection/stream classes against a loopback ADB protocol peer: normal-close reproduction, interactive command dispatch/lifetime, rejected service and missing Binder acknowledgement. This fixture is not physical adbd/SPAKE2 acceptance. Native build/unit/lint, Fast CI and exact-head GitHub gates are recorded in the release PR. Publish the signed update in the protected https://test.quangit.pro Build Center. Install over0.6.4 without clearing app data; physical-phone startup and stop/start acceptance remain pending. No Full CI.

## Android Agent 0.6.4 — conditional pairing settings and detached startup · 2026-10-21

Removes the always-visible Pairing notifications button. The ADB dialog checks notification permission/app/channel/group blocking, HIGH importance and observable Do Not Disturb state. A warning and Notification settings button appear only when that state can prevent a heads-up. Returning from Settings rechecks the dialog. App blocking opens app notification settings; otherwise the existing pairing channel is opened. No new channel bypasses user choices. Android does not expose every OEM-specific popup switch, so HIGH cannot certify that Samsung will display a banner.

Pre-dispatch authentication rejection now retries the same saved identity up to three times, covering a possible post-pair authorization race without pairing again; persistent rejection remains explicit. The fixed app_process starter now uses Android system nohup/setsid and redirects standard descriptors, keeping the bridge separate from the short-lived ADB shell. The first attachment can take up to15s, with one launch only; no replay follows an uncertain launch. Saved encrypted RSA identity is reused. A post-pair startup failure explicitly says pairing/key storage succeeded and directs the user to Start server without another code. Local fixed diagnoses distinguish discovery, connection, authorization rejection, launch and attachment without exposing exception text or secrets.

VPS2 ismd502 builds/tests the APK with Java17/SDK35/Gradle8.9. Native acceptance includes49 tests, encrypted-identity/TLS regressions, first-start delay/cancellation/no-replay and conditional settings UI. Exact-head build/lint/Fast CI, signing/HTTPS checksum and runtime evidence belong to the Agent PR. Physical-phone initial pairing, stop/start without a new code, OEM heads-up and ui.inspect remain pending until the signed0.6.4 is installed. No Full CI. S7 source merged separately in #149.

## Android Automation S7 — continuous batches · 2026-10-21

Adds owner/session-bound batches for selected registered devices, pinned enabled script revisions, parallelism 1–3, offline wait/skip, next-connection starts, per-device metadata and explicit Stop. The supervised continuous runner removes total runtime, step, repeat and sleep quotas, including QuickJS CPU duration. It renews leases and remains cancellable; expired/revoked sessions, changed/disabled scripts and unknown device outcomes terminate affected work without replay. Legacy direct Run remains bounded; choose the batch runner for continuous execution. Server/process restarts mark interrupted in-flight jobs UNKNOWN. Queued jobs may continue only while the original authorization is valid.

Development/test and APK builds now use VPS2 ismd502, isolated worktree and disposable loopback Mongo. S6 merged at 767027a; S7 local/CI/runtime release evidence belongs to the S7 PR. Agent 0.6.3 pairing/startup and conditional heads-up settings repair remain the next authorized task. No Full CI. Runbook: docs/ANDROID_AUTOMATION_S7.md.

## Android Automation S6 — package library · 2026-10-21

Completes the #145 foundation with .aapkg import/export, disabled new-ID copies, owner/recipient package library, retained immutable revisions, sharing/revocation, recent-auth/CSRF/CAS, vi/en UI and cursor10/80% Socket.IO updates. Source catalog permissions remain S3 administrator-wide; package access is separate. Runbook: docs/ANDROID_AUTOMATION_S6.md. Unit/Mongo/browser/Fast CI and exact-head release/runtime evidence belong to the completion PR. No APK or Full CI; S7 and reported Agent startup/popup repair remain next in this request.

## Android Agent 0.6.3 — reuse ADB pairing and fence startup · 2026-10-21

Open Wireless debugging now opens Android Settings without beginning another pairing session. Pair remains explicit; Start server and app-open restoration reuse the encrypted 0.6.1/0.6.2 RSA identity and discover the current local CONNECT port. No pairing-key rotation, configuration reset or new authorization is performed by Start. Android forgetting/revoking the paired device, clearing app data or invalidating the Keystore still requires pairing again.

Startup retries transient discovery/connection failures at most three times before dispatch; it never automatically repeats a shell launch after an uncertain outcome. Each launch carries an in-memory nonce checked by the shell-only provider; Stop/cancellation/expiry rejects late attachment. Embedded Ready uses the actual verified IUiShell binder, independent of external Shizuku SDK state. AgentService processes pending inspection/connection when control first becomes ready.

Native regressions cover first-connection discovery/port races, saved-identity startup paths, bounded failure, no launch replay, cancellation, Settings without pairing, existing binder isolation and control dispatch. Related/Fast CI and exact-head Android build/unit/lint are release gates. Physical S4/S5 acceptance and stop/restart without a new code must be recorded separately after installing the signed 0.6.3 APK. No Full CI; no S6/S7 changes.

## Android Automation S4/S5 review — 2026-10-21

S4 baseline #142 is deployed at 72204691a36caed5592d7531891d15b61831f42c. This review fixes optional-else editing/round-trip, unique read output names, malformed-tree handling, pending-property preservation, metadata fields and busy-state locking. S5 #143 was policy-only; the review supplies owner-scoped management UI/API, session/revision-bound execution, interval scheduling, durable replay-fenced HMAC webhooks, encrypted rotation, CAS and cross-process claims through the existing S2 runner/leases. Related unit/Mongo/browser acceptance, exact-head Fast CI and deployment/runtime evidence are gates tracked in the review PR. S3 release evidence remains #141. No Full CI/APK edits; first-attempt ADB issue stays deferred. S6/S7 remain separate. Runbooks: ANDROID_AUTOMATION_S4_VISUAL_BUILDER.md and ANDROID_AUTOMATION_S5.md.

## Android Agent 0.6.1 — pairing heads-up and ADB identity repair · 2026-10-21

Pairing uses a HIGH-importance heads-up channel and alerts again when a local pairing port becomes available; duplicate discovery/progress updates stay quiet. Legacy explicit importance/block choices and Android notification/DND/OEM settings are respected. A Pairing notifications shortcut opens the channel settings. No overlay/full-screen permission. The current six-digit code is entered through notification reply while the Android code dialog stays open.

The former non-exportable AndroidKeyStore RSA identity is replaced with software RSA compatible with Conscrypt TLS and libadb raw RSA authentication, encrypted using an AndroidKeyStore AES-GCM wrapping key in app-private no-backup storage. It is never included in configuration export, backup, logs or Dashboard; config/signing identity remain compatible. After updating, use Pair once to register the new ADB identity; the old Android pairing entry may be forgotten manually. New service advertisements invalidate cached ports while resolving. Pairing failures distinguish busy, key, TLS, closed port, timeout and protocol exchange without claiming the code must be wrong; no secret exception messages are displayed.

Native regression includes real loopback mutual TLS1.3 through the library key manager/Conscrypt with a reloaded encrypted identity, matching TLS exporter binding, raw ADB authentication, ciphertext tamper rejection, notification channel/alert transitions, safe diagnoses and cancel/startup fencing. This is not a physical adbd/SPAKE2/OEM acceptance claim; verify the signed APK on the reported phone. VPS Fast CI and exact-head Android/GitHub/release evidence belong to the PR. No Full CI.

## Android Agent 0.6.0 — ADB Wireless and compact controls · 2026-10-21

Pair/Open Wireless debugging now starts local pairing-service discovery before accepting a six-digit notification reply. No pairing/connection port fields; service loss removes the reply action. Successful pairing automatically discovers the connection port and starts the Agent-scoped bridge, confirming Ready only after backend startup; bounded retries, cancellation/expiry/generation guards and replay fences remain. Only local advertised ADB services are used. Codes never enter saved config, logs or Dashboard.

UI uses Switch for boolean choices, ADB Wireless/Shizuku backend labels, View Elements, server URL/token in Settings and recycled selected-app rows with icons, package/version/type/details/removal. Long operational descriptions are removed from the app UI; docs retain setup/limits. Configuration format/keys and update signing identity remain compatible.

Text input keeps the selected system keyboard. Enable Agent Accessibility once for input alongside any control backend: Android13+ Accessibility input connection; Android11/12 standard editable-node insertion. Unsupported editors fail explicitly, uncertain results are not replayed, and no command selects Agent Keyboard. Existing legacy Agent Keyboard users may choose their normal keyboard once through Settings → Choose keyboard. The old IME component remains for update compatibility, but is no longer a remote-input fallback.

Native tests cover discovery-gated replies, auto-start/readiness, bounded failure/cancel/expiry, keyboard preservation and compact UI/app details. VPS related/Fast CI plus exact-head Android build/unit/lint and runtime evidence are recorded in the release PR. Physical-phone pairing, OEM/secure/custom-editor and background acceptance remain pending. No Full CI.

## Android Agent 0.5.1 — notification pairing · 2026-10-21

Wireless-debugging pairing now uses an explicit notification reply while Android Settings keeps the pairing-code window open. Agent opens Settings after starting a three-minute foreground pairing session; it discovers only the local _adb-tls-pairing._tcp port. Enter six digits, or port:code in the same notification when mDNS is unavailable. Reply/cancel intents target a non-exported service and carry a per-session nonce; expired/superseded replies are rejected and duplicate sends are ignored while busy. Codes are not saved, logged, exported or sent to Dashboard. Notification permission/channel is checked, replies require unlock on Android 12+, and the service is not restarted after process death. Success is reported in the notification; return to Agent to Start embedded service. Physical-phone/OEM pairing acceptance remains pending; native tests/build/lint, Fast CI, signed APK and exact-head/runtime evidence belong to the release PR. No Full CI.

## Android Agent APK gate follow-up · 2026-10-20

PR128 was automatically merged by the pre-existing Fast-CI-only bot before the Android job completed. Server/transport/browser checks passed and runtime e6b7677 is healthy, but its APK test job failed loading Android Conscrypt JNI in the Linux Robolectric JVM. Follow-up uses OpenJDK Conscrypt only for unit tests, retains Android Conscrypt in the APK, adds full failure reports and caches external binder handoff when changing modes. Auto Merge now waits for both named Android jobs on the exact latest head and re-evaluates after Android Agent completion; skipped/missing/failed APK jobs cannot authorize merging. Full CI remains explicit-only. Final native/CI/deploy evidence belongs to the follow-up PR.

## Android Agent 0.5.0 — selectable control and reliability · 2026-10-20

App-scoped embedded Shizuku 13 Binder protocol starts via an on-device paired ADB transport; only the Agent UID and fixed UiShellService are accepted. This is a restricted Agent backend, not a replacement manager for other Shizuku apps. Pairing and start are inside Agent, Android 11+ primary user; no separate Shizuku app is required. Accessibility Service is selectable with explicit Android consent, and external Shizuku remains a compatibility option. Switching requires Dashboard/control Off; no action retries across backends.

Screenshot interval Select: 500/1000/2000/3000/5000/10000ms, default1000, minimum capture-start spacing while watched. Separate capture worker gives queued actions priority; capture and network delays may increase observed spacing. Config v3 imports v1/v2, saves backend/interval, excludes the ADB pairing identity and never enables imported session intent. Local connection/control choices restore on app open; Android permission, Wireless debugging and foreground/OEM limits still apply.

Fixes Unicode IME with hidden keyboard views, bounded focus readiness and no late queued commit after timeout. Old element locators are validated against a fresh tree, rather than failing solely because the previous snapshot is older than5s. Stable IDs allow changing labels; package/class/bounds and uniqueness still fence moved targets. Safe error codes and unknown outcomes are relayed to Dashboard toasts. Physical-phone pairing, Accessibility/editor coverage, background/OEM/reboot and latency acceptance remain PENDING.

Dashboard adds recent-auth/permission-gated device deletion and separate/all history clearing. Revoke remains distinct. Device deletion invalidates the token, disconnects and erases device/network/notification data. Clearing erases visible history and sensitive metadata but retains minimal bounded replay/deduplication receipts until TTL, and preserves security audit. Active commands block command-history clearing. Serialized data/control operations prevent queued writes recreating erased history. No Full CI. Local/GitHub/APK/runtime evidence must be recorded in the release PR before claiming release.

## Android Agent 0.4.0 — grouped UI and selected-app notifications · 2026-10-20

Native day/night UI with header, four footer tabs, grouped cards and Radio/Select controls. Installed-app picker searches accent-insensitive names/packages, shows logos/version/type/details and supports up to50 selections, retaining choices across filters. Inspector supports multiple apps as an explicitly identified package group; it does not infer per-flow app attribution. Version2 encrypted configuration imports version1 and saves app selections; import leaves forwarding disabled.

Notifications require explicit selection, On and Android Notification access. Only newly posted selected-app title/text is forwarded through the authenticated connection. RAM queue200, batches20, ACK/retry/deduplication, credential binding and immediate pruning on deselection/disable. Dashboard live history has permission checks, encrypted text at rest, cursor20/filter/detail, TTL7days/cap5,000. Android-redacted OTP/private content is not bypassed. Physical-device notification/OEM/background acceptance remains PENDING; test/CI/runtime evidence is recorded in the release PR. No Full CI.

IMPORTANT: the temporary signing key for Agent0.2/0.3 was not preserved. Export the old configuration BEFORE uninstalling, install0.4, import, then grant permissions again. A new durable private Agent development key is stored outside Git; see ANDROID_DEVICE_AGENT.md. This APK cannot update the old signature in place.

## Android Agent 0.3.0 — Network Inspector and saved configuration · 2026-10-20

Per-app local VPN forwards TCP/UDP through pinned HevSocks5Tunnel 2.19.1 plus an authenticated loopback relay. Observes connection metadata, public DNS/SNI and ClientHello/ServerHello versions; HTTPS bodies remain encrypted, QUIC is UDP metadata and ECH may hide names. Dashboard has realtime metadata, server cursor pagination/filter/export and stop control. History is capped at 7 days/5,000 flows per device; capture tracks 500 flows/session. Raw PCAP is device-local, capped at 10 MiB and exported after stopping. UI action IDs are temporal correlations, not causal proof. Configuration drafts auto-save with Android Keystore AES-GCM; JSON import/export is versioned, bounded and validated, export includes the token, and import never auto-connects or starts VPN. Android foreground/VPN/package/Keystore and background acceptance on a physical phone remains PENDING. No Full CI. Test/CI/runtime/APK evidence: release PR and ANDROID_DEVICE_AGENT.md.

## Android element feedback · 2026-10-20

Dashboard draws numbered element bounds over the responsive screenshot, matching the element list and highlighting hovered/focused elements. Clicks request one element refresh after 5 seconds, deferred while a command is busy and canceled when leaving the view. Terminal device results produce deduplicated success/error toasts; UNKNOWN remains explicitly unknown. Agent APK 0.2.0 is unchanged. Chromium vi/en desktop/mobile and Fast CI evidence plus exact-head CI/deploy are recorded in the release PR. Physical-phone acceptance remains pending; no Full CI.

## Android Device Agent — source + APK, device acceptance pending · 2026-10-20

Separate Shizuku application `com.ismd5.agent` 0.2.0 (versionCode2), UI hierarchy snapshot/tap/swipe/Back/Home/Recent, Unicode Agent IME and JPEG screen updates while watched. Admin Android tab uses shared Socket.IO, hashed per-device enrollment tokens, android.read/write grants, single-session lease, one command in flight, durable request replay fences, UNKNOWN outcomes and 7-day sanitized history. No arbitrary remote shell. Setup/limits/rollback: [ANDROID_DEVICE_AGENT.md](ANDROID_DEVICE_AGENT.md).

APK assembleDebug and lintDebug PASS (0 errors, 2 warnings), v2 signature verified, minSDK30/target35; SHA256 `68adf7ffe9b6a382d8d30ad1c9a517a6a1a49ab3f2f3188baf7c233e399293dc`. Five protocol tests and isolated Mongo + real Socket.IO acceptance PASS. Fast CI/browser/GitHub/release evidence is recorded in the release PR. Android physical-device install, Shizuku screenshot/element/IME/background/reboot acceptance still PENDING; image updates are not WebRTC video. Single app process only; no HA relay. No Full CI.

## Table Infinite Scroll — Phase 2 (Issue #104) · 2026-10-17

- [x] Bắt đầu kiểm kê bằng script và tài liệu [TABLE_PAGINATION_PHASE2.md](TABLE_PAGINATION_PHASE2.md).
- [x] Triển khai source cho Email Outbox: cursor API + Infinite Scroll 80% và unit tests (chờ GitHub CI/merge).
- [ ] Kiểm kê/chuẩn hóa mọi bảng Admin/User/Addons/Android, chuyển fetch-all lớn sang server paging và nghiệm thu browser/mobile.
- [ ] Virtual Scrolling khi cần dựa trên đo đạc và QA a11y.
- [ ] Nghiệm thu, merge/deploy, xác minh runtime của từng đợt; Issue #104 chỉ đóng khi toàn bộ checklist PASS.

## Android auth UI refinement — 2026-10-17

Native 0.2.1-A2 (versionCode3) replaces default Material colors and stacked equal-weight buttons with a navy/teal light/dark palette, ISMD5 wordmark, readable page headings, a bounded 480dp form card, rounded inputs and distinct primary/secondary actions. Password visibility toggles are localized, do not persist state and remain disabled during mutations. Remember-session has a single full-row checkbox semantics target; recovery is adjacent. Secondary verification/session tools are expandable. CAPTCHA remains available when enabled by the server; no provider/session/backend policy changes. Font scaling, keyboard/insets and long content use flexible dimensions and scrolling; physical Android visual/accessibility acceptance remains pending.

Native build/lint/test/signature evidence is recorded at the release PR and docs/ANDROID_A2_AUTH.md. A3 Admin Dashboard and A4 physical-device/live-provider acceptance remain separate. No Full CI.

## Android native — hạ tầng build VPS3 · 2026-10-16

## Android A2 — xác thực native · 2026-10-16

A2 triển khai Compose vi/en login/register/forgot/reset/verify, 2FA/phê duyệt, forced password, Keystore vault/remember, logout/thu hồi/reconnect và CAPTCHA browser ticket proof dùng một lần. Native-dev versionCode2, chữ ký debug ổn định riêng, App Links/DAL tách TWA; release variant vẫn tắt. [Phạm vi, runbook và giới hạn](ANDROID_A2_AUTH.md), Issue [#90](https://github.com/isbase64/myapp/issues/90). Exact-head CI/merge/deploy/runtime và APK evidence được ghi ở PR phát hành. Không Full CI. A3 Dashboard và A4 Android thật/live CAPTCHA/Keystore/App Links verification vẫn PENDING; không đánh dấu UI thiết bị PASS.


Issue [#81](https://github.com/isbase64/myapp/issues/81): builder headless Kotlin/Compose tạm trên VPS3, sẽ chuyển VPS2 khi có. Toolchain + smoke APK Compose đã PASS trên VPS3 (build/lint/signature/manifest; lint 0 lỗi/4 cảnh báo); [runbook](ANDROID_NATIVE_BUILDER.md). A1 [#88](https://github.com/isbase64/myapp/issues/88) contract API/nền Android đã triển khai và kiểm chứng trên VPS3; [phạm vi/evidence](ANDROID_A1_CONTRACT.md). A2 đăng nhập/đăng ký/quên mật khẩu đã triển khai, đang chờ gate CI/phát hành ở PR #91; A3 Admin Dashboard và A4 nghiệm thu native vẫn PENDING. Không dùng nghiệm thu navigation web hay APK smoke để chứng nhận các chức năng này.

## Menu & Đặt món — F1–F6 · 2026-10-16

[Detailed roadmap and acceptance](FOOD_ORDER_UPGRADE.md). F1 released in PR #82, installed addon 1.9.0 verified; addon subsequently disabled by an administrative action (live ordering acceptance pending); F2 RELEASED in PR #85, runtime 8b12bb7 and installed addon 1.10.0 verified; disabled state preserved (production/device interaction acceptance pending); F3 menu management, F4 orders/tables, F5 analytics/feedback, F6 acceptance/package rollout PLANNED. Existing features must be reused. Release evidence and runtime are separate gates.

## Docker D4 — CODE_IMPLEMENTED / SANDBOX_TESTED / PR_REVIEW · 2026-10-15

Issue [#62](https://github.com/isbase64/myapp/issues/62) on merged D1–D3. Separate Compose build-only vs Build & Update with default-deny host policy, source SHA/ID fences, async host worker durable receipt/log, SystemTask linkage, resource/deploy locks, healthcheck and image rollback. Live sandbox build/update/build-fail/health-fail rollback PASS; volume preserved, test cleaned. Host production agent/policy not installed; D5 PLANNED; Full CI not run. [Runbook](DOCKER_ADMIN_D4.md).

## Docker D3 — IMPLEMENTED / PR_REVIEW / NOT DEPLOYED · 2026-10-15

Issue [#61](https://github.com/isbase64/myapp/issues/61) on merged D1/D2: admin-only allowlisted Start/Stop/Restart with preview/confirmation/recent-auth, immutable ID, host policy default-deny, durable receipts, deploy lock, owner audit/history/reconcile, Metronic vi/en. Isolated real Docker start/restart/stop PASS with no production changes. D4–D5 remain PLANNED; PR/CI acceptance separate. [Runbook](DOCKER_ADMIN_D3.md).

## Docker D2 — REVIEW / NOT DEPLOYED · 2026-10-15

Issue [#60](https://github.com/isbase64/myapp/issues/60) on top of D1 merge: read-only per-container details, Docker CPU/RAM sampling, bounded stdout/stderr tail and Socket.IO viewer with docker.logs, pause/search/download, vi/en, lifecycle cleanup. D3–D5 remain PLANNED; no host script rollout or production writes. Evidence in D2 PR. [Runbook](DOCKER_ADMIN_D2.md).

## Docker management D1 — REVIEW / NOT DEPLOYED · 2026-10-15

Epic [#58](https://github.com/isbase64/myapp/issues/58), D1 [#59](https://github.com/isbase64/myapp/issues/59): PR riêng cho inventory read-only, docker.read, host agent 100/page, API, Socket.IO watch và Metronic vi/en. Local test + Fast CI/PR evidence theo Issue/PR, chưa cấp quyền thao tác D2–D4, D5 multi-host vẫn PLANNED. Chưa đồng bộ host agent hay deploy production. Runbook: [DOCKER_ADMIN_D1.md](DOCKER_ADMIN_D1.md).
<!-- N3–N7 approval/merge batch: PR #52–#56, owner approval 2026-10-15; runtime evidence is tracked separately. -->
## Roadmap chuẩn hóa điều hướng toàn domain — N1–N8 (Codex) · 2026-10-14

**Trạng thái: N1–N7 DEPLOYED; N8 WEB_ACCEPTED / ANDROID_SEPARATE.** [Epic #40](https://github.com/isbase64/myapp/issues/40) · [Lộ trình chi tiết và hướng dẫn Codex](NAVIGATION_N1_N8.md).

| Phần | Mục tiêu                                 | Issue                                              | Phụ thuộc  | Tình trạng |
| ---- | ---------------------------------------- | -------------------------------------------------- | ---------- | ---------- |
| N1   | Kiểm kê route, layout, CSP               | [#41](https://github.com/isbase64/myapp/issues/41) | —          | VERIFIED   |
| N2   | Backend HTML fragment contract           | [#42](https://github.com/isbase64/myapp/issues/42) | N1         | DEPLOYED   |
| N3   | App.navigate/loadPage frontend lifecycle | [#43](https://github.com/isbase64/myapp/issues/43) | N1, N2     | DEPLOYED  |
| N4   | Protected Admin, Mobile, Wallet, Shop    | [#44](https://github.com/isbase64/myapp/issues/44) | N3         | DEPLOYED    |
| N5   | Profile, Public và Personal Profile      | [#45](https://github.com/isbase64/myapp/issues/45) | N3         | DEPLOYED    |
| N6   | Addons tự động tích hợp loadPage         | [#46](https://github.com/isbase64/myapp/issues/46) | N2, N3, N5 | DEPLOYED    |
| N7   | Cross-layout/CSP an toàn và UX           | [#47](https://github.com/isbase64/myapp/issues/47) | N4, N5, N6 | DEPLOYED    |
| N8   | QA, staging, production rollout/rollback | [#48](https://github.com/isbase64/myapp/issues/48) | N1–N7      | WEB_ACCEPTED |

**Quy tắc:** mỗi N# = một Issue và PR riêng để giao Codex; kiểm tra baseline từ PR #35, giữ native fallback khi khác CSP/layout/auth/download, dùng Metronic 8.2.1 + i18n, test liên quan + Fast CI; **không chạy Full CI hoặc deploy production nếu chưa được yêu cầu/duyệt**. N8 có thể xây test matrix sớm nhưng chỉ đóng khi các bước phụ thuộc đã được nghiệm thu.

---

## Website page loader options — 2026-10-14

- [x] Two user-editable page-loading effects under Website → Basic and validated DB-backed persistence.
- [x] Timeout warning 12s with Reload/Wait; improved skeleton on phones/dark mode.
- [x] Regression coverage for both modes and viewports; Fast CI, no Full CI.
- [ ] Owner visual acceptance of chosen mode on physical Android/PWA after deploy.

## Complete cross-layout navigation — 2026-10-14

- [x] Keep header/sidebar/mobile footer visible on AJAX route loading and test 390/1280.
- [x] Audit Personal Profile standalone homepage and protected/profile/appearance CSP boundaries.
- [ ] Plan secure unified app shell/CSP compatibility for profile/addon routes before claiming 100% same-domain AJAX.
- [ ] Validate exact user-reported route pair in authenticated PWA/TWA.

## Global loadPage navigation — 2026-10-14

- [x] Standardize same-domain anchors and JS navigation with App.navigate/loadPage centrally.
- [x] Fix hash/Back/Forward, title, stale requests and CSP/full document fallback.
- [x] Keep auth, file downloads, external, language, OAuth as full-page exceptions.
- [x] Add unit + Chromium regressions; do not run Full CI.
- [ ] Device acceptance on real Android PWA/TWA and complex addon page lifecycle after deploy.

## Android release signing QA #6 — 2026-10-14

- [x] Diagnose signed release failure (Bubblewrap CLI obsolete SDK root path validation).
- [x] Replace Bubblewrap build with Gradle + supported signing tools, validate keystore alias and signatures, add unit smoke tests.
- [ ] Run fresh manual `release_signed` workflow on merged main and verify signed APK/AAB artifacts.
- [ ] Test signed release TWA/assetlinks on real Android and archive stable keystore backup.

## Android QA Debug #4 follow-up (2026-10-14)

- [x] Fix minSdkVersion mismatch (API 23 -> 24) and add regression test.
- [ ] Manually rerun `qa_debug` using merged main and confirm Gradle build, APK signature verification and GitHub artifact.
- [ ] Test debug APK on physical Android 7+ device; signed APK needs stable keystore and SHA-256.

## Android M4 signing and QA (2026-10-14)

- [x] Fix Bubblewrap interactive first-run on GitHub Actions QA.
- [x] Document VPS3 Docker JDK 17 key creation, fingerprint and secrets.
- [ ] Rerun manual Android QA Debug until APK artifact is verified.
- [ ] User generates and backs up permanent keystore on VPS3; configure SHA-256 and GitHub Actions Secrets; signed build gate.

## Admin mobile refinements — 2026-10-14

- [x] Infinite scroll 80% cho Admin Thống kê khách truy cập/Người dùng/Email logs.
- [x] Footer language dropup mobile, sửa KPI icons Thống kê/Users và fingerprint badge responsive.
- [ ] Nghiệm thu lần cuối trên thiết bị Android thật (dark/light, bottom nav 5 tab).

## Android TWA signing readiness — 2026-10-14

- [x] Fix workflow Android SDK legacy tools; push controls gọn cạnh Đọc tất cả.
- [x] Hướng dẫn tạo keystore cố định và cấu hình Digital Asset Links + GitHub Secrets.
- [ ] Chạy lại Android QA debug workflow, xác minh APK và artifact.
- [ ] Tạo/reuse keystore signing cố định, test release_signed và Android thực trước phát hành.

## ISMD5 Mobile M4 — 2026-10-14

- [x] M4 desktop/phone regression, push button top, notification toggle single active.
- [x] M4 TWA preflight source/live, manual debug APK and signed release workflow, SW cache bypass config tracked in repo.
- [ ] Android signed keystore + DAL fingerprint configuration, trusted fullscreen on real Android device.
- [ ] Publish signed AAB (manual approval & store review); no Full CI automatically.

## Mobile M3.2 maintenance — 2026-10-14

- [x] Hotfix responsive mô tả addon và notification infinite scrolling 80% với cursor/backpressure.
- [ ] M4: Android TWA device QA, phát hành APK/AAB nếu đủ điều kiện.

## ISMD5 Mobile M3.2 — 2026-10-14

- [x] M3.2: mobile addon search, categories, enabled/pinned filter, favorite pin server-side và recent history, icon đúng.
- [ ] M4: Android TWA thực tế, giao diện điện thoại/dark-light/back, publish APK/AAB và OTA acceptance.

## ISMD5 Mobile M3.1 — 2026-10-14

- [x] M3.1 responsive mobile, icon, notification toggle không che footer, admin 5 tab.
- [ ] M3.2 tìm kiếm/phân loại/ghim tiện ích và lịch sử mở trên mobile.
- [ ] M4 kiểm thử APK TWA và Android thật.

## ISMD5 Mobile M2 — 2026-10-13

- [x] M2: Dashboard dùng số dư ví, cart, affiliate và addon từ API thật; notification overlay fullscreen trên mobile và giữ desktop.
- [ ] M3: tìm kiếm/khám phá tiện ích cá nhân, quản lý chi tiết addon mobile.
- [ ] M4: QA thiết bị thật/TWA, dark-light/safe area, stress và nghiệm thu UX.

## ISMD5 Mobile M1 — đường dẫn khởi chạy

- [x] M1 Home route: `/app` được bảo vệ, dùng Metronic Shell, PWA/TWA khởi chạy tại đây; `/` homepage công khai không đổi.
- [ ] M2: thay nội dung chào/shortcut tạm ở `/app` bằng Dashboard thật theo mockup.

## ISMD5 Mobile – roadmap 2026-10-13

- [x] M1: Mobile Shell (header, bottom nav, safe area, AJAX history, theme Metronic, vi/en); acceptance/CI/deploy xác nhận theo PR.
- [ ] M2: Dashboard di động theo mockup, ví/cart/affiliate và truy cập nhanh, dữ liệu thật.
- [ ] M3: Mobile addon discovery, tìm kiếm và UX cho tiện ích động.
- [ ] M4: Android QA màn hình thật và nghiệm thu TWA/OTA, dark/light, back/forward.

## Android TWA/PWA — 2026-10-13

- [x] Thiết kế bundle Android/Bubblewrap, public assetlinks, API version và quản lý Mobile App (chỉ quản lý cấu hình/cert, không tự build).
- [ ] Build/sign APK & AAB ở máy build riêng; nhập fingerprint SHA-256 thật; kiểm fullscreen TWA trên Android thực và đăng Google Play khi chủ repository sẵn sàng.
- [ ] Sau deploy web: chứng thực OTA khi đóng/mở lại và rollback bản web qua Updates, kiểm health/readiness/prod smoke. Không Full CI trừ khi có yêu cầu.

## Full CI navigation assertion — 2026-10-13

Full CI xác nhận 38412786092 phát hiện assertion cũ yêu cầu ví/nạp tiền/affiliate ở menu chính sau thay đổi nhóm Người dùng. Cập nhật kiểm tra HTML render thật cho parent/child và đưa các bài Admin/core-platform vào Fast CI khi frontend đổi. Giữ hành vi menu đã yêu cầu; không đổi nghiệp vụ. VPS1 Fast CI 18/18 PASS. Full-unit local 642 PASS, bốn assertion deploy bị thiếu Bash trong container; sau bổ sung Bash, ba file liên quan 14/14 PASS. Không còn assertion chưa xử lý. CI/Full CI/runtime evidence theo PR phát hành; R8 PAUSED.

## Full CI browser repair — 2026-10-13

Lượt 38404455617 trên c153952: unit 646/646, e2e 2/2 và integration 84/84 PASS; browser 42/45 với ba lỗi. Ví/nạp tiền tự tạo thư mục ảnh; affiliate chờ network idle và xác minh request policy/HTTP trước checkout, dùng PASSKEY_BROWSER_BIN chung và assertion commission rõ. Giữ kiểm tra số tiền, ledger, replay, quyền và XSS. Timeout Full CI tăng 15→25 phút để đủ thời gian khi ba bài chạy hết ma trận. Không đổi nghiệp vụ hoặc dữ liệu production. R8 PAUSED. VPS1: Fast CI 6/6 PASS; ba bài Chromium vi/en 390/1280 3/3 PASS trên replica Mongo riêng (223.97s), không FAIL/SKIP. Full CI xác nhận trên main sau rollout để áp dụng timeout workflow mới và kiểm browser production; CI/runtime evidence theo PR phát hành.

## Admin navigation — 2026-10-13

Theo yêu cầu: gom Ví người dùng, Yêu cầu nạp tiền, Giới thiệu và hoa hồng vào nhóm Người dùng, cùng tab danh sách tài khoản. Giữ deep-link, quyền riêng và lazy module hiện có; tài khoản chỉ có quyền ví/nạp tiền/affiliate vẫn mở được nhóm. Không thay nghiệp vụ tiền hoặc dữ liệu. Full CI không được yêu cầu; R8 PAUSED.

VPS1: Fast CI 20/20 PASS, targeted Admin menu/module 4/4 PASS; Chromium Admin lazy-load/deep-link/mobile/grants PASS. CI/main/runtime evidence theo PR phát hành.

## Native addon revision — core 1.63.2, 2026-10-13

Runtime probe identified empty settings minimized out of Mongo: hydrated document.settings={} but lean reconcile snapshot lacks settings. Previous fingerprints differed, causing reload every 5s and interrupting longer crawler jobs. Canonical revision normalizes absent settings/trust to empty objects and preserves actual digest/settings/trust changes. Website Crawler remains 1.1.0 with original-path/origin-only/no asset-count ceiling behavior. Runbook WEBSITE_CRAWLER.md; targeted/Fast CI/runtime evidence in release PR, no Full CI, R8 PAUSED.

VPS1 acceptance: Fast CI 646 unit PASS/0 FAIL/0 SKIP; isolated installed-addon Mongo/API with real reconcile during an active job PASS; Chromium vi/en 390/1280 PASS with periodic reconcile enabled. Real metadata probe on 1.63.1 confirmed hydrated settings={} versus missing lean settings and unequal old revisions. Final CI/main/runtime proof is recorded separately at the release PR.

## Website Crawler — core 1.63.1 / addon 1.1.0, 2026-10-13

Theo yêu cầu mới: chỉ tài nguyên cùng origin; URL ngoài giữ nguyên, redirect ngoài không được fetch. ZIP giữ tên/cây thư mục gốc, không hash; query/path collisions dùng thư mục biến thể dễ đọc. Bỏ trần số tài nguyên và hai field maxAssets/externalAssets; giữ budget byte/time/page hiện có, loader có version cho SPA. ZIP đã tạo trước đây không đổi. Full CI không yêu cầu, R8 PAUSED. Runbook WEBSITE_CRAWLER.md; acceptance/CI/runtime evidence ghi tại PR phát hành.

VPS1 acceptance: Fast CI 645 unit PASS/0 FAIL/0 SKIP; original paths/Unicode/query collision/off-origin retention and >1000 references without count ceiling PASS. Real installed-addon Mongo/API and Chromium vi/en 390/1280 PASS, including removed options, socket/form/owner/secrets/download/cancel/delete/disable regression. GitHub/main/deploy/runtime evidence are recorded separately in the release PR.

## Website Crawler — core 1.63.0, 2026-10-13

Tiện ích riêng crawl HTML/JS/CSS và tài nguyên khai báo, trang con cùng origin, GET/POST, headers/cookie/Basic/Bearer và request đăng nhập tùy chọn; ZIP raw/offline/manifest. Job Mongo/queue với owner/replay, credentials mã hóa/xóa ở terminal, public DNS pinning, origin isolation, giới hạn tài nguyên, hủy/xóa/24h cleanup và Socket.IO chung. Metronic vi/en. Không chạy JS/browser hay lấy backend/database; không chứng nhận bypass CAPTCHA/MFA/WAF. Runbook [WEBSITE_CRAWLER.md](WEBSITE_CRAWLER.md). Full CI không yêu cầu; R8 PAUSED. Kiểm thử và CI/runtime evidence cuối ghi tại PR phát hành.

VPS1 isolated acceptance: Fast CI 643 unit PASS/0 FAIL/0 SKIP, syntax/format/static/hygiene PASS; real installed-addon Mongo/API/queue/socket/CSRF/owner/replay/secret-erasure/download/cancel/delete/disable PASS; Chromium vi/en 390/1280 real forms, realtime, secret clearing, delete-cancel and XSS text PASS; mobile visual QA checked. GitHub/main/runtime identity are separate gates recorded in the release PR.

## Quản lý SEO — core 1.62.0, 2026-10-13

Admin → Website → SEO: metadata toàn site/từng trang và Việt–Anh, canonical/hreflang/OG/Twitter, robots/sitemap, redirect nội bộ, xác minh nhà cung cấp, schema/JSON-LD, kiểm tra HTML công khai thật, import/export và lịch sử phục hồi. Metadata áp dụng phía máy chủ cho core/standalone addon; mặc định OFF giữ baseline đang chạy. Không tự chứng nhận Google index hay thứ hạng.

Lưu nháp → xem trước → xuất bản; receipt HMAC 5 phút ràng buộc chủ/phiên/revision/hash, quyền seo.read/write, CSRF/recent-auth, revision CAS/receipt retry và Mongo transaction với audit. Private URLs không được quản lý; inspector public-DNS, không cookie/redirect. Socket giới hạn quyền, giữ bản nháp khi có thay đổi từ phiên khác. Runbook [SEO_MANAGEMENT.md](SEO_MANAGEMENT.md). Test/CI/runtime evidence cuối ghi tại PR phát hành; Full CI không được yêu cầu; R8/HA PAUSED.

VPS2 acceptance: Fast CI 637 unit PASS/0 FAIL/0 SKIP; syntax/format/static/hygiene PASS. SEO unit/HTTP 6 PASS, real-Mongo transaction/API PASS (CAS/replay/proof/CSRF/recent-auth/audit rollback/private/sitemap/restore), Chromium vi/en 390/1280 PASS (save/preview/cancel/publish/import/reader/realtime conflict/XSS); mobile visual QA checked. CI/deploy/runtime evidence is recorded separately in the release PR.

## Google indexing — core 1.61.0, 2026-10-13

Public robots.txt và sitemap.xml hoạt động độc lập guard đăng nhập, canonical Link header cho trang chủ core/addon với origin từ site_url/APP_URL tin cậy. Sitemap chỉ liệt kê trang chủ công khai; không đoán các URL cần đăng nhập hoặc tiện ích chưa được đánh giá. X-Robots-Tag noindex/nofollow cho API/quản trị/xác thực/hồ sơ/ví/cửa hàng/affiliate; bảo vệ quyền truy cập hiện có giữ nguyên.

Tệp xác minh Google tùy chọn từ config google_search_console_verification: tên google<hex>.html hợp lệ, nội dung cố định chính xác, không nhận arbitrary HTML/path. Mặc định chưa cấu hình. Không thêm dependency/env/port/migration. Kiểm thử HTTP thực gồm Host injection, fallback origin, sitemap whitelist, private noindex, verification match/404 và setup chưa xong.

Search Console acceptance ngày 2026-10-13: thuộc tính HTTPS tự xác minh bằng nhà cung cấp tên miền; URL Inspection báo trang chủ đã lập chỉ mục (URL nằm trên Google), và yêu cầu cập nhật chỉ mục đã được Google nhận vào hàng đợi. Sitemap đã gửi; báo cáo ban đầu không thể tìm nạp, nhưng Live Test lúc 00:56 (Asia/Ho_Chi_Minh) xác nhận crawl allowed Có và page fetch Thành công. Đã gửi lại một lần; trạng thái xử lý sitemap cần đối chiếu riêng, không gộp với kết quả trang chủ. Google quyết định việc lập chỉ mục; sitemap hoặc HTTP200 không chứng nhận đã index. Full CI không được yêu cầu; R8/HA PAUSED. Runbook [GOOGLE_INDEXING.md](GOOGLE_INDEXING.md). CI/runtime evidence ghi trong PR phát hành.

## Thống kê danh tính và nguồn — core 1.60.0, 2026-10-12

Sửa nhận diện bằng tài khoản đã xác thực trên từng lượt truy cập và phiên realtime; đăng xuất xóa danh tính hiện tại nhưng giữ lịch sử tài khoản đã thấy. IP có thể dùng chung, không đồng nhất IP với một người; lượt khách cũ không được gắn ngược vào tài khoản. Nhận diện cả Admin trên trang công khai, vẫn loại trang quản trị/API/bot/tài nguyên.

Nguồn phiên gồm affiliate (link hợp lệ và tên người giới thiệu), Google, Facebook, Zalo, website khác, trực tiếp/không có referrer và không xác định. Link affiliate được thống kê dù chương trình hoa hồng OFF; không thay attribution tài chính. Giữ nguồn khi chuyển trang nội bộ, loại query/credential khỏi referrer, kiểm domain chính xác và chống phản hồi chậm ghi đè nguồn/danh tính mới. Direct không đủ bằng chứng phân biệt tự gõ URL, bookmark hay trình duyệt che referrer.

Metronic vi/en, bảng IP/tài khoản/lịch sử/nguồn, tìm theo tên/email/nguồn và Socket.IO theo quyền. Kiểm thử Mongo xác thực/đăng xuất/chung IP/affiliate/legacy/response ordering và Chromium vi/en 390/1280 PASS trên VPS2. Fast CI và exact-head GitHub/main/deploy/runtime là gate riêng, evidence ghi trong PR phát hành. Không Full CI; R8/HA PAUSED. Runbook [ANALYTICS_ATTRIBUTION.md](ANALYTICS_ATTRIBUTION.md).

M4 đã hoàn tất: PR #11, main/runtime db1098fca075ddfe9c8f3ff7fda52571f8fe1a57 (1.59.0), main CI 38269039315 và Deploy Production 38269088913 PASS, health/readiness và browser production vi/en 390/1280 PASS.

## Giới thiệu / M4 — core 1.59.0, 2026-10-12

Affiliate một cấp: link riêng, lượt mở link/tài khoản/đơn hợp lệ; cookie HttpOnly token ngẫu nhiên với record máy chủ, thời hạn mặc định 30 ngày. Link phải được mở trước khi tạo tài khoản; gắn một lần ở đăng ký hoặc phiên đầu chung cho password/social/passkey. Không gắn lại tài khoản cũ, tự giới thiệu hoặc tái sử dụng click đã nhận tài khoản. Không tính nạp tiền; chỉ checkout đơn fulfilled. Admin cấu hình phần trăm (basis point nguyên) hoặc VND mỗi đơn vị theo sản phẩm, cap theo tiền dòng và snapshot chính sách khi mua. Pending → Admin approve/cancel → available → chủ hoa hồng quyết toán vào ví.

Checkout/refund/duyệt/quyết toán cùng Mongo transaction: order fence, commission terminal state, unique ledger source, wallet/debt, audit, notification; replay không ghi tiền lần hai. Hoàn tiền hủy pending/available; hoa hồng paid thu hồi phần ví còn đủ, phần đã tiêu ghi debt rồi bù trừ vào lần quyết toán tiếp theo. Hoàn đơn sau quyết toán có offset phục hồi đúng phần debt đã bù trừ. Ví không âm, không có rút tiền ra ngân hàng hoặc tự trả provider. Chương trình mặc định OFF, sản phẩm mặc định không có chính sách hoa hồng.

Metronic/i18n vi-en, owner-scoped API/socket, grant affiliate.read/write, recent-auth/CSRF và rate limits. Chính sách/sản phẩm phân trang cursor, nội dung người dùng hiển thị bằng text. Migration 20261012_002_affiliate_access additive/backward-compatible với checksum cố định; gate chặn downgrade về source thiếu đối soát/refund M4. Runbook [AFFILIATE_M4.md](AFFILIATE_M4.md). R8/HA vẫn PAUSED; Full CI không được yêu cầu. CI/deploy/runtime của 1.59.0 phải ghi evidence đúng SHA trong PR, không dùng kết quả 1.58.0.

VPS acceptance: Fast CI 626 unit PASS/0 FAIL/0 SKIP; syntax/format/static/hygiene PASS. Targeted wallet/deposit/commerce/M4 unit and real-Mongo 16/16 PASS, including real signup/session attribution, uppercase product ID normalization, policy pagination/snapshot, duplicate/cross-owner decisions/transfers, payout/refund races, partial recovery/debt/offset restoration and audit fault rollback. Chromium M4 user/Admin vi/en 390/1280 PASS with actual policy/approval forms, live signup counters/program toggle/approval/refund, cancellation, ordinary-user reauth/cancel, committed-response loss/reload, XSS-safe text and reader grants; M3 Chromium regression PASS. Migration index up repeated, older-source gate refusal and pre-M4 Mongo backup gzip integrity PASS. GitHub/main/runtime evidence is a separate gate recorded in the M4 PR.

## Cửa hàng / M3 — core 1.58.0, 2026-10-12

Products (digital/service/addon), owner cart with revision CAS and server quote hash, wallet checkout, immutable receipts, internal entitlements and full Admin refunds. Checkout/refund atomically update wallet/ledger/order/grants/cart/audit/notices; no charged-but-unfulfilled state for internal DB delivery. Recent-auth/CSRF, stable checkout keys through reload/reauth cancellation, unique source/order ledger and scoped Socket.IO. Addon purchase policy is explicit and keeps free addons unchanged; paid access checked in user enable/page, worker, private native routes/assets and API-key gateway. Public shares/static public assets remain public; paid public tool/homepage execution is unsupported and fails closed. Metronic user/Admin vi/en 390/1280. VPS and exact CI/main/runtime evidence are recorded in the M3 PR. No Full CI requested; M4 affiliate not started, R8/HA PAUSED. Runbook [COMMERCE_M3.md](COMMERCE_M3.md).

VPS acceptance: Fast CI 623 unit PASS/0 FAIL/0 SKIP; syntax/format/static/hygiene PASS. Targeted unit/API-key/Mongo 13/13 PASS, covering checkout/refund replay across actors, distinct-key same-cart race, price/revision fences, owner-bound quotes, fulfillment/refund-audit rollback, entitlement expiry and paid page/worker/UI/native/API-key gates. Chromium user/Admin vi/en 390/1280 PASS: actual product form, cart/purchase/private delivery/full refund, XSS-safe text/realtime, cancel payment/reauth, regular-user expired-session reauth, cart change during confirmation, lost committed response/reload retry. Migration index up twice and old-source compatibility refusal checked; pre-M3 backup created and gzip integrity PASS. Final GitHub/main/runtime results are recorded separately in the M3 PR.

## Nạp tiền M2 — core 1.57.0, 2026-10-12

Manual deposits: user creates an owner-scoped request with stable replay key, unique payment reference, immutable amount/instruction/deadline snapshot; Admin configures limits/instructions and approves/rejects with deposits.read/write + recent-auth. Approval atomically writes status, Wallet, WalletTransaction(source=deposit/sourceId), audit and in-app notices; no automatic banking/provider callback. Expired requests cannot be approved. Concurrent decisions are terminal; same decision retries return the committed result. Metronic vi/en 390/1280, scoped Socket.IO, reload-safe creation keys. Existing wallet posting primitive reused and M1 regression covered. VPS integration/browser acceptance and Fast CI are recorded in the M2 PR; release gates require exact-head GitHub CI and main/runtime SHA/health/readiness. Deposits default OFF until an administrator supplies real payment instructions and enables them. M3 cart/orders and M4 affiliate not started; no Full CI requested; R8/HA remain PAUSED. Runbook [WALLET_M2.md](WALLET_M2.md).

VPS acceptance: Fast CI 620 unit PASS, 0 FAIL, 0 SKIP; syntax/format/static/hygiene PASS. Wallet + deposit unit/Mongo checks 11/11 PASS, including different reviewers, first-wallet race, opposite decisions, expiry, replay, notice rollback and deposit-audit failure after wallet posting. M2 Chromium user/Admin vi/en 390/1280 PASS including settings save, cancellation, XSS text, realtime and lost-response/reload retry; M1 Chromium regression PASS. Pre-M2 production Mongo archive created and gzip integrity verified. GitHub CI and rollout identity are recorded separately in the M2 PR.

## Ví người dùng M1 — core 1.56.0, 2026-10-12

Implementation: VND wallet/ledger, admin adjustment with wallets.read/write + recent-auth, atomic ledger/audit/in-app notice, idempotency and concurrent debit protection; Metronic vi/en user/Admin UI and scoped Socket.IO. Compose enables single-node replica transactions on existing volume; not HA. Implementation and VPS acceptance DONE: 617 unit tests PASS/0 FAIL/0 SKIP with syntax/format/static/hygiene, real-Mongo wallet integration PASS, Chromium user/Admin vi/en 390/1280 PASS including lost committed response + reload + reauth retry, and standalone → replica → standalone rollback → replica data preservation PASS. Pre-rollout Mongo archive created and gzip integrity checked. GitHub CI, merge and exact runtime SHA/health/readiness are separate release gates; rollout evidence is recorded in the wallet PR and Deploy Production workflow, not inferred from local PASS. No Full CI requested; M2/M3/M4 and R8/HA remain pending/paused. Runbook [WALLET_M1.md](WALLET_M1.md).

## Full CI regression fixes — core 1.55.2, 2026-10-12

Full CI 38167373386 on 3eb88f75 failed one Object Storage browser check (37/38 PASS); unit 611/611, E2E 2/2 and integration 76/76 passed. Keep lifecycle controls connected while realtime refresh replaces status tables. Release Evidence 38168022959 timed out because failed evidence gates opened Redis incident publishers without shutting them down; the CLI now closes cache/cluster connections and waits for in-flight cluster initialization. Isolated VPS Mongo/Redis PASS/FAIL/PASS CLI regression and targeted unit checks passed; Object Storage Chromium regression passed, including refresh with an open menu and cancellation without writes. Browser interactions now use Puppeteer locators to reacquire elements during reconciliation. VPS Fast CI passed 611 unit tests (0 FAIL, 0 SKIP), with syntax/format/static/hygiene PASS; final Mongo integration 2/2 and Chromium 1/1 PASS. Merge/deploy and requested GitHub Full CI results must be checked on the new SHA. R8/HA remain PAUSED.

## Admin Full CI trực tiếp/realtime — core 1.55.1, 2026-10-12

Sửa lỗi cold lazy load: App.ensureRecentAuth tải admin-operations khi cần, không chụp helper undefined lúc mở Admin. Nút CI khóa trước xác thực, toast lỗi và không gửi trùng. Thêm job/step GitHub hiện tại, duration, kết quả và tail test qua socket; HTTP cũ không lùi trạng thái đang chạy. Workflow gửi log TAP đã lọc bằng GitHub OIDC, kiểm issuer/audience/repository/workflow/main/event/runtime SHA/run/attempt; Mongo CAS/TTL 24h, giới hạn tail và quyền updates.read. Không thêm secret SSH/root vào Full CI. Giữ các lệnh test, exit code, artifact và recorder. Browser cold-load/API/audit vi-en 390/1280 PASS; Mongo signed callback/replay/expiry PASS. Local Fast CI 607 PASS/0 FAIL/0 SKIP (PHP 8.4), 20 targeted PASS; hai integration cũ đã chạy lại PASS. GitHub CI/deploy và một lượt acceptance Full CI từ luồng Admin trên release mới PENDING tới khi rollout. R8/HA PAUSED. Runbook [ADMIN_FULL_CI.md](ADMIN_FULL_CI.md).

Baseline 1.55.0 đã merge/deploy ở PR #3, SHA 3bf6b19ac55dcc770086b32ac757759296db1691: GitHub CI/browser/deploy/health/readiness PASS. Full CI 38158887674 do chủ repository chạy trực tiếp trên GitHub FAIL vì hai assertion integration cũ (Web Push nội dung thật và trường announcementFormat); cập nhật assertions theo source/changelog hiện tại, không thay hành vi production để làm test qua. AI thật vẫn HTTP429 thiếu số dư; token host tạo PR vẫn HTTP403 cần Pull requests write.

## AI sửa mã và kiểm tra Admin Full CI — core 1.55.0, 2026-10-11

AI chọn tối đa 5 file JavaScript hiện có trong phạm vi cho phép, đọc source đúng release và tạo bản sửa có cấu trúc; admin xem trước/xác nhận. Worker host tạo nhánh riêng, kiểm thử trong Docker không mạng/secret/socket rồi push và mở PR. Không sửa checkout production; GitHub Fast CI/main CI/pipeline vẫn là gate. Owner/expiry/CAS/audit và receipt chống chạy trùng; mất phản hồi là UNKNOWN, không replay. Full CI Admin có audit gate trước dispatch và giữ kết quả dispatch nếu đồng bộ trạng thái lỗi. Live OpenAI probe vẫn HTTP 429 credit_balance_exhausted; fixture không chứng nhận AI thật. VPS targeted 41 PASS, browser trợ lý và Admin Full CI vi/en 390/1280 PASS; Mongo owner/expiry/concurrent CAS PASS; worker thật trên repository/remote cục bộ đạt 602 unit + static/hygiene, PR API fixture; sandbox boundary probe PASS. Local Fast CI 605 PASS, 0 FAIL, 0 SKIP (PHP 8.4); CI/rollout baseline đã xác nhận tại PR #3; Full CI chủ repository chạy sau đó xem mục 1.55.1, R8/HA PAUSED. Runbook ADMIN_AI_ASSISTANT.md.

## Tiến độ hồ sơ phát triển — core 1.54.0, 2026-10-11

Bổ sung lịch sử tiến độ do admin tự ghi nhận cho từng bước của hồ sơ, dùng không cần API key. Bản ghi append-only, owner/expiry, CAS revision chống lưu trùng hoặc ghi đè, audit trước cập nhật, che thông tin nhạy cảm và socket invalidation. Trạng thái reported_complete cần SHA 40hex và ghi chú; không là chứng nhận test/CI/deploy. Baseline vẫn giữ nguyên, không tự chạy provider/shell. Head đã cập nhật từ main 1.53.1: VPS targeted 29 PASS; Mongo thật owner/expiry/concurrent CAS/history PASS; browser vi/en 390/1280 có/không key PASS. Local Fast CI 596 PASS, 0 FAIL, 0 SKIP với PHP 8.4 riêng. GitHub CI/deploy/runtime đúng SHA phải kiểm trước báo deployed. Full CI không được yêu cầu; R8/HA PAUSED. [Runbook](ADMIN_AI_ASSISTANT.md).

## Chuyển GitHub sang isbase64/myapp — core 1.53.1, 2026-10-11

Mã/lịch sử và 226 nhánh đã sao chép sang repository private isbase64/myapp, origin VPS dùng khóa riêng qua alias github-ismd5-isbase64; legacy-ismd5 giữ repository cũ. Main migration baseline 3971c769 (1.53.1); tiến độ phát triển 1.54.0 ở PR #1; rollout xác nhận từ GitHub CI/pipeline và runtime exact SHA. Bản 1.53.1 đổi host CI verifier và liên kết Admin CI sang repository mới, cách ly cache/reservation theo repository. Issue URL chấp nhận repository mới và cũ để giữ hồ sơ lịch sử, không fetch. VPS targeted 26 PASS, local Fast CI 593 PASS/0 FAIL/0 SKIP (PHP 8.4 riêng). Migration đã hoàn tất: PR #2, main/runtime 3971c769d36b11402f66f10d228d94a5dd88bf06, main CI 38151534232 PASS và Deploy Production 38151562754 attempt 2 PASS; token host/Actions SSH hoạt động, health/readiness/SMTP/reCAPTCHA PASS. Full CI không chạy; R8/HA PAUSED.

## Hỗ trợ phát triển không cần API key — core 1.53.0, 2026-10-11

Giai đoạn 3 foundation: hồ sơ issue do admin nhập, template checklist theo quy trình VPS → GitHub → pipeline; lưu riêng owner/TTL 30 ngày, snapshot release/readiness tại lúc tạo, export JSON và socket invalidation. Không gọi provider, không fetch issue URL, không tạo bản vá hoặc chạy shell/test/deploy. Tất cả bước trong hồ sơ là PENDING; baseline cũ không chứng nhận SHA mới. Live AI PENDING (key hiện tại trả 429 credit_balance_exhausted), phân tích AI/sinh patch tự động chưa triển khai. R8/HA PAUSED, không Full CI. VPS targeted 18 PASS; isolated Mongo owner/TTL/redaction PASS; Metronic browser vi/en 390/1280 có/không key PASS; local Fast CI 588 PASS, 0 FAIL, 5 SKIP do PHP CLI thiếu trong test container (không tính SKIP là PASS). GitHub CI/deploy/runtime exact SHA phải đối chiếu trước báo deployed. Xem [ADMIN_AI_ASSISTANT.md](ADMIN_AI_ASSISTANT.md).

## Trợ lý quản trị AI — giai đoạn 2, core 1.52.0, 2026-10-11

Giai đoạn 2: proposal-only function, preview/confirmation riêng, allowlist cache rebuild/Redis check/TTS restart; recent-auth, owner/CAS/lease, audit trước chạy và receipt chống replay. Host bind release/container ID, unknown không tự chạy lại. VPS targeted 12 unit PASS; Mongo/browser vi-en 390-1280/PHP stub acceptance PASS; local Fast CI 582 PASS, 0 FAIL, 5 SKIP môi trường (không tính là PASS); Fast CI và pipeline/runtime exact SHA phải đối chiếu trước báo deployed. OpenAI live và production restart PENDING tới request thật; không dùng fixture làm bằng chứng. Giai đoạn 3 foundation không cần key xem mục hiện tại; AI/patch tự động PENDING. Không Full CI; R8/HA PAUSED. [Runbook](ADMIN_AI_ASSISTANT.md).

## Trợ lý quản trị AI — giai đoạn 1, core 1.51.0, 2026-10-11

Implementation giai đoạn 1 DONE: admin-only, health/tài nguyên/log và Docker inventory fixed-command, OpenAI Responses không tools/store, key mã hóa, history owner/TTL và lease chống request trùng. VPS targeted 8 unit PASS; Mongo acceptance/vi-en 390-1280 browser/PHP syntax và host Docker read PASS. Local Fast CI 578 PASS, 0 FAIL, 5 SKIP môi trường (không tính là PASS). CI/merge/deploy exact SHA và health/readiness được đối chiếu tại PR phát hành trước khi gọi deployed. OpenAI live PENDING khi chưa có API key; giai đoạn 2 xem mục hiện tại; giai đoạn 3 PENDING, chờ chủ repository báo tiếp tục. Không Full CI; R8/HA PAUSED. [Runbook](ADMIN_AI_ASSISTANT.md).

## TTS cùng máy ISMD5 — 2026-10-11

Theo yêu cầu chuyển TTS từ VPS2 sang VPS1, dùng Compose riêng tại /opt/ismd5-tts trên VPS1; giữ core 1.50.10 / addon 1.2.1. URL app giữ http://host.docker.internal:18988 nhưng đích là container local bind Docker gateway, thay SSH tunnel. Hướng dẫn tài nguyên, chuyển queue nhất quán và rollback: [TTS_VPS1.md](TTS_VPS1.md). R8/HA giữ PAUSED; không Full CI.

## Issue #241 — 2026-10-11

TTS async triển khai trong core 1.50.10 / addon 1.2.1, implementation DONE; CI và rollout evidence exact SHA ghi tại Issue #241/PR tương ứng. [Runbook](TTS_ASYNC_JOBS.md). Không mở lại R8/HA.

## Public API Key cho addon — core 1.50.8, 2026-10-11

Dự kiến mở quyền addons.invoke cho API Key cá nhân, gateway chung /api/core/v1/addons/:id/run và externalApi opt-in, hỗ trợ TTS MP3/WAV. Không tính hạn mức phút cho addon APIs nhưng vẫn giới hạn kỹ thuật và global protection. Trạng thái cần Fast CI/merge/deploy và VPS2 model rebuild + live authenticated browser/API smoke mới DONE. R8 vẫn tạm dừng, không Full CI. Hướng dẫn: [ADDON_EXTERNAL_API.md](ADDON_EXTERNAL_API.md).

## Kokoro Vietnamese / AI Voice Studio — 2026-10-11

DONE (VPS2): Docker CPU/ONNX, startup, health, danh sách 14 giọng, một request tạo WAV tiếng Việt. IN PROGRESS (ISMD5): PR #239 native addon Metronic i18n vi/en, API proxy, targeted tests PASS. PENDING: Fast CI/merge, SSH bridge riêng giữa hai VPS, xác thực token từ container ISMD5, MP3 và giọng thứ hai, addon lifecycle và browser, deploy exact SHA/health. Không Full CI, không thay R8. Runbook [KOKORO_TTS_VPS2.md](KOKORO_TTS_VPS2.md).

## OSINT admin centralized connections — core 1.50.6, 2026-10-10

Đưa cấu hình worker/API Epieos vào Admin Dashboard > Tiện ích, chỉ dùng API của addon đang cài; ẩn cấu hình khỏi giao diện tra cứu và giữ dữ liệu/mã khóa đã lưu. Fast CI và exact-SHA deploy trước khi đánh dấu ready. OSINT live search Epieos còn chờ API chính thức. Không Full CI, R8 giữ tạm dừng.

## Khắc phục theme popup trên điện thoại — core 1.50.5, 2026-10-10

Patch độc lập cho iframe thông báo dark mode, resize theo nội dung và lựa chọn sáng/tối/hệ thống trên mobile. R8 tiếp tục tạm dừng theo yêu cầu. Chưa chứng nhận deploy cho đến khi Fast CI/exact-SHA hoàn tất; không chạy Full CI.

## Chi tiết Web Push — core 1.50.4, 2026-10-10

Push gửi tiêu đề/nội dung từ chính notification đã tạo, dùng serializer i18n theo subscription và giữ lọc tài khoản/preferences/session. Worker hiển thị tối đa 160/2000 ký tự; payload có giới hạn byte JSON cho Unicode/escaping và dấu … khi cắt. Android có thể thu gọn nội dung; chạm thông báo vẫn mở inbox cùng origin. Targeted VPS 2: 12 unit PASS, static parity 2468 key; Fast CI và deploy exact SHA kiểm trước hoàn tất. Không Full CI hoặc tự gửi push thật. R8 giữ tạm dừng.

## Thông báo template / dịch tự động — core 1.50.3, 2026-10-10

Bổ sung template EJS/HTML/CSS/JS + i18n và dịch tự động key/ngôn ngữ mới qua Job Queue. Checkpoint, manual edit/source/generation guard, quota resume 24 giờ; Google Cloud/MyMemory/auto fallback. Giới hạn/test: [ANNOUNCEMENT_TEMPLATE_I18N.md](ANNOUNCEMENT_TEMPLATE_I18N.md). CI/deploy cần exact-SHA; không chứng nhận chất lượng dịch máy hoặc Google live khi chưa có key. Không thay trạng thái R8/HA, không Full CI.

## Trình soạn thông báo — core 1.50.2, 2026-10-10

Cải thiện hai màn Website/Thông báo và Thiết lập website/Thông báo: preview an toàn, counter, validation, system/admin sender, giữ draft và chống submit trùng. Chỉnh nội dung giữ thời gian ẩn; reshow/re-enable đổi version. Chi tiết/test và giới hạn: [NOTIFICATION_COMPOSER.md](NOTIFICATION_COMPOSER.md). CI/deploy/runtime phải đối chiếu SHA cuối; Full CI không được yêu cầu. R8 vẫn tạm dừng theo issue #232.

## OSINT hợp nhất — core 1.50.1, 2026-10-10

Theo yêu cầu chủ repository, một addon osint 1.0.0 thay năm gói riêng; năm tab dùng controller/model/job riêng trong một lifecycle. Chuyển cấu hình mã hóa, lịch sử/owner và menu qua script có checkpoint; uninstall gói cũ giữ dữ liệu/backup. Epieos vẫn chờ API chính thức. Kiểm migration Mongo, owner/tool isolation, cancel/disable và browser vi/en 390/1280; Fast CI/deploy phải đối chiếu exact SHA. Không chạy Full CI, không thay trạng thái R8/HA hoặc 14 addon khác. Xem [OSINT_ADDONS.md](OSINT_ADDONS.md).

## R8 LB-B cross-host staging — 2026-10-10

Baseline 1.50.0/59afebc trên hai VPS đã đạt targeted acceptance HTTP/auth/socket/jobs/shared media/addon/drain/app loss/rolling rollback; 133 HTTP observer probes zero errors. Tooling Docker SSH và runbook ở [LB_B_MULTI_VPS.md](LB_B_MULTI_VPS.md). Production một node; đây là LB-B staging, không phải HA hoặc chứng nhận exact-SHA release mới. LB-C/infra outage/capacity/R3 full DR còn mở; R8 toàn bộ chưa DONE. Full CI không được yêu cầu.

## 5 addon OSINT — core 1.50.0, 2026-10-10

Thêm 5 gói độc lập 1.0.0, worker CLI riêng, hàng đợi scoped, lịch sử theo owner và socket, i18n Metronic. Phạm vi/giới hạn và vận hành: [OSINT_ADDONS.md](OSINT_ADDONS.md). Epieos chờ API chính thức, không chứng nhận tra cứu thật. CI/deploy/runtime cần exact-SHA; Full CI không được yêu cầu. Không thay trạng thái R8/LB-B/HA.

# Roadmap lõi ISMD5

## Bổ sung Admin Load Balancing — core 1.49.0

Theo yêu cầu ngày 2026-10-09: tab Load Balancing quản lý inventory, theo dõi node và điều khiển LB-A đã được host chuẩn bị qua forced-command agent. Inventory không tự triển khai VPS; LB-B và HA chưa DONE. Chi tiết [ADMIN_LOAD_BALANCING.md](ADMIN_LOAD_BALANCING.md).

## Hiện tại — R8 LB-A, core 1.48.0

R7 1.47.1 hoàn tất qua PR #227 và runtime 12b165f6e5058d8daca4b800a0c2ad88ec3ead16. R8 triển khai profile LB-A hai node cùng VPS và controller rolling/rollback; xem [LB_A_ROLLING_DEPLOYMENT.md](LB_A_ROLLING_DEPLOYMENT.md) về acceptance và giới hạn. Production giữ một node, LB-B/LB-C chưa triển khai; R8 toàn bộ chưa DONE. R3 full DR còn BLOCKED. Full CI chỉ khi chủ repository yêu cầu rõ; exact-SHA CI/deploy gates vẫn giữ.

## Mốc R7 DONE, core 1.47.1

R7 storage lifecycle/reversible migration đã triển khai 1.47.0 qua PR #226. Bản 1.47.1 bổ sung fencing theo timeout/mất lease/worker shutdown, đóng stream bị treo và resume từ manifest; kiểm riêng trên VPS trước Fast CI. Kết quả CI/deploy phải khớp SHA cuối cùng. Không chạy Full CI khi chưa được yêu cầu; R8 xem mục hiện tại. Các mục phiên bản cũ bên dưới là lịch sử.

## Full CI chỉ theo yêu cầu — 2026-10-09

Quyết định mới của chủ repository thay thế quy tắc Full CI tuần/labeled PR/thay đổi lớn trước đây: chỉ dispatch khi có yêu cầu rõ hoặc thao tác bấm nút của chủ repository. Fast CI, test liên quan và deploy checks vẫn giữ. Lịch sử R4/R5 ghi nhận kiểm thử đã thực hiện theo quy tắc cũ, không phải chỉ dẫn để tự chạy lại.

## Quy trình VPS trước, GitHub sau — 2026-10-09

Chủ repository chọn làm và kiểm thử trong branch/worktree riêng trên VPS, gom sửa ổn định rồi commit/push lên GitHub. Quy tắc lưu ở AGENTS.md, CI_POLICY.md và DEPLOYMENT.md. Giữ CI/merge/deploy exact-SHA hiện có; không bắt đầu R6 hoặc đổi runner/billing. Core vẫn 1.45.0.

## Tối ưu CI — 2026-10-09

Bỏ runner Auto Merge trên main, tránh Credential Browser trùng Full CI, nhãn không liên quan không hủy/restart Full CI và artifact giữ 7 ngày. Không đổi core 1.45.0 hoặc gate bắt buộc. Chi tiết: [CI_POLICY.md](CI_POLICY.md). Trạng thái merge/deploy xác nhận theo Git/CI/runtime.

## R5 End-to-End Quality & Browser Security — core 1.45.0

Account fragment scripts externalized with managed i18n; profile strict CSP, correct public report nonce, document reload at CSP scope boundaries, verification bootstrap and System theme fixes. Unsaved profile changes require confirmation; outbox uses toast and cleans up owned detail modal/listeners.

Executable browser coverage adds registration/verification/reset, profile/draft/session/tenant boundaries, repeated-tab/reconnect, desktop/mobile vi/en/theme, custom-code-to-admin boundary, outbox and published addon share. Existing passkey/2FA/backup/addon lifecycle/Studio suites reused. Matrix and limits: [END_TO_END_QUALITY.md](END_TO_END_QUALITY.md). CI/deploy/readiness and certification must match the actual release SHA; implementation alone is not production ready. Public/share/addon strict candidate remains report-only pending per-page compatibility evidence. R3 full DR BLOCKED; R6–R8 not implemented.

## R4 Cluster Observability & Resilience — core 1.44.0

Node heartbeat + immutable per-instance history, merged latency histogram/counters, single shared backlog read, maximum per-node resource budget và bảng node dùng i18n. Mongo coordinator giữ streak/cooldown và một writer lịch sử tổng. Redis reconnect nạp lại L1, đối chiếu session/quyền và local-only presence sync; không hứa replay event hay revoke tức thì trong outage. Chi tiết: [CLUSTER_OBSERVABILITY.md](CLUSTER_OBSERVABILITY.md).

R4 implementation hoàn tất; acceptance hai Node process/Mongo/Redis và guest capacity profile được kiểm trong CI. Release/deploy evidence phải đối chiếu đúng SHA hiện tại. Không scale production; R3 full DR vẫn BLOCKED, R5 xem mục hiện tại; R6–R8 chưa triển khai.

## Frontend i18n — core 1.43.0

Text trong JS frontend lõi chuyển sang App.t; hơn 1.500 nội dung mới được chỉnh tại Quản lý ngôn ngữ. Dictionary nhúng trước UI, refresh sau lưu/điều hướng AJAX; hỗ trợ ngôn ngữ thứ ba và escape khi chèn HTML. Guard kiểm khóa, parity và managed override. Phạm vi và cách chỉnh: [FRONTEND_I18N.md](FRONTEND_I18N.md). Đây là yêu cầu i18n riêng, không bắt đầu R4.

## Công cụ CI thủ công — core 1.42.2

Hướng dẫn cấu hình token và sử dụng nút: [CAUHINHFULLCI.MD](CAUHINHFULLCI.MD).

Khi Full CI FAIL, thẻ CI hiển thị job và bước thất bại, lý do thất bại/hết thời gian/hủy và link log của job. Chi tiết gắn đúng lượt chạy và lần chạy lại (attempt), không mượn lỗi cũ. Nếu GitHub chưa trả được bước lỗi, giữ kết quả FAIL và hướng dẫn mở log. Nội dung exception và stack trace đầy đủ xem trong log GitHub; không tải raw log vào ứng dụng.

Hệ thống nâng cao → Quản lý cập nhật: Chạy Full CI cho bản đang chạy, trạng thái và link log; không tự bắt đầu R4. Cần host token Actions đọc/ghi, không đưa token vào browser/container.

## CI cadence — 2026-10-09

Test liên quan + Fast CI trước merge; health/readiness mỗi deploy. Full CI chỉ chạy khi chủ repository yêu cầu rõ hoặc chủ động bấm nút chạy; không có lịch tuần hoặc trigger PR/nhãn. Chi tiết: [CI_POLICY.md](CI_POLICY.md). Certification vẫn gắn đúng SHA và có thể awaiting_evidence.

> Roadmap này dùng cho Codex/ChatGPT xác định việc tiếp theo.
> Source/Git/CI luôn có ưu tiên cao hơn tài liệu nếu có khác biệt.

## Quy tắc thực hiện roadmap

- Khi người dùng nói **“tiếp tục”** mà không chỉ định chức năng khác, chọn mục **chưa DONE có độ ưu tiên cao nhất**.
- Trước khi code, tìm source để xác minh chức năng chưa tồn tại hoặc chưa hoàn chỉnh.
- Tận dụng foundation hiện có; không tạo hệ thống trùng chức năng.
- **Mỗi lượt chỉ triển khai một chức năng lõi.**
- Sau khi chức năng đó hoàn tất, chạy test/CI, merge/deploy theo workflow, cập nhật `PROJECT_STATUS.md` + `ROADMAP.md`, rồi **dừng và chờ người dùng nói “tiếp tục”**.
- Không tự nhảy sang mục tiếp theo trong cùng lượt.
- Nếu một mục đã có foundation, nâng foundation đó thành trung tâm hoàn chỉnh thay vì viết lại từ đầu.

## Giai đoạn tiếp theo — R0–R8: Load Balancing, Reliability & Product Quality

> Rà soát ngày 2026-10-08 tại source `158e1ae2f2fa0bddf53c84377a2037a66134ca71`, core 1.38.1.
> Báo cáo: [AUDIT_POST_P0_P7_2026-10-08.md](AUDIT_POST_P0_P7_2026-10-08.md).
> P0–P7 giữ trạng thái foundation đã hoàn tất theo source/tài liệu; readiness của release hiện tại phải xác nhận riêng bằng runtime/CI/evidence đúng SHA.
> R0 DONE — core 1.39.0, PR #203; CI/deploy/health/Full CI đã PASS cho commit phát hành. Evidence xem PROJECT_STATUS. R1 DONE — core 1.40.1, PR #204/#205/#206; CI/deploy/health/Full CI PASS. R2 DONE — foundation 1.41.0, PR #211; follow-up 1.41.1 dùng dispatcher explicit để hỗ trợ chuỗi auto-merge; CI/deploy/health/Full CI/automatic Release Evidence PASS tại `a8805c0979b5113869365299283bcd217d50992e`. R3 local verification implemented/verified; full DR BLOCKED pending offsite/escrow/clean-host evidence. R4 xem mục hiện tại; R5 xem mục hiện tại; R6–R8 PLANNED.

**Định hướng đã chọn ngày 2026-10-08:** ISMD5 phải hỗ trợ nhiều app instance sau load balancer, từ hai container trên một VPS tới nhiều VPS. Kiến trúc và acceptance gate: [LOAD_BALANCING_ARCHITECTURE.md](LOAD_BALANCING_ARCHITECTURE.md). Giữ một codebase; Mongo/Redis/storage dùng chung. R0/R1 là bước đầu, R4/R6/R7 cần đáp ứng boundary nhiều node trước R8 rollout; R2/R3/R5 cung cấp release, recovery và user-journey evidence. Không scale production khi các gate chưa đạt.

Mục tiêu là củng cố foundation hiện có trước khi thêm trung tâm mới. R0/R1 chặn mở rộng nhiều app instance; R2 chuẩn hóa release; R3 có thể làm song song về mặt lập kế hoạch nhưng vẫn triển khai từng mục theo AGENTS.md.

| Thứ tự | Mục                                        | Kết quả người dùng nhận được                                                           | Ưu tiên          |
| ------ | ------------------------------------------ | -------------------------------------------------------------------------------------- | ---------------- |
| R0     | Async Ownership & Safe Restart             | Tác vụ không bị instance mới lấy lại khi worker cũ còn chạy; trạng thái task chính xác | Cao              |
| R1     | Distributed Migration & Compatibility Gate | Startup/upgrade nhiều instance không chạy migration đồng thời                          | Cao              |
| R2     | Automated Release Evidence                 | Deploy, provider và browser có bằng chứng tự động cho đúng release                     | Cao              |
| R3     | Verified Recovery Operations               | Biết bản sao lưu nào thực sự khôi phục được và còn đạt RPO/RTO                         | Cao về vận hành  |
| R4     | Cluster Observability & Resilience         | Số liệu toàn hệ thống đúng, phát hiện node thiếu và tình trạng fallback                | Trung bình       |
| R5     | End-to-End Quality & Browser Security      | Các luồng dùng thường xuyên ổn định trên mobile, quyền và theme/ngôn ngữ               | Trung bình       |
| R6     | Addon Compatibility & Stronger Containment | Cập nhật tiện ích có ma trận tương thích và giới hạn native được thể hiện đúng         | Trung bình       |
| R7     | Storage Lifecycle & Reversible Migration   | Chuyển storage có thể tiếp tục/phục hồi, đối soát file và tránh xóa nhầm               | Trung bình       |
| R8     | Load Balancer Rollout & Rolling Deployment | Hai app node phục vụ nhất quán, rồi mở rộng nhiều VPS có kiểm chứng                    | Sau prerequisite |

### R0 — Async Ownership & Safe Restart

**Trạng thái:** DONE — core 1.39.0, PR #203; CI/deploy/health/Full CI PASS tại `e7a3a8a925215cbeebb8c3669ebc9c0fb793276a`. **Nguồn:** F01 trong báo cáo.

Chi tiết: [ASYNC_OWNERSHIP.md](ASYNC_OWNERSHIP.md). Lease/heartbeat/fencing cho CoreJob/SystemTask, drain shutdown và host addon timer slot đã triển khai. Không hứa exactly-once external side effects; singleton addon hooks ngoài host API vẫn cần kiểm riêng.

- Nâng CoreJob và SystemTask hiện có; không tạo queue/task center thứ hai.
- Owner/run token, leaseUntil/heartbeat; chỉ reclaim lease hết hạn.
- Fencing/CAS khi cập nhật kết quả; worker cũ không ghi đè worker mới.
- Ngừng claim khi shutdown, drain có thời hạn; không đóng Mongo trước khi xử lý trạng thái đang chạy.
- Kiểm singleton/background hooks của addon: timer khởi tạo ở nhiều node phải có ownership chung hoặc policy explicit.
- Dedupe/idempotency theo nghiệp vụ cho side effect; mô tả at-least-once và trường hợp kết quả bên ngoài không xác định.
- Hiển thị owner/lease/recovery reason vừa đủ cho quản trị debug, dùng UI có sẵn.

**Đóng việc khi:** hai process cùng Mongo; B restart không làm job/task của A đổi sai; worker chết được reclaim; lease mất ngăn stale completion; shutdown/crash/hang/retry đều có regression. Không hứa exactly-once cho SMTP/HTTP bên ngoài.

### R1 — Distributed Migration & Compatibility Gate

**Trạng thái:** DONE — core 1.40.1, PR #204/#205/#206; release `096acd881f833c01f297989e3ebfa4acd015f7cc`, CI/deploy/health/Full CI PASS. Chi tiết: [DISTRIBUTED_MIGRATIONS.md](DISTRIBUTED_MIGRATIONS.md). **Nguồn:** F02. **Phụ thuộc:** R0 có thể cung cấp pattern lease, nhưng migration phải có lease riêng.

- Dùng Mongo lease/owner cho apply và rollback thay biến busy đơn thuần.
- Một runner áp dụng migration; app khác chờ/check compatibility có timeout rõ.
- Checksum drift chặn release; phân loại backward-compatible/destructive.
- Failed/interrupted migration có trạng thái và recovery runbook; không tự rollback dữ liệu khi không có đường down an toàn.
- Dùng lại Migration Manager, SystemTask, Audit và Incident.

**Đóng việc khi:** hai instance startup cùng lúc chỉ một runner thực thi; crash giữa migration có recovery có kiểm soát; rollback/checksum/schema mismatch được kiểm chứng trên DB cách ly.

### R2 — Automated Release Evidence & Provider Boundaries

**Trạng thái:** DONE — foundation core 1.41.0, PR #211; follow-up 1.41.1 explicit dispatch + completed-run wait cho luồng auto-merge. Bằng chứng foundation release `a8805c0979b5113869365299283bcd217d50992e`; CI/deploy/health/Full CI và automatic Release Evidence PASS, ProviderSmoke ready=true đúng SHA. Evidence/run IDs tại PROJECT_STATUS. Chi tiết: [AUTOMATED_RELEASE_EVIDENCE.md](AUTOMATED_RELEASE_EVIDENCE.md). **Nguồn:** F03/F04/F06. **Phụ thuộc:** xác nhận release identity thực tế.

- Orchestrate deploy → health/readiness → live provider smoke tại VPS → Full CI/browser → ghi evidence → ready.
- Ghi evidence tự động từ run thật đã PASS, ràng buộc đúng SHA/version/environment; run cũ không làm ready cho release mới.
- Production thiếu SHA phải báo UNKNOWN/not-ready; có thể giữ dev mode riêng.
- Kiểm tra trạng thái provider bật/tắt hiện tại; không tự bật Google/Facebook hoặc dịch vụ chưa đăng ký.
- Stream body với byte cap/abort cho provider request; tái sử dụng HTTP boundary hiện có.
- Fail/STALE tạo Incident, trạng thái release và rollback runbook; giữ secret trên VPS.
- Live provider smoke chứng minh credential/connectivity; browser doubles không được gọi là OAuth user-flow thật. Luồng người dùng thật cần test account cấu hình riêng.

**Đóng việc khi:** release mới tự có live/provider/browser evidence đúng SHA; stale run, missing SHA, provider fail, body lớn/chậm và manual deploy được kiểm tra; không gửi email thật hoặc tác động chat trong smoke tự động.

### R3 — Verified Recovery Operations

**Trạng thái:** LOCAL VERIFIED / full DR BLOCKED — core 1.42.0. **Nguồn:** F08. **Foundation:** P3/backup/offsite/drill/retention.

- Actual backup 2026-10-08T09-40-40-682Z-105831 (snapshot 1.41.1) restored on an isolated fresh Mongo container/runtime extraction; 75 collections, 6083 documents, all four runtime roots and seven encrypted values verified. See [R3_RECOVERY_EVIDENCE.json](R3_RECOVERY_EVIDENCE.json).
- Manifest completeness, restored BSON checksum, file inventory, credential decryptability, evidence freshness/identity and scheduled resource gate implemented.
- Offsite unconfigured, external key retrieval unverified, full-service RTO not measured: **BLOCKED**, not DONE. Existing backup/drill schedules retained.
- Runbook/status semantics: [VERIFIED_RECOVERY_OPERATIONS.md](VERIFIED_RECOVERY_OPERATIONS.md). No production restore/delete was used for testing.

- Kiểm kê backup mới nhất, cron, manifest, retention, key escrow và provider offsite trước.
- Có báo cáo recovery point/RPO/RTO cùng kết quả drill và ngày kiểm tra.
- Kiểm thử mất VPS/volume trên môi trường cách ly: Mongo, uploads, custom code, addon-data và credential decryptability.
- Nếu offsite chưa cấu hình, báo giới hạn rõ và chuẩn bị setup; không tự đăng ký provider, không coi local backup là offsite.
- Chỉ bật lịch drill sau khi recovery point hợp lệ và đủ tài nguyên; giữ lựa chọn quản trị hiện có.

**Đóng việc khi:** backup thật được restore/drill cách ly với bằng chứng; hoặc ghi rõ BLOCKED phần offsite/escrow chưa có, không đánh dấu DONE vận hành bằng test doubles. Không restore/xóa production để thử.

### R4 — Cluster Observability & Resilience

**Trạng thái:** IMPLEMENTED — core 1.44.0; CI/deploy evidence kiểm theo release SHA hiện tại. Chi tiết: [CLUSTER_OBSERVABILITY.md](CLUSTER_OBSERVABILITY.md). **Nguồn:** F05. **Phụ thuộc:** R0/R1 trước thử scale thực tế.

- Sample theo instance + bucket, aggregate toàn cluster và per-node view.
- Semantics rõ cho RPS/counters/socket/shared Mongo backlog; percentile dùng dữ liệu phân phối, không cộng các p95.
- Redis outage/reconnect/missed invalidation: kiểm permission/session/presence và resync; fallback có trạng thái rõ.
- SLO/Incident dedupe, alert ngưỡng có ý nghĩa, budget CPU/RAM/backlog và retention.
- Load profile dùng lại P4; đo trên staging/runner, không burst production.

**Đóng việc khi:** hai node khác tải không ghi đè history, shared backlog không bị nhân đôi; node chết/Redis lỗi/reconnect có regression và capacity report giải thích được.

### R5 — End-to-End Quality & Browser Security

**Trạng thái:** IMPLEMENTED — core 1.45.0; acceptance suite và giới hạn tại [END_TO_END_QUALITY.md](END_TO_END_QUALITY.md), release gate theo exact SHA. **Foundation:** P2/P5/P7 và frontend hiện có.

- Ma trận ưu tiên: login/register/forgot → email/2FA/passkey/session replace; profile; admin quyền; outbox; backup; addon install/update; share và Site Studio.
- Desktop/mobile, vi/en, light/dark/system, deep-link/back/reconnect; cleanup shared socket không trùng listener.
- Kiểm tra API error chuẩn hóa, tránh stale render/mất draft và dữ liệu tài khoản khác.
- Public/profile/share/addon CSP trước hết report; chuyển inline script hợp lý rồi enforce theo trang, giữ custom JS và embed được phép.
- Giữ Metronic, App.actionMenu/App.toast/App.confirm, accessibility và không thêm polling mặc định.

**Đóng việc khi:** các user journey ưu tiên có browser/integration evidence, không chỉ test nội dung source; không lỗi JS/horizontal overflow/mất draft; tenant/permission/session boundary có regression.

### R6 — Addon Compatibility & Stronger Containment

**Trạng thái:** DONE — core 1.46.0 (process JSON prototype, không phải sandbox native toàn bộ). **Nguồn:** F07. **Foundation:** P6 trust/lifecycle/Module Registry.

**Chi tiết/evidence:** [ADDON_COMPATIBILITY_CONTAINMENT.md](ADDON_COMPATIBILITY_CONTAINMENT.md). Hai process/roots riêng kiểm digest và lifecycle; native mutable files cần shared storage operator assertion, chưa chứng nhận multi-VPS. Full CI chỉ theo yêu cầu; R6 dùng VPS targeted tests + Fast CI. R7/R8 chưa bắt đầu.

- Inventory gói mẫu và gói đang cài: core version/dataVersion/capability/hash/update state.
- Phân phối package theo digest và reconcile install/update/disable/quarantine/rollback trên mọi node; node thiếu package/version không nhận addon traffic. Mutable addon-data phải có nguồn dùng chung.
- Regression install/enable/update/migration fail/rollback/uninstall cho addon ưu tiên, không tự cập nhật mọi gói đã cài.
- Hiển thị rõ worker containment so với native trusted in-process.
- Thử process runner riêng cho native cần isolation mạnh; prototype một addon và host API nhỏ trước, không rewrite tất cả.
- Test CPU loop, heap pressure, network hang, leaked timers/listeners và core availability; budget và lifecycle audit dùng foundation hiện có.

**Đóng việc khi:** compatibility report và update/rollback evidence cho gói ưu tiên; guarantee native được ghi đúng. Process isolation chỉ DONE khi core sống trong thử nghiệm lỗi thực sự.

### R7 — Storage Lifecycle & Reversible Migration

**Trạng thái:** DONE — core 1.47.0 (implementation; rollout đối chiếu exact SHA). **Foundation:** Core Storage/S3/DR/Repair Tools.

**Chi tiết/evidence và giới hạn:** [STORAGE_LIFECYCLE.md](STORAGE_LIFECYCLE.md). Shared flags không provision filesystem; giữ production một node, R8 chưa bắt đầu.

- Phân loại public media/private addon files/addon-data/custom assets cho same-host và multi-host; Docker named volume không shared giữa VPS. Upload tại A phải đọc đúng tại B.
- Đối soát local/remote/reference, thiếu/orphan media và checksum; dry-run trước thao tác sửa/xóa.
- Migration local ↔ S3 hoặc đổi target có resume/checkpoint/verification; giữ URL và bản nguồn đến khi đối soát thành công.
- Không xóa object chỉ vì một lần scan không thấy reference; grace period/manifest/approval cho purge.
- Quota và quyền cho private addon files; tách media công khai khỏi file chia sẻ có password/expiry.
- Tác vụ dài dùng SystemTask và lease/operation lock đã chuẩn hóa.

**Đóng việc khi:** gián đoạn migration chạy tiếp được, target lỗi không mất source, checksum mismatch bị chặn, rollback có kế hoạch, kiểm cách ly tài khoản và URL cũ.

### R8 — Load Balancer Rollout & Rolling Deployment

**Trạng thái:** LB-A staging và tooling đã triển khai/kiểm trên VPS (1.48.0); exact-SHA GitHub/deploy gates vẫn bắt buộc. LB-B/HA chưa triển khai; production giữ một node. **Phụ thuộc:** R0/R1; các boundary R2–R7 liên quan phải đạt gate trong [LOAD_BALANCING_ARCHITECTURE.md](LOAD_BALANCING_ARCHITECTURE.md).

- LB-A: profile Compose/proxy chạy hai app node trên một VPS ở staging, sửa xung đột host port cố định; cùng Mongo/Redis/volumes.
- Nginx aaPanel tiếp tục làm HTTPS/reverse proxy; HTTP balancing và Socket.IO affinity/upgrade được test riêng. Không tắt polling mặc định để né affinity.
- Trust proxy chain/IP/quota/cookie HTTPS, per-node readiness/drain và removal from upstream phải được kiểm chứng; Docker health không tự tích hợp LB.
- Deploy từng node theo artifact/SHA, schema compatibility; node sai release/thiếu addon chưa ready.
- LB-B: nhiều VPS chỉ sau shared storage + addon distribution; test mất node, reconnect, quyền/session, job ownership và rollback.
- HA Mongo/Redis/LB là milestone hạ tầng riêng theo sizing; không tuyên bố hai container cùng host là HA.
- Khi thay đổi runtime/proxy/volume/deploy phải cập nhật DEPLOYMENT.md/CHANGELOG và có setup/runbook thực tế trong PR triển khai.

**Đóng việc khi:** staging hai node qua LB đạt các gate API/auth/socket/jobs/file/addon/metrics; failure/drain/rolling update có evidence; production rollout đúng topology được yêu cầu và resource budget. Chỉ ghi LB-A/LB-B DONE cho milestone thực sự đã chạy; chưa tự mua/thêm VPS hoặc đăng ký provider.

### Sau R0–R8: ứng viên, chưa đưa vào triển khai

- Workflow Automation nhẹ: nối Event Bus → điều kiện → action đã allowlist qua Job Queue/Webhook/Notification; chỉ xét sau idempotency/permissions/budget. Không tạo scheduler/event bus mới.
- API Developer Portal: tài liệu contract/scopes, ví dụ, sandbox test; kiểm source lại trước để tránh trùng API Management.
- Cải tiến addon theo nhu cầu thực tế, dựa trên compatibility và user journey đã kiểm chứng.

Không đưa “Xuất và xóa dữ liệu cá nhân” vào giai đoạn này. Banking giữ riêng addon theo AGENTS.md, không nhập vào core. Không tự triển khai ứng viên nếu người dùng chưa yêu cầu.

## Giai đoạn đã hoàn tất — Production-grade 1.31.x → 2.0

Yêu cầu addon riêng đã bổ sung: **Bot Telegram 1.1.0** — media/bình chọn/nút, gửi nhiều chat, chủ bot, quản trị nhóm/kênh, hồ sơ và realtime. Phạm vi này không thay đổi thứ tự roadmap lõi. Chi tiết vận hành tại [TELEGRAM_BOT.md](TELEGRAM_BOT.md).

> Baseline rà soát ngày 2026-10-06: core cũ P0–P9 đã hoàn tất. Giai đoạn này ưu tiên độ tin cậy, khả năng scale, bảo mật và khả năng phục hồi thay vì tiếp tục tạo thêm “trung tâm” trùng foundation hiện có.

### P0 — Release Hygiene & Reproducible Workspace

**Trạng thái:** DONE — core 1.31.3.

**Đã hoàn tất:**

- Xác định root cause permission drift: Git chỉ lưu executable bit của file thường nên file được editor/tool tạo ở `0600` vẫn commit dưới `100644`; `git reset --hard` không đảm bảo sửa lại group/other read bits.
- Deploy pin `umask 022`, tự đối chiếu tracked files với Git index, chuẩn hóa `100644 → 0644` / `100755 → 0755`, verify trước Docker build và làm tương tự khi rollback.
- Thêm `npm run release:hygiene`: bắt permission drift, package/package-lock version/dependency drift, Docker/CI không dùng `npm ci`, host `node_modules` lọt build context và `.well-known` bị track.
- `release:check` và Fast CI đều chạy hygiene check; production image tiếp tục cài dependency bằng clean `npm ci --omit=dev`.
- Đã chuẩn hóa các tracked file mode 600 tồn tại trên production source; test/release chạy trong clean workspace thay vì host `node_modules`.
- Tài liệu môi trường source checkout / Docker build context / test workspace / runtime image tại [RELEASE_HYGIENE.md](RELEASE_HYGIENE.md).

**Kết quả:** checkout sạch kiểm thử bằng non-root, tracked source/test không còn mode 600; dependency graph lấy từ lockfile thống nhất giữa CI và image; deploy báo/repair drift trước build; `.well-known/` vẫn ngoài release scope.

### P1 — Distributed Realtime, Presence & Rate Limit

**Trạng thái:** DONE — core 1.32.0.

**Foundation tái sử dụng:** Redis L2/PubSub, Socket.IO, AuthSession, Permission Engine.

**Đã hoàn tất:**

- Thêm Redis cluster bridge tương đương Socket.IO Redis adapter ở tầng realtime facade hiện có; giữ một điểm phát event trung tâm, không để module nghiệp vụ tự gọi Redis/Socket.IO rải rác.
- Room/user/role/permission/admin/system events được relay cross-instance; publisher bỏ self-message nên không duplicate.
- Session/user invalidation tác động cả socket đã kết nối lẫn socket đang handshake trên mọi Node instance.
- User + visitor presence connect/touch/disconnect được replicate; node mới sync live state từ cluster, stale entry vẫn tự hết theo TTL.
- Production chuyển `RATE_LIMIT_STORE` mặc định sang Redis; fixed-window counter atomic qua Lua và fail-open sang memory khi Redis lỗi, trừ flow `failClosed`.
- Module Registry hiển thị cluster driver/status, event published/received và shared rate-limit hits.
- Full CI có Redis 8 và regression thật với hai Node process + hai Socket.IO server: room delivery, presence, permission snapshot, session replace và quota chung.

**Chi tiết:** [DISTRIBUTED_REALTIME.md](DISTRIBUTED_REALTIME.md).

**Kết quả:** hai app instance có cùng realtime/session/presence/rate-limit semantics; Redis là distribution layer còn MongoDB vẫn là source of truth.

### P2 — CSP & Browser Security Hardening

**Trạng thái:** DONE — core 1.35.0.

**Baseline trước P2:** CSP còn script-src unsafe-inline/unsafe-eval và style-src unsafe-inline do Metronic/legacy compatibility.

Phạm vi:

- Đo/report vi phạm trước khi siết policy.
- Loại unsafe-eval trước.
- Chuyển inline script cần thiết sang file hoặc nonce/hash.
- Tách policy chặt cho /admin, /auth, /api khỏi public appearance/custom code.
- Giữ CAPTCHA Google/Cloudflare đúng nguồn tối thiểu.
- Rà custom CSS/JS để không buộc nới CSP cho trang quản trị/xác thực.
- Thêm regression test cho headers, nonce/hash và các trang login/register/admin.

**DONE:** core 1.35.0 — admin/auth dùng request nonce, admin/auth/API không còn unsafe-eval hoặc unsafe-inline trong script-src; inline event handler bị chặn, CAPTCHA giữ source tối thiểu, CSP report collector + public report-only candidate được bật, Chromium regression xác nhận login/register/admin không có enforce violation. Public/style inline compatibility được giữ có chủ đích cho bước hardening tiếp theo. Chi tiết: [CSP_HARDENING.md](CSP_HARDENING.md).

### P3 — Disaster Recovery & Restore Drill

**Trạng thái:** DONE — core 1.36.0.

**Foundation tái sử dụng:** Backup/Verification, offsite foundation, Object Storage, SystemTask, Audit.

Phạm vi:

- Định nghĩa RPO/RTO thực tế.
- Backup MongoDB + volume cần thiết + cấu hình/secret metadata an toàn.
- Offsite backup lifecycle và retention.
- Restore từ backup/offsite vào môi trường sạch.
- Kiểm tra checksum/manifest trước restore.
- Restore drill định kỳ có SystemTask/Audit/Incident nếu fail.
- Runbook mất VPS, mất Mongo volume, lỗi object storage, rollback version.

**DONE:** core 1.36.0 — RPO/RTO rõ ràng, recovery.json kiểm checksum toàn bộ DB/source/runtime, backup thêm addon-data, offsite AES-GCM có retention/delete/direct verify, restore drill local/offsite chạy Mongo + source + runtime trong môi trường cách ly qua SystemTask/Audit/Event/Incident, có clean-machine CLI và runbook mất VPS/Mongo/object storage/rollback. Integration test dựng recovery point và phát hiện archive bị sửa trước restore. Chi tiết: [DISASTER_RECOVERY.md](DISASTER_RECOVERY.md).

### P4 — SLO, Metrics & Capacity

**Trạng thái:** DONE — core 1.34.0.

**Foundation tái sử dụng:** System Health, Database Health, Incident Center, Event Timeline, Analytics.

Phạm vi:

- Theo dõi p50/p95/p99 latency, error rate, event-loop lag, memory, Mongo/Redis latency.
- SLO/threshold cho auth, API admin, webhook, job queue và public pages.
- Capacity dashboard theo request rate/job backlog/socket count.
- Alert chỉ khi vượt ngưỡng có ý nghĩa; tránh duplicate Incident.
- Load test có profile rõ: guest traffic, login burst, webhook burst, addon/public share.

**DONE:** core 1.34.0 — rolling metrics 15 phút cho Auth/Admin API/Public/Webhook/Job, p50/p95/p99 + error rate, event-loop/RSS/Mongo/Redis, backlog/socket/RPS dashboard, baseline 5 phút có retention, threshold cấu hình được, Incident/Event Timeline chống trùng và 4 load-test profile an toàn. Chi tiết: [SLO_CAPACITY.md](SLO_CAPACITY.md).

### P5 — Admin Frontend Modularization & Information Architecture

**Trạng thái:** DONE — core 1.33.0.

**Baseline trước P5:** public/js/admin.js khoảng 4.2k dòng; sau P5 entry core còn khoảng 616 dòng và feature được tách theo module lazy-load.

Phạm vi:

- Giữ một entry loader trung tâm, nhưng tách từng group/tab lớn thành module dễ debug.
- Không tăng số require/mount backend rải rác.
- Chuẩn hóa Website/System/Hệ Thống Nâng Cao theo information architecture mới.
- Tận dụng Metronic 8.2.1, dark/system theme, responsive và accessibility.
- Giữ deep-link /admin?tab=... tương thích.
- Browser test cho navigation/quyền/subtab/mobile.

**DONE:** core 1.33.0 — admin entry chỉ điều phối/helper/quyền/lifecycle; 6 module feature có cleanup riêng, dependency theo tab được lazy-load, deep-link `/admin?tab=...` và API contract giữ nguyên.

### P6 — Addon Trust, Isolation & Lifecycle

**Trạng thái:** DONE — core 1.37.0.

**Foundation tái sử dụng:** Addon manager, ZIP inspection, permissions/capabilities, rollback revisions, Module Registry.

Phạm vi:

- Trusted publisher/signature hoặc checksum allowlist cho addon chính thức.
- Permission/capability diff trước update.
- Resource budget: upload/body/job/runtime/cron/network phù hợp từng capability.
- Health/quarantine theo addon, không kéo core xuống.
- Rollback version + migration compatibility rõ.
- Audit install/update/enable/disable/permission/data migration.
- Test addon lỗi, addon treo, addon upgrade fail và rollback.

**DONE:** core 1.37.0 — content-checksum trust + official source verification, capability fingerprint approval, worker permission isolation, host-mediated network, resource budgets, addon-local health/quarantine, migration compatibility, rollback, lifecycle audit và crash/hang/upgrade-fail regression. Một addon lỗi không làm mất availability của core hoặc addon khác. Chi tiết: [ADDON_TRUST_ISOLATION.md](ADDON_TRUST_ISOLATION.md).

### P7 — External Provider & Release Smoke Matrix

**Trạng thái:** DONE — core 1.38.1.

**Lý do:** CI hiện dùng provider doubles tốt, nhưng Google/Facebook/CAPTCHA/Turnstile với key thật vẫn cần smoke sau cấu hình.

Phạm vi:

- Smoke checklist cho Google OAuth, Facebook OAuth, reCAPTCHA v2/v3, Turnstile, Telegram OTP, SMTP, S3/R2/MinIO.
- Không đưa secret production vào CI.
- Browser matrix desktop/mobile cho auth, admin navigation, theme system và i18n.
- Release candidate smoke trên staging hoặc tài khoản test trước production.
- Ghi kết quả provider thực tế vào release evidence.

**DONE:** core 1.38.1 — ProviderSmoke evidence gắn core version + exact release SHA; live smoke Google/Facebook/CAPTCHA/Telegram/SMTP/S3; production public-browser smoke chạy hậu deploy trên GitHub runner thay vì ép VPS ít RAM mở Chromium; admin browser matrix dùng disposable MongoDB; Metronic Provider & Release Smoke Center, CLI release:smoke và rollback runbook. Chỉ provider thực sự bật mới release-blocking; configured-but-disabled là INACTIVE. Chi tiết: [PROVIDER_RELEASE_SMOKE.md](PROVIDER_RELEASE_SMOKE.md).

### Thứ tự thực hiện giai đoạn mới

P0 → P1 → P2 → P3 → P4 → P5 → P6 → P7

Ngoại lệ: bug production hoặc lỗ hổng xác nhận được luôn được ưu tiên trước roadmap.

## Bổ sung theo yêu cầu

- [x] Google/Facebook login, OTP Telegram thay mật khẩu và Google reCAPTCHA v3 — core 1.28.0; xem [AUTH_METHODS.md](AUTH_METHODS.md).
- [x] P6 Object Storage Drivers — core 1.27.0; xem [OBJECT_STORAGE.md](OBJECT_STORAGE.md).
- [x] P7 Event Timeline nâng cao — core 1.28.0; xem [EVENT_TIMELINE.md](EVENT_TIMELINE.md).
- [x] P8 Redis / Distributed Cache — core 1.29.0; xem [CORE_CACHE.md](CORE_CACHE.md).
- [x] P9 Module Auto-Recovery — core 1.30.0; xem [MODULE_AUTO_RECOVERY.md](MODULE_AUTO_RECOVERY.md).

## Đã hoàn tất

- [x] Secrets / Credentials Center
- [x] Permission Engine
- [x] Event Bus
- [x] Persistent Job Queue
- [x] Migration Manager
- [x] Feature Flags
- [x] Incident Center
- [x] Security Defense Center
- [x] Core Storage / Media Manager
- [x] Object Storage Drivers
- [x] Data Retention Manager
- [x] Module Registry / Dependency Health
- [x] Repair Tools
- [x] Core Caching Layer
- [x] Data Import / Export Center
- [x] Trash / Soft Delete / Restore Center
- [x] API Management Center
- [x] Webhook Platform
- [x] Database & Index Health Manager
- [x] Event Timeline nâng cao
- [x] Redis / Distributed Cache
- [x] Module Auto-Recovery

## Ưu tiên tiếp theo

### P0 — Webhook Platform

**Trạng thái:** DONE (core 1.20.0; CI/CD của commit hiện tại là nguồn xác nhận rollout)

**Chi tiết:** `docs/WEBHOOKS.md`; endpoint, chữ ký HMAC, delivery log, retry/replay, phục hồi pending, quyền và UI đã triển khai.

**Lý do ưu tiên:** Event Bus + Job Queue đã sẵn, nên Webhook là lớp tích hợp ngoài tự nhiên tiếp theo và dùng lại được cho core/addon.

Mục tiêu tối thiểu:

- Webhook endpoint CRUD.
- Chọn event để subscribe.
- Secret ký HMAC.
- Delivery chạy qua Job Queue.
- Retry/backoff.
- Timeout + giới hạn response body.
- Delivery log: request, response status, duration, attempts, error.
- Enable/disable endpoint.
- Manual retry.
- Test webhook.
- Permission `webhooks.read/write`.
- Core Platform/Admin UI theo Metronic.
- Audit Log.
- Event examples phải dùng Event Bus hiện có, không tạo event system thứ hai.

Hoàn thành P0 rồi dừng.

### P1 — API Management Center

**Trạng thái:** DONE — core 1.22.0
**Source:** services/apiScopes.js, services/apiManagement.js, models/ApiUsageHour.js, public/js/api-management.js.
**Chi tiết:** [API_MANAGEMENT.md](API_MANAGEMENT.md). Quota MongoDB theo key, audit lifecycle, usage TTL 30 ngày, admin grants và realtime. Rollout đối chiếu CI/CD commit hiện tại.

Mục tiêu:

- API key riêng cho external app/addon integration.
- Scope.
- Expiration.
- Revoke/rotate.
- Rate limit.
- Last used / usage metrics.
- Audit.
- Admin UI.
- Không dùng JWT login của user như API key lâu dài.

### P2 — Trash / Soft Delete / Restore Center

**Trạng thái:** DONE — core 1.23.0
**Source:** services/trash.js, models/TrashResource.js, public/js/trash.js; core.features và native addon API.
**Chi tiết:** [TRASH.md](TRASH.md); rollout đối chiếu CI/CD commit hiện tại.

Mục tiêu:

- Soft delete registry.
- Restore.
- Delete forever.
- Auto purge theo retention.
- Actor/resource/snapshot metadata.
- API để addon đăng ký resource có thể đưa vào Trash.

### P3 — Database & Index Health Manager

**Trạng thái:** DONE (core 1.21.0; ưu tiên phần 4 theo yêu cầu ngày 2026-10-05)
**Chi tiết:** `docs/DATABASE_HEALTH.md`. Dùng lại Repair Tools; metadata size/count, ping, serverStatus operations/connections, hourly history 30 ngày và growth đã triển khai. Không bật profiler.

Mục tiêu:

- Collection size/doc count.
- Index size.
- Missing/extra/drift overview.
- Growth trend.
- Connection health.
- Query/operation health nếu có dữ liệu đáng tin.
- Repair action phải tái sử dụng Repair Tools, không duplicate.

### P4 — Data Import / Export Center

**Trạng thái:** DONE — core 1.24.0
**Source:** services/dataTransfer.js, models/DataTransferPlan.js, public/js/data-transfer.js.
**Chi tiết:** [DATA_TRANSFER.md](DATA_TRANSFER.md). JSON safe configs/roles/features/site/layout; preview/validation, CAS, partial result, draft-only và SystemTask/Audit. Rollout đối chiếu CI/CD commit hiện tại.

Mục tiêu:

- Export/import JSON, CSV hoặc ZIP tùy loại dữ liệu.
- Preview + validation + dry-run trước import.
- Config/roles/feature flags/site settings/layout và các resource an toàn khác.
- SystemTask + Audit cho tác vụ dài.
- Không import secret không mã hóa.

### P5 — Secrets / Credentials Center

**Trạng thái:** DONE — core 1.25.0
**Source:** services/credentials.js, services/credentialProviders.js, models/CredentialCheck.js, public/js/credentials.js.
**Chi tiết:** [CREDENTIALS.md](CREDENTIALS.md). Hệ Thống Nâng Cao là tab Admin riêng; encrypted Config/CAS, metadata/validation, quyền/audit/socket. Rollout đối chiếu CI/CD commit hiện tại.

Mục tiêu:

- Inventory secret theo provider/module.
- Masked display.
- Rotate/update.
- Last updated / validation status.
- Permission riêng.
- Không hiển thị plaintext secret trong UI/log.

### P6 — Object Storage Drivers: S3 / R2 / MinIO

**Trạng thái:** DONE (core 1.27.0)
**Hướng dẫn:** [OBJECT_STORAGE.md](OBJECT_STORAGE.md) — signed S3, encrypted keys, checksum copy giữ local, health/grants/audit/socket. Chưa có reverse migration/remote backup; giới hạn được ghi rõ.
**Foundation:** Core Storage abstraction.

Mục tiêu:

- Driver interface tương thích Core Storage.
- S3-compatible backend trước.
- Migration/copy tool local → object storage.
- Health/status.
- Không đổi URL/module contract nếu không cần.

### P7 — Event Timeline nâng cao

**Trạng thái:** DONE — core 1.28.0
**Foundation tái sử dụng:** Event Bus + CoreEvent.
**Chi tiết:** [EVENT_TIMELINE.md](EVENT_TIMELINE.md).

Đã hoàn tất:

- search/filter nâng cao,
- correlation/request ID tự động từ request context,
- actor/resource linkage,
- deep links tới Incident/SystemTask/Audit,
- retention visualization dùng Data Retention Manager hiện có,
- index migration và regression test.

Không tạo event store mới.

### P8 — Redis / Distributed Cache

**Trạng thái:** DONE — core 1.29.0
**Foundation:** Core Cache API.
**Chi tiết:** [CORE_CACHE.md](CORE_CACHE.md).

Đã hoàn tất:

- L1 memory giữ API đồng bộ hiện tại; Redis L2 nằm hoàn toàn sau Core Cache API.
- `remember()` đọc Redis khi L1 miss; module/addon không gọi Redis trực tiếp.
- Pub/Sub invalidation giữa nhiều Node instance; namespace có rebuilder tự reload nguồn bền vững.
- Namespace/TTL/metrics/rebuilder semantics giữ tương thích.
- Fail-open sang memory nếu Redis unavailable; Module Registry báo degraded.
- Docker Redis private network, AOF persistence, healthcheck và Core Platform metrics.

### P9 — Module Auto-Recovery

**Trạng thái:** DONE — core 1.30.1
**Foundation:** Module Registry + Repair Tools + SystemTask.
**Chi tiết:** [MODULE_AUTO_RECOVERY.md](MODULE_AUTO_RECOVERY.md).

Đã hoàn tất:

- Chỉ cho phép Repair Tool `autoSafe: true`, non-destructive và risk low tự chạy.
- Policy hiện tại: Redis reconnect, Config cache rebuild và Permission Engine cache rebuild; các action destructive/manual-only không được tự chạy.
- Hai health check lỗi liên tiếp trước recovery, cooldown 5 phút.
- Circuit breaker mở 30 phút sau 3 recovery thất bại trong cửa sổ 30 phút.
- State/lease lưu MongoDB để nhiều Node instance không chạy trùng recovery.
- Mỗi recovery chạy qua SystemTask, ghi Audit và Incident.
- Không tự restart process/container, disable addon hay chạy repair destructive.

## Cách cập nhật trạng thái

Khi hoàn thành một mục:

1. Đổi `[ ]` thành `[x]` hoặc ghi `DONE`.
2. Ghi commit/PR chính vào `PROJECT_STATUS.md` nếu hữu ích.
3. Nếu phát hiện foundation mới làm thay đổi thứ tự ưu tiên, cập nhật roadmap và nêu lý do.
4. Mục tiếp theo trở thành mục chưa DONE có priority cao nhất.
5. Dừng; không tự triển khai mục kế tiếp nếu người dùng chưa yêu cầu.


## Nghiệm thu hiện tại — 16/10/2026

[Báo cáo nghiệm thu 16/10/2026](NAVIGATION_FINAL_ACCEPTANCE_20261016.md). N1–N7 đã merge/deploy; N8 PR #57 đã merge/deploy ngày 15/10. Trạng thái PR_REVIEW trong các snapshot triển khai cũ không còn là trạng thái hiện tại. Kiểm thử web mới, SHA, runtime và giới hạn được ghi ở báo cáo trên; không nâng nhãn bằng chứng baseline thành kết quả mới. Theo hướng ứng dụng Android thực thụ của chủ repository, nghiệm thu thiết bị được theo dõi riêng; Android/PWA/TWA thật chưa được chứng nhận.

Android native và gate thiết bị thật được theo dõi riêng tại [#81](https://github.com/isbase64/myapp/issues/81); chưa có chứng nhận Android/PWA/TWA thật.

## Table Pagination Phase 2 — Cron follow-up (2026-10-17)

- [x] Source Cron job list và nested history: server cursor, 10 dòng/lô, 80%, retry/cleanup.
- [x] Website cleanup chỉ truy vấn 3 task liên quan, API cũ còn giữ tương thích.
- [ ] Browser/device acceptance, CI GitHub đúng head, merge/deploy cho đợt Cron.
- [ ] Rà soát các bảng lớn còn lại và virtualization có chọn lọc trước khi đóng Issue #104.

## Table Pagination Phase 2 — Wallet follow-up (2026-10-17)

- [x] Source Wallet Admin directory: server page 10 + infinite scroll 80%, bộ lọc, cleanup, retry.
- [x] Source Wallet user/Admin transaction history: cursor `sequence`, 10 dòng/lô + infinite scroll 80%.
- [x] Giữ API default 20 và cơ chế tài chính hiện tại; regression unit mới cho API pagination.
- [ ] GitHub exact-head CI và browser acceptance vi/en dark/light mobile/desktop, Mongodb thật, socket refresh khi loadMore đang chạy; merge/deploy chỉ sau gates.
- [ ] Website, Addon Manager, Webhooks và các bảng khác còn cần phân loại fetch-all so với bảng nhỏ; Virtual Scrolling riêng khi đủ điều kiện.

## Table Pagination Phase 2 — Part 4 (2026-10-18)

- [x] Source: Website configs, Addon Manager cards và Webhook deliveries dùng server-side cursor/lazy append 10 dòng/lô ở ngưỡng 80%, có cleanup/retry/generation.
- [x] Giữ các API legacy và che giá trị nhạy cảm; Webhook deliveries ổn định theo `createdAt,_id` và indexes.
- [ ] Xử lý Webhook endpoint table/filter fetch-all và các bảng động còn lại; đánh giá Addon compatibility khi nhiều máy.
- [ ] Real browser acceptance vi/en, dark/light, 320/390/desktop, Socket.IO khi đang load, network failure/retry, real Mongo index, GitHub exact-head CI, merge/deploy.
- [ ] Addons độc lập/Android Native/Virtual Scrolling có chọn lọc và nghiệm thu trước khi đóng Issue #104.

- [ ] Part 4 Fast CI blocker: existing addon sandbox `ERR_WORKER_INVALID_EXEC_ARGV` on main, tracked [#108](https://github.com/isbase64/myapp/issues/108); fix securely before releasing #104 part4.

## Table Pagination Phase 2 — Part 5 (2026-10-18)

- [x] Source: Webhook endpoint table phân trang cursor 10 dòng/lô/Infinite Scroll 80%, lựa chọn bộ lọc tìm kiếm endpoint riêng, dữ liệu options giới hạn 20.
- [x] Legacy Webhook API, quyền và mã hóa signing keys không thay đổi; HTTP/unit regression được bổ sung.
- [ ] Browser/integration trên MongoDB test độc lập, vi/en dark/light 320/390 desktop, socket/retry và real index acceptance.
- [ ] Addons UI bên thứ ba, Admin lists còn lại, Android Native, Virtual Scrolling và CI/merge/deploy; #104 giữ OPEN.

## Table Pagination Phase 2 — Addon Menu & Đặt món Part 6 (2026-10-18)

- [x] Source addon sample: Admin order cards và feedback cards tải server page 10 theo 80%, cleanup và retry, giữ cơ chế socket tự nhận đơn.
- [x] `limit` API có validation, mặc định 30 tương thích phiên bản addon cũ; unit/regression bổ sung.
- [ ] Nghiệm thu/trình duyệt thật, offset insert race khi dữ liệu lớn, addon upgrade trên test môi trường tách biệt; **chưa phát hành gói Addon đã cài**.
- [ ] Các addons độc lập còn lại, Android Native, selective Virtual Scrolling và đóng checklist Issue #104 sau khi có bằng chứng.


## Table Pagination Phase 2 — OSINT Scan History Part 7 (2026-10-18)

- [x] Source OSINT (5 tools/gói hợp nhất): server cursor owner-scoped 10/lô, metadata provider chỉ tải lần đầu, hasActive chính xác.
- [x] UI lịch sử quét Infinite Scroll 80%, tương thích legacy GET /, chống race/socket refresh, cleanup/retry.
- [ ] MongoDB/browser runtime, upgrade addon đang cài, vi/en dark/light mobile/desktop; GitHub CI/merge chỉ sau nghiệm thu.
- [ ] Các tiện ích khác còn fetch-all, Android Native và Virtual Scrolling có chọn lọc.


## Table Pagination Phase 2 — Banking history part 8 (2026-10-18)

- [x] Banking: transaction cursor 10/lô và transfer list cursor 10/lô (không còn giới hạn 100 khi cuộn), Infinite Scroll 80%, owner scope.
- [x] Backward compatibility: old transaction default 50, old transfer array max 100; giữ nguyên xử lý chuyển tiền/OTP/đối soát và semver bump mẫu 1.3.0.
- [ ] GitHub exact-head CI, Mongo sandbox DB, vi/en/dark/light/mobile/desktop, retry/offline/socket, chuyển khoản/OTP trong staging; thực hiện upgrade addon đã cài riêng sau backup/trust/acceptance.
- [ ] Các addon còn lại, Android Native, selective Virtual Scrolling và nghiệm thu cuối Issue #104.


## Table Pagination Phase 2 — Telegram Delivery Log Part 9 (2026-10-18)

- [x] Telegram Bot sample: delivery history cursor `_id` 10/lô; Infinite Scroll 80%, legacy array 100 giữ nguyên; quyền và generation scope vẫn áp dụng.
- [x] Tests HTTP, template vi/en và phiên bản Addon mẫu `1.2.0`.
- [ ] Telegram chats/received updates vẫn bị cap 100; nâng cấp phải giữ selection broadcast và Mixed update IDs.
- [ ] Real Mongo/browser/device, upgrade addon đang cài với backup/rollback, GitHub exact-head CI; Android Native và selective Virtual Scrolling vẫn nằm trong Issue #104.


## Table Pagination Phase 2 — Telegram received updates part 10 (2026-10-18)

- [x] Telegram received update history opt-in server cursor 10/lô hỗ trợ cả `_id` Mixed kiểu số/chuỗi, giữ API legacy và permission.
- [x] UI Metronic Infinite Scroll ngưỡng 80%, cleanup/generation, i18n template và unit HTTP regression.
- [ ] MongoDB staging kiểm chứng `$expr`/compound indexes, browser vi/en/mobile/light/dark, real socket/retry, upgrade installed-addon có backup/rollback.
- [ ] Telegram chats/broadcast selection cap 100, Addons còn lại, Android Native và Virtual Scrolling có chọn lọc; Issue #104 chưa đóng.


## Table Pagination Phase 2 — Telegram Chats + Broadcast Selection Part 11 (2026-10-18)

- [x] API Telegram chats opt-in cursor/limit/search với `lastSeenAt,_id` hỗ trợ Mixed IDs, giữ array legacy và generation scope.
- [x] UI hai bảng dùng chung cursor/10 dòng/lô, Infinite Scroll 80%, checkbox selection tồn tại qua load/search/refresh, retry/cleanup và i18n vi/en.
- [x] Sample manifest Telegram `1.4.0` và HTTP/unit regression cho >100 chat, concurrent insert, search và access control.
- [ ] GitHub CI trên đúng commit, MongoDB staging thật, vi/en/dark/light/mobile/desktop và manual broadcast selection acceptance.
- [ ] Triển khai addon đã cài phải có backup/rollback; các module khác, Android Native, Virtual Scrolling nếu thực sự cần và đóng Issue #104 sau nghiệm thu.

## Table Pagination Phase 2 — QR Studio Part 12

- [x] QR Studio management UI: remote pagination 10/lô, 80% Infinite Scroll, filter/reset/generation/retry/cleanup; stable `_id` tie and compound owner index.
- [x] QR Studio sample semver 1.5.0; giữ API legacy, permissions, mutation workflows.
- [ ] Browser/mobile acceptance với QR thực, test upgrade Addon đã cài/backup/rollback và high-volume offset race; chỉ triển khai gói sau nghiệm thu.

Agent0.5 local checkpoint: targeted protocol/notification/isolated Mongo+Socket.IO 11/11 PASS; Chromium vi/en ×390/1280 PASS; Fast CI 54/54 PASS plus static/format/hygiene. Android SDK/JDK builder is unavailable locally; native compile/lint/Robolectric is a required GitHub APK gate. Physical-device acceptance remains pending. No Full CI.


## Android Automation S2 consolidation — 2026-10-21

S1/S2 stacked sources and uncertain-receipt lease guard consolidated on main Agent 0.6.1/code8. Executable JS now uses a dedicated QuickJS WASM interpreter with hard memory/CPU limits and validated JSON RPC; JSON/YAML/static-JS imports remain compatible. Real Mongo two-process lease and HTTP/auth/CSRF/revision/Socket.IO receipt/unknown/privacy tests passed 2/2 in isolated containers. S3 UI stays separate (#137). Exact-head Fast CI, release and physical-device acceptance are tracked in the consolidation PR; do not infer completion from local tests. No Full CI. Runbook: docs/ANDROID_AUTOMATION_S2_SERVER.md.


## Android Automation S3 — released in PR #141, 2026-10-21

S2 server #139 and signed Agent 0.6.2 #140 are merged/deployed; physical read-only QuickJS run completed with succeeded receipt and three steps (e9405326-2320-49f5-ad94-8be075f1351f). S3 brings Script Manager to Admin → Android Agent: JSON/YAML/executable JS import/editor/validation, CAS revisions/restore/export, enable/run confirmation, transient results, session-private redacted history, 10-row/80% cursor pagination and shared Socket.IO invalidation/cleanup. Exact-head related/Fast CI, browser/Mongo acceptance and main deploy/runtime evidence must pass before release completion; final evidence belongs to the S3 PR. No Full CI or APK edits. First-attempt ADB connection failure is explicitly deferred by owner to the next APK stage. S4–S7 remain separate. Runbook: docs/ANDROID_AUTOMATION_S3_DASHBOARD.md.
## Private standalone release continuation — 2026-11-04

Keep the current private repository plan. Complete external exact-source
publication permits, public Sigstore image/ZIP verification and an approved
read-only lab distribution endpoint. Retain all readiness/migration and data
ownership gates. Quangpro's real app/HTTPS/recreation test is evidence for one
runtime, not completion of signed release, application rollback or the real
Ubuntu/Debian/AlmaLinux clean/aaPanel matrix. GitHub configuration is documented
in `standalone-installer/GITHUB_PRIVATE_RELEASE.md`.

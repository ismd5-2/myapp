## Chưa phát hành

- [Trung tâm phòng thủ 1.217.0](docs/ADMIN_SYSTEM_USER_GUIDE.md#23-trung-tâm-phòng-thủ) tách tổng quan, cách ly IP, sự kiện, chính sách và danh sách chặn URL. Biểu đồ hiển thị lưu lượng và tỷ lệ lỗi theo tiến trình. Bấm IP để tra đúng lịch sử, lọc theo mức độ hoặc nguồn cách ly. Chỉ tải bảng đang mở và giữ bộ lọc, bản nháp khi đổi thẻ. Học lại mức cơ sở cần xác nhận.
- [Cập nhật hệ thống 1.216.3](docs/PRODUCTION_UPDATE.md) cho phép Admin tiếp tục theo dõi hệ thống khi triển khai. Hộp thoại “Hệ thống đang cập nhật” vẫn bảo vệ bản nháp của người dùng thường và khách.
- [Proxy & VPN 1.216.2](docs/OUTBOUND_PROXY_VPN.md) giảm RAM khi chạy nhiều VPN, kiểm tra trạng thái giao diện mạng trực tiếp trong kernel và gộp các truy vấn DNS đồng thời cho cùng tên máy. Mỗi VPN vẫn được phục hồi độc lập.
- Fleet 1.216.1 giảm lỗi 503 khi đầu dò tạm mất kết nối. Chỉ giữ tuyến đang chạy thêm một vòng nếu backend xác nhận đúng SHA và sẵn sàng. Sai phiên bản vẫn bị chặn ngay.
- [Proxy & VPN 1.216.0](docs/OUTBOUND_PROXY_VPN.md) gộp các VPN đang bật vào một container cho mỗi dự án Compose. Mỗi hồ sơ có tiến trình, vùng mạng và tường lửa riêng. Khi tiến trình dừng hoặc bị treo, bộ giám sát khởi động lại riêng VPN đó. Cần cập nhật đồng bộ web, worker và bộ điều phối trên VPS.
- Fast CI kiểm tra vòng phụ thuộc trên cây hợp nhất của PR. Auto Merge kiểm lại trước khi squash và đối chiếu commit cha cùng cây Git của kết quả trước khi gọi CI trên `main`.

- [Liên hệ 1.215.0](docs/CORE_STUDIO.md#trang-liên-hệ) thêm trang công khai `/contact`. Studio cho phép sửa HTML Việt và Anh, CSS và JavaScript riêng, xem trước và khôi phục phiên bản. Trang dùng email công khai và luồng phiếu hỗ trợ hiện có.

- [Khôi phục triển khai AWS 1.214.0](docs/AWS_SOURCE_RELEASE.md#automatic-source-recovery-12140) bổ sung bộ giám sát sau khởi động và mỗi phút, xác minh bản cũ, giới hạn hai lần quay lui dịch vụ, điều phối lượt chờ và cảnh báo trong Cập nhật. Mặc định chỉ quan sát.

- [Ngôn ngữ 1.213.0](docs/FRONTEND_I18N.md#quản-lý-khóa-và-dịch-tự-động-từ-12130) thêm cờ và danh sách quốc gia theo mã ngôn ngữ. Admin có thể tạm dừng hoặc tắt dịch tự động riêng từng ngôn ngữ, duyệt hàng loạt qua bản nháp và xóa khóa tự tạo sau khi xác nhận. Danh sách khóa chỉ mở nội dung khi chọn xem hoặc sửa.
- [Android Agent 0.7.0 và Dashboard 1.213.0](docs/ANDROID_AGENT_POSTMAN_RECORDER.md) thêm Tổng quan Morphe, năm mục điều hướng, chất lượng ảnh tự động, kết nối lại, ghi thao tác từ điện thoại hoặc Dashboard và thử từng bước. Video MP4 không âm thanh cần xác nhận trên điện thoại mỗi phiên và chỉ xuất khi người dùng chọn.

- [Cửa hàng 1.212.0](docs/COMMERCE_M3.md) có ảnh đại diện, trang chi tiết, lọc theo danh mục và giỏ hàng hiển thị số dư. Quản trị có biểu mẫu tạo và sửa sản phẩm, gợi ý mã từ tên, chấp nhận mã viết hoa, báo mã trùng và nhắc nhập nội dung bàn giao. Có thể ngừng bán và đưa sản phẩm đủ điều kiện vào thùng rác trong một lần xác nhận. Tab Danh mục sản phẩm có tìm kiếm, thêm, sửa và xóa.

- **Đăng nhập 1.211.1** giữ đích nội bộ trong `redirect` cho cả người dùng và quản trị viên khi đăng nhập bằng mật khẩu hoặc mã Telegram, kể cả qua 2FA và duyệt thiết bị. Mở lại liên kết khi đã đăng nhập cũng về đúng trang. Các bước xác minh email và đổi mật khẩu bắt buộc vẫn được ưu tiên.

- [Messenger Fanpage 1.210.0](docs/FACEBOOK_MESSENGER.md#hộp-thư-fanpage-cho-muse) tách trạng thái mở, trả lời, giao và đọc. Admin và MCP hỗ trợ lọc, đồng bộ bù theo `limit` (mặc định 10 tin mỗi cuộc), dừng khi nhân viên tiếp nhận và đối soát gửi chưa rõ kết quả. Admin cần xem ảnh trước khi duyệt nháp ảnh Trang. Có thể cấp riêng quyền báo đang nhập và thí điểm trả lời nguyên văn FAQ sau khi thử có giám sát. Cập nhật web và worker cùng phiên bản. Giữ nguyên biến môi trường.

- [Messenger Fanpage 1.209.0](docs/FACEBOOK_MESSENGER.md#lịch-sử-fanpage-cho-muse) thêm đối chiếu đăng ký qua Meta App ID, số liệu hộp thư Trang và đọc lịch sử hai chiều theo quyền riêng từ Admin hoặc MCP. Bỏ `limit` lấy tối đa 10 tin, truyền N lấy tối đa N tin và báo khi dữ liệu thiếu. Ứng dụng có quyền lịch sử cần duyệt trước khi gửi. Bản standalone có thêm biến tùy chọn `FB_PAGE_APP_ID`.

- [Mẫu Agent MCP](docs/MCP_SERVER.md#tự-phục-hồi-hộp-thư) giữ trạng thái đọc bù qua lượt chờ hết hạn, nhận diện lỗi HTTP của SDK khi thử lại ACK và dừng khi mất quyền. Mẫu Messenger hỗ trợ chờ nhóm hoặc chờ cả chat riêng và nhóm với hai cursor độc lập.

- [Tối ưu tải mã](docs/LARGE_FILES.md) cho Admin và Studio theo tab. Các trang dùng chung chỉ nạp biểu mẫu xác thực khi cần. Máy chủ tái sử dụng kết quả phân tích mã tĩnh khi chọn bản dịch.

- [Sức khỏe hệ thống 1.208.0](docs/ADMIN_SYSTEM_USER_GUIDE.md#22-sức-khỏe-hệ-thống) hiển thị xu hướng và đỉnh CPU, RAM, ổ đĩa trong phiên xem. Admin có thể lọc dịch vụ cần kiểm tra, xem số kết nối, nhận biết dữ liệu gián đoạn và tìm trong các nhóm lỗi gần đây bằng tiếng Việt không dấu. Bấm mã yêu cầu để mở nhật ký tương ứng. Giữ nguyên phân quyền và ngưỡng cảnh báo.

- [Proxy & VPN 1.207.0](docs/OUTBOUND_PROXY_VPN.md) tự thêm dịch vụ dùng bộ gửi HTTP/HTTPS chung và tiện ích đã cài có quyền mạng vào Định tuyến. Tuyến mới kế thừa cấu hình hiện có. Có thể tìm theo tên hoặc mã, đặt tuyến riêng cho Facebook & Messenger và Quản lý Package. Quy tắc tiện ích vẫn còn khi gỡ và cài lại.

- [Admin → GitHub 1.206.0](docs/GITHUB_APP_MANAGEMENT.md#duyệt-repository) thêm lọc theo trạng thái, sao chép SHA, đảo chiều so sánh và xem diff có màu. Tab giữ bộ lọc khi làm mới. Danh sách phân biệt PR đã gộp và đã đóng, cho tải tiếp khi trang Issues chỉ chứa PR. Hủy hoặc chạy lại job lỗi cần khớp lần thử và SHA. Cập nhật cùng phiên bản trình quản lý trên máy chủ để có đủ thông tin này.

- [MCP 1.205.0](docs/MCP_SERVER.md#tự-phục-hồi-hộp-thư) theo dõi riêng từng ứng dụng Zalo, Telegram và Messenger. Mẫu Agent tự nối lại, gia hạn OAuth và báo đang xử lý. Worker chỉ kiểm tra tin có quyền ACK, gộp sự cố giữa các máy và gửi thư phục hồi.

- [Zalo](docs/ZALO_MCP_DIALOGUE.md#thông-báo-một-lần) và [Telegram](docs/TELEGRAM_BOT.md#thông-báo-một-lần) 1.204.0 nhận tin riêng đầu tiên qua MCP, bỏ tin nhắn yêu cầu kích hoạt và cho phép đặt lời chào một lần. Lệnh `/ai off` được ghi nhớ khi kết nối lại.

- [MCP 1.203.1](docs/MCP_ATTACHMENTS.md) phân biệt thiếu cấu hình quét, lỗi clamd, tệp bị chặn, lỗi định dạng và quyền khi tải lên Zalo, Telegram. Zalo kiểm tra khung MP3 gửi đi. AWS hỗ trợ [gắn socket riêng cho Zalo](docs/ZALO_CLAMD.md) sau khi quản trị viên chuẩn bị máy quét. Không tự bật dịch vụ.

- [MCP 1.203.0](docs/MCP_ATTACHMENTS.md) thêm GET tải tệp gốc cho Zalo, Telegram, Fanpage và Messenger cá nhân bằng OAuth. Muse có thể tự phiên âm. Tệp tối đa 10 MiB, bản sao mã hóa dọn trong 24 giờ. Tải trước ACK. Ảnh gốc có thể chứa vị trí EXIF.

- [Tệp MCP 1.202.0](docs/MCP_ATTACHMENTS.md) thống nhất tải nhị phân đến 10 MiB cho Zalo, Telegram và Fanpage bằng OAuth và `X-MCP-Meta`. Thư viện Messenger cá nhân nhận tệp đến 10 MiB. Áp dụng hạn mức lượt và dung lượng theo ứng dụng. Các tệp cũ vượt 10 MiB sẽ không dùng được qua MCP.

- [Messenger Go/E2EE 1.201.1](docs/FACEBOOK_MESSENGER.md#chi-tiết-lỗi-go-và-e2ee) hiển thị bước kết nối thất bại, mã lỗi và cách xử lý trên từng thẻ tài khoản. Nhật ký worker chỉ nhận bước và mã đã kiểm tra. Kết quả cũ cần kiểm tra lại để có chi tiết.

- [Facebook & Messenger 1.201.0](docs/FACEBOOK_MESSENGER.md#đăng-nhập-và-theo-dõi-phiên) hỗ trợ đăng nhập bằng mật khẩu và OTP hoặc TOTP, giữ tùy chọn cookie. Từng tài khoản có kiểm tra phiên, cảnh báo cần xác minh và đăng nhập lại cùng UID mà vẫn giữ đăng ký MCP.

- [Messenger Go/E2EE 1.200.1](docs/FACEBOOK_MESSENGER.md#khi-messenger-thường-chạy-nhưng-goe2ee-chưa-kết-nối) sửa lỗi dừng cầu nối sau 120 giây khi SDK còn chờ kết nối. Thẻ tài khoản hướng dẫn thời gian chờ và phân biệt lỗi khởi tạo Go, kết nối Messenger, xác minh và E2EE.

- [Messenger MCP 1.200.0](docs/FACEBOOK_MESSENGER.md#chờ-chung-trên-messenger) thêm `kind=all`, `kind=group` và trạng thái tin chưa ACK. Đối chiếu tin chưa xử lý, đồng thuận, nhóm và phiên kết nối. Giữ luồng cũ cho Fanpage.

- [Telegram MCP 1.199.0](docs/TELEGRAM_BOT.md#chờ-chung-hai-hộp-thư) hỗ trợ `kind=all` với hai cursor độc lập và kiểm tra tin chưa ACK qua `inbox/status`. Mặc định vẫn chờ nhóm.

- [MCP 1.198.1](docs/MCP_SERVER.md#giám-sát-long-poll) báo rõ thiếu quyền đọc khi chờ tin Telegram và Messenger. Thêm nhật ký, cảnh báo và kiểm tra lại quyền trước khi trả tin.

- [Zalo MCP 1.198.0](docs/ZALO_MCP_DIALOGUE.md#chờ-cả-nhóm-và-chat-riêng) cho phép chờ tin riêng và nhóm bằng một yêu cầu `kind=all`. Thêm API kiểm tra tin chưa ACK, lý do thiếu quyền và cảnh báo khi lượt chờ bị gián đoạn. Giữ mặc định chờ nhóm khi bỏ `kind`.

- [Proxy & VPN 1.197.0](docs/OUTBOUND_PROXY_VPN.md) bỏ trần lưu hồ sơ, nhóm, thành viên và quy tắc. Admin chọn số VPN được bật đồng thời hoặc bỏ giới hạn. Thêm tìm kiếm, phân trang, kiểm tra theo lô và tự tắt sau ba lần kiểm tra định kỳ lỗi kết nối liên tiếp. MongoDB tách hồ sơ, nhóm và quy tắc thành các bản ghi mã hóa riêng. Deploy cập nhật bộ điều phối VPN đã cài.

- [Sao lưu · 1.196.1](docs/BACKUP_LIBRARY.md) thêm tổng quan kho, trạng thái xác minh và dung lượng ổ đĩa. Có thể tìm nhanh bản ghim, bản có thể trùng và bản chưa xác minh, lọc 7 hoặc 30 ngày, chọn nhiều bản và xem kết quả từng bản. Giữ lựa chọn và nội dung đang sửa khi kho thay đổi. Cải thiện thao tác trên điện thoại và chặn chuyển cả nhóm vào thùng rác nếu có bản ghim.

- [Facebook & Messenger 1.196.0](docs/FACEBOOK_MESSENGER.md#ai-agent-qua-mcp) nhận tin mới sau OAuth, bỏ yêu cầu gửi lệnh mở AI, thêm chờ sự kiện, bản nháp, chuyển người xử lý, tệp và nhóm. Sửa xác nhận cảm xúc và giữ đúng kênh khi trả lời.

- [Facebook & Messenger 1.195.1](docs/FACEBOOK_MESSENGER.md#khi-tài-khoản-báo-không-thể-kết-nối) phân biệt lỗi phiên, ID, mạng, giới hạn yêu cầu và cầu nối Go/E2EE. Thẻ tài khoản hiển thị hướng xử lý theo lần kiểm tra mới nhất. Có thể mở biểu mẫu thay cấu hình khi cần xác thực.

- [Facebook & Messenger 1.195.0](docs/FACEBOOK_MESSENGER.md) cho phép trò chuyện với mọi người, chọn chat riêng hoặc nhóm từ 50 hội thoại gần đây và cấp riêng bốn công cụ đọc MCP. Ảnh Docker đóng gói cầu nối Go 2.4.3 đã kiểm tra SHA-256. Giữ nguyên giới hạn của tài khoản cũ và quyền OAuth đã cấp.

- [Telegram, Zalo và Facebook & Messenger · 1.194.0](docs/CHANNEL_API.md) thêm Trung tâm API cho Zalo và Messenger, soạn tin có định dạng trên Telegram, xử lý ảnh và tệp theo quyền MCP và chờ tin riêng. Quyền mới mặc định tắt.

- [Bí mật / Thông tin xác thực · 1.193.0](docs/CREDENTIALS.md) thêm lọc nhanh theo tình trạng cấu hình, mã hóa và kiểm tra. Tìm được tên tiếng Việt không dấu hoặc ID. Giao diện điện thoại dùng thẻ, biểu mẫu cảnh báo khi thay giá trị từ môi trường và bản xem trước chuyển khóa hiển thị số lượng theo trường cùng thời hạn xác nhận.

- [Facebook & Messenger 1.192.0](docs/FACEBOOK_MESSENGER.md) nhận JSON phiên, tự điền UID và thêm công cụ quản lý tin nhắn, nhóm, hồ sơ, bài viết, ghi chú và Marketplace cho chủ tài khoản. Nâng fbchat-v2 lên 2.4.3, hỗ trợ cầu nối Go/E2EE đã kiểm tra SHA-256. Quyền AI giữ nguyên.

- [Code Editor 1.191.1](DEPLOYMENT.md#code-editor-live-preview) giới hạn số kết nối MongoDB đồng thời trong môi trường thử để tránh lỗi `preview_not_ready` khi khởi tạo cơ sở dữ liệu.

- [Xác thực lại trong Admin 1.191.1](docs/ADMIN_REAUTH.md) sửa lỗi hỏi lại khi đã tắt hoặc còn hạn. Khi tắt, mọi thao tác Admin đều bỏ qua bước này, kể cả tác vụ nhạy cảm. Khi bật, các thao tác dùng chung 5 phút từ lần xác thực Admin thành công trên cùng phiên và thiết bị. Thiết bị chưa tin cậy vẫn cần xác minh trước khi vào Admin.

- [Sự cố · 1.191.0](docs/ADMIN_ROADMAP_COMPLETION.md#sự-cố) thêm năm bộ lọc nhanh, hiển thị người phụ trách và hạn xử lý ngay trong danh sách. Người có quyền có thể nhận hồ sơ chưa giao sau khi xác nhận. Màn hình chi tiết có liên kết sao chép, diễn biến dễ đọc và lối mở nhật ký, truy vết theo quyền.

- [Zalo Bot · 1.190.0](docs/ZALO_BOT.md#soạn-và-gửi-từ-admin) tự nhận diện và chuẩn hóa ảnh, xem trước, định dạng chữ và báo lỗi theo từng bước. Admin có thể gửi một ảnh kèm chú thích thường hoặc gửi ảnh rồi gửi tin có định dạng trong cùng một lần xác nhận.

- [VPS & Cân bằng tải 1.189.0](docs/VPS_LIFECYCLE_AUTOMATION.md) thêm trình cài VPS ba bước, kế thừa môi trường cụm, kiểm tra đăng ký trùng và đối chiếu fingerprint SSH trước khi gửi thông tin đăng nhập. Dashboard phân biệt máy đã đăng ký với máy sẵn sàng nhận tải, hiển thị tiến trình, mã lỗi và lịch thử lại.

- [Cập nhật · 1.188.0](docs/PRODUCTION_UPDATE.md) đặt bảng Triển khai Production ở đầu trang. Admin có thể so sánh hai phiên bản, xem tác động và biết điều kiện nào đang chặn triển khai. Hệ thống kiểm tra lại bản đích khi xác nhận. Lượt đang chạy luôn hiện phía trên lịch sử, kể cả khi lọc theo SHA, mã lượt, trạng thái, nguồn hoặc ngày.

- [Sửa chữa tự động 1.187.0](docs/REPAIR_TOOLS.md) đưa chính sách Redis, cache cấu hình và cache quyền vào mục Sửa chữa. Quản trị viên có thể xem kết quả tự sửa trong 30 ngày, lọc công cụ theo chẩn đoán và tạo lại phương án đã hết hạn. Lịch Redis tuân thủ cờ tắt tự sửa. Nếu không ghi được nhật ký, hệ thống giữ nguyên chính sách.

- [Zalo MCP 1.186.0](docs/ZALO_MCP_DIALOGUE.md#nhận-trực-tiếp-qua-mcp) cho phép AI Agent đọc ảnh, tệp và tin thoại trực tiếp mà không cần cài dịch vụ trên VPS. Máy chủ không quét virus cho tệp đến. Các yêu cầu quét đối với thư viện và tài liệu gửi đi giữ nguyên. Mẫu Node.js chuyển nội dung thực cho Agent trước khi xác nhận tin.

- [Telegram Core 1.185.0](docs/TELEGRAM_API.md) thêm Trung tâm API theo Bot API 10.5 với 194 phương thức, biểu mẫu, mẫu cấu hình và 29 loại sự kiện. Quản trị viên có thể xem trước, khôi phục cài đặt hỗ trợ, bật hộp thư và thiết lập quy tắc. Cửa hàng thử bàn phím an toàn và đối soát Stars theo trang. Cài đặt không thay đổi token hoặc webhook đang dùng.

- [Quản lý Database 1.184.0](docs/DATABASE_EXPLORER_DB6.md) cho phép lọc collection theo loại, đổi thứ tự tên và quay lại đúng trang đang xem. Bảng bản ghi hỗ trợ tìm và đặt lại cột, giữ trang sau khi sửa. Menu Thao tác chứa lịch sử đã xóa và lệnh xóa toàn bộ khi đủ điều kiện.

- [Quản lý Redis 1.183.0](docs/REDIS_MANAGER.md) thêm trình duyệt khóa, chỉnh sửa có xem trước và kiểm tra xung đột, đối chiếu cache, giám sát, sao lưu mã hóa và lịch dọn khóa tạm tùy chọn. Bản triển khai dùng kết nối chính và giữ nguyên [cấu hình Compose](docs/REDIS_MANAGER.md#compose).

- **Admin → API & Kết nối** hiển thị trạng thái Zalo Bot và Telegram Bot cạnh bộ chọn hồ sơ, đưa các thẻ lên màn hình nhỏ và nhóm thao tác webhook của Zalo trong menu Thêm. Facebook & Messenger tách tài khoản cá nhân và Fanpage, hiển thị trạng thái từng kết nối và địa chỉ webhook ngay trong nhóm tương ứng.

- [Trình chỉnh sửa mã nguồn](CODE_EDITOR.md) đưa cây tệp và khung soạn thảo lên cao hơn, đánh dấu tệp đang mở và giữ nguyên các tab khi gõ. Các lệnh so sánh, lịch sử và phát hành nằm trong menu theo ngữ cảnh.

- [MCP 1.182.0](docs/ZALO_MCP_DIALOGUE.md#chờ-tin-nhóm-bằng-long-polling) cho phép đặt thời gian chờ tin nhóm từ 2 đến 300 giây cho từng ứng dụng Zalo và Telegram, mặc định 25 giây. Máy chủ kiểm tra lại khi mất tín hiệu và kết thúc yêu cầu nếu truy vấn bị kẹt. Đổi thời gian chờ giữ nguyên kết nối OAuth, hộp thư và webhook.

- [Telegram Bot 1.181.0 và addon 1.9.0](docs/TELEGRAM_STOREFRONT.md) cảnh báo ID trùng giữa hệ thống, Core và addon. Quản trị viên có thể kiểm tra webhook, xem trước, xác nhận chuyển vai trò và khôi phục cấu hình.

- [Zalo Bot và MCP 1.179.0](docs/ZALO_MCP_DIALOGUE.md) thêm quyền đọc ảnh, tệp, thoại, nhãn dán, thông tin liên kết và gửi kèm ảnh cho nhóm hoặc chat riêng. Admin có ảnh xem trước, định dạng chữ, trạng thái quét tệp, thống kê 7 ngày, gỡ webhook và thử nhận riêng. Quyền mới mặc định tắt.

- Bot Telegram 1.8.1 cô lập bot cũ trùng ID với bot đăng nhập hoặc Core, giữ trang quản trị và cửa hàng Core khả dụng. Xem [cách xử lý](docs/TELEGRAM_STOREFRONT.md).

- [Telegram Storefront 1.178.0](docs/TELEGRAM_STOREFRONT.md) dùng chung trình thiết kế menu và vận hành trong Core và Bot Telegram 1.8.0. Bổ sung bot cửa hàng riêng, ghép tài khoản, ticket, giao dịch Stars, chiến dịch và kho. Không tự mở bán hoặc chuyển webhook.

- [Webhook 1.176.0](docs/WEBHOOKS.md) thêm Dashboard theo dõi 24 giờ và 7/30 ngày, mẫu tích hợp, lọc dữ liệu, tùy chỉnh nội dung và header, cảnh báo, tự phục hồi, nhận sự kiện có chữ ký và gửi lại hàng loạt.

- [Select2 1.175.1](docs/UI4_METRONIC_FORMS.md) sửa lỗi một lần bấm mở cả danh sách của giao diện và danh sách của trình duyệt ở các ô chọn nằm trong nhãn, gồm chọn bot, loại sản phẩm và khoảng thời gian thống kê.

- [Telegram Bot và MCP 1.175.0](docs/TELEGRAM_BOT.md) thêm bot nghiệp vụ riêng, ghép nhóm theo chủ đề, thông báo, cảnh báo, duyệt tin và 10 công cụ MCP với trả lời gốc. Bảo vệ webhook OTP và addon mẫu 1.7.0 khi trùng danh tính. Mặc định chưa kết nối bot.

- [Quản lý Messenger 1.174.0](docs/FACEBOOK_MESSENGER.md) thêm thiết lập, xem trạng thái và gỡ kết nối Fanpage hoặc cầu nối cá nhân ngay trong MCP Server. Khóa lưu mã hóa, quyền gửi cần cấp riêng. Các bản đã dùng biến môi trường giữ nguyên cách quản lý.

- [MCP Zalo 1.173.0](docs/ZALO_MCP_DIALOGUE.md) cho phép AI Agent chờ tin nhóm bằng OAuth khi không có địa chỉ webhook công khai. Tín hiệu chỉ gồm mã tin, mã nhóm và thời điểm nhận. Tiến trình nền chỉ cần đánh thức Agent khi có tin chưa xác nhận.

- [Facebook Messenger và MCP 1.172.0](docs/FACEBOOK_MESSENGER.md) thêm Fanpage qua Meta và cầu nối cá nhân fbchat-v2. Tách quyền nhận, xác nhận, trả lời và báo tin mới qua HTTPS. Mặc định tắt.

- [MCP 1.171.0](docs/MCP_SERVER.md) cho phép chọn thời hạn riêng cho mọi ứng dụng kết nối vào, kể cả ứng dụng có sẵn. Quyền nền được cấp mới tiếp tục hoạt động khi đăng xuất hoặc thiết bị mất tin cậy. Đổi thời hạn cần kết nối lại OAuth.

- [Zalo Bot và MCP 1.170.0](docs/ZALO_MCP_DIALOGUE.md) thêm quyền gửi AI toàn máy chủ, dừng khẩn cấp, lịch sử thay đổi và tùy chọn chia sẻ JSON gốc của tin Zalo theo ứng dụng và cuộc trò chuyện.

- [NotifyVN 0.1.24](android/notifyvn/README.md) hạn chế lưu và đọc lặp khi ứng dụng đăng lại thông báo hoặc dịch vụ kết nối lại. Dùng nội dung gốc và thời điểm gửi nếu có để phân biệt những tin có cùng câu đọc.
- [ISMD5 Native 0.7.0](docs/ANDROID_NATIVE_UI.md) làm mới giao diện tài khoản, quản trị, hộp thư và cập nhật. Sửa lưu phiên HTTPS, đồng ý chính sách khi đăng ký, xác minh email, thiết bị Admin và thao tác nhạy cảm.
- [NotifyVN 0.1.23](android/notifyvn/README.md) tự khôi phục khi bộ đọc ngừng phản hồi và khi mất kết nối nhận thông báo. Trang chủ mới có trạng thái đọc, số tin chờ, nút khởi động lại và nhật ký sự kiện cục bộ. Giao diện và lời đọc mặc định dùng tên trung lập cho nguồn tin máy chủ.
- Cho phép tải bản thử nghiệm Standalone đã ký lên GitHub Releases qua Actions khi máy ký không thể tải trực tiếp. Khóa riêng luôn ở ngoài GitHub.
- Đổi khóa ký Ed25519 của Standalone, hỗ trợ ký bằng khóa riêng đã mã hóa và gỡ bản lưu 1.72.3. Máy đang chạy 1.72.3 cần sao lưu và chuyển thủ công. Có thể kiểm tra phát hành thủ công khi tắt kiểm tra tự động.
- Bộ cài Standalone chuyển sang GitHub Raw, Releases và GHCR. Kênh mới giữ kiểm tra chữ ký và digest, không thử lại qua VPS cũ. Máy dùng cùng khóa cần [đăng ký lại cập nhật](standalone-installer/ONLINE_INSTALL.md#chuyển-máy-đang-dùng-kênh-cũ) sau khi kênh được kích hoạt.

## 1.173.1 · 28/12/2026

- File Manager 1.5.1 dọn lượt tải bị hủy trong lúc ghi bản ghi tạm và giải phóng bộ lắng nghe khi tải xuống. Cập nhật gói trong Thư viện Tiện ích để áp dụng.
- [Tiện ích](docs/ADDONS.md) cho phép các tài khoản dùng kho riêng chạy song song. Khi hết chỗ, hệ thống ghi riêng lượt bị từ chối. Các lỗi thực thi đồng thời được tính đúng theo phiên bản gói.
- Cho phép thay gói cũ ngoài phạm vi hỗ trợ của core sau khi xác minh và sao lưu. Hiển thị thay đổi chế độ chạy, công cụ MCP, quyền và đường dẫn được thêm hoặc gỡ trước khi duyệt.
- Giữ hạn mức ổn định trong từng yêu cầu, dừng sớm khi bản sao lưu vượt giới hạn, giảm thời gian mở lại báo cáo tương thích và đồng bộ danh mục khi đổi trạng thái tiện ích.

## 1.169.0 · 27/12/2026

- [Zalo Bot và MCP hai chiều](docs/ZALO_MCP_DIALOGUE.md) cho nhóm đã xác minh và chat riêng có đồng ý. Bổ sung hộp thư theo ứng dụng, xác nhận xử lý, webhook có chữ ký và trả lời theo mã tin gốc.
- Màn hình quyền, thử nội dung, dừng gửi, duyệt và nhật ký bằng tiếng Việt và tiếng Anh. Ứng dụng cũ giữ nguyên quyền. Chế độ tự gửi tin AI, liên kết và thư viện tệp mặc định tắt.

## 1.168.1 · 27/12/2026

- [Trang lỗi HTTP](docs/EP3_ERROR_PAGE_MANAGER.md) tự tạo các tệp 502, 503 và 504 còn thiếu khi ứng dụng web khởi động. Ưu tiên bản đã xuất bản, giữ nguyên tệp hiện có và bản nháp.
- Production và bộ cài chuẩn bị riêng thư mục trang lỗi dùng chung với Nginx. Dashboard phân biệt thư mục chỉ đọc, thiếu quyền, sai đường dẫn và chưa gắn thư mục.

## 1.168.0 · 27/12/2026

- [Quản lý Package](docs/PACKAGE_MANAGER.md) trong Hệ thống nâng cao. Tra cứu npm, kiểm tra cảnh báo, đối chiếu lockfile và tạo PR cho Core hoặc Soketi qua worker có hỗ trợ duyệt thủ công. Lịch Core tắt mặc định, có giới hạn lô và khóa theo tên. Bổ sung lịch sử, phân tích AI theo yêu cầu và đối chiếu nguồn chỉ đọc.

## 1.167.0 · 27/12/2026

- **Admin → Hệ thống → Cấu hình** tập trung [múi giờ và định dạng, ngôn ngữ, cài đặt bảng dữ liệu, SMTP và cấu hình theo khóa](docs/ADMIN_GROUPED_NAVIGATION.md). Cập nhật menu điện thoại, tìm kiếm và hướng dẫn Việt–Anh. Các liên kết cũ vẫn mở đúng mục theo quyền.
- Múi giờ và định dạng có biểu mẫu riêng để xem trước, lưu và khôi phục. Tài khoản chỉ có quyền email có thể mở SMTP trực tiếp.

## 1.166.2 · 27/12/2026

- [Zalo Bot](docs/ZALO_BOT.md) phân biệt phản hồi chưa tìm thấy webhook khi đăng ký lần đầu với lỗi kết nối. Kiểm tra webhook chưa đăng ký sẽ hướng dẫn bước tiếp theo.
- Sửa khoảng trống bên phải trang Zalo Bot trên điện thoại khi các ô chọn đã được khởi tạo.

## 1.166.1 · 27/12/2026

- [Standalone](standalone-installer/ONLINE_INSTALL.md) tự cài và kiểm tra bộ điều phối VPN sau khi xác minh HTTPS, kể cả khi cài offline hoặc tiếp tục cài đặt. Chỉ tạo container cho hồ sơ VPN đã bật. Đặt `QUANGIT_VPN_ENABLED=0` để bỏ qua.

## 1.166.0 · 27/12/2026

- [Studio Giao diện](docs/LAYOUT_STUDIO_PRO.md#website-workspace) gom trang và công cụ theo nhóm, tìm nhanh theo tên hoặc đường dẫn trang kể cả khi gõ không dấu. Có thể ẩn từng cột bên để mở rộng vùng sửa.
- Website, Mẫu email và Trang lỗi HTTP giữ các lệnh Lưu nháp, Xem trước và Xuất bản trên thanh cố định khi cuộn. Có nút quay lại trình sửa từ bản xem trước. Lịch sử phiên bản Website được thu gọn.

## 1.165.0 · 27/12/2026

- [Zalo Bot](docs/ZALO_BOT.md) bổ sung quản lý hồ sơ, webhook, ghép chat riêng và nhóm, thông báo tùy chọn, hạn mức, dữ liệu mã hóa và sổ gửi. Tính năng mặc định tắt.
- [MCP Server](docs/MCP_SERVER.md) có đăng ký Zalo riêng cho ứng dụng bên ngoài, xem trước, duyệt tin, mẫu kết quả CI hoặc triển khai, chống trùng và kiểm tra thu hồi trước khi gửi.

## 1.164.0 · 27/12/2026

- **Website → Ngôn ngữ** thêm công tắc từng ngôn ngữ, giữ bản dịch và nháp khi tắt. Menu từng dòng cho nhập và xuất Excel, JSON, CSV.
- **Dịch tự động** gom chế độ và dịch hàng loạt theo ngôn ngữ. Danh sách khóa Lara mặc định thu gọn, chỉ tải hạn mức khi mở.
- Bỏ giới hạn 50 cặp Lara, hỗ trợ xuất và nhập lại tệp mã hóa bằng mật khẩu. [Hướng dẫn sử dụng](docs/FRONTEND_I18N.md) và [lưu ý khi nâng cấp](DEPLOYMENT.md).

## 1.163.0 · 27/12/2026

- [Proxy & VPN](docs/OUTBOUND_PROXY_VPN.md) quản lý đường ra cho Cron, dịch thuật, Webhook và tiện ích. Bổ sung nhóm dự phòng, theo dõi IP, độ trễ, lưu lượng, cảnh báo và làm mới TMProxy.
- Thêm tùy chọn cài bộ điều phối WireGuard và OpenVPN cho Docker và Standalone. Mặc định không đổi kết nối đang chạy. Mẫu Website Crawler 1.5.0 dùng bộ chọn tuyến của lõi khi có hỗ trợ.

## 1.162.0 · 27/12/2026

- Chọn múi giờ và một trong sáu định dạng ngày giờ tại **Admin Dashboard → Website → Thiết lập website**. Mặc định là `Asia/Ho_Chi_Minh` và `DD/MM/YYYY HH:mm:ss`. Giờ hiển thị, bộ lọc, biểu đồ và lịch gửi báo cáo truy cập theo thiết lập này. [CSV thống kê](docs/ANALYTICS_REPORTS.md) đổi hai cột UTC thành `from`, `to` và thêm `timezone`.
- Thống kê, phiên đăng nhập, phê duyệt và nhật ký hoạt động hiển thị thiết bị, hệ điều hành và trình duyệt theo thông tin có sẵn. Bỏ phiên bản Android giả định khi Chrome ẩn thông tin máy.
- Thêm nút **Xem thông tin IP** trong [Thống kê](docs/ANALYTICS_ATTRIBUTION.md). Máy chủ chỉ gửi IP công khai tới IPinfo khi quản trị viên bấm nút. Việc tra vị trí khi duyệt đăng nhập vẫn xử lý cục bộ.

## 1.161.2 · 27/12/2026

- Phiên đăng nhập mới nhất có hiệu lực trên các máy chủ. Khi MongoDB tạm thời không phản hồi, Socket.IO đóng kết nối để thử lại và giữ thông tin đăng nhập. Trạng thái trực tuyến theo từng thiết bị. Redis tải lại cấu hình nếu có thay đổi trong lúc đọc.
- Trình chỉnh sửa MongoDB giữ nguyên số nguyên 64 bit trong tài liệu lồng nhau. Thay đổi riêng kiểu BSON cũng yêu cầu tải lại bản ghi trước khi ghi đè.
- Bản sao dùng chung một thời điểm đọc MongoDB. Khôi phục toàn bộ và xác minh cô lập đối soát ví, giao dịch, thanh toán, hoàn tiền, hoa hồng và quyền sử dụng. Chặn khôi phục riêng các bảng tài chính liên quan. Mốc gia tăng bị hỏng kích hoạt lần sao lưu đầy đủ mới.
- Màn hình mở lại hàng đợi hiển thị cả lô email chưa chuẩn bị và số người nhận dự kiến còn lại. Thử lại thông báo website giữ giờ hẹn. NotifyVN nhận đủ tin khi các lần ghi hoàn tất khác thứ tự.
- Giỏ hàng nhận mã sản phẩm viết hoa và chặn mã trùng. Trang quản trị giữ bộ lọc đơn hàng khi phân trang.

## 1.161.1 · 27/12/2026

- Thanh trên cùng và [Trung tâm tác vụ](docs/DISTRIBUTED_REALTIME.md#trung-tâm-tác-vụ-11611) dùng chung số liệu qua Socket.IO theo quyền từng tài khoản. Chỉ gọi HTTP `/api/admin/system/tasks/summary` khi mất kết nối hoặc không kết nối được.

## 1.161.0 · 27/12/2026

- SSH Terminal thu gọn biểu mẫu sau khi kết nối, hiển thị máy chủ và thời lượng phiên. Thêm tìm kiếm trong đầu ra, sao chép vùng chọn, cuộn về dòng mới nhất và phím điều khiển trên điện thoại. Sáu lệnh mẫu chỉ điền vào ô trống để quản trị viên xem trước.
- Tách dữ liệu và sự kiện đóng giữa các phiên SSH liên tiếp. Xóa thông tin xác thực khi gửi hoặc đổi đích. Giữ quy trình kiểm tra dấu vân tay và quyền quản trị hiện có.

## 1.160.1 · 27/12/2026

- Trang Máy chủ và tự động hóa chỉ tải lại bảng có thay đổi. Heartbeat vẫn chạy mỗi 5 giây. Khi trạng thái ổn định, thời điểm heartbeat mới không làm phát `management:changed`.
- Giới hạn sự kiện theo trang quản trị đang xem và quyền truy cập. Khi quay lại trang hoặc kết nối lại, cả hai bảng đồng bộ một lần.

## 1.159.0 · 26/12/2026

- [Trợ lý vận hành MCP](docs/MCP_DESK.md) cho phép tạo quy trình chỉ đọc, lưu ghi chú mã hóa và đặt lịch theo giờ Việt Nam với hạn mức riêng.
- Thêm bảy công cụ đọc về sự cố, CI, Android, SEO, truy cập, đặt món và đối soát ví nội bộ. Mở rộng danh mục tiện ích, xem thử và đăng ký báo cáo đã xác minh.
- Hỗ trợ nhập số liệu tổng hợp có thời hạn và tạo báo cáo cục bộ về mã nguồn, chuyển máy và APK. Thêm bản nháp nội dung Việt và Anh.

## 1.158.0 · 26/12/2026

- Nền chưa đọc bao trọn nút chấp nhận, từ chối và chi tiết. Trang duyệt đăng nhập hiển thị thiết bị, vị trí ước tính theo IP, giờ địa phương và thời gian còn lại. Tra cứu trên máy chủ bằng dữ liệu DB-IP, không gửi IP cho bên ngoài.
- MCP Apps dùng tên website đã cấu hình và giữ nguyên địa chỉ tài nguyên.

- [MCP P21–P28](docs/MCP_WORKSPACE.md) bổ sung rà soát PR và CI theo đúng kho, kiểm tra trình duyệt theo yêu cầu, báo cáo triển khai, tác vụ, sự cố, hỗ trợ, dịch thuật, tiện ích, Mika và đơn hàng.
- Thêm 6 giao diện MCP Apps, 6 mẫu báo cáo và 2 luồng duyệt chỉ ghi nhận quyết định. Giữ nguyên các quyền và lịch đã cấp.

## 1.157.4 · 26/12/2026

- Dùng sáu ô rời để nhập OTP khi đăng nhập, phê duyệt qua email, bật hoặc tắt 2FA, quản lý Passkey và xác thực lại trên website. Có thể dán cả mã hoặc chạm vào một ô để sửa. Các luồng hỗ trợ mã khôi phục vẫn nhận mã dài.
- Cho phép thử lại khi yêu cầu thiết lập hoặc tắt 2FA gặp lỗi.
- Banking 1.5.1 dùng cùng giao diện và che các chữ số. Các bản đã cài cần nâng cấp tiện ích riêng.

## 1.157.3 · 26/12/2026

- Sửa lỗi ô nhập mật khẩu và văn bản lệch sang phải, tràn khỏi hộp thoại ở Hồ sơ, trang quản trị và các tiện ích dùng chung `App.prompt`.

## 1.157.2 · 26/12/2026

- Website và trang standalone nhận [trạng thái cập nhật](docs/PRODUCTION_UPDATE.md) qua Socket.IO. Chỉ gọi `native-status` khi mất kết nối hoặc không kết nối được. Hủy yêu cầu HTTP đang chờ ngay khi socket kết nối lại.

## 1.157.1 · 26/12/2026

- Giảm số gói Socket.IO định kỳ cho tài khoản có bật thống kê. Sau khi máy chủ xác nhận hỗ trợ, trình duyệt gửi chung trạng thái tài khoản và lượt xem, bỏ thông tin thiết bị trùng lặp. Khi kết nối lại, trình duyệt xác nhận lại với máy chủ mới.
- [Thống kê và danh sách người dùng](docs/DISTRIBUTED_REALTIME.md) gom cập nhật trong 250 ms, loại từng kết nối cũ sau 45 giây và giữ các tab còn hoạt động. Hộp thư dùng chung một luồng tải ban đầu.
- API Monitor chỉ phát sự kiện bắt đầu và kết thúc khi có người theo dõi tại máy chủ hiện tại hoặc máy khác trong cụm. Bộ đếm và tùy chọn ghi lịch sử hoạt động độc lập.

## 1.157.0 · 25/12/2026

- VPS mới dùng bộ cài nguồn hoặc Standalone tự chạy Soketi trong container riêng và kết nối với core qua socket nội bộ. Admin quản lý tại [Pusher](docs/REALTIME_APPS.md).
- Tự kiểm tra DNS, cấu hình Nginx, cấp và gia hạn chứng chỉ khi đủ điều kiện. Bộ cài vẫn hoàn tất phần web khi tên miền Pusher chưa sẵn sàng. Bản cài cũ giữ nguyên cách triển khai.
- Theo dõi tình trạng engine, đồng bộ theo image ứng dụng và thử quay lại phiên bản trước nếu bản mới lỗi. Giữ trạng thái Dừng do Admin chọn.

## 1.156.0 · 25/12/2026

- Trong **Dịch tự động**, xem [hạn mức từng khóa Lara](docs/FRONTEND_I18N.md#hạn-mức-từng-khóa-lara-từ-11560), khóa đang dịch, khóa dự phòng và giờ có thể thử lại. Phân biệt giới hạn tần suất với hết hạn mức.
- Chỉnh hạn mức tháng, số dư ước tính và ngày bắt đầu chu kỳ cho từng khóa. Hệ thống chỉ ghi nhận ký tự nguồn khi Lara trả kết quả thành công.

## 1.155.0 · 25/12/2026

- Trong **Quản lý ngôn ngữ → Dịch tự động**, thêm, đổi và gỡ từng cặp khóa Lara hoặc [nhập từ JSON](docs/FRONTEND_I18N.md#nhiều-khóa-lara-translate-từ-11550). Giữ nguyên khóa đang dùng khi nâng cấp.
- Khi Lara báo hết hạn mức, hệ thống thử lại câu đang dịch bằng khóa tiếp theo. Nếu hết mọi khóa, chế độ Lara chờ tới lượt thử lại gần nhất, còn chế độ tự động chuyển sang MyMemory.

## 1.154.0 · 25/12/2026

- Mỗi ngôn ngữ có thể tự xuất bản, chờ duyệt hoặc dịch thủ công. Ngôn ngữ cũ tiếp tục chờ duyệt. Khóa mới trong Admin và khóa bổ sung trong bản phát hành được tự dịch cho các ngôn ngữ bật tự xuất bản.
- Bổ sung Lara Translate, bộ đệm 7 ngày và chuyển dịch vụ khi hết hạn mức. Theo dõi mốc thử lại, bảo vệ câu nhập tay và nháp riêng. Xem [cách cấu hình](docs/FRONTEND_I18N.md).

## 1.153.0 · 25/12/2026

- Quản trị → Website → Quản lý ngôn ngữ hỗ trợ tìm kiếm theo nhóm, sửa nhiều trang, lưu nháp riêng, xem trước, xuất bản và khôi phục từng thay đổi. Nhập xuất JSON, CSV và Excel.
- Dịch nền đưa kết quả vào hàng chờ duyệt, hỗ trợ tạm dừng, tiếp tục, thuật ngữ và dùng lại câu đã duyệt. Đánh dấu khi câu nguồn thay đổi.
- Đồng bộ tra cứu trên máy chủ và trình duyệt với i18next và Intl. Sửa 13 cặp câu lệch biến, bổ sung mã vùng, chiều chữ và cách hiển thị số ít, số nhiều.
- Tải bản dịch theo từng phần của Admin. Mở rộng lựa chọn ngôn ngữ cho mẫu email, SEO, Push, PWA và tiện ích. Xem [hướng dẫn](docs/FRONTEND_I18N.md).

## 1.152.0 · 25/12/2026

- Chuyển quản trị [Pusher](docs/REALTIME_APPS.md) vào Admin Dashboard. Bổ sung biểu đồ sự kiện và lưu lượng theo ứng dụng, thẻ thống kê và chi tiết theo thời gian.
- Menu Thao tác tự chọn hướng mở, giới hạn chiều cao theo màn hình và thoát khỏi vùng cuộn của bảng trên toàn hệ thống.

## 1.151.0 · 25/12/2026

- Trang Quản lý Nginx hiển thị trạng thái dịch vụ, kết quả kiểm tra cấu hình, số worker và PID chính ngay đầu trang. Kết quả kiểm tra thất bại được phân biệt với trường hợp chưa có dữ liệu.
- Trong [Nhật ký Nginx](docs/NGINX_MANAGER.md), có thể tìm bằng Enter, xóa bộ lọc, xem số dòng hiện có và tắt tự cuộn khi đang đọc. Giao diện cảnh báo khi thời điểm kết thúc sớm hơn thời điểm bắt đầu.

## 1.150.0 · 25/12/2026

- Bổ sung [quản trị MCP nâng cao](docs/MCP_SERVER.md) từ P8 đến P20. Tra quyền theo công cụ, giới hạn gói theo môi trường, thời hạn và tài nguyên tương thích. Theo dõi quyết định truy cập, tạm dừng ứng dụng và dừng khẩn cấp.
- Bổ sung 45 công cụ đọc và xem trước về hạ tầng, dữ liệu, tên miền, phát hành, sao lưu, sự cố và quản trị. Kiểm tra SHA theo đúng lượt chạy và so sánh điểm phục hồi đã diễn tập theo từng kho.
- Thêm 14 loại đề nghị. Một loại ghi nhận tiếp nhận sự cố sau duyệt. 13 loại còn lại chuyển sang màn hình nghiệp vụ để người quản trị quyết định. Các quyền mới tắt mặc định.
- Thêm tám mẫu chẩn đoán, cảnh báo theo điều kiện và trình dựng quy trình sau triển khai có chạy thử, phiên bản và lịch sử từng bước. Giữ quyền ứng dụng cũ.

## 1.149.0 · Realtime trong core · 25/12/2026

- Người dùng trong nhóm thử có thể tạo ứng dụng, nhận khóa một lần, thử kênh riêng và xem lưu lượng. Admin quản lý hạn mức, khóa ứng dụng và theo dõi các tác vụ vận hành.
- Soketi chạy riêng, tắt mặc định. Giữ Socket.IO nội bộ và cấu hình gửi Pusher hiện có. Xem [phạm vi tương thích và quy trình triển khai](docs/REALTIME_APPS.md).

## 1.148.2 · 25/12/2026

- Giảm tải khi để trang mở sau đăng nhập. Admin chỉ nhận số liệu trực tiếp cho màn hình tương ứng. Trang tổng quan chỉ cập nhật chi tiết đang mở và nhận mẫu mới nhất khi thu gọn biểu đồ.
- Giảm số lần ghi lịch sử khi cuộn trang. Các bảng chỉ được đo để tải thêm khi còn hàng chưa hiển thị. Khi chuyển trang bằng AJAX, hệ thống lưu ngay vị trí cuộn để dùng khi quay lại.

## Giao diện 14 tiện ích · 24/12/2026

- Các tiện ích dùng màu, bảng, thẻ và biểu mẫu theo giao diện hệ thống. Danh sách công cụ dài có thể thu gọn trên điện thoại. Ghi chú, Rút gọn link và Internet Toolbox có bộ lọc và hiển thị số kết quả.
- Banking có lối tắt đến từng nhóm chức năng. AI Voice Studio và Website Crawler tách phần nhập khỏi danh sách tác vụ. Xem [phiên bản và cách cập nhật từng tiện ích](docs/ADDONS.md).

## 1.148.1 · 24/12/2026

- Nginx và Fleet dừng hiển thị trang cập nhật sau 90 giây mất tín hiệu. Bộ cài và triển khai tự kiểm tra, bổ sung mô-đun HTTP njs khi thiếu trên máy chủ tương thích. Xem [hướng dẫn](docs/PRODUCTION_UPDATE.md).

## 1.148.0 · 24/12/2026

- Trung tâm hỗ trợ có ô tìm kiếm theo chủ đề, hướng dẫn và câu hỏi thường gặp ngay trên trang tổng quan. Có thể xóa bộ lọc khi cần tìm lại.
- Trên màn hình hẹp, mỗi ticket hiện thành một thẻ có mã, trạng thái và thời gian cập nhật. Khung soạn hiển thị số ảnh đã chọn. Người gửi có thể nhảy đến phần trả lời và chọn điểm đánh giá từ 1 đến 5.
- Nhân viên có lối chuyển giữa hàng chờ và báo cáo. Admin có thêm các mục quản lý câu hỏi, hướng dẫn và cài đặt. Khi viết ghi chú nội bộ, khung soạn nhắc rõ người xem và nút lưu đổi tên.

## 1.147.1 · 24/12/2026

- Bảo trì tự động và hộp thoại bắt đầu từ bước xác minh bản phát hành. Tab quản trị cũng nhận thông báo. Lối đăng nhập quản trị khẩn cấp vẫn hoạt động.
- Tab lỡ thông báo thời gian thực kiểm tra lại khi trở về trang, kết nối lại và trong lúc chờ. Hệ thống giữ nội dung người dùng đang nhập và không tải lại trang khi bảo trì kết thúc.

## 1.147.0 · NotifyVN 0.1.22 · 24/12/2026

- Bản APK 0.1.22 dùng chứng chỉ mới. Xuất cài đặt trước khi gỡ bản ký cũ, sau đó cài mới và ghép lại QuangIT.
- SSE và đồng bộ nền qua Firebase cùng tiếp tục từ mốc đã lưu trên điện thoại. Thông báo còn được phép xem có thể nhận bù qua nhiều trang sau khi mất mạng.
- Hàng đợi đọc QuangIT chờ chỗ trống khi có nhiều tin. Xem [hướng dẫn nâng cấp và nghiệm thu](android/notifyvn/README.md#đồng-bộ-sau-khi-mất-mạng).

## 1.146.2 · 24/12/2026

- Bộ cài mã nguồn tự kiểm tra website Nginx trỏ vào ứng dụng và bổ sung chuyển tiếp SSE khi thiếu. Chạy lại không chèn trùng. Standalone và Nginx Manager tạo sẵn quy tắc cho NotifyVN khi thiết lập website ứng dụng.

## 1.146.1 · 24/12/2026

- NotifyVN nhận dữ liệu và tín hiệu giữ kết nối qua hai lớp Nginx ngay khi máy chủ gửi. Fleet chuyển chỉ thị tắt bộ đệm cho riêng `/api/core/v1/notifyvn/events`.
- Cảnh báo API chậm và p95 trong Tracing tính đến lần gửi dữ liệu đầu tiên của luồng. Thời gian duy trì kết nối vẫn có trong nhật ký hoàn tất yêu cầu.

## Addon Profile cá nhân 1.5.0 · 23/12/2026

- [Nhạc nền](docs/PERSONAL_PROFILE_ADDON.md#nhạc-nền-từ-thiết-bị) thêm thanh Mini và chế độ Ẩn. Khách có thể đổi cách hiển thị khi đang nghe. Tự phát bắt đầu sau khi trang tải xong nếu trình duyệt cho phép.

## Addon Profile cá nhân 1.4.0 · 23/12/2026

- Trang công khai và bản xem trước đã lưu có thẻ nhạc nền theo màu hồ sơ với sóng động, thời gian còn lại, thanh tua, nút chuyển bài và điều chỉnh âm lượng. Tên bài chỉ hiện trên thẻ. Khi có nhiều bài, nhấn **Danh sách** để chọn. [Cập nhật gói trong Thư viện tiện ích](docs/PERSONAL_PROFILE_ADDON.md#kiểm-tra-khi-cập-nhật) để áp dụng cho hồ sơ hiện có.

## 1.145.1 · 23/12/2026

- Trong [Quản lý Cloudflare](docs/CLOUDFLARE_MANAGER.md), chọn **Sửa** trên dòng DNS để chỉnh giá trị, so sánh trước và sau rồi áp dụng ngay trong bảng. Bảng tự sắp xếp lại trên màn hình hẹp. Menu **Thao tác** giữ các lệnh kiểm tra DNS, đổi proxy và xóa.

## 1.145.0 · 23/12/2026

- Khi triển khai bản cập nhật production, website tạm ngừng nhận thao tác mới. Hộp thoại tự đóng khi triển khai kết thúc hoặc hệ thống quay lui. Tab đang mở giữ nội dung nhập, vị trí con trỏ và vùng văn bản đã chọn. Người tải lại trang sẽ thấy trang bảo trì.
- Bảo trì thủ công vẫn giữ nguyên. Khi máy chủ ứng dụng tạm ngừng phục vụ, Nginx Fleet có thể hiển thị trang cập nhật tĩnh.
- Trên điện thoại, hướng dẫn nhập danh sách mã tác vụ trong MCP nằm dưới bộ đếm ký tự.

## 1.143.3 · 23/12/2026

- Thông báo khách truy cập hiển thị tên website, cho cuộn nội dung dài và giữ nút Đóng cùng hai lựa chọn ẩn trong 1 hoặc 3 ngày ở cuối hộp thoại. Trong Website → Thông báo khách truy cập, quản trị viên có thể đọc bản nháp khi gõ, nhận biết thay đổi chưa lưu và xem thử hộp thoại theo ngôn ngữ đã chọn.

## 1.143.2 · 23/12/2026

- Dùng chung hộp **Xác thực lại** cho tài khoản, Quản trị và Thư viện tiện ích. Hộp thoại ưu tiên Passkey khi có khóa phù hợp và trình duyệt hỗ trợ. Có thể đổi sang mật khẩu và nhập mã theo yêu cầu của thao tác.
- Biểu tượng mắt nằm trong ô mật khẩu. Đổi phương thức hoặc đóng hộp thoại sẽ xóa mật khẩu và mã đã nhập.

## 1.143.1 · 23/12/2026

- Tìm kiếm nhanh trên thanh đầu trang và Tìm mục quản trị hiển thị lối tắt theo quyền, làm nổi bật từ khóa và cho chọn kết quả bằng phím mũi tên, Enter hoặc chạm. Khi tìm kiếm nhanh gặp lỗi mạng, có thể thử lại ngay với từ khóa đang nhập.

## 1.142.0 · 23/12/2026

- [Thống kê](docs/ANALYTICS_ATTRIBUTION.md) hiển thị nhãn mạng, nhà cung cấp và ASN khi có dữ liệu trong danh sách IP, lịch sử và khách trực tuyến. Cảnh báo quản trị viên khi thấy IP thuộc dải proxy Cloudflare. Nhãn WARP, VPN và proxy khác chỉ mang tính ước tính.
- [Nginx](docs/NGINX_MANAGER.md#cloudflare-visitor-ip-on-a-managed-vhost) dùng lại cấu hình IP khách trên máy đã chuyển từ QuangIT và tắt lịch đồng bộ cũ trùng khớp sau khi lịch mới hoạt động.

## 1.141.0 · 23/12/2026

- Thêm [Hiệu năng addon](docs/ADDONS.md#addon-performance) trong Quản trị → Tiện ích. Báo cáo hiển thị lượt gọi, lỗi, p95 và dung lượng theo gói trong 15 phút gần nhất trên tiến trình đang trả lời. Gói chạy bằng tiến trình con riêng có thêm CPU trung bình và RAM đỉnh khi có mẫu.
- Mặc định chỉ đo lượt gọi của quản trị viên. Đặt `addon_performance_scope` thành `all` để đo mọi lượt hoặc `off` để tắt. Lỗi khi ghi trạng thái sau khi chạy addon cũng được tính vào báo cáo.

## 1.140.2 · 23/12/2026

- Khi chuyển mục trong cùng tab quản trị, trình duyệt chỉ tải mã khởi tạo bảng điều khiển một lần cho mỗi phiên bản. Từng lượt vào vẫn kiểm tra thiết bị và quyền truy cập.

## 1.140.1 · 23/12/2026

- Giảm CPU của tiến trình web khi cập nhật tình trạng hệ thống. Tổng quan chỉ đọc thông tin của bản sao lưu mới nhất và kết quả diễn tập đã lưu. Trạng thái chuyển sang cảnh báo khi dữ liệu quá hạn hoặc bộ điều phối mất nhịp.

## 1.140.0 · 23/12/2026

- Làm lại danh mục và trang quản lý tiện ích trên điện thoại và máy tính. Có thể tìm theo tên, mô tả hoặc mã không dấu, lọc theo danh mục, bật menu nhanh và ghim tiện ích. Nút Quay lại của trình duyệt khôi phục bộ lọc.
- Thêm lối về danh mục trên trang tiện ích. Trong [Thư viện tiện ích](docs/ADDONS.md), có thể lọc các gói đã cài, chưa cài và có cập nhật. Trang quản trị đưa thao tác lên đầu mỗi gói và thu gọn phần tải ZIP.

## 1.139.2 · 23/12/2026

- Phân biệt mất kết nối, bảo trì, lỗi cổng 502, dịch vụ chưa sẵn sàng 503 và phản hồi quá hạn 504. Hiện mã HTTP và mã yêu cầu khi có để tra nhật ký. Quản trị viên được xem nguyên nhân đã phân loại, gồm cả lỗi xác thực khi kiểm tra Google OAuth.
- Giảm thời gian kiểm tra tiện ích định kỳ bằng cách dùng lại nội dung ZIP đã xác minh khi toàn bộ byte trùng khớp. Vẫn kiểm tra quyền tin cậy và từng tệp đã cài.

## 1.139.1 · 23/12/2026

- Bấm Đang chạy, Đang chờ, Bị chặn, Dữ liệu cũ hoặc Thất bại trong 24 giờ để xem đúng nhóm tác vụ hệ thống và GitHub.
- Giữ kết quả riêng của từng lần chạy lại GitHub. Lượt triển khai kết thúc mà chưa xác minh được kích hoạt vẫn có cảnh báo trong lịch sử.

## 1.139.0 · 23/12/2026

- Thiết lập website kiểm tra phiên bản theo từng nhóm. Có thể xem lại và đưa giá trị cũ của phần Chung và thông báo khách vào biểu mẫu.
- Gửi thông báo ngay hoặc hẹn giờ theo người và nhóm, xem lịch sử, hủy lịch chờ và chống tạo trùng khi gửi lại cùng yêu cầu.
- Cấu hình so sánh hai lần thay đổi. Ngôn ngữ hỗ trợ Excel và dịch hàng loạt. SEO có điểm theo trang, kiểm tra liên kết và so sánh thứ hạng truy vấn.
- Studio thêm thư viện mẫu, sắp xếp khối và tìm phiên bản. Trang lỗi theo dõi lưu lượng và cảnh báo tăng đột biến. PWA kiểm tra cài đặt, báo lượt cài và làm mới trang ngoại tuyến.
- Chạy song song một số bước khởi động độc lập và ghi thời gian khởi động. Xem [hướng dẫn quản trị Website](docs/ADMIN_WEBSITE_UPGRADE_PLAN.md).

## 1.138.2 · 23/12/2026

- Giảm giật khi chuyển mục quản trị trên điện thoại. Bộ lọc Trung tâm tác vụ dùng trạng thái hiển thị có sẵn và trình duyệt có thể giải phóng các màn hình cũ sau khi tải mô-đun.

## Addon Developer Toolbox 2.8.0 · 23/12/2026

- Lọc 89 công cụ theo nhóm, tìm theo nhiều từ và nhấn Enter để mở kết quả đầu tiên. Có thể sao chép liên kết chỉ chứa mã công cụ.
- Đặt ô nhập và kết quả cạnh nhau khi đủ chỗ. Mở rộng vùng làm việc hoặc chọn lại công cụ đang dùng vẫn giữ nguyên nội dung. Xem [hướng dẫn cập nhật](docs/ADDONS.md#developer-toolbox-280).

## Addon Profile cá nhân 1.3.0 · 23/12/2026

- Chọn phát thủ công, tự phát tắt tiếng hoặc thử tự phát có tiếng cho từng video YouTube. Giữ cách phát của video đã lưu.
- Thêm [nhạc nền từ thiết bị](docs/PERSONAL_PROFILE_ADDON.md#nhạc-nền-từ-thiết-bị), nghe thử, sắp xếp và lặp danh sách. Chỉ chia sẻ bài hiển thị sau khi xuất bản.

## 1.138.1 · 22/12/2026

- Sau khi lưu ảnh đại diện, tên hoặc email, trang hồ sơ không tự tải lại giữa lúc đang mở tab khác. Nếu vẫn ở trang cũ, hồ sơ tiếp tục tải lại để cập nhật thông tin.

## 1.138.0 · 21/12/2026

- Trong VPS & Trung tâm dung lượng, mở **Dung lượng theo ổ** để xem dung lượng trống, nhóm dữ liệu và biến động 24 giờ hoặc 7 ngày. Phân biệt dung lượng trên ổ và kích thước tệp. Ghi rõ số đo thiếu và thời điểm dữ liệu cũ.
- Phân tích chi tiết bật riêng trên từng máy. Giữ nguyên quyền và xác nhận dọn dẹp. Xem [hướng dẫn đo dung lượng](docs/ADMIN_OPERATIONS.md#disk-insights).

## Chưa phát hành

- Các bảng dữ liệu trên web và trang quản trị giữ tiêu đề, giá trị, nhãn và nút trên một dòng. Khi thiếu chỗ, vuốt ngang trong bảng để xem các cột còn lại.

## Addon File Manager 1.5.0 · 20/12/2026

- Hiển thị dung lượng, số mục và giới hạn tệp theo tài khoản. Cải thiện tìm kiếm, đường dẫn thư mục và danh sách tệp trên điện thoại.
- Tệp trên 8 MiB được gửi từng phần qua cùng tuyến upload. Giữ trang mở để thử lại từ phần đã xác nhận, dừng hàng đợi hoặc chờ theo Retry-After khi gặp HTTP 429. Báo lỗi nếu 90 giây không có tiến triển.
- Kiểm tra giới hạn trên toàn bộ tệp. Giữ tối đa 5 phiên dở dang mỗi tài khoản, dọn sau 24 giờ không cập nhật qua tác vụ có sẵn. Tệp chỉ xuất hiện sau khi máy chủ nhận đủ dữ liệu.

## 1.137.0 · 20/12/2026

- Nâng cấp [8 trang quản trị Website](docs/ADMIN_WEBSITE_UPGRADE_PLAN.md). Tải riêng SMTP và tùy chọn bảng, xem lại thay đổi truy cập, tìm người nhận theo trang và theo quyền.
- Đối chiếu cấu hình trước khi áp dụng, xử lý xung đột dịch theo khóa và hiển thị thời hạn xem trước SEO.
- Hiển thị ngữ cảnh bản nháp trong Studio, lọc mã lỗi HTTP chờ đồng bộ và kiểm tra liên kết PWA / TWA bằng dữ liệu công khai.

## 1.136.0 · 20/12/2026

- Lưu dung lượng ngoài gói Local. Phân trang thùng rác R2 theo mã của nhà cung cấp. Xóa hàng loạt dài chạy nền và báo tiến độ qua Trung tâm tác vụ.
- Thêm ghim, ghi chú, nhãn, bộ lọc, gợi ý trùng nội dung, chuyển vào thùng rác, lấy lại và tải lên R2 theo nhóm.
- Thêm lịch sử dung lượng, dự báo, cảnh báo và xem trước chính sách giữ bản theo ngày, tuần, tháng. Chính sách mới cần bật riêng cho từng kho.
- So sánh hai bản và khôi phục chọn lọc một collection, tệp hoặc thư mục qua bộ điều phối, điểm dự phòng và quy trình quay lui.
- [Sao lưu gia tăng Local](docs/BACKUP_LIBRARY.md) dùng chung tệp runtime không đổi, giữ bản MongoDB đầy đủ, hỗ trợ kiểm tra và dựng lại gói Local. Lịch bổ sung và giới hạn cứng đóng gói mặc định tắt.

## 1.135.0 · 19/12/2026

- Thêm lịch phát hành, giới hạn tự động, theo dõi sau cập nhật, thông báo và so sánh hai phiên bản tại Hệ thống → Phát hành → Cập nhật.
- Đo các bước Docker và sao lưu, ghi MongoDB theo lô và kiểm tra lại trước khi xuất bản checkpoint. Hỗ trợ tải trước ảnh GHCR có chứng thực.
- Bổ sung Blue-Green, Canary, tư vấn AI và quay lui mã có điều kiện. Xem [điều kiện bật từng tính năng](docs/RELEASE_CENTER.md).

## 1.134.0 · 19/12/2026

- Trong thùng rác Local và Cloudflare R2, chọn tối đa 50 bản đã tải để xóa vĩnh viễn với một lần xác nhận. Tải thêm giữ các dòng đã chọn. Lượt có bản Local dưới 30 ngày cần xác thực mạnh. R2 giữ thời hạn 30 ngày.
- Xóa thủ công dùng chung kết quả kiểm tra bản thay thế trong một lượt. Local đối chiếu biên nhận đã ký với thông tin tệp, bỏ quét dung lượng trước khi xóa sớm. R2 kiểm tra trực tiếp đối tượng đã xác minh. Từng bản vẫn được bảo vệ theo tác vụ khôi phục và có nhật ký riêng.

## 1.133.1 · 19/12/2026

- Deploy Production có thể dùng lại lớp cài đặt npm khi chỉ tăng phiên bản ứng dụng. Khi chỉ sửa mã ngoài hai trình soạn thảo, Docker cũng có thể dùng lại các gói Monaco và CKEditor đã biên dịch.
- Loại công cụ phát triển `.agents` và sơ đồ cục bộ `.archify` khỏi dữ liệu gửi tới Docker. Image giữ manifest, lockfile và mã SHA của đúng bản phát hành.

## 1.133.0 · 19/12/2026

- Hồ sơ có một ảnh đại diện để xem trước, lưu hoặc hủy. Tách tên đăng nhập chỉ đọc khỏi tên hiển thị và giữ riêng biểu mẫu đổi email cho quản trị viên.
- Thêm lối tắt đến sáu mục Bảo mật, hiển thị trạng thái kết nối bên cạnh lịch sử hoạt động và nhóm công tắc thông báo theo danh mục trên điện thoại.
- Hướng dẫn Open API có mục lục, tóm tắt từng thao tác khi thu gọn, ví dụ nền tối và nút sao chép phản hồi JSON.

## 1.132.1 · 19/12/2026

- Sửa Production Gate nhận diện GitHub App đã xác minh theo biến repository động (App ID, Bot ID, tên và revision). Không cho phép bot ngoài cấu hình; giữ nguyên xác minh CI, nguồn PR, main và chính sách environment.
- Fleet Release có giới hạn 60 phút cho từng lệnh, gồm drain tối đa 55 phút và thời gian kiểm tra routing. Đồng bộ ngân sách SSH, GitHub job và đặt trước dung lượng; kết thúc sớm khi hoàn thành. Không hủy công việc đang chạy để giả lập drain thành công.
- Phân biệt timeout, drain chưa hoàn tất và lỗi hook; ghi bộ đếm an toàn không chứa thông tin nhạy cảm, dung lượng trước build và lỗi xác thực cụ thể. Giữ sao lưu, recovery journal, rollback và kiểm tra runtime/provider.

## 1.132.0 · 19/12/2026

- Thiết kế lại Trung tâm tác vụ và bảng trên thanh đầu trang với cùng ba chỉ số tổng quan, trạng thái kết nối và phần trăm tiến độ theo từng tác vụ.
- Gộp điều hướng thành một hàng trên màn hình rộng, đặt các tác vụ đang chạy cạnh nhau và thu gọn danh sách. Lệnh lưu trữ và xóa các mục đã chọn hiện khi chọn bản ghi.

## 1.131.1 · 18/12/2026

- Trung tâm tác vụ và bảng trên thanh đầu trang hiển thị phần trăm khi tác vụ báo tiến độ hoặc có số lượng đã xử lý và tổng số. Các tác vụ chưa đủ dữ liệu hiển thị “Chưa xác định”.
- Gom các lệnh của từng tác vụ vào menu Thao tác theo quyền. Cửa sổ chi tiết cập nhật tiến độ khi có dữ liệu mới.

## 1.131.0 · 18/12/2026

- Cron có tổng quan, lọc nhanh và lịch sử theo kết quả, nguồn chạy. Bổ sung thứ Bảy, hiển thị đúng múi giờ của lịch và giữ màn hình Cron sau lưu trữ. Cải thiện giao diện di động và giữ bộ lọc khi thao tác.

## 1.130.3 · 18/12/2026

- Ngừng phụ thuộc VPS Lab: Observer đọc metadata GitHub Actions trực tiếp từ GitHub App đang áp dụng; định tuyến CI trên GitHub-hosted, không kích hoạt runner Lab cũ. Giữ nguyên các check bắt buộc và bằng chứng phát hành; Full CI chỉ chạy theo yêu cầu rõ ràng.
- Khi phát hành thường, loại bỏ đúng overlay quan sát Lab đã được xác minh khỏi Compose app; bảo toàn cấu hình database, dữ liệu, bản sao lưu và khả năng khôi phục.

## 1.130.2 · 18/12/2026

- Thêm xóa sớm từng bản backup Local đã cách ly, có xem trước dung lượng, xác thực mạnh và kiểm tra bản thay thế. Không đổi mốc mặc định 30 ngày, lịch tự động hoặc Cloudflare R2.

## Profile cá nhân 1.2.0 · Chưa phát hành

- Chia trình sửa thành Hồ sơ, Nội dung và Giao diện. Xem nhanh khi nhập, chọn ảnh bìa và màu nhấn, tạo đường dẫn từ tên và nhân đôi mục.
- Hiển thị riêng trạng thái lưu nháp và xuất bản. Cảnh báo khi rời trang còn thay đổi hoặc xuất bản đường dẫn mới. Nút sao chép luôn dùng liên kết công khai.
- Cải tiến trang công khai và bản xem trước trên điện thoại, thêm điều hướng theo nhóm đang hiển thị và bản dịch Việt–Anh. Giữ nguyên quyền, đường dẫn API và dữ liệu đã xuất bản.

## Code Editor 1.130.1 · 18/12/2026

- Sửa nhận diện kết nối host mặc định khi UPDATE_SSH_ENABLED không được khai báo; đồng bộ toàn bộ cây Git trên main, giữ bản nháp và dừng trước khi ghi nếu xung đột. Tách lỗi SHA main khỏi quyền GitHub App. Giữ nguyên kill-switch, kiểm tra CI và triển khai.

## 1.130.0 — 2026-12-17

- Studio 05 · Xem trước toàn trang, từng vùng, trang hệ thống và pháp lý dùng chung trạng thái tải. Khi bản nháp đổi, Kiểm tra giao diện đọc lại nội dung mới. Giữ màu sáng hoặc tối, mức thu phóng và phím chuyển tab sau khi mở toàn trang.
- Studio 06 · Nhập mã HEX hoặc chọn màu và giữ độ trong suốt. Xóa từng màu hoặc kiểm tra đơn vị ngay tại ô nhập. Mã màu ngắn có alpha cho đúng ba kênh RGB cả ở bản xem trước và trang công khai. Tăng tương phản chữ phụ, trạng thái lưu, gợi ý nhập và nút bị vô hiệu hóa ở cả hai chế độ màu.
- Studio 07 · Xem toàn trang theo khung Metronic của website, gồm trang chủ, đầu trang, thanh công cụ, chân trang và CSS bản nháp. Có thể chuyển về xem nhanh.
- Studio 08 · Xem trang chủ hoặc trang riêng dưới vai trò khách và thành viên mẫu. Đổi ngôn ngữ và giao diện theo hệ thống ngay trong bản xem trước.
- Studio 09 · Ghim Lưu nháp, Xem trước và Xuất bản trên cùng một thanh. Chuyển giữa trang, lớp và thuộc tính bằng ngăn trượt trên màn hình nhỏ. Gộp công cụ kích thước, thu phóng và màu xem trước.
- Studio 10 · Thiết kế màu, khoảng đệm, viền, bóng và chiều rộng riêng cho chế độ sáng, tối hoặc theo hệ thống. Xem trước thẻ, nút, ô nhập, bảng và cảnh báo tương phản. Đặt lại từng giá trị hoặc áp dụng mẫu QuangIT vào nháp.
- Studio 11 · Chèn từ cùng một danh sách 13 mẫu qua menu hoặc thư viện. Lọc theo nhóm, xem hình thu nhỏ, đổi nội dung, số cột và màu nền. Chèn mẫu giữ nguyên chế độ HTML hiện tại.
- Studio 12 · Dùng chung Monaco cho vùng mã Website, định dạng vùng chọn, gợi ý và so sánh từng dòng chỉ đọc. Giữ ô nhập thường và so sánh cơ bản khi thiếu quyền hoặc nguồn lớn.
- Studio 13 · Duyệt phạm vi, trạng thái xem trước, quyền và cú pháp trước khi chốt đúng revision. Tách lưu nháp và xem lịch sử trước lần xuất bản.
- Studio 14 · Dừng tự lưu khi có xung đột, giữ bản cá nhân và CKEditor, cho chọn theo vùng trước khi lưu đúng revision và xem trước lại.
- Studio 15 · Giảm thời gian và dung lượng ghi Undo của Website, Email và HTTP bằng phần thay đổi có thể đảo ngược, giữ giới hạn lịch sử và nội dung mới nhất.
- Studio 16 · So sánh ảnh nháp đã lưu với bản công khai của cùng trang và thiết bị trong Chromium, đánh dấu khác biệt và cảnh báo khi quét chưa đủ.
- Studio 17 · Chuyển từng trang được chọn thành cây khối có phiên bản, giữ HTML tương thích và cho lưu riêng cây khi sửa tay.
- Studio 18 · Di chuyển khối bằng chuột, cảm ứng và bàn phím, đặt thuộc tính theo thiết bị và tải thêm từng nhánh.
- Studio 19 · Mẫu riêng có phiên bản, sao chép khối và kiểu dáng, liệt kê trang nháp bị ảnh hưởng trước khi đồng bộ.
- Studio 20 · Tạo bản sao độc lập với lịch sử và gói cấu hình có danh sách tài nguyên được kiểm tra trước khi nhập.
- Studio 21 · Quản lý phiên bản, xem thử cách ly và chuyển theme qua luồng xuất bản mà không thay nháp chung.
- Studio 22 · Nháp riêng theo người hoặc chiến dịch, bình luận theo phiên bản khối và gộp ba bên vào nháp chung.
- Studio 23 · Gửi duyệt bản cố định, phân tách người sửa và người duyệt, kiểm tra phiên bản và quyền lại khi xuất bản.
- Studio 24 · Hẹn giờ và đổi lịch qua hàng đợi hiện có, chống áp dụng hai lần và dừng khi bản duyệt hoặc quyền thay đổi.

## 1.128.2 · 17/12/2026

- Tự lên lịch sao lưu và khôi phục thử khi kho ngoài máy chủ đã được cấu hình. Chuyển lịch mặc định đang bật sang chu kỳ theo RPO và giữ các lịch tùy chỉnh hoặc đã tắt.
- Tự thử lại khi mất quyền chạy hoặc xác minh thất bại. Kiểm tra riêng dữ liệu cục bộ và bản mã hóa ngoài máy chủ. Giảm tải khi kiểm tra tệp nhị phân lớn.

## 1.128.1 · 17/12/2026

- Email sự cố hiển thị cảnh báo vận hành bằng tiếng Việt hoặc tiếng Anh theo từ điển của trang quản trị. Giữ nguyên mã trong nhật ký và giữ nội dung gốc khi thiếu bản dịch.
- Cập nhật 11 mẫu email mặc định và khung thư chung. Chi tiết sự cố xếp dọc trên điện thoại, hỗ trợ giao diện tối, làm nổi bật mã phê duyệt và giữ liên kết trong bản văn bản thuần.

## Chưa phát hành

- Chia chín kịch bản của [Backup recovery image lab](docs/CI_POLICY.md) cho ba máy GitHub Actions chạy song song. Check bắt buộc của PR xác nhận cả ba nhóm đã chạy đủ kịch bản và dọn xong môi trường. Mỗi nhóm có bảng thời gian riêng.

- Lab dùng lại mã Node.js đã biên dịch trong cùng job. Operations CI chạy song song tối đa hai file kiểm thử trình duyệt độc lập. Các bài UI và Security chờ thành phần giao diện sẵn sàng và phông chữ tải xong trước khi đo bố cục.

- Đồng bộ giao diện cả 10 nhóm quản trị. Menu Hệ thống và Hệ thống nâng cao dùng chung một cột để mở rộng vùng làm việc. Các tab con giữ mục đang chọn trong tầm nhìn trên điện thoại. Bảng, biểu mẫu, thẻ thống kê, Studio và bảng tác vụ dùng chung màu sắc ở chế độ sáng và tối.

- Đồng bộ giao diện sáng và tối cho trang công khai, đăng nhập, khu vực thành viên và quản trị. Thanh điều hướng đánh dấu mục hiện tại cả khi mở liên kết trực tiếp và khi chuyển trang. Hộp cookie dành chỗ cho các liên kết cuối trang của khách.
- Trang thành viên nhóm số dư, giỏ hàng và lượt giới thiệu. Hồ sơ có thẻ điều hướng mới, cửa hàng có thanh bộ lọc gọn hơn và trang hoa hồng tách số tiền theo trạng thái. Các trang trợ giúp, tài liệu và trang lỗi dùng chung nhận diện của website.

- Dashboard quản trị hiển thị tình trạng hệ thống, sự cố và tác vụ lỗi ở đầu trang. Có thể xem nhanh CPU, ổ đĩa, RAM và số liệu API, mở việc cần xử lý và kiểm tra bản đang chạy, triển khai và sao lưu theo quyền hiện có.

- Trang chủ mặc định có phong cảnh ngày và đêm, nút liên hệ và bốn kênh kết nối. Khách có thể mở phần giới thiệu, hướng dẫn và liên hệ từ thanh điều hướng hoặc menu trên điện thoại. Bố cục trang chủ đã xuất bản trong Studio và lối tắt thành viên được giữ nguyên.

## 1.128.0 — 2026-12-16

- Hộp thông báo trên web và điện thoại có ba mục Tất cả, Chưa đọc và Thùng rác. Tin được nhóm theo ngày, có thể tìm theo tiêu đề hoặc nội dung và lọc theo năm nhóm thông báo.
- Dùng biểu tượng phong bì để đánh dấu đã đọc hoặc chưa đọc mà không mở liên kết. Số chưa đọc được đồng bộ giữa các phiên đang mở. Có nút thử lại khi tải lỗi và lối tắt đến tùy chọn thông báo.

## 1.127.0 — 2026-12-16

- MCP Server hỗ trợ gói 1–12 công cụ đọc, tối đa 5 phiên độc lập, giới hạn theo IP, phút, giờ và ngày. Gói chạy nền cần đồng ý riêng. Các đăng ký cũ giữ nguyên quyền. Access token tối đa 5 phút, luôn xoay refresh token.
- Admin có biểu đồ 24 giờ, xem thử tham số JSON, chẩn đoán, phiên, hàng chờ duyệt xác minh lại sao lưu, thư viện tài liệu và mẫu báo cáo. Bổ sung các nguồn tác vụ, GitHub, Fleet, sao lưu, thông báo, Android, Cloudflare và tiện ích theo quyền.
- Bổ sung MCP Client cho hai đích chỉ đọc, SDK khai báo báo cáo tiện ích và năm loại lịch báo cáo. Có thể chọn AI xếp ưu tiên với ngân sách sẵn có và thông báo NotifyVN. Mặc định không kết nối hoặc đặt lịch mới. Xem [hướng dẫn MCP](docs/MCP_SERVER.md).

## 1.126.0 — 2026-12-16

- Cập nhật, Trung tâm tác vụ và Nhật ký cùng phân biệt kết quả workflow, bản ứng dụng đã kích hoạt và bước đồng bộ bộ điều phối. Quay lui có danh sách phiên bản đã xác minh và kiểm tra lịch sử migration.
- Sao lưu có bộ lọc theo nguồn, ngày UTC và SHA, hiển thị riêng bản tại máy, bản sao ngoài máy và biên nhận nhập thử. Xem trước danh sách giữ và dọn, kiểm tra lại tệp và bản thay thế trước khi xóa.
- Khôi phục yêu cầu chọn phạm vi, hiển thị mốc dữ liệu, tệp và khoảng thay đổi có thể mất. Sau khi ghi MongoDB, giữ hàng đợi qua khởi động lại cho đến khi người trực đối soát và cho phép xử lý.
- Bổ sung [quy trình cứu hộ và diễn tập trên máy mới](docs/RECOVERY_CENTER.md), biên nhận ký độc lập và cách đo thời gian phục hồi toàn dịch vụ. Kết quả lab có nhãn riêng.

## 1.125.0 — 2026-12-16

- Advisor hiển thị 7 và 30 ngày đo theo nút, khoảng thiếu, đặt lại bộ đếm, tín hiệu trùng khóa, ít dùng, tăng dung lượng và dạng truy vấn chậm trong 24 giờ.
- Diễn tập tạo và xóa chỉ mục trên MongoDB cô lập, đo trước và sau trên cùng dữ liệu. Workbench đối chiếu chỉ mục sau thao tác đã xác nhận. Xem [DB11](docs/DATABASE_EXPLORER_DB11.md).
- Trung tâm sửa lỗi đối chiếu quy tắc so sánh chuỗi của chỉ mục theo giá trị mặc định của MongoDB. Chỉ mục Thống kê hợp lệ không còn bị báo nhầm là xung đột.

## 1.124.0 — 2026-12-16

- Code Editor giữ phiên riêng theo tài khoản và thiết bị, cho chia đôi khung, sắp xếp tab, mở cây thư mục, ghim tệp, khôi phục từ thùng rác và dùng phím cảm ứng khi gõ tiếng Việt.
- Tìm nguyên từ hoặc theo biểu thức RE2, lọc đường dẫn và chọn từng vị trí cần thay. Máy chủ kiểm tra trọn lô, giữ nhật ký phục hồi, biên nhận và cho hoàn tác. Có thể so sánh lịch sử hoặc tạo mốc khôi phục nhiều tệp.
- Tạo nhánh nháp riêng, xem Git Blame, gộp từng đoạn trong Monaco và chọn tệp để kiểm tra hoặc tạo PR. Các tệp chưa chọn vẫn chờ gửi. Áp dụng Docker luôn yêu cầu duyệt toàn bộ bản nháp đã lưu.
- Thêm IntelliSense cho JavaScript và TypeScript, danh sách lỗi theo phiên bản và cửa sổ xem trước cạnh mã với ba kích thước. Trợ lý AI chỉ nhận đoạn đã duyệt sau khi quản trị viên cho phép trên hồ sơ. Phòng thử nghiệm dành cho hai người, có quyền xem hoặc sửa và bước duyệt riêng để chép vào nháp.
- Vận hành cần cập nhật ứng dụng, tài nguyên Monaco, trợ lý và các trình xử lý trên máy chủ cùng phiên bản. Xem `DEPLOYMENT.md` về dữ liệu riêng, dung lượng, dừng tính năng và quay lui.

## 1.123.1 — 2026-12-16

- Trang công khai do addon dựng riêng, gồm trang chủ Personal Profile, đồng bộ kết nối Thống kê khi đã đồng ý cookie. Dùng lại mã lượt do máy chủ cấp, không cần cài lại addon.
- Rút đồng ý từ trang addon dừng theo dõi giữa các tab. Bổ sung kiểm thử trình duyệt với một trang giao diện chính và một trang addon cho cùng khách.

## 1.123.0 — 2026-12-16

- Thống kê kiểm tra đồng ý cookie khi kết nối và chuyển trang, sửa số phiên, khách mới theo ngày và kỳ 1–30 ngày. Theo dõi chất lượng ghi và giữ tương thích với dashboard cũ.
- Thêm báo cáo tùy chọn tới 90 ngày, so sánh theo giờ Việt Nam, nguồn đầu phiên, hành trình đăng ký, giờ cao điểm, xem trang chi tiết và bộ lọc cho từng tài khoản.
- Thêm tính lại dữ liệu qua Trung tâm tác vụ, CSV hết hạn, lịch ngày/tuần, cảnh báo giảm phiên và đối chiếu số liệu SEO, Cloudflare, Nginx. Email và NotifyVN mặc định tắt. Xem [hướng dẫn Thống kê](docs/ANALYTICS_REPORTS.md).

## 1.122.0 — 2026-12-15

- Chuyển tệp JSON, JSONL, CSV, Excel và GZIP qua worker. Chia tệp, xác minh SHA-256, ánh xạ kiểu dữ liệu, xem trước và tải báo cáo từng dòng. Giữ luồng giao dịch tệp nhỏ.
- Dùng bộ lọc của Workbench để xuất dữ liệu đã che hoặc sao chép giá trị gốc sang database khác có quyền nhập. Chỉ chèn mới, đọc lại BSON và đối chiếu từng lô.
- Trung tâm tác vụ hiển thị riêng số dòng hợp lệ, đã ghi, đã loại và còn lại. Thêm csv-parse và saxes, kho tạm MongoDB và hướng dẫn [DB10](docs/DATABASE_EXPLORER_DB10.md).

## 1.121.0 — 2026-12-16

- MCP Server bổ sung `task_watchlist` để theo dõi từ 2 đến 5 tác vụ cố định và `system_version` để đối chiếu phiên bản đang phục vụ. Mỗi ứng dụng vẫn chỉ có một công cụ. Xem thử chỉ áp dụng cho bốn công cụ đọc, không gửi tin NotifyVN. Đăng ký cũ giữ nguyên quyền.
- Trong **Chi tiết và kiểm tra**, sao chép thông số OAuth và mẫu gọi, xem thử kết quả bằng phiên quản trị hoặc xem lịch sử đã lọc khi có quyền nhật ký.
- Đặt từ 1 đến 30 lượt gọi mỗi phút khi đăng ký. Có thể tạm dừng riêng một ứng dụng và cho phép xin quyền lại. Mã truy cập cũ luôn mất hiệu lực sau khi tạm dừng. Xem [hướng dẫn](docs/MCP_SERVER.md).

## 1.120.0 — 2026-12-16

- Docker hiển thị ảnh chụp từng máy trong Fleet, độ mới của nhịp Worker và trạng thái định tuyến. Báo cáo dành cho Admin liên kết image, volume, mạng với cả container đã dừng và hiển thị dung lượng trống, dịch vụ Compose cùng chính sách khởi động lại.
- Thêm lịch tạm ngừng giám sát sự cố Docker theo máy. Tùy chọn thử lại có giới hạn cho crawler độc lập mặc định không áp dụng. Không thay quyền điều khiển hoặc khởi động lại dịch vụ từ báo cáo.
- Công cụ dọn image trong mã nguồn mặc định chỉ xem trước, kiểm tra dữ liệu rollback trước khi xóa. Không tự thay lịch dọn đang cài trên máy. Xem [hướng dẫn vận hành](docs/DOCKER_ADMIN_OPERATIONS.md).
- Backup Recovery nhận cả mã lỗi mới khi kiểm tra image. Chỉ chuyển sang phương án dựng lại khi danh sách Docker xác nhận thiếu đúng image cần khôi phục.

## 1.119.2 — 2026-12-16

- Code Editor cho phép Admin khởi động Terminal và gỡ lỗi với bản nháp lớn. Bỏ giới hạn số tệp, kích thước từng tệp và tổng dung lượng khi sao chép qua máy chủ. Lỗi khởi động có thông báo riêng, giữ nguyên hạn mức cho tài khoản được ủy quyền và tài nguyên Docker.

## 1.119.1 — 2026-12-16

- Khi Fleet chuẩn bị chuyển phiên bản, ứng dụng kết thúc luồng thông báo trực tiếp NotifyVN và yêu cầu kết nối đến muộn thử lại. Các yêu cầu HTTP thông thường vẫn phải hoàn tất trước khi chuyển.

## 1.119.0 — 2026-12-15

- Quản lý Database cho chọn tối đa 500 bản ghi, so sánh hai phiên bản, khôi phục từng trường và duyệt phương án trước khi ghi. Bản dự phòng DB2 giữ kiểu BSON gốc, kể cả Long nhỏ và Double có giá trị nguyên.
- Tác vụ nền xử lý 20 dòng mỗi giao dịch, cùng nhật ký, bản dự phòng và mốc tiếp tục. Hỗ trợ tạm dừng, hủy, kiểm tra xung đột và xem trước hoàn tác. Trung tâm tác vụ phân biệt hoàn thành một phần và hủy.
- Lưu ý vận hành về worker, thời hạn và quay lui trong [DB9](docs/DATABASE_EXPLORER_DB9.md) và DEPLOYMENT.md.

## 1.118.0 — 2026-12-15

- Lấy mẫu giới hạn, thống kê kiểu BSON, trường hiện diện, null và thiếu, đối chiếu model, ref và chỉ mục. So sánh mẫu theo thời gian và bổ sung gợi ý cho Query Builder.
- Thu thống kê sử dụng chỉ mục theo giờ cho collection mở trong Advisor. Giữ lịch sử cấu trúc 30 ngày và bộ đếm chỉ mục 31 ngày. Hướng dẫn vận hành tại DEPLOYMENT.md.

## 1.117.0 — 2026-12-15

- Lưu mẫu cá nhân, chia sẻ theo quyền, nhân bản, đánh dấu yêu thích và xem lịch sử 30 ngày. Chuyển dữ liệu nhập tự do thành tham số và tính lại khoảng ngày khi chạy.
- Phân trang theo nhiều trường, xuất JSON đã che dữ liệu theo bộ lọc và hiển thị thời gian đọc ở Workbench.

## 1.116.2 — 2026-12-15

- Trung tâm tác vụ tự đối chiếu các lần triển khai bị mất cập nhật sau 5 phút, kể cả khi GitHub đã chuyển sang lần thử mới hoặc ứng dụng vừa khởi động lại. Chỉ kết thúc đúng lần thử đã xác minh.
- Hiển thị lý do Docker dừng theo từng bước, gồm kiểm tra cú pháp, tài liệu trợ lý, tạo bản sao và thời gian chờ. Giữ riêng lỗi gốc của lần triển khai đã quay lui.
- Chuyển truy vấn Mongoose sang tùy chọn trả về bản ghi sau khi cập nhật để tránh lặp cảnh báo trong nhật ký ứng dụng. Giữ nguyên kiểm tra dữ liệu và giao dịch.

## 1.116.1 — 2026-12-15

- Tách hướng dẫn vận hành Docker để trợ lý tiếp tục tra cứu được cả tài liệu triển khai và hướng dẫn Docker trong image. Giữ nguyên giới hạn dung lượng mỗi tệp.
- Bổ sung kiểm thử đọc từng tài liệu đã đăng ký bằng chính bộ lập chỉ mục trước khi phát hành.

## 1.116.0 — 2026-12-15

- Trang Docker hiển thị số container theo trạng thái. Chọn Cần kiểm tra để lọc dịch vụ bất thường, bỏ qua tác vụ khởi tạo đã hoàn tất thành công.
- Khi có dữ liệu mới, bảng giữ các dòng không đổi, vị trí cuộn, bộ lọc và trang hiện tại. Trên điện thoại, tên, trạng thái và menu thao tác nằm cạnh nhau.
- Khóa thao tác khi mất kết nối và hủy xác nhận đang chờ nếu không còn xác minh được máy hoặc ID container.
- Trong lịch sử Docker, tách kết quả lệnh Start và Restart khỏi kết quả kiểm tra dịch vụ. Đối soát biên nhận sau khi kết nối lại, giữ nguyên ID và không phát lại lệnh.
- Trung tâm tác vụ hiển thị tiến trình kiểm tra, kết quả chưa xác minh và trường hợp dịch vụ không sẵn sàng. Với VPS Manager, bỏ qua nhịp cũ của Worker sau khi khởi động lại.
- Chi tiết Docker có lịch sử CPU, RAM, mạng vào và ra, đọc và ghi đĩa theo ID. Chọn 1 giờ, 24 giờ hoặc 7 ngày để xem đỉnh và trung bình. Khoảng mất dữ liệu được để trống.
- Bổ sung bộ thu thập và danh sách sự kiện Docker theo máy. Timer mặc định tắt. Khi chưa cài bộ thu thập, chỉ số hiện tại và log vẫn dùng được.
- Trong Chi tiết Docker, có thể đối chiếu sự kiện theo ID với HTTP 502/503, tín hiệu giới hạn yêu cầu và lỗi upstream của Nginx trên máy chính. Hiển thị khoảng thời gian và mức độ đầy đủ của từng nguồn.
- Gom các tín hiệu giống nhau trong 5 phút để dễ đọc. Giữ riêng sự kiện hết bộ nhớ và mã thoát. Hỗ trợ đối chiếu mốc phát hành, thay đổi cấu hình và nhịp Worker khi đủ dữ liệu.
- Thêm tùy chọn theo dõi Docker trên máy chính trong Trung tâm sự cố. Mặc định tắt. Các lỗi cùng máy, dự án, dịch vụ và loại được gom thành một sự cố. Khi lỗi tái phát sau khi hồi phục, mở đợt mới trên cùng hồ sơ.
- Chỉ cập nhật khi phát hiện sự cố, thay đổi mức độ hoặc xác nhận hồi phục. Tránh ghi đè quyết định vừa xử lý của quản trị viên và tránh báo hàng loạt khi máy không gửi được dữ liệu.
- Khi phát hành mã nguồn trên AWS, đồng bộ các tệp Docker với agent và lưu bản cũ để có thể khôi phục nếu triển khai thất bại. Không tự bật bộ thu thập.

## 1.115.1 — 2026-12-15

- Studio so sánh bản nháp với bản công khai theo từng trang và ngôn ngữ, kể cả trang hệ thống và trang pháp lý. Mở từng mục để xem chi tiết. Studio đánh dấu riêng nội dung CKEditor chưa áp dụng.

## 1.115.0 — 2026-12-15

- Kết nối NotifyVN 0.1.21 để nghe tin hệ thống, tiện ích và tin do API hoặc AI gửi cho chính người cấp quyền. Giữ tùy chọn âm thanh, giờ yên lặng và lọc nội dung trên điện thoại.
- Thêm quyền riêng `notifyvn.send` và `notifyvn.read`, công cụ MCP `notifyvn_send` cần duyệt gửi, chống trùng theo mã sự kiện và hướng dẫn Việt/Anh. [Kết nối NotifyVN](android/notifyvn/README.md#quangit).
- Quản lý Firebase Cloud Messaging trong API & Tích hợp. Lưu khóa mã hóa, kiểm tra quyền gửi, quản lý thiết bị, gửi thử và tra cứu nhật ký 30 ngày. FCM mặc định tắt. Khi bật, NotifyVN đồng bộ qua HTTPS và chống đọc trùng với SSE. [Hướng dẫn vận hành](DEPLOYMENT.md).

## 1.114.1 — 2026-12-15

- Giảm tải khi kiểm tra add-on định kỳ bằng cách đối chiếu trực tiếp từng tệp với nội dung gói đã xác minh. Hệ thống vẫn từ chối bản sao thiếu, thừa hoặc sai nội dung và giữ nguyên ngưỡng kiểm tra sẵn sàng của Fleet.

## 1.114.0 — 2026-12-15

- Dùng chung bảng, JSON và cây cho Documents và kết quả truy vấn. Ghim collection, ẩn, sắp xếp và chỉnh độ rộng cột theo tài khoản trên từng trình duyệt.
- Xem chi tiết trong thanh bên và sửa từng ô đơn giản với xác nhận, đối chiếu phiên bản và bảo toàn kiểu BSON. Khi xung đột, có thể so sánh giá trị mới rồi tải lại.

## 1.113.4 — 2026-12-15

- Studio giữ lượt tự lưu mới nhất khi đang bận, hiển thị giờ lưu và cho thử lại sau lỗi. Khi có xung đột phiên bản, Studio giữ nội dung cục bộ và dừng ghi cho đến khi tải lại nháp.

## 1.113.3 — 2026-12-15

- Code Editor tìm và thay theo cùng lựa chọn hoa thường, đếm từng vị trí trong tệp và cho xem khác biệt. Tạm chỉ cho ghi một tệp trong lúc hoàn thiện cơ chế phục hồi cả lô.

## 1.113.2 — 2026-12-15

- Khi chèn khối, Studio thêm vào Canvas hiện tại hoặc thay vùng chọn trong Code. Có thể hoàn tác từng khối và hủy chèn để tiếp tục sửa trong CKEditor.

## 1.113.1 — 2026-12-15

- Studio giao diện giữ đúng tiêu đề, mô tả, trạng thái trang và menu khi lưu liên tiếp hoặc sửa tiếp sau xuất bản. Có thể đổi thứ tự menu và xóa trang ngay sau khi lưu mà không cần tải lại.

## 1.113.0 — 2026-12-15

- Sắp lại Quản lý CI/CD trên điện thoại, ưu tiên các workflow thường dùng. Bản làm việc trống có hướng dẫn đồng bộ Code Editor hoặc xem danh sách trên GitHub.
- Thêm Chỉnh nhanh để chọn job, đặt số phút, xem cấu hình và so sánh bản nháp. Có thể tìm job trực tiếp trên sơ đồ.
- Lọc lần chạy theo workflow, trạng thái, SHA hoặc mã yêu cầu. Xem tiến độ, nhật ký từng bước và tìm lỗi ngay trong CI/CD. Có liên kết đến đúng tác vụ và lần thử trên GitHub.
- Bổ sung bản dịch tiếng Việt và tiếng Anh, kiểm tra bố cục và thao tác chạm ở cả hai ngôn ngữ.

## 1.112.4 — 2026-12-15

- Code Editor giữ các tab khác khi chọn bản hệ thống cho một xung đột. Khi có thay đổi chưa lưu, màn hình so sánh cho phép tải bản đang chỉnh. Nút lấy bản hệ thống kiểm tra lại phiên bản trước khi ghi.

## 1.112.3 — 2026-12-15

- Sửa lỗi trang Quản lý CI/CD hiển thị `workflow_studio.*` thay cho nhãn, hướng dẫn và nút thao tác. Trang Admin nạp đủ bản dịch khi mở trực tiếp và khi chuyển trang trong ứng dụng.

## 1.112.2 — 2026-12-15

- Tăng vùng chạm khi chỉnh workflow trên điện thoại. Kiểm tra bản đang nhập khi bàn phím thu hẹp màn hình và khi quay lại sau lúc mất mạng.
- Sửa lỗi `EACCES` khi bộ kiểm tra khôi phục GHCR chạy bằng tài khoản khác với runner. Chỉ cho phép đọc danh sách mã và hàm băm migration trong thư mục thử nghiệm riêng.

## 1.112.1 — 2026-12-14

- Tạo, sửa và gán vai trò yêu cầu xác thực gần đây. Người quản trị chỉ được cấp quyền mình đang có, không được tự gán hoặc sửa vai trò đang dùng.
- Chỉ chủ tài khoản được tạo và xoay khóa API của mình. Người dùng cần xác thực gần đây khi tạo hoặc xoay khóa, duyệt gói, cài đặt, bật/tắt, quay lui hoặc gỡ tiện ích.
- Tách quyền tải bản sao lưu thành `backups.download`. Ghi nhật ký trước khi tạo tệp tải và giới hạn ba lượt mỗi phút cho mỗi tài khoản, kể cả quản trị viên.
- Thiết bị đã tin cậy vẫn cần bằng chứng xác thực trong vòng năm phút cho thao tác có yêu cầu này. Trang xác minh email kiểm tra định dạng mã và mã hóa dữ liệu nhúng trong script.

## 1.112.0 — 2026-12-14

- Thêm **Kiểm thử** trong Quản lý CI/CD. Admin chọn riêng tối đa tám tệp unit hoặc một bài theo tên, xác nhận SHA và theo dõi mã yêu cầu. Giữ nguyên CI bắt buộc, Full CI thủ công và chính sách loại trừ Android.
- Chuyển dựng ảnh GHCR sang máy ảo GitHub Ubuntu 24.04. Giữ kiểm tra nguồn main, digest, cache, quyền và các bước khôi phục. Xem [vận hành CI/CD](docs/WORKFLOW_STUDIO.md).

## 1.111.0 — 2026-12-14

- Thêm Quản lý CI/CD trong Hệ thống nâng cao → GitHub. Admin có thể chỉnh workflow bằng sơ đồ, biểu mẫu hoặc YAML, mô phỏng sự kiện và xem những dòng thay đổi trước khi lưu nháp.
- Dùng chung bản nháp, lịch sử, kiểm tra và Push GitHub của Code Editor. Liên kết lần chạy với Trung tâm tác vụ và cho phép chạy lại các job lỗi của PR đủ điều kiện.
- Thêm cấu hình ứng dụng `CI_STUDIO_MODE`, giữ nguyên tệp Compose của bản đang chạy. Xem [hướng dẫn vận hành](docs/WORKFLOW_STUDIO.md). Giữ nguyên điều kiện phát hành, Full CI thủ công và các workflow thực tế.

## 1.110.0 — 2026-12-14

- Thêm **MCP Server** trong Hệ thống nâng cao → API & kết nối, mặc định tắt. Quản trị viên có thể đăng ký ứng dụng, kiểm tra yêu cầu OAuth, cho phép đọc, thu hồi từng kết nối hoặc ngắt toàn bộ.
- Mỗi ứng dụng chỉ đọc trạng thái của một tác vụ được phép hoặc mức sẵn sàng của hệ thống. QuangIT kiểm tra lại quyền, phiên và thiết bị, giới hạn lượt đọc và ghi nhật ký rút gọn.
- Bổ sung SDK MCP, hướng dẫn vi/en và kiểm thử MongoDB, Chromium. Khi nâng cấp, xem [cấu hình HTTPS, kiểm tra và quay lui](docs/MCP_SERVER.md).

## 1.109.1 — 2026-12-14

- Trang đăng nhập, đăng ký, mô tả cài đặt PWA và API cấu hình công khai dùng ISMD5 khi bản cài còn lưu mẫu mô tả mặc định cũ. Giữ nguyên mô tả riêng, tên miền và dữ liệu đã lưu.

## 1.109.0 — 2026-12-13

- Hỗ trợ repository public và private của tài khoản cá nhân hoặc tổ chức. Admin nhận danh sách từ GitHub App và cho phép chọn nguồn khi App truy cập nhiều repo.
- Code Editor, webhook, tiến độ CI, sao lưu và phát hành dùng nguồn đã xác minh. GitHub Actions lấy thông tin từ lần chạy. Khi chưa cấu hình GitHub, ứng dụng vẫn khởi động và ẩn liên kết cần tên repo.
- Dùng ISMD5 làm tên mặc định cho giao diện, bộ cài và ứng dụng di động. Giữ tên do quản trị viên đặt, dữ liệu đang dùng và danh tính của bản đã ký. Xem [hướng dẫn nâng cấp](docs/ISMD5_REPOSITORY.md).

## 1.108.1 — 2026-12-13

- Quản lý Worker xóa dữ liệu cũ khi mất quyền, cảnh báo khi ngừng nhận cập nhật và đăng ký lại Socket.IO ngay cả khi yêu cầu đồng bộ tạm thời gặp lỗi.
- Core và Fleet dọn danh sách tác vụ khi dừng xong. Fleet tiếp tục báo nhịp trong lúc chờ. Danh sách ưu tiên Worker bận và đang dừng, đánh dấu tiến trình khác bản phát hành và nhận diện nhịp báo lệch giờ.

## 1.108.0 — 2026-12-13

- Thư viện tiện ích có Album ảnh 1.0.0. Tạo album riêng, đặt URL chia sẻ và mật khẩu, xem bằng Viewer.js trên cùng trang, tải ảnh gốc hoặc cả album dạng ZIP.

## 1.107.0 — 2026-12-13

- Tổng quan Admin hiển thị tên sự cố bằng tiếng Việt hoặc tiếng Anh, gồm đối chiếu tác vụ, đồng bộ danh sách URL chặn và các ngưỡng SLO.
- Thêm Quản lý Worker trong Trung tâm tác vụ để xem trạng thái, công việc đang xử lý, nhịp báo, số suất xử lý và phiên bản của từng tiến trình hàng đợi và VPS Fleet theo quyền.

## 1.106.5 — 2026-12-13

- Trung tâm phòng thủ và Code Editor yêu cầu xác minh trong 5 phút gần nhất bằng Passkey hoặc mật khẩu kèm mã TOTP trước thao tác nhạy cảm. Đọc dữ liệu và lưu bản nháp vẫn dùng quy trình cũ.
- Ghi kiểm toán cùng giao dịch cấu hình phòng thủ, ghi nhận yêu cầu trước khi tác động ra ngoài và giữ sự kiện đang được bảo toàn khi dọn dữ liệu. Hiển thị cảnh báo khi kết quả đối chiếu danh sách chặn trên Cloudflare đã quá 30 phút.

## 1.106.4 — 2026-12-12

- Giữ cổng tùy chọn của `install.sh` trong tệp Compose riêng của bộ cài. Tệp Compose dùng để kiểm tra thay đổi hạ tầng production khớp với bản đang triển khai.

## 1.106.3 — 2026-12-12

- Thêm `install.sh` ở thư mục gốc để cài từ mã nguồn GitHub trên Ubuntu 22.04/24.04 x86_64. Bộ cài chuẩn bị Docker và khóa cho bản cài mới, build ứng dụng, khởi động MongoDB và Redis nội bộ rồi xác nhận hệ thống sẵn sàng tới bước thiết lập quản trị viên.

## 1.106.2 — 2026-12-12

- CI, Trung tâm tác vụ và email cập nhật kiểm tra repository và phiên bản cấu hình từ máy chủ. Các repository có cùng mã lượt chạy được theo dõi riêng. Khi không xác nhận được nguồn, hệ thống dừng ghi nhận kết quả mới cho nguồn đó.

## 1.106.1 — 2026-12-12

- Dọn backup theo tuổi và số lượng giữ điểm phục hồi Local đã xác minh. Hoàn tác trong thùng rác kiểm tra thành phần gốc, kể cả bản chỉ có MongoDB. Mỗi lượt tải và mã hóa Offsite có gói tạm riêng.
- Backup Recovery cho phép kiểm tra lại khi chờ lâu. Khi máy chủ xác nhận tiến trình cũ mất quyền thực thi, có thể chuẩn bị lại với cùng lựa chọn. Khôi phục vẫn cần xác nhận riêng.
- Quản lý dữ liệu ràng buộc thao tác xóa collection với bản xem trước trong 10 phút. Khi có thay đổi, hãy xem lại số bản ghi và bản sao trong nhật ký. ID số 0 và chuỗi rỗng được giữ đúng kiểu.
- File Manager 1.4.2 kiểm tra lại hạn upload, tham chiếu và cả hai khóa trước khi dọn. Bản đang cài cần nâng cấp gói riêng.

## 1.106.0 — 2026-12-12

- Ghi chú cá nhân và Quick Share Clipboard dùng CKEditor cho nội dung định dạng. Quick Share hỗ trợ chọn hoặc kéo thả tệp bằng DropzoneJS, chấp nhận mọi phần mở rộng trong hạn mức dung lượng và tải xuống dưới dạng tệp đính kèm. Pastebin dùng Monaco để soạn mã theo ngôn ngữ và nhập tệp văn bản UTF-8.

## 1.105.1 — 2026-12-12

- Tìm kiếm trên header tự lấy tên, đường dẫn và quyền từ menu Admin. Tìm Cloudflare mở thẳng trang quản lý trong Hệ thống nâng cao. Mục mới trong menu tự xuất hiện theo quyền của tài khoản.

## 1.105.0 — 2026-12-12

- Sự cố: đưa các hồ sơ đã xử lý vào thùng rác theo lựa chọn hoặc toàn bộ bộ lọc; chia lô, hiển thị tiến độ, tiếp tục sau mất kết nối và hỗ trợ trên 5.000 hồ sơ khi đổi trạng thái. Giữ hồ sơ thay đổi sau xem trước và lượt sửa chữa chưa kết thúc, kiểm quyền/xác thực gần đây và lưu kiểm toán cùng giao dịch.
- Fleet: ngăn phản hồi lớn ghi tệp proxy tạm vào thư mục dùng chung không có quyền ghi; khắc phục tải file chia sẻ bị ngắt giữa chừng dù ứng dụng đã trả đủ dữ liệu.

## Chưa phát hành

- Modal chuẩn bị khôi phục chuyển sang bước chuẩn bị thông tin xác nhận ngay khi kiểm tra cách ly hoàn tất, trong lúc máy chủ tính phương án khôi phục.

- Backup Recovery xác minh CI và bằng chứng phát hành của commit khôi phục qua GitHub App đang dùng, kể cả repository public. Lịch sử khôi phục mở trực tiếp tiến trình và nhật ký theo từng lượt trên điện thoại.

- Chuyển backup Local cũ vào thùng rác bằng cách đổi tên thư mục sau khi đối chiếu biên nhận xác minh của bản thay thế. Danh sách hiển thị lý do bảo vệ, làm mới thùng rác đang mở và cho hoàn tác theo quyền hiện có.

- Trung tâm tác vụ trên thanh đầu trang chỉ liệt kê tối đa 10 tác vụ đang chạy và mở chi tiết ngay trên trang hiện tại. Có thể xóa mọi bản ghi khớp bộ lọc trong một lần xác nhận. Lượt kiểm tra cập nhật và Cron theo lịch xuất hiện trong thời gian chạy, với kết quả tại màn hình nghiệp vụ tương ứng.

- Standalone bổ sung kênh Cloudflare/GitHub, tự chuyển nguồn tải theo đúng commit và digest, gương MongoDB/Redis trên VPS và gói cài, cập nhật offline có chữ ký cho Ubuntu 24.04 x86_64.

- Standalone hỗ trợ xác minh phát hành từ repo public, kiểm tra bản mới và tự cập nhật app trên VPS đã đăng ký. Kênh tải chỉ chuyển sang bản đã ký sau khi nghiệm thu cài mới.
- Cập nhật Mongoose, DOMPurify, Sharp và các dependency Engine.IO/WebSocket liên quan theo kết quả audit.
- Sửa lỗi ghi số lần đăng nhập sai cho CAPTCHA và lưu kết quả kiểm tra SMTP sau khi cập nhật Mongoose.

- Admin → Nginx → HTTPS cấp chứng chỉ Let’s Encrypt cho tên miền riêng trỏ về VPS, tự kiểm tra gia hạn và hiển thị hạn dùng cùng kết quả gần nhất.

- URL Blocklist bổ sung RE2 cho lớp Hệ thống với kiểm tra capability 7, hiển thị độ phủ và thời điểm số liệu Nginx/Cloudflare, bổ sung đối soát Cloudflare chỉ đọc, trạng thái lượt áp dụng và bản xem trước lưu giữ snapshot định kỳ.

- URL Blocklist hỗ trợ wildcard trong một phần của đoạn đường dẫn ở lớp Hệ thống, hiển thị quy tắc khớp mẫu khi xem trước và cảnh báo mức sử dụng hạn mức cùng dung lượng snapshot.

- URL Blocklist xác minh trực tiếp revision của worker Nginx và dấu kiểm của include. Dashboard hiển thị riêng revision của chính sách, revision đang chạy, tổng lượt chặn trong kỳ và số mốc có dữ liệu.

- Code Editor luôn hiện nút **Xem trước trực tiếp**. Khi cần thiết lập, Admin có thể chạy tự động DNS, HTTPS và gateway cho `preview.quangit.pro` hoặc mở hướng dẫn cấu hình thủ công.

- CI Admission Shadow ghi kết quả đánh giá và lý do trong Summary. Các lượt đang chờ bằng chứng hoặc bỏ qua sự kiện cũ hoàn tất bước báo cáo, còn lỗi đọc hoặc xử lý bằng chứng vẫn làm job thất bại.

- Trình bày URL Blocklist V2 bằng tám tab trong Trung tâm phòng thủ. Tổng quan có các thẻ chỉ số, biểu đồ theo thời gian và trạng thái hạ tầng. Thống kê hiển thị riêng số đếm hoặc trạng thái của từng nguồn.

- Kiểm thử cache CC3 và bộ render thông báo dùng đồng hồ kiểm soát. Fixture gói phụ thuộc LDR có tối đa 90 giây để hoàn tất. Ca kiểm thử addon cần phản hồi thành công dùng thời hạn thông thường của runner.

- Chuyển toàn bộ bộ kiểm tra Lab bắt buộc sang runner GitHub-hosted với MongoDB replica set tạm và Chromium thật. Giữ tên check, các bộ test và điều kiện xác minh trước merge và phát hành.

- Đưa đánh giá chỉ đọc CI Admission Shadow của repo public lên GitHub Actions. Lưu bộ cài Standalone Lab đã ký và image OCI theo đúng digest vào GitHub Releases để phục hồi khi đổi máy.

- Thêm Cloudflare tại Hệ Thống Nâng Cao → Hạ tầng. Quản lý DNS nhiều zone, kiểm tra trạng thái phòng thủ, áp dụng cấu hình DNS có xem trước và lịch sử, tạo tên miền phụ có hồ sơ HTTPS Nginx, xóa cache theo URL qua Trung tâm tác vụ.

- CI giữ Lab đầy đủ ở PR và xác minh cây mã, PR cùng lượt chạy/lần thử để dùng lại kết quả sau merge. Chỉ gọi Lab main khi mã hoặc workflow khác, hoặc chưa có bằng chứng hợp lệ; lỗi đọc GitHub và lượt Lab main chưa đạt tiếp tục chặn phát hành. Main CI và các bước xác minh production vẫn giữ. Kiểm thử làm mới cache dùng thời gian được kiểm soát để không phụ thuộc cửa sổ 30 ms trên runner. [Chính sách Lab CI](docs/CI_POLICY.md#dùng-lại-lab-ci-của-pr-sau-merge--2026-12-07)

- Danh sách chặn URL có tự đồng bộ với Nginx và Cloudflare khi lưu, tắt, xóa hoặc khôi phục quy tắc. Có công tắc tự thêm đường dẫn nhạy cảm đã duyệt, chọn độc lập từng lớp, ngoại lệ khi xóa và lịch sử áp dụng. [Hướng dẫn](docs/URL_BLOCKLIST.md#tự-động-hóa-theo-hostname)

- Gộp hàng đợi và sự kiện hệ thống vào Trung tâm tác vụ. GitHub có danh sách riêng và mở chi tiết toàn màn hình khi chọn Xem. Bổ sung các lần chạy liên quan, dòng thời gian dùng nhãn vi/en và số tác vụ tự cập nhật trên header Admin.

- Nginx Manager có thể tự nạp lại include URL Blocklist từ bản đã xác minh khi container ứng dụng Production khởi động và tệp quản lý bị thiếu. Tùy chọn được bật theo hostname trong policy của host.

- Thêm tab Danh sách chặn URL, lớp Hệ thống với snapshot MongoDB đồng bộ qua cache ISMD5, bản nháp XML-RPC và cấu hình xem trước cho Nginx/Cloudflare. Bổ sung áp dụng và đối soát qua Nginx Manager trên vhost đã chuẩn bị, cùng đồng bộ rule Cloudflare theo quyền sở hữu và phiên bản. [Hướng dẫn URL Blocklist](docs/URL_BLOCKLIST.md)

## 1.98.1 — Tự động bảo vệ đường dẫn nhạy cảm

- Sau khi bật tự động hóa theo hostname, Danh sách chặn URL nhận đường dẫn nhạy cảm được bộ dò xác nhận ngay cả khi danh mục để trống.
- Trung tâm phòng thủ cách ly IP 300 phút từ lần dò thứ 11 trong 10 phút. Thẻ Giới hạn request mặc định thu gọn.

## 1.97.0 — Quan sát CI qua GitHub App

- Production có forced command riêng để đọc bằng chứng CI của repository Public hoặc Private đã áp dụng. Phiên broker xác minh App, biên nhận kết nối và danh tính repository, cấp token đọc giới hạn theo đúng ID và giữ token trên máy Production.
- Scheduler có chế độ GitHub App, cô lập công việc theo repository và chỉ công bố kết quả khi context được broker xác nhận. `status` và `retention-plan` đọc snapshot mà không mở SQLite.
- Admin hiển thị revision nguồn/App đang áp dụng, revision quangpro đã xác nhận, SHA runtime và trạng thái receiver, scheduler, timer từ snapshot đã ký.
- Bộ cài tự chuẩn bị khóa SSH chuyên dụng cho observer nếu còn thiếu. Cấu hình được ghi sau khi broker xác nhận kết nối và được giữ khi chạy lại.
- Pipeline AWS cài broker và bộ cài SSH từ đúng commit phát hành, đồng thời lưu hai tệp trong quy trình phục hồi runtime.
- Provisioning có thể thêm tuyến HTTPS cho webhook CI vào virtual host Lab hiện có và tự khôi phục nếu kiểm tra Nginx hoặc receiver thất bại.
- Bộ cài thử lại kiểm tra HTTPS trong thời gian Nginx nạp cấu hình mới, tránh khôi phục tuyến quá sớm.

## 1.96.2 — Tiến độ CI trong Trung tâm tác vụ

- CI, Full CI và Quangpro Lab CI hiển thị job, bước, thời điểm bắt đầu, số bước hoặc job đã xử lý, phần trăm và thời gian dự kiến hoàn thành khi có đủ dữ liệu.
- Chi tiết tác vụ dẫn tới đúng nhật ký job GitHub và hiển thị thông báo lỗi đã lọc của từng job, gồm tên bài kiểm thử và lỗi assertion khi runner ghi nhận.
- Sửa các bài kiểm thử hồi quy Full CI, giới hạn thời gian bước kiểm tra trình duyệt Production và hiển thị đúng thời điểm, tiến độ cùng nhật ký lỗi trong Trung tâm tác vụ.

## 1.96.1 — Readiness riêng cho VPS Fleet

- VPS Fleet và bước xác minh phát hành dùng Unix socket riêng để kiểm tra ứng dụng đã nâng cấp. Quota của request web tiếp tục áp dụng cho `/api/system/ready` công khai. Watcher ghi lý do khi trạng thái kiểm tra thay đổi.

## 1.96.0 — Chọn và khôi phục nguồn Production

- Biên nhận kiểm tra Actions tại nguồn đích khớp repository ID, SHA main, run và attempt trước khi cho phép chuẩn bị hồ sơ.
- GitHub Center, quản lý cập nhật, xác minh CI và Code Editor đối chiếu repository ID từ hồ sơ Production đã kích hoạt. Lượt chạy và yêu cầu cũ giữ danh tính nguồn ban đầu.
- Repository Production liệt kê các nguồn Public và Private mà GitHub App được cấp quyền. Kiểm tra sơ bộ hiển thị owner, repository ID, main SHA, trạng thái workflow và môi trường phát hành Public. Bản nháp nguồn được lưu riêng cho quản trị viên và được kiểm tra lại qua GitHub trước khi ghi.
- Có thể xác minh nguồn Production hiện tại và lưu mốc đối chiếu với hồ sơ đang dùng trên GitHub.
- Kiểm tra chuyển nguồn đối chiếu lịch sử commit của bản nháp với runtime đã xác minh và lưu kết quả theo revision.
- Khi chuyển sang repository khác ID, kiểm tra kết nối đích phân biệt dữ liệu GitHub API với bằng chứng máy Production đọc đúng SHA main qua SSH bằng deploy key chỉ đọc của đích.
- Phiếu chuyển nguồn hiển thị lý do chính sách phát hành còn chặn đích đã xác minh kết nối.
- Repository khác ID được đối chiếu với phê duyệt lưu riêng trên host. Xác minh CI và các lệnh phát hành trên host kiểm tra lại phê duyệt trước khi sử dụng nguồn đó.
- Chạy và đối soát lượt Actions chỉ đọc ở repository đích với workflow và SHA đã xác minh.
- Kiểm tra kết nối từ runner đối chiếu repository ID, chế độ hiển thị và SHA main qua API chỉ đọc trước bước SSH. Khi có phạm vi ID đã cấu hình, SHA phải thuộc main đang được bảo vệ.
- Biên nhận kết nối của repository khác ID cần bước xác minh nguồn và bước SSH hoàn tất trong cùng lượt chạy và lần thử.
- Gate trên host đối chiếu Deploy của nguồn khác ID với nhánh main được bảo vệ, repository và lần thử chính xác. Khôi phục theo phiếu chuyển nguồn dùng đúng revision hồ sơ trước đã lưu.
- Repository Production giữ riêng bằng chứng kết nối của nguồn đang dùng và hiển thị bằng chứng cùng hạn giữ hồ sơ của nguồn trước.
- Trang Repository Production truy vấn theo ID của hồ sơ đang dùng. Ứng viên thuộc repository khác cần kiểm tra chuyển nguồn trước khi thao tác.
- Dashboard nhận hồ sơ trước còn hạn và biên nhận kích hoạt đã được host đối soát để tiếp tục thao tác sau khi mất phản hồi.
- Kiểm tra hồ sơ nguồn đã xác minh dùng bản nháp, SHA và hồ sơ đang dùng đã đối chiếu khi tạo ứng viên và kích hoạt.
- Hồ sơ Production trước còn hạn trên cùng repository có thể được kiểm tra lại và khôi phục bằng nhóm secrets đã lưu.
- Khi GitHub đã đổi hồ sơ nhưng mất phản hồi, có thể đối soát cùng thao tác và lưu bằng chứng ban đầu. Dọn hồ sơ chỉ xử lý nhóm thuộc đúng repository và môi trường.
- Bộ xác minh CI trên host đối chiếu lượt Deploy Public với tên, ID repository, SHA và lần thử của nguồn đang dùng. Bằng chứng khôi phục lịch sử vẫn gắn với nguồn đã phát hành.

## 1.95.0 — Studio Giao diện 16 MiB

- Studio phân biệt lỗi nội dung với lỗi vượt dung lượng, hiển thị dung lượng UTF-8 khi nhập mã và hỗ trợ Ctrl/Cmd+S trong trình chỉnh sửa email và trang lỗi.
- Studio chấp nhận tối đa 16 MiB cho mỗi trường HTML, CSS và JavaScript được hỗ trợ. Nội dung lớn đi qua nhiều request nhỏ và được lưu theo phần để nháp, xuất bản và lịch sử không dùng chung trần BSON.
- Nội dung mô tả và hướng dẫn hỗ trợ nhiều dòng lưu được trong Studio. Xuất bản trang lỗi đã lưu dùng ngay bản nháp hiện tại.
- Trang chặn của Trung tâm phòng thủ dùng bố cục khiên 403 với CSS nhúng, hỗ trợ màn hình nhỏ và giao diện tối.
- Studio có mẫu HTML của trang chặn và báo riêng thẻ bị chặn, lỗi cú pháp và giới hạn HTML/CSS khi lưu hoặc xem trước.

## 1.94.0 — Email hỗ trợ và thông báo cập nhật

- Email mặc định của Trung tâm Hỗ trợ có mẫu Việt–Anh cho xác minh, tiếp nhận, phản hồi, giải quyết và chuyển cấp. Thư nêu mã yêu cầu, danh mục, trạng thái và thời điểm. Trao đổi và ảnh riêng tư được xem trong ticket.
- Email có bản cập nhật mới và email triển khai thành công trình bày phiên bản, Git SHA, danh sách thay đổi và liên kết quản lý hoặc lượt triển khai. Studio dùng dữ liệu mẫu tương ứng để xem trước.
- Sửa điều hướng liên kết xác minh khi khách mở lại trên cùng tab “Không đăng nhập được?” để tiếp tục đính kèm ảnh trong phiên hỗ trợ.

## 1.93.0 — Trung tâm phòng thủ

- Studio có trang 403 riêng cho yêu cầu bị cách ly. Mã yêu cầu dùng để tra sự cố trong Dashboard.
- Cấu hình thêm quota API công khai và upload File Manager. Đánh giá ngưỡng đề xuất trong khi quota hiện hành tiếp tục áp dụng, xem phiên bản từng máy và khôi phục cấu hình trước.
- Gom lỗi xác thực và API key, hiển thị cảnh báo thay đổi quyền và xử lý theo đúng đối tượng sau xác thực lại.
- Tạm dừng đăng ký công khai hoặc upload File Manager có thời hạn. Đối chiếu tỷ lệ lỗi với thời điểm triển khai và thay đổi chính sách khi có mẫu.

## 1.92.0 — Cấu hình giới hạn request

- Trung tâm phòng thủ cho phép chỉnh số request và cửa sổ thời gian cho request động, xác thực, 2FA, email xác minh, mã Telegram và Core Open API. Chính sách được áp dụng khi lưu và có nhật ký thao tác.
- Các API key đã có quota giữ số request đã đặt và dùng cửa sổ thời gian Core Open API hiện hành. Giao diện quản lý hiển thị số request cùng thời gian tương ứng.
- Phiên có vai trò Admin được miễn quota request ngoài các luồng đăng nhập, xác minh phiên quản trị và 2FA.

## 1.91.2 — Điều khiển tác vụ và xóa lịch sử

- Trung tâm tác vụ hỗ trợ dừng hoặc chạy lại qua các engine đủ điều kiện, với quyền và trạng thái được kiểm tra ở nguồn.
- Xóa từng bản ghi hoặc nhiều bản ghi khỏi Trung tâm tác vụ. Tác vụ còn chạy được dọn dữ liệu theo dõi sau khi kết thúc.

## 1.91.1 — Đối soát và điều khiển tác vụ GitHub

- Tra cứu đúng lượt GitHub đã rời danh sách gần nhất để cập nhật các tác vụ còn báo đang chạy hoặc đang chờ.
- Thêm Dừng tác vụ và Chạy lại cho workflow pull request được phép, có kiểm tra commit, số lần chạy và quyền trước khi gửi yêu cầu đến GitHub.

## 1.91.0 — Website Crawler Chromium thử nghiệm

- Bổ sung chế độ render Chromium trong Website Crawler 1.3.0 để thu SPA công khai, lazy loading và tài nguyên phát sinh cùng origin. HTTP tiếp tục là mặc định.
- ZIP Chromium có bản chụp tĩnh và manifest phạm vi thu thập. Giao diện Việt–Anh hiển thị chế độ, giai đoạn và lý do dừng.
- Bổ sung worker Chromium cách ly, cổng tải qua HTTP transport hiện có và cấu hình pilot tối đa một tác vụ.

## 1.90.3 — Bổ sung tiến trình từ các engine

- Theo dõi lượt tải tệp backup, kiểm tra và giải nén, thùng rác Local/R2/Media Studio và nhập/xuất Database.
- Theo dõi bước của Code Editor và Docker, tiến độ gốc của VPS/Fleet, bộ đếm lô email và Android Automation. Dữ liệu tác vụ cá nhân giữ quyền theo chủ tác vụ.
- Hiển thị các bước sửa chữa, theo dõi sự cố, thực thi Nginx và số tệp đã quét. Kết quả thành công dùng nhãn trạng thái và giữ số đo cuối nếu có.

## 1.90.2 — Đối soát GitHub Actions trong Trung tâm tác vụ

- Chi tiết workflow cho biết số job đã kết thúc và bước GitHub đang chạy theo đúng lần thực hiện.
- Bổ sung công cụ đối soát có chế độ xem trước cho các bản ghi GitHub từng bị đánh dấu hết lease ngoài ý muốn.

## 1.90.1 — Tiến độ Trung tâm tác vụ

- Hiển thị số byte tải lên bản sao, số tệp Storage và số dòng nhập dữ liệu đã xử lý. Các bước chưa có số đo hiển thị trạng thái hoặc giai đoạn.
- Giữ lỗi kiểm tra trước khôi phục mà không hiện 100%. Chỉ khôi phục lease hết hạn của tác vụ nội bộ, để adapter tiếp tục theo dõi GitHub Actions và các engine bên ngoài.

## 1.90.0 — Code Editor cho toàn bộ cây Git

- Đồng bộ tệp từ Git, chỉnh sửa văn bản và thay tệp nhị phân theo revision.
- Áp dụng Docker chạy kiểm thử độc lập rồi triển khai thay đổi web. Biên nhận liệt kê các tệp chờ quy trình phát hành riêng.
- Push GitHub nhận toàn bộ bản nháp, kiểm tra quyền workflow và mở PR để xác minh khi thay đổi công cụ phát hành.

## 1.89.1 — Kiểm thử bắt buộc khi Áp dụng Docker

- Cho phép áp dụng mọi tệp thuộc phạm vi phát hành của Code Editor, gồm cả mã khởi động, manifest dependency và mã của Code Editor.
- Chạy Fast CI trên đúng bản nháp và dependency tương ứng. Máy chủ chỉ bắt đầu build Docker sau khi kiểm thử đạt.

## 1.89.0 — Phân trang truy vấn Database

- Phân trang theo khóa khi sắp xếp theo ID. Con trỏ gắn với truy vấn và tài khoản, bảo toàn khóa BSON. Sắp xếp theo trường khác tiếp tục dùng phân trang theo vị trí.
- Giới hạn 2 MiB kết quả và hai truy vấn đồng thời mỗi tài khoản trên mỗi tiến trình Web. Dừng truy vấn khi trình duyệt ngắt kết nối.

## 1.88.1 — Nhật ký và tiến trình phát hành

- Hiển thị từng mục nhật ký Push GitHub, Áp dụng Docker và Deploy Production trên một dòng riêng. Khung tiến trình tự mở khi chạy và thu gọn khi kết thúc.
- Nêu tên tệp cần phát hành qua Push GitHub khi Áp dụng Docker dừng ở bước chuẩn bị.

## 1.88.0 — Tiến độ phát hành trực tiếp

- Push GitHub, Áp dụng Docker và Kiểm tra mã hiển thị phần trăm theo bước, trạng thái từng mốc và nhật ký trực tiếp của runner, kiểm tra mã, test và triển khai.
- Hệ thống → Cập nhật hiển thị tiến độ và nhật ký triển khai production, gồm các mốc build Docker và xác minh phiên bản đang chạy. Nhật ký tự cuộn khi đang ở cuối và đồng bộ lại sau khi kết nối lại.

## Trình chỉnh sửa mã nguồn

- Hộp thoại Push GitHub nhận tiêu đề và mô tả chi tiết tùy chọn cho commit, pull request và commit sau khi gộp vào main.

## 1.86.0 — Cấu hình GitHub và Trình chỉnh sửa mã nguồn — 01/12/2026

- Chuyển quản lý Repository production, hồ sơ production và GitHub App vào Hệ thống nâng cao → GitHub → Cấu hình GitHub.
- Kiểm tra repository và bản cài App trước Push GitHub. Tiếp tục lượt tạo PR dùng lại đúng nhánh và kiểm SHA. Giới hạn đồng thời và bổ sung công cụ cần cho kiểm tra mã trong runner.
- Thêm diff trước khi áp dụng hoặc push, thông tin phiên bản, lịch sử phát hành, tự lưu nháp, so sánh xung đột bản nháp và xem trước khi thay thế nhiều tệp.

## Giám sát & sự cố

- SLO & công suất cho chọn mốc lịch sử, hiện backlog webhook đỉnh và phân biệt số liệu cục bộ với số liệu của cụm. Giữ sự cố mở khi chưa đủ dữ liệu xác nhận phục hồi.
- Chẩn đoán / cảnh báo giữ kết quả từng phép đo, hiển thị ngưỡng và trạng thái dù một nguồn gặp lỗi.
- Truy vết & hiệu năng tính p95 từ tất cả yêu cầu API hoàn tất trên máy đang phục vụ, lọc span theo dịch vụ hoặc lỗi và phân biệt các trạng thái tra cứu Tempo.
- Thêm biểu đồ đỉnh công suất và tốc độ tiêu hao ngân sách lỗi trong 15 phút, 1 giờ và 6 giờ. Hiển thị độ phủ và giữ khoảng trống khi thiếu số đo.
- Lịch sử chẩn đoán giữ 30 ngày trong MongoDB, ghi máy chủ và nguồn chạy. Cảnh báo cùng mã dùng chung cửa sổ 5 phút, kèm liên kết đến sự cố khi có quyền.
- Mở truy vết từ Nhật ký hệ thống hoặc Giám sát API. Từ màn truy vết có thể mở lại các bản ghi khớp Trace ID.

## 1.85.1 — Email, tác vụ và danh sách người dùng — 01/12/2026

- Chi tiết Email đã gửi mở trong hộp thoại. Hàng đợi tìm theo tiêu đề, mã hàng đợi hoặc người nhận của thư đơn.
- Trung tâm tác vụ hiển thị danh sách Đang chạy và phân biệt màu tiến độ theo trạng thái. Nhật ký bổ sung lưu các mốc vòng đời khi máy chủ đã cấu hình nơi lưu và khóa ký.
- Bảng Người dùng trình bày thông tin tài khoản gọn hơn và gom các lệnh theo dòng vào menu Thao tác.

## [1.85.0] - 2026-12-01

### Added
- Quản lý GitHub App qua Dashboard với bản nháp, kiểm tra App/installation/quyền, áp dụng bộ credential theo revision và khôi phục cấu hình trước; tự khởi tạo vault được bảo vệ.
- Tái sử dụng hồ sơ production khi cấu hình không đổi; kiểm tra kết nối theo operation ID và credential digest; xem trước và dọn nhóm public cũ có bảo vệ active, rollback và tác vụ đang chạy.
- Timer host đối soát hồ sơ mỗi giờ và sau reboot, có biên nhận xóa từng secret để tiếp tục sau lỗi giữa chừng.

### Fixed
- Code Editor Push/PR hỗ trợ repository public đã được chấp thuận và private, xác minh đúng bot của App, giữ nguyên nhân lỗi GitHub và không làm mất bản nháp.
- Gate CI và phát hành đối chiếu danh tính App đã xác minh qua biến repository; đổi App bị khóa chờ đối soát nếu mất phản hồi, tiếp tục cùng mã tác vụ trước khi chuyển credential.
- Giao diện nghiệm thu connection check nhận đúng bước verify-isolated của repository public.

## 1.84.0 — Nhật ký quản trị và hệ thống giai đoạn 2

- Chi tiết audit liên kết Khôi phục, Deploy thủ công và Rollback với trạng thái và bằng chứng trong Trung tâm tác vụ.
- Nhật ký hệ thống lọc theo node/dịch vụ/SHA, gộp lỗi lặp, so sánh hai cửa sổ và báo tình trạng lưu.
- Xem lịch sử theo tài nguyên, cấu hình cảnh báo quản trị và giữ chứng cứ tại Sự cố. Retention hiển thị số bản ghi được giữ.

## 1.83.0 — Nhật ký quản trị và hệ thống — 01/12/2026

- Nhật ký hệ thống có phân trang phía máy chủ, tìm kiếm và lọc theo mã yêu cầu hoặc mã truy vết. Mốc trên bảng và bộ lọc theo múi giờ trình duyệt.
- Hai nhật ký tải chi tiết khi mở, liên kết theo mã yêu cầu và báo dữ liệu mới trong lúc người quản trị đọc. Nhật ký quản trị tìm thêm theo IP, email và tên đăng nhập đã lưu, che giá trị nhạy cảm trong diff cũ.

## Core ISMD5 — hoàn tác, tệp và Studio

- Hoàn tác từ Quản lý cập nhật ghi nhận bản đang chạy và chỉ báo thành công khi runtime khớp SHA được yêu cầu.
- Nhập CSV cờ tính năng có xem trước, lỗi theo dòng và xác nhận. Xuất JSON chọn các bản ghi khớp tìm kiếm trên bảng cờ.
- Studio tách quyền xem trước, soạn và xuất bản. Xem trước trang pháp lý dùng mẫu công khai theo ngôn ngữ đã chọn. Email dùng cùng ngôn ngữ cho tiêu đề, nội dung và nút hành động. Cài đặt Website có email liên hệ công khai ở chân trang.

## Core ISMD5 — kết quả tác vụ

- Hộp thông báo có bộ lọc chưa đọc. Trung tâm tác vụ có tùy chọn gửi kết quả khôi phục và triển khai thủ công trong ứng dụng cho người yêu cầu còn quyền xem.
- Hộp thông báo gộp lượt quét lại theo mã tác vụ và kết quả. Liên kết mở thẳng hồ sơ trên Trung tâm tác vụ.

## 1.82.0 — Tóm tắt thay đổi bản cập nhật — 01/12/2026

- Quản lý cập nhật hiển thị tóm tắt thay đổi giữa SHA đang chạy và SHA bản mới. Ưu tiên ghi chú được thêm trong CHANGELOG.md, dùng tiêu đề commit khi chưa có ghi chú riêng.
- Mỗi bản trong Phiên bản gần đây có Xem thay đổi so với commit cha trên main. Hiển thị mã commit bên cạnh số phiên bản để phân biệt các bản cùng số.
- Email phát hiện cập nhật và triển khai thành công có tóm tắt theo đúng bản trước/bản mới. Khi không đọc được ghi chú, email báo rõ và vẫn thông báo kết quả triển khai.
- Tăng phiên bản core từ 1.81.1 lên 1.82.0 cho đợt nâng cấp này; các lần merge trước đã giữ nguyên số phiên bản trong package.json.

## Tài khoản, API key và Hướng dẫn Open API — 2026-12-01

- Thêm Đăng xuất tất cả phiên, bao gồm phiên đang dùng; ghi đăng nhập/đăng xuất, cập nhật hồ sơ/ảnh và vòng đời API key vào lịch sử cá nhân theo quyền chủ tài khoản.
- Nâng cấp API key và tích hợp: sửa tên/quyền/hạn dùng, thống kê, trạng thái hết hạn, ẩn giá trị bí mật và liên kết hướng dẫn Việt/Anh.
- Admin đổi email của bản thân hoặc người dùng khác mà không gửi thư xác minh; đánh dấu đã xác minh ngay, thu hồi token cũ và các phiên khác, ghi audit cùng giao dịch.
- Thêm `/open-api` với ví dụ cURL/Node.js, endpoint, tham số, schema, lỗi và giới hạn từ đặc tả dùng chung. Giữ `/api/core/openapi.json` cho công cụ nhập OpenAPI.

## Xác thực lại khi liên kết tài khoản — 01/12/2026

- Mở hộp xác thực ngay tại Hồ sơ → Bảo mật trước khi liên kết hoặc hủy liên kết Google, Facebook và Telegram nếu lần xác thực gần nhất đã quá 5 phút. Xác thực thành công tiếp tục đúng thao tác đã chọn.
- Nhập mật khẩu hiện tại và mã 2FA/mã khôi phục khi tài khoản yêu cầu; hỗ trợ hiện/ẩn mật khẩu và sửa lỗi ngay trong hộp thoại. Tài khoản chưa đặt mật khẩu có lựa chọn rõ ràng để đăng xuất rồi đăng nhập lại.
- Hủy, Escape hoặc rời trang dừng thao tác chờ xác thực. Khóa nút trong lúc xử lý và chặn phản hồi muộn điều hướng sang nhà cung cấp. Phiên bị thu hồi/hết hạn giữa lúc kiểm mật khẩu không được báo xác thực thành công.

## CAPTCHA khi đăng nhập và khôi phục tài khoản

- Khôi phục CAPTCHA sau lỗi tải hoặc xác minh ngay trong biểu mẫu. reCAPTCHA v3 hiện trạng thái xác minh và tạo token mới mỗi lần gửi. Trình duyệt thử tên miền reCAPTCHA dự phòng khi không tải được từ Google.
- Xác minh CAPTCHA khi gửi liên kết đặt lại mật khẩu hoặc liên kết hỗ trợ Không thể đăng nhập, theo nhà cung cấp đang bật trong cấu hình. Android native dùng luồng xác minh qua trình duyệt hiện có cho yêu cầu quên mật khẩu.

## Core ISMD5 — phiên đăng nhập và phục hồi

- Hồ sơ → Bảo mật hiển thị lần hoạt động gần nhất của mỗi phiên. Danh sách cập nhật khi đăng nhập hoặc thu hồi phiên trên thiết bị khác.
- Lịch sử bảo mật lưu mã yêu cầu để đối chiếu với nhật ký vận hành.
- Khi mất phản hồi lúc gửi yêu cầu khôi phục, gửi lại cùng lượt đã xem trước sẽ trả về tác vụ hiện có. Nhật ký quản trị liên kết yêu cầu với mã tác vụ.

## Core ISMD5 — xem trước Cờ tính năng

- Xem phạm vi triển khai trước khi lưu. Phiên bản đã cũ hoặc khóa đã tồn tại báo xung đột để anh mở bản mới và đối chiếu lại.
- Nhật ký thao tác lưu cấu hình trước và sau khi áp dụng.

## Core ISMD5 — việc cần xử lý

- Tổng quan dẫn tới bản sao cục bộ mới nhất cần biên nhận xác minh và hiển thị đúng trạng thái lượt triển khai cần xử lý.

## Phạm vi kiểm thử GitHub Actions

- Test Android chuyển sang chạy thủ công. Fast CI, Quangpro và Full CI vẫn kiểm tra web, backend và giao diện di động. PR sửa mã APK Agent tiếp tục kiểm tra build và lint.
- Bỏ chạy Assistant trên PR chỉ sửa các pipeline độc lập. Nginx bỏ qua PR chỉ sửa một số nhóm bản dịch độc lập, như nội dung Trung tâm sự cố. Thay đổi riêng phần sự cố dùng unit test liên quan trong Fast CI.

## DataTables — 2026-11-30

- Website → Cài đặt bảng dữ liệu hỗ trợ thêm bảng ở các màn vận hành, Database, phân quyền, Android và tài khoản. Người xem có thể tìm trong phạm vi được cấp quyền và chuyển thẳng đến trang cần xem ở bảng hỗ trợ phân trang.
- Các bảng thống kê tìm trong báo cáo hiện tại. Sao lưu offsite dùng tiếp các lô do đích lưu trữ cung cấp.
- Bảng người nhận email và Thùng rác lưu lựa chọn theo bản ghi khi chuyển trang. Lịch sử đăng nhập và tùy chọn thông báo dùng cấu hình bảng riêng của khu vực tài khoản.

- Thêm phân trang và tìm kiếm cho nhiều bảng Fleet, Load Balancer, Quản lý, Sửa chữa, Phòng thủ, API Monitor, Database Health, Browser Storage, lưu trữ, Android Automation và phạm vi tệp Update Management.
- Các bảng chi tiết kiểm toán, bản xem trước nhập dữ liệu và báo cáo tương thích Addon dùng cấu hình riêng. Banking, Telegram, Food Order, QR Studio, OSINT và bộ Domain Network có bản package mới hỗ trợ DataTables.
- Luồng API Monitor trực tiếp giữ tối đa 60 sự kiện trong bộ nhớ của màn hình. Bộ lọc và số trang áp dụng trong phạm vi này.

## Repository Production Private và Public

- Cập nhật Dashboard để xác minh nguồn Private hoặc nguồn Public đã duyệt theo ID và nhánh main.
- Hồ sơ Public mới dùng khóa SSH riêng trong GitHub environment giới hạn cho main đã bảo vệ. Luồng AWS tiếp tục yêu cầu CI, Lab, Fleet và xác minh SHA.

## Phát hành từ repository GitHub Public

- Luồng AWS source chỉ chấp nhận Public cho `ismd5-2/myapp` với ID repository và ID chủ sở hữu đã duyệt. Bước trên máy chủ đối chiếu đúng SHA của main, CI và lần chạy Deploy đã qua cổng xác minh.

## Sửa chữa trong Admin Dashboard

- Làm mới trạng thái lệnh trên máy chủ đích bằng ID đã nhận. Khi đổi máy, chờ chẩn đoán mới trước khi xem trước phương án.
- Yêu cầu xác nhận khi gửi lệnh sửa từ xa và kiểm tra trạng thái tài khoản trước khi chạy. Báo xung đột nếu chỉ mục trong MongoDB có TTL ngoài khai báo schema.

## Sự cố trong Admin Dashboard

- Danh sách và phần chi tiết hiển thị tên sự cố bằng tiếng Việt hoặc tiếng Anh. Khi nhật ký có dữ liệu, quản trị viên có thể xem lý do từ chối, đường dẫn, nguồn tác vụ lỗi hoặc thời gian phản hồi và ngưỡng cảnh báo API.

## Giao diện Documents trong Quản lý Database

- Chọn bản ghi để cuộn đến nội dung xem trước. Thêm, sửa và xem bản ghi đã xóa gần đây dùng hộp thoại. Form thêm và sửa hỗ trợ trường theo kiểu dữ liệu và chế độ JSON.

## Truy vấn và chỉ mục Database — 2026-11-29

- Thêm nhóm điều kiện AND/OR, Long, Decimal128 và bộ lọc null hoặc thiếu trường. Có thể chọn trường trả về và sắp xếp nhiều trường. Query Advisor phân tích trực tiếp truy vấn đang soạn.
- Xem trước chỉ mục 1–3 trường theo đúng thứ tự và chiều, đối chiếu khóa và phần đầu của chỉ mục hiện có. Hiện dung lượng chỉ mục khi MongoDB cung cấp số liệu.

## Quản lý Database và chỉ mục — 2026-11-29

- Giữ nguyên kiểu BSON khi xuất dữ liệu và tạo collection rỗng đã chọn khi nhập. Bản xem trước ghi rõ số trùng `_id`.
- Dọn collection kiểm lại bản đã sao lưu trước khi xóa. Khôi phục có phê duyệt ghi dữ liệu, nhật ký và kết quả trong cùng transaction.
- Query Advisor mô phỏng đúng truy vấn trang đầu và hiển thị mốc bắt đầu đo chỉ mục. Các màn hình dùng tên chức năng.

## Trạng thái triển khai Production — 2026-11-29

- Lịch sử hiển thị nhãn xanh khi bản triển khai đã được xác minh. Lỗi có tên bước, giải thích tiếng Việt hoặc tiếng Anh và liên kết đến lượt chạy GitHub Actions.

## Trang lỗi HTTP khi gián đoạn — 2026-11-29

- Fleet dùng trang 502, 503 và 504 đã xuất bản trong Admin cho phản hồi HTML do proxy tạo. API giữ mã HTTP và trả JSON.
- Khi proxy khởi động, Fleet tạo và kiểm tra cấu hình Nginx từ trạng thái hiện tại. Proxy dùng mẫu có sẵn trong bản phát hành nếu file đã xuất bản chưa có.

## Phạm vi cập nhật Production — 2026-11-28

- Quản lý cập nhật phân biệt SHA GitHub, SHA runtime đã xác minh và SHA đã đánh giá. Thay đổi chỉ phục vụ kiểm thử hoặc tài liệu được xác nhận có thể giữ nguyên runtime.
- Deploy thủ công và tự động dùng cùng bộ phân tích phạm vi từ baseline runtime. Lịch sử và Trung tâm tác vụ hiển thị no-op, chờ xác minh, rollback và lỗi riêng.

## Email thông báo cập nhật — 2026-11-28

- Dùng cấu hình email ở mục Sự cố để thông báo cho Admin khi phát hiện bản cập nhật mới và khi GitHub cùng máy chủ xác nhận deploy thành công. Thư được đưa vào hàng đợi SMTP và chống trùng qua lần khởi động lại.

## Update Management V2 — 2026-11-28

- Phát hiện repository đổi tên qua ID GitHub và hiển thị riêng cấu hình đang dùng cùng ứng viên đang xác minh.
- Theo dõi lần chạy hiện tại, thử lại và hủy ứng viên có xác nhận. Lượt đọc thiết lập độc lập với lịch sử triển khai và có thể tiếp tục sau mất kết nối.
- Đối soát dispatch chưa rõ kết quả và activation chưa lưu trên VPS. Lưu tiến trình thiết lập và thông tin kiểm toán đã lọc.

## Khôi phục và đối soát tác vụ — 2026-11-28

- Hiển thị các pha khôi phục và rollback trong một tác vụ của host. Đối soát tiếp các bản ghi hợp lệ khi một bản ghi nguồn bị lỗi và hiển thị trạng thái của lượt quét.
- Hiển thị báo cáo của host về image, migration và dung lượng trước khi gửi yêu cầu. Admin xác nhận checklist sau khi các nguồn bắt buộc hoàn tất lượt đối soát sạch. Thao tác xác nhận được ghi audit.
- Thêm lệnh diễn tập khôi phục từ Cloudflare R2 vào MongoDB trống. Biên nhận ghi RPO và thời gian khôi phục dữ liệu cùng tệp.

## Khôi phục bản sao lưu — 2026-11-25

- Đồng bộ bộ điều phối từ đúng Git SHA đã qua gate sau deploy và thử lại khi phiên bản đã chạy; tự sửa cấu hình image công cụ trước bước kiểm tra.
- Khi image của bản từng triển khai đã bị dọn, chỉ dựng lại Git source đã qua CI sau khi đối chiếu backup có chữ ký và inventory; không chạy mã hoặc Dockerfile từ archive tải lên.
- Giữ ràng buộc preview, kiểm tra dữ liệu và khóa dùng chung; không tái tạo MongoDB, Redis hoặc volume.
- Giữ lịch sử/cài đặt Task Center đang chạy khi khôi phục Database; bản cũ vẫn kiểm tra được nhưng không nhập các collection này. Bản ghi được đánh dấu dữ liệu cũ, cảnh báo kiểm tra tồn tại qua rollback, và bản cài mới không nhận lịch sử từ bundle. Đối chiếu công việc native và tác động bên ngoài; bảo trì không đảm bảo dừng worker.
- Đối soát Task Center đăng ký với hàng rào backup; coordinator từ chối image ứng dụng không hỗ trợ chính sách khôi phục hiện tại trước cutover.
- Rollback chỉ phục hồi thành phần Database/tệp đã chọn; không ghi đè thành phần ngoài phạm vi.
- Sao chép và kiểm tra checkpoint riêng chỉ đọc trước khi ghi; giữ hàng rào triển khai và hỗ trợ cứu hộ có kiểm tra sau gián đoạn.
- Preview hiển thị thành phần và ước tính dung lượng, nhưng không xác nhận dung lượng host/Docker. Chuẩn bị từ nguồn không tự phê duyệt khôi phục.
- Chuẩn hóa archive GitHub cho đúng bản đang chạy, đối chiếu nội dung và quyền thực thi với image, giới hạn dung lượng và giữ nguyên gate Git/CI/image độc lập; checksum hoặc PAX không chứng minh provenance.
- Chuẩn bị nguồn qua HTTP không tự chờ request của mình; nhập source-format dùng một backup lease thay vì khóa lồng nhau và vẫn yêu cầu kiểm tra, preview và xác nhận riêng.
- Công bố backup nguyên tử, trả ID khi kết quả chưa chắc chắn và đối chiếu retry với bản đã có; worker mất lease không được ghi đè trạng thái mới.

## Push GitHub trong Trình chỉnh sửa mã nguồn — 2026-11-24

- Dùng GitHub App của repository production để đẩy nhánh, tạo pull request, theo dõi CI, merge và xác minh triển khai.
- Báo lỗi cài đặt hoặc quyền GitHub App trước khi chạy kiểm thử bản nháp và đẩy nhánh.

## Admin Dashboard — quy trình vận hành — 2026-11-23

- Tạm im email nhóm có thời hạn, đối chiếu tái phát, lọc và lưu góc làm việc, xem và lưu nhật ký tạm dừng theo quy tắc và máy.
- Xem và lưu SEO hàng loạt vào bản nháp, kiểm tra sau deploy và đọc Search Console.
- Hồ sơ phát hành, dịch vụ tích hợp, tài khoản và quyền hiệu lực, lịch sử cấu hình đã che giá trị bí mật, kiểm tra rollout và đối soát đơn với ví và quyền.

## Incident assignment and deadlines — 2026-11-23

- Assign individual incidents to eligible staff, set deadlines and filter for assigned, unassigned or overdue work. Assignment changes appear in the incident timeline and audit log.

## Admin Dashboard — Sự cố, Tác vụ lỗi và kiểm tra SEO — 2026-11-23

- Preview and group matching incident records, split approved groups, and update selected incident records with a server-side review receipt.
- Remove and restore individual failed jobs while retaining history and deduplication.
- Audit published public pages and redirects in batches with links to the SEO draft.

## Trình chỉnh sửa mã nguồn và phát hành cục bộ — 2026-11-23

- Tìm file theo tên/đường dẫn, lưu toàn bộ tab, so sánh bản chưa lưu và duyệt danh sách file trước khi áp dụng Docker.
- Cung cấp lệnh build, kiểm tra, ký và nhập image cục bộ cùng lệnh xem trạng thái, readiness và nhật ký Docker qua SSH.
- Ghim digest image nền Node.js và phục hồi đúng trạng thái lượt tự sửa lỗi bị gián đoạn.
- Thêm module addon mẫu với công cụ đóng gói dùng trình kiểm tra hiện có.

## 2026-11-22

- Add an Advanced System GitHub view for the connected repository, source editor, Update Management and Deploy Production.
- Add GitHub Center branch creation from an exact commit, draft pull requests, issue replies and state changes, and Actions job inspection. Allow authorized rerun/cancel for selected pull-request workflows.
- Add branch, tag and SHA comparisons, pull request file diffs, workflow and tag lists, and a filter for loaded GitHub items.
- Verify signed GitHub deliveries, deduplicate them, and expose the webhook configuration and delivery history within GitHub Center.
- Add the source editor Apply operation with an explicit test choice, a local Docker release identity and rollback-aware diagnostics. Publish source through Push GitHub.
- Fix Apply and Check so saved batches reach the release host and the source editor displays Docker errors and paginated build logs.
- Fix direct source releases launched over SSH so local capacity and rollout helpers receive the correct commands. Report safe capacity failure details in the release log.
- Let the single production primary finalize a verified local editor image using its deployment journal. Keep GitHub CI evidence for Fleet releases and GitHub deployments.

## Metronic font loading — 2026-11-21

- Serve Inter from the same origin as the shared shell. Variable font subsets retain Vietnamese and load as needed with text visible while fonts arrive.

## Metronic P1 User, PWA and Shop — 2026-11-21

- Profile displays email verification under the account name. Login, registration and password recovery use labeled fields and inline validation.
- Wallet distinguishes loading, current and last-read balances. A deposit opened from Shop can return directly to the cart.
- Shop searches the full eligible catalog by name, SKU and description, filters by product type, and links directly to product details and order receipts. The cart reviews server quote changes, offers a return path after funding and retains uncertain payments for idempotent retry.
- Support keeps the compose action above the mobile keyboard. The mobile tab bar yields to active dialogs, drawers and the composer action.

## Metronic P1 user entry — 2026-11-21

- Put Shop, Orders and Addons on the signed-in homepage and first on `/app`. The homepage also opens `/app` directly, and `/app` links to Wallet.
- Expose the exact unread count to screen readers from both notification buttons.
- Use the same mobile navigation height and device safe area for the footer and cookie banner.

## Editable production repository after GitHub transfer — 2026-11-21

Update management accepts an edited repository name after GitHub confirms the
same private repository ID and main branch. Deployment gates and Full CI use the
verified repository identity across the transfer to `issha4/myapp`.

## Source release repository transfer — 2026-11-21

Bind source delivery and Update Management to `issha4/myapp` with repository ID
`1414460988`. The AWS source pipeline migrates the previous SSH origin with the
existing alias. Recovery continues to recognize source images from earlier owners.

## Admin Metronic P0 — 2026-11-21

- Add a desktop Admin sidebar, searchable feature navigation and breadcrumbs with the existing grants and deep links.
- Put system health, active incidents, failed jobs, deployment and backup evidence at the top of Overview. Link incident and job counts to their filtered lists.
- Keep Incident Center filters when inspecting details. Configuration Center retains staged edits on a revision conflict and allows an administrator to compare current values with their draft.
- Serve the Commerce management controller from the verified Admin asset route. The customer shop loads its own controller and translations.
- Add a scrollable, grant-filtered Admin drawer for mobile. Add user profile tabs, verification labels, and persistent role and status filters.
- Add severity, HTTP status and time filters to System Logs, and show log and backup details in dialogs. Retain the selected production deployment on reload and show per-run steps and timing from GitHub.
- List Admin products by name, SKU, type, price and status. Group product fields, keep form entries during revision review, and include entitlement status and impact in order and refund screens.

## Frontend translations — 2026-11-20

Serve browser translation dictionaries separately from HTML documents and
AJAX fragments. Revalidate the session and addon access when serving scoped
translations, and keep the active dictionary in memory.

## Admin browser assets and page shell — 2026-11-20

Serve Dashboard browser code through the existing Admin session and device
trust checks. The device verification screen can load before the trusted
Dashboard entry. Public pages load only shared browser code.

Move JavaScript-disabled styles and page-loader behavior into static assets.
Use the same cookie consent assets in the main shell and standalone pages.

## Update management production workflow — 2026-11-20

Accept GitHub App installation tokens in the current stateless format during
production repository setup, preserving the token as received for GitHub API requests.

Track dashboard and automatic Deploy Production on the same workflow, with
run and attempt IDs, VPS milestones and scoped errors. Track Full CI and Release
Evidence from the same Admin panel. A GitHub App can stage and verify new
production credentials without replacing the active set before activation.
See the Update management instructions in [DEPLOYMENT.md](DEPLOYMENT.md).

## Maintenance redesign & deep Auth templates — 2026-11-16

Redesign maintenance with an isolated responsive Metronic/SVG composition, manual retry and light/dark tokens. Add per-page HTML/CSS/JS template editors to Auth & maintenance Studio, server-side layout.code enforcement, native content/form slots, syntax validation and opaque scripted previews with no form/API/provider access. Draft/publication/history remain intact. See [usage and recovery](docs/AUTH_SYSTEM_STUDIO.md). Final exact-head CI and runtime release evidence belong to the release PR; no Full CI dispatched.

## Auth & maintenance Studio — 2026-11-16

Implementation adds safe localized per-page introductions, accent and Auth layout settings to the existing draft/preview/publication lifecycle. HTTP error pages reuse their existing manager inside Studio, retaining separate ACL/publication/Nginx sync. Shared Metronic Auth/verification/CAPTCHA/maintenance styling preserves forms and protected-shell isolation. See [usage and recovery](docs/AUTH_SYSTEM_STUDIO.md). Exact-head CI and deployed runtime evidence remain required before claiming released; no Full CI dispatched for this task.

## Unreleased — management automation, 2026-11-15

## Full CI browser synchronization — 2026-11-16

Full CI `43752557827` on `384b60d` completed with unit 1662, e2e 2 and integration 131 PASS (56 fixture-gated SKIP), but two browser failures (122 PASS, 2 FAIL, 33 SKIP). Production browser smoke was skipped. Keep this run recorded as failed.

The Outbox/Audit regression now navigates directly through the existing System sidebar instead of starting a redundant parent AJAX navigation that can detach the Audit link. The release matrix waits for the Admin view and responsive layout/fonts to settle, retains the one-pixel overflow assertion and reports offending element geometry on failure. Both existing browser tests now run in required UI9 with matching path registration. Exact-head CI, deployed-main Full CI, production browser smoke and release evidence remain separate verification gates; no fixture SKIPs or runtime permissions were added.

- Fence automatic recovery by node/process/run token and verify the final health sample before incident closure.
- Persist event delivery obligations atomically, deduplicate dispatched jobs, and retain uncertain action receipts.
- Add opt-in independent workers, heartbeat-based server status and a scoped Admin automation dashboard.
- Add overdue-backup verification, process-local Redis recovery and diagnostic-only Fleet release rules; defaults remain off.
- See docs/ISMD5_MANAGEMENT_AUTOMATION.md for role configuration, mixed-version pause/drain and validation. Release evidence is tracked on the implementation PR.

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
Exact-head CI and deployed acceptance are recorded separately by the PR/pipeline.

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
Local, exact-head CI and deployed runtime evidence remain separate gates.

## Configuration Center mobile layout — 1.80.1, 2026-11-14

Keep readable table columns with horizontal scrolling and bounded middle-truncated
value previews; full values remain available in an accessible modal. Edit/create
uses the existing Bootstrap record modal. Deletion uses SweetAlert confirmation
before staging and retains preview/apply, grants, recent-auth and atomic CAS.
Place pending changes above the final table section. History opens on demand in
a modal, retains cursor pagination, and cancels/unmounts on close or navigation.
Vietnamese/English and light/dark 320/390/1280 acceptance accompanies this change.
Final exact-head CI, lab and production identity are separate release gates.
CI admission now distinguishes single-segment GitHub path globs from conservative
browser cost checks so nested Admin files do not wait for untriggered workflows.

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
See [Nginx Manager](docs/NGINX_MANAGER.md). Local acceptance and exact-head CI/runtime evidence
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
See [Repair Center](docs/REPAIR_TOOLS.md). Local and exact-head release evidence are recorded
in this entry and the release PR after checks complete. No Full CI requested.

Local acceptance: Fast CI 1,634/1,634 PASS, no failures/skips. Repair HTTP/Mongo
and Chromium suite 14/14 PASS, including the full vi/en × light/dark ×
320/390/1280 matrix, actual Config/index/auth mutations on disposable data,
CSRF/reader grants, duplicate admission, fixed scope, partial/unknown outcomes,
shared-lock conflicts, history, cancellation and navigation cleanup. Related
Incident/Module Auto-Recovery real-Mongo regressions 2/2 PASS. Static,
format, Admin guide and diff checks PASS. Exact-head GitHub/lab/production
identity evidence is verified separately in the release PR.


## Cleanup/Cron final review — 1.75.1, 2026-11-12

Require persisted audit before new background work and policy changes. Bound Cron
history by configurable age, count and byte budgets. Correct browser fixture
asset origins without changing CSP, move legacy UI assertions to the new
navigation, and await complete Incident Center recurrence transitions.
Fast CI 1,634/1,634, real Mongo, exact-CI browser and full UI6 route matrix PASS.
Final GitHub/production release evidence is verified separately. No Full CI.

## Cleanup and Cron management — 1.75.0, 2026-11-12

Move automatic cleanup into System → Tasks & schedules and reuse the existing
retention policy registry. Add fixed-cutoff actor/revision-bound previews,
background cleanup, bounded shared predicates, per-group/backup leases and
persisted per-group results. Protect active tasks and webhook-pending events.
Cron adds filters, missed-run policy, background run identities, linked task
progress, archive/restore with preserved history, atomic edits and permission-scoped
realtime. Manual runs preserve automatic schedules; unknown interrupted effects
are never blindly replayed. Existing policy/schedule state is retained.
See [Data Retention and Cron](docs/DATA_RETENTION.md).

## Backup Dropzone upload and resume repair — 1.74.1, 2026-11-12

Fix rejection of legitimate addon-data/backups in exported runtime archives. Keep
source/archive path and secret checks. Use the shared DropzoneJS picker with actual
received %/MiB, separate hashing progress, pause/resume and bounded chunk retries
that reconcile lost acknowledgements. Preserve sessions on status errors and display
validation failures instead of a generic restart instruction. Update vi/en Admin help.

## Backup host filesystem confinement — 2026-11-12

Recovery queue/mirror/archive I/O now runs chrooted to the named backup volume after
dropping host privileges and closing unrelated file descriptors. No-follow directory
descriptors prevent symlink traversal; root source capture remains in private journals.
The inspected signed request envelope is frozen directly for rollback. Six adversarial
filesystem cases plus seven transaction/result/approval cases pass as root on isolated
hosts; unprivileged CI explicitly skips the six chroot integration cases. Production
service activation requires the corrected coordinator after the normal release gates.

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
See [operations and rescue](docs/BACKUP_RECOVERY.md). Related/Fast CI, real Mongo7,
HTTP/browser and real Docker recovery/rollback evidence must pass before merge;
GitHub exact-head CI and production runtime/host-service evidence are separate
release gates. No destructive production recovery or Full CI is dispatched.

## Incident Center startup compatibility — 2026-11-12

Review the exact original SHA-256 of the additive incident index migration using
its existing checksum-pinned compatibility mechanism. Preserve the original
migration file, applied checksums, migration leases and strict rollback gate.
The missing compatibility classification caused startup to fail with
`migration_maintenance_required`; the AWS release controller restored the prior
source and images. A real production-mode server/Mongo regression now exercises
startup, automatic index migration, preserved incident data and HTTP readiness.
GitHub/lab and production rollout outcomes are verified separately.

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
Local and GitHub/lab/production outcomes must be verified separately.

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
run. [Operations](docs/GITHUB_OWNER_TRANSFER.md).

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
stopped at its Fleet gate without bypass. [Measured evidence](standalone-installer/LAB_ACCEPTANCE_2026-11-10.md).

## 1.73.0 — Trợ lý AI: hoàn thiện bốn đợt, 2026-11-10

AWS source releases now use the audited active Compose contract: only App/Manager images change, with verified backups, durable recovery and migration-aware rollback. Preserve database containers, volumes, env, mounts and MongoDB limits; require existing CI/Fleet/provider gates. [Runbook](docs/AWS_SOURCE_RELEASE.md).

CI dùng Ubuntu 24.04. Bổ sung pin AWS/SSH và preflight Compose chỉ đọc; phát hành vẫn phải qua các gate di chuyển tại issue #356, giữ Fleet đang tạm dừng.

Thêm chẩn đoán không key, tìm tài liệu có nguồn, so sánh snapshot và hồ sơ sự cố; sáu quy trình hướng dẫn và báo cáo vận hành. Hồ sơ kết nối hỗ trợ endpoint/model tùy chỉnh qua Responses, Chat Completions, Anthropic, Gemini và Ollama; chat/chọn file/sinh patch dùng chung adapter. Thêm kiểm tra khả năng, streaming/Dừng, chọn dữ kiện, mẫu câu hỏi, ngân sách và thống kê. Giao diện sáu tab Metronic, vi/en, sáng/tối. Giữ key legacy, tách key từng đích, khóa revision và ngữ cảnh hội thoại; không tự gửi lại hoặc đổi provider. [Hướng dẫn](docs/ADMIN_AI_ASSISTANT_V2.md).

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
[private release guide](standalone-installer/GITHUB_PRIVATE_RELEASE.md).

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

[Recovery and terminal instructions](standalone-installer/RECOVERY.md).

## 1.72.0 — selective database import/export, 2026-11-06

- Admin Database Explorer: export/import JSON for all or selected collections,
  with independent field selection, BSON type preservation, preview and confirmation.
- Insert-only imports are atomic, audited and safe to retry with the same preview;
  duplicate keys abort the import. Existing data and managed backups are preserved.
- vi/en controls and contextual help; explicit data-only scope and transfer limits.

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

[Measured delivery](standalone-installer/LAB_ACCEPTANCE_2026-11-05.md) · [Install guide](standalone-installer/ONLINE_INSTALL.md) · [GitHub setup](standalone-installer/GITHUB_PRIVATE_RELEASE.md).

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

## 2026-11-05 — standalone long-domain Nginx setup

Support valid long hostnames on clean system Nginx by sizing an unconfigured
server-name hash in the owned site. Preserve explicit system/aaPanel tuning,
retain the setting through HTTP/TLS, and validate with actual Nginx compilation.

## 2026-11-05 — standalone SELinux native compiler contract

Fix the AlmaLinux HTTPS policy build: output basenames now match the declared
SELinux module. Add real compilation on the isolated CI runner and regression
checks for the scoped port rule and compile-failure refusal before policy load.

## 2026-11-05 — standalone RPM package epochs

Fix AlmaLinux first-install Docker package pins: CE and CLI retain their own
metadata epochs while requiring the same release. Both pins are covered by the
approval digest; missing/mismatched CLI fails before repository writes. Runtime
readiness/migrations and existing-host ownership guards remain mandatory.

## Standalone RPM zstd repository metadata — 2026-11-05

- Support the official Docker RPM repository's `primary.xml.zst` metadata as well as legacy gzip. Decode through the signed OS system libzstd with fixed input/output bounds, and verify the primary metadata SHA-256/SHA-512 from `repomd.xml` before decoding.
- Keep exact official repository paths, Docker signing-key fingerprint checks, stable x86_64 version selection, SELinux Enforcing, readiness and migration gates. No Python codec or native library is downloaded from the installer channel.
- Add real gzip/zstd fixtures for checksum tampering, truncated/oversized frames, hostile paths, wrong architectures and untrusted system libraries. A read-only AlmaLinux 9 probe decoded the actual 47,693-byte official zstd file to 1,198,656 bytes while Enforcing remained enabled.

## Standalone generated-Compose and readiness acceptance — 2026-11-05

- Validate real generated MongoDB/Redis command arrays as well as legacy command strings, with their exact expected secret paths. Malformed commands, unrelated secrets and lookalike paths remain blocked.
- Require the shared exact-SHA readiness contract on local HTTP and public HTTPS acceptance, including compatible migrations and MongoDB/Node/addon/realtime state. HTTP 200, redirects or another release cannot substitute for readiness.
- Add real-generator and loopback HTTP regressions after signed Ubuntu 24.04 cold installation exposed a stale string-only acceptance assumption. Keep secrets and raw response bodies out of failures.

## Standalone Docker digest acceptance — 2026-11-04

- Accept Docker's familiar `mongo@sha256:…` and `redis@sha256:…` repository names as equivalent to their official Docker Hub references. Real Docker inspection reproduced these names during signed-candidate cold-install testing.
- Keep the complete digest and repository/registry identity checks. Reject different registries, namespaces, images, digests and mutable tags; app and mirror references remain exact.

## 1.71.0 — Đăng ký thành viên và đồng ý dữ liệu cá nhân — 2026-11-04

- Add the Website settings switch for new member registrations, enabled by default. Server checks reject new email/Google/Facebook accounts when closed, including forms and OAuth flows started earlier; existing members can still sign in and link identities.
- Require an initially unchecked personal-data consent checkbox for web registration and bind social-registration consent to its one-time OAuth flow. Store the server timestamp, statement version and registration source in the new account; never backfill consent for existing accounts.
- Keep Vietnamese/English, Metronic light/dark/mobile layouts, existing permissions/CSRF, CAPTCHA and email verification. Website/Admin delivery first; Native APK UI is deferred by the owner, and clients without an explicit consent field must use web registration.

## Admin trusted-device isolation repair — 1.70.2, 2026-11-04

- Require separate Admin entry verification for each unfamiliar browser. Password/2FA, Passkey and approved account logins reuse only an existing browser proof; neither login nor the status endpoint grants new trust.
- Mark explicitly verified device records and require one verification after rollout for legacy records that could have been enrolled implicitly. Preserve ordinary account sessions and the 90-day device-cookie policy.
- Cover actual account logins, independent browser contexts, familiar-device logout/login, legacy proof rejection, signed Passkey verification and existing revocation/expiry/socket restrictions.

## Standalone Sigstore envelope compatibility — 2026-11-04

- Accept cosign 3.1.4's standard in-toto Statement v0.1 envelope with its SLSA v1 predicate, alongside Statement v1. Keep mandatory certificate/identity/source verification, exact subject digest, build inputs and transparency inclusion; unknown envelope types remain blocked.
- Report only failed provenance field names and retain nonsecret preflight proof for failed release diagnostics. Actual release #41902092443 verified the enable variable and external permit, then stopped before image publication at the overly strict envelope-version check.

## Private standalone release and quangpro transport — 2026-11-04

- Keep the source repository private on its current GitHub plan. Replace unavailable private-repository environment reviewers with a short-lived, externally signed Ed25519 permit binding the exact main SHA, immutable build/DB references and approved distribution host before registry login.
- Verify real keyless builder identity through public Sigstore before image publication, and require independent SLSA bundles for both app manifest and installer ZIP before importing payload code. Keep transparency, workflow/source/ref and digest checks; no GitHub paid attestation API is required.
- Add an explicit lab.quangit.pro transport option and digest-identical mirror, plus a narrowly scoped read-only distribution service behind owned Nginx routes. Preserve application routes and default test.quangit.pro behavior.
- Strengthen runtime persistence acceptance to recreate the app container and verify its actual named uploads volume, session and exact-SHA readiness. Private-key material stays on quangpro; channel activation and real installation/OS acceptance remain separate measured gates.

## Standalone Nginx reload readiness — 2026-11-04

- Wait up to 30 seconds for the owned ACME route and verified HTTPS app readiness after asynchronous Nginx reload. Real quangpro testing reproduced an initial 404 from the old worker followed by the exact challenge token after 200 ms.
- Retain exact token, certificate verification, release SHA and migration/subsystem gates; redirects and unrelated responses remain blocked. Add real HTTP regression tests for delayed routing, wrong SHA/migrations and the failure deadline.

## Standalone complete installation session — 2026-11-04

- Permit the dedicated complete-install runner in the shared network regression guard; retain exact repository, source SHA, local image and disposable-runner checks, with rejection tests before any Docker command.
- Treat connection resets, closed sockets and malformed HTTP during app startup/restart as unready samples within the existing bounded wait. Keep exact-SHA readiness and migration checks; add real loopback transport regression tests and nonsecret first-admin acceptance stage diagnostics.
- Connect the verified public bootstrap to explicit local confirmation, official Docker package provisioning when missing, first-admin creation over loopback before public exposure, and create-only Nginx/aaPanel HTTPS with certificate renewal and owned-site rollback. Keep private database ports, exact-SHA readiness, migrations and volume preservation.
- Verify portable GitHub provenance for both installer ZIP and app image before importing payload code. Pin the temporary verifier's archive and executable, and keep the external Ed25519 signer on quangpro. Add a read-only digest-only app mirror so new installs do not need private GitHub/GHCR credentials.
- Extend the protected manual release lane to produce provenance bundles, the exact installer ZIP, a credentialless shallow source snapshot and a verified OCI content graph. Its main/manual/environment/administrative-enable gates remain unchanged.
- Add isolated orchestration/HTTPS/registry regression tests and a dedicated nonpublishing runner that checks actual first-admin setup, login, uploads and app restart. Full release activation, cold-install/HTTPS/rollback and real OS-matrix evidence still require the live protected release lane; do not label the current unavailable channel installable.

## Standalone public terminal entry — 2026-11-04

- Add public `/install.sh` and a narrowly scoped installer route on test.quangit.pro; keep Build Center account, catalog and existing download/upload authentication unchanged. Users no longer need a manual source checkout or ZIP extraction.
- Verify the bootstrap client checksum, independently pinned Ed25519 publisher key/signature, exact release and bundle/receipt hashes before executing package code. Keep the release channel explicitly unavailable until a real signed release is approved; retain the existing lab marker, confirmation, OCI and volume-preservation gates.
- Tighten lab apply HTTP readiness to require the expected release SHA, true readiness, compatible migrations and healthy subsystems without following redirects. Add actual loopback HTTP regressions and public-route/download-tampering tests.

## Standalone release preparation — 2026-11-04

- Resolve main/feature documentation conflicts by retaining both histories; retain current 1.70.1 application changes and the standalone dependency override. Normalize changed JavaScript for the normal Fast CI gate.
- Record the owner's new merge/production-pipeline authorization and requested test hostname. Signed publication, real lab/OS acceptance and a new test deployment remain pending actual verification; existing Build Center data/routes must be preserved.

## Unreleased — Standalone Installer Draft PR #310 (2026-11-04)

- Patch the five Moderate npm findings with scoped Gaxios 7.1.6; require built-image HTTP regression and live npm audit. Add synthetic real CI Mongo/Redis backup, isolated restore, clone corruption detection and target restart recovery with source/volume preservation.
- Fix disabled manual release gate authentication after credentialless private checkout. Consolidate remaining publisher/VPS/OS/rollback approval and evidence requirements; no publication, VPS install or production certification.
- Repair only Redis's `/data` directory ownership before privilege drop: Redis 8 skips its own permission repair when the ACL file is present, allowing restored reads but failing snapshot writes on root-owned restore volumes. Require clean database shutdown and unchanged restored fingerprints after restart.

- Fix generated Redis ACL and independent validation to grant the exact realtime Pub/Sub channel while retaining disabled default auth and fail-closed rate limiting. Add a disposable-runner regression for legacy channel denial, actual Pub/Sub and shared counters.
- Align lab apply validation with the existing standard Base64 Mongo keyfile generator; scope the publisher test mock for complete Python discovery.
- Preserve the generated frontend bridge in CI so its loopback port is published; reproduce the internal-only frontend failure in an isolated network probe.
- Require HTTP 200, true readiness and exact release SHA without redirects; add allowlisted host/container HTTP diagnostics and run the complete standalone regression suite before the nonpublishing preview build. Exact-SHA runtime evidence is recorded in Draft PR #310. No production deployment or OCI publication.

## Standalone Installer 0.14.0 — Backup/restore evidence preview (2026-11-04, NOT DEPLOYED)

- Adds offline SHA-256 and logical fingerprint comparison of operator-supplied MongoDB/Redis backup, isolated restore clone and unchanged source volumes; strict fail-closed path/identity/rollback conditions.
- 40/40 isolated Python fixtures + 1/1 Node test PASS with synthetic—not real—archives. **No actual database backup, restore, GitHub release, VPS or production modification**. Phase 13 signed acceptance and independent real lab confirmation remain mandatory.
- Keep Draft PR #310 open and unmerged.

## ISMD5 Standalone Installer 0.13.0 — Signed lab matrix preview (2026-11-04; NOT DEPLOYED)

- Add 12-scenario distro/ingress acceptance plan and Ed25519-signed evidence integrity audit. Tests: Python 29/29 and Node wrapper 1/1 in isolated fixtures.
- Strictly block missing backup/restore, TLS, authenticated Mongo/Redis, Nginx effective config, rollback, Fleet isolation evidence; signed assertions are not proof of live operations and never certify production.
- No VPS3 access (deleted), VPS1/2 or production changes. Keep Draft PR #310 unmerged; actual lab acceptance pending.

## ISMD5 Standalone Installer 0.11.0 — signed local release publisher preview (2026-11-04, NOT DEPLOYED)

- Add canonical v2 release publication candidate binding protected OCI receipt, verified ZIP, immutable app/MongoDB/Redis refs, Git SHA and standalone Dockerfile; external Ed25519 signing, SHA256SUMS sealing and independently pinned-key validation.
- Explicitly separate untrusted receipt JSON from optional live GH app attestation recheck. No GitHub Release, image build, URL publication or prod install occurs. Upstream OCI provenance and real runtime gates remain open.
- Isolated **24/24 Python fixture tests**, **1/1 Node wrapper** PASS; PR #310 remains Draft/unmerged. VPS 3 has been deleted; production VPS1/2 untouched.

## ISMD5 Standalone Installer 0.10.0 — OCI release gate preview (2026-11-04, NOT deployed)

- Add a **manual-only** GitHub Actions GHCR application image build with exact commit/base digest, Buildx SBOM/provenance, GitHub attestation and independent `gh attestation verify` receipt. Separate release Dockerfile; no modification to the production Dockerfile/deploy pipeline.
- Operator must configure protected environment, admin enable variable and independently reviewed digest pins. Private GitHub attestation eligibility is not guaranteed. No live image/registry/build test performed.
- Local 20 Python fixtures + 1 Node wrapper pass; ZIP signing, upstream Mongo/Redis verification, runtime/HTTPS and backup/restore still pending. Draft PR remains unmerged.

## ISMD5 Standalone Installer 0.9.0 — release evidence preview (2026-11-04, NOT deployed)

- Add signed-release candidate statement and Ed25519 publisher-signature verification, binding the clean Git source SHA/origin, Dockerfile/package-lock hashes, complete ZIP content and three pinned image digest refs.
- Local tests exercise real ephemeral signing keys and fail-closed tampering; 21/21 Python fixture tests and Node wrapper 1/1 PASS in an isolated container.
- **No published release, actual image build, registry provenance validation, runtime acceptance, VPS change or production merge.** Draft PR #310 remains open.

## ISMD5 Standalone Installer 0.7.0 lab-only Docker provisioning preview — 2026-11-04 (NOT DEPLOYED)

- Add root/marker/plan-hash-gated Docker first-install package provisioning for
  Ubuntu, Debian and AlmaLinux with signing-key verification, exact CE/CLI
  package version pinning, exclusive repository ownership, no package removal,
  and a retained recovery journal. Existing Docker/Fleet state fails closed.
- Local stub-backed provisioning tests 15/15 and Node wrapper 1/1 PASS; tests on
  real fresh OS hosts, GitHub CI and ISMD5 image deployment remain pending.
  VPS 3 was **not** modified. Draft PR #310 stays unmerged.

## Standalone Installer 0.6.0 OS adapter preview — 2026-11-04 (NOT deployed)

- Add Ubuntu 22.04/24.04/26.04, Debian 12/13, AlmaLinux 9.x OS profiles
  and apt/dnf dependency planning; no packages or policies are changed.
- VPS 3 (AlmaLinux 9.8) preflight passed with SELinux Enforcing; Docker
  Compose syntax accepted the isolated configuration without running it.
- Local fixture suites 111/111 PASS; production/real Docker and aaPanel/TLS
  acceptance pending. Draft PR #310 has not been merged or deployed.

## Standalone Installer v0.5.0 lab acceptance preview — 2026-11-03 (NOT deployed)

- Add read-only, marker-gated Docker/MongoDB/Redis and optional aaPanel/Nginx/HTTPS acceptance checker and 24 isolated fixture tests. No backup/restore execution, no public release, no production VPS modifications and no Fleet/Load Balance integration.
- GitHub Draft PR #310 remains unmerged. Real disposable VPS end-to-end and exact-head CI evidence are still required.

## ISMD5 Standalone Installer 0.4.0 lab preview — 2026-11-03 (NOT deployed)

- Add opt-in, lab-only Docker Apply Engine with explicit confirmation + root-only marker, exclusive lock, exact SHA and image digest verification, resource-ownership checks including unlabeled names, private state journal and atomic no-overwrite installation directory.
- Docker pull/up/health with data-retaining, standalone-only service stop on failed attempt. No Nginx/aaPanel edits, no TLS, no volume deletion/prune, no Fleet or Load Balance integration.
- Four fixture test groups: 81/81 PASS locally (14 core, 18 distribution, 17 plan, 32 apply); real Docker, GitHub CI and production certification remain pending. PR stays Draft.

## ISMD5 Standalone Installer 0.3.0 preview — 2026-11-03 (NOT deployed)

- A standalone Docker configuration engine now verifies staged artifact digests/commit and host preflight before generating a private, isolated Compose candidate and security/ingress preview. It never installs Docker, pulls/loads images, starts containers, writes aaPanel/Nginx configs, issues TLS certificates, changes production or executes load-balance agents.
- New fixture tests cover release tampering, immutable image digests, Mongo/Redis isolation/secrets, aaPanel conflicts, safe staging targets and no-apply guard. Actual Docker/HTTPS/restore certification remains pending.

## Standalone Installer 0.2.0 preview — 2026-11-03 (NOT deployed)

- Implements verified online/offline/developer package transport and reproducible ZIP builder in a separate `standalone-installer/` tree, with immutable OCI registry image digest metadata and archive validation tests.
- No production deployment, Docker image pull/load, Nginx edit, automatic Load Balance enrollment or Native execution. PR #310 stays Draft, with no merge/deploy.

## Standalone Installer v0.1.0 preview — 2026-11-03 (not deployed)

- Introduces a separate read-only Docker Compose dry-run planner/TUI for a clean Ubuntu host or aaPanel-managed Nginx; preflight, domain/port conflict blockers, JSON output, isolated tests.
- Does not install ISMD5, mutate aaPanel/Nginx/Docker, or reuse Fleet/Load Balance enrollment. Native and apply remain disabled; production workflows unchanged.

## 1.70.1 — 2026-11-04 — Sửa Trung tâm phòng thủ

- Đồng bộ chặn/gỡ IP giữa tiến trình/VPS qua cache bus và đối soát, khóa phân tán/revision chống gỡ nhầm bản gia hạn.
- Giữ hạn throttle qua cửa sổ thống kê, tôn trọng công tắc tự động local và không bỏ mất mẫu nguy hiểm ở mốc 10 giây.
- Xác minh Cloudflare sau thay đổi; giữ ý định/rule/zone để phục hồi lỗi mạng, tránh nhận quyền sở hữu trạng thái bật bên ngoài.
- UI vi/en phân biệt đang tắt/giám sát/bảo vệ, độ mới đồng bộ và trạng thái thực/chờ/lỗi Cloudflare. Không tự bật cấu hình đang tắt.

## 1.69.7 — 2026-11-03 — Tự nhận VPS trong Tổng quan vận hành

## 1.70.0 — 2026-11-03

- Email sự cố có bảng chẩn đoán rõ ràng: request, máy chủ/phiên bản, mã lỗi, ngữ cảnh và stack đã che bí mật.
- Admin gửi HTML cho một/nhiều/tất cả user; xem trước và xác nhận, mỗi đợt một dòng hàng đợi, theo dõi từng thư và chỉ thử lại thư lỗi.
- Hàng đợi nhóm có lease/cursor/idempotency, ưu tiên thư xác thực, tương thích worker cũ khi cập nhật nhiều VPS; giao diện vi/en, responsive và realtime.


- Khi nâng cấp từ helper cũ, tự đồng bộ lại file kèm theo bằng helper mới để telemetry hoạt động ngay trong cùng tác vụ, không cần rebuild thêm.

- VPS thêm bằng quản lý tự động tự xuất hiện trong Tổng quan theo môi trường, dùng lại SSH quản lý đã ghim fingerprint; không cần đăng ký host hoặc cài thêm khóa.
- Tự đồng bộ nhãn và bỏ VPS đã gỡ đăng ký qua Socket.IO; lấy CPU/RAM/disk bằng helper chỉ đọc có budget, tách khỏi lease cài đặt và lịch sử dung lượng thủ công.

## 1.69.6 — 2026-11-03 — Chờ khởi động VPS mới qua NFS

- Đồng bộ release của cụm đã chuẩn bị sau mỗi deploy thành công, kể cả khi chưa bật ingress; tránh rollout bản cũ sau lần VPS đầu tiên gia nhập.

- NFS server thêm duy nhất capability FOWNER để ghi/chmod file dưới UID1000 đã squash; contract gồm capability để cập nhật đúng container storage thuộc hệ thống.
- Hydrate gói addon dùng thư mục tạm cùng filesystem với cache để đổi tên nguyên tử; giữ kiểm chứng archive/hash và chặn cache bị sửa.

- Dùng cache gói addon bất biến riêng trên từng VPS, khôi phục và kiểm chứng từ archive Mongo; dữ liệu addon vẫn dùng NFS. Tránh quét toàn bộ mã gói qua NFS mỗi chu kỳ khiến readiness liên tục stale.
- Tăng thời gian chờ readiness từ 2 lên 10 phút cho lần khởi động đầu phải kiểm chứng các gói addon qua NFS. Vẫn gia hạn lease, kiểm tra hủy và chỉ cho node gia nhập sau đầy đủ readiness/shared-state/tunnel.

## 1.69.5 — 2026-11-03 — SSH trên VPS có SELinux Enforcing

- Sửa lỗi `203/EXEC` khi systemd chạy SSH trực tiếp trên RHEL/AlmaLinux: dùng cùng launcher shell với đối số tách biệt cho preflight và tunnel để áp dụng miền dịch vụ SELinux đúng chính sách. Giữ Enforcing, nhãn SSH và giới hạn restart.
- Lỗi preflight giữ tên unit riêng và tối đa 8 dòng journal của chính lần chạy đó để thấy nguyên nhân EXEC.
- Log truyền image giữ byte thực tế; dung lượng image được ghi là `imageSizeBytes`, không dùng làm tổng dung lượng của archive `docker save`.

## 1.69.4 — 2026-11-03 — Kiểm tra SSH trước khi tạo fleet-link service

- Kiểm tra OpenSSH client trước khi tạo service tunnel: quyền thực thi, symlink, mount noexec, nhãn SELinux (tự sửa bằng restorecon khi sai) và chứng minh systemd tự spawn được binary dưới tài khoản chạy service. Thiếu client thì tự cài đúng gói theo hệ điều hành (apt openssh-client, dnf openssh-clients).
- Service fleet-link chỉ tạo và khởi chạy khi preflight đạt; lỗi báo đúng nguyên nhân (thiếu client, không thực thi, noexec, SELinux, systemd không spawn được). Service đổi sang Restart=on-failure với giới hạn 5 lần trong 5 phút, và bản cài lỗi sẽ dừng + gỡ service thay vì restart vô hạn.
- Bước cài đặt chỉ hoàn tất khi MongoDB, Redis và Storage đều kết nối thành công: bước verify kiểm tra lại cả ba listener của tunnel trước khi cho node join.

## 1.69.3 — 2026-11-02 — Giữ chẩn đoán tunnel sau khi gỡ VPS

- Sửa snapshot tunnel bị bộ lọc log loại bỏ do truyền object lồng nhau: lưu dạng chuỗi có giới hạn và lọc bí mật.
- Giữ chẩn đoán mạng gần nhất trên bản ghi VPS sau khi gỡ, cùng thời gian kiểm tra. Log cũ đã mất nội dung không được tự điền lại.

## 1.69.2 — 2026-11-02 — Gói helper nhỏ và nén truyền artifact

- Nâng helper khi xoá bằng image nhỏ chỉ chứa hai tệp quản lý, trích từ runtime image đã kiểm chứng CI; receipt ràng buộc source image/SHA/layer/config/hash. Không phải tải cả image ứng dụng chỉ để gỡ bản cài lỗi.
- Bật nén trên kết nối SSH dành riêng truyền image, giữ host-key pinning và đếm byte gốc cho tiến trình. Kết nối điều khiển khác giữ nguyên cấu hình.

## 1.69.1 — 2026-11-02 — Khôi phục tác vụ VPS và chẩn đoán storage

- Chờ tunnel SSH sẵn sàng trước khi mount; thêm ConnectTimeout, trạng thái dịch vụ/cổng/journal và nguyên nhân lỗi mount thay cho mã timeout chung.
- Cài helper từ image được duyệt trước bước storage, kể cả retry kế hoạch cũ; nâng helper cleanup khi cần trước khi xoá máy. Không deploy ứng dụng trong thao tác xoá.
- Cho phép gỡ bản cài chưa mount storage mà không phải khôi phục NFS; vẫn kiểm tra mount thực tế, tệp/liên kết cục bộ và consumer. Máy cũ bị từ chối OS ngay lần bootstrap đầu có bằng chứng riêng để bỏ qua cleanup không cần thiết; cài dở/lịch sử không rõ vẫn chờ dọn.
- Kiểm tra VPS chưa triển khai báo dependency chưa cấu hình, không báo invalid_release hoặc đổi trạng thái provisioning/cleanup khi kiểm tra lỗi.
- Bỏ qua node đang có yêu cầu xoá chưa hoàn tất khi rolling version; không tự rebuild lại node đó.
- Huỷ tác vụ dùng revision cũ, không sửa node/routing mới. Hướng dẫn và thông báo lỗi Việt/Anh được cập nhật.

## 1.69.0 — 2026-11-02 — Tự động quản lý VPS và cập nhật cụm

- Thêm form SSH để tự cài môi trường, khóa quản lý, cấu hình runtime và dữ liệu dùng chung; kiểm chứng image/SHA, DB/Redis/storage/addon và routing trước khi node nhận truy cập.
- Thêm tác vụ bền vững với lease/fencing, chống gửi trùng, khôi phục sau restart, tiến trình/log realtime, thời gian chạy, ETA dựa trên lịch sử, retry và hủy phần còn lại.
- Thêm Sửa & Rebuild, tạm rút/đưa trở lại, chẩn đoán và gỡ theo ownership. Máy mất kết nối giữ cleanup_pending; dữ liệu dùng chung, backup và dịch vụ khác được giữ.
- Tái sử dụng pipeline GitHub hiện có để build một artifact đã qua CI và rolling từng node. Đợt cập nhật dừng tại máy lỗi, thử rollback tương thích và bắt kịp sau khi kết nối trở lại. Chính sách tạm dừng áp dụng cả máy chính.
- Giữ trình sửa mã nguồn và workspace inline; chỉ bản ghi VPS trong bảng mở modal. Hướng dẫn Việt/Anh được cập nhật; controller A/B cũ giữ trong mục tương thích.
- App-node balancing chưa phải HA toàn hạ tầng; Recovery/PITR vẫn BLOCKED và R8/HA vẫn PAUSED. Không sửa mã Android/Leader Scanner hoặc chạy Full CI.

## 1.68.0 — 2026-11-01 — Admin Operations và Studio Giao diện

- Thêm Tổng quan vận hành realtime làm trang chủ Admin: tám KPI, nguồn đo/freshness, lọc host/môi trường/cửa sổ, biểu đồ, sự cố và liên kết đến công cụ chuyên môn; giữ Analytics riêng.
- Thêm Capacity Center nhiều VPS qua SSH pinned, lịch sử/forecast, capacity reservation và cleanup preview theo đối tượng; deploy dừng khi thiếu ngân sách và không tự global prune.
- Mở rộng Redis Inspector với SCAN, type/TTL/memory, typed editor có preview/CAS/TTL và đồng bộ cache; INFO/slowlog không lưu đối số, lịch sử có budget.
- Mở rộng Database Performance với query shapes không chứa literal, pool/currentOp/replica/oplog và tách backup/checksum/offsite/restore evidence. PITR/full-service recovery vẫn BLOCKED; HA vẫn PAUSED.
- Thêm Git/PR/drift/dependency audit, merge ba chiều vào draft và staging riêng có owner/TTL/capacity/resource isolation; giữ explicit Push → CI → merge → pipeline.
- Thêm Browser Storage Inspector cho local/session/IndexedDB/Cache/SW, chỉnh bản ghi có xác nhận/CAS, export chọn lọc và diagnostics metadata có opt-in/thời hạn.
- Nâng cấp Studio inline: CKEditor5 49.0.1 tự host, code/rich/canvas, cây phần tử/thuộc tính, undo/redo, mẫu khối, responsive preview, so sánh bản xuất bản và kiểm tra cấu trúc. Giữ biến mẫu khi sửa trực quan và ranh giới nháp/xuất bản.
- Sửa tranh khóa khi đọc trạng thái Code Editor, giữ khóa/CAS cho ghi; gộp request trạng thái xuất bản trùng, sửa link GitHub và hỗ trợ phím tắt lưu trong Canvas. Staging dùng origin loopback đúng cổng cho cookie/CSRF/preview.
- Giảm layer Docker bằng ownership khi COPY và chỉ chown các thư mục ghi runtime; build CKEditor bằng dependency/receipt đã pin. Không thêm quota nội dung vào editor full Admin.

- Sửa preflight Redis đôi khi báo nhầm không có dịch vụ khi Compose bị đóng pipe sớm; lỗi đọc danh mục Compose chặn triển khai thay vì bỏ qua kiểm tra.

## 1.67.1 — 2026-11-01 — Sửa trạng thái tab Giám sát API

- Dùng cấu trúc Nav Tabs Metronic để màu và gạch chân luôn theo tab đang mở, bỏ nền nút Realtime nổi bật cố định.
- Kiểm tra trạng thái chọn/ARIA và kiểu hiển thị thật của cả bốn tab trên ma trận Việt/Anh, sáng/tối, mobile/desktop.

## 1.67.0 — 2026-11-01 — Hoàn thiện API và Cache

- Chặn Redis treo bằng deadline lệnh, phục hồi kết nối và đồng bộ L1 trước khi báo ready; sửa compare-and-delete cho dữ liệu hết hạn.
- Giám sát cache lấy mẫu liên tục phía server, cập nhật qua Socket.IO có phân quyền, tách lịch sử từng Node và hủy đăng ký khi rời/ẩn trang.
- Bổ sung hợp đồng OpenAPI202/cursor/category; Core Users cursor có thể bỏ đếm tổng mà giữ tương thích client cũ.
- Web/PWA Dashboard dùng một BFF request mỗi đợt đồng bộ, giữ từng thẻ khi một nguồn lỗi/timeout và dùng chung phân quyền/entitlement của danh mục addon.
- Gộp Giám sát & Quản lý API vào Hệ thống nâng cao: chi tiết JSON giá trị thực, sao chép ngay cạnh Chi tiết, lịch sử đọc được khi ngừng ghi, lọc/cuộn10dòng và danh mục phân nhóm.
- Sửa bộ gom bản dịch bỏ sót nhãn ở trang quản lý API tải động; giữ đầy đủ đường dẫn API khi đi qua router lồng nhau.
- Bổ sung regression Redis half-open, nhiều process và ma trận trình duyệt; chi tiết vận hành/rollback: docs/API_CACHE_COMPLETION.md.

## 1.66.0 — 2026-11-01 — Nhóm điều hướng Admin

- Gom Hệ thống và Hệ thống nâng cao thành sáu nhóm mỗi khu vực; menu dọc trên desktop, drawer trên mobile.
- Đưa Phân quyền về Người dùng, PWA/TWA về Website; gom Giám sát, Tác vụ, Email, Dữ liệu và Phát hành theo nghiệp vụ.
- Giữ URL cũ, grant/API, trợ giúp và quy tắc editor; trang mặc định Nâng cao là danh mục công cụ, lazy-load renderer đang dùng.

## 1.65.0 — 2026-10-29 — Thiết bị Admin tin cậy và Truy vết

- Chuyển Docker vào Hệ thống nâng cao; chuyển tiếp bookmark cũ và bổ sung hướng dẫn Việt/Anh.
- Xác minh thiết bị lạ ngay khi vào Admin bằng mật khẩu/2FA hoặc Passkey. Thiết bị tin cậy được ghi nhớ 90 ngày sử dụng; bỏ bước hỏi lại mỗi năm phút khi thao tác. Thêm quên thiết bị và thu hồi độ tin cậy khi thay đổi bảo mật.
- Áp dụng kiểm tra ở API, parser Admin và socket; Passkey ràng buộc tài khoản, phiên, trình duyệt và mục đích xác minh.
- Sửa race tra trace/làm mới, giữ cấu hình chưa lưu, đồng bộ khi kết nối lại, phân trang 10 dòng không bỏ sót cảnh báo trùng thời gian và ghi nhận API bên trong router.
- Quy trình vận hành/khôi phục: [ADMIN_DEVICE_TRUST.md](docs/ADMIN_DEVICE_TRUST.md). Không thay Leader Scanner hoặc mã Android App; không chạy Full CI.

## 1.64.2 — 2026-10-29

- Restore inline settings, profile forms, addon configuration and workspaces. Only editing a Table record opens a modal, including SEO pages and automation script rows.
- Require an explicit record opt-in in the shared editor controller; legacy installed addon calls and markup retain their original inline layout. Keep Admin unlimited content and protected-document permissions.

## 1.64.1 — 2026-10-29

- Full Admin editor content no longer has application file/text/JSON/count quotas; delegated roles retain their previous limits.
- Full Admin can directly edit protected database collections with transactional snapshots, revision checks and audit, as explicitly authorized. Correct the misleading 64 KiB warning and retain complete masked previews.
- Restore Code Editor to its inline workspace; other editors remain modal. Extend the authenticated transport, host publisher/import path and bilingual guidance accordingly.
- Release native addon request tracking when a client disconnects during authentication/loading, so unlimited Admin requests cannot block addon shutdown.

## 1.64.0 — 2026-10-29 — Dropzone, giới hạn addon và modal ISMD5

- File Manager 1.4.0: Dropzone nhiều file, tiến độ/hủy/thử lại, upload/download streaming qua GridFS, đọc file cũ và cleanup upload dở. Admin mặc định không quota file/tổng dung lượng/số mục; giữ kiểm tra owner và quota người dùng thường.
- Admin chỉnh giới hạn engine và giới hạn SDK của addon trong modal, theo nhóm tài khoản, mặc định chung và addon chưa cài. Chính sách bền vững, recent-auth/CSRF/audit/CAS và đồng bộ qua socket.
- Đưa các luồng sửa và workspace ISMD5 vào modal Metronic, giữ draft/preview/publish và cleanup component. Không thay Leader Scanner hoặc mã APK.
- Nâng phiên bản gói addon bị ảnh hưởng; dataVersion 2 cho File Manager/Notes/URL Shortener để chặn rollback làm mất khả năng đọc dữ liệu. Bổ sung helper rollout exact-release, cấu hình Nginx streaming và thời hạn đọc body phân biệt với upload lớn.
- Chi tiết và giới hạn thực tế: [docs/ADDON_LIMITS_AND_MODALS.md](docs/ADDON_LIMITS_AND_MODALS.md).

## 1.63.3 — 2026-10-28 — Hoàn tất rà soát và chuẩn bị production

- Build Monaco từ ESM với DOMPurify 3.4.17 đã vá, chặn asset vendor cũ; giữ worker và kiểm tra hover HTML độc hại. Dependency audit còn 0 lỗ hổng.
- Chặn gia hạn lease backup/storage đã hết hạn và chờ heartbeat đang chạy trước khi nhả khóa.
- Thêm helper nâng cấp các addon bị ảnh hưởng qua vòng đời tin cậy, giữ dữ liệu/quyền/cấu hình và ghi audit theo đúng release SHA.
- Sửa điều kiện chờ trong fixture terminal/trình duyệt và batch Mongo: đợi trạng thái thực sự được ghi thay vì giả định tác vụ bất đồng bộ đã xong.

## 1.63.3 — 2026-10-28 — Rà soát ISMD5

- Chặn tài khoản được ủy quyền sửa mật khẩu/2FA của Admin; yêu cầu xác thực gần đây cho các thao tác quản lý phiên và thông tin đăng nhập. Chuẩn hóa kiểm tra quyền URL không phân biệt hoa/thường.
- Database Workbench giữ các collection do ứng dụng quản lý ở chế độ chỉ đọc, ngăn sửa vai trò và sổ cái qua CRUD tổng quát.
- Giới hạn mật khẩu mới theo 72 byte UTF-8 của bcrypt; bắt buộc fingerprint SHA-256 khi mở SSH.
- Bổ sung chờ tác vụ nền trước backup/restore một node; gia hạn lease addon, tách khóa dữ liệu File Manager theo chủ sở hữu, khôi phục khóa bản dịch hết hạn an toàn.
- Giảm đọc filesystem khi đếm backup và dịch giao diện; tái dùng xác thực trong request; sửa retry hộp thoại và nhãn đăng nhập. Web Inspector hủy transport khi hết thời gian/dung lượng.
- Cập nhật dependency và lockfile; còn cảnh báo DOMPurify được đóng gói trong Monaco upstream. Chi tiết, giới hạn và kiểm thử: [docs/ISMD5_AUDIT_FIXES.md](docs/ISMD5_AUDIT_FIXES.md).

## 2026-10-28 — Trang lỗi HTTP

- Hiển thị trang lỗi phù hợp từng mã với bố cục, biểu tượng và màu riêng; truy cập trang Admin không có quyền hiển thị 403 thay vì JSON. API và request AJAX giữ định dạng lỗi hiện tại.

## 2026-10-28 — Điều hướng mobile và menu tiện ích

- Footer mobile chuyển mượt qua AJAX giữa Trang chủ, Tiện ích, Hồ sơ và Admin trong cùng protected CSP; chỉ tải lại menu tiện ích khi cần hoặc khi danh sách thay đổi.

## 2026-10-28 — Phạm vi browser CI

- Tránh chạy Android Automation, UI5 và UI8 cho thay đổi riêng bản dịch Admin Updates/Admin AI không liên quan; giữ kiểm tra cho các thay đổi khác.

## 2026-10-28 — GitHub repository transfer

- Update CI, release evidence and admin links to `issha-1/myapp`; preserve legacy issue references.

## UI8 — 2026-10-27

- Restore a one-column mobile skeleton, visible keyboard focus and release-versioned auth CSS.
- Apply Metronic KeenIcons to Analytics, Users and Website loader controls; synchronize Analytics chart with light/dark theme and reduced motion, and clean up its observer.
- Add targeted Chromium visual/accessibility regression and a fixture performance baseline.

## Editor publisher test runner — 2026-10-27

Install jq in the isolated publisher runner for the auto-merge workflow tests.

## Editor publication merge gate — 2026-10-27

Prevent the general Fast-CI auto-merger from racing Code Editor release jobs; editor branches remain owned by the publisher until all its CI checks pass.

## Code Editor mobile Ctrl — 2026-10-27

The terminal touch toolbar adds a one-shot Ctrl modifier so mobile users can send combinations such as Ctrl+O and Ctrl+X in nano.

## Code Editor PTY and EJS — 2026-10-27

Add a real PTY and locally served xterm.js with direct keyboard input, resize and Ctrl+C, secured per-session Socket.IO input and bounded offline workspace. Add EJS HTML/JavaScript highlighting; retain Node debugger, CSS/JS validation and explicit draft import/publish. Python 3 and nano added to the runtime image. Full browser, security, Docker and deployment evidence belongs in the release PR. No Full CI requested.

## Code editor Git / terminal / debugger — 2026-10-27

Adds readonly deployed-versus-draft Monaco diffs, latest20 deployed commits and confirmed per-file discard. Explicit Push GitHub remains batch-only. Account-private disposable offline Docker workspace supports a persistent pipe shell (stdin/output, restart), explicit revision-checked text import with history, and real Node.js Inspector breakpoints/continue/pause/step/call stack/local variables/evaluation. system.write is required alongside layout.code for execution; recent-auth/CSRF/audit precede actions. Bounded resources/lifetime, no host credentials/socket/production writable mounts, owner-private Socket.IO and cleanup. Node.js debugging only; no PHP/Xdebug/browser/production attach or full TTY claim. vi/en Core guide updated. Image adds Bash/Git/PHP CLI; deploy syncs the fixed tools helper. Runbook docs/CODE_EDITOR_TOOLS.md. Exact test/CI/deploy/runtime evidence belongs to feature PR; no Full CI requested.

## 2026-10-27 — Editor host acceptance fix

- Give isolated repository fixtures executable scratch space and adequate bounded workspace capacity. Keep network, credentials, capabilities and production writes unavailable.
- Keep the configured application name and changed-file count dynamic in editor guidance.
- Retain a bounded diagnostic tail when checks fail.

## 2026-10-27 — Code editor batch release

- Advanced System → Code editor, clickable ancestor breadcrumbs and preserved legacy links.
- Save remains private draft-only. Explicit Push GitHub batches saved added/modified/deleted files into one PR, waits for exact-head checks, merges and deploys using the existing pipeline.
- Private receipts, source baseline/conflict checks, offline candidate validation, live status and vi/en help.

## Code editor v1 — 2026-10-27

- Add System → Code editor with local Monaco, multiple file tabs, syntax highlighting/checks, formatting, project search, source-draft initialization and ZIP export.
- Add private persistent file/folder management, multiple uploads, move/copy, validated ZIP extraction, atomic revision-checked saves and prior-version recovery.
- Keep running source/release gates separate from draft saves. Require layout.code, recent authentication, CSRF and audit intent; include complete vi/en guides and a dedicated browser CI gate.

## UI6 — 2026-10-26

- Apply owned Metronic form components throughout Admin dynamic views: Select2, Autosize, counters, date/time and native constraint validation, with inactive/resume/removal cleanup and silent model updates.
- Add explicit Website logo/favicon Save/Cancel, Dropzone imports, User password strength/visibility, Feature Flag role tags and shared Android output Clipboard. Keep original APIs, permissions, CSRF, finance/provider and UI3 paging behavior.
- Standardize Website/Layout/Core/DB tab semantics, keyboard access and narrow navigation strips; preserve source editors and local datetime→UTC filters. Add complete Admin/Core route and targeted workflow browser gates, updated vi/en guides and reproducible source inventory.

## UI5 completion — 2026-10-26

- Add reusable Metronic Dropzone selection, owned image preview/cancel and Quill rich-text adapters with native fallback, scoped vi/en and AJAX cleanup.
- Profile avatar now previews before explicit Save/Cancel. Layout Studio supports multiple asset selection, pending indicator/explicit retry, shared Clipboard URLs and explicit rich-block draft insertion while retaining original source editors and save/preview/publish APIs.
- Version Admin entry/lazy modules with the shell release, retain existing Toast/SweetAlert/CSRF/ACL and add real-vendor/actual-page browser matrices in targeted GitHub CI.

## UI5-1 — 2026-10-26

- Share Clipboard handling through App.copyText and lifecycle-owned Metronic copy buttons; use Clipboard API with bundled ClipboardJS/native fallback and translated success/failure feedback.
- Add explicit secret-copy confirmation to the existing once-visible API-key field; use the same helper for Affiliate links. Keep credentials out of prompt/log/storage and retain all backend/CSRF/recent-auth semantics.
- Restore focus/selection/scroll and release owned handlers on departure; suppress stale confirmation/result feedback and report denied fallback as failure.
- Cover real clipboard readback, permissions/fallback/consent, twelve locale/theme/viewport combinations and actual API-key/Affiliate fixtures. No Full CI.

## UI4 native submit follow-up — 2026-10-26

- Defer validated requestSubmit to the next browser task: Chromium ignores reentrant requestSubmit during a trusted click's submit event, which blocked real registration with CAPTCHA enabled despite valid fields.
- Own Inputmask form reset callbacks and cancel them on departure; its bundled deferred reset otherwise accessed a removed instance.
- Version registration form scripts by release SHA so browsers receive the fix without waiting for the five-minute static cache.
- Retain draft/teardown/disabled-submitter checks after the delay. Keep synthetic duplicate/reset/edit/departure coverage and add real pointer-submit coverage; preserve existing CAPTCHA/provider/API behavior.

## UI4 — 2026-10-26

- Add lifecycle-owned reusable Metronic form adapters: Autosize, Maxlength, Select2, Flatpickr, Inputmask, Tagify, FormValidation and Password Meter.
- Integrate registration/profile validation with vi/en inline feedback, invalid-field focus, preserved CSRF/submitter and no duplicate validation replay. Keep backend rules and advisory password strength.
- Support modal/reveal/reset, local date/time and explicit tag/mask formats; release vendor listeners/widgets when leaving the view and retain external plugin owners.
- Include actual-vendor 12-combination/20-cycle Chromium coverage, real register/profile AJAX fixture acceptance and native fallback. No new dependency or migration; no Full CI.

## UI3-40 — 2026-10-26

- Include each dynamic Addon page's own catalog namespace in its signed frontend i18n scope; OSINT no longer renders raw `osint.*` keys after full or AJAX navigation.
- Keep Quick Search on the Bootstrap dropdown lifecycle to avoid the Metronic 8.2.1 KTSearch focus regression (`minLength` ReferenceError).
- Fix the Metronic theme menu trigger across full and AJAX navigation; load Addon page scripts only after global App helpers on cold boot.
- Verify the exact 18 installed Addon packages through 216 vi/en, light/dark and 320/390/1280 entry/internal-navigation combinations.
- Updates/Release Smoke: retry, scoped controls, superseded/departed read cancellation and confirmation lifecycle.
- Analytics visitor/IP visit history: opt-in server pages and one remote detail pager; preserve legacy array responses.
- Configs and User/Wallet/Deposits/Shop/Affiliate: cleanup/read ownership and cancelled-auth guards; Shop uses Metronic Nav Tabs. Money/ledger and backend ACL semantics unchanged.
- Record exact installed Addon inventory and separate fixture/runtime/production visual evidence. No Full CI.

## UI3-39 · 2026-10-25

- System Health: Retry snapshots, abort stale reads and reject old HTTP/watch responses after live updates. SMTP action/help follows write grants; cleanup suppresses late results. Existing bounded diagnostics/provider/ACL semantics retained; vi/en guide updated. No Full CI.

## UI3-38 · 2026-10-25

- System Tasks: summary Retry/Refresh, cancel stale reads/watch acknowledgements, show the first realtime task after an empty list and preserve paged history during progress updates. Long-row wrapping and vi/en guidance; worker/ACL semantics unchanged. No Full CI.

## UI3-37 · 2026-10-25

- SEO: Retry state loads, cancel obsolete loads and read-only previews/import validation, clean up initial-load sockets and prevent restore submission after leaving its confirmation. Keep draft/CAS/publication/ACL rules; clarify retained history scope in vi/en help. No Full CI.

## UI3-36 · 2026-10-25

- SLO/Capacity: fix rejected threshold saves (supported object config type) and save/reload, snapshot Retry, superseded read cancellation and socket/ACK ordering; preserve drafts and clean up on departure. Explicit64-node snapshot limit/overflow and vi/en guide. Existing metric/alert/ACL rules retained. No Full CI.

## UI3-35 · 2026-10-25

- Security Defense: server cursor pages/80% loading for quarantines/events, summary Retry, scoped realtime without browser polling or draft/pager resets, stale-read cancellation and teardown. Existing defense/Cloudflare/audit/ACL preserved; vi/en guide updated. No Full CI.

## Android Agent 0.6.20 — browser OAuth2 PKCE · 2026-10-25

Postman OAuth2 adds explicit Authorization Code + PKCE S256 through the system browser, fixed private redirect URI com.ismd5.agent:/oauth2/callback, random per-session state/verifier, strict callback matching and one-shot HTTPS token exchange. Public clients omit secrets; existing Basic/body credentials remain explicit test-client options. Authorization URL and token URL are bound to the encrypted token receipt; code/verifier remain memory-only. Cancel, expiry and Activity destruction discard the browser session; process-death recovery, browser provider acceptance, discovery/OIDC and automatic refresh remain separate. Existing request draft, encrypted environments, navigation and signing identity retained. Native tests/build/lint, Fast CI, exact-head Android Agent CI and signed VPS2 publication are release gates. No Full CI.

## Android Agent 0.6.19 — OAuth2 token grants · 2026-10-25

## UI3-34 · 2026-10-25

- Offsite backups: native provider pages/80% loading, Retry, cleanup on re-list/settings changes/navigation and duplicate row-action guard. Provider order is explicit; existing full-list retention and recovery safeguards retained. vi/en help updated. No Full CI.

## UI3-33 · 2026-10-25

- Backup local: server cursor pages/80% loading, Retry, cancel stale DR/list/inspect/offsite reads and grant-aware controls. Legacy inventory and recovery safeguards preserved; vi/en guide updated. Offsite inventory acceptance remains next. No Full CI.

## UI3-32 · 2026-10-25

- Cron: cancel obsolete schedule previews, preserve draft on list Refresh, reflect read/write grants and dispose nested history when deleting a job. Existing server pagination and scheduler rules retained; vi/en help updated. No Full CI.

## UI3-31 — Operations monitor/diagnostics lifecycle · 2026-10-25

Baseline main/VPS2/production7548013 verified, no overlapping UI3 PR/deploy. Operations returns teardown immediately; snapshot Retry/reconnect, read cancellation, socket-before-HTTP ordering and grant-aware controls retain existing APIs/settings/audit. Monitor is one latest snapshot; Preflight is a fixed set of environment/storage/Mongo/setup/updater/SMTP checks, not growing history, so no fake cursor/infinite pager is introduced. Isolated Mongo37089 and controlled health/backup probes only. Production authenticated visual acceptance remains separate. Next Admin: Cron/Backups. No FullCI. Production storage963MB at baseline requires the existing deploy storage gate; no global manual prune/volume deletion.


## UI3-30 — Outbox paging/detail lifecycle · 2026-10-25

Baseline GitHub/main, VPS2 and production7c6b66b verified; no active UI3 PR/deploy. Outbox returns cleanup before the initial page resolves and cancels old detail requests on selection, modal close and teardown. Reader actions reflect email.write without changing server ACL. Existing remoteTable cursor10/80%, permission-scoped email:outbox/reconnect refresh, encrypted payload handling and backend delivery/lease/audit rules stay intact. Acceptance uses dedicated Mongo37079 and local SMTP transport fixture only; no production messages/data. Next Admin: Operations diagnostics/monitor acceptance, then Cron/Backups. No FullCI; authenticated production visual acceptance remains separate.


## UI3-29 — Docker inventory and history lifecycle · 2026-10-25

Baseline main/VPS2/production 1b159d3 verified. Remove duplicate initial inventory reload; unchanged watch acknowledgements update summary without resetting the pager, and transient watch busy no longer marks a healthy host offline. Operation history heading wraps on narrow screens. All three existing cursor owners, APIs, owner-scoped history, grants and mutation safeguards remain intact. Dedicated Mongo fixture port 37069 and Chromium vi/en × light/dark × 320/390/1280, related Docker regressions and Fast CI are release gates; final evidence recorded in release PR. Next Admin priority: Admin Operations / Outbox. Production authenticated visual acceptance remains separate. No Full CI.


Postman adds explicit HTTPS client_credentials and refresh_token requests, client_secret_basic/client_secret_post/public-refresh authentication, encrypted named profiles/token receipts, expiry/scope metadata and confirmed application to one selected environment variable. Returned token config binding is checked before reuse; refresh rotation is retained, while failures never silently overwrite an applied environment token. No redirects/TLS override/automatic retry or automatic refresh. Browser authorization-code/PKCE, gRPC and scripting remain future work. Preserve 0.6.18 navigation/updater changes. Native tests/build/lint, Fast/Android Agent CI and VPS2 signing/publish are release gates; physical/provider acceptance remains separate. No Full CI.

## UI3-28 — Explorer initialization / Workbench acceptance · 2026-10-25

Explorer collections wait for valid metadata and use the correct database scope for explicit URLs and Retry; initial request teardown is available immediately. Query/index usage paging and DB3/DB5 guardrails are verified on isolated fixtures before release. Existing APIs/permissions/mutations unchanged. Final Fast CI/GitHub/main/runtime evidence belongs to the release PR. Next Admin priority: Docker Inventory and operations; no Full CI.

## UI3-27 — Database Documents paging/lifecycle · 2026-10-25

Documents and deleted snapshots use shared remote cursor pagers (10 rows, 80%, abort/retry/cleanup). Closing details or switching records aborts old history and rejects late responses. No backend/ACL/masking/CAS/transaction change. Isolated Chromium matrix, DB2 CRUD/rollback regression and Fast CI are release gates; exact-head GitHub/main/deploy evidence recorded in the release PR. Remaining Admin inventory: docs/UI3_ADMIN_ACCEPTANCE.md. No Full CI.

## Push fallback i18n scope — 2026-10-25

The background Service Worker requests a fixed public push scope containing only the two generic notification fallback strings. No page token or complete dictionary is needed; arbitrary key query parameters cannot expand this scope. Announcement template iframes also keep the full catalog inside the server VM and export only keys referenced by the rendered document. Completes the caller audit for page-scoped frontend i18n. No Full CI.

## Page-scoped frontend i18n — 2026-10-25

HTML responses now embed the translations referenced by their core page scripts and dependencies instead of the complete server catalog. AJAX page fragments include the retained shell and apply their scope before scripts execute, without a translations request per navigation. The refresh API requires a signed, account-bound page scope (24 hours); missing/tampered/cross-account scopes and revoked Admin access fail closed. Old full-catalog browser caches are cleared, current page dictionaries replace previous scopes, and delayed refresh responses cannot overwrite a newer page. Core JSON remains inert and script-safe; language management and backend translations retain the full catalog server-side. No Full CI.

## Android Agent 0.6.17 — foreground WebSocket client · 2026-10-24

Postman → More actions → WebSocket adds explicit ws/wss connect, templated headers/URL using the active encrypted environment, text and Base64 binary send/receive, handshake status, bounded in-memory events with confirmed clipboard export, and separately encrypted saved connection profiles. Leaving the screen cancels the socket; stale callbacks cannot change a newer session. No auto-connect/reconnect/replay, TLS override, Socket.IO application protocol, script or gRPC support. Fast/Android Agent CI, native tests/lint/build and signed VPS2 publish are release gates; physical-phone/live-provider acceptance is separate. No Full CI.

## UI3-26 — 2026-10-25

- Admin Database Governance: consolidate approval/audit list pagination, retry and request cancellation on tab change; retain restoration permissions and workflow.
- Refresh the source table inventory and document the remaining Admin acceptance work.

## Android Agent 0.6.16 — Postman workspace · 2026-10-24

Fix Android regex template substitution by escaping both closing braces. Footer order is Connection, Network Inspector, Notifications, Postman, Automation, Settings; existing settings/update deep links keep their meaning. API editor uses native Params/Headers/Body/Authorization/Tests/Settings tabs and response Body/Headers/Tests tabs with status, duration, decoded byte count, JSON formatting and explicit clipboard confirmation. Save/select named encrypted environments, keep the API draft while switching to local automation, accept JSON array bodies, and group secondary actions in a menu. OAuth2 code/PKCE, WebSocket/gRPC and JavaScript scripting remain unimplemented. Targeted JVM/native rendering, lint/build, Fast CI and exact-head Android Agent CI are release gates; physical-device acceptance is separate. No Full CI.

## Development tooling — 2026-10-24

- Install project-local Archify 3.2.0 with pinned upstream provenance for interactive architecture/workflow/schema diagrams. No application dependency changes.

## Native A4 consent and recovery checks — 2026-10-24

Nine operator-driven API35 checks passed on the legacy0.5.0/code12→0.5.1/code13 chain: notification denial, install-source withholding, corrupt cached APK rejection, normal-UI redownload, real percent/MB rendering, installer Cancel and explicit retry, installed-byte/signer checks, benign marker retention and guest reopen. Two download errors and startup/capture limitations are retained; root cause unresolved. A4 remains OPEN for physical/account/provider/current13-close/signing gates; A5 not started. No runtime/APK/feed change or Full CI. See docs/ANDROID_A4_UPDATE_CONSENT.md.

## Native A4 foreground updater acceptance — 2026-10-24

Actual API35 emulator upgrade0.5.0/code12→0.5.1/code13 through the public HTTPS feed, app download, normal install-source permission and Android Update confirmation PASS. Installed bytes/signer independently verified; first-install time and a benign local marker retained; reopen and manual check report current and remove the downloaded cache. Operator-driven positive-path evidence, not physical-phone/authenticated-session or negative-matrix certification. System label Application and progress/close/cancel/deny device checks remain follow-up items. See docs/ANDROID_A4_UPDATER_ACCEPTANCE.md. No APK/source runtime change or Full CI.

## Native A4 unattended emulator acceptance — 2026-10-24

Resolved the emulator acceptance blockage with a fresh software-rendered API35 AVD and a fail-closed guest smoke runner. The unchanged0.5.1-Morphe APK completed12/12 checks unattended, exit0, no cleanup errors or observed ANR. Verified public DAL, Android domain verification and implicit App Link delivery. Added ten runner regressions and Fast CI selection; preserved earlier failures. Physical-phone/authenticated/provider/update-installer acceptance remains pending. See docs/ANDROID_A4_STABLE_EMULATOR.md. No Full CI.

## Native A4 fresh-install acceptance — 2026-10-24

Start A4 for the implemented A3 Dashboard increment using the preserved Morphe signer. Owner accepts fresh native installation without retaining old app data. Replace stale VPS3 preflight with APK/signature/device checks and explicit install modes, regression tests and actual emulator evidence. Physical-phone/auth/provider/release acceptance remains pending; no Full CI. See docs/ANDROID_A4_ACCEPTANCE.md.

## A3 native recovery on VPS2 — 2026-10-24

Source and toolchain verified on isrsa/myapp after repository transfer. Added host doctor/isolated build with explicit original-A3 vs preserved-review signer profiles, fail-closed missing/mismatched key checks, environment-only signing passwords and APK/source receipts. Preserved the existing review key with a local byte-verified backup; original A3 private key is still unavailable, so no old-A3 in-place upgrade or binding rotation is claimed. See docs/ANDROID_A3_RECOVERY.md. Related/native/Fast CI evidence is recorded in the recovery PR; no Full CI.

## Native Android 0.5.1-Morphe — 2026-10-23

Closing the update download screen now clears automatic installer handoff without cancelling the foreground transfer. Reopening a completed download requires an explicit Install tap. Added a regression for closing during download, completion and reopening. Version code 13; retains the existing VPS2 review signer. Original A3 key recovery and required GitHub CI remain release blockers; no old-A3 uninstall/data reset, assetlinks rotation or Full CI.

## Native Android 0.5.0-Morphe — 2026-10-23

Applied the approved Morphe appearance to the Compose native app: light/dark/system modes, saved accent, gradient cards, rounded fields/buttons and permission-filtered floating group navigation. Server siteName and existing A3 auth/Admin actions are retained. Added bounded HTTPS update checks, foreground download with percent/MB, SHA-256/package/version/current-signer verification and Android's normal installation confirmation. No silent installation. See docs/ANDROID_NATIVE_MORPHE.md.

The old A3 signing key from VPS3 has not been recovered. The VPS2 review APK uses its existing debug signer and cannot update the old A3 in place; the pinned original certificate and website assetlinks are unchanged. Device install-over-A3/passkey acceptance remains blocked on that key. New-build updates require the same new signer. Build/unit/lint, rendered UI and Fast CI evidence are recorded in the PR; no Full CI requested.

## DB5 — Database Query Advisor and Index Usage (2026-10-22)

DB5 extends the database Workbench with an independent `database.performance.read` permission. Restricted DB3 typed conditions are analyzed with bounded MongoDB queryPlanner-only Explain (never raw explain or result documents). The new Metronic tab reports COLLSCAN/IXSCAN stages, selected index names, heuristic review-only candidate fields, and paginated per-node `$indexStats` counters (unavailable is not zero). No automatic index changes, profiling, raw query commands or production database mutations. See `docs/DATABASE_EXPLORER_DB5.md`. Development on VPS2, Fast CI only; DB4 authenticated production browser acceptance is deferred to Work.

## DB4 — Backup posture, two-person restoration approvals and audit (2026-10-22)

DB4 adds a Metronic v8.2.1 database governance panel: read-only existing backup inventory/verification, 90-day approval evidence, collection-scoped sanitized audit and 24-hour single-use document restore requests with independent reviewer, recent authentication, CSRF, fail-closed transactional audit and DB2 revision-protected transactional restore. See docs/DATABASE_EXPLORER_DB4.md. DB2 direct legacy restore remains unchanged; mandatory global approvals require a separate policy migration. Isolated VPS2 test and Fast CI only; Work production browser acceptance deferred.

## Unreleased — Database Explorer DB3 (2026-10-22)

- Add Metronic DB3 Query Builder with typed, safe, paginated read-only filters (80% auto loading), server-compiled Aggregation count/sum/avg/min/max, and index inspection.
- Restrict index management to small collections and nonunique/nonsparse/non-TTL DB3-named indexes, with recent auth, CSRF, exact-name confirmation and pre-mutation audit; forbid arbitrary operators, pipelines, destructive stages and system index drops.
- Add independent database.query.read, database.index.read and database.index.write grants; vi/en labels and contextual Admin guide. Runbook: docs/DATABASE_EXPLORER_DB3.md. No Full CI.

## Unreleased — Database Explorer DB2 (2026-10-22)

- Admin → Advanced System → Database Explorer: Metronic collection drill-down and paged documents (10 per batch, automatic loading at 80% scroll), masked JSON, exact-ID document create/patch/delete and snapshot restore; vi/en guides.
- Separate database.documents.read / database.write / database.delete grants, CSRF and recent authentication, safe patch paths, optimistic revision conflict prevention.
- Writes save 30-day TTL preimage snapshots and database audit records in one MongoDB replica-set transaction; any audit/snapshot failure aborts data changes. No bulk operations, arbitrary query execution or Full CI.
- Runbook: docs/DATABASE_EXPLORER_DB2.md. Real disposable MongoDB, Chromium and Fast CI acceptance are tracked in the DB2 PR.

## Unreleased — Android Agent 0.6.5

- Fix libadb OPEN lost wakeups with acknowledgement state, synchronized send/wait and a10s timeout; retain upstream pairing/TLS and ship license notices.
- Keep the ADB shell stream open until verified Agent Binder attachment; avoid normal-EOF readBytes/open races after successful authentication.
- Retain one-launch, timeout/cancellation and saved-pairing fences; a sent command alone cannot report Ready.
- Repair full-width select backgrounds, dropdown chevrons and selected-text spacing in both themes.
- Add real-library loopback ADB transport regressions and native field-rendering checks. Build/sign on VPS2 and publish to https://test.quangit.pro.

## Unreleased — Android Agent 0.6.4

- Remove the permanent pairing-notifications button; conditionally warn/open settings for notification blocking, low importance or observable DND suppression.
- Retry transient first-connection authorization with the same saved key before dispatch; persistent rejection remains explicit.
- Detach the fixed Agent server from the ADB shell, allow slow first attachment and keep launch/cancel replay fences.
- Distinguish successful saved pairing from subsequent server-start failure and show fixed startup-stage diagnoses. Reuse the existing encrypted ADB identity and the existing APK signing certificate.
- Test/build APKs on VPS2 ismd502. Physical-device acceptance is recorded separately after installation.

## Unreleased — Android Automation S7

- Add selected-device batches, per-device progress, offline policies, next-connection starts and explicit Stop through the existing S2 command/receipt transport.
- Add continuous execution without total duration, step, cycle or sleep quotas; JSON forever loops and JavaScript remain supervised and cancellable. Existing direct Run keeps its bounded behavior.
- Persist idempotency, atomic parallelism claims and interruption/unknown outcomes; renew live authorization and device leases without replaying uncertain commands.
- Add vi/en Metronic controls, cursor/80% lazy lists and owner-only Socket.IO metadata updates. Development/test and APK builds move to VPS2 ismd502.

## Android Automation S6 — package library · 2026-10-21

Completes the #145 foundation with .aapkg import/export, disabled new-ID copies, owner/recipient package library, retained immutable revisions, sharing/revocation, recent-auth/CSRF/CAS, vi/en UI and cursor10/80% Socket.IO updates. Source catalog permissions remain S3 administrator-wide; package access is separate. Runbook: docs/ANDROID_AUTOMATION_S6.md. Unit/Mongo/browser/Fast CI and exact-head release/runtime evidence belong to the completion PR. No APK or Full CI; S7 and reported Agent startup/popup repair remain next in this request.

## Android Agent 0.6.3 — reuse ADB pairing and fence startup · 2026-10-21

Open Wireless debugging now opens Android Settings without beginning another pairing session. Pair remains explicit; Start server and app-open restoration reuse the encrypted 0.6.1/0.6.2 RSA identity and discover the current local CONNECT port. No pairing-key rotation, configuration reset or new authorization is performed by Start. Android forgetting/revoking the paired device, clearing app data or invalidating the Keystore still requires pairing again.

Startup retries transient discovery/connection failures at most three times before dispatch; it never automatically repeats a shell launch after an uncertain outcome. Each launch carries an in-memory nonce checked by the shell-only provider; Stop/cancellation/expiry rejects late attachment. Embedded Ready uses the actual verified IUiShell binder, independent of external Shizuku SDK state. AgentService processes pending inspection/connection when control first becomes ready.

Native regressions cover first-connection discovery/port races, saved-identity startup paths, bounded failure, no launch replay, cancellation, Settings without pairing, existing binder isolation and control dispatch. Related/Fast CI and exact-head Android build/unit/lint are release gates. Physical S4/S5 acceptance and stop/restart without a new code must be recorded separately after installing the signed 0.6.3 APK. No Full CI; no S6/S7 changes.

## Android Automation S4/S5 review — 2026-10-21

Fixes visual optional-else branches, duplicate output names, pending-property loss, malformed-tree crashes and controls during execution; adds visual metadata fields. Scheduler/webhook management now uses owner-scoped API/UI, explicit arming of a pinned script revision and live login session, encrypted one-time secrets, durable nonce consumption, cross-process occurrence claims, interval edits and no blind replay after uncertainty. Existing S2 controller/lease/receipt checks remain authoritative. No APK changes; ADB first-connection repair is deferred. See docs/ANDROID_AUTOMATION_S5.md.

## Android Automation S3 — Script Manager · 2026-10-21

Admin Android Agent gains a localized script editor, JSON/YAML/QuickJS JavaScript import, validation, revision save/preview/restore/export, enable/run confirmation and session-private redacted history. Both tables use 10-row server cursor pagination at 80%; shared Socket.IO resyncs metadata without polling or broadcasting outputs. Editor actions stay locked during confirmation/execution; unknown results are never retried automatically. No APK changes; first-attempt ADB startup issue deferred at owner request. Runbook: docs/ANDROID_AUTOMATION_S3_DASHBOARD.md.

## Android Agent 0.6.2 — embedded UI control handoff · 2026-10-21

Physical S2 inspection on SM-A576B received CONTROL_OFFLINE even while ADB Wireless reported Ready; restarting the Dashboard session did not resolve it. Embedded startup now hands the fixed IUiShell binder directly through the existing shell-only provider alongside the app-scoped Shizuku binder. AgentService uses that verified channel for embedded mode; external Shizuku keeps its SDK UserService connection. Readiness requires a live UI binder with shell UID 2000, and binder death/stop clears it. Explicit control Off still rejects access. Pairing identity, configuration and signing identity are retained. Version 0.6.2/code9 is based on 0.6.1.

Native regressions cover embedded dispatch without an SDK UserService callback, explicit Off/mode isolation, stop cleanup and rejection of non-shell control handoff. Native compile/unit/lint and exact-head Fast CI are required before release. Physical S2 acceptance remains pending installation of the updated APK; no Full CI.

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

## Android Dashboard element feedback — 2026-10-20

- Draw numbered element bounds on screenshots and highlight their positions from the list or image.
- Refresh elements once 5 seconds after each click, waiting for active work and canceling on view exit/disconnect.
- Report actual device execution results through success/failure/unknown toasts, without treating command acceptance as success.

## Android Device Agent 0.2.0 — 2026-10-20

- Add Android device enrollment/revocation and live image/element/command views in Admin Dashboard, Metronic vi/en, scoped Socket.IO and cursor pagination.
- Add separate Shizuku Agent APK with shell UI bridge, navigation, Unicode keyboard and user-visible foreground session.
- Keep command history sanitized and idempotent; unknown outcomes are not automatically replayed. Physical-device acceptance and multi-node relay remain pending.

## Android native UI 0.2.1 — 2026-10-17

- Redesign account screens with a shared navy/teal light/dark theme, brand header, clearer type hierarchy, bounded form cards and rounded controls.
- Give sign-in one primary action, keep CAPTCHA secondary, group recovery/remember controls and collapse less-used tools. Add localized show/hide password controls and a single accessible remember-checkbox target.
- Increment native-dev versionCode to 3 using the preserved debug certificate. Keep auth/backend behavior and release signing unchanged. Build/CI evidence at the PR; physical-device visual acceptance pending. No Full CI.

## Android A2 native authentication — 2026-10-16

- Add native Compose vi/en password sign-in, registration, email verification/recovery, 2FA/approval, forced-password and session controls; verify identity/grants on the server.
- Add encrypted Android Keystore/AtomicFile remembered sessions, lifecycle Socket.IO invalidation and one-time proof-bound browser CAPTCHA handoff; keep web CSRF/provider/account checks.
- Persist a separate native-dev signing key, validate the APK certificate and publish its distinct HTTPS App Links binding. Native release and replacement of TWA remain disabled.
- Refresh stale unit assertions for current loader/versioned styles and editable branding; make standalone PHP CI fixtures use isolated temporary state. Stabilize the existing Database browser test by waiting for completed initialization and hit-testing its real tab before clicking, avoiding redundant navigation for readers already on Database or Load Balancer; wait for read-only Storage lifecycle controls before asserting their permissions; await Credentials tab hydration and the deliberately delayed response before checking cleanup, and wait for LB tab transitions/dialog teardown without dropping cancellation assertions. No Full CI; native physical-device/live-provider acceptance and A3 Dashboard remain separate.
- Runbook and local acceptance: docs/ANDROID_A2_AUTH.md. Exact CI/merge/runtime evidence is recorded at the release PR.

## Android A1 native foundation — 2026-10-16

- Audit existing auth/Admin API, session/CSRF/challenge/reset/permission contracts and remaining browser/Keystore/device gates.
- Add Kotlin core + Compose development app with bounded HTTPS read-only bootstrap, process-local same-origin cookies, strict envelope/session handling and 17 TLS/contract tests. Separate debug package; no native release or auth/Dashboard forms yet.
- Extend VPS builder with native and explicit read-only production probe modes; no backend behavior change or Full CI.

## Android native builder — 2026-10-16

- Add a bounded VPS3 headless Kotlin/Compose builder with verified SDK/Gradle archives and an isolated debug smoke APK, including lint/signature/manifest checks.
- Document swap/resources, preserved release keystore and transfer to VPS2. No auth/Admin implementation, backend change, TWA replacement or device certification.

## Menu & Đặt món 1.10.0 — F2 guest experience · 2026-10-16

- Metronic guest menu, mobile cart, light/dark theme, managed vi/en UI and checkout errors. Keep restaurant accent and preserve table URL when changing language.
- Edit item size/toppings/notes in cart; review items, delivery fee and minimum order before checkout. Keep server pricing, private receipts and F1 retry recovery.
- Isolated installed-addon Mongo/Chromium acceptance covers all three order types, coupons, XSS and keyboard at 390/1280px; release/runtime evidence tracked in PR. No Full CI.

## Food order 1.9.0 — F1 checkout recovery · 2026-10-16

- Persist exact checkout body/key before submission; same-tab reload can retry a lost response without generating a new order key. Double submit shares one request.
- Keep recovery until private receipt storage succeeds; preserve a cart edited during submission. New recovery text uses managed Vietnamese/English translations.
- Six-phase comprehensive upgrade roadmap; F2–F6 remain planned. Source package only until separately verified installed-addon rollout.

## Docker D4 Compose build jobs — 2026-10-15 (PR; not deployed)

- Add strict `docker.deploy` permission and two-stage preview/confirm for build-only or Build & Update; no git pull, no direct production release bypass.
- Durable host worker receipts/log, owner job history/SystemTask link, per-job Socket.IO progress, preflight disk/memory/locks, immutable source/image/container fence, health rollback attempt and result evidence.
- Metronic vi/en controls and security; test sandbox successful, production policy absent/deny all; no D5 or Full CI. See docs/DOCKER_ADMIN_D4.md.

## Docker D3 controlled lifecycle — 2026-10-15 (PR; not deployed)

- Add strict allowlisted Docker Start/Stop/Restart with admin preview, confirmation/recent-auth, release/ID/state fences, host deploy lock, durable receipts, audit and owner history/status reconcile.
- Metronic vi/en action menu, recent-auth, unknown/no-auto-retry recovery. Policy file defaults deny; no production agent/policy installation, no Full CI or D4/D5.
- Isolated real Docker sandbox start/restart/stop passed and cleaned. See docs/DOCKER_ADMIN_D3.md.

## Docker D2 read-only details, stats and logs — 2026-10-15 (PR; not deployed)

- Add per-container detail/stats (immutable ID, image ID, restart count, Docker CPU%/memory with sample timestamp) and gated docker.logs tail/follow/download, no lifecycle commands.
- Fixed host agent allowlist/limits (timeout/96KB logs), Socket.IO permission/revocation/watch cleanup, Metronic vi/en pause/search/autoscroll with bounded buffering and gap warning.
- No migrations, port or env changes. See docs/DOCKER_ADMIN_D2.md; full CI not run, production agent not updated.

## Docker D1 inventory read-only — 2026-10-15 (PR, not deployed)

- Add Docker inventory tab under System Advanced: text-only searchable Metronic table, state/project filters, 10-row infinite paging, vi/en and safe AJAX lifecycle.
- Read-only SSH host agent with bounded 100-row pages, Docker State health/uptime/exit code, no env/mounts/secrets; HTTP permission docker.read and shared Socket.IO watcher.
- Host/offline disclosure and >2,000-row explicit partial indicator; no lifecycle operations, host deployment, Full CI or production changes. See docs/DOCKER_ADMIN_D1.md.
## Navigation N8 acceptance tooling — 2026-10-15

- Prevent repeated Metronic 8.2.1 card-remove body delegates during fragment refresh while retaining initial delegation and per-element plugins; restore the vendor API after refresh, without modifying vendor bundles.
- Add a guest-only release/SHA/asset-hash canary, negative certification tests, bounded repeated-navigation resource regression and isolated core rollback drill. Reuse N1–N7 route/security/browser suites.
- Document route coverage, native exceptions, current cache bounds, staging/canary gates, safe rollback and pending real Android acceptance in docs/NAVIGATION_N8_ACCEPTANCE.md. No routing policy/security/schema/vendor change, Full CI or automatic addon upgrade.

## Navigation N7 safe cross-document UX — 2026-10-14

- Preserve same-scope Metronic AJAX and native transitions across CSP/layout; retain selected loader during native handoff and reset it on pageshow.
- Apply existing draft guards to explicit native page commands, keep browser ownership of native anchors/resources and reject unsafe programmatic destinations.
- Personal Profile sample 1.0.5 supports configured Metronic/Skeleton feedback, translated timeout actions and accessible status. No CSP/session/service-worker/financial changes, automatic addon updates, Full CI or deployment.
- Real scope/shell matrix, fault/PWA/auth smoke, regression and Fast CI evidence in the N7 PR; docs/NAVIGATION_N7_TRANSITIONS.md contains before/after and rollback.

## Navigation N6 Addons — 2026-10-14

Issue #46: additive authorized route metadata, owned App.mountAddon lifecycle and identifier-free registry synchronization. New independently installed sample verifies automatic menu/static/dynamic navigation without an addon router declaration. Preserve N2/N3 scope/CSP/auth/commerce/native behavior and legacy addons. Separate review branch on N5/N3; targeted/Fast CI evidence in PR. No Full CI or deployment. See docs/NAVIGATION_N6_ADDONS.md.

## Navigation N5 Public/Profile — 2026-10-14

- Account tabs use their existing SSR links and common N3 navigation/history; clean up Activity reads/listeners, Home observers and recovery-download resources on departure.
- Personal Profile example 1.0.4 declares its standalone/native contract, adds a native-only bootstrap with shared theme preference and Metronic loading feedback, and translates public/preview interface labels in vi/en.
- Preserve CSP boundaries, SEO, addon resources, preview/owner guards and auth/identity reloads. Route matrix, isolated installed-addon/browser evidence and rollout/rollback in docs/NAVIGATION_N5_PUBLIC_PROFILE.md. Depends on N3; no Full CI or production deployment.

## Navigation N4 protected pages — 2026-10-14

- Route Admin/Core/Shop tabs and Mobile Cart through the existing navigation/history contract.
- Abort stale Admin/Mobile reads; register Deposits cleanup and dispose late helper instances.
- Guard opted-in unsaved forms with vi/en discard confirmation and save checkpoints; retain payment, receipt/idempotency, auth, permission and CSRF behavior.
- Add protected real-server responsive/history/draft/session tests and rollback notes in docs/NAVIGATION_N4_PROTECTED.md. Depends on N3 PR #52; no Full CI or automatic production deployment.

## Navigation N3 frontend router and lifecycle — 2026-10-14

- Consume the N2 fragment contract before mounting; preserve native auth/CSP/layout/document/download/error transitions, including replacement history.
- Deduplicate pending navigation, ignore stale confirmations/responses, serialize active script hydration, and capture the active document nonce before new fragments.
- Add page-scoped cleanup/signal, reuse Admin/Wallet/Shop/Affiliate cleanup, avoid repeated Wallet init and persistent shell scripts; keep shared sockets and business logic.
- Preserve query/hash/history scroll, heading/anchor focus, menu active and translated titles before page-loaded. Extend unit/Chromium coverage at 320/390/1280, vi/en, dark/light and both loader modes. No Full CI or production deployment in N3.

## Navigation N2 backend fragment contract — 2026-10-14

- Centralize GET/HEAD navigation headers, layout/scope compatibility, UTF-8 title, fragment target and document/native fallback in page render helpers.
- Preserve full SSR, auth/API/download/OAuth/SEO and existing guards; declare standalone addon documents, isolate negotiated cache variants, reject disguised full HTML/non-HTML success fragments.
- Metronic shell exposes actual scope/layout/target metadata; unit/HTTP and disposable-Mongo installed-addon regressions. Frontend consumer/lifecycle remains N3. No Full CI/deploy.

## Website loading mode selector — 2026-10-14

- Admin Dashboard → Website → Cơ bản: choose Metronic logo + spinner or improved Skeleton (dark/light/mobile). Saved via existing site-settings API as site_page_loader, default skeleton for compatibility.
- Long-loading warning after 12 seconds now supports Reload page or Wait longer (timer restarts without canceling the request). Same for first paint and AJAX transitions.
- Added bilingual labels, regression tests and docs/PAGE_LOADER_MODES.md. No Full CI.

## AJAX route loading scope — 2026-10-14

- Sửa loader của loadPage: giữ header/sidebar và footer mobile thay vì che trắng toàn màn hình; vẫn giữ skeleton toàn trang cho initial load.
- CSS custom.css version RELEASE_SHA để PWA/TWA nhận giao diện mới.
- Ghi rõ giới hạn homepage Personal Profile độc lập và các nhóm CSP trong docs/GLOBAL_AJAX_NAVIGATION.md; không bỏ kiểm tra CSP.
- Browser Chromium 390px/1280px PASS; không Full CI.

## Global AJAX navigation — 2026-10-14

- Chuẩn hóa toàn bộ same-origin page link sang `App.navigate`/`App.loadPage` tại một delegated event listener; bao phủ link tạo động/menu Metronic/addons.
- Navigation JS notifications/Core Platform dùng API chung; ngoại lệ auth/API/download/OAuth/language/assets vẫn native.
- Sửa history Back/Forward, hash/URL/title đồng bộ, hủy request/hydration cũ và fallback CSP/non-HTML khi cần.
- Version script theo RELEASE_SHA; unit và Chromium kiểm thử luồng, docs/GLOBAL_AJAX_NAVIGATION.md. Không Full CI.

## Android TWA signed release #6 hotfix — 2026-10-14

- Signed release workflow #6 failed after Bubblewrap generation: legacy Bubblewrap SDK validation requires `ANDROID_HOME/bin` or `tools`, missing from modern runner.
- Build the generated Android project using Gradle; sign aligned APK with SDK apksigner and AAB with JDK jarsigner, verify signatures.
- Add keytool/alias preflight, no secret printing, and regression tests with isolated mock toolchains. QA Debug #5 previously PASS. No Full CI.

## Android TWA QA Debug #4 – minimum SDK fix (2026-10-14)

- Android Debug build previously failed in `:app:processDebugMainManifest`: generated minSdkVersion 23 below Android Browser Helper 2.7.4 minimum API 24.
- Raise `android/twa/twa-manifest.json` minSdkVersion to 24, with preflight/test guard, keeping package/signature/version code unchanged.
- No Full CI, no backend changes, rerun manual QA Debug on merged main to verify Gradle build and artifact.

## Android QA Debug first-run Bubblewrap fix (2026-10-14)

- Fix failed QA Debug #3: `bubblewrap updateConfig` waited interactively to install JDK, exited 130. Seed standard Bubblewrap config non-interactively from GitHub JDK+SDK before update.
- Add tests and VPS 3 (ismd53) Docker-JDK17 guide for stable keystore + SHA256 + GitHub Secrets. No key generated or accessed. No Full CI.

## Admin Mobile & infinite-scroll hotfix — 2026-10-14

- Thống kê > Danh sách khách truy cập tự tải thêm khi cuộn 80%, bỏ nút Tải thêm; Người dùng/Email đổi 70% → 80% với helper chung.
- Footer mobile: menu ngôn ngữ mở lên trên, giữ khoảng trống bottom nav.
- KPI Thống kê/Người dùng thay icon KeenIcons không thấy bằng Font Awesome Metronic; cảnh báo TWA fingerprint xuống dòng.
- Unit/Chromium 320/390/1280, tài liệu docs/ADMIN_MOBILE_SCROLL_FIX.md; không chạy Full CI.

## Android SDK & Push toolbar hotfix — 2026-10-14

- GitHub Android packaging: cập nhật setup-android v4 và `platform-tools` (Google đã ngừng gói `tools`).
- Notifications: thu gọn nút bật/tắt Push, đặt cạnh Đọc tất cả, sử dụng text i18n ngắn trên màn hình nhỏ.
- Hướng dẫn tạo keystore cố định, GitHub Secrets, SHA-256 Digital Asset Links: docs/ANDROID_SIGNING_KEY_SETUP.md. Không Full CI.

## ISMD5 Mobile M4 preparation — 2026-10-14

- Nút bật Push chuyển lên đầu hộp thư; fix double active bottom tabs do touch hover/focus.
- Thêm kiểm tra TWA source/live, Nginx SW no-cache snippet và GitHub manual Android QA APK/signed APK+AAB workflow.
- TWA/PWA cập nhật web theo website; build native manual, không tự publish, không Full CI.

## Mobile M3.2 hotfix — 2026-10-14

- Dashboard: mô tả addon xuống nhiều dòng, cả URL dài, không tràn mobile.
- Notifications: bỏ nút Xem thêm, tự tải theo cursor khi cuộn qua 80%, chặn request trùng, có trạng thái tải vi/en.
- Dùng version release SHA cho notifications.js, bảo đảm cập nhật PWA/TWA khi mở lại. Không sửa backend.

## ISMD5 Mobile M3.2 — 2026-10-14

- Thêm giao diện Tiện ích mobile: tìm kiếm không phân biệt dấu, lọc danh mục, tất cả/đã bật/đã ghim, ghim yêu thích và mở gần đây.
- Thêm thuộc tính UserAddon.pinned và API user pin được bảo vệ bằng auth + policy, dùng dữ liệu thật.
- Dashboard ưu tiên tiện ích ghim; desktop giữ nguyên trình quản lý cũ.
- Chromium 320/390/1280, unit và tài liệu docs/MOBILE_M32.md. Không Full CI.

## ISMD5 Mobile M3.1 — 2026-10-14

- Khắc phục wrapper Metronic thu hẹp/lệch trên mobile, footer 4 tab user và 5 tab admin.
- Dùng Font Awesome có sẵn để hiển thị icon ví/cart/affiliate/addon, thay glyph KeenIcons trống.
- Notification overlay trên footer, bấm tab để toggle, bỏ nút Đóng, desktop không đổi.
- Test 320/390/1280 và tài liệu docs/MOBILE_M31.md; không chạy Full CI.

## ISMD5 Mobile M2 — 2026-10-13

- Nâng trang /app thành dashboard Metronic bằng dữ liệu thật từ wallet, cart, affiliate, addons (AJAX, partial failure không giả balance=0).
- Mobile <992px: ẩn chuông header, bottom Notifications mở inbox fullscreen dùng lại notification center và Web Push; nút đóng, Esc/keyboard, safe-area, đồng bộ badge. Desktop giữ dropdown cũ.
- i18n vi/en, targeted tests và runbook docs/MOBILE_DASHBOARD_M2.md. Không thêm API/database/dependency, không chạy Full CI.

## Mobile M1 authenticated home — 2026-10-13

- Thêm `/app` dùng Metronic Mobile Shell riêng, không thay homepage `/` đang do profile/custom content phục vụ.
- Bottom nav Home, logo mobile và PWA/TWA start URL dùng `/app`; sidebar desktop vẫn trỏ `/`.
- Bảo vệ route bằng pageAuth, CSP nghiêm ngặt và SEO noindex; chỉ trang mới, không thay API/dữ liệu.

## ISMD5 Mobile M1 – 2026-10-13

- Thêm mobile header/brand Metronic và bottom navigation 4 mục cho tài khoản hợp lệ dưới 992px, hỗ trợ safe-area và responsive 320/390px.
- Đồng bộ active tab với AJAX/history/profile tabs, tái sử dụng drawer và theme light/dark/system hiện có.
- Chỉ EJS/CSS/JS/i18n; desktop, API/auth, addon và backend giữ nguyên. Test/runbook: docs/MOBILE_LAYOUT_M1.md. Full CI không yêu cầu.

## Android TWA/PWA & Mobile App — 2026-10-13

- Thêm khung cấu hình Bubblewrap TWA cho Android (package `pro.quangit.app`), hỗ trợ cập nhật web khi mở lại mà không cài lại APK.
- Thêm endpoint Digital Asset Links chỉ phát fingerprint thực; chưa ký/build APK.
- Thêm Admin → Hệ thống nâng cao → Ứng dụng Android (settings.read/write), thiết lập SHA-256, xem release hiện tại, deep-link đến rollback website đã có, i18n vi/en và unit/HTTP tests.
- Không bổ sung dependency, port, migration hoặc tự chạy Full CI. Web rollback ảnh hưởng cả website; native vẫn phải phát hành bản mới. Runbook docs/MOBILE_TWA.md.

## Full CI navigation assertion — 2026-10-13

Full CI xác nhận 38412786092 phát hiện assertion cũ yêu cầu ví/nạp tiền/affiliate ở menu chính sau thay đổi nhóm Người dùng. Cập nhật kiểm tra HTML render thật cho parent/child và đưa các bài Admin/core-platform vào Fast CI khi frontend đổi. Giữ hành vi menu đã yêu cầu; không đổi nghiệp vụ. VPS1 Fast CI 18/18 PASS. Full-unit local 642 PASS, bốn assertion deploy bị thiếu Bash trong container; sau bổ sung Bash, ba file liên quan 14/14 PASS. Không còn assertion chưa xử lý. CI/Full CI/runtime evidence theo PR phát hành; R8 PAUSED.

## Full CI browser repair — 2026-10-13

Lượt 38404455617 trên c153952: unit 646/646, e2e 2/2 và integration 84/84 PASS; browser 42/45 với ba lỗi. Ví/nạp tiền tự tạo thư mục ảnh; affiliate chờ network idle và xác minh request policy/HTTP trước checkout, dùng PASSKEY_BROWSER_BIN chung và assertion commission rõ. Giữ kiểm tra số tiền, ledger, replay, quyền và XSS. Timeout Full CI tăng 15→25 phút để đủ thời gian khi ba bài chạy hết ma trận. Không đổi nghiệp vụ hoặc dữ liệu production. R8 PAUSED. VPS1: Fast CI 6/6 PASS; ba bài Chromium vi/en 390/1280 3/3 PASS trên replica Mongo riêng (223.97s), không FAIL/SKIP. Full CI xác nhận trên main sau rollout để áp dụng timeout workflow mới và kiểm browser production; CI/runtime evidence theo PR phát hành.

## Admin navigation — 2026-10-13

Theo yêu cầu: gom Ví người dùng, Yêu cầu nạp tiền, Giới thiệu và hoa hồng vào nhóm Người dùng, cùng tab danh sách tài khoản. Giữ deep-link, quyền riêng và lazy module hiện có; tài khoản chỉ có quyền ví/nạp tiền/affiliate vẫn mở được nhóm. Không thay nghiệp vụ tiền hoặc dữ liệu. Full CI không được yêu cầu; R8 PAUSED.

VPS1: Fast CI 20/20 PASS, targeted Admin menu/module 4/4 PASS; Chromium Admin lazy-load/deep-link/mobile/grants PASS. CI/main/runtime evidence theo PR phát hành.

## 1.63.2 — 2026-10-13

- Chuẩn hóa fingerprint native addon giữa document Mongoose và snapshot lean khi Mongo bỏ settings/trust rỗng, tránh reload giả mỗi 5 giây làm ngắt crawler.
- Giữ reload khi digest/settings/trust thật thay đổi; bổ sung regression API/Mongo với reconcile thật khi job đang chạy. Website Crawler vẫn 1.1.0.

## 1.63.1 — 2026-10-13

- Website Crawler 1.1.0 chỉ tải tài nguyên cùng origin và giữ nguyên URL tài nguyên nhúng ngoài; chặn redirect tài nguyên sang domain khác.
- ZIP giữ tên file và cây thư mục gốc thay hash; query/file-directory collisions tách thư mục biến thể dễ đọc.
- Bỏ trần số tài nguyên và tùy chọn tải CDN, vẫn giữ budget số trang/dung lượng/thời gian tác vụ; loader version xử lý SPA đang mở bản cũ.

## 1.63.0 — 2026-10-13

- Thêm Website Crawler riêng trong kho tiện ích: HTTP HTML/JS/CSS/trang con, headers/cookie/GET/POST/Basic/Bearer/login request, ZIP source gốc và đường dẫn offline.
- Tác vụ riêng theo tài khoản, Socket.IO/Metronic/i18n, hủy/xóa/cleanup; credentials mã hóa và giới hạn origin, public-DNS pinning/redirect/body bounds.
- Thêm parser dependencies trực tiếp và host library getters lazy; không thêm env/port/service/migration. Runbook docs/WEBSITE_CRAWLER.md.

## 1.62.0 — 2026-10-13

- Thêm Admin → Website → SEO: metadata toàn site/từng trang, locales, canonical/hreflang, Open Graph/Twitter, robots/sitemap, redirects, verification/schema, diagnostics, import/export và version restore.
- Draft/preview/publish với receipt owner/session/expiry, CAS/retry, quyền riêng và atomic audit; SSR áp dụng core/standalone addon, giữ metadata cũ khi OFF.
- Collection siteseos cần được giữ trong backup Mongo; không thêm dependency/env/port/migration. Runbook docs/SEO_MANAGEMENT.md.

## 1.61.0 — 2026-10-13

- Thêm robots.txt, sitemap.xml chỉ chứa trang chủ công khai và canonical HTTP Link cho cả homepage addon.
- Loại trang tài khoản/API/quản trị khỏi indexing bằng X-Robots-Tag; giữ nguyên quyền truy cập.
- Hỗ trợ tệp xác minh Google Search Console theo config có allowlist tên/nội dung; tài khoản/xác minh/gửi yêu cầu Google thực tế vẫn cần hoàn tất.
- Không thêm dependency/env/port/migration; bổ sung HTTP regression và runbook.

## 1.60.0 — 2026-10-12

- Sửa tên tài khoản xác thực trong thống kê online/IP/lịch sử; đăng xuất và phản hồi chậm không giữ hoặc ghi đè sai danh tính.
- Thêm nguồn affiliate cùng tên người gửi link, Google, Facebook, Zalo, website khác và direct/unknown; giữ nguồn phiên khi chuyển trang nội bộ.
- Thống kê realtime theo quyền, tìm kiếm tài khoản/nguồn, Metronic Việt/Anh; phân biệt lịch sử tài khoản chung IP và dữ liệu khách.
- Bổ sung kiểm thử Mongo/Chromium và runbook; không thêm dependency, env, port hoặc migration.

## 1.59.0 — 2026-10-12

- Thêm giới thiệu một cấp với link/click/token máy chủ và attribution bất biến trước signup, thời hạn 30 ngày mặc định.
- Admin chính sách hoa hồng từng sản phẩm % hoặc VND mỗi đơn vị; snapshot khi checkout, duyệt/từ chối và chủ hoa hồng quyết toán vào ví.
- Refund hủy/thu hồi và bù trừ phần hoa hồng đã tiêu mà không làm ví âm; cùng transaction, audit/notice/replay/order fence.
- Metronic vi/en, socket theo owner/grant, read/write/recent-auth/CSRF; mặc định OFF, không nạp/rút ngân hàng.
- Migration M4 additive có compatibility metadata và enforcement floor; hướng dẫn backup/forward recovery cùng ghi chú maintenance M3 gốc.

## [1.58.0] - 2026-10-12

- Add digital products, internal service plans and installed-addon products, owner cart/revision quotes and wallet checkout with immutable order snapshots.
- Commit payment, fulfillment/entitlements, cart clearing, audit and notices together; preserve checkout keys across lost responses and reload, reject stale quotes and block overdrafts.
- Add full Admin refunds with atomic wallet credits and entitlement revocation; protect payment/refund source IDs against duplicate posting.
- Add explicit paid-addon policy and enforce it across protected addon entry points and API-key calls; existing free addons retain their behavior.
- Add shared user recent-auth helper, Metronic vi/en shop/Admin UI, Mongo acceptance and Chromium purchase/refund regressions.

## [1.57.0] - 2026-10-12

- Add manual deposit requests, unique payment references, owner history and immutable amount/payment instructions/deadline snapshots.
- Add permission-scoped Admin deposit configuration and recent-auth approval/rejection; credit the wallet, ledger, request status, audit and in-app notifications in one transaction.
- Protect creation retries, concurrent reviews, first-wallet creation races and expired requests; reuse M1 wallet posting and add Mongo/Chromium acceptance.
- Deposits remain disabled until real payment instructions are configured and explicitly enabled; automatic payment providers are outside M2.

## [1.56.0] - 2026-10-12

- Add VND user wallets and an append-only ledger; atomic balance/ledger/audit/in-app-notification writes, replay protection and concurrent debit safety.
- Add Metronic user wallet and permission-scoped Admin wallet adjustment/history, recent-auth, i18n and Socket.IO invalidation.
- Enable a single-node MongoDB replica set on the existing Compose volume for transactions; add isolated replica integration/browser tests and deployment/rollback guidance.

## [1.55.2] - 2026-10-12

- Preserve open Storage Lifecycle actions during realtime status refresh.
- Close Redis cache/realtime clients after release smoke/evidence CLI commands, including failed gates.
- Cover menu refresh and PASS/FAIL evidence command exit with browser and Mongo/Redis regressions.

## [1.55.1] - 2026-10-12

- Fix Run Full CI on a cold Admin page by lazily resolving recent-auth before dispatch, showing request errors and blocking duplicate clicks.
- Show current-attempt GitHub jobs/steps, timings and filtered live test output over permission-scoped Socket.IO; preserve newer progress against delayed HTTP responses.
- Add release-bound GitHub OIDC telemetry with bounded/redacted tails, Mongo sequence fencing and 24-hour retention; keep original test commands/results/artifacts and CI evidence gates.
- Refresh stale integration assertions for the existing Web Push content and announcement-format upgrades.

## [1.55.0] - 2026-10-11

- Add AI code repair: optional automatic file selection, structured replacement review, administrator confirmation, isolated branch checks and GitHub PR publication.
- Protect repair jobs with owner/expiry, audit, CAS, source hashes, fixed host commands, replay receipts and a disposable unprivileged Docker sandbox.
- Gate Admin Full CI dispatch on audit persistence and preserve a successful dispatch response when status refresh fails; add Chromium coverage of the Full CI UI.

## [1.54.0] - 2026-10-11

- Admin assistant: append manual development progress/evidence per workflow step without an API key; preserve earlier records, require commit SHA for completion reports and export the history.
- Owner/expiry checks, revision CAS and audit gate protect updates; status is administrator supplied and does not certify CI or deployment.

## [1.53.1] - 2026-10-11

- Point host CI verification and Admin Actions links to isbase64/myapp; scope cached CI results and dispatch reservations to the repository so old evidence cannot carry over.
- Accept issue references from the new and previous repositories for development briefs; preserve existing records.
- Document Git/SSH migration, new host token and deployment secret setup.

# 1.53.0 — 2026-10-11

- Thêm Hỗ trợ phát triển trong Trợ lý AI: nhập nội dung issue, lưu hồ sơ riêng, checklist kiểm thử/CI/triển khai và tải JSON; dùng được không cần API key.
- Gắn baseline phiên bản/thời điểm tạo; mọi bước là chưa thực hiện. Không tự phân tích AI, tạo bản vá hoặc deploy.
- Thêm giới hạn input, redaction, owner/expiry filtering, audit và cập nhật Socket.IO; giữ quy trình CI/merge/deploy hiện có.

# 1.52.0 — 2026-10-11

- Trợ lý AI đề xuất thao tác; admin xem trước và xác nhận riêng để reload cache, kiểm tra Redis hoặc restart TTS.
- Thêm recent-auth, scope/release/container binding, lịch sử riêng, audit trước thực thi và chống chạy trùng. Timeout/crash báo chưa xác định, không tự retry.
- Giai đoạn 3 chờ chủ repository. Live OpenAI cần key; restart production chỉ khi admin xác nhận.

# 1.51.0 — 2026-10-11

- Thêm Trợ lý AI trong Hệ thống nâng cao: phân tích health/readiness/tài nguyên/log đã lọc, chỉ admin, key OpenAI mã hóa và lịch sử riêng.
- Giai đoạn 1 chỉ đọc, không shell/tools hoặc thao tác vận hành. Live OpenAI cần key và billing; giai đoạn tiếp theo chờ chủ repository.

## 1.50.10 — 2026-10-11

## Vận hành TTS — 2026-10-11

- Chuyển Kokoro từ VPS2 sang VPS1 theo yêu cầu; Compose cho phép cấu hình private bind, CPU, RAM/swap, threads và image đã kiểm chứng. Giữ dữ liệu queue/audio và core/addon hiện tại. Xem docs/TTS_VPS1.md.

- AI Voice Studio 1.2.1 giữ job provider khi core reload/validation/restart; chỉ cancel owner hoặc deleteData huỷ job.

## 1.50.9 — 2026-10-11

- AI Voice Studio 1.2.0: TTS async API/UI, owner isolation, cancel/resume, SQLite/checkpoints và file TTL 24h; resource admission và streaming dài. Không quota tổng lượt/ký tự; không thay R8/HA.

## 1.50.8 — 2026-10-11 (API Key cho addon)
- Mở API Key cá nhân cho addon qua scope addons.invoke, tái sử dụng key có hash, rotate/revoke, expiration, usage/audit.
- Gateway /api/core/v1/addons và /:id/run, native addon opt-in externalApi: 4 lớp key/scope/role/user-addon enabled, không bypass cookie routes.
- AI Voice Studio 1.1.0 mở /voices và /speech MP3/WAV cho API Key; không tính hạn mức request/phút cho API addon. TTS xử lý nhiều đoạn, 20.000 ký tự/request vì tài nguyên VPS2; không giới hạn tổng lượt gọi hoặc tổng ký tự theo key.
- Các core API endpoint khác vẫn giữ quota như cũ, không bỏ bảo vệ chống quá tải/DDoS. Xem docs/ADDON_EXTERNAL_API.md.
- Targeted test và Fast CI; không chạy Full CI. R8 không thay đổi.

## 1.50.7 — 2026-10-11 (AI Voice Studio + Kokoro-Vietnamese staging)
- Triển khai Docker Kokoro tiếng Việt CPU/ONNX trên VPS2; một mẫu WAV 24 kHz đã tạo thành công và API liệt kê 14 giọng.
- Bổ sung addon AI Voice Studio độc lập: Metronic, i18n vi/en, speech proxy có xác thực, chọn giọng/tốc độ và MP3/WAV.
- Cấu hình tùy chọn KOKORO_VI_URL/KOKORO_VI_TOKEN và private SSH bridge; xem docs/KOKORO_TTS_VPS2.md.
- Chưa tự bật addon trên production, cần xác minh Fast CI, bridge VPS1, browser và runtime smoke. Không chạy Full CI. R8 giữ tạm dừng.

## 1.50.6 — 2026-10-10

- Chuyển cấu hình OSINT về Admin Dashboard → Tiện ích → Kết nối OSINT, quản lý Sherlock, SpiderFoot, theHarvester, Amass và API Epieos trong cùng một trang Metronic responsive/i18n.
- Giữ nguyên endpoint/quyền admin và các token đang mã hóa; nút khóa dùng chung cho 4 worker chỉ ghi khi admin xác nhận. Có trạng thái worker, lưu riêng, xóa khóa và làm mới qua AJAX.
- Trang /addons/osint ẩn cấu hình cũ, chỉ còn tra cứu/lịch sử (kể cả ZIP tiện ích đã cài). Không tự đổi khóa, migration, hoặc gọi API Epieos khi chưa cấu hình.
- Targeted unit/static VPS trước push, Fast CI và deploy exact-SHA. Không Full CI; R8 vẫn tạm dừng.
## 1.50.5 — 2026-10-10

- Sửa popup thông báo HTML ở dark mode: khung sandbox nhận màu Metronic, tự co chiều cao nội dung thay vì khoảng trắng 380px; giữ giới hạn scroll trên điện thoại.
- Mẫu thông báo cũ nền xanh tự thích ứng sáng/tối, hiển thị tiêu đề mặc định khi key system.modal_notification chưa được tạo. Template tùy chỉnh không bị ghi đè trong database.
- Chế độ sáng/tối/hệ thống có thêm lựa chọn trong menu tài khoản trên mobile và nút Metronic ở header dùng click; đồng bộ trạng thái đang chọn.
- Targeted unit/syntax được kiểm trên worktree VPS; Fast CI và deploy/health cần xác nhận exact-SHA. Không chạy Full CI.

## 1.50.4 — 2026-10-10

- Web Push hiển thị tiêu đề và nội dung thật trên thanh thông báo thay câu mở ứng dụng; dịch thông báo hệ thống theo ngôn ngữ subscription.
- Giữ preferences/session/recipient isolation và liên kết inbox cùng origin; tăng giới hạn worker, cắt payload dài theo byte JSON mà không làm hỏng Unicode.
- Targeted unit/static VPS 2, Fast CI và deploy exact SHA; không Full CI. Mở lại ứng dụng để worker cập nhật; thông báo đã nhận không thay đổi.

## 1.50.3 — 2026-10-10

- Thông báo website hỗ trợ EJS/HTML/CSS/JS, i18n t/App.t, template ví dụ và ngôn ngữ xem trước trong khung riêng; giữ text mode/snooze.
- Tự động dịch key mới sang ngôn ngữ đã cài và dịch key còn thiếu khi thêm ngôn ngữ. Google Cloud/MyMemory/auto fallback, key mã hóa, checkpoint giữ bản dịch thủ công, pause quota và resume 24 giờ, trạng thái socket.
- Targeted tests trên VPS 2, Fast CI/exact-SHA deploy. Không Full CI. Xem docs/ANNOUNCEMENT_TEMPLATE_I18N.md.

## 1.50.2 — 2026-10-10

- Cải thiện Website → Thông báo và Thiết lập website → Thông báo với preview, đếm ký tự và validation; chọn gửi dưới tên hệ thống/quản trị viên và mức thông báo.
- Giữ draft khi lỗi, chặn gửi/lưu trùng; thông báo chung giữ thời gian ẩn khi chỉnh chữ và có Hiện lại chủ động. Gửi theo preferences của người nhận, không báo đã nhận push từ kết quả lưu.
- Targeted unit/browser tại VPS 2, Fast CI và deploy exact-SHA; không chạy Full CI. Xem docs/NOTIFICATION_COMPOSER.md.

## 1.50.1 — 2026-10-10

- Gộp Sherlock, SpiderFoot, Epieos, theHarvester, Amass thành một tiện ích OSINT với năm tab Metronic, model/job riêng và socket theo tool.
- Chuyển cấu hình mã hóa/lịch sử/menu qua script exact-SHA có checkpoint; giữ source data/backup khi gỡ năm gói cũ. Catalog chỉ có OSINT; addon khác giữ nguyên. Epieos vẫn cần API chính thức.
- Targeted unit/Mongo migration/lifecycle/browser; Fast CI trước merge, deploy checks theo SHA, không chạy Full CI.

## R8 LB-B host tooling — 2026-10-10 (core baseline 1.50.0)

- Add explicit SSH Docker transport and per-node Compose env/immutable image selection to the host controller; retain local LB-A behavior.
- Add isolated two-VPS profile, NFS/SSH runbook and targeted cross-host acceptance. Shared-file/session/addon/socket/job/app-loss and rolling/rollback tests passed against the 1.50.0 baseline; 133 light HTTP probes had zero errors.
- Replacement SHA is synthetic with unchanged core source. Production topology is unchanged; HA and infrastructure outages are not certified. Full CI was not requested or run.

## 1.50.0 — 2026-10-10

- Five installable OSINT addons with owner-isolated history, cancellation, JSON export and managed i18n. Four bounded CLI worker containers; Epieos requires an official API contract.
- Scoped native queue handler registration and release with abort propagation. Existing addons remain unchanged.

## 1.48.0 — 2026-10-09

- R8 LB-A: isolated two-node Compose profile, shared same-host volumes, HTTP balancing and Socket.IO affinity, host-only drain and immutable-image rolling/rollback controller.
- Readiness now includes drain and cached addon reconcile state; proxy trust applies consistently to HTTP and sockets. SHA/core/addon admission, all-unready 503 and reload handoff guard keep incompatible nodes outside routing.
- Targeted staging acceptance and foundation regressions run on the VPS before GitHub; Full CI remains owner-request only. Production remains one node; multi-VPS/HA and R3 full DR are not certified. Runbook: docs/LB_A_ROLLING_DEPLOYMENT.md.

## 1.47.1 — 2026-10-09

- R7 follow-up: storage lifecycle, target transition and legacy copy honor Job Queue timeout, lost lease and worker shutdown before subsequent I/O or pointer publication.
- Abort closes stalled checksum/media streams. Completed provider operations remain in the manifest for explicit resume; an already sent request can finish.
- Isolated VPS tests cover partial-copy resume, aborted activation intent recovery, purge stopping after the in-flight deletion, stream abort and lease assertions. Full CI remains owner-request only.

## 1.47.0 — 2026-10-09

- R7: đối soát local/S3/reference, manifest/checksum, missing/orphan/unclassified và báo cáo storage same-host/multi-host.
- Migration local ↔ S3 và đổi target có checkpoint/resume, source retention, local generation mới, bước kích hoạt riêng và khôi phục pointer khi gián đoạn. Giữ URL; chặn rollback nhanh sau khi file thay đổi.
- Purge cần hai lần scan cách nhau 24 giờ, manifest/xác nhận, recheck reference/hash/age và conditional remote delete; khóa lối cleanup một scan cũ.
- File Manager example 1.3.1 thêm expiry link, giữ Mongo/owner/quota/password và khóa mutation hiện có. Host kiểm expiry; không bulk-update addon.
- Admin Metronic/i18n vi/en, socket giữ draft; Credentials Center phản ánh key active target, rotation tại Storage.
- Kiểm trên VPS riêng; Fast CI/exact-SHA deploy giữ nguyên, Full CI chỉ khi được yêu cầu. Hướng dẫn/giới hạn: docs/STORAGE_LIFECYCLE.md. R8 chưa bắt đầu.

## 1.46.0 — 2026-10-08

- R6: báo cáo tương thích addon/core/dataVersion/capabilities/hash/history và trạng thái từng node trong Admin, i18n vi/en.
- Gói ZIP immutable theo digest trong Mongo; node tự hydrate/verify/reconcile revision, disable và quarantine. Thiếu/sai gói chặn cục bộ; native mutable files multi-node cần shared storage operator assertion.
- Process JSON prototype opt-in và host API nhỏ; timeout/heap/output/concurrency budgets, kill/reap và hủy lifecycle. Giữ native hiện tại là trusted in-process; không hứa OS sandbox.
- Kiểm lỗi CPU/heap/socket/timer thực, hai Node roots/Mongo riêng, migration fail/rollback, priority lifecycle và browser Admin mobile vi/en trên VPS. Không bulk-update addon production; không chạy Full CI khi chưa có yêu cầu.
- Hướng dẫn triển khai/retention và giới hạn: docs/ADDON_COMPATIBILITY_CONTAINMENT.md. R7/R8 chưa bắt đầu.

## 1.45.0 — 2026-10-08

## Full CI on explicit owner request — 2026-10-09

Remove weekly and PR/label Full CI triggers. Manual dispatch and Admin button remain; only an explicit owner request authorizes a full suite. Keep targeted VPS checks, Fast CI and deploy/readiness gates. Optional requested pre-merge Full CI matches tested SHA via run title rather than the main workflow SHA.

## VPS-first development — 2026-10-09

Record owner-selected workflow: develop and run isolated targeted tests on the VPS before committing/pushing a stable branch to GitHub. Preserve required CI, exact-SHA deployment and production data boundaries; no new runner or runtime configuration.

## CI efficiency — 2026-10-09

Avoid duplicate credential browser runners on Full CI PRs and auto-merge runners on main CI. Unrelated labels no longer cancel/restart Full CI; diagnostics retain 7 days. Required checks and deployment identity gates remain intact.

- R5: kiểm thử browser các luồng đăng ký/xác minh/quên mật khẩu, profile/session, outbox và share, dùng lại passkey/2FA/backup/addon lifecycle/Studio.
- Script các tab Hồ sơ chuyển sang file và App.t; CSP chặt trên profile, nonce đúng cho public report và trang xác minh email. Đổi nhóm CSP tải document mới để code tùy chỉnh không đi tiếp vào admin.
- Giữ lựa chọn theme System xuyên khởi tạo Metronic và theo thay đổi OS; xác nhận khi rời tên hồ sơ chưa lưu.
- Outbox dùng toast và hủy modal/listener khi rời tab; response chi tiết cũ không dựng lại modal. Giữ public/share/addon candidate ở report-only và embed được phép.

## 1.43.0 — 2026-10-08

## 1.44.0 — 2026-10-08

- R4: SLO/Capacity theo node và cluster, histogram percentile, shared backlog, CPU/RSS budgets, heartbeat/release/fallback view với i18n.
- Lịch sử node không ghi đè bucket chung; Mongo lease giữ coordinator alert và cluster history.
- Redis reconnect đối chiếu missed config/permission/session invalidation và local presence; giữ giới hạn Pub/Sub/outage explicit.
- Hai process với Mongo/Redis riêng và guest capacity report; chưa rollout load balancer.


- JavaScript frontend lõi dùng khóa i18n chung, bổ sung hơn 1.500 nội dung vào từ điển quản lý được trong Admin; bao gồm thẻ CI, quản trị, tiện ích, thông báo, tìm kiếm và studio.
- Nhúng dictionary hiện tại trước khi UI chạy, làm mới sau lưu ngôn ngữ và khi điều hướng AJAX; hỗ trợ ngôn ngữ mới, biến và fallback, không polling. Resolve bundle theo một snapshot để tránh đọc runtime locale cho từng khóa.
- Escape bản dịch trong HTML, nhúng JSON an toàn và dùng bản dịch cho thông báo push dự phòng. Giữ mã API, định dạng và tài nguyên thư viện riêng.
- Thêm kiểm tra frontend key/parity, managed override/ngôn ngữ thứ ba, nội suy/HTML và refresh; Fast CI chạy guard cho thay đổi frontend.

## 1.42.2 — 2026-10-08

- Thẻ Full CI hiển thị job/bước thất bại và link log khi FAIL, timeout hoặc hủy. Lấy đúng run/attempt; xóa lỗi khi lượt chạy thay đổi hoặc PASS.
- Không mất kết quả FAIL nếu API lấy chi tiết gặp lỗi; báo chưa lấy được bước lỗi và giữ link log. Không đưa raw log hoặc lỗi API nội bộ ra browser.

## 1.42.0 — 2026-10-08

## 2026-10-08 — Admin Full CI control (core 1.42.1)

- Thêm Chạy Full CI, cập nhật trạng thái và link log tại Hệ thống nâng cao → Quản lý cập nhật; giữ exact runtime SHA, không deploy.
- Dùng updater SSH forced-command và host GitHub token; quyền updates.write, recent auth, rate limit và audit. Chặn duplicate/pending, không mượn PASS cũ; thiếu token hiển thị hướng dẫn.
- Trạng thái Socket.IO chỉ cho người có updates.read; GitHub certification vẫn qua verifier hiện có.


## 2026-10-08 — CI cadence

- Test liên quan + Fast CI trước merge; health/readiness mỗi deploy.
- Full CI mỗi thứ Hai 04:15 Việt Nam, khi test toàn bộ hoặc PR lớn có nhãn full-ci-required; merge chờ đúng head.
- Deploy thường không dispatch Full CI; certification gắn đúng SHA và chờ lịch kiểm toàn bộ.


- R3: verify restored BSON content, source version, extracted runtime paths/content and credential decryptability; reject incomplete/duplicate recovery manifests.
- Recovery reports distinguish checksum-ready, latest-point drilled, local/offsite RPO and unmeasured full-service RTO. Offsite disabled and external escrow unverified remain explicit blockers.
- New backup manifests include release identity; independent local/offsite drill records carry point/digest/date/scope. Admin displays drill duration and aggregate evidence; CLI dr-operations.js reports/runs isolated drills.
- New scheduled jobs/runs require a valid fresh point and conservative resource preflight; preserve administrator schedules. Real copied local backup restored in an isolated Mongo container; operational full DR remains blocked on offsite/escrow/clean-host exercise.

## 1.41.1 — 2026-10-08

- Full CI explicitly dispatches Release Evidence instead of relying on a fourth/deeper workflow_run callback in the auto-merge pipeline. The host recorder waits for actual run completion before verifying outcomes; failed/cancelled runs still cannot supply PASS.
- Keep the recorder token read-only; Full CI receives Actions write solely for dispatch. Document the auto-merge callback boundary observed after #212.

## 1.41.0 — 2026-10-08

- Automate exact-SHA release evidence after deploy: live providers run on VPS, Full CI validates the checkout and production browser identity, and a post-completion workflow verifies real GitHub job outcomes before recording evidence.
- Release readiness rejects UNKNOWN identity, wrong version/SHA/environment, unverified manual browser results and stale/future evidence; failed gates create Incidents. Runtime health exposes safe release identity separately from certification.
- Share streamed provider response limits/abort between auth and smoke; enforce 64 KiB while reading and validate UTF-8/JSON.
- Manual/updater deploys run provider checks and dispatch Full CI when the host Actions token is configured; missing token blocks completion explicitly. Dashboard shows release state and uses action toasts.

## 2026-10-08 — R1 release browser synchronization

## 1.40.3 — 2026-10-08

- Verify locale data in disaster recovery archives and exclude transient locale writer locks/drafts from backups.

## 1.40.2 — 2026-10-08

- Admin language edits and custom keys now persist in locales/runtime/managed.json instead of Config. Import existing language records before deleting them, atomically write and retain locale data through Docker rebuilds and backup/restore. Shared filesystem required across app nodes.

- Browser database-health chờ socket/tải ban đầu và kết quả lọc trước assertion; Object Storage dùng locator click chờ bounding box ổn định và xác nhận tab active.
- Giữ nguyên assertion tenant/quyền/hủy/draft/listener; Credential Browser CI thêm database dashboard để bắt lỗi trước merge.
- Không đổi behavior ứng dụng hoặc core version (1.40.1).

## 2026-10-08 — R1 deployment rollback compatibility (core 1.40.1)

- Auto rollback kiểm manifest ID/checksum của artifact cũ với Mongo history thực tế trước khi reset/build/start; failed/interrupted/running/newer schema hoặc DB unavailable chặn rollback và giữ app dừng cho operator recovery.
- Startup và rollback dùng chung compatibility validator; CLI rollback check chỉ đọc, không chạy migration hoặc tự sửa history.
- Health/readiness deploy chờ tối đa 6 phút, thay 30s để phù hợp migration runner; rollback pin RELEASE_SHA của artifact cũ.
- Regression thực thi rollback shell bằng doubles và kiểm CLI với Mongo cách ly.

## 2026-10-08 — R1 Distributed Migration & Compatibility Gate (core 1.40.0)

- Apply/batch/rollback dùng lease Mongo chung, migration owner/run token/heartbeat và CAS; startup nhiều instance chỉ có một runner.
- Startup kiểm toàn bộ checksum/schema và chặn failed/interrupted/destructive/unknown; không tự replay side effect sau crash.
- Readiness thể hiện compatibility; Admin có owner/lease/phân loại và xác nhận maintenance/recovery; CLI dùng khi startup bị chặn.
- Dùng lại SystemTask/Event/Incident/Audit; giữ nguyên checksum migration lịch sử. Runbook và giới hạn native/rollback tại docs/DISTRIBUTED_MIGRATIONS.md.
- Chốt R0 DONE bằng CI/deploy/runtime/Full CI và live provider/browser evidence của PR #203.

## 2026-10-08 — R0 Async Ownership & Safe Restart (core 1.39.0)

- CoreJob/SystemTask dùng worker/run token, lease/heartbeat và expiry CAS; startup không reset công việc của node còn sống.
- Recover lease hết hạn, legacy grace, cooperative signal/idempotency contract; timeout job FAILED thay tự replay handler chưa xác nhận dừng.
- Shutdown dừng claim và drain trước Mongo disconnect; addon host cron dùng slot + execution lease chống duplicate/overlap.
- SystemTask registry cùng OperationLock giữ ngoài restore; không upsert stale completion. Migration index additive, không reset running work.
- Regression heartbeat/DB loss và hai process trên MongoDB cách ly; xem docs/ASYNC_OWNERSHIP.md cho at-least-once/native/rollback limits.

## 2026-10-07 — Nâng cấp addon Bot Telegram 1.1.0

- Mở rộng trình gửi văn bản/media, bình chọn, xúc xắc, vị trí, liên hệ, định dạng HTML/MarkdownV2 và nút inline; gửi nhiều chat trả kết quả từng đích.
- Thêm Telegram User ID chủ bot, lệnh riêng cho chủ bot, callback tương tác, lời chào và danh sách chat từ webhook; giữ cấu hình/lệnh cũ.
- Bổ sung hồ sơ bot, đề xuất quyền quản trị nhóm/kênh và kiểm tra quyền thực tế trước thao tác ghim/xóa tin, quản lý thành viên, yêu cầu tham gia và link mời.
- Giao diện Metronic có nhật ký gửi/nhận và Socket.IO riêng cho Admin; API không trả token/secret. Addon cần core >=1.19.0 và cập nhật riêng từ Thư viện Tiện ích sau deploy; không tự gửi tin hoặc thay webhook.

## 2026-10-08 — P7 browser smoke isolation follow-up (core 1.38.1)

- Chuyển Production Browser smoke sang GitHub Full CI hậu deploy; Chromium kiểm trực tiếp `https://quangit.pro` nhưng không còn chạy trong container production ít RAM/swap.
- Browser smoke dùng một page, giới hạn renderer, navigation/default timeout và hard deadline; cleanup cưỡng bức Chromium nếu close bị treo.
- `browser_public` và `browser_ci` là external SHA-bound evidence; CLI chỉ chấp nhận core version + exact deployed `RELEASE_SHA`, tránh dùng PASS của commit khác.
- Google/Facebook giữ foundation nhưng production đã chủ động tắt vì chưa đăng ký credential thật; configured-but-disabled là INACTIVE và không release-blocking.
- reCAPTCHA v2/SMTP tiếp tục live smoke trên production; Full CI lưu log public-browser riêng và disposable-DB browser matrix vẫn là regression gate.

## 2026-10-07 — External Provider & Release Smoke Matrix (core 1.38.0)

- Thêm ProviderSmoke evidence gắn core version + exact deployed commit SHA; evidence cũ/khác commit tự chuyển STALE và không thể làm release ready.
- Live smoke không đưa secret vào CI: Google OAuth invalid-grant preflight, Facebook app credential validation, reCAPTCHA/Turnstile secret validation, Telegram getMe, SMTP TLS/auth verify và S3/R2/MinIO health roundtrip.
- Production Chromium smoke kiểm desktop/mobile, vi/en, social-login visibility và CAPTCHA runtime trên domain thật; GitHub browser matrix tiếp tục kiểm auth/admin/theme/i18n bằng MongoDB test riêng.
- Thêm Admin Hệ thống → Provider & Release Smoke bằng Metronic với PASS/FAIL/STALE/INACTIVE/NOT CONFIGURED, thời gian, source, version/SHA và thao tác smoke từng provider/toàn bộ provider đang bật.
- Deploy bake RELEASE_SHA từ CI-verified SHA vào Docker image; CLI release:smoke chạy provider smoke, xem readiness và ghi browser-CI evidence sau deploy.
- Evidence chỉ lưu metadata/error đã sanitize, không lưu OAuth/access token, CAPTCHA secret, SMTP password hay S3 credential. Rollback/fallback từng provider được ghi tại docs/PROVIDER_RELEASE_SMOKE.md.
- Thêm integration regression chống leak secret/token và Chromium release matrix cho auth/admin/theme/i18n/mobile.

## 2026-10-07 — Addon Trust, Isolation & Lifecycle (core 1.37.0)

- Hoàn tất P6: addon chính thức được xác minh bằng content SHA-256 ổn định; addon upload phải có checksum allowlist, native code cần duyệt riêng và trust có thể revoke.
- Update có capability fingerprint cho permission/route/public asset/access/native/homepage/data version; approval cũ không thể áp dụng cho diff khác.
- Worker addon chạy với Node permission mode, env tối thiểu, filesystem giới hạn package + bootstrap, chặn dynamic/external require và chỉ ra Internet qua host RPC có SSRF guard + request budget.
- Resource budget gom một chỗ cho upload/body/response/runtime/memory/concurrency/host-call/network/jobs/cron; native hosted cron tự clear khi unload và job enqueue có quota/phút.
- Health theo addon: 3 lỗi trong 5 phút → quarantine riêng addon, bỏ homepage, unload, Audit + Incident; Module Registry degrade đúng addon, core và addon khác vẫn hoạt động.
- Data version/compatibility + migrate hook, update fail giữ revision cũ và dọn package stage; rollback validate trước switch.
- Admin Metronic hiển thị trust/health/budget/hash/capability diff và Validate & recover; Utility Library đánh dấu official + cảnh báo capability update.
- Regression P6: worker isolation, SSRF/network budget, crash quarantine, legacy fail-closed, upgrade fail, rollback, trust revoke/recover và Chromium mobile. Xem docs/ADDON_TRUST_ISOLATION.md.

## 2026-10-07 — Disaster Recovery & Restore Drill (core 1.36.0)

- Hoàn tất P3 với RPO mặc định 24 giờ, RTO 120 phút và DR Center ngay trong Hệ thống → Sao lưu để hiển thị trạng thái recovery point, drill và offsite thực tế.
- Backup mới có recovery.json kiểm SHA-256/byte size cho metadata, Mongo manifest, source archive và runtime archive; giữ backward compatibility với backup v2 cũ nhưng chỉ backup mới đạt đầy đủ mới được đánh dấu DR-ready.
- Runtime backup mở rộng thêm addon-data bên cạnh public/uploads và public/custom; source archive loại các runtime volume, .env, .git, node_modules và backups.
- Isolated restore verification kiểm MongoDB + source.tar.gz + files.tar.gz, chặn path traversal, symlink và special file; integration test xác nhận archive bị sửa bị chặn trước restore.
- Offsite S3/R2/MinIO có env fallback cho clean-machine recovery, AES-256-GCM, retention tự động, prune/delete và verify trực tiếp bản mã hóa mà không cần import lâu dài vào local.
- Thêm task disaster_recovery_drill theo lịch tuần, kết quả đi qua SystemTask/Audit/Event Timeline; lỗi drill dùng alert log để tạo Incident Center. CronRun đồng thời được sửa enum thiếu backup_verify.
- Thêm CLI npm run dr:restore với dry-run mặc định và confirmation bắt buộc khi apply; tài liệu runbook mất VPS, Mongo volume, object storage và rollback version tại docs/DISASTER_RECOVERY.md.
- Admin UI tiếp tục dùng Metronic: card RPO/RTO/DR-ready/Offsite, action menu chạy local/offsite drill và quản lý retention/verify/delete bản offsite.

## 2026-10-07 — CSP & Browser Security Hardening (core 1.35.0)

- Hoàn tất P2: /admin và /auth/* dùng CSP script policy chặt với nonce ngẫu nhiên theo từng request; /api cũng dùng policy chặt; bỏ hoàn toàn unsafe-eval và không còn unsafe-inline trong script-src của các khu vực bảo vệ.
- Chặn inline event handler bằng script-src-attr 'none'; chuyển các inline script cần thiết trong container/auth/footer config sang nonce và bỏ handler onload inline còn sót.
- Tách public appearance/custom code khỏi policy admin/auth; public enforce tạm giữ inline compatibility nhưng có thêm strict Content-Security-Policy-Report-Only để đo bước migration tiếp theo.
- Thêm CSP report endpoint public 32 KB, sanitize query/hash, aggregate fingerprint và sampled system log; admin đọc snapshot tại GET /api/admin/system/csp-reports.
- Giữ đúng source tối thiểu cho Google reCAPTCHA và Cloudflare Turnstile, không dùng wildcard domain.
- Thêm unit regression cho nonce/policy/report collector và Chromium regression thật cho login/register/admin; xác nhận Metronic 8.2.1 hoạt động khi không có unsafe-eval.
- Tài liệu rollout/rollback và residual risk tại docs/CSP_HARDENING.md.

## 2026-10-07 — SLO, Metrics & Capacity (core 1.34.0)

- Hoàn tất P4: thêm rolling metrics 15 phút cho Auth, Admin API, Public pages, Webhook và Job Queue với p50/p95/p99, error rate và availability.
- Capacity Center theo dõi request rate, job/webhook backlog, Socket.IO connections, event-loop lag, process RSS/heap, RAM hệ thống cùng MongoDB/Redis latency; giao diện Metronic lazy-load tại Hệ thống → SLO & công suất.
- Baseline được lưu mỗi 5 phút qua `SloCapacitySample`, quản lý retention tập trung 30 ngày; dashboard tổng hợp baseline 24 giờ trước khi thay đổi threshold/tối ưu.
- Ngưỡng SLO/capacity cấu hình được với `system.read/system.write`; vi phạm phải lặp liên tiếp mới tạo Incident, dùng fingerprint/cooldown chống trùng và tự resolve + ghi Event Timeline khi phục hồi.
- Job Queue và Webhook đo trực tiếp tại worker/delivery; static assets không đi qua request metric middleware.
- Thêm 4 load-test profile `guest/login/webhook/share` có dry-run mặc định và khóa production; thêm unit/browser regression cho routing, metric, retention, lazy-load, quyền và mobile.

## 2026-10-07 — Admin Frontend Modularization (core 1.33.0)

- Hoàn tất P5: tách `public/js/admin.js` từ khoảng 4.2k dòng thành core loader 616 dòng và 6 module `analytics`, `users`, `website`, `system`, `addons`, `security` để dễ debug và cô lập lifecycle.
- Admin shell chỉ tải `admin.js`; feature module và dependency như System Tasks, Health, Audit, Operations, Layout, Languages, Security Defense, Core Platform chỉ tải khi tab tương ứng được mở.
- Giữ grant hiện tại, API contract và deep-link `/admin?tab=...`; thêm đồng bộ URL + `popstate`, generation guard và cleanup module khi đổi tab/AJAX navigation.
- Chuẩn hóa thanh tab/refresh/card theo Metronic 8.2.1 cho mobile: nút `btn-sm`, tab ngang có scroll, spacing responsive và loading spinner thống nhất.
- Cập nhật regression test để kiểm tra kiến trúc lazy-load thay vì giả định feature code nằm trong một monolith; thêm test chống việc đưa eager scripts/monolith trở lại.

## 2026-10-07 — API Tools TTL index hotfix (core 1.32.4)

- Sửa warning Mongoose khi khởi động API Tools: WebhookBox/WebhookEvent không còn khai báo `expiresAt` đồng thời bằng `index: true` và TTL `schema.index()`.
- Giữ TTL index `expireAfterSeconds: 0` làm nguồn chuẩn duy nhất, tránh duplicate schema index mà không thay đổi thời gian lưu webhook.
- Bump bundled addon **API & Email Tools** từ `2.0.1` lên `2.0.2` để Addon Manager có thể nâng cấp package đang cài theo đúng backup/digest/rollback lifecycle.

## 2026-10-07 — Cron retention history hotfix (core 1.32.3)

- Sửa lỗi production `cron.history_failed`: job `retention_cleanup` chạy cleanup thành công nhưng `CronRun` từ chối lưu lịch sử vì enum `task` chưa có `retention_cleanup`.
- Đồng bộ enum lịch sử với `CronJob`/Retention Manager và thêm unit regression xác nhận bản ghi `retention_cleanup` validate thành công.

## 2026-10-07 — Passkey + 2FA redirect hotfix (core 1.32.2)

- Sửa regression phát hiện bởi Full CI #46: đăng nhập bằng passkey từ URL có `?redirect=/profile?tab=security` rồi qua 2FA bị rơi về `/`.
- Passkey client chuyển local redirect hợp lệ vào flow đăng nhập chung; backend passkey verify truyền `redirect` và `remember` cho `finishLogin()`.
- Trạng thái **Ghi nhớ tôi** của passkey được lưu vào sessionStorage trước khi chuyển sang 2FA/login approval để cookie policy không bị mất giữa các bước.
- Thêm unit regression assertion và xác nhận browser CTAP2 thật: enrollment/login/passkey→2FA redirect/removal **8/8 PASS**.

## 2026-10-07 — Admin audit fixes, analytics cleanup và auth UX (core 1.32.1)

- Sửa race khi chuyển tab Admin: request/render cũ không còn ghi đè tab mới, loại trường hợp khối **Thống kê truy cập** xuất hiện lặp trong tab Người dùng.
- Global/page skeleton có fail-safe 12 giây với trạng thái lỗi và nút **Thử lại**, không còn treo vô hạn khi resource/API khởi tạo bị lỗi.
- Chặn sớm các probe source/secret phổ biến như `/.env*`, `/.git`, `/@fs`, `/@id` bằng 404/no-store trước static/analytics/routes; analytics người thật loại bot, crawler, automation và lịch sử URL probe.
- Googlebot được nhận diện trước Chrome; dashboard không còn tính bot/probe vào browser/device/page/session của người dùng thật.
- Secret Google/Facebook/Telegram/CAPTCHA hiển thị bằng password input với nút Hiện/Ẩn; backend tiếp tục chỉ trả trạng thái configured, không trả secret thật.
- Đăng nhập Admin mặc định trở về `/admin`; thêm **Ghi nhớ tôi** và giữ lựa chọn xuyên 2FA/login approval. Không chọn dùng session cookie, chọn dùng persistent cookie.
- Sao lưu hiển thị tên dễ đọc, dung lượng và nút tải xuống; System Health gom lỗi 24h trùng nhau và hiển thị count, HTTP/method/path/requestId/error detail.
- Chuẩn hóa ngày giờ có số 0, Việt hóa thêm Defense/Core Platform, đổi `Other` thành `Khác`, giảm text bị cắt, thay icon thu gọn sidebar bằng SVG và sửa typo `All right(s) reversed` khi render copyright.
- Xác nhận biểu đồ traffic không có cap 800; UI làm rõ card là tổng khoảng thời gian còn biểu đồ là dữ liệu từng ngày.

## 2026-10-06 — Distributed Realtime, Presence & Rate Limit (core 1.32.0)

- Hoàn tất P1 production-grade bằng Redis cluster bridge ở realtime facade hiện có: room/user/role/permission/admin/system events phát local rồi relay cross-instance, publisher không tự replay nên không duplicate.
- Session/user invalidation được gửi qua Redis và áp dụng cả socket đang connected lẫn đang handshake trên mọi Node instance; MongoDB vẫn là nguồn sự thật của AuthSession.
- User presence và visitor online analytics replicate connect/touch/disconnect giữa các node, có presence sync khi node mới tham gia và stale TTL để dọn ghost connection.
- Production đổi `RATE_LIMIT_STORE` mặc định từ memory sang Redis; fixed-window quota dùng atomic Lua counter, fallback về memory khi Redis lỗi trừ endpoint fail-closed.
- Module Registry Realtime hiển thị Redis cluster status/event counters/rate-limit hits; Full CI thêm Redis 8.
- Regression có fake Redis unit test, Redis thật và bài hai Node process + hai Socket.IO server xác nhận room delivery, permission update, presence, session replace và shared quota.
- Hướng dẫn kiến trúc/fallback/test tại `docs/DISTRIBUTED_REALTIME.md`.

## 2026-10-06 — Release Hygiene & Reproducible Workspace (core 1.31.3)

- Hoàn tất P0 production-grade: xác định permission drift đến từ file vật lý được editor/tool tạo ở mode `0600` trong khi Git chỉ lưu `100644/100755`, nên reset không đảm bảo sửa group/other read bits.
- Deploy pin `umask 022`, tự normalize + verify toàn bộ tracked file theo Git index trước Docker build và sau rollback; file drift được báo rõ trước release.
- Thêm `npm run release:hygiene` vào release check và Fast CI để bắt permission drift, package/package-lock drift, dependency graph lệch, CI/Docker không dùng `npm ci`, host `node_modules` lọt build context và `.well-known` bị track.
- Chuẩn hóa 11 tracked file đang mode 600 trên production checkout về 644; test/release từ nay dùng clean `npm ci` workspace hoặc image thay vì host `node_modules`.
- Thêm `docs/RELEASE_HYGIENE.md` mô tả rõ source checkout, Docker build context, test workspace và runtime image.

## 2026-10-06 — Email outbox controls và lịch sử email đầy đủ (core 1.31.2)

- Sửa Message-ID của email gửi từ hàng đợi: dùng domain của địa chỉ người gửi SMTP thay cho `@outbox.local`, giúp email queue có header hợp lệ hơn khi relay ra Gmail/nhà cung cấp bên ngoài.
- Hàng đợi email có menu **Thao tác** cho mọi bản ghi: **Xem chi tiết email**, **Gửi ngay**, **Đưa lại vào hàng đợi**, **Hủy gửi** và **Xóa khỏi hàng đợi** tùy trạng thái.
- **Gửi ngay** thực hiện đồng bộ, trả kết quả SMTP ngay lập tức; khi lỗi hiển thị chi tiết mã lỗi, message, SMTP response code/command/response và lưu cùng bản ghi để chẩn đoán.
- Modal chi tiết dùng Bootstrap/Metronic, hiển thị nội dung email, trạng thái, số lần thử, lỗi và kết quả SMTP accepted/rejected/response.
- **Email đã gửi** từ phiên bản này lưu đầy đủ nội dung text/HTML kể cả email bảo mật để admin đối soát. Các email cũ đã bị che nội dung trước 1.31.2 không thể phục hồi lại phần đã xóa.

## 2026-10-06 — Admin navigation và roadmap giai đoạn mới (core 1.31.1)

- Gom **Nhật ký quản trị**, **Email đã gửi** và **Hàng đợi email** vào nhóm **Hệ thống**; giữ deep-link /admin?tab=audit, /admin?tab=emails và /admin?tab=outbox.
- Chuyển **Thông báo** và **Giao diện** vào nhóm **Website**; giữ deep-link /admin?tab=notifications và /admin?tab=layout.
- Giảm top-level Admin còn Thống kê, Người dùng, Website, Hệ thống, Hệ Thống Nâng Cao và Tiện ích; quyền truy cập từng tab con vẫn dùng grant hiện tại.
- Rà baseline production và mở roadmap production-grade mới: release hygiene, distributed realtime/rate limit, CSP hardening, disaster recovery, SLO/capacity, modular hóa Admin, addon lifecycle và provider smoke.
- Ghi nhận technical debt cần xử lý ở P0: permission drift mode 600 trên source host và node_modules host lệch release image; production image/runtime hiện healthy và dependency audit trả 0 vulnerability.

## 2026-10-06 — CAPTCHA providers, social login UI và System theme (core 1.31.0)

- CAPTCHA hỗ trợ Google reCAPTCHA v2 Checkbox, reCAPTCHA v3 và Cloudflare Turnstile; mỗi provider giữ Site Key/Secret Key riêng, secret đi qua Config encryption/Credentials Center.
- Server-side verification tách đúng provider: v2 kiểm tra success/hostname/time, v3 thêm action + score, Turnstile kiểm tra success/hostname/action/time qua Cloudflare Siteverify.
- Google/Facebook OAuth start không còn yêu cầu CAPTCHA; hai nút social nằm cùng một hàng, dùng icon Google/Facebook có sẵn trong Metronic.
- CAPTCHA vẫn áp dụng cho đăng ký, password login sau ngưỡng 4 lần sai/15 phút và Telegram OTP khi cần; CSP auth mở đúng nguồn Google/Cloudflare.
- Theme menu đổi các link `#` sang `javascript:void(0)`; lựa chọn System lắng nghe `prefers-color-scheme` và đổi light/dark theo hệ điều hành mà không reload.

## 2026-10-06 — Module Auto-Recovery Permission hardening (core 1.30.1)

- Bổ sung policy an toàn `permissions_empty → cache_rebuild` cho Permission Engine, dùng cùng Repair Tool `autoSafe`, non-destructive, risk low.
- Permission recovery chỉ chạy khi MongoDB, Config và Core Cache đều healthy; vẫn áp dụng hai lần quan sát lỗi, distributed lease, cooldown và circuit breaker hiện có.
- Cập nhật unit test/roadmap/tài liệu để allowlist production khớp thiết kế P9.

## 2026-10-06 — Module Auto-Recovery (core 1.30.0)

- Thêm Module Auto-Recovery trên foundation Module Registry + Repair Tools + SystemTask; state/cooldown/circuit breaker/lease lưu MongoDB để nhiều Node instance không chạy recovery trùng nhau.
- Chỉ Repair Tool `autoSafe: true`, non-destructive và `risk: low` được phép chạy tự động. Policy hiện tại chỉ gồm Redis reconnect và Config cache rebuild.
- Cần 2 health check lỗi liên tiếp; cooldown 5 phút; circuit breaker mở 30 phút sau 3 recovery thất bại trong cửa sổ 30 phút. Dependency không healthy thì recovery bị chặn.
- Recovery luôn chạy qua SystemTask, ghi Audit, tích hợp Incident Center; không tự restart process/container, disable addon hoặc chạy cleanup/index/media destructive.
- Admin → Hệ Thống Nâng Cao → Modules hiển thị policy, trạng thái recovery/circuit và module Manual only; thêm tài liệu MODULE_AUTO_RECOVERY.md và env `MODULE_AUTO_RECOVERY_ENABLED`.

## 2026-10-06 — Redis / Distributed Cache (core 1.29.0)

- Nâng Core Cache thành kiến trúc L1 memory + Redis L2 mà không đổi API đồng bộ của module/addon; `remember()` đọc Redis khi L1 miss rồi mới gọi producer.
- Thêm Redis Pub/Sub invalidation giữa nhiều Node instance; namespace có rebuilder được debounce và reload nguồn bền vững, tránh vòng lặp publish khi remote rebuild.
- Redis payload dùng BSON EJSON, giữ TTL còn lại khi hydrate L1; ghi Redis theo hàng đợi tuần tự từng namespace để clear/set không đảo thứ tự.
- Fail-open sang memory nếu Redis unavailable; Module Registry báo degraded thay vì làm app sập. Core Platform hiển thị trạng thái Redis, latency, hit/miss/write/invalidation.
- Docker Compose thêm Redis 8 private network, AOF everysec, healthcheck và volume `redis_data`; production mặc định `CACHE_DRIVER=redis`, development/test vẫn mặc định memory.
- Thêm dependency `redis@^6.3.0`, unit test cross-instance driver/TTL/ObjectId/invalidation và cập nhật tài liệu Core Cache/Roadmap/Project Status.

## 2026-10-06 — Rà soát bảo mật, reCAPTCHA v3 và Event Timeline (core 1.28.0)

- Nâng Google CAPTCHA từ v2 checkbox lên reCAPTCHA v3 invisible; server kiểm tra hostname, action, score, tuổi token và ngưỡng score cấu hình 0–1 (mặc định 0.5). Cấu hình thiếu Site/Secret không còn tạo trạng thái CAPTCHA nửa hoạt động.
- Đổi ngôn ngữ giữ đúng URL nội bộ hiện tại thay vì phụ thuộc Referer; siết redirect để từ chối scheme-relative, backslash và ký tự điều khiển nhằm chặn edge-case open redirect.
- Sửa trang Quản lý tiện ích ở dark theme bằng Metronic `bg-body`, `text-gray-*`, `border-gray-*`, bỏ `list-group-item` nền sáng cố định.
- P7 Event Timeline nâng cao: search/filter, request/correlation ID, actor/resource linkage, deep-link Audit/Incident/SystemTask, retention visualization và index migration; tái sử dụng CoreEvent/Event Bus hiện có.
- SystemTask phát event vòng đời có actor/resource; request context dùng AsyncLocalStorage để correlation tự động mà không truyền `req` xuyên nhiều service.
- Rà soát auth/CSRF/rate limit, SSRF transports, addon ZIP/upload/storage và command execution; không phát hiện đường khai thác trực tiếp trong các khu vực đã kiểm tra. Dependency audit phát hiện GHSA-68fv-2mgg-jv7q ở `source-map-js` 1.2.1 v�� đã nâng lockfile bằng npm lên 1.2.2; audit sau vá trả 0 vulnerability. CSP `unsafe-inline`/`unsafe-eval` vẫn là hạng mục hardening riêng vì Metronic/legacy có thể phụ thuộc.

## 2026-10-05 — Object Storage Drivers (core 1.27.0)

- Core Storage hỗ trợ S3/R2/MinIO, cấu hình mã hóa/che khóa riêng và CAS, health đọc/ghi/xóa, quyền storage.read/write; mặc định local.
- Copy local → object qua Job Queue/System Tasks, preview/xác nhận, giữ local, SHA-256 GET verification, conditional put không ghi đè xung đột, recheck actor/config và lease cho writers.
- Giữ URL /uploads, proxy GET/HEAD/ETag/range, PWA đọc remote; 404 fallback local, provider failure 503; xóa cả remote và local tránh phục sinh.
- Storage UI Metronic/App.actionMenu/SweetAlert/toast/socket cleanup giữ draft, Module Registry probe và Audit. Credentials thêm hai mục Object Storage riêng.
- Kiểm thử signed AWS SDK + MongoDB + Chrome, mở rộng browser CI trước merge. Hướng dẫn backup remote riêng, chuyển VPS/rollback/giới hạn tại docs/OBJECT_STORAGE.md và DEPLOYMENT.md.

## 2026-10-05 — Google/Facebook, OTP Telegram và CAPTCHA (core 1.26.0)

- Admin → Website → Đăng nhập và CAPTCHA: công tắc riêng, cấu hình khóa được che/mã hóa, callback URL và cài webhook Telegram có xác nhận.
- Google/Facebook Authorization Code, state/browser/PKCE/nonce/signature và provider identity validation; không ghép tài khoản chỉ vì trùng email. Liên kết/gỡ tại Hồ sơ → Bảo mật, recent auth và chặn gỡ phương thức cuối đồng thời.
- OTP Telegram thay mật khẩu theo lựa chọn của chủ repository: liên kết private chat một lần, OTP 5 phút/5 lần thử, HMAC, browser binding, quota và phản hồi không lộ tài khoản. Giữ TOTP/phê duyệt/chính sách phiên chung.
- Google reCAPTCHA v2: đăng ký và social start khi bật; đăng nhập bắt buộc sau 4 lần sai trong 15 phút. Bộ đếm MongoDB, server siteverify/hostname/expiry, CSP có điều kiện và mobile compact.
- Browser test dùng locator cuộn nút Hồ sơ vào viewport trước click; tránh hit-test loại nút ngoài màn hình trước khi cuộn trên Chrome CI.
- Thêm unique/TTL metadata models, audit/scope socket cleanup, kiểm thử provider doubles/API/browser; không thêm dependency/env/port bắt buộc. Hướng dẫn cấu hình tại docs/AUTH_METHODS.md và DEPLOYMENT.md.

## 2026-10-05 — Kiểm tra browser Credentials trước merge và chờ đóng hộp thoại

- Test chờ hộp thoại Hủy đóng hoàn toàn trước khi bấm Lưu lần tiếp theo, tránh click vào overlay đang đóng trên Chrome CI; dùng một pointer click cho action trong dropdown. Giữ nguyên kiểm tra không gọi API khi Hủy.
- Thêm Credential Browser CI trên PR thay đổi credential/điều hướng/UI liên quan, dùng Chrome và MongoDB giống Full CI; giữ log/screenshot cho chẩn đoán.
- Khi browser test lỗi, ghi selector và geometry/hit target để phân biệt click bị che, menu ẩn hoặc layout đổi; không ghi giá trị input/credential.

## 2026-10-05 — Ổn định kiểm tra menu Credentials

- Browser test chờ các refresh từ socket và response thao tác hoàn tất trước khi mở dropdown credential, rồi chọn item trong menu đang mở. Giữ đầy đủ kiểm tra Hủy/protect/update/reader/mobile/cleanup; không tăng timeout hoặc bỏ qua test.

## 2026-10-05 — Hệ Thống Nâng Cao và Secrets / Credentials Center (core 1.25.0)

- Chuyển Nền tảng lõi thành tab Hệ Thống Nâng Cao độc lập ở Admin Dashboard; giữ tab ID core và đường dẫn hiện có. Tài khoản chỉ có quyền module lõi vẫn truy cập đúng tab.
- Inventory credential SMTP/Cloudflare/Telegram/TMProxy/S3/Pusher, fixed mask, storage/source, cập nhật và trạng thái kiểm tra. Khóa máy chủ/Web Push/Webhooks có metadata quản lý riêng.
- Quyền secrets.read/write; cập nhật/thay credential hoặc mã hóa legacy trên kho Config hiện có, AES-256-GCM, chống ghi đè stale bằng CAS. Các form provider cũ ghi mã hóa qua Config; runtime giữ đọc legacy và giải mã tương thích.
- Validation provider SMTP/Cloudflare/Telegram và validation cục bộ được ghi rõ; timeout/response bound, rate limit, vô hiệu kết quả khi credential/cấu hình thay đổi. Không lưu plaintext/ciphertext/provider error trong inventory/audit/socket.
- S3 access key được che/chặn public và redacted; audit lifecycle, socket theo quyền, App.actionMenu/SweetAlert/toast, bảng 10 dòng/infinite scroll và clear password input.
- Giữ master key khi chuyển VPS; không tự xoay credential production. Cập nhật vận hành/rollback và roadmap. Xem docs/CREDENTIALS.md.

## 2026-10-05 — Ổn định kiểm tra browser sau Import / Export

- Test Webhook chờ các request/font ban đầu của Admin hoàn tất và kiểm tra nút tab tại vị trí click trước thao tác, tránh click lệch khi hàng tab đổi dòng. Giữ đầy đủ kiểm tra CRUD/Hủy/reader/mobile; không tăng timeout hoặc bỏ qua test.

## 2026-10-05 — Data Import / Export Center (core 1.24.0)

- Tab Nhập / Xuất dữ liệu: gói JSON 2 MiB/500 mục, chọn resource, file/textarea, validation/dry-run và bảng trước/sau. Bắt buộc preview trước apply; Hủy không ghi dữ liệu.
- Safe config allowlist, roles tùy chỉnh, Feature Flags đang hoạt động, website text/theme/language/announcement và safe layout blocks. Không chuyển credentials, built-in roles hoặc Trash; layout chỉ lưu draft qua Site Studio.
- Quyền transfer.read/write + quyền resource, plan actor/expiry/one-use, preflight fingerprint và timestamp/revision CAS. Shared backup lease ngăn chạy đồng thời; báo partial result khi conflict sau preflight.
- SystemTask + Audit metadata, cache refresh/Event Bus, account socket; preview TTL 10 phút, metadata sau apply 24 giờ, clear payload khi hoàn tất hoặc restart gián đoạn.
- Cập nhật vận hành và roadmap; kiểm thử MongoDB, quyền/IDOR/concurrency/partial failure, draft-only và browser/mobile. Xem docs/DATA_TRANSFER.md.

## 2026-10-05 — Trash / Soft Delete / Restore Center (core 1.23.0)

- Admin → Nền tảng lõi → Thùng rác: snapshot an toàn, actor/resource/time, lọc resource, khôi phục và xóa vĩnh viễn; trash.read/write và quyền resource riêng.
- Feature Flags chuyển sang soft delete atomic; cache/list bỏ bản ghi đã xóa, unique key được giữ đến khôi phục/xóa vĩnh viễn. Giữ ID/cấu hình đầy đủ ngay trong nguồn; deletion UUID ngăn request cũ tác động vào lần xóa mới.
- Native addon host.trash.register chỉ nhận model thuộc namespace addon, owner ObjectId; API tài khoản cách ly chủ dữ liệu, registry MongoDB vẫn tồn tại khi addon tắt. Khôi phục cần addon đang bật.
- Retention trash mặc định 30 ngày, dùng scheduler retention_cleanup hiện có, batch 500/tối đa 10000 mỗi resource/lượt; không TTL xóa nguồn ngoài vòng kiểm tra. Audit và Socket.IO theo quyền/tài khoản.
- Kiểm thử race restore/purge, quyền/IDOR, dữ liệu đầy đủ, reserved key, addon unload/reload, retention và trình duyệt/mobile. Xem docs/TRASH.md.

## 2026-10-05 — API Management Center (core 1.22.0)

- Thêm tab Quản lý API trong Nền tảng lõi; quyền api.read/api.write, bộ lọc tài khoản/scope/trạng thái và bảng tải 10 dòng mỗi lần.
- Dùng lại key qit_, scope, expiry và kiểm tra quyền tài khoản; tạo/sửa/xoay/thu hồi, key thô chỉ trả lúc tạo/xoay. Xoay atomic trên cùng ID giữ quota/lịch sử; thu hồi giữ metadata với hash vô dụng.
- Quota theo key 120 request/phút mặc định, cấu hình 1–10000; MongoDB atomic chia sẻ giữa replicas, RateLimit/Retry-After và 503 khi quota store lỗi. Giữ giới hạn IP chung 360 request/phút.
- Thống kê requests/lỗi/429/thời gian trung bình và lần dùng cuối; hourly history TTL 30 ngày, không lưu request body/query/header/khóa. Socket.IO theo quyền và account, audit đầy đủ lifecycle cả trang bảo mật.
- Kiểm thử MongoDB đồng thời, quyền/IDOR/owner disabled/expiry/revoke/rotation, usage/audit/TTL, quota fail-closed và trình duyệt/mobile. Xem docs/API_MANAGEMENT.md.

## 2026-10-05 — Giới hạn kiểm tra Database Health (core 1.21.0)

- Dashboard chỉ kiểm tra index của model đang đăng ký trong runtime, không require thêm model khiến Mongoose tự tạo collection/index trong thao tác đọc. Repair Tools vẫn giữ registry đầy đủ cho thao tác sửa chủ động.
- Xóa cache số liệu database sau sửa index để dashboard cập nhật ngay cả trong khoảng cooldown 10 giây.

## 2026-10-05 — Database & Index Health (core 1.21.0)

- Thêm dashboard collection/document/data/storage/index size, ping, kết nối và operation rate từ MongoDB instance. Permission database.read, realtime theo quyền, không AJAX polling.
- Lấy mẫu mỗi 5 phút; lịch sử theo giờ 30 ngày có TTL và unique bucket, tăng trưởng 24 giờ, giới hạn quét metadata và báo thiếu số liệu/quyền.
- Dùng lại Repair Tools/SystemTask/Audit cho sửa index; option conflict chặn sửa TTL khi unique/sparse/collation/partial filter không tương thích. Không drop index dư.
- Kiểm thử MongoDB, phân quyền API/socket, lịch sử, thiếu quyền serverStatus và trình duyệt/mobile. Xem docs/DATABASE_HEALTH.md; phần 4 được ưu tiên theo yêu cầu, API Management Center và Trash/Restore chưa bắt đầu.

## 2026-10-05 — Giữ menu Webhook khi đồng bộ realtime (core 1.20.0)

- Không dựng lại bảng endpoint/delivery khi dữ liệu không đổi, giữ menu đang mở và chi tiết đã mở khi Socket.IO đồng bộ lại.
- Kiểm thử trình duyệt xác minh menu còn mở sau refresh theo socket; chờ đúng vùng click khi có toast/Popper.

## 2026-10-05 — Webhook Platform (core 1.20.0)

- Thêm Admin → Nền tảng lõi → Webhooks: endpoint CRUD, subscription, bật/tắt, gửi thử, đổi secret hiển thị một lần, lịch sử và replay.
- Ký HMAC-SHA256, secret AES-GCM, delivery qua Job Queue với backoff/dedupe; phục hồi CoreEvent pending và delivery chưa có job sau gián đoạn. HTTP kiểm tra DNS/IP công khai, không follow redirect; timeout 1–30 giây, envelope 8 KiB, response 1 MiB.
- Quyền webhooks.read/write, audit, Socket.IO theo quyền, Module Registry health và retention delivery 30 ngày. Bổ sung kiểm thử API/MongoDB/chữ ký/retry/phục hồi và trình duyệt/mobile; cập nhật trạng thái và roadmap, phần tiếp theo là API Management Center.
- Xem docs/WEBHOOKS.md để xác minh chữ ký, giới hạn và cơ chế giao ít nhất một lần; DEPLOYMENT.md bổ sung yêu cầu vận hành/giữ khóa.

## 2026-10-04 — Sửa chẩn đoán SMTP độc lập (core 1.19.0)

- Preflight CLI đọc trạng thái SMTP từ cấu hình MongoDB khi chưa có cấu hình trong tiến trình; tránh báo thiếu SMTP trên VPS đã cấu hình qua Admin. Báo cáo chỉ chứa trạng thái, không chứa host hoặc credential.

## 2026-10-04 — Đối chiếu hướng dẫn CI và triển khai (core 1.19.0)

- Đồng bộ `DEPLOYMENT.md` với CI nhanh theo file thay đổi, Auto Merge, kiểm tra cú pháp tại VPS và Full CI sau triển khai; ghi rõ cách chạy Full CI thủ công và gate CI của updater.
- Sửa hướng dẫn đồng bộ ba tệp runtime và bỏ bước tạo nhánh kiểm tra rollback không còn được workflow CI kích hoạt.

## 2026-10-04 — Hướng dẫn cài đặt và chuyển VPS

- Cập nhật `DEPLOYMENT.md` bằng tiếng Việt: cài hệ thống lõi trên VPS Ubuntu mới, Docker/GitHub/env, HTTPS, admin đầu tiên, SMTP, passkey và kiểm tra vận hành.
- Bổ sung quy trình chuyển MongoDB cùng các volume file, giữ khóa mã hóa, kiểm tra trước đổi DNS, cấu hình triển khai/updater và phục hồi/rollback.
- Lưu quy tắc cập nhật hướng dẫn trong cùng PR khi yêu cầu cài đặt thay đổi vào `AGENTS.md`; liên kết tài liệu từ `RELEASE.md`.
- Ổn định thao tác kiểm thử trình duyệt passkey bằng locator khi danh sách được thay thế qua Socket.IO; giữ nguyên các kiểm tra xác thực và yêu cầu CI bắt buộc.

## 2026-10-04 — Studio giao diện và nâng cấp vận hành (core 1.19.0)

- Studio sửa Header/Footer/Trang chủ, HTML đầy đủ, CSS/JS/head, thiết kế, CSP domain, menu, trang `/p/<slug>`/SEO/quyền xem và tài nguyên công khai. Thêm sửa trực quan, khối mẫu, kéo/di chuyển khối, responsive preview, tìm/thay, phím tắt, tự lưu, nhập/xuất JSON. Admin có toàn quyền mã trình duyệt, không chạy nội dung thành EJS/Node trên server.
- CSS/JS theo quy trình nháp/xem trước/xuất bản; preview có sandbox riêng, Hủy ở cả hai bước xuất bản chưa gửi mutation. CAS tránh ghi đè giữa các phiên, lịch sử ở collection riêng không cắt 10 phiên bản; phục hồi chỉ đổi nháp. Volume CSS/JS cũ vẫn được đọc làm dữ liệu ban đầu. Giới hạn body riêng `STUDIO_BODY_LIMIT` mặc định 16 MiB; document vẫn tuân theo giới hạn BSON của MongoDB.
- Cấp grant quản trị riêng cho User/Moderator, kiểm tra HTTP/socket theo phân hệ; Admin giữ toàn quyền. Đổi role/grant, phục hồi và triển khai/rollback cần xác thực gần đây. Đổi quyền thu hồi phiên.
- API key có scope, hạn dùng, xoay khóa nguyên tử, quản lý ở Hồ sơ → Bảo mật; API core v1/OpenAPI yêu cầu cả scope và quyền tài khoản hiện tại. Khóa cũ mặc định `profile.read`.
- Sửa backup/restore chồng nhau bằng DB lease và chặn/chờ ghi; backup thêm archive tệp lõi/checksum, phục hồi DB hoặc DB+tệp với checkpoint và thu hồi mọi phiên. Thêm S3/R2/MinIO với archive AES-256-GCM, nhập archive kiểm tra trước phục hồi; không tự xóa bản ngoài VPS theo retention local. Kiểm tra phục hồi DB tạm và cron `backup_verify`.
- Thư quên mật khẩu trả phản hồi trung tính cả khi SMTP lỗi. Outbox mã hóa/thử lại/hết hạn, quản trị thử lại/hủy, SMTP timeout. Setup có lease 5 phút tự phục hồi khi chưa có tài khoản. Sửa ghi CSS/JS legacy đồng thời bằng tệp tạm riêng.
- Preflight CLI/Admin, JSON chẩn đoán bỏ credential và monitor tùy chọn cho disk/RAM, SSL, backup/offsite quá hạn, email lỗi. Cập nhật qua Socket.IO theo quyền, không polling trình duyệt.
- CI chạy trên `main`; production đợi CI thành công và triển khai đúng SHA đã kiểm tra. Updater/thủ công kiểm tra CI bằng token GitHub chỉ đọc trên host; bổ sung helper PHP vào runtime. Cập nhật hướng dẫn VPS, env/Compose, quyền DB kiểm tra, khóa backup, phục hồi và tài liệu Studio/API trong cùng phát hành.


## 2026-10-04 — Đăng nhập bằng passkey (core 1.18.0)

- Thêm WebAuthn vào lõi: đăng nhập bằng passkey trên thiết bị/điện thoại hoặc khóa bảo mật, yêu cầu xác minh người dùng. Dùng SimpleWebAuthn, khóa công khai và user handle ngẫu nhiên; không lưu dữ liệu sinh trắc học.
- Hồ sơ → Bảo mật quản lý tối đa 10 passkey: thêm, đổi tên, xóa, xem ngày tạo/lần dùng cuối. Thêm/xóa xác nhận mật khẩu hiện tại và TOTP/mã khôi phục nếu bật 2FA. Xóa giữ phiên hiện tại, thu hồi các phiên khác và hủy đăng nhập đang chờ dùng passkey đã xóa.
- Dùng cùng chính sách khóa/quyền/email/buộc đổi mật khẩu, 2FA, phê duyệt đăng nhập và một/nhiều phiên hiện có. Mật khẩu và khôi phục tài khoản vẫn hoạt động. Chế độ bảo trì cho phép admin dùng passkey qua admin lane.
- Challenge WebAuthn chỉ dùng một lần, hết hạn sau 5 phút, ràng buộc trình duyệt và phiên đăng ký. Kiểm tra origin/RP ID từ APP_URL/site_url, chữ ký, user verification và cập nhật bộ đếm nguyên tử. Giới hạn theo IP và theo số passkey với index duy nhất; từ chối nguồn chéo/đăng nhập bằng passkey đã xóa.
- Danh sách passkey đồng bộ Socket.IO riêng cho chủ tài khoản, dọn listener khi rời tab; ghi nhật ký hoạt động cá nhân, thông báo qua toast. Cancel/Escape của hộp thoại không gửi thao tác API.
- Thêm kiểm thử ES256 thực với MongoDB/HTTP và kiểm thử trình duyệt CTAP2 cho tạo/đăng nhập/2FA/đổi tên/xóa/hủy. CI chạy bắt buộc cùng kiểm tra phát hành. Hướng dẫn tại `docs/PASSKEYS.md`.

## 2026-10-04 — Sửa lỗi lõi P1/P2 (core 1.17.1)

- Thống nhất chính sách tài khoản cho HTTP, API key và Socket.IO. Đổi quyền/trạng thái/quyền đăng nhập thu hồi bền vững phiên cũ; bật lại tài khoản không khôi phục phiên đã thu hồi.
- Đăng xuất, đổi/đặt lại mật khẩu và đổi 2FA thu hồi ngay kết nối tương ứng; giữ phiên hiện tại khi được phép. Buộc đổi mật khẩu chặn kênh realtime riêng; phiên hết hạn tự rời kênh và đóng cả SSH đang bắt tay/đang hoạt động.
- Token xác minh email/đặt lại mật khẩu được tiêu thụ nguyên tử, chỉ một yêu cầu đồng thời thành công.
- Cron dùng runId/chủ sở hữu, khóa 120 giây và heartbeat 20 giây. Phục hồi khóa hết hạn/các lần chạy cũ bị ngắt, ghi lịch sử thất bại, không ghi đè kết quả của chủ sở hữu mới. Shutdown chờ tối đa 5 giây cho tác vụ đang chạy.
- Trang đăng nhập có gửi lại email xác minh bằng email/tên đăng nhập. Phản hồi trung tính trước khi tra tài khoản/gửi SMTP; giới hạn theo IP/định danh và thời gian chờ 60 giây trên tài khoản; link cũ bị vô hiệu hóa.
- Web Push gửi đến mọi thiết bị có phiên hợp lệ khi bật nhiều phiên; thu hồi một phiên chỉ loại đăng ký của phiên đó. Chế độ một phiên vẫn áp dụng con trỏ phiên hiện hành.
- Backup mới lưu SHA-256 và kích thước từng file. Kiểm tra đủ file, EJSON, số bản ghi, kích thước/checksum trước khi tạo checkpoint hoặc ghi DB. Backup v2 cũ vẫn kiểm tra dữ liệu/số bản ghi và hiển thị rõ khi không có checksum.
- Thêm kiểm thử hành vi với MongoDB/Socket.IO cho thu hồi quyền/phiên, hết hạn, token đồng thời, gửi lại xác minh, push nhiều thiết bị, phục hồi/gia hạn khóa cron và khôi phục backup giữ đúng kiểu BSON.

## 2026-10-04 — Nhật ký thay đổi quản trị (core 1.12.12)

- Lưu giá trị trước/sau và từng trường đã đổi cho cấu hình, website/SMTP, quyền/trạng thái tài khoản, 2FA và cài/cập nhật/bật/tắt/phân quyền/gỡ tiện ích.
- Che bí mật trước khi lưu, bao gồm cấu hình key/value và credential trong URI; nhật ký cũ tiếp tục đọc được và được lọc khi trả về.
- Admin xem chi tiết, lọc theo tài nguyên/hành động/người thực hiện/đối tượng/thời gian và tải thêm bằng cursor.
- Bản ghi mới được nối vào danh sách qua sự kiện Socket.IO riêng cho admin; đồng bộ khi kết nối lại, không polling và hủy listener khi rời tab.

## 2026-10-03 — Trung tâm sức khỏe hệ thống (core 1.12.11)

- Thêm tab Sức khỏe hệ thống trong Admin: ping MongoDB, SMTP, Socket.IO, dung lượng hệ thống file ứng dụng, phiên bản/uptime/bộ nhớ và lỗi/cảnh báo trong 24 giờ gần đây.
- Snapshot có giới hạn thời gian, cache và gom kiểm tra đồng thời; máy chủ gửi qua Socket.IO mỗi 30 giây chỉ khi có admin đang xem, đồng bộ khi kết nối lại và hủy theo dõi khi rời tab/ẩn trang. Không AJAX polling.
- SMTP hiển thị rõ chưa cấu hình/chưa kiểm tra; kiểm tra kết nối và xác thực theo yêu cầu, không gửi thư. Có timeout, giới hạn tần suất và không trả host/tài khoản/mật khẩu hoặc lỗi thô.
- Endpoint và đăng ký socket chỉ dành cho admin. Health/readiness công khai vẫn giữ dữ liệu tối thiểu cho vận hành.

## 2026-10-03 — Cập nhật liên tục qua Socket.IO (core 1.12.10)

- Ghi quy tắc dùng Socket.IO cho cập nhật liên tục trong AGENTS.md; HTTP dùng cho tải ban đầu, thao tác và đồng bộ một lần khi kết nối lại.
- Bỏ AJAX polling thông báo và log hệ thống; log vẫn nối thêm, đồng bộ theo cursor khi socket kết nối lại và hủy listener khi rời tab/trang.
- Menu & Đặt món 1.8.2 nhận sự kiện tạo/cập nhật đơn, giữ tự nhận đơn và giọng đọc; không gọi API mỗi 5 giây. Sự kiện chỉ chứa ID/trạng thái, gửi cho nhân viên đã đăng nhập.
- API & Email Tools 2.0.1 / Webhook Tester 1.0.1 nhận sự kiện theo chủ endpoint, đồng bộ khi kết nối lại và hủy listener khi rời trang; không polling mỗi 5 giây.

## 2026-10-03 — Tự động hoàn tất đăng nhập sau phê duyệt (core 1.12.9)

- Trang chờ nhận trạng thái qua Socket.IO và chuyển hướng sau khi phiên trước chấp nhận; không cần bấm Tiếp tục. Nhập mã email vẫn hoạt động.
- Không gọi AJAX định kỳ để kiểm tra; kênh socket kiểm tra challenge, IP và trình duyệt, đồng bộ lại khi kết nối lại. API chỉ cấp cookie sau khi được chấp nhận.
- Dùng chung một request để tránh đua giữa nhập mã và hoàn tất tự động; dừng khi từ chối/hết hạn và giữ đường dẫn chuyển hướng ban đầu.

## 2026-10-03 — Bổ sung mẫu email hệ thống (core 1.12.8)

- Admin → Website → Mẫu email có cảnh báo đăng nhập, mã phê duyệt đăng nhập và kiểm tra SMTP; sửa tiêu đề/nội dung, xem trước và lưu qua AJAX.
- Các luồng gửi thực tế dùng mẫu đã lưu; bổ sung biến IP, thiết bị và mã phê duyệt. Mẫu cũ tiếp tục được giữ nguyên.
- Mã phê duyệt bắt buộc có trong nội dung, không được đưa vào tiêu đề và không lưu mã trong lịch sử email.

## 2026-10-03 — Luồng bảo mật và phê duyệt đăng nhập (core 1.12.7)

- Chuyển Bảo mật đăng nhập xuống cuối tab; bấm Lưu mới mở modal xác nhận mật khẩu, Hủy không gửi thay đổi.
- Thông báo yêu cầu chỉ hiển thị nội dung ngắn, có Chấp nhận / Từ chối / Chi tiết; đồng bộ trạng thái đã xử lý và hết hạn.
- Trang phê duyệt riêng hiển thị thiết bị, IP, thời gian, hạn và trạng thái, giới hạn đúng chủ tài khoản.

## 2026-10-03 — Cấu hình một/nhiều phiên đăng nhập (core 1.12.6)

- Admin → Website → Cơ bản có công tắc chỉ một phiên đăng nhập, mặc định bật. Tắt cho phép các phiên cũ tiếp tục; bật lại giữ phiên còn hiệu lực mới nhất của từng tài khoản.
- User → Bảo mật có danh sách mọi phiên còn hoạt động và nút đăng xuất từng phiên, kể cả phiên hiện tại; lịch sử 5 lần đăng nhập vẫn được giữ riêng.
- Thu hồi phiên đúng tài khoản, ngắt socket của đúng phiên và không khôi phục phiên đã bị thay thế khi chuyển chế độ.

## 2026-10-03 — Bảo mật đăng nhập user (core 1.12.5)

- Tab Bảo mật có bật/tắt cảnh báo và phê duyệt đăng nhập; đổi thiết lập yêu cầu mật khẩu hiện tại.
- Cảnh báo qua trung tâm thông báo và email nếu đã cấu hình SMTP. Phê duyệt qua phiên hiện tại hoặc mã email 10 phút, tối đa 5 lần thử; 2FA vẫn hoàn tất trước bước phê duyệt.
- Chỉ cấp phiên mới sau khi được chấp thuận; từ chối/hết hạn không đăng xuất phiên cũ. Giữ quy tắc một phiên hoạt động.
- Lưu bền vững 5 lần đăng nhập thành công mới nhất với thiết bị/trình duyệt, IP, thời gian và trạng thái phiên.

## 2026-10-03 — Profile cá nhân (core 1.12.4)

- Thêm tiện ích Profile cá nhân với avatar riêng, tên/nghề nghiệp, giới thiệu, thông tin tùy chỉnh, liên kết, các khối kinh nghiệm/dự án, kỹ năng và video YouTube.
- Form thêm/sửa/xóa, ẩn và sắp xếp từng mục; ảnh được thu nhỏ trước khi lưu. Link YouTube tự chuyển thành iframe, có tự phát tắt tiếng và phát lặp lại.
- Mỗi tài khoản có bản nháp và trang công khai riêng; xem trước riêng tư, chỉ xuất bản mới thay đổi nội dung công khai. Kiểm tra phiên bản để tránh ghi đè từ cửa sổ cũ.
- Quản trị viên có thể đặt Profile đã xuất bản làm trang chủ như Menu & Đặt món; chọn Profile bằng thao tác trên form, không nhập ID tài khoản. Tắt/gỡ tiện ích trả về trang mặc định; ngừng công khai Profile đang làm trang chủ cũng bỏ lựa chọn đó.

## 2026-10-03 — Banking API trực tiếp (core 1.12.3)

- Banking 1.1.0 gọi trực tiếp Techcombank và Vietcombank theo app cũ, bỏ cấu hình URL/khóa connector. MB giữ dữ liệu cũ và dừng tác vụ nền.
- TCB đăng nhập bằng Chromium, xác nhận trên ứng dụng, refresh token, số dư và lịch sử; VCB đăng nhập CAPTCHA/Smart OTP, số dư/lịch sử và chuyển khoản nội bộ/NAPAS.
- Tạo khóa client VCB mới, mã hóa phiên và OTP khi lưu; xác minh người nhận trước OTP, không tự gửi lại xác nhận khi kết quả chưa rõ. Bổ sung đối soát thủ công có audit.
- Nâng cấp giữ tài khoản/lịch sử, yêu cầu đăng nhập lại và hủy bản nháp connector chưa xác nhận. Docker bổ sung Chromium. Hướng dẫn và giới hạn tương thích giao thức cũ ở docs/BANKING_ADDON.md.

## 2026-10-03 — Banking dưới dạng tiện ích (core 1.12.2)

- Thêm Banking 1.0.0 vào Thư viện Tiện ích, hỗ trợ Techcombank, MB và Vietcombank qua connector cấu hình riêng bằng form; core không nạp router/model/tác vụ banking khi chưa cài/bật.
- Quản lý tài khoản riêng theo người dùng, đăng nhập/OTP, số dư, lịch sử có chống trùng và hai tùy chọn tự làm mới/tự đồng bộ; mã hóa khóa API, mật khẩu và phiên bằng khóa bảo mật hiện có.
- Chuyển khoản qua tạo lệnh → kiểm tra người nhận/số tiền → xác nhận OTP; chống gửi trùng, hủy lệnh chưa xác nhận và đối soát kết quả chưa chắc chắn. Không tự chuyển khoản trong tác vụ nền.
- Gỡ bỏ phụ thuộc web scraper, khóa captcha và mã RSA/AES giao thức ngân hàng cũ; không nhập tự động dữ liệu SQL hoặc bí mật từ ứng dụng cũ. Hợp đồng connector và hướng dẫn ở `docs/BANKING_ADDON.md`.

## 2026-10-03 — Trung tâm thông báo

- Thiết kế lại danh sách thông báo: avatar người gửi/logo website, dấu chấm chưa đọc, trạng thái hộp thư và bố cục gọn trên điện thoại, hỗ trợ nền sáng/tối.
- Bấm toàn bộ thông báo để tự đánh dấu đã đọc rồi chuyển tới liên kết nội bộ; lỗi lưu trạng thái giữ người dùng tại hộp thư để thử lại. Thông báo không có liên kết chỉ đánh dấu đã đọc.
- Hiển thị thời gian tương đối như “5 phút trước”, “1 giờ trước”; giữ thời gian đầy đủ trong tooltip và cập nhật mỗi phút.
- Lưu người gửi phía server từ tài khoản quản trị đang đăng nhập, chỉ trả tên/avatar; thông báo tự động và thông báo cũ thiếu người gửi dùng logo hệ thống.

## 2026-10-03 — Key bản dịch mới và form lệnh Telegram

- Admin → Ngôn ngữ: thêm key mới bằng form, nhập bản dịch cho từng ngôn ngữ; key độc lập như `system` cùng tồn tại với nhóm `system.*`.
- Kiểm tra key trùng, tên key, độ dài và biến mẫu; lưu toàn bộ key/bản dịch ban đầu trong một bản ghi, chống ghi đè khi quản trị viên tạo key đồng thời.
- Bot Telegram 1.0.1: thay JSON cấu hình lệnh bằng input lệnh/mô tả, textarea nội dung trả lời và nút thêm/xóa; giữ danh sách rỗng và token hiện có.

## Hợp nhất thật 40 công cụ Internet — 2026-10-03

## 2026-10-03 — Trình sửa ngôn ngữ bằng form

- Thay ô JSON bằng input/textarea từng bản dịch với khóa chỉ đọc, văn bản tham khảo, tìm kiếm, lọc và phân trang; giữ giá trị đang nhập khi đổi trang.
- Thêm nút thêm/sửa/xóa, sao chép và hủy thay đổi; xác nhận trước khi bỏ bản nháp.
- Kiểm tra các biến mẫu tại client và server, giới hạn giá trị và từ chối khóa lạ/trùng; ô trống dùng bản dịch dự phòng.


## 2026-10-03

- Admin Dashboard: thêm quản lý/thêm/sửa/xóa ngôn ngữ và bản dịch, dùng kho Config hiện có; bảo vệ ngôn ngữ mặc định/cuối cùng.
- Bộ chọn ngôn ngữ động chuyển xuống footer và hiển thị lựa chọn hiện tại trên các trang xác thực.
- Thêm addon Bot Telegram: cấu hình riêng, lệnh tự động trả lời, webhook xác thực bằng secret header, chống update trùng, gửi tin và xem tin nhắn gần đây.

- Thay lớp nhóm giao diện bằng 7 addon composite thực + Internet Toolbox: mỗi Tiện ích có một manifest, một package, một trạng thái cài/bật/tắt và một bản ghi Addon.
- Website Monitor giờ là một addon duy nhất chứa Uptime và DNS/SSL dưới dạng chức năng nội bộ.
- Migration tự backup addon cũ, gộp trạng thái menu nhanh, giữ nguyên namespace dữ liệu native và xóa registration/package thành phần sau khi composite kích hoạt thành công.
- Các addon thành phần cũ không còn được liệt kê/cài trực tiếp từ Thư viện Tiện ích.
- Xóa route/view/JavaScript của cơ chế nhóm ảo cũ.

## Thư viện Tiện ích & nhóm công cụ — 2026-10-02

- Đổi “Tiện ích mẫu” thành “Thư viện Tiện ích”, bổ sung tìm kiếm, giao diện danh sách ngang và switch bật/tắt ngay sau khi cài.
- Hợp nhất 40 công cụ Internet thành 8 nhóm hiển thị cho người dùng; vẫn giữ 40 package thành phần bên dưới để không mất dữ liệu, cấu hình và khả năng cập nhật độc lập.
- Domain, DNS & Network có kiểm tra tổng hợp một lần: WHOIS/DNS, SSL/TLS, IP Lookup, HTTP, redirect, TCP và port.
- Website Inspector có kiểm tra tổng hợp Meta/Open Graph, robots/sitemap, công nghệ và screenshot từ một URL.
- Trang /addons có switch Hiện/Ẩn tại menu nhanh; menu nhanh và trang Quản lý tiện ích hiểu đường dẫn của nhóm.

## Internet utilities Part 9 — 2026-10-02

- Thêm 4 addon độc lập: IP/Subnet Calculator, DNS/SSL Monitor, Website Screenshot và Website Source Viewer.
- Subnet Calculator tính IPv4/CIDR hoàn toàn client-side; Source Viewer giới hạn 512 KiB và chỉ render text; Screenshot kiểm tra URL public trước khi gửi URL cuối tới image.thum.io để dựng ảnh.
- DNS/SSL Monitor chạy nền theo tài khoản, theo dõi A/AAAA/NS và fingerprint/thời hạn SSL, lưu tối đa 50 event và gửi notification khi cấu hình thay đổi, kiểm tra lỗi/phục hồi hoặc chạm mốc hết hạn 14/7/3/1/0 ngày.
- Các route web dùng native addon isolation, auth/rate limit và transport SSRF-safe; giao diện dùng Metronic, btn-sm, App.actionMenu/App.toast/App.confirm.

## Internet utilities Part 8 — 2026-10-02

- Thêm 4 addon độc lập: Meta Tag / Open Graph Checker, Robots.txt & Sitemap Checker, Website Technology Detector và User-Agent Parser.
- Ba công cụ website dùng native addon riêng, giới hạn response 1 MiB, timeout/redirect có giới hạn, resolve IP công khai trước khi kết nối và kiểm tra lại mỗi redirect để chặn localhost/private/reserved network.
- Meta Checker đọc SEO/social metadata và headers; Robots/Sitemap phân tích crawler rules và sitemap; Technology Detector chỉ hiển thị dấu hiệu + confidence/evidence; User-Agent Parser xử lý hoàn toàn trong trình duyệt.
- Giao diện dùng Metronic/Bootstrap, btn-sm, action menu và toast theo quy ước UI hiện tại.

## Sắp xếp quản trị quán và duyệt góp ý — 2026-10-01

- Gộp đơn hàng và tự nhận: hai switch tự nhận/tự đọc độc lập, cập nhật khi đang xem Đơn hàng.
- Chuyển giọng đọc và QR bàn vào Cài đặt Quán, góp ý xuống cuối Thống kê.
- Admin bật/tắt từng góp ý trên trang chủ; mặc định ẩn, chỉ xuất bản nội dung món/sao/góp ý, không công khai dữ liệu đơn hoặc liên hệ. Cập nhật addon food-order 1.5.0.

## Cài đặt giọng đọc đơn — 2026-10-01

- Cho chọn giọng đọc trên thiết bị, tự cập nhật danh sách giọng và lưu lựa chọn riêng trên trình duyệt.
- Đổi nút đọc thử thành bật/tắt giọng; dừng âm thanh đang đọc khi tắt, giữ trạng thái khi chuyển tab.
- Không tự dùng giọng sai ngôn ngữ khi thiếu tiếng Việt; hiển thị hướng dẫn chọn/cài giọng. Cập nhật addon food-order 1.4.1.

## Nhận đơn tự động — 2026-10-01

- Thêm tab tự nhận đơn mới khi trang đang hiển thị, cập nhật mỗi 5 giây và qua thông báo realtime.
- Đọc thông báo tiếng Việt bằng trình duyệt: món, số phần, topping mỗi phần, bàn/số điện thoại và nơi nhận.
- Có nút bật/đọc thử; dừng tự nhận khi rời tab hoặc ẩn trang. Cập nhật ZIP addon cho bản đã cài.

## Upload, Moderator và trình sửa giao diện

- Thêm role Moderator và quyền addon cấu hình bởi Admin, kiểm tra nhất quán tại API/trang/menu.
- Thêm addon Upload / Quản lý file riêng theo tài khoản, hạn mức và tải xuống attachment an toàn.
- Thêm trình sửa HTML header/footer/homepage, bản nháp, xem trước sandbox, xuất bản và khôi phục 10 phiên bản.
- Bổ sung kiểm thử phân quyền, IDOR, CSRF, quota, lọc HTML và xử lý xung đột bản nháp.
- Đồng bộ kiểm thử avatar trang chủ với cấu hình logo đã có trên main.

# Changelog

## 1.49.0 — 2026-10-09

- Add Admin Load Balancing inventory, live node telemetry, controller readiness/routing and operation history.
- Add guarded balancing/single-primary mode, readiness sync, drain and pinned-image resume through the existing forced-command host agent.
- Require dedicated permissions, recent authentication and revision checks; refuse an unprepared controller. Inventory does not provision servers or change proxy/storage/secrets.


## 1.12.1 — Fix menu save payload failures — 2026-10-02

- Initialize cookie, localization and API response helpers before body parsing so oversized JSON/form requests return localized 413 JSON instead of crashing into 500. Malformed JSON returns 400.
- Allow up to 16 MiB JSON specifically for PUT /api/addons/food-order/menu; other APIs retain their 4 MiB default. Food-order 1.8.1 accepts menus up to 12 MiB, including uploaded images, below MongoDB document limits. Oversized saves preserve the published menu.

## 1.12.0 — SweetAlert dialogs and toast results — 2026-10-01

- Replace native confirm/prompt calls across runtime administration and example addons with awaited SweetAlert2 dialogs; cancellation keeps destructive operations from reaching APIs.
- Use shared accessible toast feedback for operation results across auth, setup, account, admin, notifications, layout editor and addons, including the standalone restaurant menu. Toasts stay visible over native dialogs, survive rerenders and support dismissal, hover/focus pause and safe text.
- Keep App.actionNotice compatible for installed addons, update AGENTS.md/UI conventions for future work and bump changed addon packages with core >=1.12.0.

## 1.11.0 — Shared topping groups and local action feedback — 2026-10-01

- Release food-order 1.7.0 with a shared topping-group library, conversion of existing groups while retaining option IDs, and reusable linked groups across dishes. Group edits resolve authoritative shared topping prices and update linked menus while old orders retain purchased snapshots.
- Space option fields, rows and group controls using Bootstrap/Metronic utilities; place every remove-topping button below its label and separate add-from-library/add-option controls.
- Keep draft-apply feedback above the pressed button in the dialog; display menu-save results immediately above the save button after rendering, rather than in the page-top banner.
- Update AGENTS.md/UI conventions and App.actionNotice to require a separate full-width result row immediately above the action, including flex/grid containers.

## 1.10.0 — Shared restaurant toppings — 2026-10-01

- Release food-order 1.6.0 with an Admin shared topping library: create name/price/unit once, select it across dishes or save an existing inline topping into the library. Linked dish options store references and resolve authoritative values from one catalog.
- Changing a catalog topping updates every linked dish in one versioned menu save; purchased receipts retain their original topping names, prices, units and quantities. Preserve older menus/inline toppings and catalog data when older editors omit the new field.
- Reject invalid/dangling/duplicate references and deleting a topping still used by a dish; require removal from dishes first. Keep catalog editing Admin-only and hide unused catalog entries from public menus.
- Display dish notes in red on staff orders and guest receipts; retain current voice/auto-receive settings, coupons, QR, reporting and review controls.

## 1.9.0 — Direct QR links & one-click example addons — 2026-10-01

- QR Studio 1.2.0 redirects active QR codes of type **Link / URL** directly to their validated HTTP/HTTPS destination after recording the scan; inactive/expired/limited codes still show the existing status page.
- Add an Admin-only **Example utilities** catalog at `/addons/examples` listing every bundled sample with installed/current versions and one-click **Install** or **Update** actions.
- Bundled sample installation is performed entirely server-side from the checked-in allowlist and still uses the normal package inspection, lifecycle locks, backup/update rules and audit log.
- Keep the existing manual ZIP picker, preview, SHA-256 trust confirmation and upload flow unchanged for external/custom addons.
- Add direct `/admin?tab=addons` navigation and regressions for QR redirects, sample catalog UI and server-side sample installation.

## 1.8.1 — Resume stylesheet recovery — 2026-10-01

- Detect when Android/Chrome resumes a backgrounded page without active Bootstrap/Metronic core styles by probing `d-flex position-fixed`.
- Mark the three core stylesheets and reload them in place with a cache-busting revision after BFCache/page visibility resume, preserving the current page and user state.
- Reinitialize Metronic components after a healthy resume or successful stylesheet recovery.
- If recovery still fails while online, perform one guarded full reload; while offline, keep the current page and retry automatically when connectivity returns.
- Add lifecycle regression tests for core stylesheet markers, BFCache/visibility/online recovery and guarded reload fallback.

## 1.8.0 — Global Skeleton/Shimmer & Addon i18n — 2026-10-01

- Replace the full-page logo/spinner loader with responsive Skeleton + Shimmer placeholders for initial loads and AJAX navigation, including addon pages; keep a minimum visible interval after activation to avoid millisecond flashes.
- Expose `App.skeleton.show(target)` / `App.skeleton.hide(target)` for local async areas so core screens and addons share one loading language, with dark-mode and reduced-motion support.
- Add optional addon-scoped `i18n` manifests. Locale JSON stays inside each immutable addon ZIP, is parity/size/path validated at install time, and is removed with addon code rather than merged into core locale files.
- Inject `tAddon` / `addonI18n` into addon EJS/native views, `request.i18n` into worker handlers, `host.i18n` into native factories and `App.addonT(...)` into browser UI.
- Add unit regressions for the shared loading UI and locale-package validation.

## 1.7.0 — Restaurant coupons, table QR & guest details — 2026-09-30

- Release food-order 1.3.0 with one topping per line, quantity/unit and extended price in carts, guest receipts and staff orders; remove the login hint from carts.
- Add Admin-managed percentage/fixed bill coupons with minimum bill values, server-side previews, exact whole-dong rounding, capped discounts, immutable receipt snapshots and idempotent checkout. Report fulfilled net sales and discounts separately from gross dish sales.
- Add downloadable/printable table QR codes opening public `/addons/restaurant/B1` links, preserving table names through encoded Unicode URLs and prefilling checkout without an account.
- Make customer names optional; takeaway needs no details, table orders require a phone only without a table, and delivery requires phone/address. Validate these rules on both server and browser.
- Extend generic native manifests with bounded public `/addons/SLUG` aliases that dispatch only child paths; authenticated addon landing pages, lifecycle isolation, CSRF and private staff routes retain their checks.
- Existing installations require an Admin ZIP update; food-order 1.3.0 requires core 1.7.0 for public aliases and preserves menus, orders and homepage permissions.

## 1.6.0 — Restaurant reporting, delivery & dish feedback — 2026-09-30

- Release food-order 1.2.0 with editable topping units (con/cái/viên…), optional topping quantities and no restaurant-defined minimum/group/option limits; preserve single-choice sizes and snapshot purchased units.
- Add staff reports for today/7/30 Vietnam calendar days: estimated customers, orders/cancellations, fulfilled sales, food revenue, delivery fees, daily revenue and bestselling dishes.
- Separate order placement from fulfillment dates; normalize phone/browser customer identities, include historical order snapshots and keep delivered-to-completed transitions from counting a sale twice.
- Add delivery-only shipping/delivered stages; let guests rate/comment once per purchased dish after delivery/completion using their existing private receipt key, with idempotent retries and staff feedback browsing.
- Keep all restaurant code/models/views in the installable addon, preserve existing menus/orders/homepage choices on update and require an Admin ZIP update for already installed packages.

## 1.5.0 — Topping quantities & dish-owner notifications — 2026-09-30

- Update `food-order` to 1.1.0: enable per-topping quantity steppers with option/group limits, server pricing and explicit per-portion quantities in carts, guest receipts and staff orders.
- Attribute new dishes to their authenticated creator; let Admin choose an active staff recipient and correct legacy menu recipients without exposing account IDs publicly.
- Persist a notification outbox with each new order, send one scoped inbox/realtime/Web Push notification per recipient, retry failed delivery and stop the scheduler when the addon is disabled.
- Add optional, per-user notification deduplication keys to prevent duplicate inbox entries or push delivery during concurrent/restarted retries; preserve existing carts, menus, receipt keys and order hashes.
- Existing installations require an Admin ZIP update to food-order 1.1.0; deploying core alone preserves installed addon code.

## 1.4.0 — Restaurant menu & guest orders — 2026-09-30

- Add the standalone `food-order` addon for Tần 1618 (0941281618), with a photo menu, categories/search, size/topping choices, cart and anonymous table/takeaway/delivery orders.
- Use large, two-column dish photos on phones, with approximately four dishes per screen; provide Admin menu/image editing and Moderator order processing.
- Recalculate every order price on the server, hash private receipt/idempotency keys, preserve CSRF/rate limits and prevent duplicate checkout retries.
- Let Admin explicitly select one enabled addon as the shared homepage for guests and all accounts. Disabling/uninstalling restores core home; per-user addon preferences do not affect this setting.
- Include illustrative menu/photos with ordering paused until Admin reviews actual prices, address, hours and delivery settings; retain menu/orders across uninstall by default.

## 1.3.0 — Addon isolation — 2026-09-30

- Package addon models, routers, middleware, schedulers and browser/public views in installable ZIPs; core loads only enabled installed packages.
- Unload modules/models and stop background jobs on disable; remove every installed code revision on uninstall while preserving data by default and keeping recovery JSON/ZIP backups.
- Add per-addon presentation editing and package EJS/CSS/assets with access checks.
- Migrate recognized official legacy packages with backups and keep existing Mongo collections, settings, access and user menu pins.
- Validate native route conflicts and add cold-start, hot-reload, restart, in-flight disable, data retention and legacy migration regressions.

## Addon manager — 2026-09-29

- Admin ZIP inspection/install, activation, typed settings, version updates, code/settings rollback and explicit uninstall/data retention.
- Authenticated addon catalog and page integration; personal-notes example downloadable from Admin.
- Validated ZIP paths/size, declared host capabilities, per-user storage, bounded worker execution and lifecycle leases.
- Persist packages/snapshots in a dedicated Docker volume; audit lifecycle changes and log runtime failures.
- Add unit and Mongo lifecycle/security regressions. See docs/ADDONS.md for the trusted-code boundary and SDK limits.


## 1.2.3 - Remaining review findings

- Prevent TOTP replay with an atomic per-user counter update; compare recovery hashes in constant time.
- Equalize unknown-account login cost, rotate CSRF tokens after authentication changes, and read the current cookie in the browser.
- Add configurable CSP and optional Mongo-backed shared rate limiting.
- Return localized 413 errors and allow 4 MB JSON uploads.
- Remove release archives and PHP hosting artifacts, group migration documents under `docs/`, and enforce Prettier formatting.

## 1.2.2 - Security hardening, UX & readability

### Bảo mật (sửa lỗi)
- **CSRF chặn nhầm webhook**: `POST /api/integrations/telegram/webhook/:secret` trước đây luôn trả 403
  khiến tích hợp Telegram không hoạt động. Thêm danh sách miễn trừ cho webhook server-to-server.
- **Rò rỉ mã khôi phục 2FA**: `services/user.js#createSafeUser` không xoá `settings.f2a.recoveryCodeHashes`,
  khiến các hash này nằm trong cache user và lọt ra qua `GET /api/auth/me` / `res.locals.user`.
- **API key không tuân theo trạng thái tài khoản**: user bị khoá/ban/cấm đăng nhập vẫn dùng được key.
- **API key trong query string**: bỏ hỗ trợ `?api_key=` (rò rỉ vào access log và header Referer).
- **Secret trong trang quản trị**: `GET /api/admin/configs` từng trả plaintext `smtp_password`,
  `telegram_bot_token`, `pusher_secret`… Nay các key nhạy cảm bị che, không thể đặt `public: true`,
  và cũng bị lọc khỏi `GET /api/system/config`.
- **Thiếu fail-fast cho `TOTP_ENCRYPTION_KEY`**: nay được kiểm tra ngay lúc khởi động.
- **Header bảo mật thiếu trên file tĩnh**: `securityHeaders`/`requestContext` được đăng ký trước `express.static`.
- **Chống dò mật khẩu**: thêm rate limit theo tài khoản (10 lần/15 phút) bên cạnh giới hạn theo IP.
- **Ép kiểu đầu vào**: mọi field mật khẩu/định danh đi qua `services/validation` -> trả 400 thay vì 500.
- **Chuỗi cung ứng**: commit `package-lock.json`, chuyển CI và Dockerfile sang `npm ci`,
  nâng `nodemailer` lên ^10 (khắc phục nhóm CVE high), Docker chạy bằng user `node`.

### Tính năng hoàn thiện
- API key: bổ sung `GET /api/auth/api-keys` (danh sách) và `DELETE /api/auth/api-keys/:id` (thu hồi) —
  trước đây chỉ tạo được key mà không thể xem hay vô hiệu hoá. Giới hạn 10 key đang hoạt động/người dùng.

### Giao diện
- Chuyển form **Đổi mật khẩu** từ tab Hồ sơ sang tab **Bảo mật**, đặt phía trên thẻ 2FA.
- Mọi nút bấm tự thu về cỡ `sm` trên màn hình < 768px.
- Sửa lỗi chữ trùng màu nền ở các biến thể `secondary` (badge/nút/text) — nguyên nhân là
  `--bs-secondary` và `--bs-secondary-light` trùng giá trị trong theme; áp dụng toàn site qua `custom.css`.
- Trang Cấu hình hiển thị "Đã thiết lập (ẩn)" cho giá trị bí mật; để trống khi lưu là giữ nguyên giá trị cũ.

### Chất lượng mã
- Thêm chú thích mô tả chức năng cho toàn bộ middleware, model, router, service và script frontend.
- Viết lại `routers/pages.js`, `routers/config.js`, `middleware/pageAuth.js`, `middleware/admin.js` theo
  một phong cách thống nhất, dễ đọc.
- Giảm ghi DB: `lastUsedAt` của phiên chỉ cập nhật tối đa 1 lần/60 giây thay vì mỗi request.
- Gỡ các khai báo index trùng lặp trong Mongoose (hết cảnh báo khi khởi động).
- Thêm `test/unit/security-hardening.test.js` khoá lại toàn bộ lỗi nêu trên (123 unit test, tất cả xanh).

## 1.2.0 - Canonical Legacy Frontend
- Mirrored the complete frontend path structure from `first_app.zip`.
- Removed the separately-developed new frontend tree.
- Made `views/themes/default/container.ejs` the active shell.
- Adapted legacy frontend paths to current Auth/CSRF/i18n/realtime APIs without restoring obsolete crypto or banking logic.
- Added legacy frontend path and release hash manifests.

## 1.1.0 - Legacy Frontend Migration
- Restored the legacy Metronic visual shell from `first_app.zip` / `views/themes/default/container.ejs`.
- Migrated required global CSS/JS/font bundles while preserving the current backend and security model.
- Reconnected navigation, notifications, language/theme controls and Auth forms to current APIs.
- Excluded Banking, demo-only navigation and obsolete RSA/AES request crypto.
- Added frontend migration manifest and regression gates.

## 1.0.0 - 2026-09-27

- Final release QA and critical-flow E2E release gates.
- Removed unused legacy static Admin frontend; EJS/Admin v2 is the single implementation.
- Fixed `.env.example` Mongo host to match the Compose `mongodb` service.
- Added release hygiene regression tests and v1.0.0 release checks.
- Banking functionality remains intentionally excluded.

## 0.12.0 - Phase 12

- Added BSON-safe backup v2, guarded restore and automatic rollback checkpoint.
- Added production deployment/rollback guidance for aaPanel, Nginx and Docker Compose.
- Added backup format regression tests and restore safety rules.

All notable changes to ISMD5 are recorded here. Releases use Semantic Versioning and Git tags (`vMAJOR.MINOR.PATCH`).

## [Unreleased]

### Added
- Migration completeness checklist and release workflow.
- Maintenance mode driven by dynamic config (`maintenance`, optional `maintenance_retry_after`).
- Release verification script and Git-friendly release documentation.

### Security
- Banking functionality remains intentionally excluded.

## [0.11.0] - 2026-09-27
- Phase 11 checkpoint.


## Android Automation S2 — 2026-10-21

- Versioned server script engine and API, JSON/YAML and executable JavaScript in a resource-bounded QuickJS WASM worker. Live authorization, receipt-gated device commands, Mongo cross-process leases and session-private redacted run history. Unknown operations keep their lease until expiry. Existing Agent 0.6.1 protocol is retained.

## Standalone Installer 0.12.0 preview — 2026-11-04 (NOT deployed)

- Signed release audit with optional GH app attestation and 3 registry manifest checks; no public release or auto-deploy.
- 10 repository smoke fixtures and 27 expanded isolated local checks; no live registry, VPS or installer acceptance. PR #310 remains Draft.

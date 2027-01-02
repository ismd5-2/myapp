## [Trung tâm phòng thủ · 1.217.0](ADMIN_SYSTEM_USER_GUIDE.md#23-trung-tâm-phòng-thủ)

Admin có năm thẻ, biểu đồ RPS và tỷ lệ lỗi từ tối đa 60 mẫu đã kết thúc, trạng thái đồng bộ IP và xác minh Cloudflare. Bảng cách ly và sự kiện tải riêng theo nhu cầu, hỗ trợ lọc trên máy chủ với cả hai chế độ phân trang và cuộn. Giao diện giữ bản nháp khi nhận dữ liệu mới. Quyền, ngưỡng và cơ chế thực thi giữ nguyên.

## [Theo dõi khi cập nhật · 1.216.3](PRODUCTION_UPDATE.md)

Tab của Admin tiếp tục nhận dữ liệu khi triển khai. Hộp thoại cập nhật vẫn bảo vệ bản nháp của người dùng thường và khách. Giữ nguyên quyền truy cập API và chế độ bảo trì thủ công.

## [Giảm bộ nhớ Proxy & VPN · 1.216.2](OUTBOUND_PROXY_VPN.md)

Gateway nạp Python một lần để tạo tiến trình VPN độc lập. Trong Docker cô lập, cùng 5 đường hầm OpenVPN và 200 yêu cầu HTTP qua CONNECT, tổng PSS sau tải giảm từ 104,5 xuống 57,4 MiB. PSS phân bổ trang bộ nhớ dùng chung theo số tiến trình sử dụng. Số đo này chỉ áp dụng cho bài thử. Đã thử mất tiến trình khởi tạo, bộ tiếp nhận, một worker và một đường hầm. Địa chỉ DNS chỉ được chia sẻ lúc truy vấn còn chờ.

## Fleet · 1.216.1

Watcher phân biệt mất kết nối đầu dò một lần với lỗi liên tiếp. Nginx chỉ giữ tuyến cũ khi backend xác nhận lại SHA và readiness. Các bước xác minh phát hành vẫn đọc kết quả gốc. Xem [vận hành Fleet](../DEPLOYMENT.md).

## [Gateway VPN dùng chung · 1.216.0](OUTBOUND_PROXY_VPN.md)

Bộ điều phối tạo một gateway khi có VPN đang bật. Mỗi đường hầm có tiến trình và vùng mạng riêng. Kiểm thử trên mạng Docker cô lập với hai máy chủ OpenVPN cấp trùng IP nội bộ đã xác minh định tuyến, chặn sai thông tin xác thực và phục hồi từng tiến trình. Đã thử thêm WireGuard bằng wireguard-go trong mạng cô lập với OpenVPN và mô phỏng thời hạn bắt tay. Image triển khai vẫn cần hỗ trợ WireGuard trong kernel. Cần đối chiếu kernel và IP nhà cung cấp trên máy đích.

## [Trang Liên hệ · 1.215.0](CORE_STUDIO.md#trang-liên-hệ)

Trang chủ, menu khách và chân trang dẫn đến `/contact`. Studio có mục Liên hệ riêng. HTML dùng hai bản Việt và Anh, CSS và JavaScript dùng chung cho trang. Bản cũ tự dùng mẫu mặc định. Giữ nguyên `/support/contact`, xác minh email và xử lý phiếu hỗ trợ.

## [Khôi phục triển khai AWS · 1.214.0](AWS_SOURCE_RELEASE.md#automatic-source-recovery-12140)

Bộ điều khiển lưu riêng lỗi triển khai và lỗi quay lui. Bộ giám sát dùng chung khóa, kiểm tra bằng chứng phiên bản và mặc định chỉ quan sát. Xem biên nhận thực tế trước khi kết luận về trạng thái AWS.

## [Ngôn ngữ · 1.213.0](FRONTEND_I18N.md#quản-lý-khóa-và-dịch-tự-động-từ-12130)

Admin có danh sách quốc gia, cờ và mã ngôn ngữ. Tạm dừng, tiếp tục và tắt dịch tự động tách riêng với hiển thị trên website. Các khóa mặc định thu gọn. Duyệt nhiều đề xuất dùng bản nháp riêng và xác nhận xuất bản. Chỉ xóa được khóa tự tạo đã kiểm tra phiên bản và không còn trong bản nháp.
## [Tổng quan và điều khiển Android Agent · 1.213.0](ANDROID_AGENT_POSTMAN_RECORDER.md)

Agent 0.7.0 (mã 29) tách trạng thái ADB và Dashboard, giữ bản nháp khi đổi mục, có thanh nổi Trợ năng và cho phép chỉnh, thử từng bước. Dashboard chỉ lưu lệnh xác nhận sau khi người dùng duyệt và tạo kịch bản đang tắt. Video MP4 do điện thoại quản lý. Bản web, APK do VPS2 ký và nghiệm thu Samsung Android 16 là ba kết quả cần kiểm tra riêng.

## [Cửa hàng và quản lý danh mục · 1.212.0](COMMERCE_M3.md)

Giao diện web có ảnh sản phẩm, trang chi tiết và giỏ hàng cho phép chỉnh số lượng trực tiếp. Admin tạo và sửa sản phẩm trên biểu mẫu riêng, quản lý danh mục và chuyển sản phẩm đủ điều kiện vào thùng rác. Ảnh tải lên dùng cùng quyền xem với sản phẩm. Ảnh minh họa mặc định áp dụng cả cho dữ liệu cũ. Không cần đổi cấu hình hoặc chạy migration.

## Chuyển trang sau đăng nhập · 1.211.1

Biểu mẫu mật khẩu và Telegram gửi đích nội bộ cho API xác thực. Trình duyệt giữ đích trong từng tab qua 2FA và duyệt thiết bị. Máy chủ kiểm tra lại đường dẫn sau khi chuẩn hóa, kể cả khi phiên đã đăng nhập. Nếu thiếu đích hợp lệ, đăng nhập bằng mật khẩu về `/` với người dùng và `/admin` với quản trị viên.

## [Hộp thư và FAQ Fanpage · 1.210.0](FACEBOOK_MESSENGER.md#hộp-thư-fanpage-cho-muse)

P1 có lọc cuộc trò chuyện, đồng bộ bù theo số tin yêu cầu, đối soát echo và biên nhận, tạm dừng khi nhân viên trả lời, kiểm tra lại Graph và xem ảnh trước khi duyệt. P2 bổ sung quyền báo đang nhập và trả lời nguyên văn FAQ khi quản trị viên bật riêng trên đúng Trang và phiên cấp quyền. Đã thử qua OAuth, MongoDB riêng và Graph mô phỏng. Còn nghiệm thu trên Trang thử với Muse. Chưa bật thí điểm trên tài khoản thật.

## [Đọc lịch sử Fanpage cho Muse · 1.209.0](FACEBOOK_MESSENGER.md#lịch-sử-fanpage-cho-muse)

QuangIT đối chiếu đúng ứng dụng đã đăng ký nhận tin, đọc số liệu hộp thư của Trang và cung cấp `facebook_page_conversation_messages` qua quyền riêng. Trung tâm API và ví dụ Agent dùng chung quy tắc lấy N tin, mặc định 10. Đăng ký mới có quyền lịch sử chỉ dùng chế độ đọc hoặc duyệt trước. Thử nghiệm dùng Graph mô phỏng, webhook có chữ ký, OAuth PKCE và MongoDB riêng. Chưa xác nhận độ sâu lịch sử, trạng thái chưa đọc từng cuộc hoặc khả năng chạy nền của Muse trên tài khoản thật.

## [Tải mã Admin theo tab](LARGE_FILES.md)

Admin tải riêng Cron, sao lưu, nhật ký, cài đặt website và chín tab hệ thống nâng cao. Studio tải trình quản lý trang, tài nguyên và duyệt xuất bản khi mở chức năng tương ứng. Các nhóm API Admin giữ chung bước đăng nhập và phân quyền.

## [Sức khỏe hệ thống · 1.208.0](ADMIN_SYSTEM_USER_GUIDE.md#22-sức-khỏe-hệ-thống)

Admin theo dõi tài nguyên trong tối đa 5 phút của phiên xem, lọc dịch vụ cần kiểm tra và tìm nhóm lỗi theo nội dung, mã hoặc ID yêu cầu. Trang giữ trạng thái đang xem khi nhận mẫu mới, báo khi cập nhật gián đoạn và cho biết khi nhật ký lấy từ bộ nhớ. Dùng các API và kết nối thời gian thực hiện có.

## [Tự nhận diện dịch vụ và tiện ích trong Định tuyến · 1.207.0](OUTBOUND_PROXY_VPN.md)

Proxy & VPN liệt kê tiện ích đã cài có quyền truy cập mạng và nhận diện dịch vụ ở lần gọi HTTP/HTTPS đầu qua bộ gửi chung. Các tuyến mới kế thừa cấu hình hiện có. Facebook & Messenger có tuyến cho Graph API, tải tệp từ CDN và phiên âm phía máy chủ. Cầu nối Python/Go dùng mạng riêng.

## [Admin → GitHub · 1.206.0](GITHUB_APP_MANAGEMENT.md#duyệt-repository)

Màn hình GitHub hiển thị repository, phạm vi truy cập, nhánh mặc định và trạng thái Full CI. Từng tab có tìm kiếm riêng trong dữ liệu đã tải. API hủy và chạy lại đối chiếu lần thử cùng SHA trên máy chủ. Kiểm thử Chromium dùng phiên Admin, quyền đọc giới hạn và phản hồi GitHub mô phỏng.

## [Tự phục hồi hộp thư MCP · 1.205.0](MCP_SERVER.md#tự-phục-hồi-hộp-thư)

Web nhận heartbeat qua status. Worker kiểm tra tuổi tin theo quyền ACK và lưu trạng thái sự cố trên đăng ký. Hàng đợi email chống trùng theo đợt. Mẫu Agent dùng chung bộ quản lý OAuth, thời gian chờ thử lại và giới hạn xử lý.

## [Zalo và Telegram · 1.204.0](ZALO_MCP_DIALOGUE.md#thông-báo-một-lần)

Chat riêng tự tiếp nhận tin đủ điều kiện theo phạm vi ứng dụng. Lời chào tắt mặc định. Trạng thái dừng và dấu xếp lời chào độc lập với phiên OAuth.

## [Quét tệp Zalo · 1.203.1](ZALO_CLAMD.md)

Upload nhị phân phân biệt lỗi cấu hình, kết nối, nội dung và quyền. Tin thoại Zalo dùng AAC/ADTS. MP3 đi dạng tệp. Dịch vụ quét và socket cần được quản trị viên bật trên máy chủ.

## [Tải tệp gốc qua MCP · 1.203.0](MCP_ATTACHMENTS.md)

GET dùng OAuth của ứng dụng đọc tệp đến, kiểm tra lại đồng thuận và quyền khi trả dữ liệu. Bộ nhớ đệm mã hóa có chỉ mục TTL và tác vụ dọn bù. Công cụ đọc nhúng và luồng gửi vẫn giữ giao diện cũ.

## [Tệp đính kèm MCP · 1.202.0](MCP_ATTACHMENTS.md)

Zalo, Telegram và Fanpage nhận mỗi tệp qua OAuth tới 10 MiB với cùng header `X-MCP-Meta`. Messenger cá nhân dùng thư viện được chủ tài khoản duyệt. Hạn mức ứng dụng được tính trên MongoDB. Các kênh dùng chung cơ chế lưu tệp lớn theo phần mã hóa.

Từ 1.198.1 đến 1.200.0, Telegram và Messenger đã bổ sung giám sát long-poll, chờ đồng thời hai loại tin và kiểm tra hộp thư như [Zalo](ZALO_MCP_DIALOGUE.md). Xem [Telegram](TELEGRAM_BOT.md#chờ-chung-hai-hộp-thư) và [Messenger](FACEBOOK_MESSENGER.md#chờ-chung-trên-messenger) để chọn cursor và quyền theo kênh.

## [Messenger Go/E2EE · 1.201.1](FACEBOOK_MESSENGER.md#chi-tiết-lỗi-go-và-e2ee)

Thẻ tài khoản hiển thị bước lỗi và mã an toàn từ fbchat-v2. Kết quả cũ vẫn đọc được. Các kiểm thử dùng phản hồi mô phỏng, chưa xác nhận lỗi trên tài khoản Meta thật.

## [Facebook & Messenger · 1.201.0](FACEBOOK_MESSENGER.md#đăng-nhập-và-theo-dõi-phiên)

Admin có thể đăng nhập bằng email, số điện thoại hoặc UID, xác thực hai yếu tố và lưu phiên đã xác minh. Đăng nhập lại giữ nguyên quyền của đúng tài khoản. Tác vụ kiểm tra phiên tách khỏi kết nối hộp thư. Đã thử với SDK 2.4.3, phản hồi Facebook mô phỏng, MongoDB riêng và Chromium. Chưa nghiệm thu với tài khoản Facebook thật.

## [Khởi động Go/E2EE · 1.200.1](FACEBOOK_MESSENGER.md#khi-messenger-thường-chạy-nhưng-goe2ee-chưa-kết-nối)

Cầu nối tích hợp chờ theo thời gian khởi tạo của SDK sau khi xác minh phiên và ID. Kiểm tra tin thường, hai kênh Go, thời gian chờ và hủy bằng đồng hồ mô phỏng. Đã chạy khởi tạo tiến trình Go và tạo client trong container cách ly. Các bước kết nối đến Meta được mô phỏng.

## [Proxy & VPN · 1.197.0](OUTBOUND_PROXY_VPN.md)

Danh mục hồ sơ, nhóm và quy tắc được lưu tách riêng. Admin có thể điều chỉnh số VPN hoạt động đồng thời, tìm kiếm, lọc và yêu cầu đo IP theo lô. Hồ sơ tự tắt vẫn giữ thông tin xác thực và quy tắc. Kiểm thử dùng MongoDB replica set riêng, Chromium và bộ điều phối Docker mô phỏng.

## [Sao lưu · 1.196.1](BACKUP_LIBRARY.md)

Trang Sao lưu tách danh sách tại máy, quản lý kho, khôi phục, diễn tập, ngoài máy và thùng rác theo quyền. Tổng quan và phần diễn tập dùng chung dữ liệu xác minh. Bộ lọc bản trùng đọc thông tin tóm tắt trên toàn kho và bộ lọc xác minh loại các bản sai điều kiện trước khi kiểm tra tệp. Khi nhận cập nhật qua Socket.IO, trang giữ lựa chọn, bản nháp và kết quả thao tác theo nhóm. Định dạng gói, quyền và chính sách lưu hiện hành được giữ nguyên.

## [Facebook & Messenger · 1.196.0](FACEBOOK_MESSENGER.md#ai-agent-qua-mcp)

MCP có 36 công cụ theo phạm vi, nhận tin thường và E2EE, hỗ trợ nguồn trả lời, duyệt, bàn giao và thống kê. Mỗi kênh cần OAuth. Chạy Agent ở phía ứng dụng. Chưa xác nhận gửi thật trên tài khoản người dùng.

## [Chẩn đoán kết nối Messenger · 1.195.1](FACEBOOK_MESSENGER.md#khi-tài-khoản-báo-không-thể-kết-nối)

Cầu nối tích hợp trả mã lỗi theo từng tài khoản qua kênh nội bộ có chữ ký. Kiểm tra mới xóa kết quả lỗi trước. Đã thử với phản hồi mô phỏng của Facebook và trong container ngắt mạng. Lỗi cũ cần kiểm tra lại. Chưa xác nhận với tài khoản Facebook thật.

## [Hội thoại Facebook và MCP · 1.195.0](FACEBOOK_MESSENGER.md)

Tài khoản cá nhân mới mặc định trò chuyện với mọi người. Admin xem và chọn chat riêng hoặc nhóm gần đây. Docker tích hợp Go 2.4.3 cho web và worker. MCP có ba công cụ hộp thư và một quyền riêng để đọc tên hội thoại gần đây. Đã kiểm tra giao thức Go ngoại tuyến và luồng OAuth với dữ liệu mô phỏng.

## [Telegram, Zalo và Facebook & Messenger · 1.194.0](CHANNEL_API.md)

Telegram dùng trình soạn tin chung với định dạng và giới hạn riêng của Bot API. MCP thêm quyền tệp theo đích và chờ tin riêng. Fanpage có quyền đọc tệp và trả lời ảnh độc lập. Tài khoản cá nhân giữ quyền AI ở văn bản. Chủ kết nối Zalo và Messenger có danh mục API, xem trước, xác nhận, lịch sử và mẫu mã hóa.

## [Bí mật / Thông tin xác thực · 1.193.0](CREDENTIALS.md)

Bốn số đếm bao quát toàn danh sách. Bộ lọc kết hợp tìm kiếm không dấu, phân loại lưu trữ và kết quả kiểm tra trước khi phân trang. Trên điện thoại, mỗi mục hiển thị dạng thẻ. Bản xem trước chuyển khóa hiển thị số lượng theo trường và thời điểm hết hạn. Giữ nguyên quyền, cơ chế xác thực, mã hóa và kiểm tra phiên bản.

## [Facebook & Messenger · 1.192.0](FACEBOOK_MESSENGER.md)

Biểu mẫu nhận JSON phiên ngay trên trình duyệt, điền UID và lọc dữ liệu theo chế độ. Chủ tài khoản tích hợp có 45 thao tác thường và 19 thao tác bổ sung khi cấu hình Go. Gói fbchat-v2 khóa ở 2.4.3. Quyền MCP, Fanpage và cầu nối ngoài giữ nguyên.

## [Xác thực lại trong Admin · 1.191.1](ADMIN_REAUTH.md)

Quản trị và Thư viện tiện ích dùng chung tùy chọn theo phiên và thiết bị. Khi tắt, cả tác vụ nhạy cảm và lệnh qua Socket.IO đều bỏ qua bước xác thực lại. Khi bật, xác thực Admin có hiệu lực 5 phút tính từ lúc thành công. Giữ nguyên bước xác minh thiết bị khi vào Admin và quyền của từng tác vụ.

## [Sự cố · 1.191.0](ADMIN_ROADMAP_COMPLETION.md#sự-cố)

Danh sách đếm hồ sơ đang xử lý trên mọi trang và cho phép lọc theo mức độ, hạn và phân công. Nhận xử lý dùng cùng giao dịch, phiên bản phân công, nhật ký và xác thực như chỉnh phân công. Trên điện thoại, mỗi dòng hiển thị dạng thẻ. Phần chi tiết có thể tải lại và sao chép liên kết.

## [Gửi ảnh và tin định dạng từ Admin · 1.190.0](ZALO_BOT.md#soạn-và-gửi-từ-admin)

Zalo Bot kiểm tra ảnh trước khi chuyển đến nhà cung cấp. Bản xem trước và máy chủ dùng chung quy tắc HTML. Khi tách hai tin, hàng đợi lưu xác nhận ảnh và chỉ giữ tin chữ cho bước sau. Quyền gửi và hạn mức được kiểm tra lại cho mỗi tin.

## [VPS & Cân bằng tải · 1.189.0](VPS_LIFECYCLE_AUTOMATION.md)

Trình cài đặt ba bước kế thừa môi trường cụm và tách quan sát fingerprint khỏi gửi thông tin đăng nhập. Dashboard hiển thị mức sẵn sàng nhận tải từ kết quả định tuyến. Kiểm thử cục bộ dùng MongoDB riêng và Chromium với SSH mô phỏng.

## [Cập nhật và triển khai Production · 1.188.0](PRODUCTION_UPDATE.md)

Trang Cập nhật đối chiếu ứng dụng và Fleet, SHA đích, CI, khóa khôi phục và tác vụ đang chạy. Nút Kiểm tra cập nhật đọc lại cả lịch sử Production. Hộp xác nhận hết hiệu lực khi nguồn, phiên bản hoặc phạm vi thay đổi. Trang theo dõi yêu cầu từ lúc gửi đến lúc GitHub cấp mã lượt, giữ nhật ký đang đọc và phân biệt kết quả workflow với xác minh ứng dụng. Bộ lọc chỉ áp dụng cho lịch sử gần đây. Giữ nguyên quyền, quy trình phát hành và dữ liệu lưu trữ.

## [Sửa chữa tự động · 1.187.0](REPAIR_TOOLS.md)

Tổng quan hiển thị chính sách toàn hệ thống, trạng thái trên tiến trình hiện tại và kết quả quét theo máy. Thay đổi chính sách dùng chung quyền, xác thực và phiên bản với mục Sự cố. Phương án thủ công có đồng hồ đếm ngược. Không mở rộng danh sách công cụ được tự chạy.

## [AI Agent nhận tệp Zalo · 1.186.0](ZALO_MCP_DIALOGUE.md#nhận-trực-tiếp-qua-mcp)

Ứng dụng có quyền đọc nhận ảnh, tệp và thoại AAC qua MCP trước ACK. VPS kiểm tra quyền, định dạng và dung lượng, bỏ quét virus ở chiều nhận. Quét tệp gửi đi và phiên âm vẫn là các dịch vụ riêng. Mẫu Node.js chuyển khối nhị phân cho Agent. Việc đọc từng định dạng phụ thuộc ứng dụng và mô hình được kết nối.

## [Quản lý Database · 1.184.0](DATABASE_EXPLORER_DB6.md)

Danh sách lọc và sắp xếp ở máy chủ trước khi phân trang. Mở collection đưa các công cụ người dùng có quyền truy cập lên thanh điều hướng riêng. Bảng bản ghi có tìm kiếm cột, đặt lại bố cục và giữ trang sau khi sửa. Không cần thay đổi cấu trúc dữ liệu. Kiểm thử cục bộ dùng Chromium và MongoDB replica set riêng.

## [Quản lý Redis · 1.183.0](REDIS_MANAGER.md)

Admin có trình duyệt khóa, sửa theo kiểu, so sánh với nguồn, thao tác theo đợt, theo dõi tài nguyên, nhật ký và khôi phục. Phiên và hàng đợi vẫn dùng MongoDB. Dọn dẹp tự động cần bật riêng cho một nhóm tạm. Bản triển khai AWS dùng kết nối Redis chính và giữ nguyên Compose đã nghiệm thu. Kiểm thử cục bộ dùng Redis, MongoDB và Chromium độc lập.

## [Chờ tin nhóm MCP · 1.182.0](ZALO_MCP_DIALOGUE.md#chờ-tin-nhóm-bằng-long-polling)

Quản trị viên có thể đặt 2–300 giây cho từng ứng dụng Zalo hoặc Telegram tại thẻ Sự kiện. Mặc định 25 giây. Máy chủ giới hạn toàn bộ yêu cầu và kiểm tra hộp thư sau mỗi 5 giây nếu chưa nhận được tín hiệu. Mẫu Node.js đọc bù khi hết hạn phía máy khách. Cần kiểm tra riêng tiến trình Muse đang chạy.

## [Zalo Bot và MCP · 1.179.0](ZALO_MCP_DIALOGUE.md)

Quyền theo ứng dụng, nhóm và hội thoại riêng. Có 10 công cụ tùy chọn mới và chờ tin riêng bằng OAuth. Kiểm thử dùng MongoDB replica set, SDK MCP và Chromium, với dịch vụ Zalo mô phỏng. Cần kiểm tra khả năng đọc khối ảnh của từng ứng dụng thực tế.

## [Webhook hai chiều · 1.176.0](WEBHOOKS.md)

Dashboard có bộ lọc, lịch sử và biểu đồ theo ngày. Quản trị viên có thể đặt cảnh báo, thăm dò, mẫu, điều kiện, gửi lại theo đợt và khóa riêng cho chiều nhận. Các chức năng tự động cần được bật cho từng endpoint.

## [Telegram Bot và MCP · 1.175.0](TELEGRAM_BOT.md)

Core quản lý bot riêng, liên kết chủ đề, duyệt gửi, thông báo, cảnh báo và 10 công cụ MCP. Kiểm thử cục bộ dùng MongoDB, SDK MCP, Chromium và Bot API giả lập. Kích hoạt và nghiệm thu với bot riêng trên HTTPS là bước vận hành độc lập.

## [Tiện ích · 1.173.1](ADDONS.md)

Các lượt chạy độc lập có thể dùng cùng tiện ích mà vẫn giữ phiên native trên node. Bảng hiệu năng tách lượt bị từ chối do đạt giới hạn. Thư viện hiển thị gói không tương thích theo từng mục và cho phép thay thế khi đủ điều kiện. Giữ định dạng sao lưu v2, các gói đã cài và cấu hình hiện tại. Không cần chuyển đổi dữ liệu.

## [Chờ tin nhóm Zalo qua MCP · 1.173.0](ZALO_MCP_DIALOGUE.md)

Đã bổ sung long polling theo ứng dụng, dùng chung OAuth và cursor hộp thư, kèm mẫu tiến trình Node.js. Webhook hiện tại vẫn hoạt động. Tích hợp vào từng Agent và việc chạy nền thực tế cần được xác minh riêng.

## [Facebook Messenger và MCP · 1.172.0](FACEBOOK_MESSENGER.md)

Đã tích hợp Fanpage qua Meta và cầu nối cá nhân fbchat-v2. Mặc định tắt. Mỗi kênh có đăng ký riêng, yêu cầu đồng ý và cấp riêng quyền trả lời. Kiểm thử dùng nhà cung cấp mô phỏng. Chưa nghiệm thu với Facebook thật.

## [Zalo Bot và MCP hai chiều · 1.169.0](ZALO_MCP_DIALOGUE.md)

Đọc và xác nhận tin nhóm hoặc riêng theo ứng dụng, sự kiện HTTPS có chữ ký và kiểm tra lại quyền trước khi gửi. Các quyền đọc, gửi tự động, liên kết và tệp đều cần bật riêng. Chưa xác nhận tác vụ nền của Muse hoặc trích dẫn tin gốc trên Zalo.

## [Trang lỗi HTTP · 1.168.1](EP3_ERROR_PAGE_MANAGER.md)

Ứng dụng web tự phục hồi tệp 502, 503 và 504 còn thiếu từ bản công khai hoặc mẫu mặc định. Trang quản trị và Studio hiển thị lý do cụ thể khi không thể ghi tệp. Giữ nguyên quyền xuất bản và bước xác thực.

## [Quản lý Package · 1.168.0](PACKAGE_MANAGER.md)

Danh mục npm, quét cảnh báo, xem trước lockfile, PR và lịch opt-in của Core. Soketi dùng quy trình duyệt. Nguồn addon, workspace và Fleet chỉ đọc. Cần đối chiếu worker, CI và SHA khi nghiệm thu.

## Cấu hình hệ thống · 1.167.0

[Hệ thống → Cấu hình](ADMIN_GROUPED_NAVIGATION.md) tập trung múi giờ và định dạng, ngôn ngữ, bảng dữ liệu, SMTP và cấu hình theo khóa. Màn hình giờ và thiết lập cơ bản lưu riêng các trường, cùng kiểm tra phiên bản và lọc lịch sử theo biểu mẫu. Các liên kết SMTP và bảng dữ liệu cũ vẫn dùng được.

## [Zalo Bot · 1.166.2](ZALO_BOT.md)

Đăng ký lần đầu xử lý riêng mã 404 trong phản hồi HTTP 200 của Zalo. Giữ kiểm tra danh tính và xác nhận chuyển địa chỉ. Sửa tràn ngang do ô chọn ẩn trong trang quản trị. Bản cập nhật giữ nguyên cấu hình bot và đường ra.

## [Studio Giao diện · 1.166.0](LAYOUT_STUDIO_PRO.md#website-workspace)

Vùng sửa Website mở sẵn danh sách trang, thu gọn cột thuộc tính và lịch sử. Ô tìm kiếm lọc theo tên, nhóm và phần đường dẫn riêng của trang. Trên điện thoại, bảng công cụ mở theo yêu cầu. Các mẫu email và bố cục lỗi HTTP dùng cùng thứ tự nút thao tác. Giữ nguyên phân quyền, kiểm tra xung đột và bước duyệt xuất bản. Không cần chuyển đổi dữ liệu.

## [Zalo Bot và MCP · 1.165.0](ZALO_BOT.md)

Thêm kênh tùy chọn trong Hồ sơ và mục Zalo Bot trong API & kết nối. MCP chỉ gửi tới nhóm được chủ đăng ký cấp quyền. Xác minh SDK và thử nhà cung cấp thật là hai bước riêng. Bản nâng cấp không tự thêm bot hoặc cấp quyền cho client cũ.

## Ngôn ngữ website · 1.164.0

[Quản lý ngôn ngữ](FRONTEND_I18N.md) tách danh sách đang bật khỏi danh mục Admin. Trạng thái được giữ trong kho ngôn ngữ hiện có. Ngôn ngữ tắt vẫn cho phép chỉnh sửa, nhập và xuất. Dịch tự động gom lựa chọn chế độ và dịch hàng loạt. Lara hỗ trợ danh sách thu gọn và tệp JSON mã hóa bằng mật khẩu, bỏ giới hạn 50 cặp khóa.

## Proxy & VPN · 1.163.0

[Trung tâm Proxy & VPN](OUTBOUND_PROXY_VPN.md) quản lý đầu ra HTTP(S) theo dịch vụ và từng Cron. Mặc định trực tiếp. Cần hồ sơ có quyền sử dụng để nghiệm thu IP nhà cung cấp và thử ngắt đường hầm. Đối chiếu trạng thái triển khai với SHA đang chạy.

## Giờ website, thiết bị và tra cứu IP · 1.162.0

Thiết lập website có bản xem trước, lịch sử và khôi phục múi giờ, định dạng ngày giờ. Trình duyệt và máy chủ dùng chung [bộ định dạng](../public/js/site-time.js). [Báo cáo](ANALYTICS_REPORTS.md) tính ngày theo múi giờ website. [Thống kê](ANALYTICS_ATTRIBUTION.md) nhận diện thiết bị theo dữ liệu trình duyệt cung cấp và chỉ gọi IPinfo khi có yêu cầu tra cứu.

## Độ tin cậy của hệ thống · 1.161.2

Phiên đăng nhập và thứ tự nhận tin NotifyVN dùng giao dịch trên replica set. Kiểm thử hồi quy bao gồm thay đổi kiểu BSON, kết nối Socket.IO bị gián đoạn, hai lần cập nhật Redis chồng nhau, đối soát tài chính, lịch gửi và phân trang. Xem [hướng dẫn vận hành](../DEPLOYMENT.md) trước khi khôi phục dữ liệu.

## Trung tâm tác vụ · 1.161.1

Thanh trên cùng và trang tác vụ dùng chung [số liệu qua Socket.IO](DISTRIBUTED_REALTIME.md#trung-tâm-tác-vụ-11611). HTTP dự phòng dừng ngay khi kết nối lại.

## SSH Terminal · 1.161.0

[SSH Terminal](../admin-assets/js/admin-ssh.js) dành cho quản trị viên toàn quyền. Sau khi kết nối, Terminal dùng toàn bộ chiều rộng. Tìm kiếm, chọn và sao chép xử lý ngay trong trình duyệt. Chỉ lưu giao diện màu và cỡ chữ vào bộ nhớ cục bộ. Phím điều khiển gửi trực tiếp vào phiên hiện tại, lệnh mẫu phải bấm Gửi. Xem kiểm thử [trình duyệt](../test/browser/ssh-terminal-visual.test.js) và [cô lập phiên](../test/unit/ssh-revocation.test.js).

## Máy chủ và tự động hóa · 1.160.1

Mỗi tiến trình web chỉ đọc dữ liệu phục vụ `management:changed` khi có người xem đủ quyền. Web hiện tại đăng ký theo tab và dừng nhận khi tab bị ẩn. Các máy khách cũ vẫn được kiểm tra quyền `modules.read`. Mỗi tiến trình chỉ báo cho kết nối cục bộ để tránh lặp giữa các máy.

Heartbeat 5 giây và ngưỡng mất kết nối 20 giây giữ nguyên. Thời điểm liên lạc trên bảng là giá trị lúc lấy dữ liệu gần nhất. Nút làm mới truy vấn lại cả hai bảng. Kiểm thử MongoDB, Socket.IO và Chromium bao gồm trạng thái ổn định, đổi trạng thái, chuyển tab và tải riêng từng bảng.

## MCP P29–P40 · 1.159.0

[Trợ lý vận hành](MCP_DESK.md) có 16 nhóm báo cáo, bộ nhớ mã hóa, lịch có điều kiện, 116 phạm vi OAuth và 94 công cụ cho gói đọc. Dữ liệu ngoài được nhập thủ công. Không tự tạo lịch, kích hoạt kết nối hoặc thay quyền cũ.

## MCP P21–P28 · 1.158.0

[Hướng dẫn nghiệp vụ và kiểm thử](MCP_WORKSPACE.md) mô tả kết nối GitHub riêng, 109 phạm vi OAuth, 6 giao diện và 2 đề nghị xem xét mới. Có kiểm thử SDK với GitHub mô phỏng, MongoDB riêng, Chromium và hai máy chủ MCP trình duyệt. Chưa xác nhận tài khoản GitHub bên ngoài, thiết bị thật hoặc host MCP Apps cụ thể bằng các kiểm thử này. Giữ nguyên cờ và quyền khi nâng cấp.

## Nhập OTP · 1.157.4

Đăng nhập Telegram, duyệt qua email, 2FA, Passkey và xác thực quản trị dùng [cùng thành phần OTP](../public/js/ui-otp.js). Sáu ô hiển thị dùng chung một trường nhập để giữ tên trường, hỗ trợ tự điền và bảo toàn số 0 đầu mã. Chỉ những luồng chấp nhận mã khôi phục mới có nút chuyển cách nhập. Banking 1.5.1 che các chữ số và giữ cách nhập mã dài của ngân hàng.

## Hộp thoại nhập liệu · 1.157.3

Ô nhập của `App.prompt` co giãn theo chiều rộng còn lại sau khi trừ lề của SweetAlert2. [Kiểm thử trên Chromium](../test/browser/ui-feedback.browser.test.js) đo hai mép ô mật khẩu và văn bản ở 320, 390 và 1280 px.

## Thông báo cập nhật qua Socket.IO · 1.157.2

Website và trang standalone nhận [trạng thái cập nhật](PRODUCTION_UPDATE.md) qua Socket.IO. Khi socket mất kết nối hoặc kết nối thất bại, tab đang hiển thị dùng HTTP dự phòng. Khi kết nối lại, tab hủy yêu cầu đang chờ.

## Socket.IO · 1.157.1

Trình duyệt và máy chủ thương lượng cách gửi gọn trạng thái theo từng kết nối. Đã kiểm tra đường truyền tương thích, thu hồi phiên, đồng bộ Redis và giới hạn cập nhật giao diện. Xem [cơ chế và cách đo](DISTRIBUTED_REALTIME.md#socketio-11571).

## Tự cài Pusher · 1.157.0

Bộ cài mới dùng image ứng dụng đã đóng gói Soketi. Bộ điều khiển trên VPS theo dõi riêng container, DNS và TLS. Xem [điều kiện kích hoạt, trạng thái chờ và cách kiểm tra](REALTIME_APPS.md).

## Hạn mức Lara · 1.156.0

Danh mục vi/en có 13.152 khóa. [Dịch tự động](FRONTEND_I18N.md#hạn-mức-từng-khóa-lara-từ-11560) cập nhật trạng thái từng khóa qua Socket.IO. Số dư là ước tính tại ứng dụng. Thời gian chờ lấy từ chính cơ chế chuyển khóa.

## Lara Translate · 1.155.0

Quản lý ngôn ngữ hỗ trợ tối đa 50 cặp khóa Lara, nhập tay và [nhập JSON](FRONTEND_I18N.md#nhiều-khóa-lara-translate-từ-11550). Từng ID có thời gian chờ riêng. Danh mục vi/en có 13.129 khóa.

## Dịch tự động · 1.154.0

Danh mục vi/en có 13.121 khóa. Ba chế độ dịch dùng chung hàng đợi, lịch sử và cơ chế kiểm tra phiên bản. Bổ sung Lara, bộ đệm 7 ngày và chuyển dịch vụ trong chế độ tự động. [Hướng dẫn quản trị](FRONTEND_I18N.md).

## Đa ngôn ngữ · 1.153.0

Danh mục vi/en có 13.101 khóa. Máy chủ kiểm tra khóa và biến ngay khi khởi động. Trang quản trị nạp tóm tắt và mỗi lần 25 câu. [Quy trình biên tập](FRONTEND_I18N.md) tách nháp theo người dùng, kiểm tra lại từng câu khi xuất bản và lưu 250 thay đổi gần nhất cho mỗi ngôn ngữ. Các bản dịch đã công bố vẫn ở định dạng managed.json phiên bản 1.

## Pusher · 1.152.0

Màn hình quản trị nằm trong nhóm API & kết nối. [Pusher](REALTIME_APPS.md) dùng chung bảng và biểu đồ cho hai phạm vi quyền riêng. Menu thao tác trong bảng tự chọn hướng mở theo vùng hiển thị.

## Quản trị MCP · 1.150.0

P8–P20 bổ sung 45 công cụ đọc, 14 loại đề nghị, quản lý quyền và theo dõi có điều kiện. Các nhóm mới tắt mặc định. Xem [hướng dẫn và giới hạn](MCP_SERVER.md), gồm phân biệt biên nhận xét duyệt với thực thi tại màn hình nghiệp vụ và điều kiện xác minh triển khai.

## Realtime · 1.149.0

Core có màn hình ứng dụng và quản trị, kết nối Unix với Soketi, thống kê theo phút cùng tác vụ vận hành. Mặc định tắt. Đã thử bằng dữ liệu giả trên một máy. [Điều kiện nghiệm thu trên tên miền thực](REALTIME_APPS.md).

## Bảo trì tự động · 1.148.1

Đồng bộ thời hạn 90 giây giữa ứng dụng và cấu hình Nginx. Bộ cài nguồn, Standalone HTTPS trực tuyến và triển khai Production kiểm tra njs. Xem [phạm vi và điều kiện](PRODUCTION_UPDATE.md).

## Bảo trì từ bước xác minh · 1.147.1

Tab đang mở nhận tín hiệu từ bước 1 của triển khai production và tự đối chiếu khi lỡ thông báo. Xem [cơ chế dự phòng và cách kiểm tra](PRODUCTION_UPDATE.md).

## Cấu hình NotifyVN khi cài đặt · 1.146.2

Bộ cài nguồn và deploy trực tiếp kiểm tra đích proxy trước khi nạp lại. Standalone và Nginx Manager sinh sẵn quy tắc riêng cho luồng. Fleet tự đối soát khi đổi bản. [Phạm vi tự động và trường hợp cần kiểm tra](NGINX_MANAGER.md#notifyvn-sse).

## NotifyVN và Tracing · 1.146.1

Fleet chuyển chỉ thị tắt bộ đệm SSE cho Nginx HTTPS. Tracing đo một lần khi ứng dụng gửi khung dữ liệu đầu tiên. Nhịp giữ kết nối và thời điểm đóng luồng không thay đổi mẫu đã ghi. Xem [kiểm tra khi triển khai](NGINX_MANAGER.md#notifyvn-sse).

## Profile cá nhân 1.5.0

[Nhạc nền](PERSONAL_PROFILE_ADDON.md) hỗ trợ Đầy đủ, Mini và Ẩn. Hồ sơ cũ giữ thẻ đầy đủ. Trình phát dùng chung một nguồn âm thanh khi đổi chế độ và chờ trang tải xong trước khi thử tự phát. Cập nhật gói riêng trong Thư viện tiện ích, giữ nguyên quyền và phiên bản lõi.

## Profile cá nhân 1.4.0

[Thẻ nhạc nền](PERSONAL_PROFILE_ADDON.md) đồng bộ thời gian và hiệu ứng với tệp đang phát trên bản xem trước đã lưu và trang công khai. Giữ nguyên dữ liệu, quyền và tài nguyên công khai của 1.3.0. Gói đã cài cần được cập nhật riêng.

## Quản lý Cloudflare · 1.145.1

[Chỉnh sửa DNS](CLOUDFLARE_MANAGER.md) và xem trước nằm trong từng dòng của bảng. Chế độ phân trang và cuộn dùng cùng quy trình xác nhận hiện có. Thêm bản ghi và tên miền phụ vẫn mở hộp thoại. Kiểm thử Chromium dùng phản hồi mô phỏng của Cloudflare.

## Bảo trì lúc cập nhật production · 1.145.0

Bộ triển khai phát tín hiệu từ khi chuẩn bị dựng bản cập nhật đến khi kết thúc hoặc xử lý lỗi. Website dùng Socket.IO để khóa và mở lại tab tại chỗ. Kết nối lại nhận trạng thái hiện tại. Xem [cách kiểm tra và xử lý gián đoạn](PRODUCTION_UPDATE.md).

## Thông báo khách truy cập · 1.143.3

Website → Thông báo khách truy cập có vùng soạn và bản xem trước. Văn bản được hiển thị theo từng lần nhập. Với mẫu EJS, bấm **Xem thử thông báo** để chạy trong khung riêng. Nút Đóng và tiêu đề mặc định dùng ngôn ngữ xem thử. Thông báo đang lưu và thời gian ẩn của khách không đổi khi nâng cấp.

## Xác thực lại · 1.143.2

[Hộp thoại chung](ADMIN_REAUTH.md) thay cả hai giao diện cũ. Thư viện tiện ích dùng cùng chính sách xác thực với các thao tác Quản trị. Passkey cho thao tác tài khoản chỉ gia hạn xác thực của phiên hiện tại trong 5 phút. Xác minh thiết bị và phê duyệt thao tác quản trị nhạy cảm vẫn được kiểm tra riêng.

## Tìm kiếm nhanh và tìm mục quản trị · 1.143.1

Hai ô tìm kiếm dùng chung danh sách kết quả và cách điều khiển bằng bàn phím. Khi chưa nhập từ khóa, lối tắt lấy từ thanh bên hoặc các mục quản trị hiện có của tài khoản. Thanh đầu trang tiếp tục gọi `/api/search` khi có từ khóa. Ô quản trị lọc tại trình duyệt theo quyền của phiên hiện tại. Xem [cách lập danh sách](GLOBAL_SEARCH_AUTO_INDEX.md).

## Điều hướng quản trị · 1.140.2

Sau khi xác minh thiết bị, các lần vào Admin trong cùng tài liệu dùng chung hàm khởi tạo của phiên bản đang tải. Nếu phiên bản đổi hoặc tệp tải lỗi, trình duyệt tải lại mã ở lượt tiếp theo. Phạm vi quyền và dữ liệu từng màn hình vẫn lấy từ lần truy cập hiện tại. Giao diện không lưu kết quả xác minh vào bộ nhớ dùng chung.

## CPU của tiến trình web · 1.140.1

Bộ thu Tổng quan và thao tác làm mới tình trạng hệ thống dùng chung thông tin tóm tắt. Mỗi lượt chỉ đọc danh mục, thông tin của bản sao mới nhất, kết quả diễn tập gần nhất và nhịp của bộ điều phối. Trạng thái tốt yêu cầu bản sao còn trong giới hạn RPO, diễn tập thành công trong 24 giờ và tín hiệu trong 120 giây. Kết quả diễn tập thuộc về bản được thử tại thời điểm đó. Luồng xác minh, phát hành và khôi phục vẫn kiểm tra dữ liệu thật.

## Trung tâm tác vụ · 1.139.1

Năm bộ đếm và danh sách dùng chung phạm vi quyền cho tác vụ hệ thống và GitHub. Mỗi lần chạy lại có kết quả riêng. Lượt triển khai đã hoàn thành trên GitHub nhưng thiếu bằng chứng kích hoạt được giữ trong lịch sử với cảnh báo chưa xác minh. Không thay đổi quy tắc xác minh bản phát hành hoặc khôi phục.

## Quản trị Website · 1.139.0

Tám trang giữ nguyên đường dẫn. Các biểu mẫu Thiết lập gửi mã phiên bản theo nhóm. Hàng đợi lưu người nhận khi xác nhận và kiểm tra lại quyền trước từng lô. Các số liệu cài đặt và lỗi HTTP phụ thuộc vào sự đồng ý thống kê của người dùng. Xem [phạm vi và giới hạn](ADMIN_WEBSITE_UPGRADE_PLAN.md).

## Giai đoạn 5 · Vòng phụ thuộc mới

Fast CI kiểm tra vòng phụ thuộc mới trên cây hợp nhất thử của PR. Auto Merge quét lại với `main` hiện tại và đối chiếu commit cha cùng cây Git sau khi squash. CI trên `main` kiểm tra commit đã hợp nhất trước khi phát hành. Bước này bao gồm CommonJS dùng `require()` ở cấp mô-đun. Báo cáo chất lượng từ giai đoạn 4 tiếp tục chạy độc lập khi các bước trước đạt. Xem [quy tắc CI](CI_POLICY.md).

## Giai đoạn 4 · Cảnh báo chất lượng mã

Fast CI so sánh các nhóm JavaScript và TypeScript bị ảnh hưởng giữa điểm chung và đầu PR. [Hướng dẫn đọc cảnh báo](CI_POLICY.md) phân biệt phát hiện mới với nhóm chưa quét được. Các điều kiện merge và phát hành giữ nguyên.

## Giai đoạn 3 · Phạm vi P3

[Đối chiếu 11 mục P3](GD3_P3.md) bổ sung kiểm thử cho bộ chọn CI, migration đã phát hành, gói add-on và tài nguyên giao diện. Giữ nguyên phiên bản của main và đường dẫn hiện có.

## Giai đoạn 3 · Phạm vi P2

[Bảng đối chiếu 19 mục](GD3_P2.md) ghi nhận các phần xem trước Code Editor, lịch sử email, dung lượng lưu trữ, kiểm tra thiết kế và cuộn bảng. Lõi giữ phiên bản 1.138.2. Khi kiểm tra bản triển khai, dùng SHA để phân biệt các lần dựng.

## Hiệu năng quản trị trên điện thoại · 1.138.2

Bộ lọc Trung tâm tác vụ dùng lớp riêng cho chế độ GitHub. Mã tải mô-đun gỡ bộ xử lý lỗi khi tải thành công và tách hàm đăng ký khỏi màn hình hiện tại. Trong thử nghiệm Chromium với dữ liệu giả lập, sau 13 lần đổi mục có 1 màn hình cũ còn trong bộ nhớ, trước đó là 11. Chưa tái hiện việc Chrome tự đóng trên điện thoại thật.

## Tiến trình và nhật ký triển khai Production

[admin-release-progress.js](../admin-assets/js/admin-release-progress.js) dựng các bước triển khai và nội dung nhật ký từ dữ liệu từng lượt chạy. Admin lưu hai tệp giao diện theo SHA để khi chuyển trang sau phát hành, màn hình Cập nhật dùng đúng bản của mô-đun tiến trình. Trang Cập nhật vẫn quản lý kết nối, bộ lọc và vị trí cuộn của từng nhật ký. Cách xác minh SHA, điều kiện triển khai và phiên bản lõi giữ nguyên.

## Profile cá nhân 1.3.0

[Tiện ích](PERSONAL_PROFILE_ADDON.md) có ba chế độ phát YouTube và danh sách nhạc nền tải trực tiếp. Bản nháp và bản công khai dùng chung tệp theo chủ sở hữu khi còn tham chiếu. Bản cài riêng cần cập nhật qua trình quản lý gói. Phiên bản lõi giữ nguyên.

## Nhật ký hệ thống trong Admin

[adminSystemLogs.js](../routers/adminSystemLogs.js) đăng ký năm tuyến xem danh sách, nhóm lỗi, so sánh, trạng thái và chi tiết trên router Admin hiện có. Các tuyến vẫn chạy sau xác thực và phân quyền. Kết quả nhóm lỗi chỉ trả về `incidentGroupKey` khi người xem có quyền `incidents.read`. API và phiên bản ứng dụng giữ nguyên.

## Trạng thái phân phối quy tắc chặn URL

Hai hàm `publicDelivery` và `observedProviders` nằm trong [urlBlocklistProviderStatus.js](../services/urlBlocklistProviderStatus.js). Chúng tổng hợp trạng thái Cloudflare và Nginx theo tên miền, đích và phiên bản quy tắc. Dịch vụ chính vẫn truy vấn dữ liệu, quản lý khóa, ghi cấu hình và lập lịch. Đợt tách mã giữ nguyên API và phiên bản ứng dụng.

## Điều hướng hồ sơ · 1.138.1

Bộ hẹn giờ sau khi lưu hồ sơ kiểm tra cả trạng thái điều hướng và vòng đời của biểu mẫu. Ca UI5 giữ phản hồi tab Bảo mật qua mốc tải lại và kiểm tra trình duyệt vẫn dùng cùng tài liệu. Các lần lưu liên tiếp chỉ giữ bộ hẹn giờ mới nhất.

## Dung lượng VPS · 1.138.0

Đã bổ sung phần đo theo nhóm cho máy chính và máy đăng ký ở Trung tâm dung lượng, dùng lại tác vụ lấy số liệu hiện có. Dữ liệu tổng hợp lưu theo giờ trên máy được đo. Bộ thu cần bật riêng. Máy Fleet chỉ có trong Tổng quan vẫn giữ chế độ lấy mẫu nhẹ. Tình trạng phát hành, kết quả đo và giới hạn thử nghiệm được ghi theo SHA trong PR.

## Quản trị Website · 1.137.0

[Tám trang Website](ADMIN_WEBSITE_UPGRADE_PLAN.md) giữ các quyền hiện có. Tham số `siteTab`, `seoTab` và liên kết Studio đưa người dùng đến phần cần chỉnh. API xem trước SEO bổ sung thời hạn xác nhận. Danh sách trang lỗi có trạng thái xuất bản tĩnh và chờ đồng bộ. Kiểm tra PWA đọc manifest, liên kết Android và phiên bản, không cập nhật cấu hình.

## Quản lý sao lưu · 1.136.0

[Hướng dẫn vận hành BK01–BK37](BACKUP_LIBRARY.md) bao gồm chỉ mục Local, phân trang R2, xóa nền, quản lý hàng loạt, dung lượng, chính sách lưu giữ, khôi phục chọn lọc và mốc gia tăng. Giữ nguyên lịch đầy đủ. Mốc gia tăng được dựng và xác minh trước khi đi qua quy trình phục hồi thông thường.

## Điều phối phát hành · 1.135.0

Dashboard song ngữ quản lý lịch, tải hệ thống, quy tắc Canary, cảnh báo, theo dõi và so sánh lần chạy. Chính sách gắn với nguồn GitHub hiện hành. Mặc định giữ luồng source và GitHub Actions. Chuyển lưu lượng theo đợt cần Fleet phù hợp. Lần triển khai đầu tiên vẫn sao lưu bằng phiên bản đang chạy. Xem [hướng dẫn vận hành](RELEASE_CENTER.md).

## Thùng rác sao lưu · 1.134.0

Admin có thể chọn nhiều bản trong từng kho Local và R2, tối đa 50 bản mỗi lượt. Giao diện gửi một yêu cầu xóa, hiển thị số bản đã xóa và bị chặn. Xóa thủ công dùng chung kiểm tra bản thay thế trong khóa thao tác. Xem [hướng dẫn thùng rác](TRASH.md#khu-cách-ly-backup-local-tr7).

## Deploy Production · 1.133.1

Đã tách đầu vào cài đặt npm khỏi số phiên bản ứng dụng và chuyển bước dựng Monaco, CKEditor lên trước bước sao chép toàn bộ mã nguồn. Docker giữ lockfile gốc cho hai trình soạn thảo. Phạm vi phát hành vẫn kiểm tra đúng cặp Dockerfile và .dockerignore. Đối chiếu cache và thời gian trên các lượt triển khai cùng máy theo [hướng dẫn AWS](AWS_SOURCE_RELEASE.md).

## Hồ sơ người dùng và Open API · 1.133.0

Cập nhật bốn thẻ trên /profile và tài liệu /open-api bằng các thành phần Metronic hiện có. Giữ nguyên quyền, API, xác minh email, đổi mật khẩu bắt buộc và luồng cập nhật hoạt động. Kiểm tra giao diện bằng dữ liệu mẫu tách khỏi tài khoản thật. Xác nhận CI và bản đang chạy theo SHA phát hành.

## Production Gate & Fleet Release · 1.132.1

Nhận diện App dispatch bằng metadata đã xác minh trong repository variable hiện có, đối chiếu cùng lúc login và ID actor thực tế của Actions; không ghi cứng App ID/Bot ID. Cổng PR, CI main, Lab, môi trường và SHA giữ nguyên. Giới hạn mỗi Fleet hook 60 phút, drain 55 phút; SSH/job và lease dung lượng đủ cho chuyển phiên bản và phục hồi. Sử dụng helper từ đúng Git object, lưu và khôi phục helper cũ trong journal. Log mã lỗi/đếm tác vụ drain đã lọc, kiểm tra dung lượng không xóa dữ liệu. Kiểm thử hồi quy/CI và runtime theo SHA của PR phát hành, không Full CI.

## Trung tâm tác vụ · 1.132.0

Trang quản trị và bảng trên thanh đầu trang dùng chung phần tổng quan theo quyền và cách hiển thị tiến độ. Các thẻ đang chạy tự xếp theo chiều rộng. Danh sách hỗ trợ chọn nhiều bản ghi, còn thông tin nguồn và loại kỹ thuật có trong Chi tiết. Dữ liệu và sự kiện vẫn lấy qua API và kết nối hiện có.

## Code Editor · 1.130.1

Code Editor dùng chung chính sách host agent với Cập nhật, giữ chế độ local khi không cấu hình kết nối. Nháp được đối chiếu với cây Git đầy đủ và SHA nguồn mới nhất đã có trên host; Push dừng trước khi thay đổi nháp nếu xung đột. Tách bước xác minh SHA khỏi App. Kiểm thử hồi quy bao gồm biến SSH không khai báo, bản nháp image cũ, file main thêm mới và xung đột. Nghiệm thu runtime và CI theo SHA phát hành.

## Diễn tập khôi phục tự động · 1.128.2

Bộ lập lịch của ứng dụng quản lý hai tác vụ mặc định theo RPO. Khi chuyển máy, kết nối lại kho và cung cấp đúng khóa. Lịch tự nhận cấu hình sau khi khởi động. Kết quả cục bộ và ngoài máy được xác minh độc lập trong cơ sở dữ liệu tạm. Xem [quy trình khôi phục](DISASTER_RECOVERY.md#lịch-drill).

## Email hệ thống · 1.128.1

Email sự cố dùng bản dịch `frontend.admin_operations.monitor_issue` khi dựng nội dung từ mã `operations.*`. HTML, văn bản thuần và trường tin nhắn trong mẫu tùy chỉnh dùng chung ngôn ngữ. Mã nhóm sự cố, lịch gửi và chính sách sao lưu giữ nguyên. Cảnh báo diễn tập ngoài máy chủ so tuổi của điểm dữ liệu đã thử khôi phục với RPO. Một bản sao mới tải lên chưa chứng minh khả năng phục hồi.

## Giao diện quản trị QuangIT

Mười nhóm quản trị dùng cùng khung Metronic trong `views/themes/default/users/content.ejs`. Hệ thống và Hệ thống nâng cao dùng một cột bên trái cho cả danh mục công cụ và menu chính. Trên điện thoại, danh mục mở trong ngăn riêng. Bảng, bộ lọc, thẻ số liệu, biểu mẫu, cửa sổ chỉnh sửa và Studio dùng bảng màu sáng/tối của QuangIT. CSS quản trị vẫn được phân phối qua đường dẫn có kiểm soát quyền.

Bài kiểm tra `test/browser/ui6-admin-adoption.browser.test.js` kiểm tra nhãn của vùng nội dung, tab hiện tại trong vùng cuộn và vị trí menu sau chuyển trang. Không thay đổi quyền, API, dữ liệu, đường dẫn hay thao tác nghiệp vụ.

## Giao diện web QuangIT · Chưa phát hành

Các bảng trong `.table-responsive` giữ từng nhãn và giá trị trên một dòng. Lịch tác vụ, phiếu hỗ trợ và tùy chọn thông báo giữ hàng và cột trên điện thoại. Nội dung chi tiết mở rộng vẫn có thể xuống dòng.

Giao diện Metronic dùng `public/css/web-ui.css` cho khung điều hướng và các thành phần dùng chung, nạp trước CSS do quản trị viên xuất bản. Trang đăng nhập, đăng ký và khôi phục mật khẩu dùng `auth-system.css`. Phong cảnh trên trang mặc định dùng lại bốn ảnh hồ nước có sẵn. Giữ bố cục do Studio xuất bản, đường dẫn, API, phân quyền và dữ liệu.

Kiểm tra hồi quy trong `test/browser/mobile-footer-ajax.browser.test.js` và `test/browser/commerce.test.js` đối chiếu mục hiện tại khi tải trực tiếp, chuyển trang và quay lại giỏ hàng. Bản chạy cần được đối chiếu sau khi phát hành.

## MCP Server · 1.127.0 · 16/12/2026

Mã nguồn triển khai P0–P7 trong [quản trị MCP](MCP_SERVER.md). Danh mục có 36 phạm vi, gồm 33 công cụ dùng được trong gói đọc và ba đăng ký riêng cho gửi NotifyVN, đề nghị xác minh lại sao lưu, báo cáo tiện ích. Phiên nền, thông tin xác thực kết nối ra ngoài, AI và lịch đều cần lựa chọn rõ ràng. Gói liên tục yêu cầu xoay token, chịu giới hạn không hoạt động và thời hạn tin cậy thiết bị.

Các bộ kiểm thử dùng MongoDB, OAuth và MCP SDK trong môi trường tách biệt, Chromium qua Admin và phản hồi nhà cung cấp mô phỏng. Đối chiếu bản chạy bằng SHA và các kiểm tra trong [hướng dẫn phát hành](../DEPLOYMENT.md). Kiểm thử tự động không xác lập quyền máy chủ ở production hay khả năng kết nối đến tài khoản bên thứ ba.

## Trung tâm cập nhật và khôi phục · 1.126.0 · 16/12/2026

Năm phần đã có trong mã nguồn gồm tổng quan và lịch sử theo lần thử, kiểm tra cập nhật và quay lui, danh mục và lưu giữ, khôi phục theo phạm vi, diễn tập mất máy chủ. Ứng dụng phân biệt bản đã kích hoạt với kết quả đồng bộ bộ điều phối. Tác vụ có tác động bên ngoài chờ đối soát sau khi khôi phục MongoDB.

Lab dùng kho mô phỏng, khóa độc lập dùng một lần và đích HTTPS cách ly. Việc nghiệm thu với kho và khóa vận hành cần biên nhận riêng cho đúng điểm khôi phục. Xem [quy trình vận hành](RECOVERY_CENTER.md) và [phạm vi kiểm thử](CI_POLICY.md).

## DB11 · Hiệu năng và vòng đời chỉ mục · 1.125.0 · 16/12/2026

Advisor dùng dữ liệu DB8 và lưu dạng truy vấn theo phạm vi database. Đã thử đặt lại bộ đếm, mất quyền, thiếu lịch sử và thay đổi chỉ mục ngoài dự kiến. Diễn tập trên replica set riêng cho cùng kết quả khi số tài liệu đọc giảm từ 3.200 xuống 1. Thời gian đo thử và giới hạn được ghi trong [DB11](DATABASE_EXPLORER_DB11.md).

Trên MongoDB 7, đã kiểm tra quy tắc so sánh chuỗi của chỉ mục Visit và một chỉ mục tiếng Việt. Trung tâm sửa lỗi nhận đúng giá trị mặc định do máy chủ cung cấp và giữ xung đột nếu không xác minh được.

## Code Editor · 1.124.0 · 16/12/2026

Bản này tiếp nối bảo vệ tab khi giải quyết xung đột (L01) và thống nhất tìm với thay (L02). Ghi lô có phục hồi (L03) dùng chung cho thay thế có chọn lọc, đổi tên ký hiệu, mốc khôi phục, đề xuất AI và bản sao phòng cộng tác.

- T01–T04, T11 bao gồm chia khung, cây tệp và thùng rác, tìm nâng cao, dự phòng phiên và bàn phím cảm ứng. Trên màn hình hẹp, trình soạn thảo trở về một khung.
- T05, T08, T10 tách nháp theo nhánh, ghi nhận đúng tập tệp đã duyệt, mở chẩn đoán theo phiên bản và khôi phục mốc riêng. Nhánh nháp là bản sao trên máy chủ. Nhánh GitHub chỉ được tạo khi phát hành.
- T06, T07 phân tích JS/TS theo yêu cầu và mở bản xem trước ở cửa sổ cách ly. T09 cần Admin và hồ sơ cho phép gửi từng vùng chọn. T12 là thử nghiệm hai người trên một tiến trình, chỉ chia sẻ bản đã lưu của một tệp.

Kiểm thử cách ly dùng MongoDB, Chromium, hai tài khoản có quyền và một tài khoản bị giới hạn. Các ca GitHub App public/private và AI dùng dữ liệu mô phỏng. Kiểm tra thiết bị thật, nhà cung cấp thật và bản đang chạy được ghi riêng theo SHA phát hành.

## DB10 · Nhập, xuất và sao chép dữ liệu lớn · 1.122.0 · 15/12/2026

Worker xử lý tệp lớn và hỗ trợ kiểm tra lại sau gián đoạn. Tệp JSONL thử nghiệm 20.816.256 byte có 50.000 dòng, gồm 4 lỗi chủ động. Sau khi ngắt cả hai tiến trình kiểm tra và ghi, việc gửi lại yêu cầu cho cùng biên nhận. Đã đối chiếu 49.996 bản ghi, 4 dòng bị loại và 100 lô. Xem [DB10](DATABASE_EXPLORER_DB10.md).

## MCP Server · 1.121.0 · 16/12/2026

Mã nguồn có bốn công cụ đọc và một công cụ gửi NotifyVN. Ứng dụng cũ không nhận thêm quyền. Nhóm tác vụ gắn với từng ID và nguồn, trả kết quả khi toàn bộ nhóm còn hợp lệ. Quản trị hỗ trợ cấu hình mẫu, xem thử, lịch sử đã lọc, hạn mức và tạm dừng từng ứng dụng. Lab dùng MongoDB tách riêng, SDK và Chromium với dữ liệu mẫu. Xem [hướng dẫn MCP](MCP_SERVER.md) để xác nhận đúng bản trên môi trường đích.

## Code Editor · 1.119.2 · 16/12/2026

Đã tái hiện lỗi 413 khi khởi động từ mã nguồn có hơn 1.000 tệp. Bản sửa dùng quyền Admin đã xác thực cho cả ứng dụng và máy chủ. Kiểm thử Docker riêng với 1.002 tệp và dữ liệu truyền hơn 20 MiB xác nhận bản sao đầy đủ, vùng tạm được dọn sau khi môi trường sẵn sàng.

## DB9 · Thay đổi và khôi phục theo lô · 1.119.0 · 15/12/2026

Đã nối giao diện Bản ghi, xét duyệt độc lập và worker CoreJob. Diễn tập MongoDB cô lập với 100 bản ghi, dừng tiến trình sau lô đầu và sửa một bản sau phê duyệt. Khi chạy lại, 99 bản được ghi đúng một lần, một bản được giữ nguyên vì xung đột. Hoàn tác khớp BSON gốc của cả 99 bản. Xem [DB9](DATABASE_EXPLORER_DB9.md) để thử lại và đối soát.

## DB8 · Phân tích cấu trúc collection · 1.118.0 · 15/12/2026

Đã thử replica set với 100 bản ghi, trong đó 85 chuỗi, 5 null và 10 thiếu. Báo cáo ghi đúng 90% hiện diện, nhận diện thay đổi kiểu và không lưu giá trị mẫu. Bộ thu chỉ mục ghi riêng từng nút từ khi xem Advisor. Xem [DB8](DATABASE_EXPLORER_DB8.md).

## DB7 · Thư viện truy vấn · 1.117.0 · 15/12/2026

Thư viện kiểm tra quyền ở mỗi lần mở, chạy và xuất. MongoDB thử nghiệm đối chiếu 79 ID trên thứ tự trộn hai chiều, kể cả trường ẩn, thiếu và null. Thử sao chép mẫu, thu hồi quyền, giới hạn xuất và thay đổi giờ mùa hè. Xem [DB7](DATABASE_EXPLORER_DB7.md).

## DB6 · Quản lý bản ghi · 1.114.0 · 15/12/2026

Documents và Workbench dùng chung dữ liệu hiển thị đã che trường nhạy cảm. Bộ lọc và thứ tự dùng Query Builder theo quyền. Truy vấn có chọn trường cần đọc lại bản ghi đầy đủ trước khi mở trình sửa. Bài thử dùng MongoDB replica set cô lập và Chromium với tài khoản quản trị và tài khoản được ủy quyền. Xem [DB6](DATABASE_EXPLORER_DB6.md).

## Tìm và thay trong Code Editor · 1.113.3 · 15/12/2026

Vị trí được xác định trên nội dung đã lưu kèm phiên bản của từng tệp. Admin có thể xem tiếp từng trang kết quả. Phần thay thế một tệp kiểm tra lại phiên bản khi lưu, từ chối bản xem trước đã cũ. Nhiều tệp tạm ở chế độ xem trước.

## Bảo vệ tab Code Editor · 1.112.4 · 15/12/2026

Xử lý xung đột chỉ cập nhật tab của tệp đã chọn. Khi có thay đổi trong lúc chờ, giữ nguyên nội dung, tạm dừng tự lưu và mở so sánh. Bài kiểm tra trình duyệt sử dụng năm tab, nguồn thử tạm và máy chủ ứng dụng với MongoDB riêng.

## CI/CD trên điện thoại · 1.112.2 · 15/12/2026

Bản vá sửa vùng chạm ở trình thiết kế và quyền đọc danh sách migration trong bốn bài diễn tập GHCR. Hai lần dựng trước đã đẩy ảnh lên và kiểm tra cache thành công nhưng lỗi tại kiểm tra khôi phục. Xác minh lại bằng lần dựng cho đúng commit trên main.

## Kiểm soát thao tác quản trị · 1.112.1 · 14/12/2026

Thay đổi phạm vi cấp vai trò, chủ sở hữu khóa API, quyền tải sao lưu, xác thực thao tác tiện ích và xử lý dữ liệu xác minh email. Kiểm thử hồi quy chính nằm trong `test/unit/admin-credential-policy.test.js` và `test/integration/admin-credential-policy-mongo.test.js`. Chờ duyệt PR. Chưa triển khai.

## CI/CD · 1.112.0 · 14/12/2026

Đã bổ sung bộ chọn kiểm thử unit với kiểm tra commit, khóa gửi trùng và định danh lượt chạy. Trình dựng ảnh GHCR dùng Ubuntu 24.04 trên GitHub. Kết quả triển khai từ mã nguồn và chứng nhận ảnh được theo dõi riêng. Xem [hướng dẫn](WORKFLOW_STUDIO.md).

## Quản lý CI/CD · 1.111.0 · 14/12/2026

Mã nguồn bổ sung trình sửa workflow, kiểm tra phía máy chủ, liên kết Code Editor và Trung tâm tác vụ, theo dõi phát hành và ngân sách ước tính. Đổi trạng thái chỉ áp dụng cho hai workflow tùy chọn. Lab và build GHCR vẫn yêu cầu đúng danh tính trên GitHub. Xem [phạm vi và hướng dẫn](WORKFLOW_STUDIO.md).

## MCP Server chỉ đọc · 1.110.0 · 14/12/2026

Mã nguồn gồm hai công cụ giới hạn theo chủ tài khoản, ứng dụng OAuth dùng PKCE S256, duyệt bằng thiết bị Admin, giao diện vi/en và hướng dẫn theo quyền. Mặc định tắt. Kiểm thử dùng tác vụ mẫu và callback cục bộ. Xem [phạm vi hoạt động và tiêu chí nghiệm thu](MCP_SERVER.md). Trạng thái triển khai phụ thuộc SHA và bằng chứng thực tế từ CI, Lab, Deploy và kiểm tra sau triển khai.

## Mô tả công khai khi nâng cấp · 1.109.1 · 14/12/2026

Tên hiển thị và mô tả dùng chung quy tắc chuyển đổi khi đọc cấu hình. Với hai khóa `siteDescription` và `site_description`, chỉ thay tên cũ khi giá trị khớp toàn bộ mẫu mặc định. Kiểm thử bằng dữ liệu chỉ đọc bao gồm giao diện, manifest PWA, cấu hình công khai và các trường cần giữ nguyên.

## GitHub App và tên mặc định ISMD5 · 1.109.0 · 13/12/2026

Đã chuyển nguồn repo sang GitHub App, ngữ cảnh Actions hoặc metadata phát hành đã xác minh. Thử cục bộ qua HTTP, Chromium và GitHub API mô phỏng với hai visibility, owner cá nhân và tổ chức, đổi tên, chuyển owner, đổi ID, thiếu quyền và mất kết nối. Kiểm tra bản cài mới và khả năng đọc dữ liệu cũ theo [hướng dẫn nâng cấp](ISMD5_REPOSITORY.md).

Ngày 14/12/2026, PR #612 đã triển khai từ repository public qua luồng AWS của GitHub Actions (lần chạy `49219949985`). Health, readiness và API di động cùng trả về `e15de64c`. Đã kiểm tra trang đăng nhập trên Chromium với hai kích thước màn hình và hai ngôn ngữ. Tên ứng dụng đã đổi sang ISMD5, nhưng mô tả cũ vẫn hiện trên trang xác thực và manifest PWA. Chưa thử chuyển installation production sang một repository private.

## Quản lý Worker · 1.108.1 · 13/12/2026

Trung tâm tác vụ xóa các dòng Worker khi thu hồi quyền hoặc thay phiên. Nếu không có mẫu mới sau ba chu kỳ, trang cảnh báo dữ liệu cũ. Khi đồng bộ HTTP gặp lỗi tạm thời, trình duyệt vẫn đăng ký lại Socket.IO. Trang giữ giới hạn 100 dòng mỗi nhóm và ưu tiên tiến trình bận hoặc đang dừng.

Core và Fleet xóa danh sách tác vụ sau khi dừng sạch. Khi tiến trình bị ngắt đột ngột, thời gian chờ vẫn là 30 giây kể từ nhịp cuối, cộng độ trễ lấy mẫu. Số Worker bận và số tác vụ đang chạy có thể khác nhau.

## Xác minh thao tác quản trị · 1.106.5 · 13/12/2026

Trạng thái xác minh thao tác gắn với phiên và thiết bị quản trị. Tách thử thách Passkey khỏi đăng nhập và ghi nhớ thiết bị. Terminal, nhập thay đổi từ môi trường chạy, xuất toàn bộ mã, Push, Apply và các thay đổi chính sách phòng thủ dùng chung thời hạn 5 phút. Vẫn có thể dừng công cụ sau khi hết hạn. Khi kiểm toán không ghi được, giao dịch cấu hình bị hủy và yêu cầu gửi ra ngoài bị chặn trước khi bắt đầu.

Đã thử bằng dữ liệu cách ly với MongoDB replica set và Chrome. Giữ nguyên thời hạn lưu của hệ thống, danh sách thiết bị và chính sách Cloudflare hiện hành.

## Nguồn dữ liệu CI và thông báo · 1.106.2 · 12/12/2026

Đã gắn danh tính repository với danh sách CI, chi tiết lượt chạy, số liệu, tác vụ và biên nhận email. Kiểm tra lại cấu hình trước khi nhận các phản hồi đến muộn. Dùng lại chỉ mục và biên nhận theo ID nên việc đổi chế độ hiển thị của cùng repository không tạo bản ghi gửi lặp. Kiểm thử dùng hồ sơ và hàng đợi thư giả lập, MongoDB cách ly. Chưa thay đổi hồ sơ Production thực tế.

## Bảo toàn backup và dữ liệu quản trị · 1.106.1 · 12/12/2026

Đã bổ sung chính sách giữ chung cho hai cách dọn, kiểm tra thành phần khi hoàn tác, giới hạn chờ chuẩn bị và tách gói tải tạm. Xóa collection yêu cầu biên nhận gắn với nội dung, tài khoản và phiên. Các lô đã ghi thành công vẫn có hiệu lực nếu lô tiếp theo dừng. Tìm số đã xử lý và mã bản sao trong bản ghi kiểm toán. Đã thử bằng MongoDB cách ly. Chưa xác nhận phiên bản addon đã cài hoặc SHA chạy thật.

## Sự cố hàng loạt và tải file qua Fleet — 12/12/2026

Đã thêm chuyển sự cố đã xử lý vào thùng rác theo lựa chọn hoặc bộ lọc, chia lô 100 hồ sơ và tiếp tục từ lô đã xác nhận. Kiểm thử MongoDB với 5.103 hồ sơ xác nhận chạy lại sau mất phản hồi và hoàn tác lô khi ghi kiểm toán lỗi. Kiểm thử Fleet qua Nginx cách ly tái hiện lượt tải bị ngắt do thư mục proxy tạm thiếu quyền ghi, sau đó tải đủ 10 MiB và khớp SHA-256 với bản sửa.

## Trình quản lý Cloudflare

Quản lý theo zone trong mục Hạ tầng, có trạng thái đọc, DNS có lịch sử và khôi phục, luồng HTTPS với chứng chỉ đã có, và xóa cache theo URL. Xác minh gói, quyền API, điều kiện Nginx và kết quả production theo SHA phát hành. [Hướng dẫn](CLOUDFLARE_MANAGER.md)

## Dùng lại Lab CI của PR — 2026-12-07

Đợt thay đổi này giữ Lab đầy đủ trước merge và bổ sung xác minh sau merge để dùng lại kết quả khi cây mã PR trùng main, danh tính PR/owner/repository và lượt Lab mới nhất cùng run ID/attempt hợp lệ. Mã khác, workflow Lab đổi so với first parent hoặc thiếu bằng chứng thì chạy Lab main. Lỗi API chặn điều phối; không dùng kết quả PR để che lượt Lab main đã thất bại. Main Fast CI và Full CI thủ công giữ chính sách hiện có. [Điều kiện vận hành](CI_POLICY.md#dùng-lại-lab-ci-của-pr-sau-merge--2026-12-07).

Nghiệm thu của đợt này cần ghi kết quả test, PR/head, run/attempt Lab, SHA merge, Deploy và runtime thực tế trong PR phát hành. Phần trạng thái này chưa xác nhận CI hoặc production đã đạt. Lượt đầu thay workflow Lab dự kiến chạy fallback main; kiểm chứng nhánh dùng lại bằng bằng chứng có workflow không đổi, riêng với việc nghiệm thu fallback.

## Trung tâm phòng thủ · Danh sách chặn URL

Lớp Hệ thống có phiên bản MongoDB, bộ so khớp trong RAM, đồng bộ node, giao diện Việt–Anh và audit. Nginx có áp dụng cấu hình và probe qua Nginx Manager cho vhost đủ điều kiện. Cloudflare đối soát và đồng bộ các rule WAF do Blocklist quản lý. Nghiệm thu lưu lượng trên node và zone triển khai được ghi riêng. Tài liệu ghi phạm vi theo từng đường vào và cách thử. [URL Blocklist](URL_BLOCKLIST.md)

Tự động hóa theo hostname bổ sung đồng bộ nền Nginx/WAF khi lưu, tắt, xóa và khôi phục quy tắc. Quản trị viên có thể bật riêng việc tự thêm đường dẫn nhạy cảm đã duyệt và chọn một hoặc nhiều lớp. Khi chuyển lớp, ISMD5 giữ cấu hình cũ đến khi có bằng chứng thay thế. [Quy trình Việt–Anh](URL_BLOCKLIST.md#tự-động-hóa-theo-hostname)

Tổng quan V2 bố trí các thẻ chỉ số, biểu đồ 7 ngày hoặc 24 giờ và trạng thái hạ tầng ngay trong Trung tâm phòng thủ. Tám tab nhóm các thao tác hiện có trong cùng giao diện. Lượt chặn lớp Hệ thống đến từ Redis khi thu thập được bật. Số đếm Nginx và Cloudflare còn thiếu nguồn tổng hợp được xác minh. [Hướng dẫn](URL_BLOCKLIST.md)

## Website Crawler · Chromium 1.3.0

Thay đổi thêm chế độ Chromium tùy chọn cho website công khai, thu SPA và lazy loading, kết xuất snapshot tĩnh và dùng lại Core Jobs cùng Socket.IO theo owner. Worker cách ly bằng mạng Docker `none` và chuyển request qua HTTP transport của addon. Phép đo VPS, kiểm sandbox, Fast CI và xác minh triển khai ghi theo phiên bản phát hành. [Website Crawler](WEBSITE_CRAWLER.md)

## Database Workbench query pagination

The Admin Workbench uses opaque, scoped cursors for ID order. Other sorts retain offset pagination. Query reads have a 2 MiB result budget and two active requests per account per web process. Numbered pages keep their existing offset and filtered count.

## Code Editor và Cấu hình GitHub — 2026-12-01

Repository production, GitHub App và hồ sơ dùng chung cấu hình đang kích hoạt. Code Editor xem trước đích và diff, giữ biên nhận phát hành và tiếp tục bước tạo PR trên nhánh đã xác minh. Xem [hướng dẫn phát hành](CODE_EDITOR_PUBLISH.md) và [cấu hình App](GITHUB_APP_MANAGEMENT.md). Kết quả kiểm thử và phát hành được ghi theo SHA.

PR #538 bổ sung bản nháp nguồn, kiểm tra main và kết nối đích, chuẩn bị hồ sơ ứng viên mà nguồn đang dùng vẫn hoạt động, và đối soát khi yêu cầu kích hoạt mất phản hồi. Phiếu chuyển nguồn ghi rõ khi ID hoặc chủ sở hữu đích chưa khớp chính sách phát hành. Kết quả triển khai và nghiệm thu thực tế sẽ được ghi trên PR theo SHA.

Các thao tác trên host dùng danh tính đã lưu trong hồ sơ Production để giới hạn token, xác minh repository của run và biên nhận, và chặn tiếp tục Push GitHub khi revision nguồn đã đổi.

Một đích được chính sách hiện hành chấp thuận có thể tạo lượt kiểm tra hồ sơ từ bản nháp đã xác minh. Host đối chiếu lại revision, App, runtime và hồ sơ active trước khi kích hoạt. Khôi phục đối chiếu danh tính hồ sơ trước. Nếu khác repository ID, host kiểm tra phiếu chuyển nguồn và revision hồ sơ còn hạn.

Nguồn khác ID có phê duyệt độc lập trong vault, gắn với repository, chủ sở hữu, chế độ hiển thị, GitHub App và SHA đã kiểm tra. Dashboard hiển thị kết quả đối chiếu. Host yêu cầu phê duyệt còn hiệu lực khi xác minh CI hoặc gửi thao tác phát hành cho nguồn khác ID đang active.

Với nguồn khác ID, máy Production đối chiếu deploy key chỉ đọc của đích và kiểm tra SHA main qua SSH. Phiếu tách bằng chứng SSH khỏi kết quả GitHub API. Sau đó, host có thể chạy kiểm tra Actions chỉ đọc và đối chiếu nội dung workflow, SHA, run, attempt cùng App bot. Kết nối từ runner vào Production và quyền triển khai tiếp tục dùng các cổng phát hành hiện hành.

## Giám sát & sự cố — 2026-12-01

SLO & công suất tách lịch sử theo khoảng, giữ số liệu cục bộ khi nguồn cụm lỗi và giữ sự cố đang mở khi chưa có số đo phục hồi. Chẩn đoán trả kết quả cùng ngưỡng cho từng phép kiểm tra. Truy vết tính p95 trên API hoàn tất của máy đang phục vụ, tách mức cảnh báo và hỗ trợ lọc span. [Phạm vi rà soát và nghiệm thu](ADMIN_MONITORING_UPGRADE.md).

Mã trên nhánh Giám sát thêm biểu đồ công suất, tốc độ tiêu hao theo đoạn 5 phút có độ phủ, lịch sử chẩn đoán 30 ngày với liên kết sự cố và điều hướng Trace ID qua Nhật ký hệ thống và Giám sát API.

## Nhật ký quản trị và hệ thống · Giai đoạn 2

Các hạng mục nâng cấp gồm liên kết kết quả tác vụ, ngữ cảnh nguồn phát log, nhóm lỗi, lịch sử tài nguyên, so sánh phát hành, cảnh báo quản trị, sức khỏe ghi log và giữ bằng chứng. Xem [hợp đồng nghiệp vụ và vận hành](ADMIN_JOURNALS_PHASE2.md).

## Nhật ký hệ thống và nhật ký thay đổi quản trị

Kế hoạch và tiêu chí nghiệm thu nằm tại [ADMIN_JOURNALS_PLAN.md](ADMIN_JOURNALS_PLAN.md). Cả hai danh sách dùng truy vấn phía máy chủ, tải chi tiết theo ID và tra chéo theo mã yêu cầu với quyền đọc tương ứng. Nút Làm mới giữ quyền chủ động khi đang xem chi tiết. Log trực tiếp chưa lưu hiện riêng với lịch sử đã lưu.

## Core C3, C5 và C6 — 2026-12-01

Updater xác minh SHA runtime trước khi ghi kết quả hoàn tác thành công và liên kết SHA nguồn, SHA đích với bản sao lưu. Nhập CSV cờ tính năng dùng cùng kế hoạch xem trước và xác nhận với JSON. Xuất từ bảng cờ dùng bộ lọc tìm kiếm hiện hành. Studio có quyền xuất bản riêng và dùng mẫu công khai cho xem trước pháp lý Việt–Anh. Thiết lập website có email liên hệ công khai tùy chọn. Bằng chứng kiểm thử và phát hành ghi trong PR.

## Core C4 — thông báo và việc cần xử lý — 2026-12-01

Tổng quan đánh dấu bản sao mới nhất thiếu biên nhận xác minh và hiện trạng thái triển khai cần xử lý. Trung tâm tác vụ cung cấp thông báo trong ứng dụng, mặc định tắt, cho yêu cầu khôi phục có hồ sơ đã ký và lượt triển khai thủ công có audit tương ứng. Mỗi kết quả theo mã nguồn tác vụ chỉ có một thông báo cho người yêu cầu. Nếu mất quyền, tài khoản không thấy thông báo trong danh sách và không mở được chi tiết. Hộp thông báo hỗ trợ lọc tin chưa đọc. Tác vụ triển khai tự động tiếp tục xuất hiện trong Tổng quan và Quản lý cập nhật theo quyền.

## Tóm tắt thay đổi bản cập nhật — 2026-12-01

Quản lý cập nhật dùng khoảng Git SHA runtime → main để hiển thị tóm tắt từ phần thêm trong CHANGELOG.md, dự phòng bằng tiêu đề commit. Mỗi dòng lịch sử main đối chiếu với cha thứ nhất, luôn hiện SHA khi số phiên bản trùng. Email cập nhật mới và deploy dùng đúng khoảng SHA, giữ hàng đợi/chống trùng và không lấy ghi chú từ bản khác. Core chuyển sang 1.82.0; 1.81.1 là số cố định chưa được tăng qua các merge trước. Bằng chứng kiểm thử/CI và runtime được ghi riêng tại PR của thay đổi.

## Tài khoản và Open API — 2026-12-01

Triển khai đăng xuất tất cả phiên, mở rộng lịch sử cá nhân, sửa/xem thống kê API key, đổi email trực tiếp dành riêng cho admin và trang `/open-api`. Dùng MongoDB giao dịch cho email/token/phiên/audit; giữ phiên hiện tại khi admin tự đổi email. [Hướng dẫn Việt/Anh](ACCOUNT_SECURITY_OPEN_API.md) mô tả quyền, xác nhận, trạng thái và cách xử lý lỗi. Bằng chứng kiểm thử lab, CI đúng commit và production được ghi riêng trong PR phát hành.

## Liên kết tài khoản — xác thực tại chỗ — 2026-12-01

Hồ sơ → Bảo mật dùng hộp xác thực chung cho Google/Facebook/Telegram, liên kết và hủy liên kết. Giao diện khóa thao tác trước xác nhận, hiển thị phương thức theo trạng thái tài khoản, tiếp tục sau mật khẩu và 2FA hợp lệ, dừng khi hủy hoặc rời trang. Chỉ lặp tối đa một lần khi API trả đúng lỗi yêu cầu xác thực lại; mất phản hồi hoặc lỗi quyền khác không tự gửi lại.

API trạng thái xác thực trả thêm khả năng dùng mật khẩu và yêu cầu 2FA, không cache và gắn với phiên còn hiệu lực của tài khoản. API xác thực kiểm phiên một lần nữa sau khi xác minh thông tin đăng nhập. Guard 5 phút, CSRF, giới hạn tần suất và chính sách mật khẩu/2FA giữ nguyên. Tài khoản chưa đặt mật khẩu chọn đăng xuất/đăng nhập lại và chọn lại thao tác sau khi đăng nhập; không tự liên kết qua phiên tài khoản mới.

Nghiệm thu dùng Mongo/Chromium cách ly trên Quangpro, tiếng Việt/Anh, sáng/tối và 320/390/1280. Kết quả thực thi, CI đúng commit và runtime production được ghi riêng tại PR phát hành; không dùng trạng thái của bản trước làm bằng chứng cho thay đổi này. Không chạy Full CI tự động.

## Core ISMD5 C0–C2 — 2026-11-30

Đã đối chiếu `ismd5-2/myapp` với ID kho `1414460988` và mốc khảo sát `main@5b019f3`. Readiness production trả về sẵn sàng với cùng SHA tại thời điểm khảo sát. Phát triển và kiểm thử Core dùng checkout riêng trên Quangpro.

| Mốc | Nguồn hiện hành và điểm tích hợp | Phạm vi của đợt này |
| --- | --- | --- |
| C1 | `AuthSession`, API `/api/auth/login-security` và `/sessions/:id`, `permissionEngine`, `adminPermissions`, `recentAuth`, `AuditLog` | Hiện lần hoạt động, đồng bộ Socket.IO theo tài khoản, liên kết yêu cầu thu hồi với lịch sử, kiểm tra quyền sở hữu và hiệu lực thu hồi |
| C2 | `backupControl`, bộ điều phối backup host, adapter `backupHost` và Task Center hiện hành | Giữ cùng mã cho lần gửi lại, ghi liên kết audit–tác vụ, kiểm quyền, kiểm xem trước và diễn tập trên MongoDB/Redis cách ly |
| C3 | Configuration Center, Feature Flags, Update Management và release-scope reconciliation | Đối chiếu lại test phiên bản cấu hình, xác minh runtime và tình huống rollback trước khi mở rộng |
| C4–C6 | Hộp thông báo người dùng, Tổng quan Admin, upload/nhập và thùng rác, Studio và bản dịch | Rà từng điểm tích hợp theo các phụ thuộc trong kế hoạch Core |

Sự kiện phiên chỉ yêu cầu các thiết bị cùng tài khoản đọc lại danh sách. Lượt cập nhật nền giữ nội dung người dùng đang chỉnh trong biểu mẫu. Yêu cầu khôi phục vẫn đi qua xác thực gần đây, kiểm quyền, xác minh bản sao và khóa tiếp nhận. Lượt thử lại đối chiếu người khởi tạo, bản sao, thành phần và bằng chứng xem trước với yêu cầu đã ghi.

## Metronic DataTables — đợt mở rộng 30/11/2026

Mã trên nhánh rollout đăng ký 132 ID cấu hình, gồm các bảng Admin, tài khoản và bảng trong Addon. Đợt mở rộng thêm Fleet/Load Balancer, Giám sát API, Trình kiểm tra thao tác, Quản lý, Sửa chữa, Phòng thủ, Android Automation, lịch sử mạng/thông báo, Browser Storage, Database Health, Workbench, Storage/Cache và phạm vi tệp Update Management. Các bảng thuộc cùng màn hình hoặc hộp thoại có cấu hình riêng. [Ma trận nguồn](UI3_TABLE_INVENTORY.md)

Kiểm kê danh mục Addon đang bật qua truy vấn chỉ đọc ngày 30/11 gồm 18 package. Sáu package có bảng dữ liệu thuộc đợt chuyển đổi gồm Banking, Domain Network, Food Order, Media Studio, OSINT và Telegram Bot. Bảng từ nội dung Markdown thuộc phạm vi trình xem tài liệu. File Manager và Quick Share dùng danh sách. Các phiên bản upgrade được tạo từ mã Git và kiểm tra trên lab.

Offsite và các thao tác dựa trên Redis SCAN dùng continuation của nguồn. Báo cáo snapshot, luồng realtime và danh mục giới hạn bởi dữ liệu nguồn hiện tại. Bản rollout được lưu trên nhánh làm việc ở quangpro trước khi đưa lên GitHub.

## Repair Center — 2026-11-30

The target switch clears the previous diagnostics and approval. Refresh reconciles a pending dispatch by command ID, and the API requires confirmation before remote execution. Workers recheck the account status before applying changes. Index diagnostics report unexpected TTL as a conflict for manual review. [Repair Center guide](REPAIR_TOOLS.md)

## Database Query and Index Workbench — 2026-11-29

The Workbench now accepts typed grouped predicates, projection and stable multi-field sorting. Query Builder opens Advisor with the same query, and the compound index builder previews the selected namespace, ordered keys, estimated document count and matching key prefixes. The release PR records MongoDB, Chromium, CI and deployment evidence. [Workbench](DATABASE_EXPLORER_DB3.md)

## Update Management V2 — 2026-11-28

Update Management resolves the current GitHub name using the immutable production repository ID and reads candidate evidence independently of deploy history. Candidate phases, verification attempts and activation reconciliation are documented in the [deployment runbook](../DEPLOYMENT.md#update-management-v2-repository-transfer). Issue [#480](https://github.com/issrsa/myapp/issues/480) tracks exact-head and production acceptance.

## Release scope reconciliation — 2026-11-28

Update Management now displays the remote, runtime and evaluated SHA separately. Production scope analysis compares the verified baseline with the pinned target. It records CI-only and other no-op decisions without claiming the target is deployed. GitHub, Quangpro and Production acceptance are recorded against the respective exact release SHA in the release PR.

## Admin Dashboard — hoàn thiện các mốc còn lại — 2026-11-23

Tạm im email theo nhóm, dữ liệu tái phát và phát hành, báo cáo SEO sau deploy, chỉnh SEO hàng loạt, Search Console chỉ đọc và đối chiếu cấu hình, quyền và Cửa hàng được nối vào các màn hình Admin hiện có. Xem [hướng dẫn Admin](ADMIN_ROADMAP_COMPLETION.md). Kết quả nghiệm thu cuối, production và điều kiện bên ngoài ghi trong PR phát hành.

## Incident assignment and deadlines — 2026-11-23

Incident details support assigning an active operator with effective incident write permission, setting or clearing a deadline, and reviewing assignment changes in the timeline. A dedicated revision fences concurrent edits and the assignment, timeline event and audit entry commit together. Incident filters include Assigned to me, Unassigned and Overdue and share the same selection semantics as bulk preview. The release PR records exact-head and production evidence.

## Admin Dashboard — Sự cố, Tác vụ lỗi và kiểm tra SEO — 2026-11-23

Incidents can group reviewed matches while preserving history and original links. Bulk updates use a reviewed snapshot and report records that changed or have ongoing recovery. Failed jobs have a reversible removal action. Website SEO scans configured public pages in batches using the existing public-origin network controls. Exact-head CI and production evidence are recorded in the implementation PR.

## GitHub Center and AWS editor apply — 2026-11-22

The implementation connects Advanced System GitHub to the existing production update manager and shows verified repository branches, commits, issues, pull requests, runs and releases. The editor has separate Apply and Push GitHub actions. Apply requires an explicit test choice and uses the same AWS transaction for the app and manager images, source and image identity, protected data services, verified backup and rollback. It records bounded, redacted diagnostics for each failed operation. The release PR records tests and production status.

## Metronic web performance acceptance — 2026-11-21

The shared shell serves Inter from the application origin, using seven variable-font subsets. Chromium loads Latin and Vietnamese glyphs and checks the public homepage for requests to Google Fonts. The versioned files come from Fontsource Inter 5.2.8 under the SIL Open Font License. Chromium timings are synthetic measurements. Production Core Web Vitals p75 needs an eligible field sample. [Fontsource package](https://www.npmjs.com/package/@fontsource-variable/inter/v/5.2.8)

## Metronic P1 account, PWA and checkout — 2026-11-21

Profile displays email verification and groups the Information, Security, Activity and Notifications tabs. Signed-in unverified users open the existing verification screen to resend an email. Corporate auth forms use shared field validation, keyboard focus and password-manager semantics. The published Studio content, legal links and language control are available through the existing public routes.

Wallet distinguishes a current balance, a previously loaded balance and an unavailable balance. Shop links deposit and wallet pages back to the cart. The support center keeps its searchable guides, ticket history, attachment access and status-based edit permissions. On narrow screens with a visual viewport reduced by the keyboard, the customer composer retains access to its submit button.

Shop includes server-side search and type filtering across cursor pages, product details, a cart summary, quote review, insufficient-funds recovery and owner-only receipt URLs. The checkout still relies on the transactional wallet debit, quote hash, recent authentication and same-key replay. The release PR records the browser, replica-set and production checks. Android keyboard and physical safe-area checks require a device.

## Metronic P1 user entry and notifications — 2026-11-21

The authenticated homepage puts account shortcuts beside published Studio content. `/app` puts Shop, Orders, Addons and Wallet first. Both notification buttons expose the exact unread count to assistive technology. The mobile footer and cookie banner share the navigation height and device safe area.

## GitHub source release transfer — 2026-11-21

GitHub reports `issha4/myapp` as the private repository with immutable ID
`1414460988`. The transferred main contains the Admin P0 squash commit
`9c01aea` from PR #436. The source release workflow, trusted merge and lab
checks, updater and AWS origin migration bind the new owner. [Deploy Production](https://github.com/issha4/myapp/actions/runs/44892529311) passed for `6ade7b0ba01d35d6ef73e542ab1c9ed4b079f457`. Production health and readiness both returned HTTP 200 and reported that exact commit.

## Admin Metronic P0 — 2026-11-21

Admin navigation uses the same grants and deep links for the desktop sidebar, search and mobile drawer. Overview links operational signals to filtered lists. Incident inspection retains the selection context. Configuration Center keeps staged changes when a revision conflict requires another review.

Users retains search, role and status filters and opens account activity, settings and security in a profile dialog according to grants. System Logs filters stored and live records by severity, HTTP status and time. Backup details show manifest provenance, release and verification alongside the existing byte-based upload and gated recovery workflow. Update Management retains a selected production run on reload and displays available per-step timing and logs.

Admin Commerce uses a paged product table and a grouped form. On a revision conflict the editor can fetch the latest product, retain user entries, show changes and wait for an explicit save. Order snapshots show entitlement status and the refund flow shows the order reference, amount and impact before confirmation. Support and Website Studio use their existing shared components and lazy lifecycle. CKEditor belongs to the editor screen, and Monaco, xterm and GPU tools retain their respective view and permission boundaries. Exact-head CI and runtime evidence are recorded with the release PR.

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


## Backup upload repair — 1.74.1, 2026-11-12

Diagnosed the retained production upload: the full package was received, but its valid
addon-data/backups directory was incorrectly blocked by the source-only directory policy.
The corrected bounded parser accepts this runtime path while preserving traversal,
secret/link/control-path and source-code bans. Shared DropzoneJS adds actual received
%/MiB, separate hashing, pause/resume and bounded retries with offset reconciliation.
Missing/expired sessions return 404/410; authorization/server failures preserve the session.
A 260 MiB Chromium transport scenario covers pause, lost ACK, 503 retry, resume, status
failure, completion failure and cleanup failure. The actual retained package also passes
the corrected parser without importing or restoring production data.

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

## Standalone doctype release validation — 2026-11-12

The follow-up regression verifies translation data precedes executable head
scripts and repeated finalization keeps one fresh bundle after the doctype.
PR #379's source fix is already merged. Its production gate rejected the PR
creator identity before credential staging; reconnecting GitHub does not change
that historical author. A follow-up owner-authored PR must pass the existing
exact-main CI, VPS3 and production checks. No gate allowlist is changed.
Production completion requires runtime and browser verification after rollout.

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

Đã triển khai chung bốn đợt theo yêu cầu: công cụ tích hợp không key; hồ sơ API ngoài dùng chung adapter; quy trình vận hành/streaming/hạn mức; Ollama và adapter Anthropic/Gemini native. Có HTTP/Mongo và Chromium matrix riêng, hướng dẫn Admin vi/en. Ollama 0.13.0 + qwen3:0.6b thực tế đạt chat Việt/JSON/streaming, chưa đạt tool-call contract. Không có key live cho ba cloud provider; fixture chỉ kiểm giao thức. CI đúng head, merge và pipeline/runtime là các gate phát hành riêng, không suy ra từ test local. [Chi tiết](ADMIN_AI_ASSISTANT_V2.md).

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

Implement Website/Admin first as selected by the owner: an enabled-by-default new-member switch, strict server-side email/OAuth creation gates and explicit web personal-data consent with a server receipt. Existing accounts keep their login/linking flows; legacy users are not marked as having consented. Native APK UI is outside this increment. Related isolated HTTP/Mongo/Chromium, exact-head GitHub CI and production identity/readiness remain release gates recorded in the PR. [Runbook](REGISTRATION_POLICY.md). No Full CI.

## Admin trusted-device isolation repair — 1.70.2, 2026-11-04

The Admin gate previously enrolled every fresh credential login automatically, so unfamiliar browsers entered without a separate Admin verification. Require explicit per-browser entry verification and accept only `verificationVersion: 1` device records; legacy browser proofs require one verification after rollout. Preserve ordinary account sessions, familiar-browser login reuse, permissions and revocation. Real Mongo/HTTP and independent Chromium-context regressions cover the reported scenario. Exact-head related/Fast CI and production identity/readiness remain release gates recorded in the repair PR; no Full CI.

## Standalone complete-session candidate — 2026-11-04

PR #310 merged at 4f9bed56; public bootstrap PR #313 merged at 0027a1a6. Their
exact-head CI/deploy and production readiness passed. The owner now explicitly
requests finishing the actual installer in this session. The public script is
HTTP 200 without login, but its release channel remains unavailable.

Current source adds official Docker provisioning, interactive first-admin setup
before public exposure, create-only Nginx/aaPanel HTTPS/renewal, portable GitHub
image+ZIP provenance verified before payload imports, and a digest-identical
read-only app mirror. The separate signer was initialized on quangpro without
using APK/production keys. Isolated regression and real runner first-admin/login/
upload/restart acceptance are required on the final exact head; source preparation
does not certify cold install, real HTTPS, app rollback or the 12-case OS matrix.
See [ONLINE_INSTALL.md](../standalone-installer/ONLINE_INSTALL.md).

The actual manual release run #41835860604 skipped at the enable gate. The
current GitHub integration returns 403 for Variables/Environment administration;
the owner is configuring the connection/settings. Keep the protected manual
release policy unchanged and preserve all three qit-phase16-db-lab volumes.

## Standalone merge and test rollout request — 2026-11-04

The owner has now authorized completing acceptance, merging PR #310 and the
normal production pipeline after merge, plus a standalone test deployment at
`test.quangit.pro`. This supersedes the earlier no-merge/no-production approval
boundary; it does not turn pending acceptance into PASS. Baseline `797cbcf1`
passed Actions #41816880277 (137 Node / 224 Python / 2 image tests, zero npm
findings, real app readiness and synthetic isolated restore/restart). Integrate
main `32466a18` with a normal merge, preserving both documentation histories;
revalidate the new exact head before merge into main.

The live test hostname currently serves the authenticated Build Center; preserve
its accounts, APK/feed routes and signing files. Remote lab/test-host access,
reviewed ingress, signed release/publisher trust and the real OS matrix remain
unverified until actual execution. Keep all three Phase 16 lab volumes intact.

## Standalone Installer Phase 17 — Draft PR #310, 2026-11-04

P0 is verified PASS at `641e15693c24a9655dbe749e261f34e5004805e9`, Actions
#41806573160. The follow-up patches all five Moderate npm findings, tests the
installed Gaxios HTTP path, adds a real synthetic CI-only Mongo/Redis isolated
restore/restart drill, and repairs private API authentication in the disabled
manual release lane. Exact-head follow-up CI remains a separate check.
See [consolidated acceptance](../standalone-installer/REMAINING_ACCEPTANCE.md).
VPS app installation, publication, app rollback and the real OS/aaPanel matrix
remain pending their specified inputs/approvals; no production readiness claim.

Work continues on `feat/standalone-installer-core-dryrun`, independently of production Fleet/Load Balance. Phase 17 validates the real app with authenticated MongoDB/Redis on disposable GitHub runners. The Redis channel ACL, Mongo keyfile validator, strict HTTP/release checks and complete standalone regression suite are covered in [CI_RUNTIME_SMOKE.md](../standalone-installer/CI_RUNTIME_SMOKE.md). Final exact-SHA CI outcome and evidence markers belong to [Draft PR #310](https://github.com/issha-1/myapp/pull/310); unit/build success alone is insufficient.

Keep the PR Draft and unmerged. No OCI image publication, VPS app installation, production change or backup/restore acceptance follows from the preview. Preserve `qit-phase16-db-lab` and all three Mongo/Redis volumes on `quangpro`. Signed OCI/ZIP release, live app lab approval, isolated restore and the real OS/aaPanel matrix remain separate gates.

## Security Defense repair — 1.70.1, 2026-11-04

Complete all six reviewed defects in one increment: distributed quarantine convergence and fenced lifecycle, preserved throttle/monitor semantics, completed-window threat evaluation and verified/recoverable Cloudflare ownership. Keep existing enable flags unchanged; reuse OperationLock/Core Cache/shared sockets. [Runbook](SECURITY_DEFENSE_REPAIR.md). Isolated behavior/Mongo/Redis/browser gates plus exact-head GitHub CI and deployed runtime evidence are required before completion; no Full CI or agents.

## Admin email batches and incident diagnostics — 1.70.0

Implement richer escaped/redacted incident emails and grouped administrative HTML email with recipient selection, durable bounded fanout, per-recipient SMTP history/retry and rolling-worker compatibility. Reuse EmailOutbox, existing ACL/audit and shared sockets; preserve ordinary transactional priority. Local Mongo/browser tests use only disposable data and transport fixtures. Exact-head CI/deploy/runtime evidence belongs to the release PR. [Runbook](ADMIN_EMAIL_BATCHES.md). No Full CI.

## Managed helper companion convergence — 1.69.7

PR308 implements automatic Overview discovery. Upgrade compatibility also requires the freshly installed helper to reconcile its own companion-file manifest: a legacy installer copies only the two files it knows, so the first refresh cannot deliver a newly added collector. Run the same verified, fenced, idempotent helper update through the new entrypoint before network/admission. The real-Mongo coordinator fixture models this legacy transition; final runtime evidence belongs to the follow-up PR.

## VPS tự xuất hiện trong Tổng quan vận hành — 1.69.7

VPS installation/LB repair is complete on main5c3957b (PR304–307): real VPS3 active, automatic rollout100%, same release, stable addons/shared state and two-backend traffic verified. This follow-up connects managed VPS registration to the existing Overview collector automatically, reuses pinned managed SSH for bounded read-only host telemetry, and keeps manual Capacity Center actions/history separate. Socket invalidation refreshes the environment-scoped host catalog; renames/removals update the selector without a page reload. Exact-head CI, browser and real VPS3 telemetry acceptance evidence belongs to this release PR.

## Prepared fleet release synchronization — 1.69.6

Real VPS3 admission succeeded after PR306, then automatic reconciliation exposed a historical release retained in the prepared profile. Successful deploy end hooks must refresh that profile even before ingress is active. Preserve exact CI/readiness checks, avoid starting ingress, and leave failed-readiness profiles unchanged. Final automatic rollout convergence and two-backend checks remain required.

## VPS package hydration filesystem correction — 1.69.6

The first real local-cache deployment exposed EPERM while hydration still used shared NFS staging; moving from that staging area to the package cache would also cross filesystems. Stage beside the final package directory and retain trusted-archive/content verification and atomic rename. A real two-filesystem regression covers hydration, temporary cleanup and corrupt-cache refusal. Exact-head CI and real VPS3 admission remain release gates.

The isolated real NFS regression reproduced EPERM with the old capability set and with CHOWN alone. Adding only FOWNER permits UID1000 create, chmod, rename and remove. The owned storage-service contract hashes its capability list so prepare recreates an old container; export IDs, anonymous UID/GID and shared data are retained.

## VPS cold startup — 1.69.6 follow-up

PR304/main74ad0a29 deployed successfully as1.69.5. Actual VPS3 now runs the SSH tunnel with SELinux Enforcing; Mongo/Redis listeners and eight NFS mounts work. Its first addon scan took333seconds before HTTP listen, exceeding the old120second readiness budget. Repeated NFS package scans also made the15-second addon readiness lease stale. Use a per-node immutable package cache hydrated and fully verified through the existing Mongo replica mechanism; keep mutable addon storage shared. Extend the bounded wait to600seconds and retain lease/cancel/admission guards. Final CI/runtime/enrollment evidence belongs to the follow-up PR.

## VPS SELinux execution repair — 1.69.5, 2026-11-03

Real VPS3 `ismd53` (AlmaLinux9.8, SELinux Enforcing) reproduced `203/EXEC`: the audit record denies `init_t` execution of the correctly labelled `ssh_exec_t` binary. A transient shell/positional launcher and an actual temporary systemd unit both ran SSH successfully through the standard `initrc_t` transition, retaining Enforcing. Source applies that launcher consistently to probe/tunnel, retains bounded per-probe journal and distinguishes stream bytes from image Size. VPS1 Fast CI:1284PASS/0FAIL/0SKIP; isolated real-Mongo coordinator:16PASS/0FAIL/0SKIP. Exact-head GitHub CI, rollout and actual enrollment remain gates recorded in the release PR; manual probe success alone does not certify fleet admission.

## VPS cleanup and diagnostic retention — 1.69.3

PR296/1.69.2 deployed; the real VPS3 removal succeeded100%, registration became inactive and managed/desired credentials were purged. A diagnostic serialization bug discarded its nested tunnel snapshot; this follow-up preserves bounded redacted text in the event journal and last node observation. The original NFS cause remains unconfirmed because the historical snapshot has no content. Exact-head CI/deployment evidence is recorded in the release PR.

## VPS transfer recovery — 1.69.2 follow-up

PR295 is deployed as 1.69.1 / d23a9fc9a22ce4a7f04535fc1bd99d2fe28ba91f. Runtime/readiness/SMTP and manager health passed. Real removal recovery then exposed slow full-image transfer. This follow-up adds a compact helper-only artifact with source provenance and dedicated SSH compression; exact-head CI/deploy and actual VPS cleanup results are release gates recorded in its PR. Original NFS cause remains unconfirmed.

## VPS recovery follow-up — 1.69.1, 2026-11-02

Reported production mount timeout is under investigation. Source adds bounded tunnel/mount diagnostics, verified-helper-before-storage recovery, empty-install removal and cancellation of obsolete-revision jobs. Tests and exact-head CI/deploy/recovery evidence are recorded in the release PR. Do not call the original network cause resolved without target-side evidence.

## Managed VPS implementation — 1.69.0, 2026-11-02

AD2-P1–P5 code is implemented on `feat/vps-lifecycle-auto-rollout-20261102`, based on PR293/main7bf4733f. Durable provisioning, physical move, exact decommission, shared-state admission and GitHub-driven rolling updates are covered by isolated two-host/VM acceptance. Real Mongo coordinator tests12PASS; shared Mongo/Redis identity proof2PASS; host/SSH/lifecycle25PASS; Chromium12-layout matrix PASS. Fresh Debian12 installation, cross-host HTTP/session/CSRF/File Manager/job/socket traffic, wrong SHA/config rejection, Redis/NFS withdrawal and recovery, failed-canary rollback/retry, retired-host transport revocation, offline cleanup recovery and last-node count1/pinned SHA all passed. Final Fast CI, exact-head GitHub and production identity/provider checks are release gates recorded in the release PR. These fixtures are not production topology or HA/PITR certification. Recovery/PITR stays BLOCKED; R8/HA stays PAUSED.

## AD2-P VPS lifecycle automation — requirements recorded, 2026-11-02

Source reviewed at issha-1/myapp main 4e62c5ab719b580be0293b9991c5e406463a498c / core1.68.0. Current host bridge has encrypted managed keys, create/update and pinned SSH, but key/helper installation is manual. Existing LB controller uses same-host A/B slots; registering a remote host does not provision it or provide multi-VPS admission.

Owner now requests automatic Add → install/build/configure/verify/join LB, Edit & Rebuild, Detail/connection checks and Delete → drain/leave/exact cleanup. Added [VPS_LIFECYCLE_AUTOMATION.md](VPS_LIFECYCLE_AUTOMATION.md) and AD2-P1–P5 follow-up to both roadmaps. This update records requirements only; no provisioning/controller/runtime implementation or host deletion occurs. AD1–AD6 implementation/checklists remain preserved; all AD2-P items are PLANNED. Shared-state/addon/socket/worker compatibility, immutable release identity and real two-VPS tests gate admission. Unreachable cleanup stays pending; app-node balancing is separate from infrastructure HA/PITR. No Full CI requested.

## ISMD5 1.68.0 — Admin Operations và Studio, 2026-11-01

Đợt triển khai theo yêu cầu làm AD1–AD6 cùng Studio Giao diện/CKEditor. Mã đang qua gate nghiệm thu trên worktree VPS2; chỉ gọi deployed sau exact-head CI, merge thường và kiểm runtime production. Runbook và phạm vi thực tế: [ADMIN_OPERATIONS.md](ADMIN_OPERATIONS.md), [LAYOUT_STUDIO_PRO.md](LAYOUT_STUDIO_PRO.md).

AD1: Tổng quan mặc định dùng collector chung, partial/stale, tám KPI và App.socket; Analytics/URL cũ được giữ. AD2: inventory host SSH có fingerprint, history/forecast, capacity lease và cleanup exact-object preview. AD3: Redis SCAN/type/TTL/size, INFO/slowlog đã bỏ đối số, sửa CAS/TTL/invalidation có preview. AD4: command/query shapes không literal, currentOp/pool/replica/oplog và history có budget. AD5: branch/PR, merge ba chiều vào draft, fingerprint drift, dependency audit, staging private có owner/TTL/resource isolation. AD6: local/session/IndexedDB/Cache/SW của trình duyệt hiện tại và diagnostics metadata opt-in. Studio: CKEditor5 tự host, code/rich/canvas inline, layers/properties, undo/redo, block library, responsive preview, audit cấu trúc và so sánh published/draft.

Bằng chứng local hiện có: HTTP/socket/Mongo/Redis integration; hai host thực tế qua SSH pinned; Studio browser 12/12 và Admin Operations browser 12/12 (vi/en × sáng/tối × 320/390/1280). Kết quả cuối, SHA/PR/CI/deploy được ghi trong PR phát hành. **Recovery/PITR toàn dịch vụ vẫn BLOCKED**: chưa có base backup nhất quán + oplog archive/offsite + timestamp/full-service restore drill. R8/HA vẫn PAUSED. Không Full CI, không sửa Leader Scanner hoặc mã ứng dụng Android.

## Admin Operations roadmap — planning only, 2026-11-01

Owner requested comparison of two proposals and saving the selected plan. Source baseline reconfirmed at main 28ea0b1772d432fe172ebbb453d1ec1efcb29fc1 / 1.67.1; this documentation update does not certify a fresh runtime/resource audit. Selected order: AD1 realtime operational overview (AD0 preflight included) → AD2 Capacity Center → AD3 Redis Inspector → AD4 Database Performance → AD5 Git/staging → AD6 Browser Storage. Capacity is moved ahead of Redis because disk/build headroom is the current planning constraint; the supplied 5.4 GiB/81% VPS1 reading is historical and must be remeasured.

Details and unticked acceptance checklists: [ROADMAP_ADMIN_OPERATIONS.md](ROADMAP_ADMIN_OPERATIONS.md); priority entry: [ROADMAP.md](ROADMAP.md). Reuse existing collectors/BFF/grants/navigation, add core freshness/partial-failure/alerts from AD1, preserve Analytics separately. No application implementation or cleanup is performed by this update; every AD phase remains PLANNED. Recovery/PITR has separate prerequisites/evidence; R8/HA stays PAUSED. No Full CI requested. Documentation checks/CI are not acceptance of UI, collectors, restore or failover.

## API monitoring tab styling — 1.67.1, 2026-11-01

Production screenshot review found the initial Live button retained primary styling after selecting another API tab. Use native Metronic nav-item/nav-link styling and verify the selected underline, text distinction and ARIA state across the real browser matrix. Complete VPS checks, exact-head CI and normal deployment before closing this follow-up. VPS Fast CI1213PASS/0FAIL/0SKIP and real Chromium2PASS/0FAIL/0SKIP; all12layouts verify all four selected-tab styles/ARIA. Exact-head GitHub and production evidence belong to the release PR. No Full CI or Android/Leader Scanner source changes.

## API/cache video review follow-up — 1.67.0, 2026-11-01

Owner explicitly requested all necessary review fixes in one increment, then added unified Advanced API monitoring/management, actual JSON details with adjacent copy, grouped catalogue and corrected history: Redis deadlines/recovery and expired cleanup, socket-only cache monitoring, OpenAPI/cursor count contracts and actual web/PWA dashboard BFF consumption. Shared addon visibility/entitlement services remain authoritative. See [API_CACHE_COMPLETION.md](API_CACHE_COMPLETION.md). VPS targeted/Redis/Mongo/browser gates, exact-head GitHub CI and release/runtime evidence are required before completion; no Full CI. Do not start unrelated roadmap/native/Leader Scanner work.

## Grouped Admin navigation — 1.66.0, 2026-11-01

System now groups monitoring/incidents, logs, tasks/schedules, email, releases and backups. Advanced System groups infrastructure/defense, database, data/storage, integrations, module maintenance and development. Permissions appears under Users; the existing PWA/TWA settings appear under Website. Feature URLs, grants, API and editor semantics remain unchanged. Context help retains existing direct links. Navigation uses a desktop sidebar and a mobile drawer, with an Advanced tools catalog as default instead of opening the source editor. Only the selected Advanced renderer dependencies load. See [ADMIN_GROUPED_NAVIGATION.md](ADMIN_GROUPED_NAVIGATION.md); exact-head CI and production evidence belong to the release PR. No Full CI requested.

## Admin trusted devices, Docker and tracing — 1.65.0, 2026-10-29

Requested work: relocate Docker into Advanced System; verify unfamiliar devices once on Admin entry with password/2FA or Passkey; review Trace & Performance. Additive persistent trust, API/socket/body-parser enforcement, revocation, legacy route redirects, request-lifetime/dirty-policy/cursor fixes and bilingual guides are implemented. Acceptance and operational details: [ADMIN_DEVICE_TRUST.md](ADMIN_DEVICE_TRUST.md). VPS checks, exact-head CI and production identity are release gates recorded in the PR; no Full CI requested. Leader Scanner and Android application sources remain excluded.

## Table record modal scope — 1.64.2, 2026-10-29

Restore page layouts for settings, profile/security/notification forms, language management, layout/SEO/automation/code workspaces and addon forms. Table-row record editors opt in explicitly; legacy addon forms stay inline without package replacement. Admin content policy and authorized protected-document editing remain. Scope/runbook: [TABLE_RECORD_EDITORS.md](TABLE_RECORD_EDITORS.md). Exact-head CI and production evidence belongs in the release PR; no Full CI requested.

## Admin editor follow-up — 1.64.1, 2026-10-29

Remove application content quotas for full Admin editors and restore only Code Editor to an inline workspace. The owner explicitly authorized direct full-Admin editing of protected system collections; delegated restrictions, snapshots, CAS, audit and masking remain. See [ADMIN_EDITOR_POLICY.md](ADMIN_EDITOR_POLICY.md). Exact-head CI and production verification are required release gates; no Full CI requested. Local VPS Node 22/PHP validation: Fast CI 1121 PASS/0 FAIL/0 SKIP; protected-document/large-upload Chromium test PASS across twelve layouts. Existing Code Editor Chromium regression also passes twelve layouts. GitHub and production evidence is recorded in the release PR. Native addon teardown also covers clients that disconnect before response listeners are attached; the real-Mongo regression explicitly exercises that race.

## ISMD5 1.64 — 2026-10-29

Dropzone/File Manager streaming, Admin default unlimited application storage quotas, durable per-addon/per-role limits and ISMD5 modal editors are implemented. See [ADDON_LIMITS_AND_MODALS.md](ADDON_LIMITS_AND_MODALS.md) for SDK contracts, data-version boundaries and test scope. Exact-head Fast CI, immutable installed-addon rollout, Nginx configuration and runtime verification are release gates. Leader Scanner and Android applications remain excluded; no Full CI requested.

## ISMD5 audit fixes — 2026-10-28

Version 1.63.3 addresses the ISMD5 security, concurrency, performance and UI findings. Scope excludes Leader Scanner and Android app changes. The implementation, patched Monaco ESM build, single-node backup restriction and operator recovery steps are recorded in [ISMD5_AUDIT_FIXES.md](ISMD5_AUDIT_FIXES.md) and DEPLOYMENT.md. VPS isolated Mongo/HTTP checks, Chromium fixtures and exact-head Fast CI remain separate evidence; a pushed branch is not deployment acceptance. No Full CI requested.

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

## DB5 — Database Query Advisor and Index Usage (2026-10-22)

DB5 extends the database Workbench with an independent `database.performance.read` permission. Restricted DB3 typed conditions are analyzed with bounded MongoDB queryPlanner-only Explain (never raw explain or result documents). The new Metronic tab reports COLLSCAN/IXSCAN stages, selected index names, heuristic review-only candidate fields, and paginated per-node `$indexStats` counters (unavailable is not zero). No automatic index changes, profiling, raw query commands or production database mutations. See `docs/DATABASE_EXPLORER_DB5.md`. Development on VPS2, Fast CI only; DB4 authenticated production browser acceptance is deferred to Work.

## DB4 — Backup posture, two-person restoration approvals and audit (2026-10-22)

DB4 adds a Metronic v8.2.1 database governance panel: read-only existing backup inventory/verification, 90-day approval evidence, collection-scoped sanitized audit and 24-hour single-use document restore requests with independent reviewer, recent authentication, CSRF, fail-closed transactional audit and DB2 revision-protected transactional restore. See docs/DATABASE_EXPLORER_DB4.md. DB2 direct legacy restore remains unchanged; mandatory global approvals require a separate policy migration. Isolated VPS2 test and Fast CI only; Work production browser acceptance deferred.

## DB3 — Query / Aggregation / Index Workbench (2026-10-22)

DB3 extends DB1/DB2 with read-only typed query builder and generated bounded aggregation, plus constrained index listing/create/drop with separate grants, recent auth, CSRF, pre-audit and user confirmation. vi/en Metronic nav tabs and contextual guide. Work on isolated VPS2 branch/PR; browser and MongoDB acceptance and Fast CI are release gates, not production acceptance. Runbook: docs/DATABASE_EXPLORER_DB3.md. Do not run Full CI without request.

## DB2 — MongoDB Document Editor (2026-10-22)

DB2 adds document browsing and targeted CRUD/restore to DB1, with independent document.read/write/delete grants, pre-write snapshots expiring after 30 days, audit and CAS in transactions, recent auth, CSRF, Metronic/i18n and server paging/infinite scroll. Isolated Mongo transactions and Chromium vi/en were tested on VPS2. Fast CI and exact-head GitHub checks are required before merge; production has not received DB2. See docs/DATABASE_EXPLORER_DB2.md. No Full CI requested.

## DB1 — MongoDB Database Explorer (2026-10-22)

DB1 read-only explorer added to Admin → Advanced System, separate from Database Health: MongoDB authorized database listing, scoped collection metadata, 20-row server pages and 80% infinite scroll, Metronic line tabs, vi/en guides and database.read API gate. Source branch feat/db1-database-explorer-20261022, 6 targeted unit tests, static/i18n/guide check and disposable MongoDB 8 metadata acceptance passed; VPS2 Fast CI 985/985 unit PASS, disposable Chromium vi desktop 1280/en mobile 390 browsing and filtered collection search PASS; GitHub head CI/deploy status tracked in PR #156. No production deployment or Full CI requested. DB2 editing is out of scope.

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

## Table Pagination Phase 2 — started, NOT complete (2026-10-17)

Issue #104: source-first inventory at [TABLE_PAGINATION_PHASE2.md](TABLE_PAGINATION_PHASE2.md), initial 31 candidate first-party files. Email Outbox is first server-side cursor pagination migration; helper 80% from merged PR #103. Other UI/backend lists and virtual scrolling require separate audit/acceptance. No Full CI, no production changes in this worktree.

## Android auth UI refinement — 2026-10-17

Native 0.2.1-A2 (versionCode3) replaces default Material colors and stacked equal-weight buttons with a navy/teal light/dark palette, ISMD5 wordmark, readable page headings, a bounded 480dp form card, rounded inputs and distinct primary/secondary actions. Password visibility toggles are localized, do not persist state and remain disabled during mutations. Remember-session has a single full-row checkbox semantics target; recovery is adjacent. Secondary verification/session tools are expandable. CAPTCHA remains available when enabled by the server; no provider/session/backend policy changes. Font scaling, keyboard/insets and long content use flexible dimensions and scrolling; physical Android visual/accessibility acceptance remains pending.

Native build/lint/test/signature evidence is recorded at the release PR and docs/ANDROID_A2_AUTH.md. A3 Admin Dashboard and A4 physical-device/live-provider acceptance remain separate. No Full CI.

## Android A2 — xác thực native · 2026-10-16

A2 triển khai Compose vi/en login/register/forgot/reset/verify, 2FA/phê duyệt, forced password, Keystore vault/remember, logout/thu hồi/reconnect và CAPTCHA browser ticket proof dùng một lần. Native-dev versionCode2, chữ ký debug ổn định riêng, App Links/DAL tách TWA; release variant vẫn tắt. [Phạm vi, runbook và giới hạn](ANDROID_A2_AUTH.md), Issue [#90](https://github.com/isbase64/myapp/issues/90). Exact-head CI/merge/deploy/runtime và APK evidence được ghi ở PR phát hành. Không Full CI. A3 Dashboard và A4 Android thật/live CAPTCHA/Keystore/App Links verification vẫn PENDING; không đánh dấu UI thiết bị PASS.

## Android A1 — API contract và nền native · 2026-10-16

A1: audit 50 auth/276 admin/3 system registrations, contract cookie/CSRF/session/challenge/permissions và các gate CAPTCHA/browser handoff/reset. Nền Kotlin/JVM + Compose tại android/native, debug package riêng, release tắt. 17 Kotlin/TLS tests, build/lint/signature/package và probe read-only client Kotlin thực PASS; lint 0 lỗi/4 cảnh báo. Chưa có form auth/Admin Dashboard hoặc nghiệm thu thiết bị. [Contract và evidence](ANDROID_A1_CONTRACT.md); exact-head CI/merge/runtime tại PR. Không Full CI. A2–A4 vẫn PENDING.

## Android native builder — VPS3 · 2026-10-16

Theo yêu cầu dùng VPS3 tạm trước khi có VPS2, builder Kotlin/Compose headless trên VPS3 đã build thử PASS: APK Compose ~9,9 MiB, assembleDebug/lintDebug 48 tasks, chữ ký v2 và manifest PASS; lint 0 lỗi/4 cảnh báo. SDK36/BuildTools35/Gradle8.13/JDK17, swap2GiB; khóa ký cũ giữ nguyên. Issue #81. Chưa triển khai đăng nhập/đăng ký/quên mật khẩu/Admin Dashboard. Runbook: [ANDROID_NATIVE_BUILDER.md](ANDROID_NATIVE_BUILDER.md); bằng chứng build nằm trong runbook; exact-head GitHub CI/merge ghi tại PR. Không Full CI; Android thật vẫn chưa nghiệm thu.

## Menu & Đặt món F2 — RELEASED / addon 1.10.0 · 2026-10-16

F2 PR #85 merged tại 8b12bb78e8e2aa062c37adf67983158513db98c4. PR CI 38897325738, main CI 38897414997 và Deploy Production 38897441135 đều completed/success. Runtime RELEASE_SHA trùng commit, /api/system/health và /api/system/ready HTTP 200.

Package production đã nâng qua manager/official example với SystemTask và audit addon.update, có snapshot/ZIP 1.9.0 để rollback. Version 1.10.0, bốn file assets/menu.js, assets/menu.css, views/menu.ejs, services/restaurant.js khớp source phát hành. Hash menu và số lượng đơn trước/sau bằng nhau; enabled=false được giữ nguyên. /share/food-order trả 404 đúng trạng thái tắt do Admin đã chọn.

Fast CI 47/47 PASS, static/format/hygiene PASS. Chromium với addon cài thật/Mongo riêng: 24 checkout vi/en × light/dark × 390/1280 × ba hình thức, coupon/DB totals/edit/XSS/keyboard/language/error translation PASS; F1 loss/reload fixture 4 combinations PASS. Không Full CI. Tương tác production và Android thật chưa nghiệm thu vì addon đang tắt; không tự bật. F3–F6 PLANNED. Chi tiết [FOOD_ORDER_UPGRADE.md](FOOD_ORDER_UPGRADE.md).

## F1 — phát hành đã xác minh · 2026-10-16

PR #82 đã merge: 7f5cae8116c2b1a37e1e5e1d21a72f5e4e9683d3. PR CI 38787012809, main CI 38787144796 và Deploy Production 38787197192 đều completed/success. Kiểm tra ngày 16/10: runtime RELEASE_SHA trùng commit; /api/system/health và /api/system/ready trả HTTP 200.

Package food-order 1.9.0 đã cài qua library lúc 03:01 ngày 16/10 (Asia/Ho_Chi_Minh). Hash của assets/checkout.js, assets/menu.js và views/menu.ejs trong package đã cài khớp source phát hành. Audit sau đó ghi enabled true → false lúc 03:09:36; health healthy, lastError rỗng. Giữ nguyên trạng thái tắt do thao tác quản trị. Trang /share/food-order trả 404 khi tắt; không coi đó là lỗi triển khai, cũng không chứng nhận nghiệm thu đặt món trên production.

Unit 6/6; browser fixture vi/en 390/1280; VPS Fast CI 53/53 đều PASS. Không Full CI. F1 đã phát hành/cài package; nghiệm thu tương tác production và Android thật chưa thực hiện. F2–F6 vẫn PLANNED.

## Docker D4 — isolated sandbox tested; NOT DEPLOYED (2026-10-15)

On main `1b0cf8d`, post-merge D3 27/27 regression PASS. D4 Issue #62 implements host-policy gated Compose build-only/update with source SHA, resource checks, async receipt/log worker and SystemTask registry, Docker image/health-based rollback. Sandbox build-only kept container ID; update recreated and kept volume; intentional build failure unchanged; unhealthy image rolled back to healthy prior image and kept volume. Production agent/policy, browser/mobile QA, runtime release and Full CI pending/not requested. See docs/DOCKER_ADMIN_D4.md and D4 PR.

## Docker D3 — source implementation, sandbox-tested; NOT deployed (2026-10-15)

D3 Issue #61 adds controlled start/stop/restart atop merged D1/D2 with docker.operate, protected HTTP preview/execute/history/reconcile, explicit host policy, durable receipts and deploy lock. Real isolated test container Start/Restart/Stop PASS on VPS1 and removed afterward. Admin/browser acceptance/host production policy+scripts remain pending; no Full CI or production actions. Evidence in [DOCKER_ADMIN_D3.md](DOCKER_ADMIN_D3.md) and PR/Issue #61.

## Docker D2 — implementation in standalone PR, not deployed (2026-10-15)

Following merged D1 PR #64, D2 Issue #60 adds per-container image ID/restartCount/CPU/RAM sampled metrics, log tail/follow/download with docker.logs permission and bounded read-only agent commands; Metronic vi/en, Socket.IO cleanup and no browser polling. Host scripts still require separate approved sync. No D3/D4/D5 features; no Full CI. Test/PR head evidence in PR discussion. See [DOCKER_ADMIN_D2.md](DOCKER_ADMIN_D2.md).

## Docker D1 — source ready for PR review, runtime not deployed (2026-10-15)

Chỉ triển khai phạm vi Issue #59 trong Epic #58: inventory đọc Docker có quyền riêng, trang Admin Docker, host agent read-only và Socket.IO chung. Không bật restart/rebuild/log/multi-VPS. Tests/Fast CI được ghi tại PR sau khi chạy. Chưa cài host scripts vào production, chưa có runtime/Android evidence. Xem [DOCKER_ADMIN_D1.md](DOCKER_ADMIN_D1.md).
## Navigation N1–N8 — WEB_ACCEPTED / ANDROID_SEPARATE · 2026-10-16

N1–N7 đã merge/deploy; N8 PR #57 đã merge/deploy ngày 15/10 (SHA 2c7a2b8). [Báo cáo nghiệm thu 16/10/2026](NAVIGATION_FINAL_ACCEPTANCE_20261016.md). Nghiệm thu lại source hiện tại bằng unit/HTTP/Chromium cô lập, resource soak, rollback và production canary theo đúng SHA. Gate Android/PWA/TWA thật trước đây vẫn chưa thực hiện; được tách khỏi nghiệm thu web để bàn ứng dụng Android native theo yêu cầu mới, không đánh dấu thiết bị PASS. Không Full CI, không tự nâng package Personal Profile. Các mục triển khai cũ phía dưới là lịch sử, không phải trạng thái runtime hiện tại.

## Navigation N3–N7 approval and merge — 2026-10-15

Chủ repository duyệt N3–N7 và yêu cầu merge PR #52–#56. Giữ lịch sử dependency bằng merge commits; cập nhật nhánh N5/N6/N7 từ main, giải quyết xung đột tài liệu và giữ cả addon lifecycle/draft guards. Source N7 không đổi so với bản 1e34a0b đã kiểm thử; chỉ đồng bộ lịch sử/tài liệu. Fast CI phải PASS trên head mới trước merge. Evidence cuối tại PR #56. N8 vẫn PLANNED; không chạy Full CI hoặc tự thay package Personal Profile đã cài. Main CI/deploy/runtime SHA và health/readiness là chứng nhận riêng, không suy ra từ PR merge.

Các mục ngày 2026-10-14 bên dưới là snapshot trước khi được duyệt.

## Navigation N7 transitions — 2026-10-14

N7: Issue #47, PR_REVIEW trên N6 fc9a08d + dependency N4 eefa784 (merge checkpoint 9373616); N3/N4/N5/N6 PR #52–#55 vẫn chưa merge. Same scope/shell + contract v1 dùng AJAX; khác dùng native với loader theo Website Cơ bản, draft guards và pageshow cleanup. Personal Profile mẫu 1.0.5, không tự cập nhật package đã cài. Ma trận/acceptance/rollback: [NAVIGATION_N7_TRANSITIONS.md](NAVIGATION_N7_TRANSITIONS.md), evidence cuối tại PR. Main/runtime vẫn N2 728362d. Không Full CI/deploy; N8 chưa triển khai.

## Navigation N6 Addons — 2026-10-14

N6 Addons: [NAVIGATION_N6_ADDONS.md](NAVIGATION_N6_ADDONS.md), Issue #46, PR_REVIEW trên N5 5bc457d (phụ thuộc PR #54 và PR #52 chưa merge). Metadata route từ catalog được phép, owned mount/unmount API, registry socket đồng bộ và addon mẫu mới không đăng ký router. Main/runtime vẫn N2 728362d; N4 PR #53 là sibling không nằm trong N6. Evidence kiểm thử/Fast CI cuối ở PR riêng; không Full CI/deploy. N7–N8 chưa triển khai.

## Navigation N5 Public/Profile — 2026-10-14

Issue #45, PR_REVIEW phụ thuộc N3 PR #52 (a53e14e, chưa merge). Profile tabs dùng router/history N3 qua link SSR hiện có; cleanup Activity/observer/recovery download. Personal Profile mẫu 1.0.4 có standalone/native metadata và bootstrap tối thiểu, vi/en/theme/Metronic feedback; không ép AJAX chéo CSP/layout. Installed-addon Mongo/HTTP và Chromium evidence/Fast CI cuối trong PR riêng. N4 PR #53 sibling đã PASS CI; main/runtime vẫn N2 728362d. Không Full CI, không tự merge/deploy hoặc đổi package đã cài. Xem NAVIGATION_N5_PUBLIC_PROFILE.md.

## Navigation N4 Protected — 2026-10-14

Issue #44, PR_REVIEW phụ thuộc N3 PR #52 (a53e14e, chưa merge). Admin/Core/Shop query tabs qua router chung; cleanup Deposits, stale Admin/Mobile reads và draft guard có checkpoint. Backend tiền/quyền/CSRF không đổi. Targeted units, real-server Chromium matrix và financial browser regressions; exact-head Fast CI/evidence trong PR riêng. Main/runtime vẫn N2 728362d. Không Full CI, không tự merge/deploy. Xem NAVIGATION_N4_PROTECTED.md.

## Navigation N3 router/lifecycle — 2026-10-14

Issue #43, PR_REVIEW trên main 728362d sau N1/N2 đã merge. N2 Fast CI 38547193639, main CI 38547292897, deploy 38547331772 PASS; health/readiness runtime đúng SHA và read-only smoke 5/5 PASS. N3 dùng contract N2 fail-closed, request dedupe/confirmation generation/abort/hydration serialization, document nonce capture, page cleanup registry và adapter cleanup hiện hữu, history scroll/focus/menu/title. Unit/HTTP regression 74 PASS; Chromium N3 12 viewport/language/theme combinations + native/loader cases, existing navigation/loader PASS. Final exact-head Fast CI/GitHub/browser evidence ghi tại PR. Không Full CI, không tự merge/deploy N3; N4–N8 chưa triển khai. Xem NAVIGATION_N3_ROUTER.md.

## Navigation N1 approval — 2026-10-14

Chủ repo đã duyệt N1/N2. N1 PR #50 merged tại 1aac50110296954b6325360ec62d2966fe7721f8; Fast CI 38546699735 PASS. N2 đang cập nhật main và kiểm Fast CI trước merge. Không Full CI; nghiệm thu runtime theo pipeline riêng.

## Navigation N2 backend contract — 2026-10-14

Issue #42: tập trung metadata fragment/document/native, metronic/standalone layout, target, scope compatibility, UTF-8 title và no-store/Vary trong services/pageNavigation.js; view/native addon helpers dùng chung. Giữ auth/permission/CSP/CSRF/API/download/OAuth/SEO; bổ sung header-derived container meta, không đổi router frontend (N3). Targeted 49 PASS và real Mongo/JWT/installed Personal Profile 77 HTTP probes PASS; Fast CI/Chromium/exact-head evidence tại PR. PR_REVIEW; N1 PR #50 chưa merge, VPS2 offline; không Full CI/deploy. /setup scope thực là appearance, sửa kết luận mismatch chưa chính xác ở N1. Xem docs/NAVIGATION_N2_CONTRACT.md.

## Navigation N1 audit — 2026-10-14

Issue #41: 414 core method/path registrations, 46 native example manifests; shell/CSP/guard/SSR/callers/lifecycle và native route pairs. Docs-only diagnostics: 47 targeted PASS, baseline Chromium 390/1280 PASS, 132 isolated HTTP cases và 14 scope/standalone pair checks PASS; Fast CI evidence tại PR. PR_REVIEW; VPS2 offline, authenticated installed-addon/Android acceptance chưa chứng nhận. Không runtime changes, Full CI, merge/deploy thủ công. Xem docs/NAVIGATION_N1_INVENTORY.md và docs/NAVIGATION_N1_TEST_MATRIX.md.

## Website loading modes — 2026-10-14

Add Metronic default / enhanced Skeleton options to Admin Website → Basic, stored in configs site_page_loader. Shared .page-loader renders both effects with a bilingual timeout alert, Reload / Wait longer. Includes responsive/light-dark styles and route support. Docs/PAGE_LOADER_MODES.md, automated browser/unit tests.

## LoadPage visual feedback / CSP audit — 2026-10-14

Confirmed public homepage is standalone Personal Profile and CSP scopes cause protected/profile/appearance native reload; do not bypass CSP. Content-only AJAX skeleton preserves app chrome. Details docs/GLOBAL_AJAX_NAVIGATION.md.

## Global AJAX navigation — 2026-10-14

Chuẩn hóa chuyển trang nội bộ vào App.navigate/loadPage dùng cho web/PWA/TWA/Admin/Addons/Shop. Single listener, query/hash/back, title header, abort stale requests and fallback native for auth/download/CSP. Regression in test/unit/global-navigation.test.js + test/browser/global-navigation.browser.test.js. Xem docs/GLOBAL_AJAX_NAVIGATION.md; R8/HA paused.

## Android signed release #6 – 2026-10-14

QA Debug #5 PASS with APK artifact; release_signed #6 failed because Bubblewrap build validates obsolete SDK bin/tools paths. Switched release to Gradle assembleRelease/bundleRelease, SDK zipalign/apksigner, JDK keytool/jarsigner with signature verification. Fresh release_signed run needed on merged main before declaring APK/AAB ready.

## Android TWA QA Debug #4 – minimum SDK (2026-10-14)

QA Debug run 38458624704 passed Bubblewrap generation but failed `:app:processDebugMainManifest` due to androidbrowserhelper 2.7.4 minSdk API 24 vs project API 23. Updated TWA manifest to minSdk 24, preflight asserts >=24; APK not yet confirmed until manual rerun.

## Android QA debug #3 root cause (2026-10-14)

SDK/setup-android v4 PASS; failure from Bubblewrap updateConfig interactive JDK prompt (exit 130). Patched runner Bubblewrap config, added tests and docs/ANDROID_KEYSTORE_VPS3.md. QA Android build must be rerun manually after merge before claiming APK ready.

## Admin mobile UI + infinite pagination — 2026-10-14

Auto-load Admin Thống kê khách truy cập, Users, Emails khi cuộn 80% bằng helper; dropup ngôn ngữ trên footer; Font Awesome KPI Thống kê/Users; fingerprint TWA badge wrap. Chi tiết docs/ADMIN_MOBILE_SCROLL_FIX.md. Backend và R8/HA không đổi.

## Android SDK + Push toolbar hotfix — 2026-10-14

Lượt Android QA debug #1/#2 fail ở setup-android@v3 do sdkmanager tools đã ngừng phát hành, sửa v4 với packages: platform-tools; Push nhỏ cạnh Đọc tất cả. Bổ sung signing guide. APK debug vẫn chờ workflow thủ công chạy lại sau merge.

## M4 Android QA — 2026-10-14

Sửa push control ở đầu Thông báo, fix double-active footer khi đóng overlay. Thêm manual Android TWA Packaging + preflight + Nginx SW cache bypass. Android real-device/signed keystore/Play publishing là gate chưa nghiệm thu. Xem docs/MOBILE_M4.md; R8/HA paused.

## Mobile hotfix — 2026-10-14

Mô tả tiện ích Dashboard xuống dòng, notification cursor paging tự động sau 80% scroll; không còn nút Xem thêm. Test 320/390/1280 và Fast CI/PR theo docs/MOBILE_NOTIFICATION_SCROLL_WRAP.md. Không Full CI.

## ISMD5 Mobile M3.2 — 2026-10-14

M3.2 xây UI khám phá addon mobile trên /addons/manage; tìm kiếm, lọc nhóm, ghim theo tài khoản, recent theo lastOpenedAt và Dashboard ưu tiên ghim. Không thay desktop hay core addon. Kiểm thử + deploy xác nhận theo PR. R8/HA PAUSED, M4 Android QA vẫn chờ APK ký.

## ISMD5 Mobile M3.1 — 2026-10-14

Bản vá responsive Metronic dashboard; icon trong bundle sẵn có; footer user 4/admin 5; Notifications giữ footer và toggle bằng tab, không close button. Unit/Chromium trên worktree và CI/deploy theo PR. Không Full CI. M3.2 addon discovery/pin/history vẫn chưa làm.

## ISMD5 Mobile M2 — 2026-10-13

Dashboard /app hiển thị dữ liệu ví/cart/referral/addon đã bật từ API hiện có, từng widget có trạng thái lỗi độc lập. Thông báo fullscreen mobile qua reparent inbox gốc, ẩn chuông header mobile; desktop không thay đổi. Unit/Fast CI, GitHub merge/deploy cần đối chiếu PR. M3 addons nâng cao và Android device test chưa hoàn thành. R8 vẫn PAUSED.

## M1 home route completion — 2026-10-13

Phát hiện trang `/` production do profile/custom standalone render nên Mobile Shell không có ở root. Bổ sung `/app` authenticated trên Metronic, PWA/TWA start tại `/app`, bottom Home trỏ đúng trang; giữ trang `/` công khai và menu desktop. CSP/noindex/private, kiểm thử và CI theo PR tiếp theo. M2 dashboard dữ liệu thật chưa thực hiện.

## ISMD5 Mobile M1 – 2026-10-13

Đã xây mã giao diện Metronic Mobile Shell: header gọn, bottom nav Home/Addons/Notifications/Account; giữ AJAX hiện có, cập nhật active theo history/profile tab; scope logged-in trên màn hình dưới 992px, safe-area/dark-light/i18n, desktop và backend không đổi. Acceptance/CI/deploy cần đối chiếu SHA trên PR. M2 Dashboard chưa triển khai, R8 PAUSED, không Full CI. Runbook MOBILE_LAYOUT_M1.md.

## Android TWA/PWA — 2026-10-13

Bổ sung network-first open/update, manifest Bubblewrap mẫu, dynamic assetlinks theo SHA-256 ký được cấu hình, API version không cache, Admin Mobile App i18n và hướng rollback tới release website. Cần ký/build APK/AAB và test Android thật sau khi có keystore + fingerprint; không tuyên bố đã phát hành app. Test local/CI/merge/deploy đối chiếu theo PR. Không Full CI; R8 vẫn PAUSED.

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

## TTS lifecycle follow-up — core 1.50.10 / addon 1.2.1

Production acceptance của 1.50.9 phát hiện native stop/reload huỷ job provider. Stop mới chỉ giải phóng observer/cron, giữ job độc lập và checkpoint; cancel owner/deleteData vẫn huỷ. Chạy targeted regression và Fast CI trên head mới; production acceptance/rollout exact SHA theo Issue #241, không mượn evidence 1.50.9.

## TTS async / Issue #241 — core 1.50.9, 2026-10-11

Implementation: addon 1.2.0 owner-scoped jobs/API/socket, provider queue single-worker bền vững, chunk checkpoint/cancel/resume/TTL và disk streaming. Targeted Node cuối 7/7, Python queue 6/6, browser vi/en 390/1280 và real Mongo/Kokoro owner isolation/WAV/MP3/>20k admission/cancel PASS trên VPS2. Local Fast CI: 568 PASS, 0 FAIL, 5 SKIP môi trường (không tính skip là PASS); final targeted/static/hygiene PASS sau sửa revision chống response cũ. Benchmark 972 ký tự/5 đoạn, SIGKILL sau đoạn 1 rồi phục hồi: 81,86s, WAV 3.184.878 byte, RAM sample peak 1.117,18 MiB/CPU 154,84% với budget 1,5 CPU. CI/merge/deploy exact SHA và production acceptance được đối chiếu tại GitHub Issue #241/PR tương ứng, không dùng evidence bản trước. Không Full CI, R8/HA giữ PAUSED. Runbook [TTS_ASYNC_JOBS.md](TTS_ASYNC_JOBS.md).

## API addon / AI Voice Studio — 2026-10-11, core 1.50.8

Thêm API key scope addons.invoke và gateway chung cho addon đã cài/bật và do chủ key bật; native opt-in externalApi; tách khỏi cookie API. TTS addon 1.1.0 có endpoint voices/speech MP3/WAV qua API key, chia văn bản dài, không quota theo key và giới hạn kỹ thuật 20.000 ký tự/request. Cần Fast CI, deploy/exact SHA, upgrade addon đã cài, build lại VPS2, authenticated smoke thật và browser trước khi gọi DONE; không Full CI, không tác động R8. Xem [ADDON_EXTERNAL_API.md](ADDON_EXTERNAL_API.md).

## AI Voice Studio / Kokoro-Vietnamese — 2026-10-11, core 1.50.7

VPS2 160.250.180.38 chạy Kokoro CPU ONNX: Docker healthy, model đã nạp, API 14 giọng và một mẫu WAV 24 kHz PASS. Dịch vụ chỉ mở localhost:8888. PR #239 chứa addon Metronic i18n vi/en, proxy nội bộ và runbook. Targeted tests 3/3 PASS. Chưa chứng nhận kết nối VPS1→VPS2, MP3, kiểm thử nhiều giọng, frontend hoặc production integration; cần Fast CI trên head cuối, merge/deploy đúng SHA, cấu hình tunnel/token, cài/bật addon và health/readiness sau triển khai. R8 không thay đổi, không Full CI. Xem [KOKORO_TTS_VPS2.md](KOKORO_TTS_VPS2.md).

## OSINT cấu hình tập trung — core 1.50.6, 2026-10-10

Thêm thẻ Kết nối OSINT trong Admin Dashboard > Tiện ích, tận dụng endpoint /api/addons/osint/tools/:tool/settings sẵn có và Mongo token mã hóa. Quản lý 4 worker + Epieos, lưu/cập nhật/xóa riêng hoặc áp dụng khóa chung cho 4 worker sau xác nhận; giữ nguyên cài đặt hiện có. Trang tra cứu ẩn form cấu hình ngay cả với ZIP cũ, bản ZIP mới không render form. API vẫn admin-only, Epieos chưa chứng nhận live. Targeted test và CI/deploy/runtime đúng SHA; không Full CI, không tác động R8.

## Khắc phục popup dark mode / mobile theme — core 1.50.5, 2026-10-10

Bổ sung theme/auto-height cho iframe template thông báo và nút chuyển sáng/tối/hệ thống trong menu tài khoản trên điện thoại. Bảo toàn template/snooze, sửa hiển thị mẫu mặc định và key tùy chỉnh chưa tồn tại. Targeted tests VPS; Fast CI, merge, deploy và runtime chỉ xác nhận theo SHA sau khi hoàn tất. R8 giữ tạm dừng; không Full CI.

## Chi tiết Web Push — core 1.50.4, 2026-10-10

Push gửi tiêu đề/nội dung từ chính notification đã tạo, dùng serializer i18n theo subscription và giữ lọc tài khoản/preferences/session. Worker hiển thị tối đa 160/2000 ký tự; payload có giới hạn byte JSON cho Unicode/escaping và dấu … khi cắt. Android có thể thu gọn nội dung; chạm thông báo vẫn mở inbox cùng origin. Targeted VPS 2: 12 unit PASS, static parity 2468 key; Fast CI và deploy exact SHA kiểm trước hoàn tất. Không Full CI hoặc tự gửi push thật. R8 giữ tạm dừng.

## Thông báo template / dịch tự động — core 1.50.3, 2026-10-10

EJS/HTML/CSS/JS và t/App.t trong khung thông báo riêng, text compatibility/snooze; tự dịch key mới và ngôn ngữ mới qua Google Cloud/MyMemory, checkpoint/quota/resume, giữ edits và socket status. Targeted unit/browser VPS 2 và live MyMemory en/zh/ja; Google live cần key, bản dịch máy cần rà. CI/deploy/runtime đối chiếu exact SHA cuối. Xem [ANNOUNCEMENT_TEMPLATE_I18N.md](ANNOUNCEMENT_TEMPLATE_I18N.md). R8 giữ tạm dừng, không Full CI.

## Trình soạn thông báo — core 1.50.2, 2026-10-10

Cải thiện hai màn Website/Thông báo và Thiết lập website/Thông báo: preview an toàn, counter, validation, system/admin sender, giữ draft và chống submit trùng. Chỉnh nội dung giữ thời gian ẩn; reshow/re-enable đổi version. Chi tiết/test và giới hạn: [NOTIFICATION_COMPOSER.md](NOTIFICATION_COMPOSER.md). CI/deploy/runtime phải đối chiếu SHA cuối; Full CI không được yêu cầu. R8 vẫn tạm dừng theo issue #232.

## OSINT hợp nhất — core 1.50.1, 2026-10-10

Theo yêu cầu chủ repository, một addon osint 1.0.0 thay năm gói riêng; năm tab dùng controller/model/job riêng trong một lifecycle. Chuyển cấu hình mã hóa, lịch sử/owner và menu qua script có checkpoint; uninstall gói cũ giữ dữ liệu/backup. Epieos vẫn chờ API chính thức. Kiểm migration Mongo, owner/tool isolation, cancel/disable và browser vi/en 390/1280; Fast CI/deploy phải đối chiếu exact SHA. Không chạy Full CI, không thay trạng thái R8/HA hoặc 14 addon khác. Xem [OSINT_ADDONS.md](OSINT_ADDONS.md).

## R8 LB-B cross-host staging — 2026-10-10

Hai app trên hai VPS với Mongo/Redis staging chung qua SSH và NFSv4 đã kiểm thực tế trên baseline core 1.50.0/SHA 59afebc77c3ac9a1b70b8843a47f0662fb84afbf. HTTP/auth/file/addon/owner isolation/TLS cookies/SHA admission/socket drain-reconnect/job một lần/app loss/replacement recovery/session revoke PASS. Rolling/rollback cùng source với synthetic SHA: 133 request, zero errors. Controller Docker SSH, profile và acceptance/runbook bổ sung; GitHub CI/merge phải kiểm exact head, evidence baseline không chứng nhận release mới. Production vẫn một app; HA/infra outage/R3 full DR và R8 toàn bộ chưa DONE. Xem [LB_B_MULTI_VPS.md](LB_B_MULTI_VPS.md). Không chạy Full CI.

## 5 addon OSINT — core 1.50.0, 2026-10-10

Thêm 5 gói độc lập 1.0.0, worker CLI riêng, hàng đợi scoped, lịch sử theo owner và socket, i18n Metronic. Phạm vi/giới hạn và vận hành: [OSINT_ADDONS.md](OSINT_ADDONS.md). Epieos chờ API chính thức, không chứng nhận tra cứu thật. CI/deploy/runtime cần exact-SHA; Full CI không được yêu cầu. Không thay trạng thái R8/LB-B/HA.

# Trạng thái dự án ISMD5

## Admin Load Balancing — core 1.49.0, 2026-10-09

Tab Hệ thống nâng cao có inventory máy, heartbeat/CPU/RAM/socket/release, controller readiness/routing, bật/tắt sang máy chính và sync/drain/resume theo pinned image. Inventory dùng CAS, quyền loadbalancer.read/write, recent-auth, audit và socket riêng. Điều khiển chỉ khi host manifest cố định và watch/proxy đã chạy; không báo bật khi chưa có hạ tầng. Production giữ topology đang có; LB-B/HA chưa triển khai. Xem [ADMIN_LOAD_BALANCING.md](ADMIN_LOAD_BALANCING.md). CI/deploy/runtime phải kiểm đúng release cuối; Full CI không được yêu cầu.

## R8 LB-A — core 1.48.0, 2026-10-09

Profile hai node cùng VPS riêng và controller rolling/rollback đã triển khai; acceptance/evidence và giới hạn xem [LB_A_ROLLING_DEPLOYMENT.md](LB_A_ROLLING_DEPLOYMENT.md). Production giữ một node; LB-B multi-VPS và LB-C HA chưa triển khai. R3 full DR còn BLOCKED. Chỉ đánh dấu release deployed sau khi exact-head CI và runtime đúng merged SHA; Full CI không được yêu cầu, không chạy.

R7 1.47.1 đã merged PR #227, main/runtime 12b165f6e5058d8daca4b800a0c2ad88ec3ead16; health/readiness và SMTP/reCAPTCHA current-SHA PASS trước bắt đầu R8. 14 addon installed giữ nguyên, không bulk-update.

## R7 follow-up — 2026-10-09, core 1.47.1

R7 1.47.0 merged in PR #226 and deployed at main 32f9fce2a761c4be9784de4dab9e342cfa732adf, with exact-head Fast CI and Credential Browser CI successful. Runtime reported 1.47.0 and current-SHA SMTP/reCAPTCHA smoke PASS. Follow-up adds Job Queue fencing to storage lifecycle/transition/legacy copy and stream abort, with isolated VPS regression tests. 1.47.1 merged PR #227 and runtime verified at 12b165f6e5058d8daca4b800a0c2ad88ec3ead16. Production installed addons are preserved; R8 status is in the current section. Full CI only on explicit owner request.

## R7 Storage Lifecycle & Reversible Migration — core 1.47.0

Đối soát local/remote/reference, manifest bền vững, migration local ↔ S3/retarget có checkpoint/resume và giữ nguồn/URL; cutover riêng có crash recovery và rollback chỉ khi hai kho chưa thay đổi. Purge từ hai scan cách nhau 24 giờ, recheck reference/hash/age, manifest approval và conditional delete; legacy cleanup không được bypass.

Private File Manager giữ Mongo/owner/quota/lease; example 1.3.1 thêm expiry và host enforcement. Không bulk-update addon hay tự chuyển production sang S3. Shared flags chỉ là operator assertions, không chứng nhận filesystem xuyên VPS. Chi tiết/evidence: [STORAGE_LIFECYCLE.md](STORAGE_LIFECYCLE.md).

Kiểm riêng trên VPS gồm SIGKILL/resume, target lỗi/checksum/recovery, hai Node roots upload A/read B, reverse local generations, purge/grants/private files và browser Admin mobile vi/en. Fast CI phải PASS exact PR head trước merge; runtime/health/readiness/provider smoke phải khớp merged SHA sau deploy. Full CI chưa được yêu cầu, không chạy. R8 chưa bắt đầu; R3 full DR vẫn BLOCKED.

## R6 Addon Compatibility & Stronger Containment — core 1.46.0

Báo cáo Admin/API cho installed/examples, core/dataVersion/capability/hash/history và node readiness; immutable ZIP theo digest trong Mongo, local verification và backend reconcile. Node thiếu/sai gói bị chặn cục bộ; multi-node native file storage phải được operator xác nhận shared. Không bulk-update 14 addon production.

Process JSON prototype opt-in, host API nhỏ và child reaping đã kiểm CPU loop/heap allocation/socket hang/timer-listener leak với HTTP host còn sống. Hai Node roots riêng/Mongo riêng kiểm hydrate/update/migration fail/rollback/disable/quarantine/recover; official URL Shortener, Quick Share và Personal Profile kiểm lifecycle; browser Admin mobile vi/en. Giữ native trusted in-process, không hứa OS sandbox hay cross-VPS mutable storage. Chi tiết/evidence và giới hạn: [ADDON_COMPATIBILITY_CONTAINMENT.md](ADDON_COMPATIBILITY_CONTAINMENT.md).

Kiểm VPS trước push và Fast CI trước merge; Full CI không được yêu cầu, không chạy. Rollout/health/provider smoke phải đối chiếu exact merged SHA; certification có thể awaiting_evidence. R7 xem mục hiện tại; R8 chưa bắt đầu; R3 full DR còn BLOCKED.

## Full CI chỉ theo yêu cầu — 2026-10-09

Quyết định mới của chủ repository thay thế quy tắc Full CI tuần/labeled PR/thay đổi lớn trước đây: chỉ dispatch khi có yêu cầu rõ hoặc thao tác bấm nút của chủ repository. Fast CI, test liên quan và deploy checks vẫn giữ. Lịch sử R4/R5 ghi nhận kiểm thử đã thực hiện theo quy tắc cũ, không phải chỉ dẫn để tự chạy lại.

## Quy trình VPS trước, GitHub sau — 2026-10-09

Chủ repository chọn làm và kiểm thử trong branch/worktree riêng trên VPS, gom sửa ổn định rồi commit/push lên GitHub. Quy tắc lưu ở AGENTS.md, CI_POLICY.md và DEPLOYMENT.md. Giữ CI/merge/deploy exact-SHA hiện có; không bắt đầu R6 hoặc đổi runner/billing. Core vẫn 1.45.0.

## Tối ưu CI — 2026-10-09

Bỏ runner Auto Merge trên main, tránh Credential Browser trùng Full CI, nhãn không liên quan không hủy/restart Full CI và artifact giữ 7 ngày. Không đổi core 1.45.0 hoặc gate bắt buộc. Chi tiết: [CI_POLICY.md](CI_POLICY.md). Trạng thái merge/deploy xác nhận theo Git/CI/runtime.

## R5 End-to-End Quality & Browser Security — core 1.45.0

Account fragment scripts externalized with managed i18n; profile strict CSP, correct public report nonce, document reload at CSP scope boundaries, verification bootstrap and System theme fixes. Unsaved profile changes require confirmation; outbox uses toast and cleans up owned detail modal/listeners.

Executable browser coverage adds registration/verification/reset, profile/draft/session/tenant boundaries, repeated-tab/reconnect, desktop/mobile vi/en/theme, custom-code-to-admin boundary, outbox and published addon share. Existing passkey/2FA/backup/addon lifecycle/Studio suites reused. Matrix and limits: [END_TO_END_QUALITY.md](END_TO_END_QUALITY.md). CI/deploy/readiness and certification must match the actual release SHA; implementation alone is not production ready. Public/share/addon strict candidate remains report-only pending per-page compatibility evidence. R3 full DR BLOCKED; R6 xem mục hiện tại; R7–R8 not implemented.

## R4 Cluster Observability & Resilience — core 1.44.0

Node heartbeat + immutable per-instance history, merged latency histogram/counters, single shared backlog read, maximum per-node resource budget và bảng node dùng i18n. Mongo coordinator giữ streak/cooldown và một writer lịch sử tổng. Redis reconnect nạp lại L1, đối chiếu session/quyền và local-only presence sync; không hứa replay event hay revoke tức thì trong outage. Chi tiết: [CLUSTER_OBSERVABILITY.md](CLUSTER_OBSERVABILITY.md).

R4 implementation hoàn tất; acceptance hai Node process/Mongo/Redis và guest capacity profile được kiểm trong CI. Release/deploy evidence phải đối chiếu đúng SHA hiện tại. Không scale production; R3 full DR vẫn BLOCKED, R5 xem mục hiện tại; R6 xem mục hiện tại; R7–R8 chưa triển khai.

## Frontend i18n — core 1.43.0

Text trong JS frontend lõi chuyển sang App.t; hơn 1.500 nội dung mới được chỉnh tại Quản lý ngôn ngữ. Dictionary nhúng trước UI, refresh sau lưu/điều hướng AJAX; hỗ trợ ngôn ngữ thứ ba và escape khi chèn HTML. Guard kiểm khóa, parity và managed override. Phạm vi và cách chỉnh: [FRONTEND_I18N.md](FRONTEND_I18N.md). Đây là yêu cầu i18n riêng, không bắt đầu R4.

## Full CI trong Hệ thống nâng cao — core 1.42.2

Hướng dẫn cấu hình token và sử dụng nút: [CAUHINHFULLCI.MD](CAUHINHFULLCI.MD).

Khi Full CI FAIL, thẻ CI hiển thị job và bước thất bại, lý do thất bại/hết thời gian/hủy và link log của job. Chi tiết gắn đúng lượt chạy và lần chạy lại (attempt), không mượn lỗi cũ. Nếu GitHub chưa trả được bước lỗi, giữ kết quả FAIL và hướng dẫn mở log. Nội dung exception và stack trace đầy đủ xem trong log GitHub; không tải raw log vào ứng dụng.

Quản lý cập nhật có nút Chạy Full CI cho exact runtime SHA, trạng thái qua Socket.IO và link log. Dùng updater SSH forced-command, quyền updates.write/recent-auth/rate-limit/audit; duplicate và pending không được báo PASS. Host cần GitHub token Actions đọc/ghi; thiếu token hiển thị hướng dẫn và link chạy trực tiếp. Không dispatch Fast CI/deploy từ nút này. Full CI production evidence vẫn được GitHub-verified riêng.

## CI cadence — 2026-10-09

Test liên quan + Fast CI trước merge; health/readiness mỗi deploy. Full CI chỉ chạy khi chủ repository yêu cầu rõ hoặc chủ động bấm nút chạy; không có lịch tuần hoặc trigger PR/nhãn. Chi tiết: [CI_POLICY.md](CI_POLICY.md). Certification vẫn gắn đúng SHA và có thể awaiting_evidence.

> Cập nhật gần nhất: 2026-10-08
> Source baseline rà soát sau P0–P7: `158e1ae2f2fa0bddf53c84377a2037a66134ca71`
> App version: `1.46.0` (R6; rollout/evidence kiểm theo commit hiện tại)

## R3 Verified Recovery Operations — local verified; full DR BLOCKED, core 1.42.0

- Reused Backup/Verification/SystemTask/Audit/Incident. Restored typed BSON checksum and extracted file inventory now checked; credential decryptability verified without printing plaintext.
- Recovery manifests require all four unique artifacts; source package version must match snapshot. New recovery manifests include safe exact release identity.
- Local and offsite evidence stored separately and tied to recovery point/digest/date. Old drills cannot certify a new backup. Offsite disabled is BLOCKED, not RPO PASS; full-service RTO remains UNKNOWN rather than inferred from short verification time.
- Actual local snapshot `2026-10-08T09-40-40-682Z-105831` (core 1.41.1) restored on a separate mongo:8 container with network none, read-only copied backup, no production database/runtime mounts. 75 collections/6083 documents, uploads/custom/addon-data/locales-runtime and 7 encrypted values verified. Evidence: [R3_RECOVERY_EVIDENCE.json](R3_RECOVERY_EVIDENCE.json).
- Daily backup and weekly drill were already enabled; choices preserved. Newly seeded/scheduled drill requires valid point within RPO and resource preflight. Local count retention 14 plus age cleanup 3 days; do not treat an old drill as proof of an existing backup.
- Offsite not configured; independent retrieval of externally escrowed JWT/TOTP/backup keys has no evidence. Fresh-host provisioning/build/startup/admin-login RTO not measured. These are explicit operational blockers, not test-double PASS.
- Details and setup: [VERIFIED_RECOVERY_OPERATIONS.md](VERIFIED_RECOVERY_OPERATIONS.md). Snapshot evidence above belongs to 1.41.1; rollout/health/Full CI and new-point drills for 1.42.0 must use actual current release identity.
- R3 implementation/local recovery is complete; R3 full disaster recovery remains BLOCKED until offsite/escrow/clean-host exercise. R4 xem mục hiện tại; R5 xem mục hiện tại; R6 xem mục hiện tại; R7–R8 not started.

## R2 Automated Release Evidence — DONE, foundation 1.41.0; follow-up 1.41.1

- Core 1.41.1: Full CI dispatch recorder ở bước cuối, host chờ completed trước khi xác minh. Luồng auto-merge dùng nhiều workflow_dispatch khiến callback workflow_run cuối không được kích hoạt trong rollout tài liệu #212; dispatcher explicit tránh giới hạn độ sâu, vẫn kiểm run/jobs thật và không nhận PASS của run đang chạy.
- Bằng chứng foundation 1.41.0 bên dưới; readiness của mỗi follow-up phải kiểm đúng SHA qua pipeline/ProviderSmoke hiện tại.
- [PR #211](https://github.com/ismd5/myapp/pull/211), release `a8805c0979b5113869365299283bcd217d50992e`.
- PR CI [37747949843](https://github.com/ismd5/myapp/actions/runs/37747949843), main CI [37748260512](https://github.com/ismd5/myapp/actions/runs/37748260512), Deploy Production [37748306772](https://github.com/ismd5/myapp/actions/runs/37748306772), Full CI/public browser [37748569877](https://github.com/ismd5/myapp/actions/runs/37748569877) và tự động Release Evidence [37749314182](https://github.com/ismd5/myapp/actions/runs/37749314182) đều completed/success.
- Runtime kiểm 2026-10-08 15:23 Việt Nam: health ok, readiness true/Mongo up/migrations compatible; core 1.41.0 và exact SHA nêu trên. ProviderSmoke `ready=true/state=ready`; reCAPTCHA v2/SMTP source live và hai browser source github-ci, verified=true, run 37748569877/attempt 1 đều PASS đúng SHA. Không ghi PASS thủ công.
- Pipeline nối deploy → health/identity → live providers → Full CI/public browser → GitHub-verified evidence → release gate. UNKNOWN SHA, sai SHA/version/environment, manual, stale/future hoặc skipped evidence không đủ để ready; gate lỗi tạo Incident.
- Validation: clean npm ci; release:check có 511 unit/2 E2E, không skip; Mongo cách ly kiểm evidence/Incident; Full CI gồm integration/browser trên runner và browser production. Transport dùng chung byte cap khi đọc stream, abort body chậm và kiểm UTF-8/JSON.
- Không bật provider chưa đăng ký; smoke không gửi email/tin nhắn. Manual deploy cần host Actions read/write token để dispatch; thiếu token đã được kiểm fail-closed, không tự cấu hình token hoặc báo manual path ready.
- Dọn dependency test và Docker dangling image/cache theo routine hiện có khi đĩa thấp; không prune volume. VPS còn khoảng 2.1 GB trống sau rollout.
- Evidence này thuộc commit phát hành nêu trên; commit tài liệu/kế tiếp phải tự chạy pipeline và có evidence cho SHA mới. Chi tiết: [AUTOMATED_RELEASE_EVIDENCE.md](AUTOMATED_RELEASE_EVIDENCE.md).
- R3–R8 chưa triển khai; mục kế tiếp là **R3 Verified Recovery Operations**. Không tự bắt đầu R3 trong lượt này.

## Ngôn ngữ lưu file — core 1.40.3

PR #209 deployed 1.40.2: runtime checksum matches legacy Config and no language_* Config records remain. Backup recovery follow-up excludes writer locks/drafts and verifies translation content in the runtime archive.

Admin language data moved to locales/runtime/managed.json; legacy Config records import before deletion, persistent Compose bind mount and runtime backups. Shared filesystem prerequisite for load balancing. Release gates must be verified against the exact deployed SHA; no load balancer rollout in this change.

## R1 Distributed Migration — DONE, core 1.40.1

- Implementation: Mongo lease chung cho apply/batch/rollback; owner/run token/heartbeat và CAS cho từng migration.
- Startup chờ runner rồi kiểm checksum/schema; failed/interrupted không tự replay; destructive/unknown yêu cầu maintenance explicit.
- Readiness/schema check, SystemTask/Event/Incident/Audit, Admin owner/compatibility/recovery và CLI phục hồi khi startup bị chặn.
- R1 [#204](https://github.com/ismd5/myapp/pull/204), deployment rollback gate [#205](https://github.com/ismd5/myapp/pull/205), browser synchronization [#206](https://github.com/ismd5/myapp/pull/206); core 1.40.1 release `096acd881f833c01f297989e3ebfa4acd015f7cc`. PR CI [37725170886](https://github.com/ismd5/myapp/actions/runs/37725170886), Credential Browser CI [37725170935](https://github.com/ismd5/myapp/actions/runs/37725170935), main CI [37725340767](https://github.com/ismd5/myapp/actions/runs/37725340767), Deploy Production [37725370160](https://github.com/ismd5/myapp/actions/runs/37725370160), Full CI [37725547293](https://github.com/ismd5/myapp/actions/runs/37725547293) đều PASS.
- Full CI: 505 unit, 2 E2E, 68 integration và 27 browser tests; production public browser smoke PASS. Hai process kiểm heartbeat thật, serialization, crash sau side effect không replay, recovery up/down, stale completion, drift/schema mismatch và destructive gate. Rollback shell/CLI được kiểm trên doubles và Mongo cách ly.
- Production core 1.40.1/exact RELEASE_SHA; app/Mongo/Redis healthy, health ok, readiness true với migrations compatible. Cả 5 migration applied/không drift. Gate rollback đọc manifest artifact cũ đối chiếu Mongo production PASS; không thử rollback/restore thật trên production.
- Live reCAPTCHA v2/SMTP và browser evidence PASS đúng release; không gửi email/tin nhắn trong smoke. Evidence này gắn commit phát hành nêu trên; commit mới vẫn phải kiểm CI/runtime/evidence đúng SHA.
- Chi tiết/giới hạn: [DISTRIBUTED_MIGRATIONS.md](DISTRIBUTED_MIGRATIONS.md). DONE sau test/CI/merge/deploy/health/Full CI đúng SHA. R2 xem mục hiện tại ở đầu tài liệu; R3–R8 chưa triển khai.

## R0 Async Ownership — DONE, core 1.39.0

- Implementation: lease 120s/heartbeat 20s, worker/run token và expiry CAS cho CoreJob/SystemTask; startup chỉ recover expired, grace cho legacy.
- Shutdown dừng claim/drain trước Mongo disconnect; addon host timers có slot và execution lease.
- Release PR [#203](https://github.com/ismd5/myapp/pull/203), commit `e7a3a8a925215cbeebb8c3669ebc9c0fb793276a`. PR CI [37718679011](https://github.com/ismd5/myapp/actions/runs/37718679011), main CI [37719045167](https://github.com/ismd5/myapp/actions/runs/37719045167), Deploy Production [37719069674](https://github.com/ismd5/myapp/actions/runs/37719069674) và Full CI [37719263550](https://github.com/ismd5/myapp/actions/runs/37719263550) đều PASS.
- Full CI: 501 unit, 2 E2E, 66 integration; browser matrix và production public browser smoke PASS. Hai process cùng Mongo kiểm heartbeat thật 20s, startup/reclaim/stale writes/timer/shutdown.
- Runtime sau deploy: core 1.39.0/exact RELEASE_SHA trên container, app/Mongo/Redis healthy; health ok, readiness true. Live required provider smoke PASS; không gửi email/tin nhắn trong smoke. Đây là evidence cho commit phát hành nêu trên; commit sau vẫn phải kiểm pipeline/runtime đúng SHA.
- SystemTask registry giữ ngoài backup/restore để không thay lease đang sống; CoreJob vẫn được backup.
- Hướng dẫn/giới hạn: [ASYNC_OWNERSHIP.md](ASYNC_OWNERSHIP.md). R1 xem mục hiện tại ở đầu tài liệu; R2 xem mục hiện tại ở đầu tài liệu; R3–R8 chưa triển khai.

## Nguồn sự thật

Tài liệu này giúp phiên Codex/ChatGPT mới bắt nhịp nhanh, nhưng **không được dùng thay cho kiểm tra source thực tế**.

Thứ tự ưu tiên khi có khác biệt:

1. Source hiện tại + `git status` + `git log`.
2. Kết quả CI/CD của commit/PR hiện tại.
3. Database/runtime/production state khi nhiệm vụ phụ thuộc dữ liệu thật.
4. `docs/PROJECT_STATUS.md`.
5. `docs/ROADMAP.md`.
6. Lịch sử hội thoại.

Nếu tài liệu lệch source, sửa tài liệu trong cùng PR/commit.

## Rà soát sau P0–P7 — 2026-10-08

- Source review baseline: `158e1ae2f2fa0bddf53c84377a2037a66134ca71` (#200), core 1.38.1.
- P7 #198/#199 đã merge; CI PR #199 và #200 đã kiểm completed/success trên head tương ứng. Không lấy run skipped làm PASS.
- HTTP production khoảng 08:16 giờ Việt Nam: health ok, readiness true, MongoDB up.
- Chưa kiểm deployed SHA/Full CI mới nhất, ProviderSmoke database, Redis, log container, backup/drill thật: không có SSH trong phiên rà soát. Health/readiness không thay thế các bằng chứng này.
- Phát hiện ưu tiên: CoreJob/SystemTask startup recovery toàn cục; migration chỉ khóa process; release evidence chưa tự ghi từ pipeline; production thiếu SHA làm lỏng matching; SLO bucket chung có thể ghi đè khi nhiều node.
- Báo cáo và phạm vi: [AUDIT_POST_P0_P7_2026-10-08.md](AUDIT_POST_P0_P7_2026-10-08.md).
- Tại thời điểm audit, R0–R7 đều PLANNED. Sau audit đã bổ sung R8 load balancer; trạng thái hiện tại xem mục R0 ở đầu tài liệu và [ROADMAP.md](ROADMAP.md). Mục kế tiếp khi nói “tiếp tục”: **R6 Addon Compatibility & Stronger Containment**; R3 operational blockers vẫn giữ.
- Lượt rà soát chỉ cập nhật tài liệu; không triển khai R0, không thay provider/cron/addon đã cài hoặc dữ liệu production.

## Production hiện tại

- Repository: `ismd5/myapp`.
- Production root: `/www/wwwroot/quangit.pro`.
- Domain: `https://quangit.pro`.
- Node.js + Express + MongoDB + Docker.
- Frontend: Bootstrap Metronic v8.2.1.
- Git là source of truth.
- CI PASS thì auto-merge theo workflow hiện tại; sau merge phải kiểm tra CI main, Deploy Production, health/readiness và Full CI.
- Không đụng `.well-known/` nếu nhiệm vụ không yêu cầu.
- Baseline trước core 1.28.0 được kiểm tra tại `4ee8c92` (1.27.0, Object Storage; app/MongoDB healthy). Trạng thái rollout 1.28.0 phải đối chiếu CI/CD của commit phát hành hiện tại.

## Đăng nhập bổ sung theo yêu cầu

Google/Facebook và OTP Telegram thay mật khẩu giữ nguyên foundation core 1.26.0. Core 1.31.0 hỗ trợ Google reCAPTCHA v2 Checkbox, reCAPTCHA v3 và Cloudflare Turnstile với key riêng từng provider và server-side validation; Google/Facebook OAuth không yêu cầu CAPTCHA. Nút social nằm cùng hàng có icon; theme System theo thay đổi sáng/tối của hệ điều hành mà không reload. Liên kết trong Hồ sơ → Bảo mật, state/browser binding, unique/TTL và luồng TOTP/phê duyệt hiện có được giữ nguyên. Xem [AUTH_METHODS.md](AUTH_METHODS.md).

## Core platform đã hoàn tất

| Chức năng                           | Trạng thái | Ghi chú chính                                                                                                                                                                            |
| ----------------------------------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Permission Engine                   | DONE       | Custom roles/grants, effective permission, realtime permission update                                                                                                                    |
| Event Bus                           | DONE       | Persistent CoreEvent, listener + job integration                                                                                                                                         |
| Persistent Job Queue                | DONE       | Retry/backoff, concurrency, delay, cancel, persistent state                                                                                                                              |
| Migration Manager                   | DONE       | Ordered migration, checksum, drift, apply/rollback                                                                                                                                       |
| Feature Flags                       | DONE       | User/role targeting + deterministic rollout                                                                                                                                              |
| Incident Center                     | DONE       | Fingerprint, count, reopen/resolve/ignore                                                                                                                                                |
| Security Defense Center             | DONE       | Threat score, local quarantine/throttle, Cloudflare integration                                                                                                                          |
| Browser CSP Hardening               | DONE       | Core 1.35.0: request nonce cho admin/auth, bỏ unsafe-eval, CSP report collector + Chromium regression; xem CSP_HARDENING.md                                                              |
| Disaster Recovery                   | DONE       | Core 1.36.0: RPO/RTO, recovery manifest, addon-data, offsite retention/direct verify, restore drill và clean-machine runbook; xem DISASTER_RECOVERY.md                                   |
| Addon Trust & Isolation             | DONE       | Core 1.37.0: checksum trust, capability diff, worker isolation, budgets, quarantine, migration compatibility và rollback; xem ADDON_TRUST_ISOLATION.md                                   |
| Core Storage / Media                | DONE       | Avatar/logo/favicon/PWA/Site Studio dùng storage chung                                                                                                                                   |
| Object Storage Drivers              | DONE       | S3/R2/MinIO, encrypted settings, checksum copy giữ local, health và giữ URL; xem OBJECT_STORAGE.md                                                                                       |
| Data Retention Manager              | DONE       | 12 nhóm dữ liệu, gồm baseline SLO/capacity + centralized retention + cleanup job                                                                                                         |
| Module Registry / Dependency Health | DONE       | Core/addon health, dependency propagation                                                                                                                                                |
| Module Auto-Recovery                | DONE       | Core 1.30.1: safe allowlist cho Redis/Config/Permission Engine, Mongo lease, cooldown/circuit breaker, SystemTask/Audit/Incident; xem MODULE_AUTO_RECOVERY.md                            |
| Repair Tools                        | DONE       | Cache/reconnect/auth/index/config/orphan-media repair có SystemTask + Audit                                                                                                              |
| Database & Index Health             | DONE       | Collection/index size, ping, connection/operation rate, hourly history 30 ngày, growth; Repair Tools reuse; xem `DATABASE_HEALTH.md`                                                     |
| Core Caching Layer                  | DONE       | Core 1.29.0: L1 memory + Redis L2, TTL/LRU/metrics, anti-stampede, Pub/Sub invalidation, rebuilder và memory fallback; xem CORE_CACHE.md                                                 |
| Webhook Platform                    | DONE       | Outbound endpoint CRUD, HMAC, durable fanout, queued delivery/retry, test/replay, log, quyền/audit/socket; xem `WEBHOOKS.md`                                                             |
| Data Import / Export Center         | DONE       | JSON safe resource, validation/dry-run, actor preview, CAS, partial results, draft-only layout, tasks/audit; xem DATA_TRANSFER.md                                                        |
| Trash / Restore Center              | DONE       | Feature Flags soft delete, restore/purge, owner-isolated addon registry, retention 30 ngày, audit/socket; xem TRASH.md                                                                   |
| API Management Center               | DONE       | Scoped key lifecycle, shared quota, hourly usage 30 ngày, audit/admin UI; xem API_MANAGEMENT.md                                                                                          |
| Secrets / Credentials Center        | DONE       | Inventory provider/module, masked, encrypted Config, update/protect/CAS, local/provider validation, grants/audit/socket; xem CREDENTIALS.md                                              |
| Audit Log                           | DONE       | Core mutations mới ghi audit                                                                                                                                                             |
| System Tasks                        | DONE       | Tác vụ dài/repair chạy qua SystemTask                                                                                                                                                    |
| Cron Scheduler                      | DONE       | HTTP jobs + cleanup + retention                                                                                                                                                          |
| Realtime                            | DONE       | Socket.IO shared runtime                                                                                                                                                                 |
| Notifications                       | DONE       | In-app + push foundation                                                                                                                                                                 |
| Backup / Verification               | DONE       | Backup, verification, offsite foundation                                                                                                                                                 |
| Global Search                       | DONE       | Core search foundation                                                                                                                                                                   |
| Event Timeline                      | DONE       | Core 1.28.0: filter/search, request/correlation, actor/resource, deep-link Audit/Incident/SystemTask và retention; xem EVENT_TIMELINE.md                                                 |
| SLO / Metrics / Capacity            | DONE       | Core 1.34.0: p50/p95/p99 + error rate cho 5 nhóm dịch vụ, event-loop/RSS/Mongo/Redis, RPS/backlog/socket, baseline 5 phút, threshold/Incident và load-test profiles; xem SLO_CAPACITY.md |

## Core hiện có nền nhưng chưa phải trung tâm hoàn chỉnh

### API scopes

Đã có:

- `services/apiScopes.js`
- integration với auth/core API

API Management Center đã có: tab Quản lý API, api.read/api.write, dùng lại scoped key foundation, expiry, atomic rotate giữ ID/quota/history, revoke giữ metadata, quota MongoDB theo key, hourly usage TTL 30 ngày và audit lifecycle. Xem [API_MANAGEMENT.md](API_MANAGEMENT.md).

### Secrets

Secrets / Credentials Center hoàn tất trong core 1.25.0. Admin Dashboard có tab Hệ Thống Nâng Cao độc lập; giữ /admin?tab=core. Dùng secretCrypto và Config provider hiện có, không tạo vault trùng. CredentialCheck chỉ metadata validation; root env/Web Push/Webhooks managed separately. Xem [CREDENTIALS.md](CREDENTIALS.md) và DEPLOYMENT.md cho khóa/legacy/rollback.

### Database/index health

Repair Tools đã có:

- phát hiện index thiếu
- TTL drift
- extra index
- option conflict
- tạo index thiếu
- sửa TTL drift bằng `collMod`
- không dùng `syncIndexes()`
- không tự drop index dư

Dashboard Database & Index Health đã có trong core 1.21.0 theo yêu cầu ưu tiên phần 4. Có collection/index size, document count metadata, hourly history/24h growth, ping và serverStatus connection/operation counters. Không bật profiler; thiếu quyền metrics được báo rõ. API Management Center đã triển khai trong core 1.22.0; Trash/Restore đã triển khai trong core 1.23.0.

### Storage drivers

Object Storage Drivers hoàn tất core 1.27.0: S3-compatible S3/R2/MinIO, cấu hình mã hóa, kiểm tra kết nối, copy local giữ checksum/bản local và URL media hiện có. Mặc định local; xem [OBJECT_STORAGE.md](OBJECT_STORAGE.md) cho backup remote và giới hạn đổi target.

## Rà soát baseline giai đoạn mới — 2026-10-06

- Production baseline trước rollout P1 là commit `c5dbe3b` của `origin/main` (core 1.31.3); app, MongoDB và Redis đều healthy. Sau merge 1.32.0 phải đối chiếu lại exact commit deploy mới.
- `/api/system/health` trả `status: ok`; `/api/system/ready` trả MongoDB `up`.
- 250 dòng log app gần nhất không có error/warn nổi bật tại thời điểm rà soát.
- Dependency audit trên production image: 0 vulnerability ở ngưỡng moderate trở lên.
- Docker Compose config hợp lệ; runtime app chạy non-root.
- P0 Release Hygiene core 1.31.3 đã xử lý permission drift: deploy pin `umask 022`, normalize/verify tracked `100644/100755` trước build và rollback; `npm run release:hygiene` chặn drift trong CI/release.
- Host `node_modules` không còn được xem là nguồn xác nhận release; Docker/CI dùng clean `npm ci` theo package-lock và Docker build context loại host `node_modules`.
- CSP còn `unsafe-inline` / `unsafe-eval`; đây là security hardening debt đã biết.
- P1 Distributed Realtime core 1.32.0: Redis cluster bridge relay room/user/role/permission/admin/system events; session invalidation + user/visitor presence cross-instance; production rate limit mặc định Redis atomic với memory fallback.
- Core 1.32.1: Admin stale-render được khóa bằng generation guard; loader có timeout/retry; secret probe bị chặn trước routing và bị loại khỏi analytics; bot/automation không còn làm bẩn human traffic; Admin login mặc định /admin + Remember me; backup/error details và nhóm Việt hóa/date/sidebar/copyright được hoàn thiện.
- Core 1.32.2: hotfix passkey login giữ `redirect` và Remember me xuyên bước 2FA/login approval; browser CTAP2 regression cho `/profile?tab=security` đã PASS.
- P5 Admin Frontend Modularization core 1.33.0: `public/js/admin.js` giảm từ khoảng 4.2k xuống 616 dòng; tách analytics/users/website/system/addons/security, lazy-load dependency theo tab, cleanup lifecycle riêng, giữ deep-link `/admin?tab=...` và API contract.
- Admin navigation core 1.31.1: Nhật ký quản trị + Email đã gửi/Hàng đợi email nằm trong **Hệ thống**; Thông báo + Giao diện nằm trong **Website**; deep-link tab cũ vẫn giữ tương thích.
- Email core 1.31.2: Outbox có xem chi tiết/gửi ngay/xóa, lỗi SMTP hiển thị đầy đủ; queued Message-ID dùng domain người gửi thay `outbox.local`; Email đã gửi lưu full text/HTML cho bản ghi mới.

## Addon / nền tảng mở rộng đáng chú ý

- Addon architecture kiểu plugin đã tồn tại.
- Addon host đã expose một số core service an toàn.
- Bot Telegram 1.1.0: mở rộng media/bình chọn/nút tương tác, gửi nhiều chat, lệnh chủ bot, quyền nhóm/kênh, hồ sơ và nhật ký realtime. Gói mẫu cần cập nhật riêng trên addon đã cài; quyền Telegram thực tế vẫn do quản trị chat cấp. Xem [TELEGRAM_BOT.md](TELEGRAM_BOT.md).
- Personal Profile addon đã đồng bộ giao diện homepage và production từng chạy version 1.0.3.
- Banking chỉ được phép dưới dạng addon tách biệt, không nhập vào core.
- Các addon Upload/File Manager, Notes, Short URL, QR, Profile và các internet utilities tiếp tục tuân theo `docs/ADDONS.md`.

## Quy ước triển khai hiện hành

- API response dùng `res.apiSuccess` / `res.apiError`.
- Auth ưu tiên HttpOnly cookie `auth_token`, Bearer fallback khi cần.
- Built-in roles: `user`, `moderator`, `admin`; custom Permission Engine roles là metadata bổ sung.
- UI admin ưu tiên Metronic components.
- Nhiều action cùng resource dùng `App.actionMenu`.
- Confirm dùng `App.confirm`; kết quả dùng `App.toast`.
- Realtime dùng shared `App.socket`, không polling vài giây mặc định.
- Data table theo `docs/UI_CONVENTIONS.md`.
- Service/router mới ưu tiên nối qua `services/index.js` / `routers/index.js`, tránh require/mount rải rác.

## Định hướng Load Balancing — 2026-10-08

- Chủ dự án yêu cầu xây theo hướng hỗ trợ load balancing.
- Quyết định: một codebase, nhiều app instance; Mongo/Redis và dữ liệu runtime dùng chung. Thử hai container cùng VPS trước, nhiều VPS sau.
- Tài liệu mục tiêu: [LOAD_BALANCING_ARCHITECTURE.md](LOAD_BALANCING_ARCHITECTURE.md); roadmap mở rộng R0–R8; R0/R1/R2 đã DONE, R3 là mục kế tiếp.
- R0/R1 xử lý async/migration trước scale; R4/R6/R7 bổ sung metrics/addon distribution/storage nhiều node; R8 rollout proxy/Compose/drain/rolling deployment sau gate.
- Compose hiện host port cố định 3000, volume local; Socket.IO giữ polling mặc định. Chưa cấu hình hoặc kiểm chứng LB production, không ghi load-balancing-ready.

## Công việc tiếp theo

R0/R1/R2 đã DONE, R4/R5 implementation có acceptance suite; CI/runtime đúng SHA quyết định release ready. R3 full DR vẫn BLOCKED. Mục tiếp theo là **R6 Addon Compatibility & Stronger Containment**; không tự bắt đầu R6 trong lượt R5.

Roadmap core cũ P0 → P9 đã hoàn tất. Giai đoạn production-grade hiện có:

`P0 Release Hygiene (DONE) → P1 Distributed Realtime (DONE) → P2 CSP Hardening (DONE) → P3 Disaster Recovery (DONE) → P4 SLO/Capacity (DONE) → P5 Admin Modularization (DONE) → P6 Addon Lifecycle (DONE) → P7 Provider Smoke (DONE)`.

P7 hoàn tất ở core 1.38.1: provider đang bật phải có live PASS evidence, production browser smoke + admin browser matrix chạy trên GitHub runner hậu deploy và chỉ được ghi PASS cho đúng deployed SHA. Google/Facebook có foundation nhưng không là release-blocking khi admin chủ động tắt vì chưa cấu hình credential thật.

Android native và gate thiết bị thật được theo dõi riêng tại [#81](https://github.com/isbase64/myapp/issues/81); chưa có chứng nhận Android/PWA/TWA thật.

## Table Pagination Phase 2 — Cron follow-up (2026-10-17)

Nhánh nối tiếp PR #105: Cron list + nested run history phân trang cursor 10 dòng/lô; Website cleanup chỉ query ba task cần. Giữ API cũ cho client legacy, index hỗ trợ, App.infiniteTable 80%, cleanup/retry. Không triển khai production từ worktree; exact-head CI và browser acceptance là gates riêng. Theo dõi Issue #104.

## Table Pagination Phase 2 — Wallet follow-up (2026-10-17)

Nhánh phát triển nối tiếp PR #106: server Wallet giữ phân trang cũ 20 mặc định, bổ sung tùy chọn limit 10 và Infinite Scroll 80% cho danh sách ví Admin + lịch sử ví cá nhân/chi tiết ví Admin. Không đổi logic số dư, thanh toán, chống giao dịch trùng hoặc quyền; có generation fences và cleanup. Đây là source/dev work, không chứng nhận browser/device QA hay production rollout. Issue #104 vẫn mở; Full CI chưa được yêu cầu.

## Table Pagination Phase 2 — Website/Addons/Webhooks part 4 (2026-10-18)

Nhánh phát triển nối tiếp PR #107: thêm cursor server-side (10 dòng/lô) cho Website configs, thẻ Addon Manager, Webhook delivery history với `App.infiniteTable` 80%; API không tham số/legacy vẫn tương thích, không chạm tới mutation/permission logic, cấu hình nhạy cảm tiếp tục được mask. Webhook endpoint filter còn lấy toàn bộ endpoint metadata; phase 2 chưa đóng. Chưa có nghiệm thu runtime/browsers/CI GitHub, không deploy production.

Part 4 Fast CI gate: 55/56 PASS, 1 known-baseline addon worker `ERR_WORKER_INVALID_EXEC_ARGV` reproduced on clean main; separate Issue #108. PR MUST NOT merge/deploy or claim green until resolved, even though part-4 targeted tests passed 10/10. No Full CI.

## Table Pagination Phase 2 — Part 5 (2026-10-18)

Nhánh nối tiếp PR #109: Webhook Endpoints API/UI chuyển cursor 10/lô ở 80%; thêm API events riêng và autocomplete lựa chọn endpoint giới hạn 20; giữ quyền, secret redaction và legacy contract. Test unit, integration fixture đã bổ sung; chưa xác nhận browser/real Mongo/production. Issue #104 còn OPEN; blocker addon worker #108 cũng chưa giải quyết.

## Table Pagination Phase 2 — Food-order sample follow-up (2026-10-18)

Sau release production #111, tiếp tục trên nhánh dev addon mẫu Menu & Đặt món: giữ business logic, bổ sung lô server page 10 cho đơn và góp ý + Infinite Scroll 80% trong Admin, cleanup khi đổi tab/unmount. Không đồng nhất commit addon sample với cập nhật addon cài sẵn trên production. Test unit/Fast CI và browser staging là gates riêng; chưa tự deploy lại addon. Issue #104 vẫn OPEN.


## Table Pagination Phase 2 — Shared OSINT part 7 (2026-10-18)

Sau release production #111 và Draft PR #112, tiếp tục nâng cấp source của 5 công cụ OSINT dùng chung: cursor phân trang 10 lần quét/lô, Infinite Scroll 80% cho bảng lịch sử, owner-scoped, tùy chọn legacy và `hasActive` chính xác, không thay quyền hoặc thực thi job. Các addon đã cài trên production **không tự cập nhật** từ source này; test HTTP/browser, cập nhật bundle/rollback cần nghiệm thu riêng. Issue #104 vẫn mở.


## Table Pagination Phase 2 — Banking addon history part 8 (2026-10-18)

Tiếp tục sau PR #112 Food Order và #113 OSINT: sửa source gói Banking sample thành lịch sử transaction/transfers 10 dòng/lô, Infinite Scroll 80%, owner-scoped, retry/cleanup và phiên bản mẫu `1.3.0`. Không sửa nghiệp vụ tài chính hoặc cập nhật addon đã cài trên production. Phải nghiệm thu real Mongo/Browser/OTP flows và gate riêng trước khi release; Issue #104 vẫn OPEN.


## Table Pagination Phase 2 — Telegram delivery history part 9 (2026-10-18)

Sau khi giải phóng dung lượng VPS1 an toàn, bổ sung server-side cursor + Metronic Infinite Scroll 80% cho lịch sử gửi Telegram Bot trong source Addon mẫu, tương thích API cũ 100 dòng và generation isolation. Không chạm send/broadcast/OTP hoặc webhook, không upgrade addon đang cài; GitHub PR/CI và browser/Mongo acceptance theo gate riêng. Issue #104 vẫn OPEN.


## Table Pagination Phase 2 — Telegram received updates part 10 (2026-10-18)

Bắt đầu sau #115: thêm server cursor tương thích Mixed-ID lịch sử updates (số legacy/chuỗi generation mới), Metronic Infinite Scroll 80% với 10 lô, Index Mongo và giữ quyền/API cũ. Addon sample version `1.3.0`, không tự upgrade Addon cài production; chờ CI PR, browser/Mongo staging và Issue #104 vẫn mở. Không Full CI.


## Table Pagination Phase 2 — Telegram Chats Part 11 (2026-10-18)

Nhánh stacked trên #116 tiếp tục source Telegram sample: 2 bảng chat/broadcast selection qua shared server cursor 10/lô ở 80%, tìm kiếm từ cả hai tab, giữ tập lựa chọn tách biệt khỏi hàng được render; backend hỗ trợ Mixed `_id`, guard generation và API legacy. Version sample `1.4.0`, chưa nâng addon production; cần Mongo/Browser CI & acceptance. Issue #104 còn mở.

## Table Pagination Phase 2 — QR Studio Part 12

Gói QR Studio mẫu giờ tải 10 QR/lô qua Metronic Infinite Scroll 80%, giữ nghiệp vụ tạo/chỉnh sửa/xóa và phân trang API legacy 24; version mẫu 1.5.0, chưa nâng cấp addon đang cài. Đây là một phần của release Addon Phase 2; cần browser staging QA, exact-head CI và kiểm tra rollback. Issue #104 còn mở cho Android nghiệm thu thiết bị.

Agent0.5 local checkpoint: targeted protocol/notification/isolated Mongo+Socket.IO 11/11 PASS; Chromium vi/en ×390/1280 PASS; Fast CI 54/54 PASS plus static/format/hygiene. Android SDK/JDK builder is unavailable locally; native compile/lint/Robolectric is a required GitHub APK gate. Physical-device acceptance remains pending. No Full CI.


## Android Automation S2 consolidation — 2026-10-21

S1/S2 stacked sources and uncertain-receipt lease guard consolidated on main Agent 0.6.1/code8. Executable JS now uses a dedicated QuickJS WASM interpreter with hard memory/CPU limits and validated JSON RPC; JSON/YAML/static-JS imports remain compatible. Real Mongo two-process lease and HTTP/auth/CSRF/revision/Socket.IO receipt/unknown/privacy tests passed 2/2 in isolated containers. S3 UI stays separate (#137). Exact-head Fast CI, release and physical-device acceptance are tracked in the consolidation PR; do not infer completion from local tests. No Full CI. Runbook: docs/ANDROID_AUTOMATION_S2_SERVER.md.


## S2 physical acceptance follow-up — Agent 0.6.2

SM-A576B still returned CONTROL_OFFLINE after the owner confirmed ADB Wireless Ready and restarted Dashboard. A dedicated fix branches from main 9094f8f (Agent 0.6.1): hand the fixed verified embedded UI binder through the existing shell-only provider and use its liveness for actual readiness. Native regression, exact-head CI, signed update and physical recheck remain release gates. This does not close S2 physical acceptance or start S3.


## Android Automation S3 — released in PR #141, 2026-10-21

S2 server #139 and signed Agent 0.6.2 #140 are merged/deployed; physical read-only QuickJS run completed with succeeded receipt and three steps (e9405326-2320-49f5-ad94-8be075f1351f). S3 brings Script Manager to Admin → Android Agent: JSON/YAML/executable JS import/editor/validation, CAS revisions/restore/export, enable/run confirmation, transient results, session-private redacted history, 10-row/80% cursor pagination and shared Socket.IO invalidation/cleanup. Exact-head related/Fast CI, browser/Mongo acceptance and main deploy/runtime evidence must pass before release completion; final evidence belongs to the S3 PR. No Full CI or APK edits. First-attempt ADB connection failure is explicitly deferred by owner to the next APK stage. S4–S7 remain separate. Runbook: docs/ANDROID_AUTOMATION_S3_DASHBOARD.md.
## Private installer publication candidate — 2026-11-04

The owner keeps the source private on the current GitHub plan and authorizes
quangpro testing while ismd52 is maintained. The private publication candidate
uses external signed permits and public Sigstore identity/provenance rather
than unavailable paid environment/attestation features. See
`standalone-installer/GITHUB_PRIVATE_RELEASE.md`. Live release and public-channel
acceptance are not implied by source/unit tests.

Real quangpro app QA on main `4c2acdc9` passed exact-SHA readiness, first-admin
setup, explicit browser verification, different-container recreation and named
uploads/session/browser-proof persistence. Public CA HTTPS at lab.quangit.pro
passed using the reload-race fix merged through PR #317 (`f86204c9`). Protected
source lab volume metadata and both original container start times are unchanged.
This is engineering runtime evidence, not signed-installer or OS-matrix acceptance.

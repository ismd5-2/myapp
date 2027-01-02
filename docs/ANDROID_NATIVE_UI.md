# ISMD5 Native · Giao diện và xác thực 0.11.0

Gói `com.ismd5.app` trong `android/native` dùng Kotlin và Jetpack Compose. Mã phiên bản là 21. Đối chiếu lại với kho phát hành trước khi cấp bản ký. Các ứng dụng Agent, NotifyVN và TWA giữ nguyên.

## Trang chủ và tài khoản

Ứng dụng mở trang chủ. Tên và các liên kết liên hệ lấy từ hồ sơ công khai trên website qua HTTPS không kèm cookie. Chỉ mở SMS, email, Facebook hoặc Zalo khi người dùng bấm vào nút tương ứng. Nếu trang tùy chỉnh không có các mục này thì vẫn có nút mở website. App không chạy mã HTML hoặc JavaScript của trang.

Sau khi đăng nhập, app gọi cùng API tổng quan với trang /app. Ứng dụng vẫn tự ghi nhớ phiên khi máy chủ cho phép. Khi mở tiện ích bằng trình duyệt hoặc vào các trang quản trị nâng cao trên web, trình duyệt dùng phiên riêng.

Mục Hồ sơ cho phép đổi tên và mật khẩu, quản lý thông báo, xem hoạt động, tạo, đổi tên và gỡ Passkey, thay đổi yêu cầu phê duyệt và thu hồi phiên khác. Trên thiết bị mới nhập mã email hoặc chờ thiết bị đang đăng nhập xác nhận rồi bấm Kiểm tra phê duyệt. Mở liên kết không tự duyệt. Kiểm tra IP, thiết bị và thời gian trước khi xác nhận. Vị trí ước tính chỉ được tra cứu khi bấm xem và có thể trống. Thiết bị chưa được xác minh quản trị chỉ nhận giao diện người dùng. Nút Quản trị mới mở bước xác minh thiết bị.

## Thông báo và tiện ích trên máy

- Trong Hồ sơ, mở tùy chọn thông báo và bật **Thông báo trên điện thoại này**. Cần có phiên đã lưu, có mạng và quyền thông báo của Android. Cài đặt này chỉ áp dụng trên máy hiện tại. Tùy chọn Web Push vẫn dành cho trình duyệt.
- Chọn thêm **Thông báo thời gian thực** để giữ kết nối Socket.IO khi ứng dụng chạy nền. Android hiển thị thông báo thường trực và có nút dừng. Dừng kết nối vẫn giữ lịch kiểm tra định kỳ. Tắt thông báo trên điện thoại để hủy cả hai. Nếu đã chọn chế độ trực tiếp, ứng dụng khởi động lại kết nối khi mở và xác minh đúng tài khoản.
- Mỗi tín hiệu chỉ yêu cầu đọc lại hộp thư qua HTTPS. Chạm thông báo để mở hộp thư, sau đó xem và xác nhận yêu cầu đăng nhập trong Bảo mật. Ứng dụng không tự phê duyệt. Không gửi chứng thực quản trị qua kết nối nền.
- Nếu mất mạng, dịch vụ thử kết nối lại với khoảng chờ tăng dần. Lịch dự phòng khoảng 15 phút có thể chậm hơn khi Android tiết kiệm pin. Nếu máy đóng ứng dụng hoặc người dùng buộc dừng, mở lại ứng dụng. Chế độ trực tiếp có thể tăng mức tiêu thụ pin. Bản này không dùng cấu hình Firebase của NotifyVN.
- Khi bật, ứng dụng ghi nhận mốc hiện tại để tránh báo lại tin cũ. Thông báo dùng lời nhắc chung, không chứa nội dung thư. Tác vụ nền đọc phiên đã lưu và đối chiếu tài khoản qua `/api/auth/me` trước khi đọc hộp thư. Chứng thực thiết bị Admin không được gửi. Đăng xuất, đổi tài khoản hoặc phiên bị từ chối sẽ hủy đăng ký. Nếu tạm mất mạng, máy sẽ thử ở chu kỳ sau.
- Trong Tiện ích, bật tiện ích được cấp quyền rồi chọn **Mở trong app**. Ứng dụng kiểm tra lại quyền trên máy chủ trước khi mở. Các thao tác xử lý văn bản, JSON, Base64, thành phần URL, UUID/NanoID, thời gian Unix và tạo QR tĩnh chạy trên điện thoại. Đóng cửa sổ để bỏ nội dung. Bản sao chủ động đưa vào bộ nhớ tạm chịu chính sách của Android.
- Sau khi tạo mã QR trên Android 10 trở lên, chọn **Lưu mã QR vào thư viện** để lưu PNG trong `Pictures/ISMD5`. Ảnh này vẫn còn sau khi đóng tiện ích. Chỉ lưu nội dung mà bạn muốn đưa vào thư viện ảnh.
- Mỗi lần nhập tối đa 32.768 ký tự UTF-16, JSON tối đa 48 cấp, QR tối đa 1.800 byte UTF-8 và tối đa 100 mã định danh. Dùng bản web cho các chức năng nâng cao hoặc các tiện ích khác.

## Mua hàng, ví và hỗ trợ

- Tìm sản phẩm theo tên và loại. Giỏ đồng bộ với website. Máy chủ tính tiền theo báo giá gắn với tài khoản và phiên bản giỏ. Nếu giá hoặc giỏ thay đổi, tải lại và kiểm tra trước khi xác nhận. Khi cần xác minh lại bằng Passkey hoặc mật khẩu và mã xác thực theo chính sách tài khoản, app không tự gửi lại lệnh thanh toán. Kiểm tra lịch sử đơn trước khi thử lại sau khi mất kết nối.
- Trong Đơn hàng, lọc theo trạng thái hoàn tất hoặc hoàn tiền, xem chi tiết, quyền sử dụng và nội dung bàn giao cho đơn đã hoàn tất. Không chia sẻ ảnh chụp nội dung bàn giao. Các đơn đã hoàn tiền không hiển thị nội dung này.
- Ví hiển thị chiều giao dịch và số dư sau mỗi giao dịch. Nhập số tiền trong giới hạn hiện hành để tạo yêu cầu nạp. Chuyển tiền trong ứng dụng ngân hàng theo thông tin trên phiếu. Tạo phiếu chưa làm tăng số dư.
- Trong Giới thiệu, chia sẻ liên kết hoặc kiểm tra tiền bù trừ và số tiền dự kiến nhận trước khi chuyển hoa hồng về ví. Trong Tiện ích, tìm theo tên hoặc mã để bật, tắt, ghim và bỏ ghim.
- Tạo và trả lời phiếu hỗ trợ, mở lại phiếu đã giải quyết hoặc chấm điểm. Dùng bộ chọn của hệ thống để đính kèm lần lượt tối đa năm ảnh. Bản nháp chỉ giữ trong bộ nhớ. Quản trị có thể ghi chú nội bộ khi có quyền.
- Quản trị xem yêu cầu nạp tiền và hoa hồng theo quyền đọc. Chỉ người có quyền duyệt tương ứng được xác nhận quyết định. Đối soát khoản tiền thực nhận trước khi duyệt nạp.

## Quản trị → Người dùng → Tra cứu hoạt động tài khoản

Mở một tài khoản từ danh sách rồi chọn **Tra cứu hoạt động tài khoản**. Cần `users.read` và quyền tương ứng với từng nhóm. Chạm tên mục để xem tối đa 10 bản ghi gần nhất. Số trong ngoặc là số mục đã tải.

- Phiếu hỗ trợ cần `support.write`.
- Đơn hàng và quyền sử dụng đã cấp cần `commerce.read`. Mỗi danh sách có giới hạn riêng.
- Giao dịch ví cần `wallets.read`. Kiểm tra chiều giao dịch trước khi đối chiếu số tiền.
- Tiện ích đã gắn cần `addons.manage`.
- Phiên còn hiệu lực cần `users.write`. Chỉ có thể thu hồi phiên của tài khoản người dùng thường khác đang hoạt động. Kiểm tra tài khoản và xác nhận. Máy chủ yêu cầu xác thực gần đây và sẽ đăng xuất **tất cả thiết bị**, kể cả phiên ngoài danh sách. Nếu danh sách vừa tải thay đổi, hãy tra cứu lại trước khi tiếp tục.

## Sự cố, hàng đợi và hỗ trợ

- Trong Quản trị, chọn Vận hành. Tìm sự cố theo từ khóa, trạng thái và phân công. Khi có quyền đọc và ghi sự cố, có thể nhận sự cố còn mở chưa ai phụ trách hoặc trả lại sự cố của mình. Thời hạn được giữ nguyên. Máy chủ kiểm tra phiên bản phân công trước khi lưu.
- Lọc tác vụ theo tên, mã hoặc trạng thái. Khi có quyền đọc và ghi hàng đợi, kiểm tra kỹ tác động cũ trước khi xác nhận chạy lại tác vụ lỗi hoặc đã hủy. Chỉ lệnh đang chờ mới có thể hủy. Ứng dụng đọc lại trước khi ghi và không gửi lại lệnh nếu mất phản hồi.
- Lọc phiếu theo trạng thái ở cả hai giao diện. Admin có thể kết hợp từ khóa với phiếu chưa phân công hoặc của chính mình.

## Điều tra và vận hành

- Trong Nhật ký, tìm theo từ khóa hoặc chọn hành động, tài nguyên hay mã yêu cầu để tra cứu chính xác. Dữ liệu chỉ gồm tóm tắt và người thao tác.
- Trong **Cron**, đối chiếu số lịch đang bật, đang chạy, lần cuối lỗi và tổng số trước khi lọc. Tổng kết quả phản ánh bộ lọc. Chọn loại tác vụ và phạm vi đang bật, đang tắt hoặc đã lưu trữ. Phạm vi mặc định loại trừ lịch lưu trữ và thùng rác.
- **Chi tiết lịch** hiển thị múi giờ, chu kỳ, ngày chạy, hạn cuối và lần chạy gần nhất khi có dữ liệu. Chọn **Xem trước 5 mốc chạy** để mô phỏng từ hiện tại theo lịch. Lịch đang tắt cũng có thể xem trước. Giờ dự báo hiển thị theo thiết bị. Chỉ gửi thiết lập thời gian, không gửi cấu hình yêu cầu HTTP hoặc gọi chạy tác vụ.
- Mở lịch sử riêng của từng lịch, tìm theo trạng thái hoặc thông báo và lọc theo lần chạy thủ công hay tự động. Kết quả chỉ hiển thị trạng thái, nguồn, thời điểm và thời lượng.
- Trong Sao lưu, tìm mã hoặc lọc nguồn tạo. Đối chiếu dung lượng, phiên bản và lần xác minh. Chỉ coi là sẵn sàng khôi phục khi máy chủ xác nhận cả tính toàn vẹn và khả năng phục hồi.
- Trong Tính năng, kiểm tra hiệu lực cho chính mình. Cần thêm quyền đọc người dùng để nhập mã tài khoản khác. Thao tác này không sửa cấu hình triển khai.
- Trong Sự cố, chọn đổi trạng thái, thêm ghi chú nếu cần rồi xác nhận. Mỗi lần chỉ xử lý một sự cố có quyền ghi. Nếu dữ liệu đã đổi, xem lại trước khi thao tác tiếp.

## Giám sát trong Quản trị → Vận hành

- **Hệ thống** hiển thị lịch sử kiểm tra. Xem cảnh báo trước, mở từng lần kiểm tra để so sánh chỉ số với ngưỡng. Khi dịch vụ lịch sử không khả dụng, chọn thử lại.
- **Bảo mật** cho phép tìm sự kiện hoặc IP còn trong thời gian cách ly, xem điểm rủi ro và hạn. Không thay đổi quy tắc chặn trên điện thoại.
- **Lưu trữ** sắp xếp thư mục theo dung lượng hoặc số tệp, hiển thị cảnh báo nếu quét chưa đủ. Với kho cục bộ, chọn thư mục rồi tìm tên tệp để xem dung lượng và ngày sửa. Không mở hoặc xóa tệp.
- **Di chuyển dữ liệu** lọc theo mã và trạng thái. Kiểm tra riêng trường hợp lệch mã kiểm tra hay thiếu tệp trước khi xử lý trên website. Khả năng hoàn tác là thông tin khai báo.
- **Email** tìm theo thông tin thư, xem kết quả SMTP, số địa chỉ được chấp nhận hoặc từ chối và tình trạng phát thư. SMTP tiếp nhận thư chưa chứng minh thư đã phát thành công. Màn hình ẩn địa chỉ, tiêu đề và nội dung.

## Thư chờ gửi, webhook, nhật ký, sự kiện và thùng rác

Trong Quản trị → Vận hành, các mục xuất hiện theo quyền hiện hành.

- **Thư chờ gửi** hỗ trợ tìm kiếm, xem trạng thái và số lần thử. Chỉ hủy thư đơn đang chờ hoặc lỗi. Chỉ thử gửi lại thư đơn bị lỗi. Mở website để xem trường hợp gửi hàng loạt hoặc chưa rõ kết quả.
- **Lịch sử webhook** lọc theo trạng thái và tìm theo sự kiện hoặc điểm nhận. Trước khi gửi lại một lượt lỗi hoặc đã hủy, xác minh bên nhận chưa xử lý. Gửi lại sẽ tạo lượt mới. Không tự lặp lại nếu mất mạng.
- **Nhật ký hệ thống** lọc theo cảnh báo, lỗi và nhóm mã HTTP. Dùng mã yêu cầu để đối chiếu với mục **Sự kiện nền**, nơi có thể tra mã liên kết, tên và nguồn. Màn hình ẩn nội dung thô, đường dẫn và dữ liệu gửi đi.
- **Thùng rác** hỗ trợ khôi phục từng sản phẩm, danh mục sản phẩm, lịch Cron, webhook hoặc sự cố khi máy chủ xác nhận có thể ghi và người dùng có cả hai quyền. Sản phẩm, lịch và webhook được khôi phục ở trạng thái tắt. Không có lệnh xóa vĩnh viễn trong ứng dụng.

## Quản trị → Vận hành → Sao lưu và khôi phục

Năm mục dưới đây cần `backups.read`. Chọn tải lại để lấy số liệu mới. Các màn hình này chỉ đọc.

- **Dung lượng sao lưu** hiển thị đĩa trống, dung lượng đã biết, số bản chưa đo được, đã ghim và trùng lặp. Dự báo ngày đầy đĩa cần đủ mẫu và có tăng trưởng.
- **Điểm khôi phục** tìm mã điểm và lọc bản đầy đủ, bản tăng dần hoặc bản không đọc được. Dung lượng tái sử dụng chỉ tính phần tệp.
- **Lịch sử khôi phục** tìm toàn bộ lịch sử theo mã tác vụ, bản nguồn, trạng thái hoặc phạm vi. Mỗi trang tối đa 20 lượt.
- **Xác minh bản sao lưu** đối chiếu bản mới nhất, bản đã xác minh và lần sao chép ra ngoài. Khi phân phối tác vụ đang tạm ngưng, kiểm tra quá trình khôi phục trên Website trước khi tiếp tục.
- **Sẵn sàng khôi phục sau sự cố** so sánh mức mất dữ liệu cho phép (RPO) và thời gian phục hồi mục tiêu (RTO) với kết quả kiểm tra. Xem từng điều kiện còn thiếu và phân biệt diễn tập với kết quả thực tế.

## Quản trị → Website

- **Ngày giờ Website** trong Thiết lập website cần `settings.read`. Để thay đổi, cần `settings.write`. Tìm múi giờ theo thành phố, chọn định dạng, kiểm tra ví dụ và xác nhận. Nếu cấu hình chung vừa thay đổi, tải lại trước khi chỉnh tiếp.
- **Ngôn ngữ** cần `languages.read`. Lọc ngôn ngữ tắt, còn thiếu bản dịch hoặc đang chờ duyệt. Số đã dịch tính theo tổng số khóa trừ số còn thiếu.
- Chọn **Tra cứu bản dịch** để tìm khóa hoặc nội dung theo trang 25 dòng. Chạm tên khóa để đối chiếu với nguồn và gợi ý. Lọc theo sai biến mẫu, nguồn đã đổi, khóa tùy chỉnh hoặc loại bản dịch. Không dùng lại gợi ý đã lỗi thời.
- Với `languages.write`, có thể hiện hoặc ẩn ngôn ngữ, chọn chế độ dịch thủ công, chờ duyệt hoặc tự động xuất bản, tạm dừng và tiếp tục dịch. Không thể ẩn ngôn ngữ mặc định hoặc ngôn ngữ cuối cùng đang bật. Kiểm tra tên và mã trước khi xác nhận. Chuyển chế độ hoặc tiếp tục dịch có thể gửi nội dung cho nhà cung cấp và phát sinh phí. Khi dữ liệu thay đổi, tải lại trước khi quyết định.
- **Cấu hình SMTP** cần `email.read`. Đối chiếu cổng, TLS và các trường đã đặt. Mở lịch sử SMTP trong Vận hành để kiểm tra kết nối nếu có `system.read`.
- **Cấu hình theo khóa** cần `settings.read`. Tìm theo tên hoặc mô tả, lọc theo nguồn, tính công khai hoặc độ nhạy. Giá trị cấu hình không được hiển thị.
- **Lịch sử cấu hình** cần `settings.read`. Tìm trên máy chủ theo khóa, ghi chú hoặc mã người thao tác. Mở rộng để xem đầy đủ tên khóa đã đổi.

- **Lịch sử Website** cần `settings.read`. Xem 20 lần thay đổi gần nhất. Lọc cài đặt chung hoặc thông báo, tìm theo tên trường như `appName` hay `theme`. Ứng dụng chỉ hiển thị tên trường đã đổi và thời gian.
- **Lịch gửi thông báo** cần `notifications.write`. Tra cứu 20 lượt gửi gần nhất của chính tài khoản theo tiêu đề và trạng thái. Số đã xử lý bao gồm số người bị bỏ qua. Kiểm tra tiêu đề, giờ và số người nhận trước khi xác nhận **Hủy gửi**. Chỉ lượt đang chờ và chưa xử lý mới được hủy. Máy chủ kiểm tra chủ sở hữu và trạng thái khi ghi. Không thể hoàn tác. Nếu mất kết nối, tải lại để kiểm tra trước khi thao tác tiếp.
- **Lỗi HTTP** và **Lượt cài ứng dụng web** cần cả `settings.read` lẫn `analytics.read`. Khi tắt thống kê, màn hình báo tắt. Lọc lỗi theo 4xx, 5xx hoặc cảnh báo tăng đột biến của máy chủ. So sánh số lỗi trong 5 phút gần đây, 30 phút liền trước và 24 giờ qua. Số liệu cài đặt là sự kiện cài ứng dụng web có sự đồng ý thống kê trong 30 ngày, không bao gồm tải APK.
- **Cấu hình bảng** cần `settings.read`. Tìm theo mã bảng hoặc nhóm. Chọn phân trang, cuộn tải thêm hoặc cấu hình riêng. Số dòng hiệu lực theo cài đặt chung, nhóm, từng bảng và giới hạn của bảng. Màn hình này chỉ đọc.

## Chẩn đoán tác vụ và báo cáo CSP trong Quản trị → Hạ tầng

- **Tác vụ nghi bị kẹt** cần `tasks.read` hoặc `system.read`. Lọc theo tình trạng hết hạn giữ khóa hoặc thiếu tín hiệu. Máy chủ xét tối đa 100 ứng viên trước khi kiểm tra quyền từng tác vụ. Đối chiếu mã và thời điểm cập nhật trên máy chạy trước khi can thiệp. Tín hiệu trễ không chứng minh tác vụ đã dừng.
- **Khóa tác vụ** cần `system.read`. Xem tối đa 100 khóa thao tác và 100 công việc nền đang chạy. Có thể lọc khóa còn hiệu lực hoặc đã hết hạn. Máy chủ xác định trạng thái theo hạn muộn nhất. Không có chức năng mở khóa trong app.
- **Thống kê tác vụ** cần `tasks.read` hoặc `system.read`. Xem tổng số tác vụ tạo trong bảy ngày và số tác vụ con nằm trong tổng đó. Tìm theo nhóm hoặc trạng thái. P50 và P95 dựa trên tối đa 10.000 tác vụ có thời gian bắt đầu và kết thúc.
- **Phạm vi theo dõi tác vụ** cần `tasks.coverage.read`, `tasks.read` hoặc `system.read`. Tìm theo mã nhóm. Bộ lọc chưa theo dõi đủ gồm các mục một phần, thiếu, bị chặn hoặc chưa triển khai. Danh mục hợp lệ vẫn cần bằng chứng hoạt động thực tế.
- **Báo cáo CSP** cần `system.read`. Chọn chế độ áp dụng hoặc chỉ báo cáo, tìm theo tên chỉ thị. Máy chủ trả tối đa 50 nhóm có nhiều vi phạm nhất trong bộ nhớ tiến trình. App không hiển thị địa chỉ trang và tài nguyên bị chặn.

Bộ lọc chỉ áp dụng cho danh sách máy chủ vừa gửi. Số liệu tổng hợp ở đầu trang giữ nguyên. Làm mới để kiểm tra lại. Không có thao tác ghi trong năm màn hình này.

## Quản trị → Hạ tầng → Nginx và Cloudflare

- **Máy chủ Nginx** tìm theo tên và môi trường. Máy chủ chỉ trả về các máy đã cấp quyền. Trạng thái đã cấu hình không xác nhận dịch vụ đang chạy.
- **Lịch sử Nginx** tìm theo máy, phiên bản dịch vụ, hành động hoặc trạng thái. Cần `nginx.read` cho cả hai mục Nginx.
- **Vùng Cloudflare** cần `cloudflare.read` và `system.read`. Tìm theo tên vùng và kiểm tra khả năng quản lý DNS, bộ nhớ đệm và liên kết bảo vệ Website.
- **Bản ghi DNS** cần vùng có kết nối đọc. Tìm theo một phần tên và lọc loại bản ghi. Chỉ hiển thị tên, loại, TTL và trạng thái proxy nếu có.
- **Lịch sử vùng** tìm theo tên máy chủ chính xác và lọc trạng thái. Bản ghi và lịch sử được tải theo trang 10 mục từ máy chủ.

## Theo dõi dữ liệu trong Quản trị → Hạ tầng

- **Sức khỏe MongoDB** cần `database.read`. Tìm theo tên bộ sưu tập, lọc mục thiếu số liệu hoặc mục có chỉ mục lớn hơn dung lượng lưu. Kiểm tra thời điểm đo, độ trễ, số tài liệu và cảnh báo chỉ mục trước khi xử lý trên web.
- **Hiệu năng truy vấn** cần `database.performance.read`. Máy chủ trả tối đa 50 nhóm truy vấn trong 15 phút. Tìm theo lệnh hoặc bộ sưu tập. Lọc lỗi hoặc thời gian cao nhất từ một giây trở lên. P95 là ước lượng từ các khoảng đo. Số lỗi lấy kết nối cộng dồn từ lúc tiến trình khởi động.
- **Lịch sử Redis** cần `cache.read`. Chọn mẫu theo 5 phút hoặc 1 giờ và chuyển trang để so sánh bộ nhớ, số máy khách, độ trễ, lỗi và số khóa bị loại. Dấu gạch ngang chỉ số liệu chưa có.
- **Lịch sử sửa chữa** cần `repair.read`. Tìm theo công cụ, trạng thái hoặc người thực hiện, rồi lọc theo trạng thái. Xem tiến độ khi đang chạy và thời điểm kết thúc. Lịch sử không gồm bản xem trước.
- **Lịch sử nhập của tôi** cần `transfer.read`. Tìm theo trạng thái hoặc mã tác vụ trong các kế hoạch chưa hết hạn của tài khoản. Khi thất bại, đối chiếu số thay đổi đã áp dụng trước khi quyết định xử lý tiếp trên web. Số dự kiến không xác nhận đã ghi dữ liệu.

Cả năm màn hình chỉ đọc. Làm mới để lấy dữ liệu mới nhất mà máy chủ cung cấp. App không thực thi truy vấn, sửa chỉ mục hoặc tự chạy lại tác vụ.

## Kiểm tra phát hành và kết nối dịch vụ

- **Hạ tầng → Hồ sơ phát hành** hiển thị phiên bản và commit đang chạy. Lọc lịch sử và lượt CI theo commit đầy đủ. Mã trống hoặc chỉ trùng tiền tố không được coi là cùng bản.
- **Hạ tầng → Kiểm tra phát hành** đánh dấu bằng chứng cũ, thiếu hoặc khác commit. Có thể xác nhận chạy riêng một dịch vụ đang bật nếu có quyền. Kết quả trình duyệt do CI cung cấp chỉ xem được. Không chạy cả bộ, không triển khai hoặc khôi phục.
- **Hạ tầng → Cân bằng tải** ghép máy theo mã phiên bản chạy (instance ID), đối chiếu vị trí định tuyến và đánh dấu máy chưa khớp. Dữ liệu bộ điều khiển cũ không dùng để kết luận máy đang nhận lưu lượng.
- **Vận hành → Tình trạng SMTP** phân trang lịch sử theo con trỏ, tách lần kiểm tra kết nối, lần gửi và xác nhận cảnh báo. Xem cần `system.read`, kiểm tra kết nối cần thêm `email.write`.
- **Website → Ứng dụng di động** tách cấu hình TWA khỏi ISMD5 Native. Kiểm tra khai báo App Links và Passkey theo đúng gói, chứng thư phát hành và quan hệ trong tệp công khai của website. Không thay đổi danh sách tin cậy. Kết quả khai báo không bảo đảm thiết bị đã xác minh tên miền hay đăng nhập được.

## Quản trị → Kết nối → Ứng dụng thời gian thực

- **Tìm ứng dụng** theo tên, mã ứng dụng hoặc mã chủ sở hữu trên máy chủ. Cần `api.read` và Website đã cấu hình Pusher.
- **Theo dõi kết nối** đối chiếu số kết nối với hạn mức, sự kiện và số lần từ chối tại thời điểm tải. Chọn tải lại để cập nhật. Thiếu mẫu không có nghĩa là không có lưu lượng.
- **Lịch sử sử dụng** xem 1 giờ theo phút, 24 giờ hoặc 168 giờ theo giờ. Mỗi trang tối đa 12 mẫu, mới nhất trước.
- **Chặn hoặc bỏ chặn** theo từng ứng dụng. Bỏ chặn không tự bật ứng dụng đã được chủ sở hữu tạm dừng.
- **Hạn mức** kiểm tra kết nối đồng thời, lượt phát và đọc mỗi giây, dung lượng và số kênh mỗi sự kiện.

Khi chặn hoặc sửa hạn mức cần `api.write`, xác thực gần đây và lý do thay đổi. Đối chiếu đúng mã ứng dụng trước khi xác nhận vì thay đổi có thể ngắt kết nối. Nếu phiên bản đã thay đổi, tải lại để xem số liệu mới.

## Quản trị → Kết nối → API

Các màn hình cần `api.read`. Khi có thêm `api.write`, hãy đọc tác động và xác nhận trước khi thay đổi. Nếu cấu hình đã đổi, tải lại để kiểm tra.

- **Khóa API** tìm theo tên hoặc tiền tố và lọc trạng thái trên máy chủ. Xem phạm vi quyền, hạn mức, thời điểm hết hạn và mức sử dụng 24 giờ. Không hiển thị giá trị khóa.
- **Tuyến API** tìm theo phương thức hoặc đường dẫn. Lọc tuyến đang bật, đang tắt hoặc được bảo vệ. Bộ đếm yêu cầu thuộc tiến trình hiện tại.
- **Ghi nhật ký API** bật hoặc tắt trong màn hình Tuyến API. Thay đổi áp dụng toàn hệ thống và giữ lại lịch sử cũ.
- **Kiểm tra luồng người dùng** xem tối đa 20 lượt gần nhất, lỗi đầu tiên, thời gian từng bước và trạng thái dọn dữ liệu thử.
- **Lịch kiểm tra** bật hoặc tắt khi vừa xác thực. Đối chiếu chế độ đọc hoặc thử nghiệm trước khi bật. Hệ thống có thể cập nhật sự cố sau mỗi lượt.

## Quản trị → Kết nối

- Zalo và Telegram tách theo quyền từng kênh. Tổng quan gọn chỉ gồm thông tin bot, hạn mức, số nhóm, trạng thái và lần kiểm tra gần nhất. Kiểm tra webhook yêu cầu quyền quản lý bot và xác nhận vì nhà cung cấp có thể từ chối webhook, dẫn đến ngừng bot.
- Facebook & Messenger phân biệt Fanpage và cá nhân. Chỉ cầu nối cá nhân do hệ thống quản lý mới có nút kiểm tra, khởi động hoặc dừng. Gửi đúng tài khoản và phiên bản cấu hình, không nhập cookie hoặc khóa. Máy chủ xác minh chủ tài khoản và phiên Admin.
- Ứng dụng MCP có trạng thái, hạn mức và lượt gọi. Tạm dừng sẽ kết thúc các phiên, tiếp tục yêu cầu mã của đúng lần tạm dừng. Không khôi phục phiên cũ.
- FCM NotifyVN có cấu hình, danh sách thiết bị và nhật ký phân trang. Kiểm tra và bật/tắt theo quyền, phiên bản cấu hình và kết quả xác minh. Đây là dịch vụ của NotifyVN. Thông báo thời gian thực của ISMD5 Native vẫn dùng Socket.IO.
- Thao tác cần xác nhận trong ứng dụng và chịu kiểm tra của máy chủ. Khi xung đột phải đọc lại. Không tự gửi lại yêu cầu.

## Quản trị → Hạ tầng

- Lịch sử API (`api.read`) yêu cầu máy chủ chỉ gửi bản tóm tắt, lọc kết quả và tìm theo Trace ID. Cảnh báo API chậm (`system.read`) phân biệt độ trễ nghiêm trọng và cho phép chuyển sang lịch sử theo Trace ID nếu có quyền. Mỗi trang tối đa 20 mục. Không hiển thị nội dung phản hồi, người gọi hay URL gốc.
- Tài nguyên máy chủ (`capacity.read`) hiển thị CPU, RAM, dung lượng đĩa, cảnh báo dưới mức dự phòng và ước tính ngày đầy đĩa khi mẫu còn mới. Tiến trình nền (`jobs.read`) đánh dấu bản phát hành khác, dữ liệu cũ hoặc danh sách chưa đầy đủ. Bộ lọc áp dụng trên dữ liệu máy chủ trả về.
- Gói phần mềm (`updates.read`) tách hệ thống và Soketi. Đối chiếu phiên bản đã khóa, đã cài và mới nhất, lọc gói trực tiếp, có bản mới, đã ngừng hỗ trợ, không tương thích hoặc có cảnh báo. Chỉ dùng kết quả quét sẵn có. Không chạy cài đặt hay cập nhật.

- **Tác vụ hệ thống** dùng phạm vi dữ liệu do máy chủ cấp. Lọc trạng thái hoặc nhập ít nhất hai ký tự để tìm theo loại, mã tác vụ, mã nguồn hoặc mã liên kết. Tác vụ chưa xác định tiến độ không hiện phần trăm.
- **Docker** tìm container theo tên, dự án hoặc dịch vụ. Chọn nhóm cần chú ý để xem tình trạng container. Khi không kết nối được, tải lại trước khi kết luận.
- **Mô-đun** lọc mục trọng yếu hoặc suy giảm. Xem quan hệ phụ thuộc để đánh giá phạm vi ảnh hưởng.
- **Bộ nhớ đệm** hiển thị số mục, giới hạn, số lần trúng và trượt. Ưu tiên kiểm tra vùng trượt nhiều hơn trúng. Không hiển thị giá trị cache.
- **Thời hạn lưu** hiển thị số mục đến hạn theo chính sách hiện tại. Người có quyền ghi nhập từ 1 đến 3650 ngày rồi kiểm tra và xác nhận. Rút ngắn thời hạn có thể làm tăng lượng dữ liệu bị xóa trong lần dọn tiếp theo. Khi có xung đột, tải lại và xem thay đổi. Ứng dụng không kích hoạt dọn dữ liệu.

## Quản trị → Cửa hàng → Danh mục sản phẩm

- Xem danh mục theo trang 20 mục với quyền `commerce.read`. Chọn **Xem sản phẩm** để tìm theo tên, mã hoặc mô tả trong đúng danh mục. Mỗi trang có tối đa 10 sản phẩm.
- Tạo danh mục bằng mã đường dẫn, tên và mô tả. Mã gồm 2–60 ký tự, bắt đầu bằng chữ thường hoặc số. Có thể dùng thêm dấu gạch nối hoặc gạch dưới.
- Chọn **Sửa danh mục** để cập nhật thông tin. Kiểm tra lại trước khi xác nhận. Nếu người khác vừa sửa, hãy tải lại dữ liệu mới nhất.
- Trong **Sản phẩm**, chọn **Chọn danh mục** hoặc **Đổi danh mục**. Đối chiếu tên và mã trước khi xác nhận. Dùng **Bỏ gán danh mục** để đưa sản phẩm ra khỏi danh mục hiện tại.
- Thao tác ghi cần `commerce.write` và xác thực gần đây. Thay đổi có hiệu lực trên cửa hàng. Đóng hộp thoại khi chưa xác nhận để hủy.

## Quản trị cửa hàng

- Với quyền `commerce.read`, tìm sản phẩm theo từ khóa kết hợp loại sản phẩm và lọc đơn đã giao hoặc đã hoàn. Đơn Telegram Stars hiển thị đơn vị XTR. Danh sách quản trị loại bỏ nội dung bàn giao.
- Với cả `commerce.write`, có thể sửa tên, giá và trạng thái bán. Ứng dụng đọc lại sản phẩm trước khi lưu, gửi phiên bản hiện tại để máy chủ phát hiện xung đột. Các trường bàn giao và quyền sử dụng được giữ nguyên.
- Chọn **Tạo sản phẩm ẩn** để nhập mã, tên, giá, mô tả và nội dung giao cho người mua. Sản phẩm số không hết hạn. Với dịch vụ, có thể đặt 0–3650 ngày, trong đó 0 là không hết hạn. Kiểm tra danh mục trước khi mở bán.
- **Mô tả sản phẩm** cho phép sửa riêng phần khách hàng nhìn thấy. **Thay nội dung bàn giao** chỉ áp dụng cho các đơn mới của sản phẩm số và dịch vụ. Nội dung cũ không hiển thị trong biểu mẫu. Mọi người mua đều nhận cùng nội dung. Không dùng mật khẩu cá nhân.
- **Đưa vào thùng rác** cần thêm `trash.write` và xác nhận. Chỉ áp dụng với sản phẩm số hoặc dịch vụ đang ẩn, chưa bán và không vướng liên kết tiếp thị. Danh mục phải trống, kể cả khi kiểm tra sản phẩm trong thùng rác. Lọc theo sản phẩm hoặc danh mục trong **Thùng rác** để khôi phục. Sản phẩm khôi phục vẫn ẩn.
- Chỉ đơn VND đã giao mới có nút hoàn vào ví. Đọc lại mã đơn, tài khoản, số tiền và lý do trước khi xác nhận. Nếu dữ liệu thay đổi, tải lại để xem bản mới. Xác thực lại theo yêu cầu của máy chủ. Sau khi mất kết nối hãy đối chiếu lịch sử trước khi quyết định thử lại. Không tự phát lại lệnh ghi.

## Passkey

Bản 0.11.0 dùng cùng chứng thư với các bản thử từ 0.7.0 đến 0.10.0. Cả ứng dụng và máy chủ lấy vân tay công khai từ trường `nativeSha256` trong `android/native/review-certificate.json`. Không thay chứng thư của các bản trước. Quan hệ mở URL và quyền chia sẻ thông tin đăng nhập được khai báo riêng. Cấu hình tin cậy của bản review cũ vẫn độc lập.

Máy chủ chọn cấu hình bằng APP_URL chính thức, không dùng Host do máy khách gửi. Tên miền production của bản Native bật mặc định với HTTPS. Các cài đặt khác mặc định tắt. Nếu cần ngừng ngay việc cấp và xác minh thử thách cho bản này, đặt `PASSKEY_NATIVE_ENABLED=false` trong môi trường tiến trình ứng dụng và triển khai lại theo quy trình được duyệt. Khi dùng tên miền riêng, chỉ bật sau khi kiểm tra APK, chứng thư và tên miền tương ứng. Không thay đổi danh sách tin cậy bằng dữ liệu trong yêu cầu của máy khách.

Sau triển khai kiểm tra cả hai URL trên tên miền chính. Phản hồi JSON của `/.well-known/assetlinks.json` phải trả 200 trực tiếp. Quyền `common.get_login_creds` chỉ chứa chứng thư đã cho phép. Gọi `/api/auth/native/capabilities` với tiêu đề `X-Native-Passkey: native`. Những máy khách cũ không gửi tiêu đề vẫn dùng cờ review. Kiểm tra đăng ký và đăng nhập bằng khóa màn hình trên điện thoại thật, thử từ chối, sai mã, mất kết nối và đổi tài khoản. Khi cần rollback dùng quy trình triển khai phiên bản trước và duy trì cùng khóa ký APK.

## Những thay đổi người dùng sẽ thấy

- Biểu tượng ISMD5 mới. Màn đăng nhập, tạo tài khoản, khôi phục, xác minh email, phê duyệt, CAPTCHA, phiên và trạng thái kết nối dùng chung bố cục. Nút hình mắt điều khiển hiển thị mật khẩu.
- Dashboard có thanh công cụ cho thông báo, cài đặt và menu tài khoản. Trong menu này có kiểm tra lại phiên và đăng xuất. Nút làm mới nằm bên cạnh tiêu đề từng mục.
- Sáu nhóm điều hướng và 81 mục được lọc theo quyền hiện hành. Khi chỉ có một nhóm, màn hình ẩn thanh chuyển nhóm. Các lối tắt chỉ xuất hiện khi tài khoản có quyền. Số cột thống kê thay đổi theo chiều rộng và cỡ chữ.
- Màn Người dùng có ô tìm kiếm và nút chi tiết từng tài khoản. Nút Quay lại của Android trở về danh sách. Chỉnh sửa tài khoản, Website, thông báo và bản nháp SEO vẫn cần xác nhận.
- Hộp thư tìm theo từ khóa, nhóm và trạng thái chưa đọc trên máy chủ, giữ bộ lọc khi tải thêm. Tổng số chưa đọc tính cho cả hộp thư. Lệnh đánh dấu tất cả đã đọc yêu cầu xác nhận và áp dụng cả ngoài bộ lọc.
- Mở Cài đặt ứng dụng để xem thử chế độ sáng, tối, theo hệ thống và màu tùy chỉnh. Lưu để áp dụng. Đóng để hủy. Màn cập nhật hiển thị phiên bản, ghi chú, tiến độ và số MB. Đóng màn hình vẫn giữ lượt tải nền.

## Xác thực

- Dùng cookie phiên production có tiền tố `__Host-` và hỗ trợ phiên cũ. Dữ liệu phiên đã ghi được bảo vệ bằng Android Keystore. Khi khởi động lại, app chờ máy chủ nhận diện tài khoản qua `/api/auth/me` trước khi dùng bằng chứng thiết bị. Đăng xuất thành công sẽ xóa dữ liệu phiên và bằng chứng trên máy.
- Trạng thái cho phép đăng ký do máy chủ cung cấp. Người đăng ký tự đánh dấu đồng ý chính sách. Mật khẩu mới cần ít nhất 10 ký tự, hai nhóm ký tự và tối đa 72 byte UTF-8. Mật khẩu đăng nhập hiện tại không áp dụng các giới hạn mới này.
- Tài khoản yêu cầu xác minh email có thể mở liên kết từ hộp thư, dán liên kết hoặc đăng nhập để yêu cầu gửi lại. Xác minh email đi trước đổi mật khẩu bắt buộc và tải quyền.
- Kiểm tra thiết bị Admin qua `/api/auth/admin-access/status` trước khi tải quyền. Khi cần xác nhận thao tác, dùng quy trình riêng của máy chủ. Xác nhận xong phải kiểm tra và gửi lại thay đổi. Ứng dụng không tự phát lại lệnh ghi.
- Tên hiển thị ứng dụng là ISMD5. Tên website trong trình quản trị là dữ liệu thật, độc lập với nhãn ứng dụng. Miền API, chứng chỉ tin cậy và cấu hình App Links giữ nguyên.

## Kiểm tra giao diện

Từ thư mục gốc của repo đã cài phụ thuộc theo lockfile, dùng JDK 17, Gradle 8.13 và SDK 36.

```bash
gradle -p android/native --no-daemon --max-workers=2 :core:test :app:testDebugUnitTest :app:lintDebug
node --test test/unit/android-a3-*.test.js test/unit/android-native-*.test.js test/unit/mobile-app.test.js
```

`MorpheComposeTest` kết xuất màn hình bằng Robolectric API 34 và dữ liệu mẫu. Ảnh nằm trong `android/native/app/build/reports/morphe-ui/`. Không đưa các ảnh chứa thông tin tài khoản thực vào Git.

Trên điện thoại, thử cả tiếng Việt và tiếng Anh, cỡ chữ lớn, giao diện ngang, bàn phím, đổi chủ đề, nút Quay lại, xoay màn hình và mất mạng. Thử User, Admin chỉ đọc và Admin có quyền ghi trên tài khoản thử, kiểm tra trường hợp mất quyền khi màn hình đang mở. Kiểm tra riêng chi tiết tác vụ, hủy lưu, đánh dấu đã đọc và xác nhận cập nhật qua Android.

## Phạm vi nghiệm thu

Dùng tài khoản thử trên môi trường kiểm thử để đối chiếu giỏ giữa web và app, giá thay đổi, thiếu số dư, hủy xác minh, mất phản hồi sau khi thanh toán, đơn hoàn tiền, giới hạn nạp và bù trừ hoa hồng. Kiểm tra chuyển tài khoản trong lúc chọn ảnh, ảnh quá giới hạn, phiếu đã đóng và quyền ghi bị thu hồi. Không dùng giao dịch thật để chạy thử.

Trên Android 13 trở lên, thử từ chối rồi cấp lại quyền thông báo, khởi động lại máy, nhận một thư mới, đọc trên web và kiểm tra khi đổi tài khoản. Thử phiên không có cookie lâu dài và xác nhận không thể bật thông báo nền. Đối chiếu một mã QR tiếng Việt và kiểm tra không hiện nút mở trong app khi quyền tiện ích bị thu hồi. Dùng dữ liệu thử để kiểm tra cập nhật đồng thời, đơn XTR và hủy xác nhận hoàn tiền. Không sử dụng đơn thật để thử.

Với tài khoản thử, kiểm tra thông báo trực tiếp khi khóa màn hình, đổi mạng, tắt kết nối từ thanh thông báo, đăng xuất và đổi tài khoản. Đối chiếu số thông báo khi lịch dự phòng chạy đồng thời. Kiểm tra hai quản trị viên nhận cùng một sự cố và trường hợp trạng thái tác vụ thay đổi trong lúc xác nhận. Không dùng tác vụ production để thử chạy lại hoặc hủy.

Trước khi đóng [A4](ANDROID_A4_ACCEPTANCE.md), kiểm tra đăng ký mở và đóng, thiết bị mới, khôi phục phiên sau khi khởi động lại, thu hồi quyền, CAPTCHA, email, mã 2FA và Passkey với đúng chứng chỉ và tài khoản kiểm thử. Kết quả mô phỏng không thay thế kiểm thử trực tiếp trên điện thoại.

Nếu cần hoàn tác trước khi phát hành, hoàn tác thay đổi giao diện trên nhánh nguồn. Sau phát hành, dùng lại mã giao diện đã ổn định với mã phiên bản cao hơn và cùng chứng chỉ. Thực hiện [quy trình OTA](MORPHE_OTA_STANDARD.md).

## Quản trị → Website → Bản dịch nháp cá nhân

Trong **Website → Ngôn ngữ**, người có quyền `languages.write` có thể chỉnh một bản dịch hoặc chọn gợi ý trên cùng một trang rồi lưu nháp. Không ghi đè nháp sẵn có. Nếu máy chủ báo xung đột, mở **Bản dịch nháp của tôi** để kiểm tra. Đối chiếu nguồn, giá trị hiện tại và giá trị mới trước khi xác nhận xuất bản hoặc hủy. Ứng dụng đọc lại đúng mã và nội dung nháp trước khi gửi. Dùng web cho bản nháp đổi tên, đặt lại giá trị, hơn 25 thay đổi hoặc nội dung dài bị rút gọn.

## Quản trị → Vận hành → Giám sát webhook

Với quyền đọc webhook, xem tổng hợp 24 giờ toàn hệ thống và xu hướng 7 hoặc 30 ngày theo giờ Việt Nam. Ngày chưa có lượt gửi hoàn tất được tách khỏi ngày có lỗi. Số liệu tổng hợp không phụ thuộc các bộ lọc danh sách bên dưới. Chọn bộ lọc 24 giờ, tìm điểm nhận theo phần đầu của tên rồi đối chiếu mã trước khi chọn. Xem tối đa 10 lần thử gần nhất của từng lượt gửi. Ứng dụng chỉ hiển thị thời điểm, số thứ tự, mã HTTP và thời gian xử lý của mỗi lần thử. Xem lịch sử không gửi lại webhook.

## Quản trị → Vận hành → Bảo mật → Giám sát bảo vệ

Mở lần lượt trạng thái bảo vệ, lưu lượng, giới hạn yêu cầu, hạn chế khẩn cấp và tỷ lệ lỗi quanh các thay đổi. Thống kê lưu lượng chỉ phản ánh tiến trình phục vụ yêu cầu. Mốc triển khai phụ thuộc quyền xem của tài khoản. Thiếu mẫu khác với tỷ lệ lỗi 0%. Các báo cáo chỉ đọc, không gửi lệnh thay đổi chính sách. Danh sách IP cho phép, tên máy và cấu hình nhà cung cấp không xuất hiện trong báo cáo.

## Quản trị → Vận hành → Thư chờ gửi → Tiến độ lô thư

Xem số người nhận được chọn, số bị bỏ qua và số lượt theo trạng thái. Chọn một trạng thái hoặc xem danh sách từng trang 10 lượt gửi, tìm theo email và đối chiếu mã từng lượt gửi. Ứng dụng không đưa địa chỉ, tiêu đề hoặc nội dung thư vào kết quả. Với quyền ghi, có thể xác nhận thử lại một lượt lỗi hoặc hủy một lượt đang chờ. Kiểm tra lại trạng thái ngay trước khi gửi lệnh. Không hỗ trợ thao tác hàng loạt hoặc gửi lại khi chưa rõ kết quả.

## Quản trị → Website → Thống kê truy cập

Với quyền `analytics.read`, chọn hôm nay hoặc 7, 15, 30 ngày. Mặc định là 7 ngày. Số khách trực tuyến và kết nối được ghi nhận tại lần làm mới gần nhất. Một người có thể mở nhiều kết nối. Mục Theo ngày hiển thị ngày mới nhất trước, theo lịch của máy chủ. Đổi giữa thiết bị, trình duyệt và hệ điều hành để so sánh lượt xem. Thanh dài nhất biểu thị giá trị lớn nhất trong từng danh sách. Máy chủ chỉ trả tối đa 10 nhóm trình duyệt và 10 nhóm hệ điều hành. Nhãn ngoài danh sách nhận diện được gộp vào Khác. Ứng dụng bỏ qua chi tiết cá nhân, địa chỉ IP và đường dẫn truy cập.

## Quản trị → Người dùng → Thông báo cho tài khoản này

Cần quyền `users.read` và `notifications.write`. Chọn tài khoản đang hoạt động, nhập tiêu đề tối đa 160 ký tự và nội dung tối đa 2.000 ký tự. Chọn Tin nhắn hoặc Hệ thống, chọn mức độ rồi gửi ngay hoặc hẹn sau 15 phút, 1 giờ hay 24 giờ. Thời điểm được tính khi mở bản xem trước và hiện theo múi giờ điện thoại. Đối chiếu mã tài khoản, nội dung và thời điểm trước khi xác nhận. Khi thông tin người nhận thay đổi, hãy tải lại danh sách.

Máy chủ xử lý qua hàng đợi và áp dụng tùy chọn thông báo của người nhận. Nếu mất kết nối lúc gửi, kiểm tra Quản trị → Website → Lịch gửi thông báo trước khi soạn lại. Mỗi lần xem trước mới có mã yêu cầu riêng. Chỉ hủy được lượt còn chờ, chưa xử lý. Màn hình này chỉ gửi cho một tài khoản.

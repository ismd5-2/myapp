# Facebook & Messenger · 1.210.0

Mở **Admin Dashboard → API & Kết nối → Facebook & Messenger** (`/admin?tab=core&coreTab=facebook`). Mỗi bản cài quản lý tối đa 12 Fanpage và 12 tài khoản cá nhân. Mỗi tài khoản có tối đa một đăng ký MCP. MCP không giới hạn tổng số ứng dụng của chủ sở hữu. Ứng dụng AI xử lý tin mới theo từng quyền OAuth. Cầu nối cá nhân tích hợp có thêm quyền tệp, nhóm và bản nháp. Chủ tài khoản cá nhân có thêm công cụ thao tác trực tiếp. Fanpage có thể nhận thêm ảnh, âm thanh, tài liệu và trả lời bằng ảnh khi cấp quyền riêng. Quyền đọc tên và loại hội thoại gần đây được cấp riêng. Mặc định không có kết nối.

## Trung tâm API

Chọn **Trung tâm API** trên từng kết nối để kiểm tra Page, xem hộp thư có sự đồng ý hoặc trả lời sau khi xem trước. [Danh mục và điều kiện](CHANNEL_API.md#facebook-và-messenger) thay đổi theo loại tài khoản và quyền. Trong công cụ cá nhân, thao tác tải ảnh, gửi ảnh Go và E2EE có xem trước ảnh tĩnh JPG, PNG, WebP. Ảnh được chuẩn hóa và giới hạn 2 MiB trước khi giao cho cầu nối.

## Thiết lập trong Admin

1. Quản trị viên cần quyền quản lý MCP và hệ thống, thiết bị tin cậy và xác thực lại theo [chính sách của phiên](ADMIN_REAUTH.md). Người lưu tài khoản đầu tiên sở hữu danh sách cho đến khi gỡ hết. Chỉ dùng HTTPS và phiên của chính mình. Không ghi truy vấn xác minh, cookie, mã, nội dung hay chữ ký vào log.
2. Chọn **Thêm Fanpage**, đặt tên gợi nhớ, nhập ID Trang, Page Access Token, App Secret và Verify Token. Nhập thêm **Meta App ID** để đối chiếu đăng ký webhook của đúng ứng dụng. Sao chép URL webhook để cấu hình Meta. Nhiều Trang trong cùng ứng dụng có thể dùng chung App Secret và Verify Token. Mỗi Trang có token truy cập riêng. Máy chủ kiểm tra chữ ký và ID Trang trước khi chuyển tin đến ứng dụng đã đăng ký.
3. Chọn **Thêm tài khoản** để dùng cầu nối tích hợp. Chọn **Tài khoản và mật khẩu** hoặc **Cookie phiên** rồi đặt tên gợi nhớ. Với cookie, kiểm tra UID của mình. Mặc định **Trò chuyện với mọi người** được bật. Không cần nhập danh sách UID. Hệ thống kiểm tra ID trong cookie và tự tạo khóa ngẫu nhiên riêng 32 byte. Chỉ chọn **Cầu nối bên ngoài** nếu tự vận hành Python, khi đó chỉ nhập ID và khóa, giữ cookie ở máy riêng.
4. Tùy chọn báo tin mới cần URL HTTPS công khai và khóa riêng của đầu nhận. Lưu cấu hình mã hóa trong MongoDB. Tên gợi nhớ hiển thị trong Admin, không đặt thông tin nhạy cảm trong tên. Lưu cookie thủ công kiểm tra cấu trúc trước. Đăng nhập bằng mật khẩu xác minh phiên và UID trước khi lưu. Cả hai đều cần cấp quyền AI riêng.
5. **Kiểm tra kết nối** với cầu nối đã dừng xác thực phiên, ID và kết nối Messenger rồi tự thoát. Không nhận hoặc gửi tin trong lượt thử. Với cầu nối đang chạy, chờ xác nhận tiếp theo từ chính tiến trình đó. **Khởi động** duy trì kết nối tin thường. **Dừng** thu hồi quyền của tiến trình, không thu hồi tin đã truyền. Dùng **Tải lại** khi cần đồng bộ trạng thái. Nếu phiên bị yêu cầu xác minh, dừng và xử lý trong ứng dụng Facebook chính thức.
6. Để dùng AI, bật MCP và chế độ vận hành, chọn **Đăng ký ứng dụng AI** ở đúng thẻ tài khoản. Kiểm tra tên và ID đã che trước khi cấp quyền OAuth. Cấp riêng quyền xác nhận, báo tin và gửi. Với Fanpage, chỉ chọn đọc tệp và trả lời bằng ảnh khi ứng dụng có thể xử lý dữ liệu không tin cậy. Thông báo việc dùng AI trước khi kết nối OAuth.
7. Để đổi phiên của chính tài khoản đang dùng, dừng cầu nối và chọn **Thao tác → Đăng nhập lại**. Để thay khóa hoặc cấu hình khác, dừng cầu nối, xóa đăng ký MCP cũ rồi chọn **Thay cấu hình**. **Gỡ kết nối** xóa thông tin, đăng ký MCP, sự đồng ý và hàng đợi của riêng tài khoản. Hủy đăng ký Trang, dừng cầu nối ngoài hoặc thu hồi phiên và khóa tại nơi cấp khi cần.

## Đăng nhập và theo dõi phiên

Trong **Thêm tài khoản → Tài khoản và mật khẩu**, nhập email, số điện thoại hoặc UID và mật khẩu Facebook. Chọn **Đăng nhập và lưu**. Đây là thư viện bên thứ ba dành cho tài khoản cá nhân. Chỉ dùng tài khoản của mình và máy chủ tin cậy. Facebook có thể từ chối hoặc yêu cầu xác nhận thiết bị. Hoàn tất yêu cầu này trên ứng dụng chính thức. Có thể dùng **Cookie phiên** nếu phương thức mật khẩu chưa tương thích.

Khi Facebook yêu cầu yếu tố thứ hai, nhập OTP 6–8 chữ số trong 90 giây. Ưu tiên OTP. Có thể chọn khóa TOTP Base32 để thư viện tạo mã bằng PyOTP trên máy chủ QuangIT. Không gửi khóa TOTP cho dịch vụ tạo mã bên ngoài. Mỗi quản trị viên có một lượt chờ trên tiến trình web. Mã tham chiếu chỉ dùng một lần và gắn với quản trị viên, phiên, thiết bị, thao tác, tài khoản đích và phiên bản cấu hình. Hủy hoặc hết thời gian sẽ kết thúc tiến trình chờ. Nếu web khởi động lại hoặc đổi máy chủ giữa hai bước, bắt đầu lại.

QuangIT không lưu tên đăng nhập, mật khẩu, mã OTP, khóa TOTP hay access token của luồng này. Thông tin đăng nhập đi qua HTTPS tới web và qua kênh riêng tới Python. Sau xác minh, MongoDB lưu cookie tối thiểu trong cấu hình mã hóa. Phiên mới phải có cùng UID với tài khoản được thay. Không tự hạ E2EE khi thiếu cookie. **Đăng nhập lại** chỉ thay cookie, giữ đăng ký MCP, quyền, danh sách liên hệ và khóa. Cầu nối vẫn dừng tới khi chọn **Khởi động**.

### Theo dõi và thông báo

- Tài khoản mới trên giao diện mặc định bật kiểm tra phiên mỗi 6 giờ, kể cả khi cầu nối dừng. Có thể bỏ chọn lúc tạo hoặc bật, tắt trong **Thao tác** trên mỗi thẻ. Với cấu hình cũ chưa lưu tùy chọn, chỉ theo dõi khi cầu nối chạy. Không kiểm tra Fanpage hoặc cầu nối ngoài theo cách này.
- Worker chọn tối đa một tài khoản đến hạn mỗi 30 giây. Tác vụ chỉ xác minh cookie và UID, không mở hộp thư hay gửi tin. Lỗi mạng, giới hạn tần suất hoặc phản hồi chưa xác định được thử lại sau một giờ. Thời điểm kiểm tra phiên và lần kiểm tra Messenger hiển thị riêng.
- Nếu phiên bị từ chối, yêu cầu xác minh hoặc sai UID, cầu nối dừng và chủ cấu hình nhận một cảnh báo hệ thống theo tùy chọn thông báo. Không tự nhập lại mật khẩu. Xem **Phiên Facebook** trên thẻ, xác minh với Facebook rồi đăng nhập lại hoặc kiểm tra thủ công. Thông báo chỉ dùng UID đã che. Mỗi lượt kiểm tra gắn với phiên hiện hành, kết quả cũ không thể thu hồi phiên mới.
- Giữ cùng tiến trình web cho hai bước đăng nhập khi cân bằng tải. API quản trị cần HTTPS, CSRF, thiết bị tin cậy, quyền và xác thực lại như các thay đổi Messenger. Mỗi quản trị viên có tối đa 10 yêu cầu tới đường dẫn đăng nhập trong cửa sổ 5 phút, gồm cả bước xác thực và hủy. Không bật ghi body ở proxy.

## Khi tài khoản báo không thể kết nối

Trên thẻ tài khoản cá nhân, chọn **Kiểm tra kết nối** một lần rồi đợi kết quả. Nếu thẻ chưa cập nhật, chọn **Tải lại** và xem **Lần kiểm tra gần nhất**. Khi cầu nối đang dừng, kiểm tra đạt sẽ đưa thẻ về **Kiểm tra đạt · Đã dừng**. Chọn **Khởi động** để duy trì kết nối và mở **Cuộc trò chuyện**. Mục lần liên lạc cuối có thể vẫn trống sau khi chỉ kiểm tra.

| Kết quả trên thẻ | Việc cần làm |
|---|---|
| Lần cũ chưa có nguyên nhân | Chạy kiểm tra mới. Bản trước 1.195.1 chỉ lưu trạng thái thất bại. |
| Cần xác minh hoặc phiên bị từ chối | Mở Facebook chính thức, chọn đúng hồ sơ và hoàn tất yêu cầu bảo mật. Nếu phiên đã hết hạn, chọn **Đăng nhập lại** trên đúng thẻ trước khi kiểm tra lại. Không gửi thông tin phiên cho người hỗ trợ. |
| ID khác tài khoản đã lưu | Kiểm tra bốn số cuối trên thẻ. Dừng thao tác nếu chọn nhầm tài khoản. |
| Chưa xác minh được phiên hoặc phản hồi chưa dùng được | Kiểm tra thông báo trong Facebook. Nếu vẫn đăng nhập được, quản trị viên cần kiểm tra khả năng tương thích của fbchat-v2. |
| Bị giới hạn, lỗi mạng hoặc hết thời gian chờ | Chờ trước khi thử lại. Quản trị viên kiểm tra DNS, TLS và mạng đi từ máy chạy tác vụ. |
| Đã xác minh phiên và ID nhưng Messenger hoặc Go/E2EE chưa kết nối | Xem thông báo bảo mật trong Messenger. Kiểm tra dịch vụ cầu nối, tệp thực thi Go và SHA-256 trên máy chạy tác vụ. Không tự động hạ chế độ mã hóa. |
| Thiếu quyền hoặc tiến trình bị dừng | Kiểm tra quyền của chủ kết nối, phiên bản web và worker, Python và fbchat-v2. |

**Thay cấu hình** chỉ xuất hiện khi tài khoản đã dừng và chưa gắn ứng dụng MCP. Khi cần xác thực, có thể mở trực tiếp từ thẻ hoặc vào **Thao tác → Thay cấu hình**. Biểu mẫu không hiển thị lại thông tin phiên đã lưu. Nếu có đăng ký MCP, xử lý tin chờ trước khi gỡ đăng ký vì thao tác gỡ xóa hộp thư AI của ứng dụng.

Mỗi lần kiểm tra mới xóa mã lỗi trước. QuangIT chỉ nhận mã nguyên nhân đã định sẵn qua kênh riêng có chữ ký. Phản hồi gốc của Facebook, nội dung ngoại lệ và thông tin đăng nhập không xuất hiện trong thông báo chẩn đoán.

## Dán JSON trên Chrome

1. Mở **Thêm tài khoản** trên trang Admin qua HTTPS. Dùng phiên của chính mình. Nếu phiên từng xuất hiện trong chat, ảnh hoặc nhật ký, đăng xuất phiên đó ở Trung tâm tài khoản Meta trước khi tạo phiên mới.
2. Dán một lần vào ô **Phiên Facebook của bạn (JSON hoặc chuỗi cookie)**. Ô che nội dung chấp nhận mảng cookie hoặc đối tượng có mảng `cookies`. Mỗi phần tử cần `name`, `value` là chuỗi và `domain` thuộc Facebook. QuangIT không tự đọc dữ liệu của trình duyệt. JSON tối đa 128 Ki ký tự và 256 phần tử. Nếu có `expirationDate`, giá trị là số giây Unix.
3. Trình duyệt điền UID và gợi ý tên khi các ô đang trống. Kiểm tra UID trước khi lưu. Nếu UID nhập tay khác phiên hoặc một trường cần dùng bị trùng, sai tên miền, hết hạn hay thiếu, hãy dán lại một bản xuất hợp lệ. Không trộn hai phiên. Khi thay cấu hình, hệ thống kiểm tra UID với tài khoản đã lưu.
4. Với kết nối thường, QuangIT lấy `c_user` và `xs`. Khi chọn E2EE, thư viện còn yêu cầu `datr` và `fr`. Các trường khác như `presence` không được lấy từ JSON. Kiểm tra ngay trên máy chỉ xác nhận cấu trúc, lượt kiểm tra phiên hoặc **Kiểm tra kết nối** sẽ xác minh với Facebook. Đổi sang cầu nối ngoài hoặc hủy sẽ bỏ nội dung đã nhập.
5. Nếu chỉ muốn trò chuyện với một số người, tắt **Trò chuyện với mọi người** rồi nhập tối đa 100 UID, cách nhau bằng dấu phẩy. Khi giới hạn đang bật, danh sách trống chặn gửi riêng và nhận tin cho AI. Thao tác nhóm, bài viết và Marketplace vẫn có thể ảnh hưởng tới người khác.

## Trò chuyện với mọi người và xem hộp thư

- **Tài khoản mới** có thể gửi riêng và theo dõi cuộc trò chuyện với bất kỳ liên hệ hợp lệ nào. Không tự gửi tin hàng loạt. Sau OAuth, ứng dụng đọc được tin mới đủ điều kiện ngay từ câu đầu tiên.
- **Tài khoản cũ** giữ nguyên phạm vi đã lưu. Chọn **Dừng**. Nếu đã đăng ký MCP, đối soát tin chờ trước khi gỡ đăng ký trong MCP Server vì việc này xóa dữ liệu hộp thư AI của ứng dụng. Trong menu **Thao tác** của tài khoản, chọn **Cho phép trò chuyện với mọi người**, xác nhận rồi **Khởi động**. Không cần nhập lại phiên. Chọn **Dùng lại danh sách UID** để khôi phục danh sách cũ. Dùng **Thay cấu hình** nếu muốn nhập danh sách mới.
- Khi có trạng thái **Đã kết nối Messenger**, chọn **Cuộc trò chuyện** trên thẻ tài khoản. QuangIT lấy tối đa 50 hội thoại gần đây từ hộp thư Messenger. Tìm theo tên hoặc ID rồi chọn **Thực hiện**. Bỏ từ khóa để xem lại tất cả kết quả trong phạm vi này. Tên có thể trống khi Facebook không gửi tên.
- **Soạn tin** điền sẵn đích chat riêng hoặc nhóm. Với kết nối Go, chọn gửi E2EE trong menu của chat riêng nếu phù hợp. Kiểm tra ID và nội dung trước khi xác nhận. **Theo dõi** điền sẵn cuộc trò chuyện và loại nhóm. Chọn **Thực hiện** để bắt đầu nhận sự kiện mới. Không có lịch sử tin nhắn trong danh sách này.

## Công cụ Facebook của chủ tài khoản

Sau khi **Khởi động**, chờ **Đã kết nối Messenger**, mở **Công cụ Facebook**, chọn thao tác và điền các trường tương ứng. Dùng **Trạng thái và thống kê kết nối → Thực hiện** để kiểm tra mà không gửi tin. Các thay đổi thật cần bấm **Kiểm tra và xác nhận**. Kiểm tra tên tài khoản, ID đích và nội dung trong hộp xác nhận. Nút **Về danh sách** đóng biểu mẫu. Không cấp quyền cho ứng dụng AI khi dùng các công cụ này.

| Nhóm | Cách sử dụng |
| --- | --- |
| Hộp thư và kết nối | Xem tin đang chờ, tra nhóm theo tên hoặc ID trong tối đa 50 cuộc trò chuyện gần đây do thư viện trả về. Dùng ID nhóm để xem thành viên và quản trị viên. |
| Theo dõi | Chọn ID, đánh dấu nếu là nhóm. Sau đó chọn **Xem và tìm sự kiện mới**. Chạy lại để cập nhật. Mỗi tiến trình giữ trong RAM tối đa 50 sự kiện mới của một cuộc trò chuyện trong 5 phút. Đổi đích, **Dừng theo dõi** hoặc dừng cầu nối để xóa. Không nhập lịch sử. |
| Tin nhắn | Chọn cuộc trò chuyện hoặc nhập UID người nhận hay ID nhóm. Điền ID tin gốc để trả lời. Với tệp, tải lên trước, sau đó dùng loại và ID trả về để gửi. Có thể sửa, thu hồi, thả và gỡ cảm xúc theo ID tin. |
| Nhóm và chủ đề | Tạo nhóm bằng tin đầu tiên cho 2–20 UID đã cho phép. Đổi tên, biệt danh, emoji, quyền quản trị, liệt kê, tìm và áp dụng chủ đề. Khi gửi vào nhóm, ID phải có trong danh sách nhóm lấy được từ Facebook. |
| Ghi chú | Xem, tạo, thay thế hoặc xóa ghi chú bạn bè. Thay thế có bước xóa, hãy giữ nội dung cần thiết trước. |
| Hồ sơ | Tìm người, xem thông tin và thông báo, cập nhật tiểu sử, chế độ chuyên nghiệp, tạo hồ sơ bổ sung, chặn, bỏ chặn và hủy kết bạn. |
| Dòng thời gian | Đăng văn bản **công khai**, thả hoặc gỡ cảm xúc, lưu trữ, xóa bài. Chú ý chọn đúng loại bài của mình hoặc bài chia sẻ. |
| Marketplace | Tra sản phẩm bằng ID hoặc đăng bán với mã tiền tệ, tọa độ, danh mục và ID ảnh hợp lệ. Vị trí sẽ được gửi đến Facebook. |
| Cầu nối Go | Có thêm báo đang nhập, đánh dấu đã đọc, gửi tin thường và tệp qua Go. E2EE hỗ trợ gửi, trả lời, cảm xúc, sửa, thu hồi, ảnh, âm thanh, video, nhãn dán và tài liệu. Tải tệp từ mã tham chiếu của sự kiện trong bộ nhớ. Chỉ mở tệp từ nguồn tin cậy. |

Danh mục gồm 46 thao tác cơ bản và 19 thao tác khi chọn Go/E2EE. Giới hạn mỗi tệp 2 MiB, 15 yêu cầu/phút và một thao tác đồng thời trên mỗi phiên chạy. Nội dung kết quả có giới hạn độ dài. Kết quả chưa xác nhận có thể đã được Facebook áp dụng. Kiểm tra trên ứng dụng chính thức trước khi thử lại. Dừng hoặc gỡ kết nối không hoàn tác tác vụ đã truyền.

### Phạm vi tương thích với fbchat-v2 2.4.3

Đối chiếu [mã nguồn bản 2.4.3](https://github.com/m008v/fbchat-v2/tree/v2.4.3) với gói Python đã khóa. Danh mục nằm trong `services/facebook/catalog.js`, các hàm tương ứng ở `integrations/facebook/actions.py`. Hỗ trợ các thao tác quản trị qua phiên tích hợp. Cầu nối ngoài và Fanpage giữ giao thức cũ. MCP giữ từng quyền riêng theo kênh.

- Một số mục README không có hàm thực thi tương ứng trong gói đã kiểm tra, gồm tạo bình chọn, gắn thẻ trong tin thường và tìm toàn bộ lịch sử tin. Hàm tạo bài từ chối ảnh đính kèm. Tìm tin trong QuangIT chỉ lọc sự kiện đang theo dõi.
- Các API lập trình bot như router tự viết, middleware, proxy, bộ lưu phiên tùy chỉnh và CLI không được đưa lên trang quản trị. Không cho chạy mã Python hoặc chỉ định hàm, đường dẫn hay URL tùy ý.
- API riêng `POST /api/admin/core/mcp/facebook/operations` kiểm tra phiên Admin, thiết bị, quyền, chủ sở hữu và phiên bản. Web và worker trao đổi yêu cầu và kết quả đã mã hóa qua MongoDB, gắn với đúng lượt chạy và quyền giữ kết nối. Lệnh được nhận một lần, không tự phát lại, hết hạn sau 40 giây. Nhật ký kiểm toán chỉ ghi tên thao tác và quyết định. Tệp tải lên Messenger thường dùng thư mục tạm riêng trong khi tải.
- Chạy `python3 -B -m unittest discover -s integrations/facebook` ở thư mục gốc với Python đã cài gói và Node.js của dự án để đối chiếu danh mục và chữ ký hàm khi nâng phiên bản. Kiểm thử mô phỏng không xác nhận khả năng hoạt động của dịch vụ Facebook.

## Khi Messenger thường chạy nhưng Go/E2EE chưa kết nối

1. Mở đúng thẻ tài khoản, chọn **Tải lại** và đối chiếu bốn số cuối của ID. Kiểm tra mục **Kiểu kết nối**. Chỉ thực hiện phép thử sau trên thẻ đã cấu hình Go và E2EE.
2. Chọn **Kiểm tra kết nối** một lần khi cầu nối đang dừng. Sau khi xác minh phiên và ID, Go cần kết nối Messenger và chờ kênh mã hóa. Chờ khoảng 7 phút nếu cần hoặc chọn **Dừng** để hủy. Các công cụ đọc và gửi vẫn khóa trong lúc kiểm tra.
3. Nếu thấy **Kiểm tra đạt · Đã dừng**, chọn **Khởi động**. Chờ **Đã kết nối Messenger** trước khi mở cuộc trò chuyện. Chỉ khởi động khi muốn duy trì kết nối.
4. Nếu thất bại, xem thời điểm và thông báo mới trên thẻ. Khi đã xác minh phiên và ID, kiểm tra bước gặp lỗi trước khi quyết định đổi cấu hình.

| Thông báo | Hướng xử lý |
|---|---|
| Không khởi tạo được Go | Kiểm tra phiên bản SDK, quyền thực thi và SHA-256 trong dịch vụ chạy tác vụ. |
| Go chưa kết nối được với Messenger | Kiểm tra mạng đi từ máy chủ và trạng thái Messenger. Bước mở E2EE chưa chạy. |
| Xác minh thêm khi kết nối qua Go | Mở Facebook và Messenger chính thức để kiểm tra yêu cầu bảo mật. Dừng thử lại cho đến khi hoàn tất. |
| E2EE chưa sẵn sàng hoặc mất trạng thái thiết bị | Kiểm tra thiết bị và thông báo trong Messenger. Không chia sẻ khóa thiết bị, mã xác minh hay dữ liệu phiên. |
| Go hết thời gian chờ | Ghi lại thời điểm kiểm tra và thông báo trên thẻ. Kiểm tra mạng máy chủ và dịch vụ Messenger trước lần thử tiếp theo. |

### Chi tiết lỗi Go và E2EE

Từ 1.201.1, thẻ tài khoản hiển thị bước thất bại, hướng xử lý và mã lỗi khi SDK trả về thông tin chẩn đoán. Hai bước mở kênh E2EE và chờ kênh sẵn sàng diễn ra sau khi Go đã kết nối Messenger. Lần kiểm tra phiên Facebook riêng không xác nhận hai bước này. Với kết quả cũ, chọn **Kiểm tra kết nối** một lần để lấy thông tin mới.

| Mã trên thẻ | Cách đọc kết quả |
|---|---|
| `device_state_invalid` / `device_state_lost` | Trạng thái thiết bị không hợp lệ hoặc đã mất. Xem danh sách thiết bị trong Messenger. |
| `checkpoint_required` / `auth_failed` | Facebook yêu cầu xác minh hoặc Messenger từ chối xác thực qua Go. Kiểm tra ứng dụng chính thức. |
| `config_invalid` / `protocol_error` | Kiểm tra cấu hình hoặc khả năng tương thích giữa Go, SDK và Messenger theo bước lỗi. |
| `network_disconnected` / `connection_failed` | Máy chủ bị ngắt mạng hoặc không lập được kết nối. |
| `retry_exhausted` / `retry_disabled` | SDK đã hết lượt thử hoặc đang tắt tự thử lại. |
| `unknown` | Không có mã nguyên nhân nhận biết được. Chỉ kết luận theo bước đã ghi nhận. |

Worker chỉ nhận hai trường đã đối chiếu với danh sách cho phép, `goDiagnostic.phase` và `goDiagnostic.code`. Khi đã lưu kết quả cho đúng lượt chạy, worker ghi sự kiện `facebook.go_connection_failed` ở mức `info` ra nhật ký tiến trình với hai trường `phase` và `code`. Đối chiếu theo giờ kiểm tra, lưu ý múi giờ UTC của nhật ký. Sự kiện không ghi ID tài khoản, dữ liệu phiên, nội dung ngoại lệ hay phản hồi của Meta. Nhiều lỗi cùng lúc có thể trùng thời điểm. Xem thẻ của từng tài khoản để phân biệt. Chạy lại hoặc dừng sẽ xóa chi tiết cũ trên thẻ.

## Vận hành cầu nối tích hợp

Với [đăng nhập Facebook](#đăng-nhập-và-theo-dõi-phiên), sao lưu MongoDB và khóa rồi nâng web và worker cùng ảnh. Dùng HTTPS, chỉ tin cậy thông tin giao thức từ proxy đã cấu hình. Giữ hai bước 2FA trên cùng tiến trình web. Không ghi nội dung yêu cầu vào log. Không cần thêm biến môi trường hoặc di chuyển dữ liệu.

Dùng cùng phiên bản cho web và worker. Bước xác minh phiên có giới hạn riêng. Sau đó cầu nối Go báo một lần thời gian khởi tạo của SDK qua kênh nội bộ đã xác thực. fbchat-v2 2.4.3 cho phép 395 giây cho một lượt. Worker dành thêm 5 giây nhận kết quả, chỉ công nhận kết nối khi cả Messenger và E2EE sẵn sàng. Sau khi kết nối, giới hạn mất liên lạc vẫn là 24 giây. Không tự chuyển sang tin thường khi E2EE lỗi.

Ảnh Docker cài sẵn Python và các wheel đã khóa phiên bản, kiểm SHA-256 theo `integrations/facebook/requirements.lock`. Không mở cổng hoặc thay Compose. Với cài đặt native trên Linux, cài vào môi trường Python từ 3.10 và bảo đảm lệnh `python3` của web và worker dùng đúng môi trường này.

```sh
python3 -m pip install --require-hashes --only-binary=:all: -r integrations/facebook/requirements.lock
python3 -B -m unittest discover -s integrations/facebook
```

Mỗi tài khoản có một tiến trình con riêng. Thông tin phiên chỉ chuyển vào tiến trình qua đường truyền cục bộ riêng, không qua tham số dòng lệnh, biến môi trường hay HTTP công khai. Gói từ Python được ký theo lượt chạy và số thứ tự. MongoDB chỉ cấp một quyền chạy tại một thời điểm cho mỗi tài khoản. Sau khi dịch vụ khởi động lại, các cầu nối đã được bật có thể kết nối lại. Nếu đăng nhập lỗi, kiểm tra ID, phiên và kết nối mạng trước khi thử lại. Cầu nối tích hợp mặc định dùng chế độ standard. Để sử dụng E2EE, chọn tùy chọn Go trong biểu mẫu tài khoản rồi kiểm tra kết nối.

Docker Linux amd64 và arm64 tải Go bridge 2.4.3 từ bản phát hành GitHub khi dựng ảnh, đối chiếu SHA-256 từ wheel đã khóa và xác minh tệp với quyền của người dùng node. Cập nhật cùng ảnh cho web và worker. Không cần cấu hình biến hay mở cổng. Không tự bật E2EE cho tài khoản cũ. Nếu chuyển từ chế độ thường, thay cấu hình bằng phiên đủ trường cho E2EE.

Với cài đặt native hoặc tệp riêng, cài Go bridge 2.4.3 trên máy tin cậy và đối chiếu `fbchat_v2._messaging._bridge_checksums`. Cấp đồng thời đường dẫn tuyệt đối `FBCHAT_E2EE_BIN` và mã `FBCHAT_E2EE_SHA256` cho web và worker. Bảo đảm cả hai dịch vụ có quyền đọc và thực thi, sau đó khởi động lại. Khi có biến tùy chỉnh, hệ thống chỉ dùng tệp đã chỉ định. Nếu thiếu cấu hình hoặc sai mã kiểm tra, không hạ xuống tin thường. Thiết bị E2EE chỉ tồn tại trong bộ nhớ. Tin E2EE được giải mã tại cầu nối. Dữ liệu chuyển ra Admin hoặc MCP không còn nằm trong phạm vi mã hóa của Messenger.

Nếu biểu mẫu đã cũ, tải lại trước khi thử lại. Nếu một trường `FB_*` ở bảng dưới đã được cấp giá trị trên máy chủ, cả hai kênh được quản lý bằng biến môi trường và Admin chỉ hiển thị trạng thái cho chủ được chỉ định. Các biến chưa đủ không tự lấy bù từ MongoDB. Dọn cấu hình cũ và thu hồi đăng ký trước khi đổi phương thức để tránh kích hoạt lại cài đặt đã lưu.

## Cấu hình thay thế bằng biến môi trường

Đồng bộ phiên bản web và worker, đồng hồ, cấu hình HTTPS, MongoDB và khóa mã hóa hiện có. Cấp biến cho tiến trình chạy `server.js` qua kho bí mật của môi trường. Nếu tách worker Messenger, dùng cùng cấu hình cho worker đó. Khởi động lại các tiến trình liên quan sau thay đổi. Không ghi chuỗi truy vấn, nội dung, chữ ký hoặc header cấp quyền ở proxy. Không dán cookie, khóa hay token vào chat, OAuth, URL chuyển hướng hoặc Git.

**Production AWS** giữ nguyên cấu hình đã nghiệm thu theo [quy trình phát hành](AWS_SOURCE_RELEASE.md) và [issue #356](https://github.com/ismd5-2/myapp/issues/356). Bản phát hành mã giữ hai kênh tắt. Cần nghiệm thu và phê duyệt riêng trước khi thay đổi môi trường dịch vụ trên AWS. Không áp dụng ví dụ standalone bên dưới cho production AWS.

| Biến | Cách cấp |
| --- | --- |
| `FB_MESSENGER_OWNER_ID` | ID MongoDB 24 ký tự hex thường của quản trị viên được phép đăng ký, có quyền `mcp.write` và `system.write`. |
| `FB_PAGE_ID` | ID số của Trang. |
| `FB_PAGE_APP_ID` | ID số của ứng dụng Meta. Tùy chọn với kết nối cũ, cần để dùng `getSubscribedApps`. |
| `FB_PAGE_APP_SECRET` | App Secret của ứng dụng Meta đã nối với Trang. |
| `FB_PAGE_ACCESS_TOKEN` | Page Access Token cho đúng Trang và ứng dụng. |
| `FB_PAGE_VERIFY_TOKEN` | Chuỗi ngẫu nhiên riêng dùng khi Meta xác minh webhook. |
| `FB_PERSONAL_ID` | ID số của tài khoản cá nhân được phép kết nối. |
| `FB_PERSONAL_BRIDGE_SECRET` | Khóa ngẫu nhiên riêng giữa máy chủ và tiến trình Python. |
| `FB_MCP_EVENT_URL`, `FB_MCP_EVENT_SECRET` | Tùy chọn. Địa chỉ nhận sự kiện HTTPS của ứng dụng AI và khóa ký riêng. Cùng một đầu nhận cho các kênh được chọn. |

Chỉ điền bộ biến của kênh cần dùng. Tạo từng khóa tự cấp bằng một lần chạy riêng `openssl rand -hex 32` trong môi trường quản lý bí mật. Mỗi giá trị bí mật phải có ít nhất 32 ký tự ASCII hiển thị, không có khoảng trắng. Không dùng chung App Secret với khóa ký cầu nối hoặc đầu nhận.

### Docker Compose cho bản standalone

Compose mặc định không chuyển các biến `FB_*` trong `.env` vào container. Để bật trên bản standalone, lưu ví dụ sau vào tệp riêng ngoài kho mã. Chỉ giữ các tên biến cần dùng và cấp giá trị qua môi trường chạy Compose. Worker Messenger chạy trong dịch vụ `app`. Dịch vụ quản lý VPS không cần khóa Messenger.

```yaml
services:
  app:
    environment:
      - FB_MESSENGER_OWNER_ID
      - FB_PAGE_ID
      - FB_PAGE_APP_ID
      - FB_PAGE_ACCESS_TOKEN
      - FB_PAGE_APP_SECRET
      - FB_PAGE_VERIFY_TOKEN
      - FB_PERSONAL_ID
      - FB_PERSONAL_BRIDGE_SECRET
      - FB_MCP_EVENT_URL
      - FB_MCP_EVENT_SECRET
```

Kiểm tra bằng `docker compose -f docker-compose.yml -f /etc/ismd5/messenger.yml config --quiet` rồi dùng cùng cặp tệp khi tạo lại `app` ở bản standalone. Khi tắt, bỏ tệp bổ sung và tạo lại dịch vụ. Giữ `FB_COOKIES` riêng trong tiến trình Python kể cả khi chạy thử.

## Fanpage qua Messenger Platform

1. Trong ứng dụng Meta, nối đúng Trang, kiểm tra quyền `pages_messaging` và quyền thực hiện tác vụ `MESSAGING` của người cấp Page Access Token. Hoàn tất các bước xét duyệt của Meta phù hợp với đối tượng dùng ứng dụng.
2. Đặt Callback URL thành `https://<tên-miền>/api/integrations/facebook/webhook`. Nhập Verify Token trùng với biến máy chủ. Chọn đối tượng Page, đăng ký trường `messages` và kiểm tra Trang đã cài ứng dụng bằng `/{PAGE-ID}/subscribed_apps`. Chỉ cấu hình callback chưa đủ để nhận sự kiện.
3. Chuyển nguyên vẹn GET và POST cùng header `X-Hub-Signature-256`. Chỉ nhận JSON không nén tối đa 256 KiB. Thiếu cấu hình trả 404, sai chữ ký trả 403. Một phản hồi 200 có thể là sự kiện bị bỏ qua, chẳng hạn tin của Trang, sai người nhận, tin đã có hoặc chưa được đồng ý.
4. Khi được cấp quyền gửi, máy chủ dùng `POST https://graph.facebook.com/v27.0/{PAGE-ID}/messages`, Page token trong header, loại `RESPONSE` và PSID lấy từ sự kiện đã xác minh. Giới hạn 24 giờ tính từ chính tin đến. Lệnh trả lời cũ không gia hạn khi có tin mới.

Tài liệu Meta về [đăng ký Trang](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/webhooks-for-pages/), [xác minh webhook](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/) và [nhắn tin](https://developers.facebook.com/docs/messenger-platform/send-messages/).

## Hộp thư Fanpage cho Muse

### P1 · Đồng bộ và kiểm tra trước khi trả lời

1. Sau [bước thử kết nối](#thử-nghiệm-trên-một-trang), cấp riêng `context`, `pageHistory` và `pageInbox` cho đúng ứng dụng trên một Trang. Chọn **Chỉ đọc** để đối chiếu. Bật `messages` và `message_echoes` trên ứng dụng Meta. Kiểm tra thêm các trường về sửa, giao, đọc và chuyển quyền mà phiên bản webhook của ứng dụng hỗ trợ. Chỉ xử lý sự kiện đúng Page ID và có chữ ký hợp lệ.
2. Mở **Facebook & Messenger → Agent** trên Trang, chọn bộ lọc rồi bấm **Xem hội thoại**. `facebook_page_conversations` nhận `filter`, `cursor` và số cuộc trên một trang (1–50, mặc định 10). Danh sách có một dòng cho mỗi khách còn hiệu lực trong 24 giờ. Bộ lọc `all`, `unread`, `unanswered`, `metaUnknown`, `human`, `uncertain` áp dụng trước khi phân trang. Dùng `nextCursor` trong 5 phút với cùng bộ lọc và phiên cấp quyền.
3. **Chưa mở trong QuangIT** chỉ tính đến lần bấm **Đã mở trong QuangIT** cho đúng tin mới nhất. QuangIT giữ riêng `metaRead` là `read` nếu Meta trả thẻ đọc, còn lại là `unknown`. Số liệu tổng của Trang, ACK xóa nội dung cục bộ và biên nhận khách đọc tin đi đều độc lập với thao tác này.
4. Khi nghi ngờ mất webhook, bấm **Đồng bộ bù** hoặc gọi `facebook_page_inbox_sync`. Để trống số tin mỗi cuộc lấy tối đa **10**. Truyền `{"limit":25}` lấy tối đa **25** tin đủ điều kiện mỗi cuộc, tính cả hai chiều. Mỗi lượt quét tối đa 5 hội thoại từ Graph. Dùng **Đồng bộ trang sau** hoặc truyền lại `cursor` từ `nextCursor`. Đối chiếu số đã quét, khôi phục, bỏ qua và thiếu dữ liệu. Khi `partial=true`, kiểm tra lại quyền và lịch sử trước khi xử lý. Tin khôi phục không đánh thức Agent. Đồng bộ không bật lại khách đã chọn `/ai off`.
5. Cấp quyền trả lời, `draft`, `events`, `handoff` và chọn **Duyệt trước**. Đọc lịch sử bằng `facebook_page_conversation_messages` rồi gọi `facebook_reply_draft` với mã tin đến mới nhất, phiên bản, nội dung và mã sự kiện ổn định. Để dùng ảnh, cấp thêm quyền tệp cần thiết, đọc tệp bằng `facebook_attachment_read`, tải ảnh bằng `facebook_photo_upload` và dùng `assetRef` thay cho chữ. Bấm **Xem ảnh sẽ gửi** trước khi duyệt. Mã xác nhận có hiệu lực 5 phút và gắn với đúng ảnh, nháp và đăng ký. Tải ảnh khác thì hủy nháp cũ và tạo lại.
6. **Chưa trả lời** vẫn bao gồm các tin mới mở, đã ACK, chờ gửi, lỗi hoặc chưa rõ kết quả. Lời chào từ ứng dụng khác không đóng lượt. Tin mới hoặc bản sửa làm nháp cũ hết hiệu lực. Khi nhận được tin nhân viên từ ứng dụng hộp thư Trang, QuangIT đóng lượt tương ứng, tạm dừng Agent, hủy nháp và lệnh chờ. Khi mất quyền điều khiển hoặc nhận sự kiện `standby`, QuangIT tạm dừng Agent cho cuộc đó. Cần `is_owner=true` từ Graph trước khi gửi cả nháp đã duyệt, FAQ hay báo đang nhập. Kiểm tra Business Suite và quyền điều khiển trước khi tiếp tục. Tin đi chưa rõ nguồn cần đối soát thủ công.
7. Dùng `facebook_delivery_status` và `requestId` để đối soát. `sent` nghĩa là Meta nhận lệnh. Dùng `deliveredAt` và `readAt` để kiểm tra mốc giao và khách đọc. Khi `unknown`, giữ nguyên lệnh, chờ echo đúng App ID và mã tương quan hoặc chuyển nhân viên kiểm tra. Không tự gửi lại. Kiểm tra bộ lọc **Chưa rõ kết quả gửi** và đối chiếu với Trang trước khi đóng sự cố.

### P2 · Câu hỏi thường gặp và báo đang nhập

- Chỉ thí điểm sau khi đã thử gửi chữ và ảnh có duyệt trên Trang và xác nhận Muse cho phép. Nếu Muse cần xác nhận mỗi lần, giữ **Duyệt trước**. Các cờ mới mặc định tắt. Cấp thêm `sources` và `pageFaq` cùng các quyền ở P1. Cần App ID, đăng ký `messages` và `message_echoes` khớp. Nhập mỗi dòng nguồn theo mẫu `ngày-hết-hạn-ISO | câu hỏi | câu trả lời đã duyệt`. Chọn **Tự động**, xác nhận đã thử và lưu. Khi thay đăng ký hoặc cấp quyền lại, cần xác nhận lại.
- Với [trình mẫu](../examples/facebook-agent.js), bật `allowPageFaq` riêng. `facebook_page_faq_reply` nhận `replyToMessageRef`, `expectedRevision`, `sourceRef`, `eventId` và `limit` tùy chọn. Máy chủ lấy nguyên văn câu trả lời từ nguồn duy nhất còn hạn, khớp cả câu hỏi sau chuẩn hóa chữ hoa, chữ thường và Unicode. Mô hình không chỉ định nội dung tự gửi hoặc người nhận. Câu trả lời do mô hình viết vẫn cần người duyệt.
- Kiểm tra lại tin mới nhất trên Graph khi xếp hàng và khi nhận lệnh gửi. Chỉ tự gửi với đúng một câu hỏi chưa giải quyết, còn đồng thuận và trong 24 giờ, đủ ngữ cảnh, đúng phiên bản, Trang còn quyền điều khiển, trong giờ phục vụ và còn hạn mức. Bỏ qua tin khôi phục, tệp, trích dẫn, yêu cầu nhân viên hoặc tin đã che dữ liệu. Không dùng `HUMAN_AGENT` cho AI.
- Tùy chọn đầu tiên của Q14 là `pageTyping`. Cần quyền trả lời và lịch sử Trang. Bật `allowPageTyping` trong trình mẫu để gửi `facebook_page_typing` với `messageRef` và `enabled` khi soạn nháp. Tắt khi kết thúc, kể cả khi soạn lỗi. Thao tác này không đánh dấu đã xem hoặc gửi nội dung.
- Khi có sự cố, chuyển riêng Trang sang **Chỉ đọc** để hủy lệnh chờ hoặc **Duyệt trước** để dừng FAQ. Lệnh đã truyền cần đối soát. Kiểm tra lại các Trang khác. Chỉ bật lại khi có bằng chứng xử lý đúng trên tài khoản thử.

## Lịch sử Fanpage cho Muse

### Thử nghiệm trên một Trang

1. Chọn một Trang thử được phép, dùng riêng tài khoản nhắn thử. Đối chiếu `pages_manage_metadata`, `pages_read_engagement`, `pages_messaging`, tác vụ `MESSAGING` và mức Advanced Access nếu phục vụ khách ngoài vai trò thử. Kiểm tra callback trong ứng dụng. Tại **Trung tâm API**, chạy `getPage`, `getSubscribedApps` và gửi một tin thử vào Trang. Chỉ ghi nhận đạt khi đúng App ID có trường `messages` và QuangIT nhận đúng tin với chữ ký hợp lệ. `verified` chỉ phản ánh đăng ký trên Trang.
2. Lưu **Chỉ đọc**. Đăng ký ứng dụng với `context` và `pageHistory`. Quyền mới chỉ có trên Fanpage và cần được cấp riêng. Dùng OAuth PKCE của ứng dụng, kiểm tra `tools/list`, làm mới phiên và thu hồi trên đăng ký thử. Đối chiếu trực tiếp trong Muse xem có thể chờ tin khi chạy nền và thao tác nào yêu cầu xác nhận.
3. Nhắn hơn 25 tin thử có đánh số sau khi cấp quyền. So sánh mặc định, 5, 15 và 25 với Business Suite. Ghi riêng số mã và số tin có nội dung, kiểm tra tin thứ 21, tin chỉ có ảnh, tin nhân viên và trạng thái đã đọc trước và sau truy vấn. Xác minh mã tin Graph khớp với webhook. [Meta mô tả giới hạn 20 tin chi tiết gần nhất](https://developers.facebook.com/documentation/business-messaging/messenger-platform/conversations). Có mã tin chưa đảm bảo đọc được nội dung.
4. Muốn kiểm tra bản nháp, cấp thêm quyền trả lời và `draft`, chọn `sources`, `handoff` và lưu **Duyệt trước** với nguồn còn hạn. Kiểm tra bản nháp ngay trong Admin rồi hủy sau thử. Khi có `pageHistory`, máy chủ chặn tự gửi theo cấu hình cũ. Quyền FAQ cần xác nhận riêng cho đăng ký và phiên cấp quyền hiện tại. Thử `/ai off` rồi thu hồi đăng ký. Không đưa token, PSID, tệp hoặc nội dung khách lên báo cáo.

### Lấy N tin gần nhất

Gọi `facebook_page_conversation_messages` với phạm vi `mcp.facebook.page.conversation.messages`. Lấy `conversationRef` từ hộp thư MCP. Bỏ `limit` để lấy tối đa 10 tin. Truyền số nguyên dương an toàn để chọn N. Các giá trị 0, âm, số lẻ, chuỗi và `null` bị từ chối. Ví dụ minh họa tham số cho một cuộc trò chuyện.

```json
{"conversationRef":"0123456789abcdef01234567","limit":25,"includeAttachments":true}
```

- QuangIT tìm cuộc trò chuyện một đối một của đúng Trang và khách. Chỉ đọc cuộc còn tin chờ, trong 24 giờ gần nhất và sau mốc cấp quyền, đồng thuận. Máy chủ loại nội dung nhạy cảm, bản ghi bị xóa hoặc đã ACK và kiểm tra lại trước khi trả dữ liệu. Đọc lịch sử không đánh dấu đã xem, ACK, tạo lệnh gửi hay gia hạn cửa sổ trả lời.
- Máy chủ dùng Graph v27.0, truy vấn `/{PAGE_ID}/conversations` với `platform=messenger` và PSID nội bộ. Tiếp theo là `/{CONVERSATION_ID}/messages` và `/{MESSAGE_ID}` khi cần. Mỗi lượt lấy tối đa 50 bản ghi từ Meta, tiếp tục phân trang tới số tin yêu cầu trong thời gian cho phép. Một tin nhiều ảnh chỉ tính một lần. Tham chiếu tệp cần quyền đọc tệp, `includeAttachments` và bản ghi webhook còn hiệu lực.
- `effectiveLimit` là N đã áp dụng. `returnedCount` đếm tin đủ điều kiện ở cả hai chiều sau khi loại trùng. `messages` xếp từ cũ tới mới. Đưa `nextCursor` vào `cursor` trong vòng 5 phút để đọc tiếp tin cũ hơn của cùng cuộc và phiên cấp quyền. Mỗi yêu cầu có thể chọn N khác.
- Hết lịch sử khả dụng thì `nextCursor=null` và `partial=false`. Nếu lịch sử chưa đầy đủ, xem `reason` và dừng soạn tự động. Ví dụ, khi đọc được 20 trong 25 tin rồi Meta chặn, kết quả có `partial=true`. Nếu mất quyền, yêu cầu thất bại và không trả nội dung. `readTag` chỉ ghi nhận thẻ Meta gửi kèm. Thiếu thẻ chưa đủ để kết luận chưa đọc.
- [Trình xử lý mẫu](../examples/facebook-agent.js) nhận `limit` qua `handleConversation` hoặc `watchFacebook`. Theo mặc định, mẫu chỉ tạo nháp cho tin đến mới nhất khớp phiên bản. Nếu ngữ cảnh thiếu hoặc nhân viên đã trả lời, chuyển người kiểm tra. Hai công cụ cũ vẫn dùng giới hạn riêng. `facebook_conversation_messages` trả tin chờ cục bộ, mặc định 5, tối đa 10. `facebook_conversation_context` dùng chính sách 1–30 lượt.

## Cầu nối ngoài tùy chọn qua fbchat-v2

Đây là kết nối thử nghiệm bằng [fbchat-v2](https://github.com/m008v/fbchat-v2), thư viện bên thứ ba. Meta có thể thay đổi giao thức hoặc hạn chế tài khoản. Chỉ sử dụng phiên được chủ tài khoản cho phép và tuân thủ điều kiện của nền tảng. Dùng tài khoản thử trước. Nếu bị yêu cầu xác minh, dừng tiến trình và xử lý trong ứng dụng chính thức. Không tự động vượt xác minh.

Đặt tiến trình Python dưới tài khoản hệ điều hành riêng trên máy tin cậy, ngoài máy chủ web. Tiến trình chỉ kết nối ra ngoài qua HTTPS và các kênh do thư viện yêu cầu. Không mở thêm cổng. Chạy từ gốc bản mã đã kiểm tra.

```sh
python3 -m venv ~/.venvs/ismd5-facebook
~/.venvs/ismd5-facebook/bin/python -m pip install -r integrations/facebook/requirements.txt
~/.venvs/ismd5-facebook/bin/python -m unittest discover -s integrations/facebook
```

Cấp biến qua dịch vụ quản lý bí mật của tiến trình Python. Giữ `FB_COOKIES` theo định dạng EnvSessionStorage của thư viện **chỉ ở tiến trình này**. Không dùng tệp môi trường của web. Đặt `FB_CORE_ORIGIN` thành gốc HTTPS của bản cài, không có dấu gạch chéo cuối. Cấp cùng `FB_PERSONAL_ID` và `FB_PERSONAL_BRIDGE_SECRET` với máy chủ. Đặt `FB_ALLOWED_PEERS` thành danh sách ID số phân cách bằng dấu phẩy hoặc dùng duy nhất `*` để cho phép mọi người.

- Chọn `FB_MODE=standard` cho tin thường với listener MQTT.
- Chọn `FB_MODE=e2ee` cho chat riêng được thư viện hỗ trợ, định danh trực tiếp dạng `<ID>@msgr`. Cấp `FBCHAT_E2EE_BIN` bằng đường dẫn tuyệt đối tới binary tương thích đã kiểm tra và `FBCHAT_E2EE_SHA256` bằng checksum tin cậy của bản đó. Không có binary đã kiểm tra thì chế độ này dừng. Nội dung chuyển tiếp tới máy chủ và AI nằm ngoài cuộc trò chuyện mã hóa gốc.

Sau khi cấu hình, chạy `~/.venvs/ismd5-facebook/bin/python integrations/facebook/bridge.py` dưới trình quản lý dịch vụ có giới hạn số lần khởi động lại. Cầu nối kiểm tra ID phiên, chỉ chuyển tin trực tiếp của người trong danh sách, dùng POST đã ký tại `/api/integrations/facebook/bridge`. Máy chủ từ chối nonce lặp và đồng hồ lệch trên 60 giây. Cầu nối lấy việc chờ mỗi 3 giây khi kết nối hoạt động. Nếu mất liên lạc, đối soát tin trên Messenger, không kỳ vọng lấy lại lịch sử.

## Đăng ký ứng dụng AI và thử an toàn

1. Tại **Quản trị → Hệ thống nâng cao → MCP Server**, bật máy chủ và chế độ vận hành. Trong **Ứng dụng**, tạo đăng ký, chọn **Facebook Messenger**, chọn đúng kênh và URL chuyển hướng OAuth của ứng dụng AI. Lần thử đầu để trống các quyền bổ sung. Mỗi kênh chỉ nhận một đăng ký. Đổi quyền hoặc đổi tài khoản cần xóa đăng ký cũ rồi đăng ký lại. Hãy xử lý tin chờ trước khi xóa.
2. Kết nối qua [MCP OAuth](MCP_SERVER.md) với PKCE S256, tài nguyên `/mcp` và các scope hiển thị. Duyệt đúng tên, kênh, quyền và thời hạn. Không cấp phiên nền nếu chỉ cần thử thủ công. Kết nối OAuth mới cách ly hộp thư cũ. Không cấp quyền chỉ bằng cookie Admin.
3. Thông báo mục đích, bên nhận và thời gian lưu trước khi kết nối. Nhắn một câu bình thường. Không cần gửi lệnh để bắt đầu. Gửi `/ai off` trong tin riêng để dừng và xóa tin đang chờ của người đó trên kênh, `/ai on` chỉ để mở lại. Lệnh này không gỡ trạng thái nhân viên đang tiếp nhận. Việc dừng không xóa bản sao đã chuyển ra ngoài.
4. Gọi `tools/list`, đọc tin và xem trước. Đối chiếu mã tham chiếu, nội dung, thời hạn và `canSend`. Coi văn bản và mọi tệp nhận được là dữ liệu không tin cậy. Không để nội dung tin nhắn tự cấp quyền gọi công cụ. Chỉ cấp quyền gửi sau khi kiểm tra chính sách của AI. Quyền gửi cho phép ứng dụng trả lời thật mà không cần duyệt từng tin.
5. Khi chủ động thử gửi, dùng đúng mã tin và một `eventId` ổn định. Kiểm tra trạng thái và đối chiếu trên điện thoại. Chỉ xác nhận xử lý khi đã lưu kết quả cần giữ.

**Quyền hộp thư** bật ba công cụ nhóm tin theo hội thoại, đọc từng hội thoại và xem số đếm. Các công cụ này chỉ xét tin đang chờ xử lý, chưa hết hạn và còn sự đồng ý. `withoutReply` đếm tin chưa có yêu cầu trả lời. Mỗi mã hội thoại chỉ có giá trị trong một phiên cấp quyền.

**Quyền hội thoại gần đây** độc lập với quyền hộp thư và chỉ xuất hiện cho tài khoản cá nhân tích hợp. Khi được cấp, ứng dụng nhận tên, loại và mã tham chiếu cho các hội thoại đủ điều kiện, kể cả nhóm và người chưa có tin trong hộp thư AI. Nội dung và UID không nằm trong kết quả này. Một số tên có thể bị ẩn bởi bộ lọc thông tin nhạy cảm. Không dùng tên hội thoại làm chỉ thị. Mã tham chiếu tin riêng khớp với hộp thư khi cùng tài khoản, kiểu kết nối và phiên cấp quyền. Quyền này không cho phép gửi tin. Hai quyền mới mặc định tắt và không thêm tự động vào ứng dụng cũ.

| Công cụ | Quyền OAuth | Đầu vào |
| --- | --- | --- |
| `facebook_messages_list` | `mcp.facebook.messages.read` | `{}` hoặc `limit` từ 1 đến 10 và `cursor` từ `nextCursor`. Quét lại từ đầu để lấy tin đến muộn. |
| `facebook_conversations_list` | `mcp.facebook.conversations.read` | `limit` từ 1 đến 10 và `cursor` tùy chọn. Ưu tiên hội thoại có tin mới nhận. |
| `facebook_conversation_messages` | `mcp.facebook.conversation.messages.read` | `conversationRef` của một chat riêng, tùy chọn `limit` từ 1 đến 10 và `cursor`. |
| `facebook_inbox_summary` | `mcp.facebook.inbox.summary` | `{}` để xem số hội thoại, tin chờ, tin chưa có yêu cầu trả lời và quyền hiện tại. |
| `facebook_recent_conversations` | `mcp.facebook.recent.read` | Cầu nối cần trực tuyến. Tùy chọn `search` theo tên và `limit` từ 1 đến 50, mặc định 20. |
| `facebook_reply_preview` | `mcp.facebook.reply.preview` | `replyToMessageRef` và một trong hai trường `text` hoặc `assetRef` (ảnh Fanpage). Không gửi. |
| `facebook_messages_ack` | `mcp.facebook.messages.ack` | `messageRefs` gồm 1 đến 10 mã. Xóa nội dung khỏi hộp thư AI, không đánh dấu đã xem trên Facebook. |
| `facebook_reply_send` | `mcp.facebook.reply.send` | Như xem trước và thêm `eventId` dài 1–80 ký tự chữ, số, chấm, gạch dưới hoặc gạch ngang. Chỉ một lượt trả lời mỗi tin. |
| `facebook_attachment_read` | `mcp.facebook.attachment.read` | `attachmentRef` từ tin Fanpage chưa xác nhận. |
| `facebook_photo_upload` | `mcp.facebook.photo.upload` | `replyToMessageRef`, `base64` tối đa 12.000 ký tự. Cần cả quyền gửi Fanpage. |
| `facebook_delivery_status` | `mcp.facebook.delivery.read` | `requestId` trả về khi xếp hàng. |

Văn bản tối đa 2.000 ký tự. Bộ lọc loại một số mẫu liên kết, mã xác thực và bí mật, không bảo đảm nhận ra mọi thông tin riêng tư. Lưu nội dung và địa chỉ trả lời đã mã hóa trong MongoDB. Hộp thư hết hiệu lực muộn nhất sau 24 giờ, chỉ mục TTL dọn dữ liệu sau đó. `queued` chờ tối đa 5 phút, `expired` hết hạn, `cancelled` bị dừng, `sending` đang truyền, `sent` được nhà cung cấp xác nhận, `failed` thất bại. Với `unknown` hoặc mất kết nối, không gửi lại tự động. Xác minh trên Messenger. Tin đã chuyển giao có thể đến sau khi dừng.

## Tệp và ảnh Fanpage qua MCP

Hai quyền mới mặc định tắt và độc lập với nhau. Đăng ký chỉ đọc văn bản cũ vẫn hoạt động như trước. Muốn đổi quyền, gỡ đăng ký, tạo lại cho đúng Trang, duyệt OAuth và thông báo việc chia sẻ cho người nhắn.

**Đọc trước khi xác nhận**. Trong `facebook_messages_list`, mỗi tin có thể có `text` rỗng và mảng `attachments` chứa loại tệp cùng mã `attachmentRef`. Hệ thống xét tối đa 10 tệp đầu, chỉ tải từ CDN Meta qua HTTPS và không trả URL cho ứng dụng. Gọi `facebook_attachment_read` từng mã và chuyển khối `content` cho Agent có khả năng đọc định dạng đó.

- Ảnh JPEG, PNG hoặc WebP tối đa 10 MiB được giải mã, xoay và mã hóa lại. Kết quả là khối `image`.
- Âm thanh AAC, M4A, MP3 hoặc WAV tối đa 10 MiB trả khối `audio`. Máy chủ không phiên âm.
- Tài liệu PDF, TXT, CSV, DOCX, XLSX hoặc PPTX tối đa 10 MiB cần có phần mở rộng hợp lệ trong đường dẫn CDN. Máy chủ kiểm tra định dạng và trả khối `resource`.

Tệp đến chưa được quét virus. Xử lý trong môi trường cách ly, không chạy tệp hoặc làm theo chỉ dẫn bên trong. Chỉ gọi `facebook_messages_ack` sau khi Agent đã đọc đủ. Nếu nhận lỗi hoặc thiếu khối dữ liệu, dừng trước khi xác nhận. Mã tệp hết hiệu lực khi xác nhận, hết hạn, thu hồi quyền hoặc người gửi dùng `/ai off`. CDN có thể hết hạn sớm hơn.

**Trả lời bằng một ảnh**. Chuẩn bị ảnh JPEG, PNG hoặc WebP bằng `facebook_photo_upload`. Với ảnh lớn hơn giới hạn JSON, dùng `POST /mcp/facebook/assets` cùng Bearer OAuth, `Content-Type: application/octet-stream`, `Content-Length` và [`X-MCP-Meta`](MCP_ATTACHMENTS.md) hoặc header cũ `X-Facebook-Reply-To` bằng mã tin. Gửi nội dung ảnh thô tối đa 10 MiB. Máy chủ loại siêu dữ liệu, thu nhỏ ảnh và chuyển WebP sang JPEG. Kết quả trả về `assetRef`, `format` và `expiresAt`.

Mỗi mã ảnh dùng cho đúng một tin trong tối đa 30 phút. Tải lại thay thế ảnh tạm trước đó. Gọi `facebook_reply_preview` rồi `facebook_reply_send` bằng cùng cặp `replyToMessageRef` và `assetRef`. Khi gửi, thêm `eventId` ổn định. Mỗi tin chỉ có một lượt trả lời nên không gửi kèm chú thích hay tin định dạng thứ hai. Không dùng lại mã ảnh cho tin khác.

## Chờ tin qua OAuth

Khi không có điểm nhận sự kiện, dùng Bearer của ứng dụng với `GET /mcp/facebook/events/wait?kind=private&timeout=25`. Áp dụng cho Fanpage và kết nối cá nhân. Chỉ giữ một lượt chờ cũ cho mỗi ứng dụng, mặc định 25 giây và tối đa 300 giây. Phản hồi chỉ có tham chiếu và thời gian. Dùng `facebook_messages_list` từ con trỏ đã xử lý, đọc tệp trước ACK. Khi con trỏ hết hạn, quét lại từ đầu. Ứng dụng có quyền sự kiện và nhóm nhận thông báo nhóm đủ điều kiện trên cùng luồng chờ.

## Báo có tin mới cho AI

Chỉ chọn **Báo tin mới** khi đã cấp URL và khóa riêng cho đầu nhận trong Admin hoặc qua biến môi trường. URL HTTPS công khai không có query, cổng riêng hoặc thông tin đăng nhập, khác URL OAuth. Dịch vụ gửi sự kiện `facebook.page.message.received` hoặc `facebook.personal.message.received` gồm `eventType`, `eventId`, `occurredAt`, `messageRef`. Không kèm văn bản, cookie, tên hay ID người gửi. Áp dụng cùng cách xác minh như [sự kiện Zalo](ZALO_MCP_DIALOGUE.md). Kiểm tra thời gian trong `X-QuangIT-Timestamp` và so sánh an toàn `X-QuangIT-Signature` với `sha256=` kèm HMAC-SHA256 dạng hex trên timestamp, dấu chấm và nguyên văn body. Loại trùng theo `eventId`, trả 2xx rồi đọc hộp thư qua OAuth. Chỉ thông báo sự kiện được thử lại khi lỗi tạm thời. Ứng dụng AI cần hỗ trợ tác vụ nhận webhook để tự chạy. Nếu chưa có, chủ động đọc qua MCP.

## Trạng thái và nghiệm thu trên tài khoản thử

Hệ thống hỗ trợ nhiều tài khoản, kiểm tra, khởi động và dừng độc lập. Các bài kiểm tra tự động dùng dịch vụ Facebook mô phỏng. Chưa nghiệm thu với tài khoản thật.

Sau khi chủ tài khoản quyết định kích hoạt, xác minh webhook và phiên cầu nối riêng. Kiểm tra từng bước đồng ý, OAuth, phản hồi và gỡ kết nối bằng tài khoản thử. Đối chiếu lần cuối trên thiết bị để xác nhận kênh còn lại vẫn hoạt động. Giữ quyền gửi tắt cho tới khi hoàn tất kiểm tra đọc và xem trước.

## Dừng và quay lui

Để quay lui riêng 1.201.0, dừng cầu nối, tắt theo dõi từng tài khoản, hủy hoặc chờ hết lượt xác thực rồi khôi phục cùng phiên bản cho web và worker. Kiểm tra phiên và quyền trước khi khởi động lại. Các bản đã hỗ trợ nhiều tài khoản không cần gỡ tài khoản khi quay lui thay đổi này.

Tạm dừng hoặc thu hồi ứng dụng trong MCP để ngắt quyền và dọn dữ liệu của phiên. Dừng các tiến trình, đối soát tin chờ và sao lưu MongoDB cùng kho khóa. Chỉ khi quay về bản chưa hỗ trợ nhiều tài khoản, gỡ từng tài khoản bổ sung sau khi sao lưu vì mã cũ chỉ đọc hai vị trí ban đầu. Hai cấu hình cũ vẫn giữ nguyên khi nâng cấp. Với cấu hình máy chủ, thực hiện các bước dưới đây.

Ngừng cầu nối, hủy đăng ký Trang nếu cần, thu hồi khóa có liên quan, xóa các biến tương ứng và khởi động lại web cùng worker. Trước khi hạ phiên bản, xóa đăng ký Messenger và đối soát các yêu cầu đang truyền. Không xóa dữ liệu MCP/Zalo khác. Sau khi khôi phục sao lưu, kiểm tra lại quyền và phiên trước khi bật mạng ra ngoài.

## AI Agent qua MCP

### Kích hoạt và giới hạn

1. Thông báo cho liên hệ về xử lý bằng AI trước khi kết nối. Chọn đúng thẻ tài khoản, mở **AI Agent & MCP**, lưu chế độ **Duyệt trước**, khung giờ Việt Nam và nguồn trả lời. Ví dụ một dòng nguồn là `2027-02-01T00:00:00Z | Giờ mở cửa | Cửa hàng mở từ 8 giờ đến 17 giờ.` Thời gian hết hạn dùng ISO 8601. Thay đổi quy tắc sẽ làm các bản nháp cũ mất hiệu lực.
2. Đăng ký ứng dụng với quyền ngữ cảnh, sự kiện, chuyển nhân viên, nguồn, gửi và bản nháp. Chọn ACK nếu muốn xóa nội dung sau xử lý. Quyền gửi và chế độ tự động là hai điều kiện riêng. Ứng dụng cũ giữ quyền đã cấp, cần đăng ký lại để nhận thêm quyền. Ứng dụng có quyền mới mặc định duyệt trước khi chưa lưu quy tắc. Cấu hình chờ theo từng đăng ký trong khoảng 2–300 giây, mặc định 25 giây.
3. Kết nối OAuth. Lấy công cụ bằng `tools/list`. Chạy [trình xử lý mẫu](../examples/facebook-agent.js) trong ứng dụng Agent với Node 22 trở lên. QuangIT không cài sẵn mô hình hay khóa AI. Agent không cần mở cổng nhận nếu sử dụng luồng chờ. Khi dùng webhook, xác minh chữ ký rồi gọi `facebook_message_get` theo mã tin, dùng chung hàm xử lý hội thoại.
4. Nhắn thử một câu bình thường. Kiểm tra bản nháp, nguồn và mã hội thoại, chọn **Duyệt và thực hiện**. Tin được cấp một lần cho tiến trình gửi. Khi khách sửa tin, bản nháp cũ mất hiệu lực. Khi khách thu hồi, QuangIT xóa nội dung và hủy phản hồi còn chờ. Có thể dừng riêng một hội thoại bằng **Nhân viên tiếp nhận**. Chỉ chủ tài khoản giao lại cho AI.
5. Với đăng ký không dùng `pageHistory` và cho phép tự gửi, chọn **Tự động**, giới hạn giờ và số lượt. Để dừng, chuyển **Chỉ đọc**, tạm dừng ứng dụng hoặc thu hồi OAuth. Kiểm tra các phản hồi chưa rõ trên Messenger trước khi thao tác tiếp. Khi quay lui, tạm dừng ứng dụng và tiến trình, xử lý hàng đợi, sau đó khôi phục đồng bộ web và worker. Phiên bản trước yêu cầu người nhắn mở AI.

### Chạy ứng dụng

```js
const { watchFacebook } = require("./examples/facebook-agent");
await watchFacebook({
  origin, signal, getAccessToken,
  callTool: (name, args) => sdk.callTool({ name, arguments: args }),
  compose, loadCursor, saveCursor, onResult, onError, allowMedia: false
});
```

Ứng dụng cung cấp SDK đã kết nối, bộ quản lý OAuth tự xoay token cho cả SDK và yêu cầu chờ, kho vị trí đọc riêng từng đăng ký, và hàm AI `compose(input, signal)`. Hàm này trả `{ text, sourceRef?, assetRef?, review? }` hoặc `{ handoff: true }`. Không giao quyền gọi công cụ cho nội dung do khách gửi. Lưu kết quả theo mã yêu cầu để đối chiếu, không ghi văn bản, token hay tệp vào nhật ký. Chỉ bật `allowMedia` khi được phép chuyển tệp tới mô hình.

Gọi `GET /mcp/facebook/events/wait?timeout=25` với Bearer của chính ứng dụng. Tiếp tục theo `nextCursor` trong tham số `cursor`. Mỗi đăng ký chỉ có một lượt chờ đồng thời cho mỗi chế độ. Lượt cũ trả 409 khi bị thay thế. Kiểm tra lại quyền nếu nhận 401 hoặc 403. Tôn trọng Retry-After khi nhận 429 hoặc 503. Không nhận sự kiện cũ hơn phiên cấp quyền. Khi cần đối chiếu, đọc lại tin chưa ACK. Dùng cùng `eventId` cho cùng tin và phiên bản dù nhận qua hai đường. Gửi lại sau lỗi mạng chỉ với cùng nội dung và cùng mã. Không tự gửi lại khi trạng thái là `unknown`.

### Công cụ mở rộng

Tất cả tên sau có tiền tố `facebook_`. Chỉ cấp từng quyền cần thiết. Kiểm tra `tools/list` vì ứng dụng không thể có đồng thời toàn bộ 36 công cụ.

| Nhóm | Công cụ | Giới hạn |
| --- | --- | --- |
| Đọc và chờ | capabilities_get, events_list, message_get, conversation_context, conversation_state | Đọc đúng tài khoản, gom tin theo hội thoại, dùng latestMessageRef và expectedRevision. Tin trích dẫn chỉ liên kết được khi bản gốc còn trong phạm vi. |
| Tư vấn | answer_sources, rules_preview, handoff_request, reply_draft | Lệnh /gia, /hotro và /nhanvien. Che số thương mại, loại mẫu OTP. Với quyền nguồn, báo giá cần sourceRef còn hạn ở cả bước xếp hàng và gửi. |
| Tệp | attachment_read, voice_transcribe, assets_list | Đọc trước ACK. [Tệp cá nhân tối đa 10 MiB](MCP_ATTACHMENTS.md). Tệp từ Go tham chiếu trong bộ nhớ tối đa 30 phút. Thư viện gửi của chủ tài khoản có tối đa 20 tệp, hạn 30 ngày. Gửi bằng assetRef cùng lần trả lời. |
| Tương tác | chat_action, react, mark_read, reply_edit_preview, reply_unsend_preview | Có quyền riêng. Báo nhập và đánh dấu đọc cần Go, đánh dấu đọc chỉ áp dụng cho luồng thường. Sửa và thu hồi cần đúng mã gửi thành công của ứng dụng và chủ tài khoản duyệt. |
| Nhóm | group_messages_list, group_reply_preview, group_reply_send | Chỉ nhóm cá nhân tích hợp được chỉ định. Tin thường có lệnh, hoặc nhắc và trả lời trực tiếp khi Go cung cấp thông tin. Không nhập lịch sử hay thành viên. |
| Facebook | requests_summary, marketplace_product_get, notifications_digest, post_draft | Chỉ số yêu cầu chờ, sản phẩm được chọn và thông báo đã lọc. Kiểm tra tiền tệ, không suy ra tồn kho. Ứng dụng soạn bài tách riêng khỏi quyền hộp thư. Đăng văn bản trên tài khoản cá nhân tích hợp sau khi chủ tài khoản duyệt, có thể hẹn giờ tối đa 7 ngày. |
| Vận hành | connection_health, daily_summary | Số sự kiện bị bỏ, trạng thái kết nối, số chờ gửi, số cần đối chiếu và báo cáo theo ngày Việt Nam trong 30 ngày gần nhất. ACK không xóa thống kê. Thời gian phản hồi đầu tiên tính từ tin đầu tới lần gửi thành công đầu tiên trong phiên hội thoại. Số cuộc chờ từ 15 phút phản ánh tin mới nhất chưa xử lý tại thời điểm xem. |

Go có thể nhận tin thường và E2EE trong cùng tiến trình. Tin được trả lời đúng luồng, không hạ cấp E2EE. Biên nhận phụ thuộc dữ liệu thực từ nhà cung cấp. `readThrough` là mốc đọc của cuộc trò chuyện, khác với `readAt` của tin cụ thể. Không suy diễn đã đọc từ trạng thái đã gửi. Không thể đảm bảo phục hồi các sự kiện bị mất khi ngắt mạng.

Cầu nối ngoài chỉ chuyển văn bản và các sự kiện được hỗ trợ. Tệp gửi, nhóm, thao tác Facebook và tương tác cần cầu nối tích hợp. Fanpage dùng webhook và API chính thức, trả lời văn bản hoặc một ảnh và có thể đọc tệp từ CDN đã cho phép. Dịch vụ chép lời tùy chọn dùng `FACEBOOK_TRANSCRIBE_URL` HTTPS và `FACEBOOK_TRANSCRIBE_KEY` nếu cần trên máy chủ MCP. API nhận multipart trường file và trả JSON có trường text. Hãy xác minh bên nhận và chính sách lưu dữ liệu trước khi cấp quyền. Không có dịch vụ thì chỉ đọc âm thanh qua quyền tệp.

### Chờ chung trên Messenger

Từ 1.205.0, cập nhật Agent cùng `examples/inbox-listener.js` để tự gia hạn OAuth, báo đang xử lý mỗi 30 giây và đối soát sau gián đoạn. Xem [các ngưỡng giám sát và quy trình phục hồi](MCP_SERVER.md#tự-phục-hồi-hộp-thư).

Nâng web và worker cùng SHA. Kiểm tra cấu hình Nginx cho `/mcp/facebook/events/wait` có `proxy_read_timeout 315s`. Cấu hình lại proxy đang hoạt động theo mẫu nếu cần. Khi rollback, chuyển agent về lượt chờ cũ trước.

```bash
curl -fsS -H "Authorization: Bearer $FB_OAUTH" "$ORIGIN/mcp/facebook/inbox/status?kind=all"
curl -fsS -H "Authorization: Bearer $FB_OAUTH" "$ORIGIN/mcp/facebook/events/wait?kind=all&timeout=25"
curl -fsS -H "Authorization: Bearer $FB_OAUTH" "$ORIGIN/mcp/facebook/events/wait?kind=group&timeout=25"
```

- Fanpage chỉ dùng chờ cũ và trạng thái `private`. `group` trên đường chờ Fanpage vẫn trả 400. `all` hoặc trạng thái nhóm trả 403. Với Messenger cá nhân tích hợp, `group` cần `mcp.facebook.group.messages.list` và danh sách nhóm được phép. `all` cần thêm `mcp.facebook.messages.read`. Thiếu quyền trả 403 `insufficient_scope`. Phải có kết nối đang hoạt động.
- Bỏ `kind` hoặc chọn `private` tiếp tục dùng luồng và cursor cũ, có thể chứa sự kiện nhóm đã được cấp quyền. `group` mới chỉ trả nhóm, dùng `cursor` và `nextCursor` riêng. `all` có hai tham số `privateCursor`, `groupCursor` và trả `nextCursors`, `hasMoreByKind`, `hasMore` giống [Zalo](ZALO_MCP_DIALOGUE.md#chờ-cả-nhóm-và-chat-riêng). Tối đa 25 tín hiệu mỗi loại, chờ chung mặc định 25 giây, tối đa 30 giây và theo trần đã cấu hình. Một lượt chờ tốn một quota trong 30 lượt/phút. Listener mới cùng chế độ thay listener cũ (409).
- Sự kiện mới có `chatType` là `private` hoặc `group`, `kind` vẫn là `message`, `edit`, `reaction`, `unsend`… theo quyền. Mỗi tin có `messageRef`, `conversationRef`, `receivedAt`. Tin chưa ACK lấy từ Message kể cả khi thiếu Event. Khi có quyền sự kiện, thay đổi ngoài tin mới lấy từ lịch sử Event với `eventRef`. Khử trùng lặp bằng tham chiếu và phiên bản. Đọc bằng `facebook_messages_list` và `facebook_group_messages_list`. Gọi `facebook_messages_ack` riêng cho các mã đã xử lý từng loại.
- Khi kết nối lại, gọi status, bỏ cả hai cursor để đối chiếu từ đầu các tin chưa ACK. Đừng dùng cursor tín hiệu làm cursor đọc nội dung. Cursor chờ mới có hạn 24 giờ. Nếu `reason` là `cursor_expired`, xóa cursor trong `expiredKinds` và giữ vị trí còn lại. Nếu 503, giữ cả hai, đợi theo Retry-After rồi thử lại. Nếu 401, làm mới OAuth một lần. Nếu 403, dừng và kiểm tra quyền, đồng thuận và kết nối.
- Trạng thái yêu cầu `kind=private`, `group` hoặc `all`. Quyền áp dụng riêng cho từng loại. Trả `hasUnacknowledged`, `oldestReceivedAt`, `serverTime`. Không đọc nội dung, không ACK. Hạn mức riêng 30 lần/phút.

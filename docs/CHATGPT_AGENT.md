# QuangIT ChatGPT Agent · 1.211.0

Dành cho chủ bản cài nguồn mở tự vận hành trên máy chủ của mình. Trong **Admin → Hệ thống nâng cao → API & kết nối → MCP Server → ChatGPT Agent**, đăng nhập bằng tài khoản của chính mình và kiểm tra quyền được OpenAI cấp. Không dùng tài khoản này để chia sẻ gói thuê bao với người khác. Không cần nhập khóa API. Máy chủ không tự chuyển sang nhà cung cấp tính phí khác.

## P0 · Đăng nhập, cấp quyền và ngắt kết nối

1. Cập nhật web và worker cùng phiên bản, kiểm tra SHA chạy, health và readiness. Cấu hình đúng địa chỉ HTTPS công khai của bản cài và khóa mã hóa hiện có. Máy chủ cần kết nối ra ngoài qua HTTPS đến auth.openai.com và api.openai.com. Giữ nguyên kiểm tra TLS. Chỉ quản trị viên có quyền MCP, hệ thống và bí mật, phiên xác thực gần đây và thiết bị được tin cậy mới được cấu hình. Bật MCP Server và thao tác nâng cao khi đã xem các quyền liên quan.
2. Mở trang quản trị trên **máy chạy trình duyệt**. Tải `chatgpt-login.cjs` trong mục tài khoản. Đối chiếu địa chỉ bản cài và mã với `scripts/chatgpt-login.cjs`. Chạy `node chatgpt-login.cjs` bằng Node.js 22. Tiện ích chỉ lắng nghe ở 127.0.0.1 cổng 1455 tối đa 5 phút, nhận một lần rồi tự đóng. Nếu đang dùng điện thoại, thực hiện lần đăng nhập này trên máy tính. Không mở cổng 1455 của VPS ra Internet.
3. Trong cùng trình duyệt và phiên Admin, chọn **Continue with ChatGPT**. Xác nhận bản cài của mình, kiểm tra tên ứng dụng, tài khoản và workspace trong trang OpenAI. Khi trình duyệt trả về, tiện ích chuyển mã tạm và trạng thái về đúng gốc HTTPS qua phần fragment. Trang xóa fragment trước khi đổi mã qua POST. Không gửi URL trả về, token hay cookie qua tin nhắn. Không bật ghi nội dung HTTP hoặc ảnh phiên trên trang này.
4. Máy chủ đối chiếu phiên, state, PKCE S256, nonce, chữ ký, issuer, audience và danh tính. Mỗi đăng ký mới lấy client ID riêng. Lần sau chọn **Đăng nhập lại** ở đúng dòng để dùng lại ID đó. Mỗi chủ cài đặt có mã host bền vững trong kho mã hóa. Đổi tài khoản sẽ dừng lịch và yêu cầu chọn lại cấu hình. Tối đa 5 đăng ký, đăng xuất giữ định danh để cấp lại đúng tài khoản.
5. Chỉ khi có quyền sử dụng trực tiếp mới tải danh sách mô hình. Chọn một mô hình đang hiển thị, nguồn đọc cần thiết và hạn mức rồi lưu. Gói Plus có thể cần được cấp quyền riêng. Nếu bị từ chối hoặc không có mô hình, kiểm tra quyền và workspace rồi đăng nhập lại. Cấu hình mặc định tắt xử lý nền, chỉ đọc. Thử xem dữ liệu tại chỗ trước khi gửi yêu cầu.
6. Để thu hồi, dừng Agent, ngắt từng đăng ký MCP và đăng xuất từng tài khoản. Đăng xuất xóa thông tin truy cập cục bộ trước khi thử thu hồi phía OpenAI. Nếu chưa có xác nhận, kiểm tra và ngắt ở phần quản lý ứng dụng, quyền sử dụng của ChatGPT.

Tham khảo [đăng nhập](https://developers.openai.com/siwc/token-sharing-open-source/sign-in), [tài khoản](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions) và [VM tự lưu trữ](https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms). QuangIT chuyển kết quả callback qua trình duyệt cùng phiên. Mã xác thực chỉ dùng một lần. VPS giữ verifier và tự quản lý việc đổi, gia hạn token. Đây là kết nối đi từ bản cài của chủ tài khoản. Việc thêm MCP vào một ứng dụng bên ngoài là quy trình OAuth riêng.

## P1 · Hỏi về vận hành

Chọn tối đa 20 nguồn trong 37 nguồn dữ liệu được phép. Ví dụ, chọn sức khỏe, phiên bản, CI và triển khai rồi hỏi “Bản đang chạy có khớp với bản vừa triển khai không?”. **Xem dữ liệu** chỉ đọc tại chỗ. **Hỏi ChatGPT** gửi câu hỏi, dữ liệu đã thu gọn và ghi chú riêng liên quan. Mỗi lượt lấy lại quan sát. Nguồn thiếu được đánh dấu, kết quả đã gộp mã nguồn, CI và trạng thái chạy cần được đối chiếu riêng. Không gửi log thô, cookie hoặc lệnh shell. Agent dùng Responses dạng luồng với store=false và chỉ nhận kết quả hoàn tất.

Để đề nghị thay đổi, tạo ứng dụng riêng gắn với đúng hành động và tham số đã kiểm tra trong [MCP Server](MCP_SERVER.md). Dùng mẫu chuyển hướng nội bộ của Agent, cấp quyền trong tab Agent và chọn đề nghị ở chế độ có duyệt. Xem xét và quyết định trong luồng phê duyệt MCP hiện có. Đầu ra mô hình không được thực thi.

## P2 · Zalo, Telegram và Messenger

- Chọn một bot, nhóm hoặc tài khoản thử nghiệm đã có đồng ý đọc tin. Đăng ký riêng từng kênh ở mục Ứng dụng. Chọn **Dùng cho ChatGPT Agent** để đặt địa chỉ chuyển hướng nội bộ. Đọc lại quyền, nơi nhận và thời hạn trước khi cấp trong tab Agent. Dùng đăng ký riêng cho NotifyVN. Không dùng lại token của Muse.
- Thử thủ công một lượt **chỉ đọc**. Ở chế độ nháp, tin đủ điều kiện được xử lý lần lượt. Với tin nhạy cảm, đã khôi phục, bị che hoặc thiếu bằng chứng, kiểm tra mục chuyển người. Khi bật xử lý tệp, chỉ đọc nội dung qua công cụ của kênh, tối đa 3 tệp. Ảnh, PDF, văn bản và bản chép lời còn phụ thuộc vào quyền kênh, dịch vụ chép lời và mô hình. Dịch vụ chép lời độc lập có thể có phí theo cấu hình kênh. Tệp không đọc được được chuyển xử lý thủ công.
- Xem kỹ câu hỏi, câu trả lời, kênh và đích. Duyệt gửi chữ hoặc chọn một tài sản từ danh sách được cấp quyền. Kênh có thể yêu cầu duyệt tiếp. Tin do AI soạn hoặc do Muse trả về luôn cần người duyệt. Chỉ bật tự động sau khi thử mẫu FAQ đã duyệt, đúng đăng ký và khớp toàn bộ câu hỏi sau chuẩn hóa. Không dùng FAQ cho thanh toán, thông tin riêng hoặc hành động thay đổi dữ liệu.
- Hệ thống lưu mã giữ chỗ trước khi gửi. Không thử lại lệnh gửi khi chưa rõ kết quả. Kiểm tra biên nhận gốc trong kênh khi thấy trạng thái chờ, không rõ hoặc nháp Messenger cần duyệt riêng. ACK cần quyền của kênh và xác nhận đã gửi. Trạng thái sent chỉ chứng minh bên cung cấp đã nhận yêu cầu. Để tránh trả lời kép, chỉ dùng một ứng dụng có quyền gửi trên một đích.

## P3 · MCP Apps

Thêm `chatgpt_status` vào gói đọc mới và cấp OAuth cho ứng dụng tương thích MCP Apps. Bảng trạng thái báo bật/tắt, tình trạng, tổng số việc, số chờ, số đã gửi chưa ACK và cảnh báo khi đạt 80% hạn mức cục bộ hoặc chạm giới hạn gói. Dữ liệu hiển thị trong khung cô lập, không có danh tính tài khoản hay nội dung khách hàng. Có thể chọn thêm các bảng tài nguyên, tác vụ, sự cố, cơ sở dữ liệu, đánh giá phát hành hoặc đơn hàng. Ứng dụng chỉ hỗ trợ văn bản vẫn nhận dữ liệu có cấu trúc.

## P4 · Theo dõi nền

Lưu cấu hình rồi bật chạy nền riêng. Lịch báo cáo theo giờ Việt Nam. Chế độ giám sát so sánh dấu hiệu lỗi và trạng thái triển khai mỗi 5 phút. Chỉ gọi mô hình khi đến giờ hoặc phát hiện thay đổi. Màn hình giữ báo cáo hoàn tất gần nhất trong 24 giờ. Có thể cấp riêng NotifyVN để báo số lượng việc, không đính kèm nội dung riêng. Hộp thư quét luân phiên từng nguồn, tối đa một việc mới mỗi lượt. Chu kỳ tối thiểu 30 giây, có thể dài hơn khi mạng chậm hoặc có nhiều nguồn. Không cần mở trình duyệt liên tục. Thiết bị phê duyệt của Agent phải còn tin cậy dù từng quyền MCP có thể được cấp độc lập.

## P5 · Bộ nhớ

Chủ tài khoản chọn ghi, sửa và xóa tối đa 24 ghi chú, thời hạn 1–365 ngày. Ghi chú riêng dùng cho báo cáo và tìm kiếm. Ghi chú theo đăng ký chỉ dành cho hộp thư đó. Ghi chú dùng chung được đọc bởi Agent phối hợp đã cấp quyền. Tìm bằng mô hình chỉ dùng tối đa 8 ghi chú riêng sau bước xếp hạng từ khóa tại chỗ. Không tự học từ tin nhắn, không ghi bí mật. Khi hết hạn, bản ghi bị loại khỏi lần đọc tiếp theo và được dọn khi lưu.

## P6 · Phối hợp Muse hoặc Agent tương thích

Tạo một ứng dụng riêng với quyền `chatgpt_exchange` và callback của Muse. Cấp OAuth cho đúng ứng dụng, chọn nó trong phần phối hợp, bật chuyển việc, lưu và bật chạy nền. Cấp quyền riêng cho mỗi bên. Một đối tác được chỉ định tại một thời điểm.

| Lệnh trên chatgpt_exchange | Kết quả |
| --- | --- |
| `{"action":"list"}` | Danh sách việc đã chuyển và ghi chú dùng chung |
| `{"action":"claim","key":"…"}` | Nhận nội dung việc trong 5 phút |
| `{"action":"return","key":"…","text":"…"}` | Trả nháp về cho người duyệt |

Khi chạm hạn mức và đã cho phép chuyển việc, Agent ngừng gọi mô hình và tiếp tục phân việc văn bản phù hợp. Tin nhạy cảm hoặc có tệp cần người xử lý. Phía Muse cần triển khai các lệnh trên. Nếu chưa có bằng chứng nhận việc, kiểm tra trên Admin. Có thể lấy lại việc thủ công.

## P7 · Giới hạn, kiểm tra và quay lui

- Hạn mức riêng mặc định 20 lượt/ngày và 300 lượt/tháng theo giờ Việt Nam. Tính lượt trước khi gọi, kể cả kết nối lỗi. Thống kê token chỉ gồm số liệu OpenAI trả về. Xem hạn mức thật trong ChatGPT. Khi nhà cung cấp báo giới hạn, kiểm tra gói trước khi bật lại. Không tự dùng tài khoản khác.
- Audit chỉ chứa quyết định, loại thao tác và tham chiếu. Lịch sử hiển thị tối đa 36 dòng trong 7 ngày, tối đa 40 việc, thời hạn việc tối đa 24 giờ. Khi có ACK thành công, xóa nội dung cục bộ khỏi việc. Bản sao MongoDB xuất qua tính năng sao lưu của ứng dụng loại kho `mcpchatgpts`. Giữ khóa mã hóa an toàn. Khi chuyển bản cài, thực hiện cấp lại quyền và tạo lại cấu hình nếu kho này không còn.
- **Dừng ngay** vô hiệu hóa lượt nền và các lần ghi chưa hoàn tất. Lệnh đã được bên cung cấp nhận phải được đối soát ở kênh gốc. Khi có sự cố chung, dùng dừng khẩn cấp MCP, kiểm tra hàng chờ và thu hồi các ủy quyền. Để hạ phiên bản, ngắt các kết nối, đăng xuất, thu hồi các đăng ký mới rồi khôi phục ảnh web và worker đã xác nhận trước đó.
- Nghiệm thu trên kênh thử nghiệm với tài khoản thật cần có sự đồng ý của chủ tài khoản. Thử đăng nhập, gia hạn, hỏi phiên bản, lịch, giới hạn, hai lượt quét cùng tin, mất kết nối sau gửi, ACK, chuyển và nhận việc, dừng, thu hồi. Đối chiếu SHA chạy với SHA phát hành. Không coi mô phỏng hay CI là bằng chứng đăng nhập hoặc giao tin thật.

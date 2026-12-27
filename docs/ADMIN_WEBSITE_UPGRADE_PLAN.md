# Kế hoạch nâng cấp Admin Dashboard → Website

## Sử dụng các chức năng từ 1.139.0

### Thiết lập và cấu hình

Từ 1.166.0, xem [Hệ thống → Cấu hình](ADMIN_GROUPED_NAVIGATION.md) để quản lý múi giờ và định dạng, ngôn ngữ, bảng dữ liệu, SMTP và cấu hình theo khóa.

- Hai quản trị viên có thể sửa đồng thời các nhóm khác nhau như Cơ bản, Thông báo khách, Đăng nhập hoặc SMTP. Múi giờ và định dạng dùng chung phiên bản với Cơ bản. Nếu có xung đột trong cùng nhóm, chép lại nội dung đang sửa và tải lại trước khi lưu. Các tích hợp cũ không gửi `websiteRevision` giữ hành vi trước đây.
- Mở **Lịch sử thay đổi** trong **Cơ bản**, **Múi giờ và định dạng** hoặc **Thông báo khách** rồi tải danh sách. Hệ thống lấy tối đa 20 lần thay đổi gần nhất trong 90 ngày. Chọn một lần, xem giá trị trước đó và đưa các trường đã thay đổi vào biểu mẫu. Xem lại rồi lưu. Thông tin đăng nhập, mật khẩu SMTP, tệp và mã tùy chỉnh nằm ngoài lịch sử này.
- Trong Cấu hình theo khóa, xem nhóm và cảnh báo tác động trước khi áp dụng. Có thể bỏ cả nhóm khỏi bản đang sửa. Chọn hai lần thay đổi trong lịch sử để so sánh giá trị sau mỗi lần. Một khóa vắng mặt có nghĩa là lần đó không ghi nhận thay đổi khóa này. Bí mật vẫn được che.

### Thông báo

Chọn người nhận hoặc vai trò. Hẹn trong vòng 30 ngày theo múi giờ trên máy đang dùng. Để trống thời gian để xếp hàng ngay. Người gửi cần quyền gửi thông báo và đọc người dùng. Gửi theo vai trò cần thêm quyền sửa người dùng và bước xác thực gần đây. Một nhóm có tối đa 5.000 tài khoản hoạt động. Khi thành viên thay đổi trong lúc xác nhận, kiểm tra lại số lượng và xác nhận lần nữa.

Trong lịch sử của mình, tải 20 lượt gần nhất. Có thể hủy khi còn chờ. Từng lô 25 người kiểm tra lại quyền người gửi, trạng thái và vai trò người nhận. Bộ đếm đã xử lý gồm cả lượt bỏ qua. Hoàn tất xử lý không bảo đảm người dùng đã đọc hoặc nhà cung cấp đã chuyển thư. Lịch đã kết thúc được giữ 90 ngày. Khi mất kết nối, thử lại ngay trên biểu mẫu còn nguyên để dùng cùng mã yêu cầu. Nếu đã tải lại trang, kiểm tra lịch sử trước khi gửi mới.

### Dịch thuật và SEO

- Xuất Excel ở ngôn ngữ đang chọn. Giữ nguyên tiêu đề và bốn cột đầu, sửa cột `translation`. Nhập tệp XLSX tối đa 2.800.000 byte. Công thức, khóa trùng, sai ngôn ngữ và sai phiên bản đều bị từ chối. Kiểm tra biến, mục giống văn bản nguồn và lưu khi đã rà xong. Dịch hàng loạt dùng bộ dịch đã cấu hình, lấy tối đa 500 mục còn trống khớp từ tìm kiếm.
- Trong kiểm tra SEO, xem điểm trang và chạy kiểm tra tối đa 12 liên kết nội bộ trên mỗi trang công khai đã cấu hình. Bỏ qua liên kết có tham số và đường dẫn quản trị. Chuyển hướng hoặc lỗi kết nối cần xác minh thêm. Thứ hạng là vị trí trung bình của 25 truy vấn hàng đầu trên Search Console, so với kỳ liền trước cùng độ dài. Thiếu số liệu kỳ trước không có nghĩa là tụt hạng.

### Studio, lỗi HTTP và PWA/TWA

- Với vùng HTML cho phép sửa, chọn mẫu để thêm vào cuối bản nháp. Kéo khối trên bản xem trước hoặc dùng nút di chuyển. Tìm lại phiên bản bằng số, người sửa hoặc ghi chú. Giữ quy trình xem thử và xuất bản riêng.
- Trình sửa trang lỗi có mẫu theo ngôn ngữ đang sửa ở chế độ an toàn. Với quyền đọc thống kê, tải số lượt lỗi HTTP trong 24 giờ gần nhất. Cảnh báo khi có ít nhất 10 lượt cùng mã trong 5 phút và gấp ít nhất ba lần trung bình 6 khoảng trước. Tín hiệu trực tiếp theo từng tiến trình, báo cáo đọc toàn bộ bản ghi hợp lệ. Chỉ tính các lượt được phép ghi nhận tại ứng dụng. Lỗi do proxy trả trực tiếp có thể không xuất hiện.
- Chẩn đoán cài đặt kiểm tra ngữ cảnh an toàn, manifest, service worker, kích thước biểu tượng và bộ nhớ đệm. Làm mới ngoại tuyến chỉ cập nhật trang dự phòng trên thiết bị này. Thống kê 30 ngày dùng sự kiện `appinstalled` khi được đồng ý. Mỗi sự kiện có mã ngẫu nhiên, hết hạn sau 35 ngày. Đây là số lượt trình duyệt báo về, không bao gồm mọi lượt cài Android hay TWA.

### Khi triển khai

Triển khai ứng dụng và tiến trình xử lý hàng đợi cùng phiên bản. Giữ MongoDB replica set, các chỉ mục duy nhất và TTL. Xác minh hàng đợi nhận loại việc `website.notify`. Trước khi quay lui, đối soát các lịch đang chờ và các lô đang chạy để tránh gửi lại. Không cần thay Compose hay cấp thêm bí mật. Theo dõi `server.bootstrap_completed`, readiness, SHA và kiểm tra công khai sau chuyển phiên bản.

## Kế hoạch ban đầu

**Đề xuất trên mã nguồn 1.135.0 · `cf0a4377`**

**Phạm vi phát hành 1.137.0** gồm 8 trang quản trị được triển khai chung trong một PR. Các phần “Hiện tại” và ước lượng bên dưới ghi nhận mốc trước khi triển khai.

## Cách kiểm tra sau nâng cấp

- Vào `/admin?tab=smtp` để kiểm tra riêng SMTP. Quay lại Website → Thiết lập website → Cơ bản và thay đổi quyền truy cập để đọc lại tác động. Dùng Hoàn tác để bỏ các thay đổi quyền truy cập chưa lưu.
- Kiểm tra thông báo qua tài khoản được phép tìm người dùng. Xác nhận trước khi gửi. Thử gửi, sửa và xuất bản trên dữ liệu thử.
- Với Cấu hình và SEO, xem lại sau khi hết hạn hoặc khi có nội dung mới. Với Ngôn ngữ, rà từng khóa xung đột trước khi lưu.
- Kiểm tra nháp và bản đã xuất bản trong Studio. Kiểm tra riêng tình trạng đồng bộ tĩnh từng mã HTTP. Ở PWA / TWA, chạy kiểm tra với dữ liệu đã lưu rồi xác nhận mở liên kết trên thiết bị thật.

## Nên bắt đầu ở đâu?

Ưu tiên **Thiết lập website** và **Gửi thông báo đến người dùng**. Khi mở Thiết lập, một lỗi tải SMTP có thể làm hỏng cả phần Chung. Khi gửi thông báo, người có quyền gửi vẫn có thể thiếu quyền tìm người nhận. Hai tình huống này kiểm tra được ngay bằng dữ liệu thử và có thể xử lý độc lập với Studio.

### Ba kết quả cần đạt trên cả nhóm Website

- Tìm tới đúng nơi làm việc từ ô tìm kiếm Admin hoặc liên kết đã lưu. Quay lại vẫn thấy đúng mục, bộ lọc và ngữ cảnh được phép xem.
- Trước khi xác nhận, biết rõ dữ liệu sẽ thay đổi, ai chịu ảnh hưởng và việc lưu có áp dụng ngay hay chỉ tạo nháp.
- Khi tải lỗi, mất quyền hoặc có người khác cùng sửa, giữ được nội dung đang nhập và biết bước tiếp theo.

## Lộ trình đề xuất

| Đợt | Phạm vi giao | Điều kiện hoàn thành | Ước lượng |
| --- | --- | --- | --- |
| 1 · Thiết lập và gửi tin | Điều hướng mục con, tách tải dữ liệu, bảo vệ nội dung đang nhập, tìm người nhận theo quyền | Lỗi SMTP không chặn Chung. Tìm được người ngoài 100 kết quả đầu. Hủy xác nhận không phát sinh thao tác ghi | 4–6 ngày công |
| 2 · Rà soát nội dung và cấu hình | Cấu hình, Ngôn ngữ, SEO | Đọc được thay đổi trước khi áp dụng, xử lý xung đột mà vẫn giữ bản đang sửa, nhận biết bản xem trước hết hạn | 5–7 ngày công |
| 3 · Xuất bản và kiểm tra | Giao diện, Trang lỗi HTTP, PWA / TWA | Phân biệt bản nháp, bản công khai và trạng thái đồng bộ. Đối chiếu được dữ liệu công khai mà không thay đổi cấu hình | 5–7 ngày công |

**Tổng sơ bộ 14–20 ngày công** cho một lập trình viên quen hệ thống, gồm kiểm thử liên quan từng đợt. Ước lượng giả định dùng lại Metronic, API và trình soạn thảo hiện có, chỉ bổ sung một số trường phản hồi. Thời gian chờ duyệt, kiểm tra thiết bị thật và xử lý phụ thuộc hạ tầng tính riêng. Hiệu chỉnh ước lượng sau khi đo đợt 1. Có thể phát hành từng trang độc lập.

## Bố cục chung

Giữ menu Website, thứ tự 8 tab và các đường dẫn `/admin?tab=…`. [Admin](../admin-assets/js/admin.js) khai báo 7 tab. [Điều hướng dùng chung](../admin-assets/js/admin-navigation.js) thêm PWA / TWA theo quyền. Không tạo thêm trang tổng quan hoặc ô tìm kiếm thứ hai.

| Vị trí | Máy tính | Điện thoại |
| --- | --- | --- |
| Đầu trang | Đường dẫn, tên trang, trạng thái có chữ và hành động chính theo quyền | Giữ tên và trạng thái. Menu chính dùng ngăn điều hướng hiện tại, tab đang chọn luôn trong vùng nhìn |
| Nội dung | Nhóm trường theo công việc. Với màn soạn thảo, đặt bản xem trước bên cạnh nội dung khi đủ rộng | Một cột. Chuyển giữa Soạn và Xem trước vẫn giữ nội dung, con trỏ và vị trí cuộn |
| Cuối vùng sửa | Hiện số thay đổi, Lưu hoặc Lưu nháp và Hủy khi phù hợp. Tách Xuất bản khỏi Lưu | Giữ thao tác chính dễ chạm, tránh che trường cuối hoặc bàn phím ảo. Mở phần so sánh toàn chiều rộng |

Mỗi màn hình cần ghi rõ lúc nào thay đổi có hiệu lực. Thiết lập trực tiếp ghi khi lưu. Cấu hình cần xem trước rồi áp dụng. Studio, SEO và trang lỗi dùng nháp, xem trước và xuất bản theo điều kiện riêng từng loại. Thông báo gửi một lần sau xác nhận. Trạng thái dài hạn ở cạnh đối tượng, kết quả thao tác dùng toast.

## Đợt 1 · Thiết lập và gửi tin

### 1. Thiết lập website · `site`

**Hiện tại.** [website.js](../admin-assets/js/admin/website.js) có 8 mục con theo quyền. Khi mở trang, mã gọi đồng thời dữ liệu Chung, mã giao diện, SMTP và mẫu email nếu được phép. Hai kết quả về mã và mẫu không được dùng để dựng nội dung. CSS, JS và Mẫu email dẫn sang Studio. Mỗi lần vào trang đều bắt đầu ở Chung.

**Đề xuất**

- Mở thẳng mục con từ tìm kiếm Admin, ví dụ `/admin?tab=site&siteTab=smtp`. Đây là tham số đề xuất. Mục không hợp lệ hoặc thiếu quyền quay về mục hợp lệ. Đường dẫn cũ vẫn mở Chung nếu có quyền.
- Chia Chung thành Nhận diện, Hiển thị và Truy cập. Giữ Lưu/Hủy riêng cho logo và favicon. Khi đổi bảo trì, đăng ký hoặc giới hạn phiên đăng nhập, hiện giá trị trước và sau cùng tác động trước khi lưu. Nếu bật bảo trì, giữ đường vào cho quản trị viên.
- Cài đặt bảng dữ liệu hiển thị giá trị thực dùng và nguồn kế thừa theo từng trường từ toàn hệ thống, khu vực hoặc bảng. Xem các phạm vi đã sửa trước khi lưu. Đặt lại chỉ ảnh hưởng phạm vi đang chọn.
- Đăng nhập và CAPTCHA nhóm theo nhà cung cấp, chỉ rõ trường còn thiếu, giữ quy tắc để trống để giữ bí mật. Thông báo cho khách cho thấy thay đổi có khiến người đã ẩn thấy lại hay không.
- Chỉ tải SMTP khi mở mục này, cho thử lại tại chỗ. Với “Lưu và gửi thử”, báo riêng khi lưu thành công nhưng gửi thất bại. Giữ lối tắt Mẫu email, CSS, JS, kiểm tra cả quyền ở đích Studio. Bỏ hai lượt đọc mã và mẫu khi mở Chung.

**Nghiệm thu.** Tài khoản toàn quyền mở Chung không gọi `/site-code`, `/email-templates` hay `/smtp`. Ép SMTP lỗi rồi thử lại, dữ liệu Chung đang sửa còn nguyên. Thử hủy đổi bảo trì, không có yêu cầu ghi. Tài khoản chỉ đọc không kích hoạt được thao tác ghi hoặc gửi thử.

### 2. Gửi thông báo đến người dùng · `notifications`

**Hiện tại.** Đã có xem trước, đếm ký tự, kiểm tra đường dẫn nội bộ và xác nhận. Màn hình yêu cầu `notifications.write`. Truy vấn [danh sách người dùng](../routers/admin.js) cần `users.read` hoặc quyền tương đương theo [Permission Engine](../services/permissionEngine.js). Giao diện chỉ lấy tối đa 100 kết quả đầu.

**Đề xuất.** Dùng ô tìm kiếm có phân trang phía máy chủ, giữ thẻ người nhận đã chọn cho đến khi đổi rõ ràng. Khi thiếu quyền tra cứu, giải thích ngay tại ô chọn và không gọi danh sách người dùng. Không tự cấp thêm quyền. Hiện người nhận, danh nghĩa gửi, mức độ và đường dẫn đích trong xác nhận. Giữ nội dung nếu hủy hoặc gửi lỗi, cảnh báo khi rời trang còn nội dung.

**Nghiệm thu.** Chọn được tài khoản ở trang 2 kể cả khi phản hồi cũ đến muộn. Bấm gửi liên tiếp chỉ tạo một yêu cầu khi đang xử lý. Thành công chỉ xác nhận hệ thống đã ghi nhận, không khẳng định thiết bị đã nhận. Giữ phạm vi một người nhận.

## Đợt 2 · Rà soát nội dung và cấu hình

### 3. Cấu hình · `configs`

**Hiện tại.** [Trung tâm cấu hình](../admin-assets/js/admin/config-center.js) có bộ lọc, danh sách chờ, nhập/xuất, lịch sử và phục hồi. Bản xem trước hiển thị JSON. [Máy chủ](../services/configCenter.js) đã trả về dữ liệu được che cùng thời hạn 5 phút.

**Đề xuất.** Đặt số thay đổi chờ cạnh nút Xem trước. So sánh theo từng khóa với Thao tác, Hiện tại, Sau áp dụng và giá trị kế thừa nếu đặt lại. Cho mở JSON đã che khi cần. Hiện thời hạn từ `expiresAt`. Khi hết hạn, sửa danh sách hoặc nhận xung đột, yêu cầu xem lại trước khi áp dụng. Dùng cùng cách so sánh cho nhập và phục hồi.

**Nghiệm thu.** Thử đồng thời sửa, đặt lại và thay giá trị nhạy cảm. Không lộ bí mật trong giao diện, JSON hay bản sao chép. Hết hạn hoặc lỗi 409 giữ danh sách chờ. Không áp dụng lại tự động.

### 4. Ngôn ngữ · `languages`

**Hiện tại.** [Trình dịch](../admin-assets/js/language-editor.js) có tìm theo khóa/nội dung, lọc ô trống, tham chiếu Việt/Anh, 25 mục mỗi trang, kiểm tra biến mẫu và cập nhật tiến độ dịch tự động.

**Đề xuất.** Đặt tiến độ và số khóa đã sửa cạnh từng ngôn ngữ. Tách cấu hình dịch tự động khỏi vùng biên tập. Hiển thị bản tham chiếu và bản dịch cạnh nhau, thêm bộ lọc Đã sửa và Sai biến, nút đến lỗi kế tiếp. Đánh dấu riêng khi bản dịch tự động và người dùng cùng sửa một khóa. Ẩn thao tác ghi với người chỉ có `languages.read`.

**Nghiệm thu.** Sửa hai trang, đổi bộ lọc và nhận sự kiện dịch mới vẫn giữ nội dung đã nhập. Lỗi biến ở trang khác đưa tới đúng khóa. Ô để trống tiếp tục dùng bản dự phòng. Sau khi lưu, bản dịch mới hiển thị khi chuyển trang mà không phải tải lại toàn bộ ứng dụng.

### 5. SEO · `seo`

**Hiện tại.** [SEO](../admin-assets/js/admin/seo.js) có tới 12 mục con tùy quyền, gồm kiểm tra theo lô, sửa hàng loạt, lịch sử và Search Console. [Máy chủ](../services/seoManagement.js) chỉ chấp nhận bằng chứng xem trước đúng phiên, nội dung và phiên bản trong 5 phút.

**Đề xuất.** Giữ Tổng quan, nhóm các lối vào còn lại theo Nội dung, Kỹ thuật, Kiểm tra và Xuất bản. Trong kết quả kiểm tra, cho lọc lỗi trong lô đang xem, sửa đúng URL và quay lại đúng vị trí. Đặt trạng thái nháp, URL đã xem trước, thời hạn và lý do chưa thể xuất bản gần nút Xuất bản. Phân biệt dữ liệu kiểm tra nội bộ với số liệu Search Console.

**Nghiệm thu.** Đổi nội dung sau xem trước, hết hạn hoặc có phiên khác lưu đều yêu cầu xem lại. Kiểm tra một URL không sửa bản đang công khai. Người có `seo.read` có thể kiểm tra, không thể ghi. Thiếu kết nối Google có trạng thái riêng, không hiển thị số liệu giả.

## Đợt 3 · Xuất bản và kiểm tra

### 6. Giao diện · `layout`

**Hiện tại.** [Studio](../admin-assets/js/document-studio.js) mở Website, Email và HTTP theo quyền. [Trình sửa Website](../admin-assets/js/layout-editor.js) đã có tự lưu, so sánh, xử lý xung đột, duyệt và xuất bản.

**Đề xuất.** Giữ một hàng thông tin về tài liệu đang sửa, ngôn ngữ, phiên bản nháp và bản công khai. Đưa những phần đã thay đổi lên đầu bước duyệt, có liên kết trở về đúng vùng sửa. Dùng lại khung xem trước theo thiết bị. Trên điện thoại, tách danh sách vùng sửa và thuộc tính vào ngăn mở theo nhu cầu. Giữ các liên kết `studio=email`, `studio=http`, `editor=css` và `editor=js`.

**Nghiệm thu.** Đi từ Thiết lập tới đúng trình sửa. Hủy duyệt vẫn còn nháp. Hai phiên cùng sửa không ghi đè im lặng. Với Website, phân biệt `layout.write`, `layout.code` và `layout.publish`. Email và HTTP tiếp tục kiểm tra quyền riêng. Khôi phục lịch sử chỉ đưa về nháp.

### 7. Trang lỗi HTTP · `errorPages`

**Hiện tại.** [Trình quản lý](../admin-assets/js/admin/error-pages.js) dùng chung ở trang riêng và Studio HTTP. Danh sách tóm tắt chỉ có mã và cờ đã xuất bản. Chi tiết mới cho biết trang tĩnh đang chờ đồng bộ hay chưa đủ điều kiện xuất bản.

**Đề xuất.** Phân nhóm trang ứng dụng và trang tĩnh Nginx. Phân biệt 403 thông thường với `403-defense`. Hiện trạng thái đồng bộ ngay trong danh sách, dẫn tới đúng mã ở cả hai lối vào. Cho đổi nhanh Việt/Anh và kích thước xem trước. Chỉ hiện hành động đồng bộ phù hợp với quyền và điều kiện máy chủ.

**Nghiệm thu.** Thử 404, cả hai biến thể 403 và 502/503/504. Nếu đã lưu bản xuất bản nhưng ghi tệp thất bại, hiển thị Chờ đồng bộ. Thử lại chỉ đồng bộ bản đã xuất bản. Giữ yêu cầu `settings.write` cùng `system.write` cho xuất bản trang tĩnh và đồng bộ. Không thay đổi mã trạng thái HTTP hay phản hồi API.

### 8. PWA / TWA · `mobileApp`

**Hiện tại.** [Trang PWA / TWA](../admin-assets/js/admin/mobile-app.js) có phiên bản web, quản lý fingerprint, liên kết kiểm tra và đường sang khôi phục. [Trạng thái sẵn sàng](../services/mobileApp.js) dựa trên việc đã khai báo fingerprint.

**Đề xuất.** Chia thành Phiên bản web, Chứng chỉ liên kết và Kiểm tra công khai. Hiển thị lỗi theo dòng, phát hiện trùng, tóm tắt phần thêm/bỏ trước khi lưu. Nút Kiểm tra đọc ba đường dẫn cố định cùng website cho manifest, Digital Asset Links và phiên bản. So khớp đúng mã gói TWA và chứng chỉ đã lưu, tách trạng thái kiểm tra trên thiết bị.

**Nghiệm thu.** Thử thiếu chứng chỉ, nhập quá 5, sai định dạng, sai mã gói, có nhiều ứng dụng trong Asset Links và lỗi mạng. Không sửa khi kiểm tra. Kết quả khớp dữ liệu công khai vẫn cần xác nhận riêng trên Android. Mã gói, quy tắc cập nhật khi mở lại và điều kiện khôi phục giữ nguyên.

## Phụ thuộc và kiểm thử

1. **Đợt 1** dùng API hiện có, gồm phân trang truy vấn người nhận. Mở rộng tìm kiếm Admin bằng tên mục con theo quyền. Không đưa bí mật, nội dung nháp hay thông tin người nhận vào URL hoặc bộ nhớ trình duyệt lâu dài.
2. **Đợt 2** đề xuất thêm `expiresAt` vào kết quả xem trước SEO khi có bằng chứng hợp lệ. Máy chủ tiếp tục quyết định tính hợp lệ. Khi chưa có trường mới, giữ luồng cũ và hướng dẫn xem lại nếu hết hạn.
3. **Đợt 3** mở rộng có tương thích [tóm tắt trang lỗi](../services/errorPages.js) với `static`, `staticSyncPending` và `staticPublishConfigured`. Tránh tải toàn bộ nội dung từng mã để dựng danh sách. Khi thiếu cờ, xem chi tiết trước khi kết luận. PWA dùng các đường dẫn công khai hiện có.

Áp dụng [quy ước UI](UI_CONVENTIONS.md) và [i18n](FRONTEND_I18N.md). Giữ Metronic 8.2.1, màu QuangIT, tab có bàn phím và nhãn trợ năng, DataTables cho bảng dữ liệu, menu thao tác, xác nhận và toast dùng chung. Dùng lại kết nối Socket.IO cho cập nhật hiện có. Hủy truy vấn đọc cũ và dọn trình soạn thảo, bảng, bộ lắng nghe khi rời trang. Không tự gửi lại thao tác ghi chưa rõ kết quả.

| Kiểm tra trước khi giao từng đợt | Tiêu chí |
| --- | --- |
| Điều hướng và bố cục | Thử đủ 8 trang theo quyền ở 320, 390, 1280 px × sáng/tối × Việt/Anh. Nhãn dài không đẩy tràn trang, Back/Forward đúng ngữ cảnh, tab và nút chính dùng được bằng bàn phím |
| Quyền và dữ liệu | Thử quản trị viên, tài khoản chỉ đọc, tài khoản được giao một phần quyền và tài khoản không có quyền. Kiểm tra cả giao diện lẫn phản hồi API, xác thực lại và nhật ký hiện có |
| Lỗi và phục hồi | Thử tải chậm, danh sách trống, mất kết nối, thử lại, hủy bằng Escape và hai phiên cùng sửa. Bản nháp không tự công khai. Kiểm tra lại dữ liệu sau tải mới |
| Phát hành | Tách thay đổi theo trang, chạy kiểm thử liên quan và Fast CI trước khi gộp. Đưa trường API bổ sung lên trước phần giao diện sử dụng. Nếu gặp lỗi, quay lại phiên bản giao diện trước và bảo toàn dữ liệu |

**Mốc kiểm tra ban đầu.** Trên mã nguồn nêu trên, 72 kiểm thử đơn vị đã đạt trong 10 tệp thuộc `test/unit` gồm `admin-navigation`, `admin-page`, `site-settings`, `language-inputs`, `notification-composer`, `mobile-app`, `seo-management`, `error-pages-ep3`, `studio-professional` và `table-pagination-phase2-part4`. Chưa nghiệm thu trên giao diện đăng nhập thực tế. Khi triển khai, mở rộng các bài trình duyệt `ui6-admin-adoption`, `ui6-admin-workflows`, `nc-config-center`, `ui3-seo`, `studio-professional`, `document-studio` và `error-pages-ep3` với dữ liệu thử tách biệt.

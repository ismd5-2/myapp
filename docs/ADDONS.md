# Bộ quản lý addon — API v1

## Vận hành tiện ích · 1.171.1

**File Manager 1.5.1** sửa trường hợp ngắt kết nối khi máy chủ còn đang tạo bản ghi tải lên và dọn bộ lắng nghe sau khi tải xuống. Với gói đã cài, mở **Quản trị → Tiện ích → Thư viện Tiện ích → Có cập nhật** để cập nhật riêng. Phiên bản này giữ cấu trúc dữ liệu và các quyền hiện tại. Sao lưu cả MongoDB và volume trước khi đổi gói vì bản sao JSON không bao gồm các tệp GridFS.

- Khi thay đổi trạng thái hoặc quyền, menu nhanh, danh mục và trang đang mở dùng chung một lần đọc danh sách được phép truy cập của tài khoản. Khi kết nối lại, hệ thống kiểm tra lại danh sách. Ô tìm kiếm và bộ lọc được giữ khi danh mục cập nhật.
- Trong **Thư viện Tiện ích**, kiểm tra phạm vi core của gói đã cài và gói mới. Một bản cũ ngoài phạm vi hỗ trợ vẫn có thể được thay bằng phiên bản cao hơn, tương thích. Hệ thống xác minh bản cũ để sao lưu, giữ kiểm tra nguồn tin cậy, dữ liệu và quyền của bản mới. Không chạy hay quay lại mã không tương thích. Nếu gói bị chặn, kiểm tra nguồn, phiên bản và tính toàn vẹn trước khi thử lại.
- Trước khi duyệt, đối chiếu chế độ chạy cũ và mới, tên công cụ MCP và phạm vi quyền được thêm hoặc bỏ. Mã native chạy trong tiến trình máy chủ cần được xem xét như mã của chính ứng dụng.
- **Tương thích & trạng thái node** dùng lại thông tin gói mẫu khi nội dung và các tệp dùng chung chưa đổi. Mỗi lần mở báo cáo vẫn đọc lại bản cài và thông tin các node. Xem [quy trình xác minh và khôi phục](ADDON_COMPATIBILITY_CONTAINMENT.md).
- Thay đổi hạn mức áp dụng cho yêu cầu tiếp theo sau khi node nhận chính sách mới. Một yêu cầu đang xử lý giữ chính sách lúc bắt đầu, kể cả khi gọi lại dịch vụ trên máy chủ.

## Giao diện 14 tiện ích · 24/12/2026

Mở **Quản trị → Tiện ích → Thư viện Tiện ích → Có cập nhật** để kiểm tra phiên bản đang cài. Khi cập nhật, hệ thống lưu bản trước cùng cấu hình và trạng thái bật của tiện ích. Cập nhật ứng dụng chỉ đưa gói mới vào thư viện. Nếu cần quay lại giao diện cũ, chọn bản ngay trước lần cập nhật trong lịch sử của từng tiện ích.

| Tiện ích | Phiên bản | Cách dùng |
| --- | --- | --- |
| Domain, DNS & Network và Website Inspector | 2.2.0 | Trên điện thoại, bấm **Chọn công cụ** để xem danh sách. Trên máy tính, dùng danh sách bên trái. Phím mũi tên di chuyển giữa các mục, Enter mở công cụ, Esc đóng danh sách trên điện thoại. |
| API & Email Tools, Media & QR Studio và Website Monitor | 2.2.0 | Chuyển công cụ bằng các tab phía trên vùng nhập. Bấm lại tab đang mở sẽ giữ nội dung. |
| Quick Share | 2.3.0 | Chọn Clipboard, File tạm hoặc Pastebin, rồi đặt thời hạn và mật khẩu trong nhóm tùy chọn chia sẻ. |
| Internet Toolbox Dashboard | 1.2.0 | Tìm không dấu, lọc theo danh mục, mục yêu thích hoặc mục gần đây. Ngôi sao đánh dấu trên thiết bị hiện tại. |
| Ghi chú cá nhân và Rút gọn link | 2.7.0 và 1.4.0 | Lọc theo tên hoặc trạng thái đặt mật khẩu. Tìm link theo cả URL đích. Chọn **Thao tác** để xem các lệnh khác. |
| AI Voice Studio và Website Crawler | 1.3.0 và 1.4.0 | Xem tác vụ bên cạnh biểu mẫu trên màn hình rộng hoặc phía dưới trên màn hình nhỏ. Mở **Yêu cầu HTTP và xác thực** khi cần thiết lập thêm. |
| Banking | 1.5.0 | Chọn nhóm chức năng ở đầu trang để đến thẳng giao dịch, chuyển khoản hoặc xác thực. |
| Bot Telegram và OSINT | 1.6.0 và 1.2.0 | Dùng các tab tự xuống dòng. Hướng dẫn kết nối Bot Telegram nằm ở đầu trang. |

Các thay đổi này áp dụng cho trang công cụ khi đăng nhập. Trang công khai, dữ liệu, quyền truy cập và API giữ nguyên.

## Tìm và sử dụng tiện ích

- Mở **Tiện ích** tại `/addons` để xem các công cụ tài khoản có quyền dùng. Nhập tên, mô tả hoặc mã, chẳng hạn `ghi chu`. Chọn danh mục và lọc **Đã bật** hoặc **Đã ghim**. Số bên cạnh mỗi bộ lọc tính theo danh mục và từ khóa hiện tại. Khi không có kết quả, chọn **Xóa bộ lọc** để xem lại toàn bộ.
- **Mở tiện ích** cũng thêm công cụ vào menu nhanh. Tắt công tắc **Menu nhanh** để ẩn lối tắt của tài khoản. Chỉ ghim được tiện ích đã bật. Khi tắt, tiện ích ngừng xuất hiện trong danh sách ghim nhưng hệ thống vẫn nhớ lựa chọn ghim cho lần bật sau.
- **Quản lý tiện ích** tại `/addons/manage` hiển thị tối đa sáu lối tắt đã ghim và bốn mục mở gần nhất khi chưa lọc. Chọn **Đã ghim** để xem toàn bộ. Nút Quay lại của trình duyệt khôi phục bộ lọc của trang vừa xem. Sau lỗi tải dữ liệu, chọn **Thử lại**.
- Tên, mô tả và phần giới thiệu do quản trị viên hoặc gói cung cấp. Khung trang và các nhãn chung dùng ngôn ngữ tài khoản. Gói đã cài giữ nguyên phiên bản và nội dung riêng.

## Quản trị tiện ích

1. Mở **Quản trị → Tiện ích → Thư viện Tiện ích**. Chọn **Chưa cài** để tìm gói mới hoặc **Có cập nhật** để so sánh phiên bản. Các gói có bản cập nhật cũng xuất hiện trong **Đã cài đặt**. Bấm **Cài đặt** hoặc **Cập nhật** và kiểm tra yêu cầu cấp thêm quyền trước khi xác nhận. Với gói bên ngoài, mở **Cài mới / cập nhật từ ZIP** trong trang quản trị (tối đa 2 MiB).
2. Gói upload thủ công vẫn hiển thị tên, phiên bản, quyền và SHA-256 để Admin xác nhận tin cậy trước khi cài. Addon mẫu được coi là mã đã đi cùng bản phát hành core và chỉ có Admin mới gọi được cài/cập nhật trực tiếp.
3. Addon mới mặc định **tắt** ở cấp hệ thống. Chỉnh cấu hình và bật, sau đó user mở từ menu tài khoản → **Tiện ích**. Công tắc trong thư viện thay đổi trạng thái toàn hệ thống. Mở **Quyền và giới hạn** trên thẻ gói đã cài để xem mã, quyền và hạn mức. Menu **Thao tác** nằm ở đầu thẻ.
4. ZIP phiên bản cao hơn cập nhật addon cùng ID. Hệ thống lưu snapshot dữ liệu/cấu hình và giữ trạng thái bật/tắt hiện tại. Nếu kiểm tra module thất bại, phiên bản đang dùng không thay đổi.
5. **Quay lại bản trước** khôi phục mã/cấu hình, không ghi đè dữ liệu hiện tại. Trước khi quay lại cũng tạo snapshot. Giữ tối đa 5 mục lịch sử trên Dashboard.
6. Tắt trước khi gỡ. Khi tắt, host dừng tác vụ nền, chờ request đang chạy và dỡ models/module; API, trang và assets không phục vụ request mới. Gỡ luôn xóa thư mục code đang cài và mọi revision của addon. Dữ liệu mặc định giữ lại; muốn xóa phải tick xóa dữ liệu và nhập chính xác ID. Snapshot JSON và ZIP code được tạo trước khi xóa.
7. **Chỉnh giao diện hiển thị** cho phép sửa tên, mô tả và HTML đầu trang của từng addon. HTML được lọc như trình sửa layout; dùng **Dùng giao diện gốc** để bỏ tùy chỉnh. Tên/mô tả áp dụng cả danh sách và menu người dùng.
8. Addon khai báo `native.homepage` có nút **Cho phép làm trang chủ** riêng cho Admin. Chỉ một addon đang bật được chọn; áp dụng tại `/` cho khách, User, Moderator và Admin, không phụ thuộc ghim/bật tiện ích cá nhân. Chọn addon khác sẽ bỏ lựa chọn cũ. Tắt addon tạm trả về homepage gốc; bật lại dùng quyền đã cấp. Gỡ xóa quyền này; cài lại phải cấp lại. Cập nhật/rollback sang gói không hỗ trợ homepage cũng thu hồi quyền.

## Developer Toolbox 2.8.0

Gói đã cài giữ phiên bản cũ khi cập nhật ứng dụng. Quản trị viên mở **Quản trị → Tiện ích → Thư viện Tiện ích**, tìm **Developer Toolbox** và chọn **Cập nhật**. Nếu cài lần đầu, hãy bật tiện ích sau khi cài.

- Mở **Developer Toolbox** tại `/addons/developer-toolbox`. Trên điện thoại, bấm **Chọn công cụ**. Lọc theo nhóm hoặc nhập tên tiếng Việt có dấu, không dấu, tên tiếng Anh hoặc mã công cụ. Chẳng hạn, nhập `so sanh json` và nhấn Enter để mở kết quả đầu tiên. Dùng phím ↓ để chuyển từ ô tìm kiếm sang danh sách.
- Bấm ngôi sao cạnh tên để thêm hoặc bỏ **Yêu thích**. Trình duyệt chỉ lưu mã các công cụ yêu thích trên thiết bị. Nếu không cho phép lưu, danh sách có hiệu lực trong lần mở hiện tại.
- Trên máy tính, bấm **Mở rộng vùng làm việc** để ẩn danh mục. Bấm **Hiện danh mục** để quay lại. Mở rộng, tìm kiếm hoặc chọn lại cùng công cụ đều giữ nguyên nội dung. Sao chép kết quả cần giữ trước khi chuyển công cụ hoặc tải lại trang.
- **Sao chép liên kết công cụ** tạo đường dẫn như `/addons/developer-toolbox?dt_tool=json-to-yaml`. Liên kết chỉ nêu mã công cụ. Người nhận cần đăng nhập và có quyền sử dụng tiện ích.

<a id="addon-performance"></a>

## Hiệu năng addon · 1.141.0

Mở **Quản trị → Tiện ích → Hiệu năng addon** bằng tài khoản có quyền quản lý addon. Nhập một phần mã để lọc, chọn **Làm mới** để đọc lại và **Đóng** khi xong. Báo cáo chỉ gửi yêu cầu khi mở hoặc làm mới. API `GET /api/admin/addons/performance` dùng quyền, giới hạn và chế độ không lưu cache của trang quản trị addon.

- Mặc định đo các lượt gọi của **quản trị viên**. Trong Trung tâm cấu hình, tìm hoặc tạo khóa chuỗi riêng tư `addon_performance_scope`. Chọn `admin` để thử, `all` để tính cả người dùng và khách, `off` để ngừng đo. Xem trước rồi áp dụng qua quy trình cấu hình hiện hành. Xác minh bằng cách mở lại báo cáo trên từng máy. Khi phạm vi đổi, bộ đo bỏ số liệu trước đó trong lần đọc kế tiếp. Việc tắt không ảnh hưởng giới hạn, quy tắc cách ly hay phản hồi của addon.
- Số liệu thuộc **tiến trình ứng dụng đang trả lời**, tính theo phút hiện tại và 14 phút liền trước. Khởi động lại sẽ xóa thống kê. Lượt gọi từ các phiên bản gói khác nhau được tách theo mã gói. Tối đa 256 addon, cờ giới hạn xuất hiện nếu danh sách hoặc dữ liệu bị cắt. Chưa có lượt gọi thì không có tỷ lệ lỗi hay p95.
- **Từ chối do đạt giới hạn** đếm riêng các lượt hết chỗ chạy trong phạm vi đang đo. Những lượt này không tham gia tổng lượt chạy, lỗi hay p95.
- Đo từ lúc vào bộ chạy đến khi có kết quả hoặc phản hồi native kết thúc, gồm đường gọi thông thường, API key và các tuyến native. Đếm một lần khi hoàn tất. Với lượt gọi thông thường, chỉ ghi thành công sau khi cập nhật trạng thái và giải phóng khóa thành công. HTTP từ 400, ngoại lệ, quá hạn hoặc ngắt trước khi gửi xong đều tính là lỗi. Không tính các bước phân quyền trước bộ chạy, cài đặt, kiểm tra gói, tác vụ nền hoặc thời gian trên mạng phía khách.
- Xếp p95 cao trước. Sắp tăng tối đa 2.048 thời gian gần nhất còn trong cửa sổ và lấy phần tử có thứ tự làm tròn lên của 95% số mẫu. Nếu số mẫu ít hơn số lượt, báo cáo ghi rõ. Tổng lượt và lỗi vẫn dùng toàn bộ cửa sổ.
- Với tiến trình con riêng cho mỗi yêu cầu, CPU là thời gian người dùng và hệ thống trung bình mỗi lượt có mẫu, RAM là RSS đỉnh lớn nhất. Tính cả chi phí khởi tạo tiến trình. Tiến trình bị dừng trước khi trả số đo có thể thiếu mẫu. Worker và mã chạy trong ứng dụng dùng chung tài nguyên. Không phân bổ RAM máy chủ cho từng addon.
- Dung lượng logic gồm ZIP đang cài trong kho bản sao và tổng byte BSON của dữ liệu, mục chia sẻ do nền tảng quản lý. Không đo tệp tải lên, bộ sưu tập riêng, bản cũ, chỉ mục hay sao lưu. Tổng hợp trên MongoDB khi xem, dùng lại kết quả tối đa 30 giây. Nguồn thiếu hoặc quá hạn hiển thị **Chưa đo được**. Thử làm mới sau 30 giây và kiểm tra kết nối khi vẫn thiếu.
- Kiểm tra bằng hai addon mẫu có độ trễ khác nhau. Gọi thành công, tạo lỗi trong môi trường cách ly rồi đối chiếu số lượt, thứ tự p95 và số mẫu tài nguyên. Kiểm thử trình duyệt chỉ dùng máy cục bộ với cơ sở dữ liệu thử riêng `ADDON_METRICS_TEST_MONGO_URI` và trình duyệt `PASSKEY_BROWSER_BIN`.

## Menu & Đặt món — Tần 1618

Gói `food-order` **1.13.0** cần core **1.64.0** trở lên. Nếu đã cài bản 1.0.0/1.1.0/1.2.0, tải ZIP mẫu mới và cập nhật cùng ID; giữ menu, đơn, trạng thái bật và quyền homepage. Deploy core không tự thay mã của addon đã cài. Mở **Quản trị → Tiện ích → Thư viện Tiện ích**, bấm **Cài đặt/Cập nhật**, sau đó bật addon. Mở `/addons/food-order` để quản trị và `/share/food-order` để xem menu công khai. Menu đã có tên **Tần 1618**, hotline **0941281618**, ba hình thức **tại bàn / mang về / giao hàng**, danh mục, món mẫu và ảnh minh họa. Các ảnh mẫu từ Unsplash; thay bằng ảnh món thực tế bằng nút tải ảnh JPEG/PNG/WebP. Ảnh được thu nhỏ trong trình duyệt và lưu cùng menu trong Mongo, không phụ thuộc dịch vụ ảnh ngoài khi xem menu.

### Quầy nhận đơn 1.13.0

- **Đang xử lý** gồm đơn mới, đã xác nhận, đang chuẩn bị, sẵn sàng, đang giao và đã giao còn chờ hoàn tất. Đơn cũ nhất nằm trước. Dùng **Tất cả** để xem cả đơn đã kết thúc theo thứ tự mới nhất. Chọn tại bàn, mang về hoặc giao hàng để lọc cả danh sách và bộ đếm. Mở thông báo để xem riêng một đơn, sau đó trở về danh sách đang xử lý.
- Nhân viên chọn **Nhận đơn → Bắt đầu làm → Món đã sẵn sàng**. Với đơn giao hàng, chọn **Giao cho tài xế → Đã giao cho khách** trước khi hoàn tất. Hủy đơn cần xác nhận. Nếu có người khác chuyển trước, quầy tải lại trạng thái hiện tại.
- **Tự nhận đơn** và **Tự đọc đơn** được lưu riêng trên trình duyệt. Khi bật tự nhận và đang xem tab đơn hàng, quầy nhận mọi hình thức theo thứ tự đến, mỗi lượt tối đa 30 đơn. Bộ lọc chỉ thay đổi phần hiển thị. Khi mất kết nối trực tiếp, dùng **Làm mới** để kiểm tra danh sách. Khi kết nối lại, quầy kiểm tra các đơn còn chờ.
- Khách có thể sắp xếp món theo giá, kiểm tra số phần đã chọn và xem lại **Đơn của tôi → Cập nhật trạng thái**. Đơn tại bàn và mang về bỏ qua hai bước giao hàng.

Menu mặc định **tạm ngừng nhận đơn** để Admin cập nhật giá, ảnh, địa chỉ, giờ hoạt động, phí giao và đơn tối thiểu. Trong **Sửa menu & thông tin quán**, bật **Nhận đơn công khai**, rồi **Lưu menu**. Nhóm lựa chọn có loại **Size** (chọn một) hoặc **Topping** (không bắt buộc, có số lượng), giá và đơn vị tùy chỉnh. Hai Admin cùng sửa sẽ nhận 409 nếu bản menu đã thay đổi. Moderator được xem/xử lý đơn nhưng không được sửa menu hay cấp homepage.

Trong trình sửa món, chọn loại nhóm **Topping**, nhập giá **một đơn vị** và **Đơn vị (con, cái, viên…)** cho từng lựa chọn. Ví dụ bào ngư 30.000đ/**con**, trứng 10.000đ/**cái**. Đã bỏ các ô chọn ít nhất/tối đa của nhóm và giới hạn từng topping; nhóm topping cũ cũng không áp dụng các giới hạn này. Khách dùng −/+ hoặc nhập số lượng, có thể không chọn topping. Nhóm **Size** vẫn chọn đúng một lựa chọn; khi nâng cấp, nhóm cũ được suy ra từ kiểu/số lựa chọn, Admin có thể sửa loại nhóm rõ ràng. Nếu topping cũ chưa có đơn vị, dùng tạm “phần”; đổi trong trình sửa món rồi lưu.

Bào ngư 30.000đ × 3 cộng **90.000đ trên một phần món**; đặt hai phần sẽ có sáu con và cộng 180.000đ. Giỏ, hóa đơn và danh sách nhân viên hiển thị mỗi topping một dòng: **Bào ngư × 3/con = 90.000 ₫**. Với nhiều phần món, có chú thích số topping tính trên mỗi phần; thông báo cũng ghi số topping theo mỗi phần. Giá/tên/đơn vị lưu tại thời điểm đặt, sửa menu không đổi đơn cũ. Máy chủ kiểm tra số lượng nguyên dương và tính lại giá; từ chối giá trị không thể biểu diễn chính xác bằng số nguyên. Giới hạn topping do quán cấu hình đã bị loại bỏ; các giới hạn số dòng/số phần món và request của hệ thống vẫn áp dụng.

Từ addon **food-order 1.6.0**, **Cài đặt Quán → Kho topping dùng chung** cho phép thêm tên, giá một đơn vị và đơn vị một lần. Trong trình sửa món, chọn topping trong **Chọn topping dùng chung nhóm… → Thêm topping từ kho**; cùng một bào ngư 30.000 ₫/con có thể gắn vào Gà Tần và Bồ câu tần. Topping cũ vẫn hoạt động; bấm **Lưu vào kho topping** để chuyển một lựa chọn cũ thành liên kết và dùng lại ở món khác. Mỗi topping dùng chung chỉ gắn một lần trong mỗi nhóm.

Sửa tên/giá/đơn vị trong kho và bấm **Lưu menu** sẽ cập nhật mọi món liên kết; máy chủ lấy giá từ kho thay vì giá gửi trong món. Đơn đã mua không thay đổi. Muốn xóa khỏi kho, bỏ khỏi các món đang dùng trước; UI liệt kê món đang dùng và chặn xóa khi còn liên kết. Kho được lưu cùng menu, giữ qua cập nhật/tắt/bật. Ghi chú từng món trên đơn nhân viên và hóa đơn khách hiển thị đỏ. Các nhóm size và topping riêng cũ giữ nguyên.

Từ **food-order 1.7.0**, **Cài đặt Quán → Kho nhóm topping dùng chung** cho phép tạo/sửa nhóm từ những topping đã có trong kho. Trong trình sửa món, chọn **Chọn nhóm topping dùng chung → Thêm nhóm từ kho** để dùng cả nhóm trên nhiều món. Nhóm riêng hiện có có nút **Lưu nhóm vào kho**; lựa chọn topping riêng được chuyển vào kho, giữ ID lựa chọn đã dùng. Sửa tên/thành viên nhóm trong kho rồi **Lưu menu** cập nhật mọi món liên kết. Topping còn thuộc một nhóm trong kho chưa được xóa, kể cả nhóm chưa gắn vào món. Nhóm còn gắn vào món cũng chưa được xóa. **Chuyển thành nhóm riêng** tách liên kết nhóm cho một món; các topping vẫn dùng chung.

**Áp dụng vào bản nháp** giữ hộp thoại mở và báo kết quả bằng toast nổi; bấm **Đóng** khi xong rồi **Lưu menu** để công bố. Thông báo vẫn hiển thị khi dựng lại giao diện, không cần cuộn để xem. Các dòng topping và nút thao tác có khoảng cách; **Bỏ khỏi món** luôn nằm bên dưới mô tả topping.

Món mới ghi người đăng từ tài khoản Admin đang đăng nhập; sửa món không thay người đăng. **Người nhận thông báo đơn** mặc định là người đăng, Admin có thể chuyển cho Admin/Moderator đang hoạt động. Món cũ chưa ghi người đăng tạm dùng người cài/cập nhật addon; cần kiểm tra lại người nhận trong trình sửa món. ID tài khoản không xuất hiện trong menu công khai hay hóa đơn khách.

Đơn mới gửi thông báo vào chuông của từng người nhận có món trong đơn, kèm Web Push nếu người đó đã đăng ký. Một người nhận một thông báo mỗi đơn, dù có nhiều dòng món; nội dung chỉ liệt kê món thuộc người đó, số lượng topping và hình thức nhận/bàn. Mở liên kết để xem `/addons/food-order`. Hàng đợi nằm trong đơn Mongo, thử lại sau lỗi, mỗi 30 giây và khi addon được bật lại; tắt addon dừng tác vụ. Khóa thông báo duy nhất chống trùng khi gửi lại đơn, chạy nhiều instance hoặc khởi động lại sau khi đã lưu thông báo. Không phát lại đơn cũ từ bản 1.0.0. Tài khoản bị khóa/xóa/hạ xuống User không nhận thông báo mới. Quyền tùy chọn thông báo/Web Push giữ theo cơ chế hệ thống.

Khách xem menu, tìm món, chọn size/topping, ghi chú, số lượng và giỏ mà không cần đăng nhập. Màn hình điện thoại dùng hai cột, ảnh lớn, khoảng bốn món trên viewport 390 × 844. Tên luôn tùy chọn. Tại bàn tự điền bàn khi quét QR; khách cũng có thể nhập bàn, hoặc để trống nhưng khi đó bắt buộc số điện thoại. Mang về không bắt buộc thông tin. Giao hàng bắt buộc điện thoại và địa chỉ. Link cũ `?table=7` vẫn dùng được. Máy chủ tính lại giá và kiểm tra món còn bán, nhóm lựa chọn, số lượng, hình thức nhận và mức đơn tối thiểu. Checkout gửi revision menu; nếu menu/giá đã đổi, trả 409 để khách tải lại và kiểm tra trước khi đặt. Thanh toán khi nhận món; addon chưa tích hợp cổng thanh toán, máy in hay đồng bộ POS iPOS.

Trong **Sửa menu & thông tin quán → Mã giảm giá**, Admin thêm mã, chọn **Phần trăm tổng bill (%)** hoặc **Số tiền mỗi bill (₫)**, nhập giá trị, **Bill tối thiểu (₫)** và bật/tắt mã; bấm **Lưu menu**. Mã không phân biệt hoa/thường, không trùng, mỗi đơn dùng một mã. Giá trị phần trăm là số nguyên 1–100. Khách nhập mã tại **Thông tin nhận món → Mã giảm giá → Áp dụng**; đổi hình thức nhận món sẽ kiểm tra lại phí giao và giảm giá. Máy chủ tính trên tổng tiền món cộng phí giao trước giảm; mức tối thiểu cũng tính trên tổng này. Phần trăm làm tròn đến đồng gần nhất, mức giảm không vượt tổng bill. Ví dụ bill 100.000 ₫, mã 10% hoặc 10.000 ₫ đều còn 90.000 ₫. Hóa đơn lưu mã/giá trị đã mua; sửa/xóa/tắt mã không thay đơn cũ hay tạo đơn trùng khi gửi lại. Mã chưa được áp dụng hợp lệ sẽ chặn gửi đơn; có thể bấm **Bỏ mã** để đặt giá thường. Không có giới hạn lượt hoặc thời hạn mã trong phiên bản này.

Trong **QR bàn**, Admin/Moderator nhập tên bàn (ví dụ B1), bấm **Tạo QR**, **Tải PNG** hoặc **In QR bàn** để dán. QR chứa URL theo `APP_URL` đã cấu hình: `https://quangit.pro/addons/restaurant/B1`. Tên bàn có thể chứa chữ tiếng Việt, số, khoảng trắng, dấu -, _ hoặc ., tối đa 40 ký tự; URL được mã hóa đúng. Trang mở công khai, checkout chọn tại bàn và điền sẵn tên bàn. QR chỉ chỉ định bàn, không xác thực vị trí vật lý của khách. Tắt/gỡ addon ngừng phục vụ menu ở cả link QR và link cũ.

Đơn mới chờ quán xác nhận. Admin/Moderator chuyển **Mới → Xác nhận → Chuẩn bị → Sẵn sàng**. Tại bàn/mang về chuyển **Hoàn tất**; giao tận nơi chuyển **Đang giao → Đã giao → Hoàn tất**. Có thể hủy trước khi đã giao/hoàn tất. Trạng thái giao chỉ áp dụng đơn giao hàng. Chuyển từ trạng thái cũ bị từ chối để tránh ghi đè thao tác của nhân viên khác. Lưu giá/tên món tại thời điểm đặt để menu mới không sửa đơn cũ. Khách có nút **Đơn của tôi** và cập nhật trạng thái; chỉ trình duyệt có khóa đơn mới xem được thông tin. Khóa 256 bit nằm trong localStorage của khách, gửi qua body lúc tạo và header `X-Order-Token` khi tra cứu; DB chỉ lưu SHA-256. Giữ cùng khóa khi gửi lại cùng đơn để không tạo trùng; thay đổi nội dung với khóa cũ trả 409. POST công khai vẫn có CSRF và giới hạn theo IP (12 lần/5 phút).

### Thống kê

Admin/Moderator mở tab **Thống kê**, chọn **Hôm nay / 7 ngày / 30 ngày**. Mốc ngày theo **Asia/Ho_Chi_Minh (UTC+7)**: 7/30 ngày gồm hôm nay và 6/29 ngày trước, không phải cửa sổ giờ trượt. Hiển thị khách đặt, số đơn, đơn hủy, tiền đơn đã giao/hoàn tất sau giảm, tiền món trước giảm, phí giao, tiền giảm, giá trị đơn đã đặt chưa hủy, top 10 món bán nhiều nhất theo **số phần** và doanh thu từng ngày.

Khách là **ước tính**: cùng số điện thoại Việt Nam chuẩn hóa tính là một khách; không có số điện thoại dùng cookie trình duyệt riêng, không cần tài khoản. Đơn cũ thiếu số điện thoại/định danh được tính riêng; không thể xác định chính xác từng người nếu họ dùng nhiều trình duyệt hoặc số điện thoại. Số khách/số đơn tính theo **ngày đặt**, tiền bán/món bán tính theo **ngày đã giao/hoàn tất**, không tính đơn hủy/đang xử lý. Đơn đặt từ kỳ trước nhưng giao hôm nay vẫn cộng doanh thu hôm nay. Tiền tổng gồm phí giao và đã trừ giảm giá, hiển thị riêng tiền món trước giảm, phí giao và tiền giảm; đây là giá trị đơn đã hoàn tất, chưa phải đối soát thanh toán. Chuyển **Đã giao → Hoàn tất** không đổi ngày bán hoặc tính tiền hai lần. Đơn cũ dùng mốc giao/hoàn tất đầu tiên trong lịch sử, hoặc ngày cập nhật nếu thiếu lịch sử.

### Góp ý món ăn

Sau khi quán đánh dấu **Đã giao** hoặc **Hoàn tất**, khách mở **Đơn của tôi**, cập nhật trạng thái rồi đánh giá 1–5 và gửi góp ý cho từng món đã mua. Tại bàn/mang về cũng góp ý được sau khi hoàn tất. Không cần đăng nhập: giữ khóa đơn trên trình duyệt như khi xem hóa đơn. Mỗi món trong một đơn có một góp ý, kể cả món được đặt ở nhiều dòng; gửi lại đúng nội dung không tạo trùng, thay nội dung sau khi đã gửi trả 409. Đơn đang giao/chưa hoàn tất/đã hủy chưa được góp ý. Chỉ khóa đúng đơn mới đọc/gửi góp ý; món ngoài đơn bị từ chối.

Tab **Góp ý món ăn** của Admin/Moderator hiển thị món, điểm, nhận xét, tên khách, mã đơn và thời gian, có phân trang. Góp ý không công khai lên menu. Nội dung hiển thị như văn bản; không thực thi HTML/script. Góp ý lưu trong collection Order native, được giữ khi cập nhật/gỡ giữ dữ liệu và xóa khi gỡ kèm xóa dữ liệu.

Models `Menu`/`Order`, router, định giá và toàn bộ frontend thuộc ZIP. Tắt/gỡ không phục vụ trang/menu/đơn/assets; dữ liệu Mongo được giữ mặc định để cài lại tiếp tục dùng. Gỡ kèm **xóa dữ liệu** xóa menu/đơn. Snapshot chung không bao gồm hai collection native này: dùng backup Mongo đầy đủ để phục hồi. Không tự cài addon hoặc thay homepage production khi deploy core; Admin quyết định cài/bật/cấp quyền.

## Cấu trúc ZIP

Các file nằm ngay gốc ZIP, không bọc trong một thư mục khác:

```
addon.json
server.js
ui.js
host.js                   # tùy chọn: factory cho models/routes/middleware/hook
models/
routers/
middleware/
services/
views/
assets/
```

Ví dụ đầy đủ nằm ở `examples/addons/personal-notes/` và `examples/addons/url-shortener/`. Nút tải mẫu dựng ZIP trực tiếp từ các file đã commit. Không cài npm package hay chạy install script từ ZIP. Module có thể dùng module Node và thư viện lõi đã có; các thay đổi dependency phải qua quy trình review/deploy của app.

`addon.json`:

```json
{
  "apiVersion": 1,
  "id": "personal-notes",
  "name": "Ghi chú cá nhân",
  "version": "2.3.0",
  "core": ">=1.3.0 <2.0.0",
  "description": "Nhiều ghi chú, tối đa 10 ảnh, mật khẩu, link chia sẻ có mật khẩu và quyền chỉnh sửa.",
  "entry": "server.js",
  "ui": "ui.js",
  "access": "user",
  "permissions": ["storage:own", "storage:large", "public:share"],
  "settings": [{"key":"heading","label":"Tiêu đề","type":"string","default":"Ghi chú của tôi"}]
}
```

- ID: chữ thường/số/gạch ngang, 3–50 ký tự, bắt đầu bằng chữ; dùng như namespace dữ liệu và đường dẫn.
- `version`: semver; cập nhật phải lớn hơn phiên bản đang cài. `core`: semver range tương thích phiên bản app.
- `access`: `user` (mọi tài khoản đang đăng nhập) hoặc `admin`.
- Settings: tối đa 20 trường string/number/boolean. Không dùng để lưu bí mật: hiện cấu hình không có loại secret được mã hóa.

## i18n riêng cho Addon — core 1.8.0

Addon có thể mang theo file dịch riêng trong ZIP. Bản dịch **không** được nối vào `locales/vi.json` hoặc `locales/en.json` của core, vì vậy cài/bật/gỡ addon không làm thay đổi namespace dịch của hệ thống.

Ví dụ `addon.json`:

```json
{
  "i18n": {
    "default": "vi",
    "fallback": "en",
    "locales": {
      "vi": "locales/vi.json",
      "en": "locales/en.json"
    }
  }
}
```

Mỗi locale là JSON lồng nhau, tối đa 128 KiB, 500 key và 2.000 ký tự cho mỗi chuỗi. Các locale khai báo phải có **cùng tập key**; đường dẫn phải nằm trong ZIP. Mã locale hiện dùng dạng hai chữ thường như `vi`, `en`. Host ưu tiên ngôn ngữ request hiện tại, sau đó `default`, rồi `fallback`.

Trong EJS của addon dùng `tAddon("screen.title", { name })`. Native factory có `await host.i18n.translate(lang, key, vars)`, `await host.i18n.translator(lang)` và `await host.i18n.bundle(lang)`. Worker `handle(request, api)` nhận dictionary đã resolve tại `request.i18n`. Trên browser, shell nhúng dictionary đang dùng vào trang addon và UI gọi `App.addonT(root, "screen.title", vars)` hoặc `App.addonT("addon-id", key, vars)`.

- ZIP từ chối path traversal, symlink, file trùng không phân biệt hoa thường, file ngoài đuôi cho phép, hơn 100 entry, hơn 1 MiB/file hoặc tổng giải nén hơn 4 MiB.

## Backend SDK

Module CommonJS export `handle(request, api)`. Host cung cấp `request.body`, `request.settings`, `request.lang`, `request.user = {id, role}`; không chuyển cookie/JWT. Response mặc định tối đa 128 KiB; addon có `storage:large` được tối đa 2 MiB. API gọi qua `POST /api/addons/:id/run`, luôn có auth, CSRF và rate limit.

| Quyền | SDK | Ràng buộc của host |
| --- | --- | --- |
| `storage:own` | `api.data.get/set/remove/list` | Owner lấy từ phiên đăng nhập, không từ body; mặc định 100 key/64 KiB mỗi owner |
| `storage:large` | Mở rộng quota của `storage:own` | Chỉ hợp lệ khi khai báo cùng `storage:own`; tăng quota lên 6 MiB/owner cho addon có dữ liệu lớn như ảnh |
| `storage:shared` | `api.shared.get/set` | Chỉ tài khoản admin được gọi |
| `notifications:own` | `api.notify(title, message)` | Chỉ gửi tới tài khoản hiện tại; dùng hệ thống thông báo có sẵn |
| `public:share` | `api.publicShare.set(slug, key, data, options)` / `remove(slug, key)` | Tạo snapshot công khai; host quản lý mật khẩu bcrypt, slug 3–64 ký tự và owner + resource key. `options` hỗ trợ `passwordMode/password/allowEdit`; route public chỉ ghi khi core + addon chủ động cho phép |
| Không cần quyền | `api.log(message)` | Log có addon ID, độ dài giới hạn |

Worker và tiến trình con chịu các [hạn mức](ADDON_LIMITS_AND_MODALS.md) của tiện ích. Lỗi thực thi ghi vào Nhật ký hệ thống kèm mã tiện ích và phiên bản. Các thay đổi vòng đời ghi vào nhật ký kiểm toán.

Lượt chạy qua `/run` đăng ký khóa hoạt động trong MongoDB. Gói ghi kho riêng hoặc chia sẻ công khai giữ khóa theo chủ dữ liệu. Gói có quyền ghi kho chung giữ khóa chung. Khi thay đổi vòng đời, máy chủ chặn lượt mới và đợi tối đa 30 giây để các khóa hoạt động được giải phóng. Khóa hoạt động thông thường không làm node mất trạng thái sẵn sàng.

- `409 addons.busy` báo có thao tác xung đột hoặc đang thay đổi gói. Đợi thao tác đó kết thúc rồi kiểm tra lại trạng thái trước khi thử lại.
- `429 addons.busy` báo đã hết chỗ chạy. Kiểm tra số lượt bị từ chối, `maxConcurrent` và `nodeConcurrency`. Giảm số yêu cầu cùng lúc trước khi cân nhắc tăng hạn mức. Lượt bị từ chối do hết chỗ không tăng bộ đếm lỗi cách ly.

## Personal Notes v2

Addon mẫu `personal-notes` phiên bản 2.3.0 hỗ trợ tối đa 40 ghi chú mỗi tài khoản, sửa/xóa, khóa ghi chú bằng mật khẩu, link chia sẻ tùy chỉnh và tối đa 10 ảnh mỗi ghi chú. Ảnh JPEG/PNG/WebP tối đa 10 MB/ảnh ở phía người dùng được resize/nén trong trình duyệt trước khi gửi; mỗi ảnh sau nén bị giới hạn để tổng request/response nằm trong quota an toàn.

Ghi chú có mật khẩu dùng `scrypt` để dẫn xuất khóa và AES-256-GCM để mã hóa nội dung + toàn bộ ảnh trước khi lưu trong `AddonData`. Tiêu đề và metadata (thời gian, số ảnh, trạng thái khóa, slug chia sẻ) vẫn để plaintext để hiển thị danh sách. Dữ liệu của v1 (`note`) và trường ảnh đơn của v2.0 vẫn được đọc/migrate tương thích.

Khi user bật chia sẻ, addon tạo snapshot trong `AddonPublicShare`. URL mới có dạng `/share/notes/<slug-tu-chon>`; URL cũ `/share/personal-notes/<slug>` redirect sang URL mới. Link có thể đặt mật khẩu riêng (bcrypt ở host). Chủ note có thể bật quyền chỉnh sửa công khai cho note không khóa nội bộ; người nhận sửa tiêu đề/nội dung/ảnh và thay đổi được đồng bộ về note gốc. Note khóa nội bộ không cho bật public edit để không phá lớp mã hóa AES. Trang chia sẻ có nút tải xuống: note chỉ có chữ tải TXT UTF-8, note có ảnh tạo PDF phía trình duyệt bằng canvas để giữ được Unicode và ảnh.

Nếu đổi slug, link cũ bị xóa; nếu cập nhật ghi chú đang chia sẻ, snapshot công khai tự đồng bộ; nếu tắt chia sẻ hoặc xóa ghi chú thì link bị xóa. Khi addon bị tắt/gỡ nhưng giữ dữ liệu, link trả 404 và snapshot được giữ để phục hồi khi cài lại; gỡ kèm xóa dữ liệu sẽ xóa link vĩnh viễn.

Route chạy addon giữ giới hạn 64 KiB mặc định; addon khai báo `storage:large` được phép request và response tối đa 2 MiB để phục vụ gallery ảnh. Quyền này không làm thay đổi quota/request của addon khác.

## URL Shortener v1

Addon mẫu `url-shortener` tạo tối đa 100 link rút gọn mỗi tài khoản. User nhập URL đích http/https, custom slug và mật khẩu tùy chọn. Link công khai có dạng `/share/url/<custom-link>`. Nếu có mật khẩu, trang yêu cầu mở khóa trước; sau đó luôn hiển thị rõ URL đích, đếm ngược 5 giây rồi chuyển hướng, đồng thời có nút **Chuyển hướng ngay**. Xóa link trong tiện ích sẽ xóa luôn public share tương ứng.

## QR Studio 1.0

Tiện ích tích hợp `qr-studio` cung cấp QR động theo mô hình GET-QR nhưng dùng giao diện Metronic của ứng dụng. Mặc định QR dùng URL `/share/qr/<publicId>`; user có thể đặt custom URL dễ nhớ như `/share/qr/menu-quan-quang`. Public ID tự sinh vẫn tiếp tục hoạt động để tương thích QR cũ, còn nội dung/loại QR có thể thay đổi mà không cần tạo lại hình QR miễn là URL đang mã hóa không bị đổi.

QR Studio hỗ trợ 30 loại: Link/URL, PDF, ảnh, menu PDF, Google Docs/Drive/Forms/Sheets/Reviews, Instagram, Facebook, Telegram, TikTok, X/Twitter, YouTube, Spotify, LinkedIn, PayPal, bản đồ, text, Wi-Fi, WhatsApp, ứng dụng, audio, PPTX, điện thoại, email, SMS, vCard và video.

Thiết kế hỗ trợ màu QR/nền, ô vuông/bo/chấm, mắt vuông/bo/tròn, nhiều kiểu khung, chữ CTA, logo tự động hoặc logo tải lên và xem trước trực tiếp. Có thể xuất PNG 512/1024/2048 px, SVG vector hoặc PDF.

Mỗi QR có trạng thái bật/tắt, thời gian bắt đầu, thời gian hết hạn và giới hạn số lượt quét. Dashboard cho phép tìm kiếm theo tên/nội dung, lọc loại/thư mục, nhân bản, chuyển QR cho tài khoản khác, xem tổng lượt quét/unique, theo ngày, trình duyệt, hệ điều hành, thiết bị và lịch sử gần nhất. Scanner dùng BarcodeDetector của trình duyệt để quét bằng camera hoặc ảnh.

File được lưu trên volume `addon-data/qr-studio-files`: PDF tối đa 30 MiB, PPTX/audio tối đa 20 MiB, video tối đa 30 MiB, mỗi ảnh tối đa 5 MiB (tối đa 5 ảnh/QR), logo tối đa 1 MiB. Metadata nằm trong Mongo; gỡ addon mặc định giữ dữ liệu, còn gỡ kèm **xóa dữ liệu** sẽ xóa QR, analytics và file.

### Thư viện host cho native addon

Native addon không nên tìm `node_modules` bằng đường dẫn tuyệt đối. Các thư viện lõi được phép dùng chung nằm trong `host.libraries`; hiện có `qrcode` và `prettier`. Ví dụ Code Formatter dùng `host.libraries.prettier`, nên route/service vẫn nằm hoàn toàn trong ZIP của addon mà không phải import addon vào core.

## Frontend SDK

Trang `/addons/:id` dùng shell Metronic. Host chứa `[data-addon-page="ID"]` và `[data-addon-mount]`; file `ui.js` được tải qua route kiểm tra quyền/bật-tắt. Dùng `App.request` để giữ auth/CSRF, `textContent` khi hiện dữ liệu và `btn btn-sm` cho nút. Khởi tạo idempotent và dọn listener/timer khi rời trang; mẫu không tạo timer toàn cục.

Core 1.8.0 áp dụng Skeleton + Shimmer cho toàn bộ chuyển trang, nên trang addon tự kế thừa hiệu ứng. Trong khoảng khởi tạo trang, request tới API của chính addon qua `App.request` cũng tự phủ skeleton lên `[data-addon-mount]` cho đến khi nhóm request ban đầu hoàn tất. Với các tải dữ liệu cục bộ phát sinh sau đó, dùng `App.skeleton.show(element, { compact: true, label })` trước tác vụ và `App.skeleton.hide(element)` trong `finally`; không tạo spinner riêng. CSS chung hỗ trợ light/dark và tự tắt animation khi người dùng bật `prefers-reduced-motion`. Addon có i18n dùng `App.addonT(...)` như phần i18n ở trên.


## Ranh giới tin cậy

Đây là addon **mã tin cậy**, không phải kho cho phép chạy ZIP bất kỳ từ Internet. Node worker giới hạn lỗi/thời gian nhưng không cách ly quyền filesystem, network hay environment. JavaScript UI chạy cùng origin với app. Quyền SDK chỉ ràng buộc các thao tác qua SDK, không ngăn mã Node tự gọi tài nguyên khác. Chỉ admin cài/bật/cập nhật; phải review tác giả/mã trước khi xác nhận. Không có hệ thống chữ ký nhà phát hành hay marketplace trong API v1.

SDK worker vẫn cung cấp storage, thông báo và public share qua host. Addon cần models/router/middleware hoặc lịch riêng dùng phần `native` bên dưới. Addon không sửa file hoặc bảng router lõi.

## Lưu trữ và phục hồi

Docker volume `addons_data` được mount tại `/app/addon-data`. Package nằm trong `packages/ID/SHA256/` bất biến; snapshot nằm trong `backups/`. Mongo lưu các collection Addon, AddonData, AddonLock, UserAddon và AddonPublicShare. Không đưa thư mục này vào image hoặc Git. Có thể đặt `ADDON_ROOT` khi test/chạy ngoài Docker.

Snapshot JSON format 2 có metadata/settings/giao diện và dữ liệu `AddonData` của riêng addon; trường `archive` trỏ tới ZIP code đi kèm cùng thư mục `backups`. Không gồm `AddonPublicShare`, dữ liệu native hoặc file QR: cần sao lưu cả Mongo và volume. Mỗi JSON giới hạn 1.000 bản ghi và 16 MiB tính theo UTF-8. Máy chủ đọc từng lô nhỏ và chỉ công bố JSON khi ZIP đã ghi xong. Nếu vượt ngưỡng, hệ thống dọn tệp tạm, trả `409 addons.backup_too_large` và dừng cập nhật, quay lui hoặc gỡ. Sao lưu riêng MongoDB và volume, kiểm tra khả năng phục hồi rồi xử lý dung lượng trước khi thử lại. Các revision phục vụ rollback được giữ trong `packages` khi addon còn cài; gỡ xóa toàn bộ `packages/ID/`, chỉ giữ bản sao lưu JSON/ZIP không được import. Admin có thể tải **gói code đã sao lưu** bên cạnh snapshot. Backup format 1 trước đây vẫn tải được, nhưng không có ZIP đi kèm. Không tự dọn backups.

Rollback trên UI chỉ khôi phục code/settings. Khôi phục dữ liệu từ snapshot cần quy trình vận hành riêng, tránh ghi đè dữ liệu mới một cách ngầm định.

## Kiểm thử

`test/unit/addon-native.test.js`: core khởi động không import code/model addon; ZIP tự chứa native/asset; ràng buộc khai báo. `test/helpers/food-order-checkout-regressions.js`: thông tin nhận món tùy chọn/bắt buộc, preview/mã giảm giá, ngưỡng/rounding/giới hạn, retry/snapshot, báo cáo thuần, QR tiếng Việt và tắt/bật alias. `test/helpers/addon-native-regressions.js`: models/middleware/routes, giới hạn assets, tùy chỉnh EJS/CSS, trùng route, update lỗi/rollback, restart, tắt khi request đang chạy, gỡ code/giữ hoặc xóa dữ liệu, chuyển QR cũ mà giữ collection và menu. `test/unit/addons.test.js`: ZIP, manifest, quyền SDK, worker lỗi/timeout. `test/helpers/addons-regressions.js`: được gọi trong Mongo test dùng một lần `app_ci`, kiểm tra cài → bật → cấu hình → dữ liệu riêng → nâng cấp/snapshot → rollback → tắt/gỡ/giữ hoặc xóa dữ liệu → cài lại, auth/CSRF và khóa cạnh tranh. Không gửi thông báo/email thật trong các test này.


Xem [Upload, Moderator và trình sửa giao diện](FILES_AND_LAYOUT.md) cho quyền `moderator`, kho file và hướng dẫn giao diện mới.

## Models, router, middleware và tác vụ nền riêng (core 1.3.0)

Lõi chỉ giữ metadata cài đặt (`Addon`, `UserAddon`, `AddonLock`) và các dịch vụ dữ liệu dùng chung (`AddonData`, `AddonPublicShare`). Các models QR/file/monitor và toàn bộ router, middleware, service, public template, JavaScript riêng nằm trong nguồn `examples/addons/ID/` và được đóng vào ZIP. `_shared` chỉ là nguồn dùng chung khi dựng mẫu: `bundle.json` khai báo các file cần copy vào gói, không được đưa vào ZIP. Host không import nguồn mẫu để chạy.

Ví dụ khai báo mở rộng (các trường khác giữ như manifest v1):

```json
{
  "native": {
    "entry": "host.js",
    "routes": [
      {"prefix":"/api/addons/my-tool","export":"api","public":false},
      {"prefix":"/share/my-tool","export":"publicPages","public":true}
    ]
  },
  "display": {
    "template":"views/page.ejs",
    "assets":["assets/ui.js","assets/style.css","assets/public.js"],
    "publicAssets":["assets/public.js"],
    "styles":["assets/style.css"]
  }
}
```

`host.js` export `factory(host)` trả về các Express router đúng tên export đã khai báo, cùng hook tùy chọn `init()`, `stop()` và `removeData()`. Factory chỉ dựng module/schema/router; timer và tác vụ bắt đầu trong `init`, dừng và chờ hoàn tất trong `stop`. `removeData` chỉ chạy khi gỡ kèm xóa dữ liệu. Gói mới mặc định tắt: cài đặt kiểm tra factory rồi dỡ ngay; bật mới nạp module/hook lâu dài. Boot chỉ nạp gói đã cài và đang bật. Router đọc lại metadata mỗi request; bật/tắt/update không cần restart app.

Host cung cấp `express`, `mongoose`, `model(name, schema, collection?)`, `modelName(name)`, `models.User`, `middleware.auth/rateLimit/analytics`, `services.manager/publicShares/validation/audit/logger/notification/AppError`, `libraries.qrcode`, `dataRoot`, `view.page` và `view.document`. `view.document("views/menu.ejs", title, data)` render một tài liệu HTML tự chứa từ ZIP với dữ liệu view chung (user/lang/CSRF), phù hợp menu công khai; đáp ứng AJAX bằng tài liệu đầy đủ để client lõi điều hướng toàn trang. Dùng `host.model` để host theo dõi và dỡ models; tên model được scope `ID:Name`, collection mặc định `addon_ID_name`. Collection của QR/file/monitor cũ được giữ rõ ràng để không mất dữ liệu. Reference giữa models trong cùng gói dùng `host.modelName`. Không require đường dẫn tương đối tới file lõi vì ZIP có thể nằm ngoài thư mục app qua `ADDON_ROOT`.

`native.homepage` (core 1.4.0) là tên export đã khai báo cho router public. Không được tham chiếu router private hay export ngoài danh sách route. Admin cấp quyền qua `POST /api/admin/addons/:id/homepage` với `{ "homepage": true/false }`. Host chỉ dispatch GET/HEAD `/` tới router được chọn; public API vẫn dùng prefix `/share/...` đã khai báo. ZIP không tự cấp quyền homepage.

Router private chỉ mount dưới `/api/addons/ID` (hoặc alias Internet Tools `/api/addons/internet-tools/ID`); host luôn kiểm tra auth và quyền addon trước khi gọi router. Router public mount dưới `/share/`; từ core 1.7.0 có thể khai báo alias đúng dạng `/addons/SLUG` (không dùng `catalog`/`manage`). Host chỉ dispatch đường dẫn con như `/addons/restaurant/B1`; `/addons/:id` và đường dẫn alias không có phần con vẫn đi qua trang quản trị xác thực. Alias vẫn chịu kiểm tra trùng/chồng prefix và bật/tắt/gỡ như router khác. addon tự kiểm tra mật khẩu/quyền chỉnh sửa của tài nguyên. Cài/cập nhật/rollback từ chối prefix trùng hoặc chồng lấn với addon khác. Native code chạy trong process host, không có giới hạn worker 5 giây; chỉ dùng mã đã được review và luôn dọn tài nguyên trong hook dừng.

## Giao diện trong gói

`display.template` là EJS cho vùng `[data-addon-mount]`, nhận dữ liệu view chung, `addon` và `settings`. `display.styles` tải CSS; `ui.js` vẫn là entry JavaScript. Assets chỉ tải nếu nằm trong `display.assets`, qua `/api/addons/ID/assets/PATH`; ví dụ file `assets/ui.js` có URL `/api/addons/ID/assets/assets/ui.js`. Mặc định assets yêu cầu quyền sử dụng addon; file công khai phải khai báo thêm `publicAssets`. Tất cả assets bị chặn khi addon tắt/gỡ, đều dùng `no-store`; shell có `data-addon-revision` để loader nạp lại UI khi đổi code. Public views thuộc gói được render bằng `host.view.page("views/public", title, data)` trong layout chung.

## Chuyển gói đã cài trước lần tách này

Khi boot, các gói mẫu chính thức của main trước thay đổi được nhận diện bằng phiên bản và SHA-256 của server/UI trong `legacy.json`. Host sao lưu rồi thay bằng ZIP độc lập mới, giữ nguyên trạng thái bật/tắt, quyền, settings, giao diện, dữ liệu và ghim menu. Gói đã tùy biến hoặc phiên bản khác không tự chuyển. Snapshot lưu code cũ; lịch sử rollback cũ bị xóa vì cần core cũ để chạy. Các cập nhật tiếp theo vẫn giữ tối đa 5 revision độc lập. Lỗi chuyển/nạp được log và tắt addon bị lỗi, không làm mất dữ liệu hoặc chặn các addon khác khởi động.

Từ core 1.5.0, `host.services.notification.create({ userId, dedupeKey, ... })` hỗ trợ khóa tùy chọn (1–200 ký tự) duy nhất theo người nhận. Gọi lại cùng khóa trả thông báo đã lưu, giữ trạng thái đã đọc/ngày tạo và không gửi lại realtime/Web Push. Addon dùng hợp đồng này phải khai báo core tương thích.

### Đơn hàng, Cài đặt Quán và góp ý

**Đơn hàng** chứa hai switch độc lập: **Tự nhận đơn** và **Tự đọc đơn**. Mặc định tự nhận tắt; bật sẽ nhận cả đơn Mới đang chờ. Tự đọc vẫn hoạt động khi tự nhận tắt. Trạng thái switch và giọng đọc lưu riêng trên trình duyệt. Đơn cập nhật mỗi 5 giây hoặc qua realtime khi trang đang hiển thị; rời Đơn hàng/ẩn trang sẽ dừng xử lý, yêu cầu đã gửi vẫn có thể hoàn tất.

**Cài đặt Quán** chứa menu/thông tin quán, chọn giọng đọc và QR bàn. Giọng được cung cấp bởi trình duyệt/thiết bị; không tự dùng giọng khác ngôn ngữ nếu chưa có tiếng Việt. **Thống kê** có danh sách góp ý ở dưới cùng, phân trang riêng. Chỉ Admin được bật switch **Hiển thị trên trang chủ** của từng góp ý. Mặc định góp ý ẩn; trang quán công khai hiển thị tối đa 12 góp ý được bật mới nhất, chỉ món, sao và nội dung, không có mã đơn, tên khách hoặc số điện thoại. Tắt sẽ ẩn ở lần tải trang tiếp theo. Cập nhật ZIP addon **1.5.0** cho bản đã cài.

### Hộp thoại và thông báo (core 1.12.0)

Giao diện runtime dùng `await App.alert/confirm/prompt` (SweetAlert2) và `App.toast(message, isError)` cho kết quả. `App.actionNotice` cũ cũng chuyển sang toast, không tạo label alert. Các gói đã cài được giữ nguyên khi deploy: cập nhật các tiện ích mẫu đang dùng trong Admin → Addon → Tiện ích mẫu để nhận các thay đổi: food-order 1.8.0, file-manager 1.3.0, personal-notes 2.4.0, qr-studio 1.3.0, uptime-monitor 1.2.0 và url-shortener 1.2.0. Các gói này yêu cầu core >=1.12.0.

### Dung lượng lưu menu (food-order 1.8.1)

Menu đã chuẩn hóa tối đa **12 MiB**, gồm ảnh JPEG/PNG/WebP tải lên (mỗi ảnh vẫn tối đa 210.000 ký tự sau thu nhỏ). PUT `/api/addons/food-order/menu` có giới hạn JSON **16 MiB** (`FOOD_MENU_BODY_LIMIT`) để chừa phần metadata; API khác giữ `JSON_BODY_LIMIT=4mb`. Vượt giới hạn trả JSON 413 với thông báo toast; menu đã công bố không bị thay đổi. Cập nhật addon mẫu food-order 1.8.1 sau khi core 1.12.1 được triển khai.


## Bot Telegram

Cài **Bot Telegram** trong Thư viện tiện ích rồi bật addon. Bot dùng cấu hình và collection riêng, chỉ Admin quản lý; model/router chỉ nạp khi addon được cài và bật.

1. Tạo bot qua `@BotFather`, lưu Bot Token và Chat ID trong trang addon. Ô token trống giữ giá trị hiện có.
2. Người nhận mở bot và gửi `/start` trước khi thử gửi tin.
3. Bấm **Thêm lệnh**, nhập lệnh (không có `/`), mô tả và nội dung trả lời; dùng **Xóa lệnh** để bỏ dòng; bấm Lưu rồi chọn **Đồng bộ lệnh**.
4. Cấu hình `APP_URL` là URL HTTPS của website. Chọn **Bật webhook** để bot tự trả lời các lệnh đã lưu. Chỉ một webhook có thể hoạt động trên một bot; đăng ký addon sẽ thay webhook hiện có của bot đó.
5. Menu thao tác có kiểm tra bot, trạng thái webhook, tắt webhook và tin nhắn gần đây. Tin nhận giữ 7 ngày. Không tự gửi tin hoặc đăng ký webhook khi cài addon.

Webhook: `POST /share/telegram-bot/webhook`, xác thực header `X-Telegram-Bot-Api-Secret-Token`. Addon bị tắt/gỡ sẽ không xử lý webhook; có thể chọn Tắt webhook trước khi tắt/gỡ để Telegram ngừng gửi lại. Bot tích hợp core cũ vẫn giữ tương thích, nên chọn bot/token riêng hoặc chuyển webhook chủ động.

Bot Telegram **1.1.0** bổ sung media, bình chọn, nút inline, gửi nhiều chat, chủ bot bằng Telegram User ID, lời chào, hồ sơ bot, quyền nhóm/kênh và nhật ký realtime. Yêu cầu core >=1.19.0; cập nhật gói trong Thư viện Tiện ích để nhận tính năng mới. Lưu danh sách rỗng sẽ xóa tất cả lệnh; token để trống giữ token hiện tại. **Đề xuất đầy đủ quyền quản trị** chỉ đặt quyền đề xuất khi mời bot; dùng **Kiểm tra quyền chat** để xem quyền Telegram thực tế đã cấp. Xem [hướng dẫn Bot Telegram](TELEGRAM_BOT.md).

## Banking (core 1.12.2)

Cài và bật **Banking — Techcombank, MB, Vietcombank** từ Thư viện Tiện ích. Admin nhập URL/khóa API connector và bật từng ngân hàng; người dùng chỉ thấy tài khoản, OTP, lịch sử và lệnh chuyển của chính mình. Giao diện dùng input, select, switch và button; không cần sửa JSON. Xem [hướng dẫn và hợp đồng connector](BANKING_ADDON.md).

Core 1.12.2 cung cấp `host.services.secrets.encrypt/decrypt` cho module native, dùng `TOTP_ENCRYPTION_KEY` hiện có. Không trả bí mật đã giải mã cho frontend.

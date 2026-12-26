# Trợ lý vận hành MCP · 1.159.0

Mở **Quản trị → Hệ thống nâng cao → API & kết nối → MCP Server → Trợ lý vận hành**. Dùng thiết bị tin cậy, quyền xem và quản lý MCP, quyền quản lý hệ thống cùng quyền đọc tại từng nguồn. Bật quản trị nâng cao nếu đã được phép. Tính năng quản trị nội bộ độc lập với kết nối OAuth từ bên ngoài.

## Chạy lần đầu

1. Bấm **Mở trợ lý**, xác thực lại nếu được yêu cầu. Gõ “Kiểm tra website, CI và Android lúc 7 giờ sáng”. Trình gợi ý cục bộ hiểu từ khóa tiếng Việt có dấu, không dấu và tiếng Anh. Nó chỉ chọn chủ đề có quyền. Đọc lại kết quả vì câu phủ định hoặc câu phức tạp có thể bị hiểu sai.
2. Chọn **Gợi ý quy trình**, sắp xếp bằng nút lên, xuống, thêm hoặc bỏ bước. Giới hạn 5 chuyên môn khác nhau. Bước đầu luôn chạy. Các bước sau có thể phụ thuộc vào bước ngay trước. Thiếu dữ liệu cũng là một phát hiện. Khi bước trước bị bỏ qua, cả hai nhánh có điều kiện đều bỏ qua.
3. **Xem trước** liệt kê công cụ, nguồn nhập và lượt đọc dự kiến. Một công cụ dùng chung chỉ đọc một lần. Mỗi nguồn được dự trù trước, kể cả khi không có số liệu hoặc bước bị bỏ qua. Mỗi lượt tối đa 16, mỗi tài khoản tối đa 96 lượt đọc mỗi ngày, đặt lại lúc 0 giờ Việt Nam. Không trừ lượt khi chỉ xem trước.
4. **Chạy ngay** để đọc các báo cáo. Mỗi thẻ ghi nguồn và thời điểm đo hoặc thời điểm truy vấn. Chưa đo hoặc mẫu bị giới hạn cần được kiểm tra lại. Mở màn hình nghiệp vụ gốc để quyết định thay đổi.
5. **Lịch và 7 lần chạy gần nhất** cho phép chọn giờ Việt Nam hằng ngày hoặc chu kỳ 1 hay 6 giờ. Mỗi tài khoản có một lịch trợ lý. Xem lại giới hạn và kênh trước khi lưu. NotifyVN tùy chọn gửi tóm tắt hằng ngày hoặc cảnh báo khi nhóm vấn đề thay đổi ở lịch theo chu kỳ. Khi không rõ kết quả gửi, hệ thống không tự phát lại. Tạm dừng trước khi thay lịch. Lịch mới có lịch sử riêng.
6. **Bộ nhớ riêng của dự án** lưu một ghi chú tối đa 600 ký tự cùng các bước và giới hạn trong 1–90 ngày. Không lưu hội thoại, hồ sơ AI hay kênh gửi. Dùng **Nạp các bước và giới hạn** để dùng lại. Ghi chú và số liệu nhập được mã hóa theo tài khoản và nguồn dự án, kiểm tra hạn trước khi đọc. Xóa từng bản bằng **Xóa bản lưu**. Tải lại nếu tab khác đã sửa. Khi chuyển kho, xóa dữ liệu cũ trước nếu cần xóa ngay.
7. AI là lựa chọn riêng khi chạy hoặc đặt lịch. Chỉ số lượng công cụ đã kiểm tra, số nhóm cần xem và mã nhóm vấn đề được dùng để xếp ưu tiên. Không gửi ghi chú, câu yêu cầu, thông tin định danh, số tiền, tệp hay nhật ký. Lỗi mô hình hoặc hết ngân sách AI sẽ dùng kết quả cục bộ. Mất quyền hoặc đổi hồ sơ làm dừng lượt chạy.

## Nguồn và cách đọc

| Giai đoạn | Kết quả | Giới hạn cần biết |
| --- | --- | --- |
| P29–P31 | Trợ lý, bộ nhớ và trình tạo quy trình | Dùng quy tắc cục bộ và danh sách công cụ xác định trước |
| P32 | Sự cố theo SHA, số nhóm lặp, hiệu năng API, độ phủ truy vết và Sentry | Tối đa 100 sự cố mở. Trùng SHA chưa chứng minh nguyên nhân |
| P33 | Thống kê CI 7 ngày, kiến trúc, phụ thuộc và lockfile | 200 lượt CI gần nhất của đúng kho. Ước tính giảm 25% thời gian hosted của lượt chạy lại, không quy đổi thành hóa đơn |
| P34 | CPU, RAM, Docker, VPS, MongoDB, Redis, sao lưu, lưu trữ, chuyển máy và dự toán tháng | Không tự chuyển máy hoặc dọn dữ liệu. So sánh độ trễ do người quản trị cung cấp |
| P35 | Android, Mika, NotifyVN, liên lạc và độ trễ | 64 thiết bị của chủ tài khoản, tối đa 200 sự kiện 24 giờ. Đồng hồ lệch và sự kiện chưa nhận không đủ để xác nhận thất lạc |
| P36 | Phiên bản, versionCode, cỡ tệp và SHA-256 của tối đa 12 APK | Bản mới nhất theo mã trong từng sản phẩm của mẫu. Cần kiểm tra chữ ký riêng |
| P37 | SEO cùng SHA và kênh, hai kỳ truy cập 7 ngày, bản nháp theo mẫu | Tối đa 5.000 phiên. Bản nháp cần sửa và duyệt trong trình biên tập |
| P38 | Ba mã món có số lượng cao, giờ cao điểm, đơn hủy, giá trị đơn hoàn tất và đối soát ví | Kỳ đặt món hiện tại gồm hôm nay và 6 ngày trước theo giờ Việt Nam. So với 7 ngày liền trước. Chỉ kiểm tra 100 yêu cầu nạp đã duyệt gần nhất theo mã bản ghi và giao dịch ghi có nội bộ |
| P39 | Danh mục báo cáo của tiện ích đã cài, tìm, lọc, xem thử và chuyển sang đăng ký | Gắn bản cài, khai báo và tin cậy. Đổi phiên bản hoặc bị cách ly cần kiểm tra lại |
| P40 | 16 chuyên môn dùng chung kiểm soát quyền, lịch, ngân sách và dừng khẩn cấp | Chạy lần lượt, giới hạn giữa các lượt đọc, không tự thực thi lệnh hoặc tự sửa dữ liệu |

Bảy công cụ OAuth mới là **release_incidents**, **ci_efficiency**, **notification_diagnostics**, **seo_snapshot**, **visitor_trends**, **menu_trends** và **deposit_reconciliation**. Tạo đăng ký mới nếu cần và chọn đúng quyền trong **Công cụ và quyền**. Đặt món và đối soát chỉ dành cho Admin. Dùng bốn mẫu Điều tra lỗi và CI, SEO và truy cập, Đặt món và đối soát, Chẩn đoán thiết bị để bắt đầu. Không thay đổi phạm vi đã cấp.

## Nhập số liệu từ bên ngoài

Chỉ Admin có mục nhập. Chọn nguồn, đặt thời điểm đo UTC thực trong trường **at**, dán JSON đúng mẫu và xác nhận. Mọi số liệu được ghi rõ là nhập thủ công, độc lập với nguồn nội bộ. Dữ liệu quá hạn bị bỏ qua. Báo cáo tiếp theo dùng mẫu mới nếu có. Không nhập token, khóa, đường dẫn, thông tin khách hoặc log. Hệ thống không đăng nhập AWS, Google Analytics hay Sentry.

Các ví dụ dưới đây dùng thời điểm minh họa. Thay cả thời gian và số liệu bằng kết quả đã đo.

~~~json
{"at":"2026-12-26T01:00:00.000Z","aws":8,"vps":4,"r2":null,"ai":0,"budget":20}
~~~

Chi phí dùng USD lũy kế từ đầu tháng UTC, giữ tối đa 3 ngày. Dùng null cho mục chưa biết. Mỗi khoản chỉ tính một lần. Dự báo tuyến tính khi có ít nhất 24 giờ dữ liệu trong tháng. Tổng chỉ gồm các nguồn đã có số liệu.

~~~json
{"at":"2026-12-26T01:00:00.000Z","sessions":200,"previous":180,"conversions":6}
~~~

Analytics là phiên 7 ngày, phiên 7 ngày trước đó và chuyển đổi trong kỳ hiện tại, giữ 2 ngày. Đối chiếu định nghĩa phiên và múi giờ trước khi so với số liệu QuangIT.

~~~json
{"at":"2026-12-26T01:00:00.000Z","issues":2,"errors":4,"slowRequests":1}
~~~

Sentry dùng số nhóm sự cố, lỗi và yêu cầu chậm trong 24 giờ, giữ 1 ngày.

~~~json
{"at":"2026-12-26T01:00:00.000Z","batteryPct":65,"availableMb":1024,"background":true}
~~~

Pin, RAM và chạy nền là số liệu tự xác minh trên điện thoại, giữ tối đa 1 giờ. Tách biệt với dữ liệu kết nối Android của hệ thống.

## Công cụ cho máy phát triển

Chạy trong thư mục gốc checkout có đầy đủ phụ thuộc phát triển. Dán duy nhất kết quả JSON vào nguồn tương ứng. Để các tệp đầu vào ngoài repository. Mọi đường dẫn dùng ở CLI, không qua web.

~~~sh
node scripts/mcp-evidence.cjs architecture
node scripts/mcp-evidence.cjs architecture ../outdated.json
node scripts/mcp-evidence.cjs migration ../from.json ../to.json
node scripts/mcp-evidence.cjs packages ../builds.json
~~~

- **architecture** cần các tệp theo dõi sạch. Quét liên kết tĩnh JS/TS phía máy chủ, thống kê tệp giống hệt từ 256 byte và ứng viên thiếu tham chiếu trong services, lib. Xem lại chỗ nạp động trước khi sửa. So khai báo trực tiếp với lockfile gốc. Tùy chọn dùng báo cáo npm outdated dạng JSON có current và latest từ cùng checkout để đếm phiên bản chính mới. Thiếu báo cáo hiển thị chưa đo. Dữ liệu giữ 30 ngày và cảnh báo khi khác SHA đang phục vụ.
- **migration** nhận hai bản kiểm kê cục bộ. settings chỉ chứa mã so sánh SHA-256 của thiết lập không nhạy cảm, dùng cùng cách chuẩn hóa. Không đưa khóa hoặc giá trị bí mật vào kiểm kê. Chỉ số tổng hợp mới được in. Thời gian giữ 2 ngày. Dữ liệu trùng theo digest là ước lượng, cần kiểm tra bản sao dự phòng.
- **packages** yêu cầu Android Build Tools có aapt trong PATH. Đường dẫn gói tính từ tệp danh sách. Đối chiếu package, mã và phiên bản với AndroidManifest trước khi tính SHA-256. Dùng thời gian sửa tệp làm mốc artifact, không phải thời điểm ký. expected là SHA-256 từ nguồn phát hành độc lập hoặc null. Lưu 30 ngày. Quy trình ký, xuất bản và kiểm tra trên thiết bị vẫn riêng.

Ví dụ hai tệp kiểm kê nguồn và đích, theo thứ tự.

~~~json
{"settings":{},"requiredMb":2048,"latencyMs":32,"files":[]}
~~~

~~~json
{"settings":{},"availableMb":4096,"latencyMs":35}
~~~

Mỗi phần tử files có bytes nguyên không âm và digest gồm 64 ký tự hex thường. Ví dụ danh sách APK trên máy build.

~~~json
[{"product":"agent","file":"agent.apk","version":"0.6.21","code":21,"expected":null}]
~~~

Chọn đúng product trong agent, native hoặc notifyvn và lấy code từ biên nhận build thực tế.

## Phát hành và khôi phục

- Cập nhật đồng bộ core, giao diện Admin và bản dịch. Dùng khóa mã hóa sẵn có. Hai collection mcpdeskrecords và mcpdeskmeters có TTL. Kiểm tra chỉ mục duy nhất theo owner, project, slot. Ghi chú và báo cáo nhập tham gia quy trình đổi khóa hiện hành. Chặn hai collection trong trình khám phá dữ liệu.
- Chạy các bộ kiểm thử MCP đơn vị, MongoDB dùng riêng, Chromium và đổi khóa. Kiểm tra trạng thái CI đúng commit. Đối chiếu production theo SHA, phiên bản, health, readiness, Fleet, OAuth metadata và hành vi từ chối không đăng nhập. Không bật lịch, gửi thông báo hay thay đổi hồ sơ thật để thử.
- Nếu phát hiện sai lệch, tạm dừng lịch trong trợ lý. Khi cần, dùng dừng khẩn cấp MCP và kiểm tra tác vụ đang chạy. Thu hồi đăng ký mới trước khi quay lui qua quy trình triển khai chuẩn. Giữ dữ liệu, khóa giải mã và biên nhận cho đến khi xác minh. Các bản cũ không có trình xử lý lịch team hoặc đổi khóa cho bản ghi trợ lý. Không loại bỏ khóa cũ trong lúc quay lui.

Tham khảo [MCP Server](MCP_SERVER.md) và [không gian làm việc P21–P28](MCP_WORKSPACE.md).

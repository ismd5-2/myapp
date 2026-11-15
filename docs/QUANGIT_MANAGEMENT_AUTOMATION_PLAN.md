# Kế hoạch server quản lý và tự động hóa QuangIT

Ngày 15/11/2026. Mốc lập kế hoạch `isrsa/myapp@c84236a`. Trạng thái: kế hoạch gốc; code được triển khai trên nhánh `feat/q1-q4-management-20261115`, nghiệm thu theo `docs/QUANGIT_MANAGEMENT_AUTOMATION.md` và PR triển khai. PR kế hoạch #406 tự nó không chứng nhận hoàn thành. Bàn giao qua Draft PR, giữ merge thủ công theo yêu cầu của chủ repo.

## Mục tiêu và phạm vi

Admin có thể biết node nào đang lỗi, tác vụ nào đã thực hiện và bằng chứng phục hồi là gì. Một quy tắc mới dùng lại xác thực, phân quyền, lịch chạy, hàng đợi, nhật ký, chính sách tạm dừng và giao diện lịch sử. Bản đầu dùng Node.js và MongoDB hiện có. Web và worker có thể ở cùng máy hoặc tách máy. Fleet tiếp tục phụ trách phát hành và readiness.

Sáu file đã đối chiếu với bản review `60a738d` có cùng blob trên mốc lập kế hoạch: `server.js`, `services/incidentCenter.js`, `services/moduleAutoRecovery.js`, `services/moduleRegistry.js`, `services/jobQueue.js`, `services/eventBus.js`. Bốn tình huống trong review trước đã được kiểm tra ở mức logic với dịch vụ mô phỏng. Các mục nghiệm thu dưới đây là việc phải thực hiện khi triển khai.

## Q1 — Quyết định sức khỏe và quyền sở hữu lượt sửa

1. Trong `incidentCenter.runAttempt`, kiểm tra mẫu sức khỏe cuối bằng cùng điều kiện của giai đoạn quan sát trước khi đóng incident. Lưu kết quả cuối cả khi tái lỗi. Giữ kiểm tra nguyên tử theo episode, số lần xuất hiện và trạng thái để sự cố mới không bị đóng nhầm.
2. Tách trạng thái của lỗi cục bộ theo định danh ổn định của node và module. Nếu nhiều tiến trình trên cùng node có cache riêng, thêm định danh instance phù hợp với đối tượng sửa. Dùng token riêng cho từng lần nhận việc. Các cập nhật kết quả phải khớp đối tượng, token và hạn thuê. Quan sát khỏe của tiến trình khác không được xóa lượt sửa đang chạy.
3. Giữ khả năng đọc lịch sử cũ chỉ có module. Khi nâng cấp có cả phiên bản cũ và mới, tạm dừng quy tắc liên quan trước khi chuyển quyền ghi. Không sao chép một lease đang chạy thành nhiều lease. Giữ hồ sơ cũ để đối chiếu.
4. Dùng heartbeat thực của job queue trong Module Registry. Phân biệt dừng có chủ đích, mất heartbeat, chưa có mẫu và hàng đợi ùn. Đối với cấu hình tách vai trò, lấy sức khỏe từ worker được chỉ định.
5. Nghiệm thu: ba lần khỏe rồi lần cuối lỗi thì incident còn mở; hai worker dùng chung MongoDB, một worker khỏe không xóa lease của worker kia; kết quả muộn của lease cũ bị từ chối; worker dừng vẫn có handler thì Admin và Module Registry báo nhất quán.

## Q2 — Giao sự kiện bền vững

1. Kiểm kê luồng `eventBus.onJob`, đăng ký listener và cơ chế giao lại webhook. Với quy tắc mới, chốt quy tắc, phiên bản và node đích tại thời điểm tiếp nhận. Worker đọc bản ghi bền vững sau restart, kể cả khi registry ở web đã biến mất.
2. Lưu nghĩa vụ giao việc cùng sự kiện bằng một lần ghi Mongo hoặc một transaction phù hợp topology được repo hỗ trợ. Dùng khóa duy nhất gồm event ID, rule ID, version và target. Luồng tương thích tiếp tục chấp nhận sự kiện cũ chưa mang metadata.
3. Dispatcher nhận lease, tạo CoreJob bằng `dedupeKey`, ghi kết quả hoặc lịch thử lại. Có backoff, giới hạn thử và lý do thất bại cuối. Sau khi tạo job mà chưa kịp ghi nhận kết quả, lần giao lại tìm đúng job cũ.
4. Mỗi handler nhận khóa thao tác ổn định. Với tác động ngoài MongoDB, lưu biên nhận hoặc đối chiếu trạng thái thực tế. Khi chưa biết tác động đã xảy ra hay chưa, chuyển sang chờ đối chiếu. Chống trùng trong MongoDB chỉ chứng minh số job, chưa chứng minh số tác động bên ngoài.
5. Nghiệm thu với MongoDB cô lập: dừng sau khi ghi sự kiện, dừng sau khi tạo job, hai dispatcher tranh cùng bản ghi, phát lại cùng sự kiện, cập nhật rule trong lúc đang giao và mất phản hồi sau tác động trên node. Kiểm tra cả số job và số tác động quan sát được.

## Q3 — Server quản lý, worker độc lập và Dashboard

1. Lập bảng trách nhiệm khởi động từ `server.js`. Web giữ HTTP, API quản trị và realtime; worker nhận lịch/queue của automation. Tác vụ phải sửa cache trong process hoặc cần dữ liệu trên host tiếp tục chạy đúng đích. Xác định riêng nơi đăng ký handler, nhận job, thực thi, và phát sự kiện realtime. Giữ chế độ kết hợp cho cài đặt hiện có.
2. Dùng định danh Fleet/host hiện có, bổ sung vai trò, phiên bản, heartbeat, lần báo cuối và trạng thái drain. Node mất liên lạc hoặc sai release/revision không được nhận hành động thay đổi trạng thái. Khi DB mất kết nối, hiển thị trạng thái quan sát được và nối lại theo lease sau phục hồi.
3. Bổ sung giao diện **Admin → Máy chủ** qua thành phần quản trị hiện có. Danh sách có môi trường, vai trò, địa chỉ nhận diện, sức khỏe, release, lần thấy cuối; chi tiết có sự cố mở, tác vụ gần nhất và liên kết nhật ký. Áp dụng quyền xem/thực thi theo host. Sự kiện từ worker cần tới được trình duyệt kết nối với web khác tiến trình.
4. Cấu hình được cách chạy cùng VPS hoặc chuyển riêng worker sang VPS khác mà không sửa mã. Shutdown ngừng nhận việc mới trước, cho việc đang chạy hoàn tất trong ngân sách drain; sau timeout, bàn giao hoặc đối chiếu theo loại thao tác.
5. Nghiệm thu trên lab: restart web giữa job; restart worker giữa job; hai worker cho một target; mất node giữa lệnh; đóng/mở lại Dashboard; thử tài khoản chỉ đọc; thử chế độ kết hợp cũ. Ghi rõ SHA thử và chế độ chạy.

## Q4 — Quy tắc đầu tiên và giao diện tự động hóa

Mỗi định nghĩa có ID, version, trigger, điều kiện, target, quyền, phạm vi tác động, khóa chống trùng, cách kiểm tra kết quả và thời gian chờ. Lịch sử một lượt chạy liên kết event, job, node, incident và kết quả trước/sau. Admin có chạy thử, bật/tắt và tạm dừng. Chế độ chạy thử chỉ đọc trạng thái và trình bày các điều kiện đạt/chưa đạt. Lưu phiên bản rule cùng lượt chạy để lịch sử vẫn giải thích được sau khi sửa quy tắc.

| Quy tắc | Điều kiện và hành động | Điều kiện đạt |
|---|---|---|
| Backup quá hạn | Xác định đúng host lưu backup, kiểm tra dung lượng, khóa và lịch backup đang có. Dùng luồng tạo backup hiện hành; kiểm tra gói bằng chức năng verify. | Có đúng một backup cho cùng cửa sổ quá hạn; ghi ID và kết quả kiểm tra. Gói verify lỗi giữ incident mở. |
| Redis mất kết nối | Dùng policy và repair tool sẵn có của node bị lỗi. Khi bật quy tắc mới, chuyển quyền xử lý từ vòng lặp cũ để một lỗi chỉ có một bên điều phối. | Ghi node, quan sát trước/sau, cooldown và nguyên nhân khi circuit mở. Thử Redis ngắt ngắn, mất kéo dài và phục hồi. |
| Fleet lệch release | Thu SHA mong muốn, SHA quan sát, node, thời gian và lý do readiness. Gộp bằng chứng vào cùng đợt sự cố. | Admin truy được nguyên nhân và node cần xử lý; quy tắc này chỉ chẩn đoán. |

Cập nhật hướng dẫn Admin và i18n vi/en cùng giao diện. Kiểm tra quyền, tìm kiếm/lọc, trạng thái trống, lỗi, dark/light, thiết bị di động và cập nhật realtime. Khi thêm quy tắc thứ tư, người phát triển chỉ cần đăng ký hành động, điều kiện và kiểm thử đặc thù.

## Thứ tự thực hiện và bàn giao

- Q1 đi trước vì mọi quyết định tự sửa dựa vào trạng thái sức khỏe. Q2 đi trước Q4 để trigger qua restart vẫn sinh tác vụ. Q3 cần bằng chứng Q1 và Q2 khi thử nhiều worker. Hoàn thành cả bốn phần trên nhánh tích hợp riêng với các commit tách theo phạm vi để có thể review từng phần trong một đợt.
- PR #405 tại thời điểm kiểm tra đụng workflow UI, bộ kiểm thử browser, cấu hình suite và ba tài liệu dùng chung. Kế hoạch được lưu tại một đường dẫn riêng. Trước khi tích hợp code, đối chiếu lại các nhánh đang hoạt động và diff với main mới. Nếu thay đổi chồng lấn, tích hợp lại trên nhánh công việc và chạy lại các ca liên quan trên SHA mới.
- Chạy unit theo phạm vi, integration MongoDB cô lập, kiểm thử nhiều tiến trình, browser cho các màn hình mới và Fast CI theo quy ước repo. Ghi rõ phần đã chạy, kết quả, lỗi còn mở và phần mới mô phỏng. Full CI theo quy trình hiện hành của repo.
- Khi thử lab, trở về chế độ kết hợp bằng cách tạm dừng nhận trigger, drain worker, xử lý các lượt chưa rõ kết quả rồi chuyển vai trò. Các bản ghi sự kiện, lịch sử và backup phải đọc được sau chuyển đổi.
- Điểm bàn giao cho chủ repo: Draft PR, SHA đã kiểm, kết quả từng ca, hướng dẫn bật/tắt và quay lại chế độ cũ. Chờ task song song hoàn tất và quyết định merge riêng của chủ repo.


> Navigation updated in 1.66.0: see [current groups](ADMIN_GROUPED_NAVIGATION.md). The detailed topics below retain their historical URLs; visible placement comes from the navigation registry.

# Hướng dẫn sử dụng chi tiết — Hệ Thống Nâng Cao

Cập nhật: 15/10/2026. Áp dụng cho Admin Dashboard → **Hệ Thống Nâng Cao** (`/admin?tab=core`). Nội dung lấy từ cùng từ điển vi/en dùng trên giao diện, phản ánh các renderer và chức năng thực tế có trong mã nguồn tại thời điểm rà soát.

## Truy cập

- Danh mục trong ứng dụng: `/admin?tab=core&coreTab=guide`.
- Mỗi chức năng có nút **Hướng dẫn sử dụng** mở đúng topic, ví dụ `/admin?tab=core&coreTab=guide&guide=storage`.
- Nút **Mở chức năng** quay lại `/admin?tab=core&coreTab=<id>` bằng App.navigate, không tải lại toàn trang.
- Chủ đề không được cấp quyền không xuất hiện trong danh mục; xem hướng dẫn không mở rộng quyền backend.
- Giao diện chỉ trình bày văn bản đã quản lý trong `locales/vi.json`, `locales/en.json` bằng DOM textContent, Metronic 8.2.1, responsive.

## Danh mục 18 chức năng

1. [Trợ lý AI quản trị](#assistant) — `guide=assistant`
2. [Phân quyền](#permissions) — `guide=permissions`
3. [Thông tin xác thực và bí mật](#credentials) — `guide=credentials`
4. [Load Balancing](#loadbalancer) — `guide=loadbalancer`
5. [Nhập/Xuất dữ liệu](#transfer) — `guide=transfer`
6. [Thùng rác](#trash) — `guide=trash`
7. [Quản lý API](#api) — `guide=api`
8. [Webhooks](#webhooks) — `guide=webhooks`
9. [Tác vụ & Sự kiện](#jobs) — chuyển sang Trung tâm tác vụ
10. [Modules](#modules) — `guide=modules`
11. [Cache](#cache) — `guide=cache`
12. [Database & Index Health](#database) — `guide=database`
13. [Repair](#repair) — `guide=repair`
14. [Storage](#storage) — `guide=storage`
15. [Data Retention](#retention) — `guide=retention`
16. [Migrations](#migrations) — `guide=migrations`
17. [Feature Flags](#features) — `guide=features`
18. [Incidents](#incidents) — `guide=incidents`

> Quy tắc quan trọng: 202/queued/accepted chỉ chứng minh yêu cầu đã được tiếp nhận, không chứng minh host hoặc worker đã hoàn tất. Khi có rủi ro ghi/xóa, luôn xem preview, kiểm backup và trạng thái cuối.

---
 
<a id="assistant"></a>

## Trợ lý AI quản trị

Đường dẫn: `/admin?tab=core&coreTab=guide&guide=assistant`
 
### Mục đích và phạm vi

Trợ lý AI quản trị: hỗ trợ phân tích và chuẩn bị thao tác kỹ thuật; chỉ những quyền và tác vụ được hệ thống cho phép mới được thực hiện.


### Điều kiện chuẩn bị và quyền

- Đăng nhập tài khoản admin; kiểm tra cấu hình dịch vụ AI và phạm vi quyền hiện có.

### Giải thích các nút và trường

- Khung hội thoại: mô tả vấn đề và phạm vi máy, chức năng, log hoặc hành vi đang quan sát.
- Câu trả lời chẩn đoán: kiểm giả thuyết, nguyên nhân, điều kiện tiên quyết và hành động được đề xuất.
- Xem trước/xác nhận: nếu trợ lý hỗ trợ yêu cầu thực thi, kiểm kết quả mô phỏng và quyền trước khi đồng ý.
- Lịch sử phiên: đối chiếu yêu cầu với phản hồi, không dùng câu trả lời cũ làm trạng thái hệ thống hiện tại.
- Đường dẫn đối chiếu: dùng Logs, Health, Jobs và Audit khi cần bằng chứng từ dịch vụ thật.

### Ý nghĩa trạng thái

- Phân tích/đang phản hồi: yêu cầu đang được xử lý, chưa có kết luận.
- Không sẵn sàng/lỗi dịch vụ: kiểm kết nối dịch vụ AI, cấu hình provider và quyền.
- Đã đề xuất: đây mới là nội dung tư vấn, chưa phải lệnh đã chạy.
- Đã tiếp nhận tác vụ: nếu có, phải xem trạng thái cuối trong module tác vụ gốc.

### Quy trình thao tác A–Z

1. Mở Trợ lý AI trong Hệ Thống Nâng Cao.
2. Mô tả mục tiêu, phạm vi máy hoặc module, và triệu chứng cụ thể.
3. Xem kỹ kết quả chẩn đoán, giải thích và tác động được đề xuất.
4. Kiểm tra bản xem trước hoặc bước xác nhận của thao tác nếu giao diện cung cấp.
5. Chỉ chấp thuận hành động khi đã xác định đúng môi trường và có phương án khôi phục.
6. Tách dữ kiện đã quan sát với giả thuyết; ghi rõ những gì chưa kiểm chứng trong yêu cầu.
7. Yêu cầu danh sách lệnh/chức năng kiểm tra chỉ đọc trước khi sửa.
8. Nếu đề xuất có tác động ghi, đọc kỹ mục tiêu, cấu hình, phạm vi dữ liệu và rủi ro trùng thao tác.
9. Sau khi thao tác ở công cụ gốc, quay lại cung cấp status cuối để đối chiếu nguyên nhân và kết quả.

### Ví dụ vận hành

Ví dụ: sau cập nhật, trang quản trị báo 500. Cung cấp giờ xảy ra lỗi, request ID, tên màn hình, SHA bản đang chạy và log đã lọc bí mật. Yêu cầu trợ lý phân loại nguyên nhân, chỉ ra phép kiểm tra an toàn trước khi sửa. Sau đó tự mở Logs/Health và so kết quả; không cho phép sửa dữ liệu chỉ vì AI dự đoán.


### Xác minh kết quả

- Đối chiếu kết quả với log, trạng thái hệ thống hoặc thay đổi thực tế; không coi câu trả lời AI là bằng chứng thao tác thành công.

### Xử lý lỗi thường gặp

- Nếu trợ lý không phản hồi, kiểm tra cấu hình API, quyền và tình trạng dịch vụ; chuyển sang các công cụ chẩn đoán thủ công.
- AI trả lời không đúng trạng thái thực: kiểm thời điểm dữ liệu, log và phiên bản; cập nhật ngữ cảnh.
- Trả lời thiếu quyền hoặc không thể thao tác: sử dụng màn hình nghiệp vụ được cấp quyền, không cố vượt giới hạn.
- Yêu cầu timeout: kiểm tình trạng dịch vụ, không bấm lặp thao tác ghi khi chưa thấy kết quả cuối.

### Checklist nghiệm thu

- Đã xác định đúng VPS, module, phiên bản và môi trường đang hỏi.
- Đã kiểm chứng bằng API/Logs/Health hoặc job thực, không chỉ dựa vào câu trả lời AI.
- Đã xem xét quyền, rủi ro, backup và rollback trước hành động ghi.
- Không đính kèm token, cookie, key hoặc dữ liệu khách hàng.

### Cảnh báo an toàn

- Không chia sẻ token, khóa bí mật hoặc thông tin cá nhân trong nội dung yêu cầu. Không để AI tự quyết định deploy hoặc sửa dữ liệu production.

---

<a id="permissions"></a>

## Phân quyền

Đường dẫn: `/admin?tab=core&coreTab=guide&guide=permissions`
 
### Mục đích và phạm vi

Tạo vai trò tùy chỉnh, quản lý tập quyền và xem quyền thực tế được gán cho người dùng.


### Điều kiện chuẩn bị và quyền

- Cần permissions.read để xem và permissions.write để tạo, sửa hoặc gán vai trò. Xác thực trong vòng 5 phút. Chỉ cấp quyền mình có. Không tự gán vai trò hay sửa vai trò đang dùng.

### Giải thích các nút và trường

- System Grants: danh sách quyền đọc/ghi được backend định nghĩa, không phải nút cấp toàn quyền.
- Custom Roles: Role Key, Role Name, Description và Role Grants để tạo/sửa vai trò tùy chỉnh.
- Role List: Edit/Delete từng vai trò, cần xem danh sách tài khoản đang được gán.
- Assign Roles to User: chọn tài khoản và nhiều role bằng ô lựa chọn, sau đó Save Assignment.
- Effective Grants: danh sách quyền thực sự sau khi tính vai trò và quyền đã được cấp.

### Ý nghĩa trạng thái

- Quyền *.read: xem tài nguyên; *.write: thao tác ghi và thường bao gồm quyền đọc.
- Quyền admin/*: không đồng nghĩa tất cả người dùng được phép sử dụng SSH hoặc hành động đặc quyền.
- 409/xung đột: cấu hình đã thay đổi, cần tải lại trước khi lưu.
- 403/denied: tài khoản/phiên không đủ quyền, không phải lỗi hệ thống.
- Quyền có hiệu lực: cần kiểm từ phiên mới hoặc tài khoản thử sau khi thay đổi.

### Quy trình thao tác A–Z

1. Mở Phân quyền và kiểm tra các quyền hệ thống, vai trò tùy chỉnh và quyền hiệu lực.
2. Tạo vai trò mới bằng mã, tên, mô tả và tập quyền phù hợp.
3. Lưu và xác nhận vai trò xuất hiện trong danh sách.
4. Gán hoặc thu hồi vai trò cho tài khoản cần quản lý.
5. Kiểm tra lại quyền hiệu lực của tài khoản sau khi cập nhật.
6. Chỉ sửa hoặc xóa vai trò khi đã đánh giá người dùng đang sử dụng.
7. Trước khi tạo role, lập ma trận `chức năng → read/write → nhóm người dùng` để tránh gán trùng quyền.
8. Kiểm Role Key không trùng và đặt tên có thể hiểu về mục đích sử dụng.
9. Khi sửa vai trò đang dùng, đánh giá các tài khoản chịu ảnh hưởng, thông báo trước nếu thay đổi quyền lớn.
10. Sau lưu, đăng xuất/đăng nhập lại tài khoản thử nếu ứng dụng yêu cầu phiên mới, kiểm cả màn hình lẫn API được bảo vệ.

### Ví dụ vận hành

Ví dụ: nhân viên chỉ cần xem Cache và Health. Tạo role `ops-observer` gồm cache.read và system.read (không có write). Gán cho tài khoản thử, mở lại phiên và kiểm có thể xem nhưng không thể rebuild cache hoặc đổi ngưỡng SLO. Chỉ khi đúng mới gán cho nhân viên thật.


### Xác minh kết quả

- Dùng một tài khoản thử nghiệm để xác nhận có thể xem/ghi đúng module và không thấy chức năng ngoài phạm vi.

### Xử lý lỗi thường gặp

- Nếu bị từ chối, kiểm tra quyền của người thao tác, phiên đăng nhập mới và quyền thực tế sau thay đổi.
- Nút Save không phản hồi: kiểm validation, request trên trình duyệt và quyền permissions.write.
- Người dùng còn thấy nút cũ: kiểm session và effective grants, không chỉ menu frontend.
- Role bị xóa nhưng tài khoản vẫn có quyền: kiểm grant trực tiếp hoặc vai trò khác đang cấp quyền đó.

### Checklist nghiệm thu

- Đã chụp lại tập quyền trước khi sửa.
- Không gán quyền ghi hoặc system.* nếu không cần.
- Đã xác minh tài khoản thử với quyền đúng/thiếu.
- Không xóa role đang phục vụ nhóm quan trọng khi chưa có phương án thay thế.

### Cảnh báo an toàn

- Áp dụng nguyên tắc quyền tối thiểu; không vô tình cấp quyền hệ thống hay quyền ghi cho người chỉ cần đọc.

---

<a id="credentials"></a>

## Bí mật / Thông tin xác thực

Thao tác tại `/admin?tab=core&coreTab=credentials`. Xem [phạm vi quản lý và API](CREDENTIALS.md).

### Mục đích và phạm vi

Tìm theo dịch vụ, xem nơi lưu và kiểm tra thông tin xác thực. Giá trị cũ luôn được che. Chuyển dữ liệu sang khóa mã hóa mới giữ nguyên giá trị dịch vụ đang dùng.

### Điều kiện chuẩn bị và quyền

- Quyền secrets.read cho phép xem danh sách và lịch sử chuyển đổi của bạn. Cần secrets.write để sửa, kiểm tra, mã hóa, xem trước, chạy hoặc hủy chuyển đổi. Xác thực lại khi được yêu cầu.
- Xác định môi trường, dịch vụ và phương án khôi phục. Lấy giá trị mới từ nhà cung cấp nếu cần thay.

### Giải thích các nút và trường

- Bốn số đếm tính trên toàn danh sách. Chọn một số để lọc các mục Đã cấu hình, Chưa cấu hình, Chưa mã hóa hoặc Cần kiểm tra. Chọn lại để bỏ lọc nhanh.
- Tìm theo nhà cung cấp, phân hệ, tên hoặc ID. Có thể nhập tiếng Việt không dấu. Có thể lọc thêm theo nhà cung cấp, lưu trữ và kết quả kiểm tra. Làm mới giữ các bộ lọc. Xóa bộ lọc để xem tất cả.
- Thêm hoặc thay giá trị tạo cấu hình ưu tiên trong ứng dụng. Biến môi trường gốc vẫn giữ nguyên.
- Mã hóa bản ghi cũ bảo vệ giá trị hiện tại. Kiểm tra dùng giá trị đã lưu. Với kho lưu trữ đang hoạt động, tại đây chỉ có thể kiểm tra cục bộ.
- Chọn Khóa mã hóa để xem ID khóa đang ghi và khóa giữ để đọc. Người vận hành cài kho khóa có ID trên máy chủ trước khi chuyển đổi.
- Chọn Xem trước chuyển đổi để rà khóa đích, hạn và số cần đổi trên tổng số đã mã hóa theo từng trường. Hủy bản xem trước hoặc chọn Bắt đầu chuyển đổi rồi xác nhận để xếp hàng.
- Tìm lịch sử theo ID khóa, máy chủ hoặc mã trạng thái. Làm mới để xem tiến độ. Có thể hủy lượt chờ hoặc yêu cầu dừng sau bản ghi hiện tại.

### Ý nghĩa trạng thái

- Đã cấu hình nghĩa là có giá trị. Một mục trống có thể thuộc dịch vụ chưa dùng. Các mục chưa mã hóa hoặc cần kiểm tra cũng được tính trong số đã cấu hình.
- Đã mã hóa cho biết cách lưu, chưa xác nhận quyền truy cập. Quản lý riêng nghĩa là cần thao tác ở máy chủ hoặc phân hệ phụ trách.
- Cần kiểm tra gồm các mục đã có giá trị nhưng chưa kiểm tra, có kết quả cũ sau khi cấu hình thay đổi hoặc đã kiểm tra thất bại.
- Kiểm tra cục bộ xác nhận khả năng đọc và định dạng. Kiểm tra qua nhà cung cấp liên hệ dịch vụ và chỉ phản ánh kết quả tại thời điểm đó.
- Đang chờ và Đang chạy là hai giai đoạn trước khi hoàn tất. Nếu hoàn tất một phần hoặc đã dừng, kiểm tra lỗi và xem trước lại phần còn lại.

### Quy trình thao tác A–Z

1. Mở Hệ thống nâng cao → API & kết nối → Bí mật / Thông tin xác thực. Trên điện thoại, mở Danh mục chức năng trước.
2. Tìm tên dịch vụ hoặc ID, chẳng hạn smtp_password. Đối chiếu phân hệ trên dòng hoặc thẻ kết quả.
3. Xem nơi lưu và lần kiểm tra. Với mục chỉ đọc, liên hệ người quản lý nguồn tương ứng.
4. Để bảo vệ giá trị cũ, chọn Mã hóa bản ghi cũ và xác nhận. Để thêm hoặc thay giá trị, mở biểu mẫu ở dòng cần sửa.
5. Khi thêm hoặc thay, nhập giá trị mới vào ô được che. Đọc cảnh báo nếu đang dùng biến môi trường.
6. Chọn Lưu rồi xác nhận. Chọn Hủy nếu nhầm dịch vụ.
7. Nếu bộ lọc ẩn mục vừa sửa, xóa bộ lọc và tìm lại. Đối chiếu trạng thái lưu trữ mới.
8. Chọn Kiểm tra nếu có, đọc cách kiểm tra rồi xác nhận. Xem kết quả và thời điểm kiểm tra.
9. Thử chức năng dùng khóa. Nếu dịch vụ hỗ trợ hai khóa cùng lúc, xác minh khóa mới trước khi thu hồi khóa cũ.

### Ví dụ vận hành

Sau khi đổi mật khẩu SMTP, tìm smtp_password, lưu mật khẩu mới rồi chọn Kiểm tra. Bước này xác minh kết nối SMTP và không gửi thư. Sau đó thử gửi thư đến địa chỉ kiểm thử từ phân hệ email.

### Xác minh kết quả

- Làm mới để đối chiếu nơi lưu và thời điểm cập nhật. Ứng dụng không theo dõi thời điểm đổi biến môi trường.
- Kiểm tra chức năng liên quan và nhật ký lỗi xác thực.
- Sau chuyển đổi, đối chiếu số đã xử lý, đã đổi và lỗi. Xem trước lại để tìm phần còn sót.

### Xử lý lỗi thường gặp

- Không có kết quả? Xóa bộ lọc. Nếu tải lỗi, chọn Thử lại.
- Dữ liệu đã thay đổi? Làm mới, kiểm tra thay đổi của người khác rồi mở lại biểu mẫu.
- Kiểm tra thất bại? Xem lại định dạng, hạn dùng, quyền và kết nối. Giới hạn 3 lần mỗi phút cho từng mục trên mỗi tài khoản.
- Nếu mã hóa chưa sẵn sàng, nhờ quản trị viên kiểm tra tệp khóa và quyền đọc trên máy chủ.
- Xem trước lại sau 5 phút hoặc khi máy chủ, phiên bản ứng dụng hay kho khóa thay đổi.

### Checklist nghiệm thu

- Đúng nhà cung cấp và môi trường chưa?
- Ứng dụng đã dùng đúng nguồn dự kiến chưa?
- Kết quả kiểm tra có khớp cấu hình mới nhất không?
- Chức năng dùng khóa đã hoạt động và có thể khôi phục khi cần chưa?

### Cảnh báo an toàn

- Không dán bí mật vào ô tìm kiếm, URL, nhật ký hoặc tin nhắn. Nếu cần quay lui, nhập lại khóa còn hiệu lực từ nơi lưu an toàn hoặc xin cấp khóa mới.
- Trước khi chuyển đổi, lưu độc lập các khóa cũ và thử phục hồi bản sao lưu với phiên bản ứng dụng tương thích. Dừng không hoàn tác các bản ghi đã đổi.
- Chuyển đổi chỉ áp dụng cho các trường được hỗ trợ trong hệ thống lõi. Giữ khóa để đọc bản sao lưu cũ và dữ liệu do tiện ích tự mã hóa, kể cả sau khi hoàn tất.

---

<a id="loadbalancer"></a>

## Load Balancing

Đường dẫn: `/admin?tab=core&coreTab=guide&guide=loadbalancer`
 
### Mục đích và phạm vi

Quản lý danh sách máy, theo dõi heartbeat/ready và điều khiển cân bằng tải A/B khi máy chủ đã được cấu hình.


### Điều kiện chuẩn bị và quyền

- Cần loadbalancer.read để xem, loadbalancer.write để thao tác, xác thực lại khi được yêu cầu. Controller và manifest trên host phải sẵn sàng.

### Giải thích các nút và trường

- Host Inventory: Host ID, tên/IP mô tả, instance ID, slot A/B và ghi chú; lưu inventory không cấu hình VPS.
- Controller Status: enabled/primary, readiness, routing/excluded, SHA, revision và thời gian cập nhật.
- Enable/Disable Balancing: cân bằng A/B hoặc chỉ dùng máy chính được chọn.
- Check/Sync: kiểm readiness và áp lại membership theo controller.
- Drain: ngừng nhận kết nối mới trước khi thực hiện bảo trì/khôi phục.
- Restore/Recreate: tạo lại slot từ image đã ghim theo quy trình controller, chờ admission.
- Job History: queued/running/success/failed và lỗi cuối; HTTP 202 chỉ là tiếp nhận.

### Ý nghĩa trạng thái

- Heartbeat active/stale: chỉ chứng minh tiến trình còn báo trạng thái; không phải readiness hay chứng nhận load balancing.
- Ready: node đáp ứng điều kiện admission; Unready: không nên dùng làm primary.
- Balanced: hai slot A/B đủ điều kiện cùng nhận luồng mới; Single A/B: luồng mới chuyển về máy chính.
- Routing stale/unknown: controller chưa xác minh trạng thái gần đây, không kết luận đường lưu lượng hiện tại.
- Queued/Running/Success/Failed: theo dõi host history tới khi hoàn tất; Accepted không phải Success.

### Quy trình thao tác A–Z

1. Vào Load Balancing để xem trạng thái mode, node, readiness, version/SHA và lịch sử.
2. Thêm hoặc chỉnh sửa thông tin máy trong inventory rồi lưu; thao tác này không tự cài VPS.
3. Kiểm tra topology, SHA và trạng thái sẵn sàng của hai slot A/B.
4. Để bật cân bằng tải, bật công tắc và xác nhận tác vụ nếu controller cho phép.
5. Để tắt, chọn máy chính A/B rồi chuyển sang chế độ một máy; không chọn node chưa ready.
6. Với thao tác drain, restore hoặc đồng bộ, theo dõi queued/running/success/failed trong lịch sử.
7. Trước khi bật, xem `checkedAt` và revision mới nhất; reload nếu bản điều khiển đã cũ.
8. Với chế độ một máy, kiểm máy chính có thể chịu tải và kết nối socket hiện hữu chưa chắc bị cắt ngay khi đổi membership.
9. Sau Drain hoặc Restore, kiểm job history và thực hiện probe readiness theo quy trình host.
10. Lưu inventory mô tả nhiều máy không tự cấu hình SSH key, Mongo/Redis/storage chung hay Nginx ngoài host controller.

### Ví dụ vận hành

Ví dụ: cần bảo trì slot B trên controller đã cấu hình A/B. Kiểm cả hai node cùng SHA, A ready và chế độ routing hiện tại. Drain B, xem lịch sử cuối, xác nhận kết nối mới vào A rồi mới bảo trì. Recreate/Restore B theo image ghim, đợi Ready và Check/Sync trước khi bật lại cân bằng. Inventory có ba VPS không đồng nghĩa controller đã tạo HA nhiều VPS.


### Xác minh kết quả

- Đối chiếu kết quả controller, routing và readiness; trạng thái 'đã nhận yêu cầu' không phải 'đã hoàn thành'.

### Xử lý lỗi thường gặp

- Nếu báo not configured, stale hoặc không ready, kiểm tra manifest host, controller, heartbeat, revision và phiên bản ứng dụng.
- Báo revision conflict/409: tải lại controller state và thực hiện lại từ snapshot mới.
- Manifest missing: cần cấu hình ở host, không thể sửa bằng cách thêm tên VPS vào inventory.
- Node heartbeat tốt nhưng route unavailable: kiểm readiness, pinned SHA, routing freshness và nginx controller.

### Checklist nghiệm thu

- Controller có manifest đúng và trạng thái không stale.
- Có ít nhất một node ready nhận lưu lượng trước khi drain.
- Các slot có SHA được ghim và phiên bản tương thích.
- Kiểm host job cuối, routing và request thực từ HTTPS sau thao tác.

### Cảnh báo an toàn

- Inventory nhiều VPS không đồng nghĩa hệ thống đã hỗ trợ HA nhiều VPS. Không thực hiện drain máy cuối đang phục vụ lưu lượng.

---

<a id="transfer"></a>

## Nhập/Xuất dữ liệu

Đường dẫn: `/admin?tab=core&coreTab=guide&guide=transfer`
 
### Mục đích và phạm vi

Nhập và xuất dữ liệu qua giao diện quản trị, theo các phạm vi và định dạng mà module hỗ trợ.


### Điều kiện chuẩn bị và quyền

- Cần transfer.read để xem hoặc xuất và transfer.write cho thao tác thay đổi dữ liệu; chuẩn bị bản sao lưu trước khi nhập.

### Giải thích các nút và trường

- Resource Selection: chọn từng nhóm có hỗ trợ như SEO/Analytics config, custom roles, feature flags hoặc layout blocks an toàn.
- Export/Download JSON: tạo gói JSON và tải xuống; chỉ xuất dữ liệu được phép.
- Import: chọn file JSON hoặc dán nội dung vào khung nhập.
- Validate/Preview: xem mục create/update/unchanged, lỗi schema và danh sách ứng viên; không ghi dữ liệu.
- Apply Import: thực thi bản nhập đã kiểm, yêu cầu quyền ghi và xác nhận.
- Import History: lịch sử gói, tổng entry, trạng thái validated/importing/completed/stopped.

### Ý nghĩa trạng thái

- Validated: cấu trúc đã kiểm, chưa chắc được áp dụng.
- Importing: xử lý đang chạy, không khởi động gói nhập trùng.
- Completed: tiến trình hoàn tất; kiểm số bản ghi đã thực sự tạo/cập nhật.
- Stopped/Invalid: bị dừng hoặc không hợp lệ; đọc lỗi từng entry.
- Create/Update/Unchanged: phân loại dự kiến của preview chứ không phải ghi xong.

### Quy trình thao tác A–Z

1. Vào Nhập / Xuất và chọn loại tài nguyên được hỗ trợ.
2. Chọn phạm vi và bộ lọc cần xuất.
3. Tải file xuất, xác minh cấu trúc và lưu ở vị trí an toàn.
4. Khi nhập, chọn file đúng định dạng và xem bước kiểm tra/bản xem trước nếu có.
5. Xác nhận nhập sau khi kiểm tra tác động và trường xung đột.
6. Kiểm tra lại số lượng bản ghi và nhật ký thao tác.
7. Kiểm file không chứa phần dữ liệu/role cấp quyền ngoài phạm vi dự kiến.
8. Không bấm Apply khi Preview còn invalid fields, duplicate key hoặc built-in/trashed record bị cấm.
9. Đối chiếu các bản ghi update trước và sau khi import để phát hiện trường dữ liệu bị thay thế.
10. Sau khi nhập, kiểm lại tác động lên chức năng thật, đặc biệt role và feature flag.

### Ví dụ vận hành

Ví dụ: chuyển danh sách feature flags từ môi trường thử sang ISMD5. Chỉ chọn Feature Flags để export; kiểm JSON, import vào đích, bấm Validate Preview. Nếu thấy cờ quyền nhạy cảm bị Update, kiểm lại scope trước khi Apply. Sau hoàn tất, xác minh từng cờ và người dùng thử, không bật rollout 100% ngay.


### Xác minh kết quả

- So sánh kết quả với dữ liệu nguồn, đặc biệt bản ghi bị bỏ qua hoặc phát sinh xung đột.

### Xử lý lỗi thường gặp

- Nếu nhập lỗi, kiểm tra schema, mã hóa, kích thước file, quyền thao tác và phiên bản dữ liệu.
- Gói >2 MB hoặc >500 entries: chia theo nhóm resource và chuẩn hóa payload, không tự tăng giới hạn backend.
- Sai loại trường/duplicate key: sửa JSON nguồn rồi Validate lại.
- Lịch sử báo Stopped: kiểm lỗi cụ thể, không gửi liên tục gói cũ khi trạng thái chưa rõ.

### Checklist nghiệm thu

- Gói JSON nhỏ hơn 2 MB và tối đa 500 entries theo giới hạn giao diện.
- Đã chọn đúng nguồn, loại resource, môi trường đích.
- Đã backup và xem preview create/update/unchanged/error.
- Đã kiểm trạng thái Completed và các bản ghi đích sau nhập.

### Cảnh báo an toàn

- Không nhập trực tiếp dữ liệu lạ vào production khi chưa có backup hoặc quy trình khôi phục.

---

<a id="trash"></a>

## Thùng rác

Đường dẫn: `/admin?tab=core&coreTab=guide&guide=trash`
 
### Mục đích và phạm vi

Xem và xử lý dữ liệu được chuyển vào thùng rác thay vì xóa vĩnh viễn ở những phân hệ có hỗ trợ.


### Điều kiện chuẩn bị và quyền

- Cần trash.read để xem và trash.write để khôi phục/xóa khi hệ thống cho phép.

### Giải thích các nút và trường

- All Resources / Resource Filter: lọc nhóm tài nguyên có hỗ trợ xóa mềm.
- Danh sách bản ghi: loại, thời điểm xóa, người xóa và trạng thái lưu giữ.
- View Snapshot: kiểm dữ liệu đã lưu để đánh giá khôi phục.
- Restore: phục hồi bản ghi theo quy tắc xung đột của loại resource.
- Delete Forever: xóa vĩnh viễn sau xác nhận; khác với Restore.
- Refresh: tải lại danh sách sau khi thao tác ở chức năng nguồn.

### Ý nghĩa trạng thái

- Trong thùng rác: còn snapshot để phục hồi trong hạn lưu giữ.
- Đã khôi phục: tài nguyên rời thùng rác và có thể cần được bật lại thủ công.
- Đã xóa vĩnh viễn: không thể phục hồi từ Trash; cần backup độc lập nếu có.
- Conflict: tài nguyên gốc hoặc tên/key đã tồn tại, cần xử lý xung đột.
- Retention: thời gian giữ mặc định có thể là 30 ngày, phụ thuộc cấu hình hiện hành.

### Quy trình thao tác A–Z

1. Vào Thùng rác và chọn loại tài nguyên hoặc bộ lọc tương ứng.
2. Tìm bản ghi cần xử lý và kiểm tra thời gian, người thao tác cùng nội dung liên quan.
3. Chọn Khôi phục khi cần đưa tài nguyên về trạng thái hoạt động.
4. Kiểm tra xung đột hoặc bản ghi đã tồn tại trước khi xác nhận.
5. Chỉ chọn xóa vĩnh viễn nếu đúng bản ghi và đã xem xét chính sách lưu trữ.
6. Đối chiếu deleted by và thời gian để tránh chọn bản ghi có tên tương tự.
7. Nếu Restore bị từ chối, xem resource đã tồn tại, quyền ghi và điều kiện hồi phục.
8. Sau khôi phục, kiểm các liên kết tài nguyên phụ thuộc không bị mất.
9. Không dùng Delete Forever chỉ để dọn giao diện nếu chưa hết chính sách retention.

### Ví dụ vận hành

Ví dụ: xóa nhầm một addon. Tìm bằng Resource Filter, View Snapshot để đúng addon, nhấn Restore và kiểm lại danh sách addon. Nếu addon khôi phục ở trạng thái disabled, bật lại theo quy trình addon; Restore bản ghi không đồng nghĩa khởi chạy addon hoặc khôi phục tệp đã bị xóa bên ngoài.


### Xác minh kết quả

- Trở lại module gốc để xác nhận tài nguyên đã được phục hồi; kiểm tra nhật ký tác vụ.

### Xử lý lỗi thường gặp

- Nếu không thấy bản ghi, kiểm tra quyền, bộ lọc và giới hạn lưu giữ; dữ liệu đã bị xóa vĩnh viễn có thể không phục hồi.
- Không nhìn thấy record: kiểm filter, grant cho resource và thời hạn thùng rác.
- Restore yêu cầu bật addon lại: vào Addons xác minh và bật khi an toàn.
- Xóa vĩnh viễn thất bại: kiểm dữ liệu liên kết và quyền, không cố xóa trực tiếp DB.

### Checklist nghiệm thu

- Đã chọn đúng ID/resource và xem snapshot.
- Đã xác định tình trạng xung đột trước khi phục hồi.
- Nếu Delete Forever, đã có xác nhận và backup phù hợp.
- Đã kiểm trạng thái tại module nguồn, không chỉ xem toast.

### Cảnh báo an toàn

- Xóa vĩnh viễn là thao tác không thể đảo ngược từ thùng rác; sao lưu trước với dữ liệu quan trọng.

---

<a id="api"></a>

## Quản lý API

Đường dẫn: `/admin?tab=core&coreTab=guide&guide=api`
 
### Mục đích và phạm vi

Quản trị các tài nguyên, chính sách và quyền liên quan API theo chức năng đang được hệ thống công bố.


### Điều kiện chuẩn bị và quyền

- Cần api.read để xem và api.write để chỉnh sửa. Chỉ chủ tài khoản được tạo hoặc xoay khóa của mình sau khi xác thực trong vòng 5 phút.

### Giải thích các nút và trường

- New Key/Create Key: tạo API key tích hợp, nhập tên, hạn dùng và quota requests/minute (1–10.000 theo form).
- Scope: chọn phạm vi endpoint được phép; key không tự có toàn bộ quyền tài khoản.
- Owner filter / Status filter / Scope filter: lọc khóa theo chủ sở hữu, active/expired/revoked và quyền.
- Edit Settings: cập nhật cấu hình cho khóa được phép, không xuất lại plaintext cũ.
- Revoke: vô hiệu khóa bị lộ/không còn cần; không thể dùng lại sau thu hồi.
- Usage History: thống kê 24 giờ, biểu đồ theo giờ, request, error, avg latency.
- OpenAPI: tra tài liệu schema API được công bố trong /api/core/openapi.json.

### Ý nghĩa trạng thái

- Active: key chưa bị thu hồi và còn hạn nhưng request vẫn phải qua scope/grant.
- Expired: đã quá hạn, không nên chấp nhận xác thực.
- Revoked: bị thu hồi, không thể kích hoạt lại từ plaintext.
- Usage 0: chưa có request được ghi nhận trong khoảng báo cáo, không nhất thiết key lỗi.
- HTTP 401: thiếu/sai/hết key; 403: không đủ scope/permission; 429: chạm giới hạn.

### Quy trình thao tác A–Z

1. Mở Quản lý API để xem danh sách và trạng thái tài nguyên.
2. Kiểm tra thông tin endpoint, quyền truy cập, giới hạn và cấu hình hiện có.
3. Thêm hoặc cập nhật mục được giao diện hỗ trợ.
4. Rà soát phạm vi truy cập trước khi lưu.
5. Dùng yêu cầu thử nghiệm với tài khoản/khóa có quyền tối thiểu.
6. Theo dõi mã phản hồi và nhật ký để xác nhận cấu hình.
7. Xác minh loại key bạn tạo thuộc API Management/integration, không nhầm với khóa API cá nhân ở hồ sơ người dùng.
8. Trước khi lưu, ước tính request/minute theo tải thực và mức chặn phù hợp để không ảnh hưởng hệ thống.
9. Sao chép key vào kho bí mật của dịch vụ gọi API, tuyệt đối không vào JavaScript công khai hoặc query string.
10. Mở biểu đồ usage sau khi thử để xem số yêu cầu, lỗi và độ trễ; chỉnh quota khi có dữ liệu.
11. Nếu nghi lộ, thu hồi key cũ, tạo key thay thế rồi cập nhật consumer.

### Ví dụ vận hành

Ví dụ: tích hợp bot báo cáo chỉ xem sức khỏe hệ thống. Tạo key với scope đọc cần thiết, quota 60 request/phút và hạn dùng cụ thể trên tài khoản của bạn. Sao chép khóa ngay khi tạo (chỉ hiện một lần), cấu hình header X-API-Key ở backend của bot. Gửi request được phép và request ngoài scope để xác nhận từ chối, sau đó kiểm Usage History.


### Xác minh kết quả

- Kiểm tra yêu cầu hợp lệ thành công và yêu cầu không đủ quyền bị từ chối.

### Xử lý lỗi thường gặp

- Nếu API lỗi 401/403/429, kiểm tra thông tin xác thực, scope, grant, rate limit và URL.
- Không thấy raw key cũ: đúng thiết kế chỉ hiện một lần; cần tạo key mới/rotate.
- 403 khi key còn Active: kiểm scope endpoint và grant chủ sở hữu.
- 429: giảm tần suất gọi, thêm backoff hoặc điều chỉnh quota có kiểm soát.
- Không có Usage History: kiểm khoảng thời gian, owner và việc ghi metric.

### Checklist nghiệm thu

- Đã xác định owner và các scope tối thiểu cho tích hợp.
- Đã chọn expiry/quota hợp lý và lưu khóa an toàn chỉ ở lần hiển thị đầu.
- Đã thử request được phép và bị cấm để kiểm scope.
- Đã theo dõi errors/quota và có phương án revoke/rotate.

### Cảnh báo an toàn

- Không đưa API key vào URL hoặc mã frontend công khai; thay key khi nghi ngờ lộ.

---

<a id="webhooks"></a>

## Webhooks

Đường dẫn: `/admin?tab=core&coreTab=guide&guide=webhooks`
 
### Mục đích và phạm vi

Cấu hình việc gửi hoặc tiếp nhận sự kiện qua Webhook mà ISMD5 hỗ trợ.


### Điều kiện chuẩn bị và quyền

- Cần webhooks.read/webhooks.write; chuẩn bị HTTPS endpoint của đối tác và cơ chế xác minh chữ ký nếu được hỗ trợ.

### Giải thích các nút và trường

- Endpoint Name / URL: định danh và URL HTTP/HTTPS đích của ứng dụng nhận.
- Events (comma-separated) và Available Events: chọn chính xác loại sự kiện được phát.
- Timeout (1–30 giây): thời gian tối đa mỗi lần gửi.
- Maximum Attempts (1–10): số lần thử lại tối đa theo cấu hình.
- Enable Endpoint / Disable: tạm dừng hoặc cho phép gửi event tương ứng.
- Signing Secret: bí mật HMAC chỉ hiển thị một lần, phía nhận phải lưu để kiểm chữ ký.
- Test: phát thử theo giao diện khi được cấp quyền; tạo delivery mới chứ không bảo đảm nhận thành công.
- Delivery History: trạng thái queued/running/retry/delivered/failed/cancelled, số lần thử và duration.

### Ý nghĩa trạng thái

- Queued: đã ghi hàng đợi, chưa gửi đi.
- Running: worker đang gửi đến endpoint.
- Retry: lần gửi trước chưa thành công, sẽ thử lại trong giới hạn.
- Delivered: nhận kết quả thành công theo quy tắc gửi, không bảo đảm phía nhận xử lý nghiệp vụ xong.
- Failed/Cancelled: kết thúc thất bại hoặc bị hủy; xem lỗi chi tiết.
- Disabled: endpoint không phát sinh lần gửi mới nhưng các event cũ cần kiểm lịch sử riêng.

### Quy trình thao tác A–Z

1. Vào Webhooks, xem danh sách endpoint và sự kiện đang đăng ký.
2. Tạo hoặc chỉnh endpoint, chọn loại sự kiện cần xử lý.
3. Cấu hình xác thực và bí mật ký theo hướng dẫn của dịch vụ nhận.
4. Lưu và dùng thao tác kiểm tra/gửi thử nếu giao diện có.
5. Quan sát kết quả gửi, mã phản hồi và lịch sử thử lại.
6. Tắt endpoint không còn sử dụng.
7. So sánh event đã chọn với Available Events, tránh khai báo tên không tồn tại.
8. Kiểm consumer trả status thành công nhanh, chuyển xử lý dài sang hàng đợi nội bộ để tránh timeout.
9. Tạo Test và đối chiếu event ID, kết quả HTTP, thời điểm, attempts trong history.
10. Nếu muốn ngắt, Disable endpoint, theo dõi delivery cũ và khôi phục sau khi đã sửa lỗi.
11. Khi quay vòng signing secret, đồng bộ thay đổi phía nhận trước khi phát sự kiện tiếp.

### Ví dụ vận hành

Ví dụ: gửi sự kiện đơn hàng mới tới dịch vụ CRM. Nhập endpoint HTTPS do CRM quản lý, chọn đúng event được backend công bố, timeout 10 giây và attempts phù hợp, lưu bí mật HMAC an toàn. Ở server CRM kiểm chữ ký, timestamp và event ID để chống giả mạo/gửi trùng. Bấm Test, xem Delivery History rồi mới bật chính thức.


### Xác minh kết quả

- Đảm bảo phía nhận xác minh chữ ký, xử lý trùng sự kiện và trả phản hồi phù hợp.

### Xử lý lỗi thường gặp

- Nếu giao nhận thất bại, kiểm tra HTTPS, tường lửa, timeout, response code và secret.
- Delivery vẫn retry: kiểm HTTP status, DNS/TLS, timeout và firewall ở phía nhận.
- HMAC mismatch: kiểm secret, nguyên dạng payload và thuật toán xác minh của consumer.
- Test queued nhưng không gửi: kiểm worker, job backlog và tình trạng endpoint disabled.
- Nhận sự kiện trùng: xử lý idempotent theo event ID, không đơn giản tắt retry.

### Checklist nghiệm thu

- URL là endpoint tin cậy, không trỏ mạng nội bộ hoặc metadata service.
- Danh sách events tối thiểu và timeout/retry phù hợp.
- Signing secret đã được lưu tại phía nhận, có xác minh chữ ký và chống duplicate.
- Đã kiểm delivery status, HTTP response và hành vi của consumer.

### Cảnh báo an toàn

- Không cấu hình URL nội bộ hoặc endpoint không tin cậy; không tiết lộ bí mật ký.

---

<a id="jobs"></a>

## Tác vụ & Sự kiện

Các chức năng này nằm trong **Hệ thống → Tác vụ & lịch chạy → Trung tâm tác vụ**, tại **Hàng đợi hệ thống** và **Sự kiện hệ thống**. [Hướng dẫn Trung tâm tác vụ](ADMIN_SYSTEM_USER_GUIDE.md#21-trung-tâm-tác-vụ-hợp-nhất-v2)
 
### Mục đích và phạm vi

Theo dõi hàng đợi tác vụ nền và dòng sự kiện; xem lỗi, thử lại, hủy tác vụ và lọc theo request/correlation ID.


### Điều kiện chuẩn bị và quyền

- Cần jobs.read để xem, jobs.write để thực hiện các thao tác được cấp; xác định tác vụ có thể chạy lại an toàn.

### Giải thích các nút và trường

- Background Queue: bảng Job, State, Attempts, Run At, Last Error và nút Retry/Cancel khi được phép.
- Test Queue: gửi job thử có chủ đích để kiểm worker, không sửa dữ liệu nghiệp vụ.
- Refresh và Load More: cập nhật/truy vấn từng trang job.
- Event Timeline: truy sự kiện theo Event, Request ID, Correlation ID, Actor, Resource Type/ID và thời gian From–To.
- Apply Filters/Clear Filters: áp dụng/bỏ bộ lọc; Quick Search hỗ trợ điều tra nhanh.
- Event Details/Payload: dữ liệu sự kiện được lọc và đường liên kết sang resource liên quan.

### Ý nghĩa trạng thái

- Queued/Pending: đang chờ worker, không đồng nghĩa bị lỗi.
- Running: worker đang xử lý, có thể hết thời gian nếu phụ thuộc chậm.
- Failed: đã thất bại, đọc Last Error và Attempts trước khi retry.
- Completed/Success: worker xử lý xong; vẫn phải kiểm tác động nghiệp vụ.
- Cancelled: không tiếp tục nhận xử lý mới; side effect đã xảy ra trước hủy có thể vẫn tồn tại.

### Quy trình thao tác A–Z

1. Mở Hàng đợi hệ thống để xem trạng thái và danh sách tác vụ.
2. Lọc theo trạng thái, tên job, thời gian hoặc dấu vết yêu cầu khi có.
3. Mở chi tiết để xem số lần chạy, thời điểm thực hiện và lỗi gần nhất.
4. Với job thất bại, xác định nguyên nhân trước khi bấm Thử lại.
5. Chỉ hủy job khi hiểu tác động của việc dừng.
6. Tra dòng sự kiện bằng event, request ID hoặc correlation ID để đối chiếu.
7. Dùng Test Queue riêng khi muốn kiểm worker, không chạy lại job của khách hàng làm phép thử.
8. Trong Event Timeline, đặt From/To hẹp quanh lúc lỗi để tránh đọc nhầm bản ghi cũ.
9. Nếu có Correlation ID, dùng xuyên suốt từ HTTP request đến event và job xử lý.
10. Sau Retry, đối chiếu Attempts tăng đúng và Last Error được cập nhật; job accepted không phải success.

### Ví dụ vận hành

Ví dụ: tác vụ gửi webhook bị Failed sau ba lần thử. Lọc job theo loại và thời gian, kiểm Last Error (ví dụ kết nối bị từ chối), tra Correlation ID trong Event Timeline để tìm request tạo job. Sửa endpoint phía nhận rồi mới Retry một lần, xem trạng thái cuối và xác nhận sự kiện xuất hiện ở phía nhận.


### Xác minh kết quả

- Sau thao tác, theo dõi queued/running/success/failed và sự kiện tương ứng, không chỉ dựa vào thông báo đã nhận lệnh.

### Xử lý lỗi thường gặp

- Nếu hàng đợi dừng, kiểm tra Redis/worker, quyền và lỗi handler; không thử lại liên tục khi lỗi nguồn chưa được giải quyết.
- Job kẹt Pending: kiểm worker, Redis/Mongo và tình trạng module dependency.
- Retry báo không được phép: kiểm jobs.write và trạng thái job đã chuyển bởi worker khác.
- Event thiếu payload: có thể là chủ ý lọc dữ liệu; đối chiếu metadata được lưu.
- Không thấy job sau reload: kiểm phân trang, retention và bộ lọc.

### Checklist nghiệm thu

- Có Job ID và Correlation/Request ID đúng vấn đề.
- Đã phân biệt Pending, Running, Failed và Completed bằng timestamp hiện tại.
- Đã xác định retry có an toàn và không tạo side effect trùng.
- Đã kiểm kết quả ở module nguồn hoặc hệ thống nhận.

### Cảnh báo an toàn

- Tác vụ có thể thay đổi dữ liệu nhiều lần nếu không idempotent; kiểm tra trước khi retry.

---

<a id="modules"></a>

## Modules

Đường dẫn: `/admin?tab=core&coreTab=guide&guide=modules`
 
### Mục đích và phạm vi

Xem tình trạng của các module hệ thống, các phụ thuộc, cảnh báo và chính sách tự khôi phục có kiểm soát.


### Điều kiện chuẩn bị và quyền

- Cần modules.read; cần quyền ghi thích hợp khi điều chỉnh chính sách được hỗ trợ.

### Giải thích các nút và trường

- Health Summary: Healthy / Degraded / Disabled / Ready / Observing / Blocked by Dependency / Recovering.
- Danh sách Modules: tên, loại (core/addon), version, dependencies và trạng thái.
- Recheck: lấy lại trạng thái kiểm tra sức khỏe theo module.
- Health Details: nguyên nhân như Mongo disconnected, config chưa nạp, migration failed/drift, storage unavailable, realtime chưa khởi tạo.
- Circuit Breaker: cờ mở do lỗi lặp, giới hạn gọi phụ thuộc lỗi.
- Auto Recovery Policy: chỉ áp dụng các hành động được cấu hình và backend cho phép, không đồng nghĩa tự restart toàn bộ module.

### Ý nghĩa trạng thái

- Healthy/Ready: tín hiệu tốt ở thời điểm kiểm tra; vẫn cần readiness đầu-cuối với tính năng quan trọng.
- Observing: module đang theo dõi, chưa đủ tín hiệu kết luận.
- Degraded: hoạt động suy giảm, có thể vẫn phục vụ một phần.
- Blocked by Dependency: phụ thuộc như Mongo/Redis/storage chưa sẵn sàng.
- Recovering: hệ thống đang đánh giá phục hồi, chưa coi là Ready.
- Circuit Open: tự chặn gọi sau lỗi lặp để tránh khuếch đại sự cố.
- Disabled by Configuration: chủ động tắt, không giống crash.

### Quy trình thao tác A–Z

1. Mở Modules và xem thống kê healthy/degraded/disabled/blocked.
2. Kiểm tra module có lỗi cùng các dịch vụ phụ thuộc.
3. Mở thông tin module để xem nguyên nhân suy giảm, trạng thái kiểm tra và heartbeat.
4. Rà soát chính sách khôi phục tự động, trạng thái circuit breaker và lịch sử.
5. Chỉ kích hoạt biện pháp khắc phục ở module được hỗ trợ và sau khi kiểm tra rủi ro.
6. Đọc lại trạng thái và nhật ký sau xử lý.
7. So sánh module version và core version để phát hiện addon không tương thích.
8. Khi module Degraded, xem nguyên nhân chi tiết (config, permission, migration, storage, SMTP, realtime).
9. Giải quyết dependency gốc ở đúng trang chuyên trách rồi mới Recheck.
10. Theo dõi lịch sử trạng thái nếu module liên tục Recovering/Circuit Open.

### Ví dụ vận hành

Ví dụ: module Upload báo Blocked by Dependency vì object storage unavailable. Mở Storage để Test read/write/delete, kiểm credential và bucket. Sau khi sửa kết nối, quay lại Modules bấm Recheck; chỉ đánh giá hoàn tất nếu Upload Ready và thao tác tải lên thử thành công. Không restart app hàng loạt.


### Xác minh kết quả

- Xác nhận module đạt ready/healthy và các phụ thuộc không còn báo lỗi; riêng heartbeat không đảm bảo readiness.

### Xử lý lỗi thường gặp

- Nếu circuit breaker mở, xem nguyên nhân và thời gian khôi phục; kiểm tra Mongo, cache, storage hoặc cấu hình phụ thuộc.
- Module Disabled do cấu hình: kiểm feature flag và module settings, không coi là lỗi kết nối.
- Health Check Failed: đọc lỗi cụ thể và thời điểm mẫu, tránh dựa vào cache trạng thái cũ.
- Incompatible with Core: đối chiếu version/manifest addon trước khi nâng cấp.

### Checklist nghiệm thu

- Đã đọc nguyên nhân lỗi cụ thể chứ không chỉ màu badge.
- Đã xác định dependency và health của dịch vụ gốc.
- Đã kiểm recheck và thử nghiệp vụ thật sau sửa.
- Không ép Auto Recovery khi circuit vẫn bảo vệ dịch vụ đang lỗi.

### Cảnh báo an toàn

- Không ép khôi phục bằng cách bỏ qua cơ chế chặn lỗi hoặc thực hiện hành động rủi ro cao ở production.

---

<a id="cache"></a>

## Cache

Đường dẫn: `/admin?tab=core&coreTab=guide&guide=cache`
 
### Mục đích và phạm vi

Giám sát cache L1 nội bộ, Redis L2 và chỉ số hit/miss; tái dựng cache khi thay đổi dữ liệu cần đồng bộ.


### Điều kiện chuẩn bị và quyền

- Cần cache.read để xem và cache.write để tái dựng; hiểu phạm vi namespace và tải tăng sau khi xóa cache.

### Giải thích các nút và trường

- Driver: Redis hoặc memory fallback; Redis L2 chia sẻ giữa process, L1 memory là cache nội bộ nhanh.
- Namespace List: mỗi nhóm cache có Entries, Limit, Hit/Miss, Hit Rate, Evict/Expire và TTL.
- Realtime / Disabled: trạng thái cập nhật và backend cache hiện sử dụng.
- Rebuild Namespace: xóa và/hoặc tái tạo cache của một nhóm cụ thể.
- Rebuild All: xóa và nạp lại toàn bộ các cache lõi, có xác nhận.
- Redis Metrics: nếu bật, xem hit/miss/write/invalidation/latency của lớp L2 khi có dữ liệu.

### Ý nghĩa trạng thái

- Redis Up: đã kết nối tới Redis hiện tại, không khẳng định cluster HA.
- Memory Fallback: dùng RAM cục bộ vì Redis tạm không sẵn sàng hoặc chưa cấu hình; các process không chia sẻ cache.
- Hit Rate cao: phần lớn truy vấn được đáp ứng từ cache; vẫn cần xem stale data.
- Evict/Expire tăng: entry bị loại do giới hạn RAM hoặc TTL.
- Rebuild queued/success: chỉ tin trạng thái trả về của tác vụ thật và hiệu ứng sau cập nhật.

### Quy trình thao tác A–Z

1. Mở Cache để xem driver, trạng thái Redis, fallback, dung lượng và hit rate.
2. Kiểm tra từng namespace, số entry, TTL và các thống kê hit/miss.
3. Nếu thay đổi cấu hình hoặc dữ liệu khiến cache cũ, chọn chức năng rebuild phù hợp.
4. Đọc hộp thoại xác nhận trước khi làm mới toàn bộ core cache.
5. Chờ kết quả rebuild và kiểm tra lại cache/worker.
6. Chụp baseline hit/miss và Redis status trước khi rebuild để so sánh.
7. Ưu tiên Rebuild Namespace thay vì Rebuild All để tránh cache stampede.
8. Sau rebuild, truy cập chức năng thật và kiểm thời gian tải khi cache được nạp lại.
9. Nếu dùng nhiều VPS, kiểm từng instance có cùng cấu hình Redis và invalidation.

### Ví dụ vận hành

Ví dụ: sau đổi cấu hình menu, người dùng thấy bản cũ. Xác định namespace có liên quan trước, dùng Rebuild Namespace rồi kiểm hai phiên người dùng/instance. Nếu Redis đang memory fallback, cache ở process khác có thể chưa đồng bộ; xử lý Redis trước khi kết luận rebuild toàn hệ thống đã nhất quán.


### Xác minh kết quả

- Xác minh namespace được nạp lại, Redis kết nối đúng và dịch vụ trả dữ liệu cập nhật.

### Xử lý lỗi thường gặp

- Nếu hiển thị memory fallback, kiểm tra Redis, cấu hình driver và network trước khi cho rằng dữ liệu đã được chia sẻ giữa các VPS.
- Rebuild báo thành công nhưng dữ liệu cũ: kiểm nguồn Mongo/config, namespace hoặc L1 trên process khác.
- Hit Rate giảm mạnh sau Rebuild All: có thể là warmup bình thường; theo dõi tải DB.
- Redis timeout: kiểm mạng, kết nối và cấu hình driver, không chỉ tăng TTL.

### Checklist nghiệm thu

- Đã chọn namespace nhỏ nhất đủ giải quyết vấn đề.
- Đã kiểm Redis up hay memory fallback và ảnh hưởng multi-instance.
- Đã ước lượng tải DB khi xóa cache.
- Đã kiểm dữ liệu mới hiển thị sau rebuild, không chỉ toast.

### Cảnh báo an toàn

- Rebuild có thể tạo tải lên DB; tránh xóa toàn bộ cache liên tục trong giờ cao điểm.

---

<a id="database"></a>

## Database & Index Health

Đường dẫn: `/admin?tab=core&coreTab=guide&guide=database`
 
### Mục đích và phạm vi

Theo dõi sức khỏe MongoDB, số tài liệu, chỉ số, kết nối, các cảnh báo TTL và index còn thiếu.


### Điều kiện chuẩn bị và quyền

- Cần database.read để xem; thao tác sửa index yêu cầu quyền ghi và đánh giá tác động.

### Giải thích các nút và trường

- MongoDB Connection: trạng thái kết nối, ping và số kết nối hiện tại.
- Document Count / Storage Size / Index Size: kích thước và số lượng theo collection.
- Samples/Trends: mẫu định kỳ 5 phút và lịch sử 30 ngày nếu đã ghi đủ.
- Search Collections: lọc danh sách collection và xem index details.
- Index Health: Missing, TTL Drift, Conflicts, Extra Indexes Preserved.
- Repair Indexes: tạo index thiếu/sửa TTL trong phạm vi công cụ hỗ trợ, không tự xóa index lạ.
- 24h Growth: so mẫu hiện tại với khoảng 24 giờ trước, cần đủ lịch sử.

### Ý nghĩa trạng thái

- Connected/Offline: trạng thái của Mongo ở lần đo hiện tại.
- serverStatus Unavailable: tài khoản DB thiếu quyền đọc thống kê hoặc endpoint không sẵn sàng, không tự coi Mongo down.
- Missing: index cần thiết chưa có; TTL Drift: TTL khác cấu hình kỳ vọng.
- Conflict: index trùng tên/options, cần rà soát thủ công, không ép xóa.
- Extra Preserved: index bổ sung được giữ nguyên theo thiết kế.
- Operations/sec: cần ít nhất hai mẫu đo có khoảng thời gian, mẫu đầu chưa thể tính.

### Quy trình thao tác A–Z

1. Mở Database & Index Health.
2. Xem trạng thái kết nối, dung lượng, số tài liệu và kích thước index.
3. Đọc biểu đồ theo mẫu đo, tỷ lệ thao tác và tình trạng kết nối nếu có dữ liệu.
4. Kiểm tra cảnh báo index thiếu, sai TTL hoặc xung đột.
5. Chỉ chọn sửa index khi đã xem trước các thay đổi và tác động ghi.
6. Tải lại thông tin để đối chiếu sau khi thực hiện.
7. Tìm đúng collection trước khi kết luận thiếu index là nguyên nhân của slow query.
8. Nếu gặp TTL Drift, đọc thời hạn xóa tài liệu và tác động retention trước khi sửa TTL.
9. Với Conflicts, xem index name/keys/options; công cụ không tự xóa các index bổ sung.
10. Khi tính tăng trưởng 24 giờ, không nội suy nếu chưa đủ mẫu lịch sử.
11. Sau Repair Indexes, đối chiếu bảng index thực và Health/Jobs để biết thao tác hoàn tất.

### Ví dụ vận hành

Ví dụ: màn hình người dùng tải chậm và index health báo Missing. Xem collection tương ứng, mẫu truy vấn thực và tác động tạo index. Chụp trạng thái trước, dùng Repair Indexes khi đủ quyền và backup, theo dõi tiến trình, sau đó kiểm index đã tồn tại và latency truy vấn giảm. Nếu Conflict, dừng thay vì xóa index tự động.


### Xác minh kết quả

- Xác nhận trạng thái kết nối và index mong đợi; chỉ số tốc độ thao tác cần đủ hai lần lấy mẫu.

### Xử lý lỗi thường gặp

- Nếu serverStatus bị giới hạn, kiểm tra quyền tài khoản DB; nếu sửa index thất bại, xem kết quả và xung đột index hiện có.
- Database growth bị trống: chờ đủ tối thiểu 24 giờ dữ liệu; không phải lỗi phép đo.
- Index repair bị từ chối: kiểm quyền database.write, recent auth và conflict.
- Mongo connection up nhưng truy vấn chậm: kiểm query/index/CPU/IO, không chỉ số ping.

### Checklist nghiệm thu

- Đã kiểm kết nối và quyền đọc Mongo.
- Đã so collection/index đúng với mã nguồn hiện hành.
- Không sửa index khi đang thiếu backup hoặc không có khoảng an toàn.
- Đã đo lại query/latency và index health sau thao tác.

### Cảnh báo an toàn

- Không xóa index lạ hoặc sửa trực tiếp trên production khi chưa kiểm tra query plan, hiệu năng và bản sao lưu.

---

<a id="repair"></a>

## Repair

Đường dẫn: `/admin?tab=core&coreTab=guide&guide=repair`
 
### Mục đích và phạm vi

Dùng các công cụ sửa chữa có kiểm soát: quét trước, xem ứng viên, rủi ro và chỉ thực thi sau xác nhận.


### Điều kiện chuẩn bị và quyền

- Cần repair.read để xem trước và repair.write để chạy; sao lưu trước các tác vụ thay đổi dữ liệu.

### Giải thích các nút và trường

- Rescan: chỉ quét/đọc preview mới; mở màn hình không sửa dữ liệu.
- Tool List: tên công cụ, risk, trạng thái ready/degraded, số candidates và bản xem trước.
- Preview: liệt kê hoặc tóm tắt ứng viên xử lý như index thiếu, bản ghi auth hết hạn, file orphan.
- Run Tool: thực hiện thao tác đã được cấp phép sau xác nhận; có thể xóa dữ liệu vĩnh viễn.
- Risk: phân loại mức độ tác động trước khi cho chạy.
- Result: kết quả tổng hợp, thông tin thành công/thất bại và thời điểm xử lý.

### Ý nghĩa trạng thái

- Ready: công cụ có thể chạy với điều kiện hiện tại; không chứng nhận mọi dữ liệu đều an toàn để xóa.
- Degraded/Preview Error: chưa có bản xem trước đầy đủ, cần sửa nguyên nhân trước.
- Candidates=0: không có bản ghi đủ điều kiện theo bộ lọc hiện tại.
- Deletes Data: thao tác có thể phá hủy dữ liệu; yêu cầu backup và xác nhận mạnh.
- Completed: backend trả kết quả; phải Rescan và đối chiếu tình trạng thực.

### Quy trình thao tác A–Z

1. Mở Repair, hệ thống chỉ quét và lập preview chứ chưa thay đổi dữ liệu.
2. Nhấn Quét lại khi cần cập nhật trạng thái.
3. Đọc loại công cụ, mức rủi ro, số ứng viên và giải thích preview.
4. Chọn đúng công cụ sửa chữa đang hỗ trợ và xem hộp thoại xác nhận.
5. Thực thi một lần; kiểm tra kết quả thực và cảnh báo nếu có.
6. Quét lại hoặc mở module liên quan để xác nhận vấn đề đã được giải quyết.
7. Phân loại tool chỉ sửa metadata/index với tool xóa dữ liệu/tệp, không áp dụng một quy trình cho tất cả.
8. Với tool báo dữ liệu orphan, kiểm khả năng dữ liệu còn được tham chiếu bởi addon hoặc job đang chạy.
9. Nếu tool đang degraded, dừng ở bước preview, không tự tạo lệnh DB trực tiếp để vượt kiểm soát.
10. Sau chạy, đối chiếu số đối tượng đã xử lý, lỗi từng phần và các chức năng phụ thuộc.

### Ví dụ vận hành

Ví dụ: muốn dọn phiên xác thực hết hạn. Trước tiên vào Repair → Rescan, chọn đúng công cụ Expired Auth Cleanup, xem số ứng viên và thời hạn. Kiểm backup/ảnh hưởng người dùng, Run Tool một lần nếu đủ quyền, sau đó Rescan để xác nhận số ứng viên giảm. Không dùng công cụ sửa index để xóa index lạ không thuộc preview.


### Xác minh kết quả

- Xác nhận số lỗi giảm, module liên quan bình thường và không xuất hiện tác động ngoài dự kiến.

### Xử lý lỗi thường gặp

- Nếu công cụ degraded hoặc không ready, xem lỗi preview và quyền; không cố chạy cưỡng bức.
- Preview thay đổi trong lúc thao tác: quét lại và xác nhận ứng viên mới trước chạy.
- Kết quả partial/failed: ghi lại ID, xem Audit/Event/Logs và không tự lặp lệnh phá hủy.
- Không đủ quyền repair.write: yêu cầu đúng quyền chứ không chạy qua SSH để bỏ kiểm.

### Checklist nghiệm thu

- Đã đọc preview, số ứng viên, phạm vi và mức rủi ro của đúng công cụ.
- Đã có backup/restore plan nếu tool ghi/xóa.
- Đã xác nhận chính sách retention và người dùng bị ảnh hưởng.
- Đã Rescan/kiểm Logs và không chạy trùng.

### Cảnh báo an toàn

- Không coi quét preview là đã sửa xong; luôn có backup và kế hoạch hoàn nguyên với thao tác ghi.

---

<a id="storage"></a>

## Storage

Đường dẫn: `/admin?tab=core&coreTab=guide&guide=storage`
 
### Mục đích và phạm vi

Quản lý driver lưu trữ, kiểm tra S3/R2/MinIO, sao chép dữ liệu và các thao tác vòng đời tệp có kiểm soát.


### Điều kiện chuẩn bị và quyền

- Cần storage.read/write phù hợp. Chuẩn bị endpoint, bucket, vùng, khóa truy cập và backup tệp.

### Giải thích các nút và trường

- Storage Driver: local hoặc object storage S3/R2/MinIO; xem total files, uploads size và disk used.
- Access Key/Secret Key: cấu hình credential của bucket; để trống secret có thể giữ giá trị cũ.
- Test Read/Write/Delete: kiểm kết nối và quyền thao tác lên object tạm.
- Preview Copy Local: ước lượng file cần chuyển, xung đột và checksum trước khi copy.
- Copy: xếp hàng công việc chuyển tệp, bản local vẫn được giữ, không overwrite conflicts.
- Lifecycle Scan/Prepare: kiểm resource và tạo manifest/preview xử lý vòng đời.
- Lifecycle Commit/Rollback: áp dụng hoặc hoàn tác theo kế hoạch còn hiệu lực, có confirmation.
- Files by Namespace: xem tệp trong phạm vi namespace có quyền.

### Ý nghĩa trạng thái

- Local: tệp được lưu trên ổ đĩa/volume hiện tại; không tự chia sẻ giữa các VPS.
- Object Storage configured: cấu hình có mặt, chưa chắc Test thành công.
- Copy Queued/Running: công việc đang xử lý; chưa xóa bản local.
- Verified: checksum/đối chiếu thành công cho phạm vi cụ thể, không có nghĩa mọi tệp đã chuyển.
- Conflict/Skipped: file đã tồn tại hoặc không tương thích, cần xử lý riêng.
- Lifecycle Prepared: manifest được chuẩn bị, chưa xóa/thay đổi dữ liệu.
- Committed/Rolled Back: theo dõi trạng thái tác vụ và giới hạn có thể hoàn tác.

### Quy trình thao tác A–Z

1. Mở Storage, kiểm tra driver hiện tại, số tệp và dung lượng.
2. Khi cấu hình object storage, nhập thông số phù hợp rồi dùng Test read/write/delete nếu có.
3. Lưu cấu hình và xác nhận kết nối; ô secret bỏ trống có thể giữ giá trị đã cấu hình.
4. Dùng Preview copy trước khi Copy dữ liệu local; kiểm tra xung đột và checksum.
5. Theo dõi tác vụ sao chép trong Hàng đợi hệ thống cho tới khi hoàn tất.
6. Với thao tác lifecycle, tạo preview/plan, đánh giá phạm vi rồi mới xác nhận.
7. Kiểm chính xác loại storage được chuyển, nhất là uploads, addon-data và các file runtime khác có thể khác namespace.
8. Tạo test object tạm qua UI để xác nhận cả ghi, đọc, xóa trước khi lưu cấu hình cần sử dụng.
9. Khi copy, ghi lại job ID, thời gian, tổng file, số skipped/conflicts và lỗi checksum.
10. Với lifecycle, thực hiện Scan → Prepare → xem Manifest → xác nhận Commit, không bỏ bước Preview.
11. Trước Rollback, kiểm manifest còn hợp lệ và những file đã phát sinh kể từ lúc Commit.

### Ví dụ vận hành

Ví dụ: chuyển file upload lên R2 mà không làm mất ảnh cũ. Cấu hình bucket, Test Read/Write/Delete trước, Preview Copy để xem tổng file và conflicts. Copy khi đủ disk/network rồi theo dõi job cuối trong Jobs. Đối chiếu checksum và truy cập ảnh công khai/riêng đúng quyền; chỉ sau khi bảo đảm driver mới phục vụ chính xác mới lập kế hoạch dọn tệp local theo lifecycle riêng.


### Xác minh kết quả

- Kiểm tra checksum/tệp sau sao chép, khả năng truy cập và trạng thái job thay vì chỉ thông báo queued.

### Xử lý lỗi thường gặp

- Nếu lưu lỗi, kiểm tra credential, quyền bucket, vùng, endpoint và policy. Khi sao chép lỗi, kiểm tra job và tệp xung đột.
- S3/R2/MinIO Test failed: kiểm endpoint, region, bucket, secret, IAM và network.
- Copy queued lâu: kiểm worker/queue và quota/băng thông, không bấm Copy nhiều lần.
- Lifecycle conflict: đối chiếu manifest/version, không cưỡng bức xóa file ngoài scope.
- Ảnh không truy cập được sau đổi driver: kiểm backend proxy, access policy, URL và cache.

### Checklist nghiệm thu

- Đã backup bản local/manifest và kiểm bucket/credentials theo nguyên tắc quyền tối thiểu.
- Test Read/Write/Delete PASS, biết nơi file đang nằm và driver đang active.
- Copy hoàn tất và checksum phù hợp, conflicts đã được ghi nhận.
- Chưa xóa bản gốc trước khi kiểm đường dẫn và quyền truy cập trên frontend.

### Cảnh báo an toàn

- Chuyển driver hoặc xóa tệp có thể ảnh hưởng website; không xóa bản gốc trước khi xác minh toàn vẹn.

---

<a id="retention"></a>

## Data Retention

Đường dẫn: `/admin?tab=core&coreTab=guide&guide=retention`
 
### Mục đích và phạm vi

Quản lý thời gian lưu trữ của từng nhóm dữ liệu, xem ứng viên dọn dẹp và trạng thái lịch chạy.


### Điều kiện chuẩn bị và quyền

- Cần retention.read để xem và retention.write nếu thay đổi lịch hoặc chính sách; hiểu yêu cầu pháp lý, kiểm toán.

### Giải thích các nút và trường

- Data Groups: backup, audit, analytics, email history, system logs, core events, system tasks, security defense events, user security activity.
- Retention Days: số ngày lưu của từng nhóm, được giới hạn 1–3650.
- Cutoff: mốc thời gian dữ liệu cũ hơn có thể trở thành ứng viên xóa.
- Candidates/Estimated Reclaimable: số bản ghi và dung lượng ước tính có thể thu hồi.
- Scheduler: job dọn tự động, tình trạng enabled/disabled và lịch chạy.
- Save Retention: lưu số ngày mới sau validation.
- Clean Old Data Now: thực hiện cleanup thủ công với xác nhận xóa vĩnh viễn.

### Ý nghĩa trạng thái

- Candidates >0: có dữ liệu đủ điều kiện theo tính toán, chưa bị xóa.
- Estimated Reclaimable: ước tính không phải dung lượng chắc chắn giải phóng.
- Scheduler disabled/no job: không có lượt chạy định kỳ khả dụng cho nhóm đó.
- Retention updated: cấu hình đã được lưu, chưa có nghĩa dữ liệu cũ đã dọn.
- Cleanup completed: kiểm kết quả job và số bản ghi thực sự được xóa.

### Quy trình thao tác A–Z

1. Mở Data Retention để xem nhóm dữ liệu và thời hạn lưu.
2. Kiểm tra cutoff, số ứng viên, dung lượng có thể giải phóng và tác vụ scheduler.
3. Rà soát từng nhóm như audit, analytics, email history, system logs và jobs.
4. Chỉ điều chỉnh thời hạn hoặc thực thi cleanup theo chức năng và quyền được cung cấp.
5. Xác nhận khối lượng dọn dẹp và theo dõi job/log tới khi kết thúc.
6. Thử điều chỉnh một nhóm trước thay vì thay mọi retention cùng lúc.
7. Phân biệt lưu cấu hình với chạy dọn dữ liệu; Save không xóa bản ghi ngay.
8. Trước Clean Old Data Now, đọc rõ tên nhóm và mốc cutoff trong hộp thoại.
9. Sau dọn, xem nhóm đó có mẫu dữ liệu gần đây còn nguyên và tổng candidate giảm.
10. Xem lại Cron để tránh job riêng với policy cũ chạy ngoài mong đợi.

### Ví dụ vận hành

Ví dụ: log hệ thống chiếm nhiều Mongo storage. Xem System Logs hiện lưu bao nhiêu ngày, cutoff, candidates và ước tính dung lượng. Đối chiếu nhu cầu điều tra sự cố đang mở, đặt retention đủ dài, Save. Nếu đã có backup và được phép, Clean Old Data Now. Kiểm log còn trong thời hạn giữ và xem storage sau cleanup.


### Xác minh kết quả

- Kiểm tra dữ liệu trong phạm vi cần giữ vẫn còn; đối chiếu dung lượng hoặc số bản ghi sau dọn dẹp.

### Xử lý lỗi thường gặp

- Nếu không có ứng viên, kiểm tra cutoff, lịch chạy và điều kiện giữ; nếu job lỗi, xem hàng đợi tác vụ.
- Dữ liệu không giảm sau Save: phải chờ scheduler hoặc chạy cleanup hợp lệ.
- Candidates bằng 0: kiểm cutoff/timezone, dữ liệu có thật và job retention gần nhất.
- Cleanup báo lỗi: xem Jobs, Mongo timeout, lock và quyền, không chạy lặp liên tiếp.

### Checklist nghiệm thu

- Đã hiểu loại dữ liệu và nghĩa vụ lưu giữ/kiểm toán.
- Giá trị retention trong khoảng 1–3650 ngày, cutoff phù hợp.
- Có backup nếu thực hiện cleanup và không đang điều tra sự cố.
- Đã kiểm job/scheduler, số bản ghi còn lại và dữ liệu quan trọng.

### Cảnh báo an toàn

- Dọn dẹp dữ liệu có thể không đảo ngược. Giữ backup phù hợp và không làm mất nhật ký bắt buộc.

---

<a id="migrations"></a>

## Migrations

Đường dẫn: `/admin?tab=core&coreTab=guide&guide=migrations`
 
### Mục đích và phạm vi

Theo dõi lịch sử migration, pending, failed và checksum drift; chạy hoặc hoàn tác migration có kiểm soát.


### Điều kiện chuẩn bị và quyền

- Cần migrations.read/write, backup DB, biết phiên bản mã đang chạy; nên chặn worker ghi khi quy trình yêu cầu.

### Giải thích các nút và trường

- Overview: Total Migrations, Pending, Failed và Checksum Drift.
- Danh sách migration: ID/thứ tự, description, execution time, checksum và trạng thái.
- Apply Pending Migrations: áp dụng lần lượt các migration chưa chạy sau kiểm tra.
- Apply (từng migration): thực hiện migration đơn theo quyền và thứ tự cho phép.
- Rollback Last Migration: chỉ hoàn tác migration cuối đã áp dụng nếu backend hỗ trợ.
- Confirmation: yêu cầu xem cảnh báo, xác thực mạnh hoặc nhập chuỗi xác nhận cho rollback rủi ro.

### Ý nghĩa trạng thái

- Pending: tồn tại trong source nhưng chưa áp dụng vào DB.
- Applied: mã migration đã được ghi nhận thành công theo lịch sử.
- Failed: một migration lỗi; có thể để lại ảnh hưởng một phần ngoài transaction.
- Checksum Drift: source migration hiện tại khác bản từng áp dụng, cần điều tra, không sửa hash để che.
- Rollback Complete: trạng thái history đổi, nhưng dữ liệu được người dùng ghi sau migration có thể không quay về.

### Quy trình thao tác A–Z

1. Mở Migrations, xem tổng số, pending, failed và checksum drift.
2. Đọc mô tả, checksum và trạng thái của từng migration.
3. Xác minh bản sao lưu và ứng dụng đúng revision trước khi Apply pending.
4. Chỉ chạy migration được hỗ trợ sau khi kiểm tra rủi ro.
5. Nếu cần rollback migration cuối, xem cảnh báo và đánh giá phần thay đổi đã áp dụng.
6. Đối chiếu trạng thái migration và health sau thao tác.
7. Đọc ID và checksum của từng migration; tránh áp dụng migration từ nhánh code khác runtime.
8. Xác minh dựa trên thử nghiệm staging nếu migration có thể mất dữ liệu hoặc chuyển schema rộng.
9. Với Apply Pending, đảm bảo thứ tự được backend xác lập thay vì chọn thủ công để bỏ qua dependency.
10. Trước Rollback Last, kiểm có giao dịch mới dựa vào schema hiện tại và tác động khi quay lại.
11. Sau thao tác, kiểm bảng migration, tình trạng DB index, và các luồng nghiệp vụ có dữ liệu thực.

### Ví dụ vận hành

Ví dụ: sau cập nhật xuất hiện Pending cho một migration tạo trường mới. Kiểm source SHA cùng DB, sao lưu trước, xem worker ghi dữ liệu vào trường đó chưa. Áp dụng migration khi đã có cửa sổ an toàn, chờ kết quả và thử chức năng. Nếu Checksum Drift xuất hiện, dừng deploy và đối chiếu commit migration, không nhấn Rollback tùy tiện.


### Xác minh kết quả

- Xác nhận tất cả migration mục tiêu hoàn tất và không có drift mới; kiểm tra nghiệp vụ chịu ảnh hưởng.

### Xử lý lỗi thường gặp

- Nếu checksum drift, dừng và đối chiếu mã nguồn migration với lịch sử; không sửa checksum thủ công để bỏ qua lỗi.
- Failed giữa chừng: xác định trạng thái ghi từng phần, backup/transaction và quy trình tiếp tục riêng.
- Checksum Drift: so mã migration nguồn/historical checksum và commit, không sửa checksum trong DB để bỏ lỗi.
- Rollback unavailable: migration có thể không reversible, dùng restore có kiểm soát thay vì tự lệnh DB.

### Checklist nghiệm thu

- Đã đồng bộ mã migration với exact release SHA.
- Có bản sao lưu DB và phương án restore độc lập.
- Đã xem thứ tự, dependency, trạng thái worker và tác động khi ghi.
- Không còn Failed/Drift ngoài dự kiến sau thao tác, đã thử chức năng bị ảnh hưởng.

### Cảnh báo an toàn

- Rollback migration không đảm bảo khôi phục dữ liệu nếu đã có ghi mới; cần backup và kế hoạch restore độc lập.

---

<a id="features"></a>

## Feature Flags

Đường dẫn: `/admin?tab=core&coreTab=guide&guide=features`
 
### Mục đích và phạm vi

Quản lý feature flags theo trạng thái bật/tắt, tỷ lệ rollout, vai trò và danh sách người dùng được phép.


### Điều kiện chuẩn bị và quyền

- Cần features.read/write; chuẩn bị kế hoạch rollout và phương án tắt nhanh.

### Giải thích các nút và trường

- Danh sách Feature Flags: tên, mô tả, state, rollout và quy tắc đối tượng.
- Enabled/Disabled: công tắc bật/tắt tính năng đã được code hỗ trợ.
- Rollout Percentage: phần trăm đối tượng đủ điều kiện được bật, phân bổ xác định theo ID.
- Allowed Roles: chỉ những vai trò đã chọn có thể được xét nhận rollout.
- Explicit Users: danh sách user ObjectId phân tách bằng dấu phẩy hoặc dòng mới.
- Create/Edit/Save Flag: thêm hoặc cập nhật cấu hình cờ.
- Delete: chuyển cờ vào Thùng rác (soft-delete), không xóa code tính năng.

### Ý nghĩa trạng thái

- Enabled 100%: tính năng được bật cho mọi đối tượng qua điều kiện role/user và quyền độc lập.
- Disabled: code kiểm feature flag có thể tắt hành vi, nhưng không thu hồi session hay quyền dữ liệu.
- Partial Rollout: chỉ tập người dùng xác định theo thuật toán được bật.
- Explicit Users: ngoại lệ được phép khi backend hỗ trợ, cần thử trực tiếp bằng tài khoản tương ứng.
- Trashed: cờ không còn trong danh sách hoạt động; có thể phục hồi từ Trash nếu hỗ trợ.

### Quy trình thao tác A–Z

1. Mở Feature Flags và tìm cờ của tính năng muốn quản lý.
2. Xem mô tả, trạng thái, % rollout, vai trò và người dùng được phép.
3. Tạo hoặc chỉnh sửa cờ qua các trường mà biểu mẫu hỗ trợ.
4. Bắt đầu với phạm vi nhỏ, ví dụ tài khoản thử hoặc một tỷ lệ rollout thấp.
5. Lưu, xác nhận và kiểm tra giao diện/tính năng bằng tài khoản đủ và không đủ điều kiện.
6. Tăng dần phạm vi hoặc tắt cờ khi gặp lỗi.
7. Đọc kỹ lựa chọn roles/explicit users; rollout không cấp thêm permission API.
8. Dùng cohort nhỏ và ghi lại thời điểm bật để truy Log/Incident khi cần.
9. Không xóa flag đang được code tham chiếu khi chưa đánh giá giá trị mặc định nếu thiếu flag.
10. Sau điều chỉnh %, xác nhận mẫu user thử ổn định, không trộn với cache trình duyệt/session cũ.

### Ví dụ vận hành

Ví dụ: ra mắt tính năng mới cho 5% user. Tạo flag theo đúng key mà code sử dụng, enabled=true, rollout=5, thêm tài khoản thử. Test user thuộc cohort thấy chức năng, user ngoài cohort không thấy. Giám sát Incidents/Logs rồi tăng dần lên 25%, 50%, 100% nếu ổn; khi có lỗi giảm rollout hoặc disable mà không cần sửa source gấp.


### Xác minh kết quả

- Kiểm tra tập người dùng dự kiến được bật và số liệu lỗi trong log; xác nhận đối tượng ngoài rollout không bị ảnh hưởng.

### Xử lý lỗi thường gặp

- Nếu người dùng không thấy tính năng, kiểm tra role, danh sách user, tỷ lệ rollout và trạng thái cờ.
- Tỷ lệ rollout không đúng số lượng mong đợi ở nhóm nhỏ: phân bổ xác định có dao động mẫu, không phải chia đúng từng nhóm 100 user.
- User có flag nhưng API 403: grant backend vẫn kiểm độc lập, xem Permissions.
- Flag bị đưa vào Trash: kiểm restore hoặc fallback code trước khi tạo key trùng.

### Checklist nghiệm thu

- Key flag tương ứng chính xác với mã nguồn có tích hợp flag.
- Đã xác định vai trò, user allowlist và tỷ lệ rollout.
- Đã thử cả tài khoản có quyền/không có quyền để tránh lộ tính năng.
- Có phương án tắt nhanh và giám sát lỗi trước khi mở rộng.

### Cảnh báo an toàn

- Flag chỉ điều khiển chức năng đã được code hỗ trợ; không thay thế migration, deploy hay cơ chế phân quyền bảo mật.

---

<a id="incidents"></a>

## Incidents

Đường dẫn: `/admin?tab=core&coreTab=guide&guide=incidents`
 
### Mục đích và phạm vi

Theo dõi sự cố theo mức nghiêm trọng, số lần lặp và trạng thái mở/đã xử lý/bỏ qua.


### Điều kiện chuẩn bị và quyền

- Cần incidents.read để xem và incidents.write để đổi trạng thái; xác định người phụ trách xử lý sự cố.

### Giải thích các nút và trường

- Status Filter: All/Open/Resolved/Ignored.
- Severity Filter: lọc mức nghiêm trọng cần ưu tiên.
- Incident List: fingerprint/nhóm lỗi, lần xuất hiện, last seen và trạng thái.
- View Sample: xem ví dụ lỗi và metadata đã được lọc để điều tra.
- Resolve: đánh dấu đã xử lý sau khi xác minh nguyên nhân thực sự hết.
- Ignore: bỏ qua incident đã đánh giá không yêu cầu hành động, khác với sửa lỗi.
- Reopen: mở lại cảnh báo khi lỗi tái phát.

### Ý nghĩa trạng thái

- Open: sự cố cần xử lý hoặc điều tra; không phải lỗi mới đều nghiêm trọng ngang nhau.
- Resolved: trạng thái vận hành do thao tác hoặc bộ đánh giá cập nhật, không chứng minh không tái diễn.
- Ignored: đã cho phép bỏ qua ở dashboard, lỗi nguồn vẫn có thể tồn tại.
- Severity: mức tác động/ưu tiên của cảnh báo; cần so số lần xảy ra và xu hướng.
- Count/Last Seen: số lần lỗi nhóm fingerprint được ghi, không nhất thiết số người bị ảnh hưởng.

### Quy trình thao tác A–Z

1. Mở Incidents và lọc theo trạng thái hoặc mức nghiêm trọng.
2. Xem loại sự cố, số lần xuất hiện, lần cuối và mẫu lỗi.
3. Tra request ID, nguồn và log liên quan để xác định nguyên nhân gốc.
4. Khắc phục nguyên nhân bằng module thích hợp.
5. Chỉ đánh dấu Resolved sau khi đã xác nhận lỗi không tái diễn.
6. Dùng Ignore với cảnh báo đã đánh giá; Reopen khi sự cố xuất hiện lại.
7. Ưu tiên incident có Severity cao, Count tăng nhanh hoặc Last Seen mới nhất.
8. So fingerprint và Sample để tránh điều tra nhiều bản ghi cùng nguyên nhân.
9. Ghi lại cách khắc phục và phiên bản bị ảnh hưởng trước khi đổi trạng thái.
10. Sau Resolve, đặt thời gian theo dõi và Reopen ngay nếu xuất hiện lại.

### Ví dụ vận hành

Ví dụ: Incident cảnh báo kết nối SMTP thất bại 12 lần trong 30 phút. Xem Sample để lấy request/correlation ID và thời điểm, chuyển sang Health SMTP và Outbox để xác minh. Sửa credential/provider, gửi email thử, quan sát log không còn lỗi. Sau đó mới Resolve. Nếu tái phát, Reopen và gắn với release/host change.


### Xác minh kết quả

- Kiểm tra số lượng sự cố mở và theo dõi log/health sau xử lý, không dùng việc đổi trạng thái làm bằng chứng sửa lỗi.

### Xử lý lỗi thường gặp

- Nếu sự cố tái diễn, mở lại và đối chiếu dấu vết với thời điểm deploy, cache và các dịch vụ phụ thuộc.
- Resolve rồi vẫn thấy cảnh báo: lỗi mới có thể tạo/reopen incident; kiểm thời điểm và fingerprint.
- Không có Sample: dữ liệu nhạy cảm có thể bị lọc/retention, tra Logs theo thời gian.
- Nhiều incident tương tự: kiểm cùng dependency và bản release trước khi xử từng cái.

### Checklist nghiệm thu

- Đã xác định mức độ tác động và số lần lặp thực tế.
- Đã tìm nguyên nhân gốc từ Logs, Health, Jobs hoặc module liên quan.
- Đã kiểm bản thử thật sau khắc phục và theo dõi thời gian phù hợp.
- Không Ignore incident quan trọng chỉ để làm đẹp dashboard.

### Cảnh báo an toàn

- Không bỏ qua cảnh báo nghiêm trọng chỉ để làm sạch dashboard; lưu bằng chứng khi xử lý sự cố.

---

## Quy tắc cập nhật tài liệu

Khi thêm tab `coreTab`, bổ sung 10 trường `summary`, `prepare`, `controls`, `states`, `steps`, `scenario`, `check`, `fix`, `checklist`, `warning` tại cùng ID trong cả vi và en, cập nhật bài test `test/unit/core-help.test.js`, giữ navigation `App.navigate` và lọc bằng grant.

Nội dung hướng dẫn là tài liệu đào tạo, không phải bằng chứng hệ thống production đã cấu hình hoặc đã thử nghiệm thành công các thành phần như HA multi-VPS, object storage, provider hay migration.

Các mục Docker, Full CI, Backups, Cron và Logs nằm ở **Hệ Thống** riêng: `docs/ADMIN_SYSTEM_USER_GUIDE.md`.

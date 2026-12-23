# Ticket hỗ trợ / Support tickets

## Tiếng Việt

Chọn một chủ đề trên trang tổng quan để lọc hướng dẫn hoặc mở câu hỏi thường gặp ngay tại đây. Dùng **Xóa bộ lọc** để trở về danh sách đầy đủ. Trên màn hình nhỏ, chọn tiêu đề trên thẻ ticket để xem trao đổi. **Đến khung trả lời** đưa bạn đến trình soạn khi hội thoại còn cho phép phản hồi.

Khi nhân viên chọn **Ghi chú nội bộ**, khung soạn đổi màu và nút gửi chuyển thành **Lưu ghi chú nội bộ**. Cả nội dung lẫn ảnh của ghi chú chỉ hiển thị với nhân viên có quyền. Muốn trả lời người gửi, chọn **Phản hồi công khai** và kiểm tra lại nội dung trước khi gửi.

**Trung tâm hỗ trợ** tại `/support` mở công khai hướng dẫn, tìm kiếm và lọc FAQ theo chủ đề, cùng các kênh liên hệ. Ticket của tôi nằm tại `/support/tickets`, với địa chỉ riêng cho từng ticket. Khách không vào được tài khoản có thể xác minh email từ mục Liên hệ hỗ trợ.

Người dùng mở **Hỗ trợ** từ menu tài khoản, gửi tiêu đề, danh mục, nội dung và tối đa 5 ảnh JPEG, PNG hoặc WebP, mỗi ảnh tối đa 10 MiB. Sau khi tạo, mã ticket xuất hiện trong danh sách và email xác nhận. Khi đội hỗ trợ phản hồi công khai, hệ thống gửi email và thông báo trong ứng dụng. Ảnh được xem trực tiếp trong ticket theo quyền truy cập.

Admin và Moderator có quyền `support.write` dùng **Admin Dashboard → Hỗ trợ**. Hàng chờ có bộ lọc trạng thái, danh mục, ưu tiên và người phụ trách. Tìm chính xác bằng mã ticket. Người xử lý có thể áp dụng mẫu trả lời nhanh, gửi phản hồi công khai hoặc ghi chú nội bộ có nhắc nhân viên, giao lại ticket và chuyển trạng thái. Hệ thống lưu lịch sử xử lý và ghi audit cho thay đổi quản trị. Thao tác gộp đóng ticket nguồn và liên kết với ticket đang hoạt động của cùng người gửi, giữ nguyên cả hai lịch sử.

Khung soạn ticket dùng CKEditor. Admin có thanh công cụ mở rộng. Moderator, người dùng và khách đã xác minh có định dạng cơ bản. Nút chọn ảnh trong khung soạn dùng cùng vùng đính kèm riêng tư của ticket. Trong **Hỗ trợ → Câu hỏi thường gặp** và **Hỗ trợ → Hướng dẫn**, Admin có thể tạo, sửa và xóa nội dung. Lưu sẽ xuất bản ngay. Có thể nhập một hoặc cả hai ngôn ngữ.

Trong **Cài đặt hỗ trợ**, Admin chọn người nhận thông báo trong ứng dụng, email và chuyển cấp. Mỗi kênh có chế độ tất cả nhân viên đủ quyền hoặc danh sách chỉ định. Xem danh sách nhận trước khi lưu. Danh mục có thể được gán một nhóm xử lý tự động. Khi nhóm không có người đủ quyền, ticket vào hàng chờ chưa phân công. Hệ thống nhắc trong ứng dụng ở mốc 75% thời hạn phản hồi đầu tiên và chuyển cấp khi quá hạn. Ticket đã giải quyết tự đóng sau thời hạn đã cấu hình. Người gửi có thể mở lại trước lúc đóng và đánh giá từ 1 đến 5.

Mục **Báo cáo** lọc theo ngày tạo, danh mục và người phụ trách hiện tại. Thời gian phản hồi đầu tiên tính từ lúc tạo đến phản hồi công khai đầu tiên của nhân viên. Thời gian giải quyết tính đến lần đánh dấu giải quyết gần nhất của ticket đang ở trạng thái đã giải quyết hoặc đã đóng. Ticket nguồn đã gộp được loại khỏi báo cáo.

Từ màn hình đăng nhập, chọn **Không đăng nhập được?** và xác minh email. Điền mã ticket đã có để nhận liên kết vào hội thoại tương ứng. Liên kết yêu cầu mới hoặc khôi phục có hiệu lực 30 phút. Liên kết cập nhật ticket có hiệu lực 7 ngày. Mỗi liên kết dùng một lần và tạo phiên hỗ trợ giới hạn trong 24 giờ. Phiên này chỉ có quyền với ticket đã xác minh. Sau khi xác minh, khách có thể đính kèm ảnh khi tạo yêu cầu hoặc gửi phản hồi ngay trong phiên hỗ trợ.

Thư hỗ trợ có mã yêu cầu, danh mục, trạng thái hiện tại, thời điểm hoạt động và nút mở ticket. Tiêu đề do người dùng nhập, trao đổi và ảnh được xem trong ticket. Mẫu mặc định Việt–Anh có thể xem trước trong Studio. Thư hỗ trợ xuất hiện trong **Lịch sử gửi email**. Lỗi tạm thời được thử lại trong hàng đợi. Kiểm tra trạng thái SMTP và địa chỉ HTTPS của instance khi cần xử lý lỗi. Ảnh đính kèm lưu riêng trong MongoDB, vì vậy hãy đưa dữ liệu ticket và ảnh vào cùng quy trình sao lưu. Tệp tải lên chưa gắn với ticket hết hạn sau một giờ. Migration tạo chỉ mục và giữ dữ liệu khi rollback.

## English

Select a topic on the overview to filter guides, or expand an FAQ directly on the page. Clear the filters to see the full list. On small screens, open a ticket by selecting the title on its card. **Go to reply** moves focus to the composer when replies are available.

Selecting an internal note changes the composer color, displays the audience and changes the action to **Save internal note**. Only authorized staff can see the note and its attachments. To respond to the requester, choose a public reply and review the content before sending.

The **Support center** at `/support` offers public guides, searchable FAQs by topic, and contact options. My tickets lives at `/support/tickets`, with a direct URL for each ticket. Use Contact support to find email verification when you cannot sign in.

Open **Support** from the account menu to submit a subject, category, message and up to five JPEG, PNG or WebP images per message, each up to 10 MiB. The ticket number appears in the list and confirmation email. Public staff replies send an email and an in-app notification. Access to images follows the ticket permissions.

Admins and Moderators with the `support.write` grant use **Admin Dashboard → Support**. Staff can filter by status, category, priority and assignee, or find an exact ticket number. Staff can use quick replies, send public replies or internal notes that mention staff, assign tickets and change status. Administrative changes are audited. Merging closes the source ticket and links it to an active ticket from the same requester while retaining both histories.

Ticket composers use CKEditor. Admins get the extended toolbar. Moderators, users and verified guests get basic formatting. The editor's image picker uses the ticket's private attachments. Admins can add, edit and delete entries under **Support → Frequently asked questions** and **Support → Guides**. Saving publishes the entry immediately. One or both languages may be supplied.

In **Support settings**, Admins select the in-app, email and escalation audiences. Each audience can use all eligible staff or a selected list. The form previews the selected recipients. Categories may assign tickets automatically from an eligible team. Tickets without an eligible assignee enter the unassigned queue. The system sends an in-app reminder at 75% of the first-response deadline and escalates overdue tickets. Resolved tickets close after the configured period. Requesters can reopen resolved tickets before closure and submit a rating from one to five.

Reports filter by creation date, category and current assignee. First response measures from creation to the first public reply by staff. Resolution measures to the latest resolved timestamp for tickets currently resolved or closed. Merged source tickets are excluded.

On the sign-in page, choose **Can't sign in?** and verify an email address. To recover an existing guest conversation, enter its ticket code. Initial and recovery links are valid for 30 minutes. Guest ticket updates contain links valid for seven days. Links are single-use and create a 24-hour session limited to the verified ticket. After verification, guests can attach screenshots when creating or replying to a ticket.

Support mail includes the ticket number, category, current status, activity time and a button to open the ticket. View the requester’s subject, conversation and images in the ticket. Preview the English and Vietnamese defaults in Studio. Support messages appear in **Email delivery history**. The existing outbox retries transient SMTP errors. Check the instance HTTPS URL and SMTP configuration when troubleshooting. Private images are stored in MongoDB and belong in the same backup as tickets. Unattached uploads expire after one hour. The migration creates indexes and retains support data during rollback.

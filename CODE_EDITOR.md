# Code Editor

Open Admin → Advanced System → Code editor at /admin?tab=core&coreTab=codeEditor.

Use **Files** for the folder tree, uploads and draft archives. A dot next to the tab name marks unsaved edits. **File actions** contains comparisons, history, Git Blame and reload. On a phone, open **More** first. **Releases** groups the available verification, publishing and history actions.

1. Open and edit the source files you need in separate tabs.
2. Save each edited tab. Save writes only your private draft.
3. Inspect Changed files for the saved additions, modifications and deletions.
4. Select the files to send. Open Push GitHub, check the destination and diff, then confirm one commit and pull request.
5. The host checks the candidate. GitHub CI must pass before merge.
6. Production uses the existing deployment pipeline. Wait for the verified deployed state and check the changed behavior. Release history keeps receipts and opens eligible rollback candidates in Update Management.

Use / and each folder name in the breadcrumb to jump to an ancestor without closing your file tabs. Source conflicts require preserving the draft and comparing with the deployed file.

See [operational limits and recovery](docs/CODE_EDITOR_PUBLISH.md).

## Hướng dẫn nhanh

Mở **Tệp** để duyệt cây thư mục, tải tệp lên hoặc tải ZIP bản nháp. Dấu chấm bên cạnh tên tab báo có chỉnh sửa chưa lưu. **Thao tác tệp** gồm so sánh, lịch sử, Git Blame và đọc lại tệp. Trên điện thoại, chọn **Thêm** trước. Menu **Phát hành** hiển thị các lệnh kiểm tra, gửi bản nháp và xem lịch sử theo quyền của bạn.

Vào Quản trị → Hệ thống nâng cao → Trình chỉnh sửa mã nguồn. Mở các file trong nhiều tab, chỉnh sửa rồi lưu từng file. Lưu chỉ cập nhật bản nháp riêng. Chọn các tệp muốn gửi trong danh sách thay đổi. Bấm Push GitHub, kiểm tra kho, nhánh và nội dung rồi xác nhận. Chờ kiểm tra, merge và trạng thái Đã triển khai trước khi kiểm tra kết quả trên production.

Bấm dấu / để về thư mục gốc, hoặc tên thư mục trong đường dẫn để về thư mục cha. Nếu có xung đột với phiên bản đang triển khai, giữ lại nội dung cần thiết trước khi dùng chức năng lấy file đang triển khai.

### Terminal trên điện thoại

Khởi động môi trường, chạm vào terminal và chạy `nano path/to/file.js`. Để lưu trong nano, chạm **Ctrl**, nhập **O**, nhấn Enter. Sau đó chạm **Ctrl** và nhập **X** để thoát. Nhập file về bản nháp rồi kiểm tra thay đổi trước khi bấm Push GitHub.

### Xem trước trực tiếp

Khi máy chủ đã bật tính năng, mở **Xem trước trực tiếp**, chờ sẵn sàng rồi bấm **Mở bản xem trước**. Cửa sổ riêng tự tải trang sau khi bản nháp đã lưu được đồng bộ. Dùng dữ liệu thử trong phiên. Bấm **Áp dụng Docker** khi đã xem xong để kiểm thử bản nháp trước khi phát hành công khai. [Chi tiết vận hành](docs/CODE_EDITOR_PUBLISH.md#xem-trước-riêng)

### Bảo vệ tab khi giải quyết xung đột

**Dùng bản hệ thống** chỉ thay tệp đã chọn. Tab khác vẫn giữ nội dung, vị trí con trỏ và các bước hoàn tác. Nếu có chỉnh sửa chưa lưu, bấm **Tải bản đang chỉnh** trong khung so sánh và kiểm tra bản sao trước khi nạp lại. Khi gõ trong lúc chờ, bản đã lưu trên máy chủ có thể đã thay đổi. Kiểm tra lại rồi bật tự lưu nếu cần.

**Use deployed** replaces just the selected file. For unsaved or concurrent edits, use **Download my edits** in the comparison, verify your copy, and check the saved version before reloading or enabling autosave again. If the file was removed upstream, only its unmodified tab closes.

### Tìm và thay theo nội dung

Chọn **Nội dung**. Mặc định bỏ qua hoa thường. Bật **Phân biệt hoa thường** để chỉ khớp đúng cách viết. Bấm kết quả để mở tệp tại vị trí khớp. Khi thay, duyệt số vị trí, số tệp và từng khác biệt. Khi tắt biểu thức chính quy, `$` và `.` là ký tự thường. Nội dung thay luôn được chèn nguyên văn. Để trống nội dung thay nếu muốn xóa phần khớp. Thu hẹp kết quả chưa đầy đủ trước khi thay.

**Content search** ignores case by default. Turn on **Match case** for exact capitalization. Open a hit at its line and column. Check the counts and expand each diff before replacing. The replacement is literal and an empty string removes the matched text. Narrow incomplete results first.

### Thay nhiều tệp và hoàn tác

Kiểm tra từng khác biệt trước khi xác nhận. Bản xem trước có hiệu lực 15 phút. Nếu một tệp đổi, so sánh rồi tìm lại. Sau khi mất mạng, dùng **Kiểm tra kết quả lô** để tra biên nhận. Chọn **Hoàn tác lô gần nhất** trong 24 giờ để xem chiều ngược và xác nhận. Một tệp đã sửa tiếp sẽ ngăn hoàn tác cả lô. **Lưu tất cả** vẫn lưu riêng từng tab.

**Batch replacement** checks every file before applying. Review each diff within 15 minutes. A conflict stops the whole operation. After a connection loss use **Check batch status** to reconcile the receipt. **Undo last batch** lets you review and reverse the most recent eligible change within 24 hours if all files still match. **Save all** continues to save individual tabs.

### Mở lại phiên làm việc

Khi ngừng gõ, kiểm tra giờ máy chủ xác nhận dưới vùng soạn thảo. Chỉ phần đã xác nhận mới có thể lấy lại. Phần vừa gõ ngoại tuyến vẫn nằm trong tab. Giữ tab mở, kết nối lại và bấm **Thử lưu dự phòng lại** nếu cần đăng nhập lại.

Trên cùng thiết bị đã xác minh, bấm **Xem lại phiên trước**. Mở tên tệp để so sánh hoặc tải riêng nội dung đã gõ. Nếu tệp gốc đã xóa, tải bản sao trước khi bỏ phiên. Bấm **Mở lại trong trình soạn thảo** để khôi phục các tab, con trỏ và vị trí cuộn. Kiểm tra khác biệt rồi lưu nháp. Tự lưu tạm tắt. **Bỏ bản khôi phục** xóa phần chưa lưu của phiên trước.

**Review previous session** on the same verified device to compare or download earlier edits. Choose **Reopen in editor** to restore tab order, cursor and scroll positions. Autosave pauses. Check any newer saved version before saving. Only changes confirmed by the server are protected. Keep the tab open while offline and use **Retry backup** after reconnecting or verifying your sign-in. Download any missing file before discarding its recovery copy.

### Tổ chức vùng soạn thảo

Kéo tab hoặc dùng Alt+Shift+←/→ để sắp xếp. Chọn chia ngang hoặc dọc và kéo vạch giữa hai khung. Ctrl+Alt+1 hoặc 2 chuyển khung. Cùng một tệp dùng chung nội dung và lịch sử hoàn tác. Nhấn Esc để thoát toàn màn hình. Trên điện thoại, mở **Tệp** hoặc **Thêm**, chạm vào vùng gõ và dùng thanh phím riêng. Hoàn tất dấu tiếng Việt trước khi chuyển tệp.

Mở từng thư mục để tải các mục con. Bấm chuột phải hoặc dùng nút thao tác trên màn hình cảm ứng để ghim tệp. Danh sách gần đây giúp mở lại tệp. Thùng rác giữ tệp 7 ngày. Chọn tên khác nếu đường dẫn đã tồn tại. Trong lịch sử, chọn hai phiên bản để so sánh. **Tạo mốc** giữ các tệp đã lưu trong 30 ngày. Xem lại cả các tệp sẽ bị xóa trước khi phục hồi.

**Workspace** · Reorder tabs by dragging or with Alt+Shift+←/→. Split and resize panes, switch with Ctrl+Alt+1/2 and exit full screen with Esc. Both panes share edits to the same file. Use Files and More on a phone. Expand directories on demand, pin files or reopen recent items. Restore deleted files to an unused path within 7 days. Compare two history entries or restore a named 30-day checkpoint after reviewing additions, changes and removals.

### Duyệt thay đổi trước khi phát hành

- **Tìm kiếm** · Chọn nguyên từ, giới hạn thư mục hoặc bật RE2. Loại trừ nhiều đường dẫn bằng dấu phẩy, ví dụ `docs/**,**/*.min.js`. Bỏ chọn từng kết quả cần giữ. Nếu bị hủy, bị giới hạn hoặc bản nháp thay đổi, thu hẹp phạm vi rồi tìm lại.
- **IntelliSense toàn dự án** · Lưu tệp JS/TS, đặt con trỏ tại tên cần xem rồi chọn gợi ý, định nghĩa hoặc tham chiếu. Duyệt khác biệt trước khi đổi tên xuyên tệp. Nếu chỉ phân tích được một phần, tiếp tục dùng Monaco và kiểm tra từng tệp. EJS được kiểm tra cú pháp bằng trình biên dịch mẫu. PHP dùng lệnh kiểm tra cú pháp khi máy chủ có PHP. Đổi tên xuyên tệp chỉ hỗ trợ nhóm JS/TS.
- **Danh sách lỗi** · Lọc theo tệp, mức độ và nguồn. Xem dòng, cột và SHA. Khi tệp đã đổi, so sánh với bản đã kiểm tra nếu còn bản sao. Nhật ký bị cắt cần đối chiếu thêm ở lượt chạy gốc.
- **Git** · Tạo nhánh từ bản đã lưu để giữ riêng công việc đang làm. Xem người sửa từng dòng qua Git Blame. Trong phần so sánh nhánh, duyệt từng đoạn trong Monaco. Khi kiểm tra hoặc Push GitHub, mặc định chọn tất cả. Bỏ chọn tệp chưa sẵn sàng và giữ cả hai đường dẫn của một lần đổi tên. Sau merge, đồng bộ lại và kiểm tra phần còn chờ. **Áp dụng Docker** chỉ nhận trọn nháp đã duyệt.
- **Xem cạnh mã** · Chọn điện thoại, máy tính bảng hoặc máy tính. Cho phép cửa sổ bật lên trên trang quản trị. So khớp SHA và phiên bản nháp. Chú ý tệp chưa hỗ trợ, trạng thái tải lại và khởi động lại. Dừng phiên sau khi kiểm tra.

**Review** · Use RE2, whole words and comma-separated exclusions to narrow the search. Select individual matches. Save before opening Project IntelliSense or reviewing a JS/TS cross-file rename. EJS supports template syntax checks. PHP supports linting when the PHP CLI is installed. In Problems, check the source and SHA before following a line link. Compare a saved branch in Monaco and review Git Blame. Check or push only the selected paths, including both sides of a rename. Synchronize after merge to verify remaining edits. Apply with Docker requires the complete saved draft. Preview beside code opens an isolated window with three viewport sizes. Compare the shown revision and check pending files before stopping the session.

### Chia sẻ có kiểm soát

**AI** · Chỉ dùng vùng chọn đã lưu và được phép gửi. Đọc [hướng dẫn hồ sơ AI](docs/ADMIN_AI_ASSISTANT_V2.md), kiểm tra nhà cung cấp, chi phí và đoạn mã trước khi xác nhận. Chọn từng phần đề xuất để duyệt vào nháp.

**Phòng cộng tác** · Mở một tệp đã lưu, mời đúng tài khoản và chọn xem hoặc sửa. Kiểm tra tên nhánh và người tham gia. Đợi cả hai đồng bộ rồi chủ phòng bấm **Khóa và chụp bản chung**. Mỗi người có quyền sửa cần **Duyệt bản sao vào nháp** và xác nhận riêng. Tạo mốc riêng nếu muốn giữ lâu. Phòng kết thúc sau 30 phút hoặc khi máy chủ khởi động lại. Chủ phòng có thể thu hồi lời mời. Nếu phòng bị khóa khi mất mạng, bấm **Tải bản đang chỉnh** để giữ phần chưa đồng bộ trước khi rời phòng.

**Sharing** · Confirm the provider, cost and exact approved selection before sending to AI. Review suggestions individually. In a two-person room, invite one account to view or edit a saved file. Wait for both peers to sync, then freeze the snapshot. Each editor reviews a separate copy into their own draft. Create a checkpoint to keep it beyond the 30-minute room lifetime or a restart. If the room freezes while you are offline, download unsynced edits before leaving. Invitations never grant release permissions.

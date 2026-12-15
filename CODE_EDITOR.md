# Code Editor

Open Admin → Advanced System → Code editor at /admin?tab=core&coreTab=codeEditor.

1. Open and edit the source files you need in separate tabs.
2. Save each edited tab. Save writes only your private draft.
3. Inspect Changed files for the saved additions, modifications and deletions.
4. Open Push GitHub, review the destination and the changes, then confirm to submit the batch as one commit and pull request.
5. The host checks the candidate; GitHub CI must pass before merge.
6. Production uses the existing deployment pipeline. Wait for the verified deployed state and check the changed behavior. Release history keeps receipts and opens eligible rollback candidates in Update Management.

Use / and each folder name in the breadcrumb to jump to an ancestor without closing your file tabs. Source conflicts require preserving the draft and comparing with the deployed file.

Full operational limits and recovery: docs/CODE_EDITOR_PUBLISH.md.

## Hướng dẫn nhanh

Vào Quản trị → Hệ thống nâng cao → Trình chỉnh sửa mã nguồn. Mở các file trong nhiều tab, chỉnh sửa rồi lưu từng file. Lưu chỉ cập nhật bản nháp riêng. Kiểm tra danh sách file thay đổi rồi bấm Push GitHub một lần để gửi cả đợt. Chờ kiểm tra, merge và trạng thái Đã triển khai trước khi kiểm tra kết quả trên production.

Bấm dấu / để về thư mục gốc, hoặc tên thư mục trong đường dẫn để về thư mục cha. Nếu có xung đột với phiên bản đang triển khai, giữ lại nội dung cần thiết trước khi dùng chức năng lấy file đang triển khai.

### Terminal trên điện thoại

Khởi động môi trường, chạm vào terminal và chạy `nano path/to/file.js`. Để lưu trong nano, chạm **Ctrl**, nhập **O**, nhấn Enter; sau đó chạm **Ctrl** và nhập **X** để thoát. Nhập file về bản nháp rồi kiểm tra thay đổi trước khi bấm Push GitHub.

### Xem trước trực tiếp

Khi máy chủ đã bật tính năng, mở **Xem trước trực tiếp**, chờ sẵn sàng rồi bấm **Mở bản xem trước**. Cửa sổ riêng tự tải trang sau khi bản nháp đã lưu được đồng bộ. Dùng dữ liệu thử trong phiên. Bấm **Áp dụng Docker** khi đã xem xong để kiểm thử bản nháp trước khi phát hành công khai. [Chi tiết vận hành](docs/CODE_EDITOR_PUBLISH.md#xem-trước-riêng)

### Bảo vệ tab khi giải quyết xung đột

**Dùng bản hệ thống** chỉ thay tệp đã chọn. Tab khác vẫn giữ nội dung, vị trí con trỏ và các bước hoàn tác. Nếu có chỉnh sửa chưa lưu, bấm **Tải bản đang chỉnh** trong khung so sánh và kiểm tra bản sao trước khi nạp lại. Khi gõ trong lúc chờ, bản đã lưu trên máy chủ có thể đã thay đổi. Kiểm tra lại rồi bật tự lưu nếu cần.

**Use deployed** replaces just the selected file. For unsaved or concurrent edits, use **Download my edits** in the comparison, verify your copy, and check the saved version before reloading or enabling autosave again. If the file was removed upstream, only its unmodified tab closes.

### Tìm và thay theo nội dung

Chọn **Nội dung**. Mặc định bỏ qua hoa thường. Bật **Phân biệt hoa thường** để chỉ khớp đúng cách viết. Bấm kết quả để mở tệp tại vị trí khớp. Khi thay, duyệt số vị trí, số tệp và từng khác biệt. Ký tự như `$` và `.` giữ nguyên nghĩa đen. Để trống nội dung thay nếu muốn xóa phần khớp. Thu hẹp kết quả chưa đầy đủ trước khi thay. Tạm thời chỉ xem trước khi có nhiều tệp.

**Content search** ignores case by default. Turn on **Match case** for exact capitalization. Open a hit at its line and column. Check the counts and expand each diff before replacing. The replacement is literal and an empty string removes the matched text. Narrow incomplete results first. Multiple files are temporarily available for review only.

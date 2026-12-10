# 1.103.2 · Deploy, rollback và thông báo lỗi

- Deploy chờ khóa Recovery Coordinator có thời hạn. Kết quả đồng bộ được ghi riêng trong biên nhận của cùng lượt chạy để giữ lại trạng thái kích hoạt và xác minh runtime. Với bản đang chạy vẫn khớp main, chạy lại job deploy lỗi đi qua kiểm tra runtime rồi đồng bộ lại coordinator.
- Cập Nhật xác minh GitHub App, CI và bằng chứng deploy của đúng commit trước khi nhận rollback. Bộ điều phối kiểm tra lại nguồn, backup, migration, Fleet và runtime trước khi ghi kết quả.
- Admin có quyền nhận thông báo đã chuẩn hóa và mã yêu cầu để tra nhật ký. Người dùng gặp lỗi xử lý nhận thông báo đề nghị thử lại sau.
- Repair Center giữ đúng phạm vi phê duyệt khi Mongoose bỏ trường tùy chọn rỗng của chỉ mục khỏi kế hoạch đã lưu.

Xác minh khi phát hành bằng biên nhận deploy, SHA runtime và trạng thái đồng bộ Recovery Coordinator. Diễn tập đổi bản rollback trong môi trường được duyệt.

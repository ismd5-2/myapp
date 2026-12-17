# DB11 · Lịch sử hiệu năng và diễn tập chỉ mục

## Đọc tín hiệu

Mở **Quản lý Database → collection → Workbench → Advisor**. Lần đọc đầu trang không có từ khóa đăng ký collection cho bộ lấy mẫu [DB8](DATABASE_EXPLORER_DB8.md). Chọn 7 hoặc 30 ngày và xem số giờ có đủ mẫu của các nút đã quan sát. Tải lại lịch sử sau khi quyền đọc thống kê hoặc dịch vụ được khôi phục.

- Mỗi kỳ gồm các giờ UTC trọn vẹn vừa qua và giờ hiện tại nếu đã có mẫu. Thời gian trên màn hình theo múi giờ trình duyệt. Bộ đếm MongoDB cục bộ theo nút. Mã nút là hàm băm rút gọn. Khi chỉ đọc primary, bảng không đại diện cho tải trên secondary.
- Chỉ cộng chênh lệch giữa hai mẫu giờ liền nhau cùng nút và cùng mốc `since`. Mốc thay đổi hoặc số đếm giảm được đánh dấu đặt lại. Mở chi tiết để xem tổng và tối đa 20 lần gần đây. Mở các khoảng thiếu dữ liệu để phân biệt thiếu quyền, thiếu nút, lỗi máy chủ, thiếu collection và thiếu mẫu.
- Chỉ gắn cờ ít dùng cho chỉ mục thông thường có tối đa một lượt dùng qua toàn kỳ đủ dữ liệu liên tục. Không gắn cờ cho khóa chính, unique, sparse, partial, TTL, hidden hoặc collation riêng. Báo cáo đọc tối đa 721 mẫu, 16 nút, 80.000 bộ đếm gần nhất phù hợp với các chỉ mục hiện tại. Giới hạn được đánh dấu, không suy diễn số lượt bằng 0.
- Trùng khóa nghĩa là trùng toàn bộ thứ tự trường và hướng. Chỉ mục có cùng khóa có thể có mục đích nghiệp vụ khác. So sánh tùy chọn, kiểm tra ứng dụng và chi phí ghi trước khi quyết định. Phiên bản này không tự sửa chỉ mục.
- Dung lượng gồm cả chỉ mục. Dự báo tuyến tính sau mẫu cuối 7 ngày cần tối thiểu 3 ngày quan sát và khoảng cách không quá 3 giờ. Cảnh báo khi mức tăng gần nhất quy theo ngày từ 1 MiB trở lên và vượt ba lần trung vị các ngày trước. Dự báo có thể sai khi tải, nén hoặc lịch lưu trữ thay đổi.
- Monitor của ứng dụng giữ thống kê trượt 15 phút. Mỗi khoảng 5 phút, lịch sử lưu tối đa 10 dạng có đỉnh cao nhất của tiến trình, giới hạn 288 ảnh chụp và 24 giờ. Chỉ sử dụng ảnh chụp xác định được đúng database và collection bằng mã băm. Mẫu cũ thiếu thông tin này bị bỏ qua. Hiện lệnh, toán tử thông dụng, mã dạng và đỉnh từ 100 ms. Các ảnh chồng lấp nên không cộng số lượt gọi. Không lưu giá trị truy vấn hay sơ đồ trường vào ảnh chụp.

## Diễn tập

1. Mặc định tắt. Vận hành cấp riêng một MongoDB replica set thử nghiệm với tên replica set khác, trên hạ tầng được phép lưu dữ liệu gốc. Database của URI phải là `myapp_db11_lab`. Đặt `DATABASE_INDEX_LAB_URI` qua kho bí mật của dịch vụ web. Dùng mạng riêng, xác thực, TLS và tài khoản chỉ có quyền đọc, tạo, lập chỉ mục và xóa collection trong database thử. Không chia sẻ với ứng dụng khác. URI không đi qua trình duyệt.
2. Đọc xu hướng cần `database.performance.read`. Diễn tập cần thêm `database.query.read`, `database.index.read`, `database.index.write`, `database.export` và xác thực lại. Máy chủ còn kiểm tra phạm vi database và collection hiện tại. Không gửi dữ liệu chưa được phép sang môi trường khác.
3. Chạy truy vấn có điều kiện không lọc riêng theo ID hoặc phân tích trong Advisor. Mở **Chỉ mục**, khai báo khóa và xem trước. Chọn **Thử tạo trên bản sao** hoặc **Thử xóa trên bản sao** cho chỉ mục do Workbench quản lý. Xác nhận việc sao chép. Đóng tab hủy yêu cầu.
4. Phiên thử dùng toàn bộ collection thường, tối đa 10.000 tài liệu, 32 MiB BSON và 16 chỉ mục B-tree thông thường tại nguồn. Dữ liệu đọc bằng snapshot. Collection trống, khóa đặc biệt, TTL, collation, time series và cấu hình không được hỗ trợ sẽ bị từ chối. Chỉ một phiên đồng thời mỗi tiến trình, thời hạn đo 30 giây. Việc kiểm tra và dọn bản sao có thời hạn riêng.
5. Đối chiếu mã kiểm tra trước và sau thay đổi, xác nhận trạng thái chỉ mục, so sánh kết quả cùng truy vấn có giới hạn trên cùng bản sao. Xem các bước kế hoạch, số khóa, số tài liệu và trung vị ba lần explain với executionStats. Thời gian đo bao gồm chi phí explain, không đại diện cho tải và phần cứng production.

## Thay đổi thật và quay lui

Thử trên bản sao không tạo lệnh ghi vào nguồn. Muốn tạo hoặc xóa thật, dùng quy trình Workbench [DB3](DATABASE_EXPLORER_DB3.md), gõ tên chỉ mục và xác nhận riêng. Bản xem trước chốt UUID, tùy chọn và danh sách chỉ mục. Nếu có thay đổi ngoài dự kiến, tải lại và xem trước lần nữa. API cũ vẫn nhận tên và khóa đã xác nhận, mọi yêu cầu đều kiểm tra lại trạng thái sau thao tác.

Khi thấy `review_required`, kiểm tra chỉ mục thực và Audit trước khi tiếp tục. Nếu cần đảo thao tác, phục hồi đúng khóa bằng thao tác ngược đã xem trước và xác nhận. Không xóa một chỉ mục khác cùng tiền tố. Khi hạ phiên bản, dừng phiên thử, bỏ cấu hình URI và để mẫu cũ hết hạn bằng TTL.

Bản ghi `database.index_rehearsal` có tên collection thử, không chứa URI và giá trị truy vấn. Nếu tiến trình dừng đột ngột, kiểm tra các yêu cầu còn `requested` hoặc `cleanup_required`. Cô lập vùng thử, xác nhận phiên đã kết thúc và chỉ dọn collection `trial_…` có tên khớp chính xác trong nhật ký. Theo dõi riêng các bản sao lưu của vùng thử nếu có.

## Đối chiếu chỉ mục trong Trung tâm sửa lỗi

MongoDB có thể bổ sung các tùy chọn mặc định theo ngôn ngữ vào `collation`. Nếu các tùy chọn được khai báo đều khớp, Trung tâm sửa lỗi dùng `explain` ở chế độ `queryPlanner` để lấy cấu hình đầy đủ từ chính máy chủ. Bước này không chạy truy vấn lấy bản ghi. Ví dụ, chỉ mục trên `host`, `createdAt` và `_id` của Visit dùng tiếng Anh và mức so sánh 2.

Khi cài đặt khác nhau hoặc máy chủ không trả đủ thông tin, mục xung đột được giữ nguyên và công cụ không sửa TTL của chỉ mục đó. Kiểm tra quyền đọc kế hoạch, quy tắc so sánh và kết quả xem trước trước khi xác nhận lại.

## Bằng chứng có thể chạy lại

Dùng các bài `database-trends` trong unit, integration và browser. Bài tích hợp cần hai MongoDB 8 thử nghiệm trên loopback với replica set khác tên. `DB3_TEST_MONGO_URI` trỏ vào fixture DB3. `DB11_TEST_MONGO_URI` trỏ vào `mongodb://127.0.0.1:37119/myapp_db11_lab?directConnection=true`.

Trong một lần chạy ngày 15/12/2026, bản sao gồm 3.200 tài liệu, 291.211 byte. Trước và sau khi thử chỉ mục region, cùng một kết quả được trả về, số tài liệu đọc giảm từ 3.200 xuống 1. Trung vị ba lần đo cả kết nối là 4,94 và 1,88 ms. Đã thử chiều xóa trên bản sao và hủy giữa chừng, đối chiếu nguồn và vùng tạm. Các chuỗi số liệu đủ 7 và 30 ngày là dữ liệu kiểm thử giả lập.

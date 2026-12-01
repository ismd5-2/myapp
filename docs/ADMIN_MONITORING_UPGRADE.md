# Rà soát và nâng cấp Giám sát & sự cố

Phạm vi là Admin Dashboard → Hệ thống → Giám sát & sự cố trên `ismd5-2/myapp`. Mốc rà soát ban đầu là `main@8c17e72d` ngày 01/12/2026. Bản mở rộng tích hợp với bảng Nhật ký hệ thống trên `main@1a27d1e1` (#522).

| Ưu tiên | Lỗi xác minh từ mã nguồn | Công việc và tiêu chí nghiệm thu |
| --- | --- | --- |
| P1 · SLO & công suất | Snapshot dùng chung cho mọi khoảng lịch sử. Bản ghi thiếu backlog có thể thành 0. Lỗi đọc MongoDB làm mất số liệu ngay cả khi tiến trình vẫn đo được. Thiếu mẫu có thể làm đóng sự cố như thể đã phục hồi. | Tách cache số liệu hiện tại và lịch sử theo khoảng 1, 6, 24, 72, 168 giờ. Giữ số liệu máy đang phục vụ khi chưa đọc được cụm. Hiển thị rõ backlog, phạm vi và độ đầy đủ. Hai yêu cầu đồng thời nhận đúng mỗi khoảng. Thiếu mẫu hoặc thiếu số liệu giữ sự cố đang mở. |
| P1 · Chẩn đoán / cảnh báo | Một phép đo lỗi có thể làm hỏng toàn bộ lượt kiểm tra. Thiếu thông tin sử dụng đĩa, RAM hoặc ngày sao lưu bị xử lý như một số đo hợp lệ. Kiểm tra tuổi bản sao còn tính kích thước toàn bộ thư mục sao lưu. | Trả từng phép đo, ngưỡng và trạng thái bằng Việt/Anh. Dùng metadata cho tuổi sao lưu. Mô phỏng đọc sao lưu thất bại và xác minh phép đo đĩa, các cảnh báo còn lại và báo cáo JSON vẫn có dữ liệu. Kiểm quyền xem, sửa và chạy kiểm tra. |
| P1 · Truy vết & hiệu năng | p95 chỉ lấy từ tối đa 300 yêu cầu đã vượt ngưỡng. Cảnh báo nhẹ có thể che lần vượt ngưỡng nghiêm trọng đầu tiên trong cùng khoảng chờ. Trang chỉ nhận hàm hủy sau khi tải xong. | Tính p95 cận trên từ các yêu cầu API hoàn tất trên máy đang phục vụ. Ghi rõ phạm vi, tách số yêu cầu chậm. Kiểm tải nhiều yêu cầu nhanh xen ít yêu cầu chậm và trình tự cảnh báo nhẹ → nghiêm trọng. Hủy truy vấn khi rời tab, lọc waterfall theo dịch vụ/span lỗi và phân biệt trạng thái Tempo. |

## Kiểm thử và phát hành

1. Chạy test đơn vị về histogram, cache, cảnh báo, định dạng Tempo và phân quyền. Chạy Chromium với MongoDB cách ly để kiểm tải dữ liệu, cảnh báo một phần, lọc span, giữ bản nháp, cập nhật Socket.IO và rời tab.
2. Đối chiếu nhánh với `main` trước khi merge. Chờ các kiểm tra GitHub bắt buộc trên head PR. Dùng quy trình triển khai hiện có của repository.
3. Sau triển khai, đối chiếu SHA runtime và health/readiness. Vào từng tab bằng tài khoản được cấp quyền, đối chiếu backup, hàng đợi và trạng thái TLS. Nếu môi trường đã bật tracing, tra một Trace ID vừa lấy từ hệ thống đang chạy và xác minh waterfall. Ghi bằng chứng theo từng môi trường.

## Mở rộng trong cùng đợt

| Ưu tiên | Công việc | Tiêu chí nghiệm thu |
| --- | --- | --- |
| P2 · SLO & công suất | Tính tốc độ tiêu hao ngân sách lỗi cho từng nhóm trong 15 phút, 1 giờ và 6 giờ. Vẽ xu hướng theo khoảng lịch sử đang chọn. | Dùng tổng lỗi chia tổng mẫu từ các đoạn 5 phút không chồng lặp. HTTP 429 và 5xx áp dụng quy tắc SLO hiện có. Thiếu độ phủ hoặc dưới ngưỡng mẫu phải hiển thị riêng. Biểu đồ ngắt đường tại khoảng trống và dùng giá trị đỉnh mỗi giờ (5 phút khi xem 1 giờ). |
| P2 · Chẩn đoán / cảnh báo | Lưu kết quả MongoDB trong 30 ngày, kèm thời điểm, máy chủ, nguồn chạy và liên kết sự cố. Gộp cảnh báo cùng mã qua các tiến trình trong cửa sổ 5 phút. | Tải lại sau khởi động vẫn đọc được lịch sử. Mất MongoDB vẫn có kết quả đo hiện tại và trạng thái lưu rõ ràng. Hai tiến trình cùng phát hiện một vấn đề chỉ tạo một lượt cảnh báo trong cùng cửa sổ. Liên kết sự cố tuân theo quyền hiện có. |
| P2 · Truy vết & hiệu năng | Mở waterfall từ Nhật ký hệ thống và các dòng Giám sát API có Trace ID. Từ waterfall mở lại lịch sử đúng Trace ID. | Tìm chính xác ID với chỉ mục trên dữ liệu đã ghi, kiểm tra quyền riêng từng màn hình. Các bản ghi API cũ vẫn đọc được. Xác minh Tempo thật, retention và trường hợp trace không được lấy mẫu tại hạ tầng nghiệm thu. |

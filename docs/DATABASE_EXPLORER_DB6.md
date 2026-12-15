# DB6 · Bản ghi trong Quản lý Database

Từ 1.114.0, chọn collection để mở bảng Documents. Ô tìm kiếm khớp ID chính xác theo bộ phân tích DB2. Ghim collection bằng ngôi sao. Bảng, JSON và cây dùng chung bản ghi đã tải và đã che dữ liệu. Nhấn vào giá trị để sao chép. Chọn menu trên dòng để sao chép ID, JSON hoặc xem chi tiết. Mở nhánh trong cây để đọc lần lượt 50 mục con.

## Cột và bộ lọc

- Mỗi nhóm hiển thị tối đa 24 cột dữ liệu. Dùng mũi tên để đổi nhóm. Kéo tiêu đề để đổi thứ tự. Kéo mép phải để thay đổi độ rộng hoặc nhập từ 96 đến 640 px trong Tùy chỉnh cột. Có thể ẩn từng cột.
- Trình duyệt chỉ lưu tùy chọn bố cục, tên cột và danh sách ghim theo ID tài khoản, database và collection. Bảng Documents và bảng kết quả truy vấn có bố cục riêng. Xóa dữ liệu trang sẽ đặt lại lựa chọn.
- Tài khoản có `database.query.read` có thể chọn lọc hoặc sắp xếp trên tiêu đề cột hợp lệ. Query Builder kiểm tra lại bộ lọc và thứ tự ở máy chủ. Khi chỉ có quyền truy vấn, phần chi tiết giữ nguyên các trường được trả về. Người có `database.documents.read` mở bản ghi đầy đủ đã che dữ liệu bằng API đọc của DB2. Đóng thanh bên giữ nguyên truy vấn và vị trí.
- Các bảng theo cấu hình đánh số trang hoặc cuộn. Nếu bảng cuộn chứa vừa một lô trong vùng hiển thị, bấm Tải thêm để lấy lô kế tiếp.

## Sửa ô

Biểu tượng bút chỉ xuất hiện cho trường cấp đầu đọc được đầy đủ và có quyền sửa. Hỗ trợ chuỗi, boolean, Int32, Double, Long, Decimal128, Date và ObjectId. Nhập thời điểm theo ISO 8601 với múi giờ, ví dụ `2026-12-15T00:00:00.000Z`. Các giá trị lớn cần giữ độ chính xác dùng Extended JSON. Dùng trình sửa nhiều trường của DB2 cho cấu trúc phức tạp.

Lệnh POST `document/update` thêm khóa tùy chọn `cell` trùng trường duy nhất trong `set`. Máy chủ đọc kiểu BSON trong giao dịch, kiểm tra phiên bản, từ chối số ngoài miền và ghi snapshot cùng nhật ký. Khi có xung đột, đối chiếu giá trị mới với nội dung đã nhập rồi tải lại. Không tự thử lại thao tác bị xung đột.

## Kiểm tra và quay lui

Dùng MongoDB replica set riêng theo quy ước DB2 và DB3. Chạy các bài trong `test/unit/database-documents.test.js`, `test/integration/database-documents-mongo.test.js`, `test/browser/database-records.test.js` và hai ma trận UI3 của Documents và Workbench. Nếu phải quay lui, dùng bản ứng dụng đã xác minh trước đó. Không cần đổi cấu trúc bản ghi. Đối chiếu nhật ký và dùng quy trình phục hồi DB4 cho thao tác đã ghi nhầm.

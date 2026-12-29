# DB6 · Bản ghi trong Quản lý Database

## Duyệt database và collection từ 1.184.0

Trong **Quản lý Database**, bấm tên database để tìm hoặc chuyển sang database khác. Nhấn Escape để đóng danh sách. Bốn số liệu tổng hợp áp dụng cho cả database. Số bên cạnh **Collection khả dụng** chỉ tính các mục được phép liệt kê và khớp bộ lọc. Dấu gạch ngang cho biết không có số liệu.

- Tìm theo tên, chọn loại collection, view hoặc chuỗi thời gian. Bấm **A–Z** để đảo thứ tự. Bấm **×** để đặt lại bộ lọc và thứ tự. Máy chủ thực hiện các bước này trước khi chia trang.
- Bấm ngôi sao để ghim mục thường dùng. Bấm tên collection để mở bản ghi. Các mục có biểu tượng khóa chỉ hiển thị thông tin cấu trúc. Thanh điều hướng dẫn đến từng nhóm công cụ theo quyền. Nút sao chép bên cạnh tên lấy chuỗi `database.collection`.
- Bấm **Collections** để quay lại danh sách trong cùng phiên xem, giữ bộ lọc, thứ tự và trang. Bấm **Làm mới** để cập nhật số liệu và trở về trang đầu với bộ lọc hiện tại.
- Trong **Bản ghi**, mở **Thao tác** để xem các bản ghi đã xóa gần đây. [Xóa toàn bộ dữ liệu](DATABASE_COLLECTION_CLEAR.md) chỉ xuất hiện ở cuối menu khi máy chủ xác nhận đủ điều kiện. Quyền và các bước xác nhận giữ nguyên.

## Xem bản ghi

Ô tìm kiếm khớp ID chính xác theo bộ phân tích DB2. Bảng, JSON và cây dùng chung bản ghi đã tải và đã che dữ liệu. Nhấn vào giá trị để sao chép. Chọn menu trên dòng để sao chép ID, JSON hoặc xem chi tiết. Mở nhánh trong cây để đọc lần lượt 50 mục con.

## Cột và bộ lọc

- Mở **Tùy chỉnh cột** và gõ một phần tên trường để tìm trong các cột đã tải. Đặt lại bố cục sẽ xóa thứ tự và độ rộng tùy chỉnh, đồng thời hiện lại các cột. Nếu đã ẩn hết cột, có thể hiện lại mà vẫn giữ thứ tự và độ rộng. Tìm cột và đổi bố cục không tải lại dữ liệu.
- Chế độ đánh số trang giữ trang hiện tại sau khi sửa bản ghi. Bấm **Làm mới** trong bảng để tải lại từ trang đầu. Nếu trang cuối không còn dữ liệu, bảng chuyển về trang hợp lệ cuối cùng.
- Mỗi nhóm hiển thị tối đa 24 cột dữ liệu. Dùng mũi tên để đổi nhóm. Kéo tiêu đề để đổi thứ tự. Kéo mép phải để thay đổi độ rộng hoặc nhập từ 96 đến 640 px trong Tùy chỉnh cột. Có thể ẩn từng cột.
- Trình duyệt chỉ lưu tùy chọn bố cục, tên cột và danh sách ghim theo ID tài khoản, database và collection. Bảng Documents và bảng kết quả truy vấn có bố cục riêng. Xóa dữ liệu trang sẽ đặt lại lựa chọn.
- Tài khoản có `database.query.read` có thể chọn lọc hoặc sắp xếp trên tiêu đề cột hợp lệ. Query Builder kiểm tra lại bộ lọc và thứ tự ở máy chủ. Khi chỉ có quyền truy vấn, phần chi tiết giữ nguyên các trường được trả về. Người có `database.documents.read` mở bản ghi đầy đủ đã che dữ liệu bằng API đọc của DB2. Đóng thanh bên giữ nguyên truy vấn và vị trí.
- Các bảng theo cấu hình đánh số trang hoặc cuộn. Nếu bảng cuộn chứa vừa một lô trong vùng hiển thị, bấm Tải thêm để lấy lô kế tiếp.

## Sửa ô

Biểu tượng bút chỉ xuất hiện cho trường cấp đầu đọc được đầy đủ và có quyền sửa. Hỗ trợ chuỗi, boolean, Int32, Double, Long, Decimal128, Date và ObjectId. Nhập thời điểm theo ISO 8601 với múi giờ, ví dụ `2026-12-15T00:00:00.000Z`. Các giá trị lớn cần giữ độ chính xác dùng Extended JSON. Dùng trình sửa nhiều trường của DB2 cho cấu trúc phức tạp.

Lệnh POST `document/update` thêm khóa tùy chọn `cell` trùng trường duy nhất trong `set`. Máy chủ đọc kiểu BSON trong giao dịch, kiểm tra phiên bản, từ chối số ngoài miền và ghi snapshot cùng nhật ký. Khi có xung đột, đối chiếu giá trị mới với nội dung đã nhập rồi tải lại. Không tự thử lại thao tác bị xung đột.

## Kiểm tra và quay lui

Dùng MongoDB replica set riêng theo quy ước DB2 và DB3. Chạy các bài trong `test/unit/database-documents.test.js`, `test/integration/database-documents-mongo.test.js`, `test/browser/database-records.test.js` và hai ma trận UI3 của Documents và Workbench. Nếu phải quay lui, dùng bản ứng dụng đã xác minh trước đó. Không cần đổi cấu trúc bản ghi. Đối chiếu nhật ký và dùng quy trình phục hồi DB4 cho thao tác đã ghi nhầm.

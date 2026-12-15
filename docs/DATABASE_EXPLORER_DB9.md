# DB9 · Thay đổi và hoàn tác theo lô

## Từ lựa chọn đến phương án

Trong Quản lý Database → Bản ghi, chọn từng dòng hoặc các dòng đã tải. Lựa chọn qua nhiều trang giữ nguyên ID và phiên bản đã thấy. Muốn lấy bản mới nhất, tải lại rồi bỏ chọn và chọn lại bản đó. Mỗi phương án chứa tối đa 500 ID, mỗi bản ghi trước và sau tối đa 64 KiB BSON, toàn bộ nội dung xem trước tối đa 4 MiB.

- Thêm trường chỉ khi chưa tồn tại. Sửa, đổi tên và bỏ trường yêu cầu trường nguồn tồn tại. Đổi tên giữ kiểu BSON và không ghi đè trường đích.
- Chỉ dùng tên trường cấp đầu an toàn. ID, khóa nhạy cảm và đường dẫn lồng không được chỉnh theo lô. Giá trị nhập hỗ trợ chuỗi, số, logic, ngày ISO, ObjectId, Long, Decimal128 và null.
- Mở chi tiết → Lịch sử → So sánh để đối chiếu hai bản dự phòng hoặc so với bản hiện tại. Tối đa 200 trường khác biệt được hiển thị. Khi so với bản hiện tại, chọn tối đa 20 trường từ bản cũ để khôi phục. Trường chưa có ở bản cũ sẽ bị bỏ ở bản hiện tại. Các trường khác được giữ nguyên.
- Xem trước lập phương án và gửi yêu cầu duyệt khi cần. Soát giá trị trước và sau, số đủ điều kiện và từng lý do bị loại. Thao tác này chưa sửa collection. Các chuỗi dài được rút gọn khi hiển thị.

## Phê duyệt và thực thi

Cần quyền vào Database và `database.documents.read`. Người lập phương án cần `database.write`. Đổi tên, bỏ trường, khôi phục, hoàn tác và thay đổi collection được bảo vệ yêu cầu thêm `database.governance.request`, quyền thực thi `database.governance.execute` và một người duyệt khác có `database.governance.approve`. Người duyệt mở cùng collection, chọn tác vụ chờ duyệt và xem chi tiết trước khi quyết định. Chỉ người lập được thực thi. Tài khoản được ủy quyền vẫn chịu giới hạn collection của DB2. Các kho điều khiển tác vụ, nhật ký, người dùng, cấu hình và giới hạn addon bị loại khỏi cập nhật hàng loạt.

Máy chủ yêu cầu xác thực gần đây cho cả xem trước phương án và các lệnh. Dấu SHA-256 gắn với người tạo, phạm vi, thời hạn, phép sửa, ID, mã băm phiên bản và kết quả dự kiến. Người duyệt phải gửi lại đúng dấu này. Hết 24 giờ phải lập phương án mới. Không thể thêm ID vào phương án đã duyệt.

## Gián đoạn và quay lui

Worker kiểm tra quyền của cả hai tài khoản cho mỗi giao dịch, gồm tối đa 20 dòng. Ghi dữ liệu, phiên bản dự phòng, audit và mốc xử lý cùng giao dịch. Mất quyền hoặc lỗi ghi nhật ký dừng lô. Dữ liệu thay đổi sau khi duyệt được ghi nhận là xung đột. Sau khi worker dừng đột ngột, CoreJob cấp lại quyền xử lý khi hết hạn và đọc mốc đã xác nhận. Người vận hành có thể tiếp tục tác vụ lỗi nếu đã khắc phục nguyên nhân và phương án còn hạn.

Trung tâm tác vụ ghi số dòng theo từng lượt chạy. Trong Bản ghi, chọn lại mã tác vụ để xem cả các lô trước. Tạm dừng hoặc hủy có hiệu lực ở ranh giới lô. Nếu cần hoàn tác, dừng tác vụ trước, chọn Xem trước hoàn tác trên tác vụ gốc, kiểm tra các dòng bị loại và gửi duyệt. Chỉ các dòng đã ghi, còn bản dự phòng khớp dấu gốc, và vẫn có phiên bản sau khi sửa mới đủ điều kiện. Không ép ghi khi đã có thay đổi khác. Giữ kho mốc và phiên bản 30 ngày, kiểm tra hạn sử dụng ngay cả khi MongoDB chưa dọn TTL.

## Kiểm chứng

Dùng replica DB3 thử nghiệm cô lập với `test/integration/database-batches-mongo.test.js`. Bài thử tạo 100 bản ghi, thay đổi ID 41 sau phê duyệt, ngắt tiến trình worker sau 20 dòng, rút ngắn thời hạn lease trong dữ liệu thử và khởi động lại hàng đợi. Đối chiếu 99 bản dự phòng và 99 sự kiện ghi. Hoàn tác và so từng byte BSON của 99 bản với dữ liệu gốc. Bài thứ hai thử mất quyền, hỏng audit, tiếp tục, hủy, khôi phục trường và hết hạn. Bài trình duyệt `test/browser/database-batches.test.js` dùng cùng replica thử, hai ngôn ngữ, hai giao diện và ba kích thước màn hình.

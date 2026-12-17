# DB10 · Tệp lớn và sao chép dữ liệu

## Chọn luồng

- Dùng [nhập và xuất hiện có](DATABASE_TRANSFER.md) cho gói database có nhiều collection hoặc cần một giao dịch duy nhất. Giới hạn vẫn là 16 MiB, 20.000 bản ghi và 500 collection.
- Mở Quản lý Database, chọn collection và mở **Tệp lớn và sao chép dữ liệu**. Luồng nền xử lý một collection đã tồn tại mỗi lần. Không tạo, thay thế hay xóa collection. Khi hủy, các lô đã ghi được giữ lại.
- Nhập cần quyền vào Database và `database.import`. Xuất cần `database.query.read` và `database.export`. Sao chép cần cả ba quyền và đích thuộc database khác. Người dùng được ủy quyền vẫn chịu giới hạn collection của DB2. Mỗi lần thao tác và tải tệp cần xác thực gần đây. Worker kiểm tra lại chủ sở hữu, quyền, phạm vi và mẫu truy vấn theo từng lô.

## Nhập

1. Chọn tệp tối đa 128 MiB. JSON là một mảng đối tượng. JSONL có một đối tượng mỗi dòng. CSV dùng UTF-8 và dấu phẩy. Excel dùng tệp .xlsx có dữ liệu trong sheet1.xml. Dòng đầu của CSV và Excel là tiêu đề không trùng. Hỗ trợ GZIP cho ba định dạng văn bản.
2. Có thể giữ nguyên các cột hoặc chọn Ánh xạ cột. Khi có ánh xạ, chỉ các trường được liệt kê mới vào kết quả. Muốn giữ liên kết, ánh xạ cả `_id`. ID thiếu được sinh ổn định trong cùng tác vụ. Với Excel, lưu ngày giờ dạng ISO và số nguyên dài ở dạng văn bản. Dòng chứa công thức bị loại.
3. Dùng Extended JSON chuẩn để chuyển ObjectId, Date, Long, Double và Decimal128. Giá trị số nguyên vượt vùng chính xác của JavaScript phải dùng `$numberLong`. Tệp CSV và Excel là dạng trình bày, không tự khôi phục kiểu gốc. Tệp CSV xuất có phòng ngừa diễn giải ô như công thức.
4. Bấm Bắt đầu kiểm tra. Trình duyệt gửi từng phần 512 KiB và so SHA-256. Chọn lại cùng tệp trong ngày để tiếp tục tải phần còn thiếu. Phần đã tải thành công không được ghi đè. Dữ liệu được kiểm tra ở worker trước khi chèn.
5. Đối chiếu tên đích, kích thước, mẫu đã che, các loại lỗi và báo cáo CSV. Gõ chính xác `database.collection` để xác nhận. Máy chủ chốt lần ghi vào kết quả kiểm tra này. Gửi lại cùng yêu cầu lấy lại mã tác vụ cũ, kể cả khi lần trước đã ghi xong.

## Xuất hoặc sao chép

Chạy truy vấn trong Workbench, sau đó chọn phạm vi **Truy vấn đã chạy gần nhất** hoặc chọn rõ **Toàn bộ collection**. Bộ lọc ID, điều kiện, thời gian, danh sách trường và thứ tự được lấy từ lần chạy đã chọn. Worker đọc bằng snapshot mới, có thể khác dữ liệu trên màn hình. Khi tiếp tục quét, worker đọc lại và đối chiếu mã kiểm tra của các dòng trước mốc. Nếu dữ liệu nguồn ở phần đã đọc thay đổi, quét bị dừng.

Tệp xuất theo truy vấn che dữ liệu nhạy cảm theo quy tắc của Documents. Bản sao sang database khác giữ **giá trị gốc** của các trường đã chọn theo quyền xuất. Kiểm tra đích được phép nhận các giá trị đó. Không xóa hay cập nhật bản nguồn. Tải tệp qua liên kết riêng của tác vụ. So SHA-256 tệp với thông tin trên màn hình.

## Đối soát và xử lý lỗi

- Tối đa 200.000 dòng, 256 KiB BSON mỗi dòng, 256 MiB sau giải nén và 128 cột bảng tính. Excel giới hạn 16 MiB chuỗi dùng chung. Mỗi lần đọc tối đa 500 dòng hoặc khoảng 1 MiB. Mỗi tài khoản có tối đa 4 tác vụ đang chạy hoặc xếp hàng và 12 tệp tải còn hạn.
- Kiểm tra trùng ID, tối đa 16 chỉ mục duy nhất với thứ tự thông thường và collation đơn giản, cùng validator đang chặn ghi. Khóa dạng mảng không được suy đoán. Có kiểm tra lại trước khi chèn. Nếu cấu hình đích hoặc định danh collection thay đổi, cần kiểm tra lại từ đầu. Khi xung đột xảy ra trong giao dịch, cả lô đang ghi được hủy và có thể tiếp tục sau khi đối soát.
- Trung tâm tác vụ hiển thị từng lần chạy và số liệu. Chọn lại mã trong Database để tạm dừng, tiếp tục, hủy và tải CSV có số dòng, trạng thái, lý do và mã băm BSON. Mảng JSON dùng số thứ tự phần tử. CSV nhiều dòng dùng số dòng cuối bản ghi. Báo cáo của bước ghi gồm cả phần còn chờ. Chỉ có số đếm, mã băm và mã tác vụ trong nhật ký.
- Mỗi giao dịch chèn mới đọc lại dữ liệu và so BSON từng dòng. Mã kiểm tra nội dung cộng dồn theo thứ tự các dòng hợp lệ. Nếu có thêm dòng bị loại giữa kiểm tra và ghi, so riêng theo báo cáo. Quá hạn thực thi 24 giờ phải lập lại phương án. Không lập phương án mới khi tác vụ cũ còn chạy.

## Vận hành và quay lui

Dùng MongoDB replica set và web/worker cùng phiên bản. Kho riêng `databasetransferparts` giữ các phần tải, dòng trung gian, kết quả và tệp xuất trong 48 giờ kể từ lúc tạo từng kho. Các phần có thể chứa dữ liệu gốc. Giới hạn quyền lưu trữ và dự trù cả dung lượng chỉ mục cùng đích. Tệp Excel dùng thư mục tạm với quyền riêng trên worker và được dọn khi đóng trình đọc. Sau sự cố tiến trình, kiểm tra thư mục tạm chưa được dọn.

Trước khi ghi, có bản sao đã xác minh của collection đích. Khi cần dừng, ngừng cấp việc, tạm dừng ở ranh giới lô và tải báo cáo. Kiểm tra mọi thay đổi sau đó rồi dùng quy trình phục hồi đã duyệt nếu cần. Không xóa hàng loạt theo số dòng. Khi hạ phiên bản, giữ kho tạm và hàng đợi cách ly với Explorer cũ cho đến khi đối soát xong.

Bài thử `test/integration/database-streams-mongo.test.js` ngắt tiến trình sau lô đầu ở cả hai bước. Đã đối chiếu đủ 50.000 dòng từ tệp 20.816.256 byte qua 100 lô ghi, xác nhận 49.996 dòng thành công và 4 dòng lỗi đã cài sẵn. Bài khác thử hủy sau khi tạm dừng, tệp GZIP hỏng và thay đổi chỉ mục đích.

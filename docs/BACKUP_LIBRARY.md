# Sao lưu và khôi phục chọn lọc · 1.196.1

Mở **Hệ thống → Sao lưu & khôi phục → Sao lưu**. Giữ khóa ký sao lưu cũ và toàn bộ volume chứa `.control`. Không sửa tệp trong kho bằng tay.

## Theo dõi và tìm bản sao lưu

- **Kho tại máy** đếm tất cả bản đang hoạt động, kể cả khi đang lọc danh sách. Tổng dung lượng chỉ cộng gói đã đo. Bấm ô này để bỏ các bộ lọc tại máy.
- **Bản mới nhất** dẫn đến đúng mã bản sao lưu. Khi bản này chưa được xác minh, dùng **Bản đã xác minh gần nhất** nếu có để tìm bản từng kiểm tra thành công. Luôn kiểm tra lại điều kiện khôi phục trong bước xem trước.
- **Ổ đĩa sao lưu** cho biết dung lượng trống và tỷ lệ sử dụng trên cả ổ, gồm dữ liệu khác. Bấm để xem lịch sử và dự báo ở thẻ **Quản lý**.
- **Tại máy** hỗ trợ tìm mã, lọc theo nguồn, SHA và ngày theo múi giờ website. Mốc 7 hoặc 30 ngày bao gồm hôm nay. Làm mới giữ bộ lọc. Nếu ba ô tổng quan gặp lỗi, chọn **Thử lại**. Danh sách và phần diễn tập có thể tiếp tục hoạt động độc lập.
- **Đã ghim**, **Có thể trùng** và **Chưa xác minh** mở bộ lọc tương ứng trong **Quản lý**. Số bản có thể trùng bao gồm mọi thành viên của từng nhóm đã có dữ liệu đối chiếu, kể cả khi nằm ở các trang khác nhau. So sánh nội dung trước khi dọn.
- Đổi thẻ giữ vùng tải gói và nội dung đang sửa. Khi kho thay đổi trong lúc chọn bản, sửa thông tin hoặc xem trước chính sách, **Quản lý** báo có dữ liệu mới. Lưu chỉnh sửa trước khi chủ động làm mới thẻ hoặc đổi bộ lọc. Bỏ chọn các bản đã ghim trước khi chuyển cả nhóm vào thùng rác.
- **Khôi phục** chứa vùng tải gói và lịch sử khôi phục. **Diễn tập** hiển thị mục tiêu, kết quả kiểm tra và thông tin phiên bản. **Ngoài máy** quản lý đích và danh sách từ xa. **Thùng rác** chỉ hiện với quyền `trash.read`. Thao tác ghi vẫn tùy thuộc quyền và bước xác thực tương ứng.

## Triển khai và kiểm tra

Triển khai API và tài nguyên Admin cùng phiên bản. Giữ nguyên volume sao lưu, thư mục `.control` và khóa hiện có. Bản này không cần biến môi trường mới hay chuyển đổi dữ liệu. Sau cập nhật, kiểm tra SHA đang chạy, health, readiness, mở **Sao lưu** và đối chiếu bản mới nhất, số bản và dung lượng ổ đĩa. Thử chuyển sang **Khôi phục** và **Diễn tập** để xem lịch sử. Nếu cần quay lại, dùng quy trình rollback ứng dụng hiện có và giữ nguyên kho sao lưu.

## Danh sách và xóa nền · BK01–BK08

Khi tạo bản Local, hệ thống ghi số byte và dấu nhận dạng nội dung bên ngoài gói có chữ ký. Mỗi phút xử lý tối đa 25 mục cũ. Dung lượng chưa đo hiển thị dấu gạch ngang. Số liệu này phục vụ hiển thị. Khôi phục, xác minh, cấp phát và xóa vẫn có kiểm tra độc lập. Không thay tệp trong bản sao lưu tại chỗ.

Thùng rác R2 đi theo thứ tự khóa của nhà cung cấp, dùng mã phân trang gắn với đích. Trang rỗng có thể còn nút **Tải thêm** nếu chỉ có bản đã lấy lại hoặc đã xóa. Giữ bản ghi R2 đã xóa để ngăn dùng lại yêu cầu cũ. Tác vụ kiểm kê và dọn toàn kho vẫn có thể đọc nhiều trang.

Chọn tối đa 50 bản trong cùng kho. Đối chiếu mã và dung lượng nếu có. Khi xóa bản Local trước 30 ngày, kiểm tra thêm mã bản thay thế. R2 vẫn cần đủ 30 ngày. Luôn xác nhận danh sách trước khi xóa.

Khi bật [Xác thực lại](ADMIN_REAUTH.md), một lần xác thực có hiệu lực 5 phút cho mọi thao tác Admin trên cùng phiên và thiết bị, kể cả xóa sớm. Khi tắt, Admin bỏ qua bước xác thực lại. Máy chủ vẫn kiểm tra quyền và bản thay thế.

Kết quả nhanh được trả trực tiếp. Lượt lâu trả mã tác vụ, tiến độ và kết quả từng bản trong Trung tâm tác vụ. Có thể đóng trang sau khi nhận mã. Nếu tiến trình bị dừng, kiểm tra trạng thái, nhật ký và tải lại kho trước khi thử lại các bản còn treo. Hệ thống không phát lại lệnh xóa cũ.

## Quản lý và chính sách · BK09–BK25

- **Ghim và ghi chú** lưu tên, ghi chú và tối đa 10 nhãn cho từng bản theo kho. Ghim bảo vệ khỏi dọn, kể cả khi đổi thời hạn lưu. Bỏ ghim cần quyền ghi. Tìm theo mã, tên, nhãn, ngày theo múi giờ website, MiB, trạng thái hoặc kho. Dấu trùng Local dựa vào mã băm nguồn, runtime và nội dung, tùy chọn, chỉ mục từng collection. Đây là gợi ý đối chiếu, không tự xóa.
- Chọn từng dòng, **Tải thêm**, đối chiếu số bản và dung lượng, chuyển vào thùng rác hoặc tải từ Local lên R2. **Lấy lại các bản đã chọn** chỉ đưa bản sao lưu về danh sách hoạt động. Kiểm tra từng kết quả, nhất là sau khi đích đổi hoặc mất kết nối.
- Chính sách lịch mặc định tắt. Bật riêng từng kho sau khi xem trước và lưu trong 10 phút. Local gợi ý 7 ngày, 2 tuần, 1 tháng. R2 gợi ý 14 ngày, 4 tuần, 6 tháng. Mỗi kỳ UTC giữ bản mới nhất. Mỗi bản có thể thuộc nhiều kỳ. Giữ thêm bản ghim, bản xác minh cần thiết, bản đang khôi phục và bản chưa có thay thế đủ điều kiện. Mỗi lần dọn tối đa 50 bản vào thùng rác. Lưu chính sách không chạy dọn ngay. Tắt sẽ trở về chính sách cũ theo số lượng và tuổi, có thể xóa trực tiếp.
- Xóa vĩnh viễn tự động trong thùng rác là cấu hình máy chủ riêng. Mặc định tắt, 90 ngày, tối thiểu 30 ngày. Không cấp quyền bật qua Admin. Xem [quy tắc thùng rác](TRASH.md).
- Biểu đồ theo ngày có cửa sổ 7, 30 và 90 ngày. Dự báo dùng mức giảm dung lượng trống thực tế của ổ đĩa trong tối đa 30 ngày, chỉ xuất hiện khi có ít nhất 24 giờ dữ liệu và dung lượng trống giảm. Dung lượng Local là tổng các gói đã đo. Dung lượng R2 lấy từ các gói mã hóa thuộc tiền tố hiện hành, gồm thùng rác, tối đa một lần mỗi ngày khi kho hoạt động. Ước tính theo 0,015 USD/GB-tháng lưu trữ Standard, chưa tính ưu đãi, giao dịch và dữ liệu khác.
- Từ 80% hiển thị cảnh báo trên bảng quản trị. Bật giám sát vận hành để gửi cảnh báo 90%, 95% và thiếu bản đã xác minh qua kênh sự cố đã cấu hình. Kiểm tra bản thay thế và xem trước danh sách dọn. Dung lượng thấp không tự cấp quyền xóa.

## Khôi phục · BK26–BK31

Dùng tài khoản có cả `backups.restore` và `backups.download`. Xác thực lại nếu được yêu cầu. Chọn **Xem nội dung** để xem tên, số lượng và kích thước mà không đưa tài liệu MongoDB hay nội dung tệp vào trình duyệt. **So sánh hai bản** hiển thị thay đổi của bản chọn đầu so với bản chọn thứ hai. Nhập R2 về Local trước khi xem.

1. Xác minh bản. Chọn đúng một collection, tệp hoặc thư mục con của vùng runtime. Không hỗ trợ liên kết, đường dẫn vượt vùng, ghi đè điểm gắn volume hoặc thay riêng các collection vận hành được bảo vệ. Thư mục cha cần tồn tại.
2. Đối chiếu mục tiêu và dữ liệu sẽ bị thay thế. Nhập đúng chuỗi xác nhận của kế hoạch. Thao tác thay toàn bộ nội dung đích, có thể xóa các mục mới hơn trong thư mục. Kiểm tra các quan hệ dữ liệu trước khi chọn khôi phục riêng lẻ.
3. Bộ điều phối trên máy chủ đối chiếu chữ ký, SHA, sức chứa và bản đã xác minh. Quy trình trước triển khai vẫn tạo và kiểm tra bản sao lưu. Khôi phục cô lập hệ thống và tạo điểm quay lui trước khi ghi. Phiên bị thu hồi. Với MongoDB, đối soát hàng đợi trước khi cho phép gửi lại.
4. Kiểm tra trạng thái công việc, số bản ghi, chỉ mục và dữ liệu liên quan. Nếu thất bại, bộ điều phối dùng đúng phạm vi để quay lui. Nếu yêu cầu cứu hộ, giữ cô lập và làm theo [hướng dẫn khôi phục](RECOVERY_CENTER.md).

## Sao lưu gia tăng Local · BK32–BK37

Chỉ dùng trên máy đơn với volume hỗ trợ hard link và khóa sao lưu. Tạo mốc thủ công hoặc cấu hình lịch bổ sung bên dưới. MongoDB và mã nguồn được chụp đầy đủ. Runtime được băm từng tệp. Khi cùng nội dung, hai mốc giữ hai tên trỏ tới cùng dữ liệu đã kiểm tra, tách khỏi tệp đang chạy. Mốc mới có đủ tham chiếu riêng. Xóa mốc trước không làm mất nội dung còn dùng. Nếu ổ đĩa hỏng, mọi mốc dùng chung tệp hỏng có thể cùng bị ảnh hưởng.

Sau tối đa sáu mốc gia tăng hoặc bảy ngày, lần chụp tiếp theo tạo mốc đầy đủ độc lập. Số byte dùng chung chỉ tính runtime, thời gian tiết kiệm so với mốc đầy đủ gần nhất có thể âm. Dừng ở 30 mốc, không tự xóa. Chỉ xóa mốc đủ 30 ngày khi có bản Local mới hơn đã xác minh, không ghim, không vướng khôi phục. Theo dõi giới hạn trước khi dùng lịch dưới 24 giờ.

**Kiểm tra toàn vẹn** xác thực chữ ký và nội dung. **Dựng bản Local** cần đủ chỗ để sao chép MongoDB, mã nguồn và nén toàn bộ runtime. Không ghi đè mã đã tồn tại. Xác minh lại bản đã dựng, tải lên R2 và diễn tập như gói đầy đủ. Tiếp tục duy trì lịch sao lưu đầy đủ ngoài máy chủ.

## Cài đặt và quay lui

| Biến | Mặc định | Tác dụng |
|---|---:|---|
| BACKUP_INCREMENTAL_INTERVAL_HOURS | 0 | Tắt lịch bổ sung. Khi bật, nhập 1 đến 168 giờ |
| BACKUP_CURSOR_BATCH | 100 | Số tài liệu mỗi lô truy vấn xuất MongoDB, tối đa 1.000 |
| BACKUP_NICE | 10 | Mức nhường ưu tiên CPU cho tar, 1 đến 19 |
| BACKUP_IO_MIB_PER_SECOND | 0 | Điều tiết lượng ghi mỗi luồng xuất, 0 là không giới hạn |
| BACKUP_ARCHIVE_CPU_SECONDS | 0 | Giới hạn giây CPU cho từng tiến trình đóng gói, 0 là tắt |
| BACKUP_ARCHIVE_MEMORY_MIB | 0 | Giới hạn không gian địa chỉ mỗi tiến trình đóng gói, 0 là tắt |

Các biến trên áp dụng khi tiến trình ứng dụng nhận được giá trị. Với Docker Compose mặc định, chỉ thêm chúng vào `.env` chưa đủ. Trên máy độc lập, có thể lưu đoạn sau trong tệp riêng `backup.standalone.yml` và kiểm tra bằng `docker compose -f docker-compose.yml -f backup.standalone.yml config --quiet` trước khi dùng. Giữ cả hai tệp khi khởi chạy.

```yaml
services:
  app:
    environment:
      BACKUP_INCREMENTAL_INTERVAL_HOURS: ${BACKUP_INCREMENTAL_INTERVAL_HOURS:-0}
      BACKUP_IO_MIB_PER_SECOND: ${BACKUP_IO_MIB_PER_SECOND:-0}
      BACKUP_CURSOR_BATCH: ${BACKUP_CURSOR_BATCH:-100}
      BACKUP_ARCHIVE_CPU_SECONDS: ${BACKUP_ARCHIVE_CPU_SECONDS:-0}
      BACKUP_ARCHIVE_MEMORY_MIB: ${BACKUP_ARCHIVE_MEMORY_MIB:-0}
      BACKUP_NICE: ${BACKUP_NICE:-10}
```

AWS production giữ nguyên cấu hình đã duyệt. Không áp dụng tệp mẫu này lên AWS. Thay đổi môi trường production cần được nghiệm thu riêng theo [quy trình phát hành AWS](AWS_SOURCE_RELEASE.md).

Giới hạn áp dụng cho công việc tương ứng. Chạm giới hạn cứng có thể làm tác vụ thất bại. Kiểm tra trong môi trường thử trước khi bật. Không giảm giới hạn giữa lúc tạo bản dự phòng hoặc phát hành. Khi chuyển VPS, giữ quyền và hard link của volume. Nếu phải quay lui phiên bản, dừng lịch gia tăng và mọi tác vụ dọn, đợi hoàn tất khôi phục, dựng các mốc cần thiết thành gói đầy đủ rồi dùng quy trình rollback hiện có. Phiên bản cũ không biết bản ghim và chính sách lịch. Giữ nguyên toàn bộ kho và khóa cho đến khi kiểm tra lại.

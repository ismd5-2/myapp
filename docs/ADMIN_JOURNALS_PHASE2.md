# Nhật ký quản trị và hệ thống · Giai đoạn 2

## Điểm tích hợp và dữ liệu

| Phạm vi | Nguồn đối chiếu | Hành vi |
| --- | --- | --- |
| Khôi phục đầy đủ | Backup Controller, hồ sơ có chữ ký và adapter `backup-host` | Đối chiếu ID tác vụ và ID bản sao. Kết quả đọc từ tiến trình host đã xác minh. Bản ghi liên kết được dựng lại từ biên nhận có chữ ký khi cơ sở dữ liệu được khôi phục về thời điểm trước yêu cầu. |
| Deploy thủ công | Mã tương quan của lần dispatch, SHA và quan sát `updates` theo lượt GitHub Actions | Nối lần xác nhận với lượt tiếp nhận. Đối chiếu cùng nguồn quản trị, repo, SHA và lần chạy. Trạng thái thành công cần SHA đích trùng SHA runtime trong hồ sơ đã xác minh. |
| Rollback | Job ID và lịch sử host Update Agent | Projector đưa công việc rollback vào Trung tâm tác vụ. Dùng SHA trước thao tác, SHA đích và SHA runtime. Host báo thành công mà thiếu SHA khớp thì giữ trạng thái chờ xác minh. |
| Nguồn phát log | `runtimeIdentity`, `releaseIdentity` và quy tắc `incidentWorkspace.groupKey` | Dòng mới có node, dịch vụ và SHA. Khóa nhóm nhật ký dùng cùng quy tắc nhận diện nguyên nhân trên nhiều node. Liên kết Sự cố dùng khóa theo node khi xác định được một nhóm đích. |
| Bảo vệ bản ghi | `IncidentEvidence`, `retentionExecution` và `cleanup` | Cả dọn định kỳ và thủ công kiểm dấu giữ trên bản ghi gốc. Dữ liệu lệnh giữ và liên kết được ghi cùng giao dịch MongoDB. Bản ghi vừa được giữ sẽ bị loại khỏi lệnh xóa, kể cả khi đã nằm trong lô xem trước. |

## Thao tác trong Admin

- **Nhật ký quản trị** mở chi tiết để xem tiến độ hoặc mã lỗi của tác vụ theo quyền. Dùng **Thao tác quá hạn xác minh** để rà các lần tiếp nhận gần đây đã quá 30 phút mà chưa có bằng chứng cuối. Tài khoản có quyền sửa hệ thống và đọc audit có thể lưu quy tắc cảnh báo, chọn ID người nhận và gửi một thông báo thử. Các nhóm cảnh báo mặc định tắt.
- **Nhật ký hệ thống** hỗ trợ lọc theo mã node, dịch vụ hoặc SHA. Chế độ **Theo nhóm** thống kê các bản ghi đã lưu có khóa nhóm, giới hạn theo bộ lọc. Để xem dòng thiếu khóa nhóm, chuyển sang **Từng bản ghi**. **Tình trạng lưu nhật ký** hiển thị theo tiến trình phục vụ yêu cầu; log vận hành của từng tiến trình có sự kiện suy giảm sau ba lỗi ghi liên tiếp và sự kiện hồi phục.
- **So sánh trước–sau** có thể mở từ một lượt deploy đã xác minh. Chọn các khoảng tối đa 31 ngày. Bảng có tổng log, dòng thiếu SHA/nhóm, chênh lệch nhóm và liên kết về phạm vi gốc. Tỷ lệ trên lưu lượng yêu cầu cần số đo mẫu số cùng phạm vi; giao diện hiện dùng số lần ghi log. Kết quả nêu các cửa sổ có thể thiếu dữ liệu và giới hạn nhóm.
- **Xem lịch sử** từ cấu hình, hồ sơ người dùng hoặc Studio email mở nhật ký theo mã tài nguyên. Lịch sử cấu hình nhóm dùng bản ghi duyệt có khóa tương ứng và giá trị trước/sau đã che.
- **Sự cố → Bằng chứng điều tra** gắn ID bản ghi được ghi trong chi tiết của từng nhật ký. Quyền sửa Sự cố cho phép thêm liên kết và ghi chú, quyền sửa retention cho phép đổi hoặc gỡ thời hạn giữ. Trang retention hiển thị số bản ghi quá hạn đang được giữ.

## Phát hành và rollback

Theo dõi việc tạo chỉ mục MongoDB trên các model audit/log mới. Các trường lưu ngữ cảnh được ghi từ bản phát hành này. Quay lui về bản chưa kiểm dấu bảo vệ cần tạm dừng cả dọn thủ công và lịch dọn của hai nhóm nhật ký trước khi đưa bản cũ phục vụ. Kiểm lại dấu giữ trước khi bật lại quy trình dọn. Việc khôi phục từ bản sao cũ cần đối chiếu thời điểm của bản sao với các lệnh giữ đã tạo sau đó.

## English operators' notes

Open an audit record to inspect its correlated task and verified runtime SHA. The two journal pages enforce their own read grants. Open System logs to filter by node, service or release SHA, switch between individual records and grouped causes, or compare two bounded windows. In Incidents, attach existing evidence by record ID. Retention-granted operators can set or release a hold, and retention previews report the number of held records. Pause both cleanup paths for affected journals before rolling back to a version without evidence hold support.

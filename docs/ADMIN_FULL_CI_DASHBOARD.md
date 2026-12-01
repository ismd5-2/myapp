# Full CI trong Admin

## Tiếng Việt

Vào **Admin → Hệ thống nâng cao → GitHub**. Kiểm tra SHA đang chạy, chọn **Chạy Full CI**, rồi hoàn tất xác thực lại. Full CI chạy khi được yêu cầu và merge thường tiếp tục dùng các kiểm tra PR hiện có.

Mỗi lượt có các job kiểm tra bản phát hành, tích hợp, hồi quy trình duyệt và smoke production. Mở liên kết nhật ký của job lỗi để xem chi tiết. **Chạy lại job lỗi** giữ kết quả các job đã đạt trên cùng SHA. Sau khi bản sửa được triển khai, nút này có thể dùng lượt lỗi gần đây làm mốc. Mọi bộ có mã, cấu hình hoặc môi trường kiểm thử thay đổi hoặc thiếu kết quả xác minh sẽ chạy lại. Smoke production chạy trên SHA mới. **Chạy Full CI** chạy lại đầy đủ các bộ.

Theo dõi trạng thái chờ, đang chạy, PASS hoặc FAIL trên đúng SHA. Job có nhãn **Đã dùng lại kết quả đạt** đã qua kiểm tra đầu vào. Khi yêu cầu chưa được xác nhận hoặc lượt lỗi đã đổi, bấm **Làm mới trạng thái CI** trước khi thử lại. Cần quyền `updates.read` để xem, `updates.write` và xác thực gần đây để chạy. Kết nối GitHub của máy chủ cần quyền Actions phù hợp. Việc deploy và hoàn tác nằm trong Quản lý cập nhật.

## English

Open **Admin → Advanced System → GitHub**. Verify the deployed SHA, select **Run Full CI**, and complete reauthentication. Full CI runs on request. Ordinary merges continue to use the existing PR checks.

Each run has several jobs for release checks, integration tests, browser regression and production smoke. Open the failing job’s log to investigate. **Retry failed jobs** keeps earlier successful jobs on the same SHA. After the fix is deployed, the button can use a recent failed run as a starting point. Suites with changed code, settings or test environments or missing verifiable results run again. Production smoke runs on the new SHA. **Run Full CI** runs every suite.

Watch for queued, running, PASS or FAIL on the intended SHA. Jobs labeled **Reused verified result** passed input verification. If the request is unconfirmed or the previous run has changed, select **Refresh CI Status** before retrying. Viewing requires `updates.read`. Running requires `updates.write`, recent authentication and valid Actions permissions for the server connection. Deploy and rollback are in Update Management.

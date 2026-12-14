# QuangIT 1.111.0 · Quản lý CI/CD

## Sử dụng

1. Tài khoản Admin vào **Hệ thống nâng cao → GitHub → Quản lý CI/CD**. Có thể tìm “CI/CD” trên thanh tìm kiếm. Tệp trong mục Workflow là bản làm việc riêng của Code Editor. Dùng **Danh sách trên GitHub** để xem trạng thái trực tiếp. Nếu thiếu tệp, đồng bộ mã nguồn trong Code Editor và mở lại CI/CD.
2. Bấm **Lọc theo sự kiện và runner** để lập chỉ mục bản nháp theo yêu cầu. Nhập tên sự kiện hoặc runner trong ô tìm kiếm. Chỉ mục đọc tối đa 120 tệp và 2 MiB, bỏ qua tệp lỗi hoặc vượt giới hạn. Trên sơ đồ, kiểm tra các workflow gọi trực tiếp và đường dẫn tĩnh tới script trong bước. Lịch dạng số có thể xem trước theo giờ Việt Nam với múi giờ nguồn mặc định UTC. Lịch phức tạp có thể hiện chưa xác định. Chọn một job trên sơ đồ. Tầng được tính từ `needs`, thứ tự hiển thị không quyết định thứ tự thực thi. Mở trường trong Biểu mẫu, sửa, bấm Áp dụng vào bản đang sửa. Có thể dùng nút Lên, Xuống thay kéo thả. Nội dung trường phức tạp được giữ ở dạng YAML. Để sửa một khối có tham chiếu chung, kiểm tra các job cùng sử dụng trước khi lưu.
3. YAML là bản gốc. Chỉnh bằng chế độ mã rồi bấm Kiểm tra và cập nhật. Nếu có lỗi cú pháp, giữ văn bản để sửa tại dòng báo lỗi. Mô phỏng chỉ đánh giá sự kiện, nhánh và điều kiện có thể xác định tĩnh. Kết quả không chứng nhận CI. Lệnh Shell không được thực thi ở bước này.
4. So sánh với bản đã lưu. Lịch sử cho phép đưa phiên bản cũ vào trình sửa. Lưu nháp kiểm tra đồng thời nguồn, Git SHA và phiên bản tệp. Nếu bị xung đột, đối chiếu bản lúc mở, nội dung đang sửa và bản máy chủ. Tải lại khi nguồn đã đổi. Không đóng trang khi còn nội dung chưa lưu.
5. Xem đợt Push GitHub, kiểm tra cả các tệp ngoài workflow. Mở Code Editor, kiểm tra thay đổi và bấm Push GitHub để tạo PR. Cần quyền chỉnh mã, cập nhật và GitHub App có quyền ghi workflow. Thay đổi kiểm soát phát hành cần duyệt độc lập. Áp dụng Docker không cập nhật GitHub.
6. Trong Lần chạy, mở đúng lần thử hoặc đến Trung tâm tác vụ. Thời gian, lỗi và tiến độ phụ thuộc dữ liệu mà máy chủ đã thu được. Khi chưa đủ dữ liệu, dùng liên kết tới lần thử trên GitHub. Thử lại trên cùng mã khác với tạo lượt mới sau khi sửa. Khi mất kết nối lúc gửi, kiểm tra trạng thái thực trước khi thử lại.
7. Trong Chi phí, nhập ngân sách tham chiếu để đối chiếu với thời lượng mẫu. Thời gian job song song được cộng riêng. Số liệu không dùng để đối soát hóa đơn.

## Điều khiển và giới hạn

- Full CI vẫn chạy thủ công theo yêu cầu rõ ràng. Thử lại phần lỗi của PR đi qua lệnh được cho phép trong Trung tâm tác vụ, kiểm tra repository, lần chạy, lần thử, SHA và trạng thái thực. Bộ kiểm tra bắt buộc, Android và quy trình tái sử dụng Lab giữ nguyên.
- Với Lab và build GHCR, danh sách trực tiếp dẫn đến GitHub Actions để người có quyền thực thi dùng đúng danh tính. Không gửi thay dưới danh nghĩa bot khi workflow yêu cầu chủ kho. Chọn SHA chính xác của main. Khi chỉ kiểm thử, để `auto_deploy` tắt. Kiểm tra runner build riêng trước khi chạy.
- Chỉ `admission-shadow.yml` và `standalone-image-preview.yml` có nút đổi trạng thái cho Admin trong chế độ operate. Thao tác áp dụng trên GitHub ngay khi xác nhận, không sửa YAML. Máy chủ kiểm tra lại ID, đường dẫn, trạng thái cũ, main và trạng thái sau khi đổi. Đảo ngược bằng thao tác ngược trên cùng tệp. Không áp dụng thao tác này cho CI, Lab hay Deploy.
- Phát hành dẫn đến quản lý cập nhật để triển khai hoặc khôi phục. Chỉ chọn phiên bản đủ điều kiện, kiểm tra kết quả CI, Lab và phiên bản máy chủ. GHCR là nhánh độc lập. Lịch sử GitHub không thay thế bằng chứng máy chủ. Giữ cơ chế khôi phục hiện có. Không tự thử lại thao tác phát hành hoặc bật thêm khôi phục tự động.
- Trình thiết kế hỗ trợ tài liệu tối đa 512 KiB, giới hạn số nút, tham chiếu, độ sâu và job. Không đánh giá biểu thức động hoặc phân tích mọi script để suy ra từng bài kiểm thử. Tên job và tên bước có thể được script xác minh tham chiếu. Xem lại các thay đổi đó khi duyệt PR.

## Vận hành

`CI_STUDIO_MODE` có các mức cộng dồn. `off` đóng API thiết kế riêng, `read` chỉ xem và mô phỏng, `draft` cho lưu nháp, `review` mở đường xem đợt phát hành, `operate` mở các thao tác đã cấp quyền cho Admin. Cấu hình mặc định là `operate` cho Admin. Giá trị khác bị từ chối. Chế độ chỉ giới hạn module mới. Code Editor, GitHub Center và quản lý cập nhật có phân quyền riêng. Khi đổi biến môi trường cần cập nhật cấu hình và tạo lại dịch vụ ứng dụng theo quy trình vận hành. Bản mặc định dùng giá trị trong mã ứng dụng, không thay đổi Compose. Đặt biến trong môi trường của tiến trình Node. Ví dụ trên môi trường thử cho phép dùng tệp override riêng, cấu hình chỉ xem như sau.

```yaml
services:
  app:
    environment:
      CI_STUDIO_MODE: read
```

Không đưa tệp override vào dự án Production đã kiểm định. Khi kiểm tra phát hành cần so sánh `docker-compose.yml` và `deploy/mongo-init.js` với chính commit đang chạy trên máy chủ. Nếu khác, cần xử lý quy trình thay đổi hạ tầng riêng trước khi phát hành ứng dụng.

Kiểm tra độc lập cấu trúc workflow lúc Push GitHub dùng mã máy chủ, không dùng mã trong bản nháp. Để rollback UI, đặt `off`. PR đã hợp nhất cần PR đảo thay đổi. Các lệnh đã nhận tại GitHub vẫn tiếp tục. Dữ liệu nháp và biên nhận dùng kho có sẵn, không có migration mới.

## Nghiệm thu

- `node scripts/check-admin-guides.js` và `node scripts/ci-test-registry.js --check`.
- `node --test --require ./test/helpers/env.js test/unit/workflow-studio.test.js test/unit/task-center-action-safety.test.js test/unit/github-center-operations.test.js`.
- `BANKING_CHROMIUM_PATH=/usr/bin/chromium node scripts/workflow-studio-browser.js`. Dùng tệp thật của kho, cấu hình mẫu và máy chủ loopback. Không ghi GitHub. Thử giao diện vi/en ở 320, 360, 390, 412 và 1280 px. Đổi riêng thời gian chờ của deploy-isolated từ 25 thành 30 phút và đối chiếu đúng một dòng. Sau đó mở nhật ký lỗi mẫu của lần thử thứ hai.
- Sau khi phát hành, kiểm tra SHA đang phục vụ, health, readiness và kết quả smoke của pipeline. Xác nhận trên thiết bị có quyền bằng cách mở workflow, so sánh và hoàn tác. Không khởi chạy build hoặc deploy chỉ để thử nút.

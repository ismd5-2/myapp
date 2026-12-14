# QuangIT 1.113.0 · Quản lý CI/CD

## Sử dụng

1. Tài khoản Admin vào **Hệ thống nâng cao → GitHub → Quản lý CI/CD**. Có thể tìm “CI/CD” trên thanh tìm kiếm. Tệp trong mục Workflow là bản làm việc riêng của Code Editor. Dùng **Danh sách trên GitHub** để xem trạng thái trực tiếp. Nếu thiếu tệp, bấm **Đồng bộ mã nguồn**. Khi đã có tệp, nút này nằm trong **Công cụ**. Lưu nội dung ở các tab khác trước khi xác nhận. Đồng bộ áp dụng cho toàn bộ bản làm việc riêng từ phiên bản đang chạy. Nếu có xung đột, mở Code Editor để đối chiếu và xử lý.
2. Trong **Công cụ**, bấm **Lọc theo sự kiện và runner** để lập chỉ mục bản nháp theo yêu cầu. Nhập tên sự kiện hoặc runner trong ô tìm kiếm. Chỉ mục đọc tối đa 120 tệp và 2 MiB, bỏ qua tệp lỗi hoặc vượt giới hạn. Trên sơ đồ, kiểm tra các workflow gọi trực tiếp và đường dẫn tĩnh tới script trong bước. Lịch dạng số có thể xem trước theo giờ Việt Nam với múi giờ nguồn mặc định UTC. Lịch phức tạp có thể hiện chưa xác định. Chọn một job trên sơ đồ. Tầng được tính từ `needs`, thứ tự hiển thị không quyết định thứ tự thực thi. Mở trường trong Biểu mẫu, sửa, bấm Áp dụng vào bản đang sửa. Có thể dùng nút Lên, Xuống thay kéo thả. Nội dung trường phức tạp được giữ ở dạng YAML. Để sửa một khối có tham chiếu chung, kiểm tra các job cùng sử dụng trước khi lưu.
3. YAML là bản gốc. Chỉnh bằng chế độ mã rồi bấm Kiểm tra và cập nhật. Nếu có lỗi cú pháp, giữ văn bản để sửa tại dòng báo lỗi. Mô phỏng chỉ đánh giá sự kiện, nhánh và điều kiện có thể xác định tĩnh. Kết quả không chứng nhận CI. Lệnh Shell không được thực thi ở bước này.
4. So sánh với bản đã lưu. Lịch sử cho phép đưa phiên bản cũ vào trình sửa. Lưu nháp kiểm tra đồng thời nguồn, Git SHA và phiên bản tệp. Nếu bị xung đột, đối chiếu bản lúc mở, nội dung đang sửa và bản máy chủ. Tải lại khi nguồn đã đổi. Không đóng trang khi còn nội dung chưa lưu.
5. Xem đợt Push GitHub, kiểm tra cả các tệp ngoài workflow. Mở Code Editor, kiểm tra thay đổi và bấm Push GitHub để tạo PR. Cần quyền chỉnh mã, cập nhật và GitHub App có quyền ghi workflow. Thay đổi kiểm soát phát hành cần duyệt độc lập. Áp dụng Docker không cập nhật GitHub.
6. Trong Lần chạy, mở đúng lần thử hoặc đến Trung tâm tác vụ. Thời gian, lỗi và tiến độ phụ thuộc dữ liệu mà máy chủ đã thu được. Khi chưa đủ dữ liệu, dùng liên kết tới lần thử trên GitHub. Thử lại trên cùng mã khác với tạo lượt mới sau khi sửa. Khi mất kết nối lúc gửi, kiểm tra trạng thái thực trước khi thử lại.
7. Trong Chi phí, nhập ngân sách tham chiếu để đối chiếu với thời lượng mẫu. Thời gian job song song được cộng riêng. Số liệu không dùng để đối soát hóa đơn.

## Chỉnh nhanh trên điện thoại

- Trong **Workflow**, tìm tên tệp hoặc chọn trực tiếp Deploy Production, CI, Full CI, Lab CI hay Build GHCR khi có tệp tương ứng. Chạm vào tên để xem sơ đồ, tìm theo tên hoặc mã job và chọn job cần sửa.
- Nút **Chỉnh nhanh** mở thẳng biểu mẫu. Chọn job, xem máy chạy, điều kiện, các job cần hoàn thành trước và thời gian chờ. Chọn số phút gợi ý hoặc tự nhập, rồi bấm nút áp dụng. Với biểu thức YAML, kiểm tra giá trị gốc trước khi thay đổi.
- Mở **So sánh** để kiểm tra thay đổi rồi **Lưu nháp**. Chọn số phút, áp dụng và lưu nháp đều không chạy workflow hoặc triển khai. Dùng quy trình Push GitHub khi đã sẵn sàng.

## Theo dõi và tìm lỗi

- **Xem lần chạy** trên thẻ tệp lọc theo workflow đó. Tab **Lần chạy** mở danh sách chung. Mỗi trang đọc tối đa 20 tác vụ GitHub, chỉ hiển thị lượt khớp với kho hiện tại. Bộ đếm và tìm kiếm áp dụng cho các lượt đã tải. Tìm theo tên, SHA, số lượt hoặc mã yêu cầu kiểm thử. Bấm **Tải thêm lượt** để xem lịch sử.
- Chọn một lượt để xem lần thử, bước đang chạy, thời gian bắt đầu, thời lượng, tiến độ và ước tính hoàn thành khi có dữ liệu. Chế độ trực tiếp dùng kết nối của Trung tâm tác vụ. Khi xem thêm lịch sử hoặc mất kết nối, dùng **Làm mới** để lấy danh sách mới nhất. Khi đang nhập, trang đợi đến lúc rời ô tìm kiếm mới cập nhật.
- Bấm **Đến lỗi đầu tiên** hoặc **Chỉ hiện lỗi**. Tìm theo job, bước hay nội dung lỗi. Nhật ký gồm trạng thái, mốc thời gian và phần lỗi đã lọc do máy chủ cung cấp. Khi thiếu bước hay cần toàn bộ đầu ra, mở đúng lần thử trên GitHub. Nút Trung tâm tác vụ dẫn đến đúng tác vụ.

## Chạy thử theo lựa chọn

1. Mở **Quản lý CI/CD → Kiểm thử**. Tìm theo đường dẫn hoặc mức ưu tiên. Có thể chọn tối đa tám tệp unit JavaScript trong danh mục, kể cả ở các trang khác nhau. Nút Bỏ chọn chỉ thay đổi yêu cầu hiện tại.
2. Để chạy một bài, đồng bộ Code Editor với commit đang chạy và chọn **Chọn một bài**. Chỉ tên tĩnh duy nhất ở cấp cao nhất của `test(...)` được nhận dạng. Chọn một bài sẽ thay lựa chọn tệp trước đó. Các bài được tạo động, bài lồng nhau và bài thiếu tên có thể chạy cùng tệp. Bài kiểm thử Android, tích hợp và trình duyệt không được chuyển sang runner unit.
3. Kiểm tra lại repository, SHA, danh sách và xác nhận với thiết bị Admin. Chỉ chế độ `operate` cho phép gửi. GitHub App cần Actions write và Contents read. Cả ứng dụng và bộ điều khiển trên máy chủ phải cùng hỗ trợ lệnh. Mã nguồn thử là bản main khớp với phiên bản đang phục vụ. Sau khi đổi kho hoặc cập nhật main, tải lại trước khi gửi.
4. Xem mã yêu cầu 24 ký tự trong **Lần chạy** hoặc Trung tâm tác vụ. Sau khi mất mạng, đối chiếu mã trên GitHub, tránh gửi lại. Hai lựa chọn trùng nhau trên cùng commit được chặn trong hai phút. Một lượt gửi thành công chỉ xác nhận đã tiếp nhận.
5. `ci-selected.yml` chạy thủ công trên Ubuntu 24.04, chỉ đọc nội dung, tối đa 15 phút. Nó không ghi bằng chứng Full CI hay Lab, không thay đổi CI bắt buộc và không kích hoạt Deploy. Bài được chọn có thể chạy mã khởi tạo ở cấp tệp. Tên không còn tồn tại, tệp không hợp lệ hoặc không chạy được bài nào đều khiến lượt thử thất bại.

## Điều khiển và giới hạn

- Full CI vẫn chạy thủ công theo yêu cầu rõ ràng. Thử lại phần lỗi của PR đi qua lệnh được cho phép trong Trung tâm tác vụ, kiểm tra repository, lần chạy, lần thử, SHA và trạng thái thực. Bộ kiểm tra bắt buộc, Android và quy trình tái sử dụng Lab giữ nguyên.
- Với Lab và build GHCR, danh sách trực tiếp dẫn đến GitHub Actions để người có quyền thực thi dùng đúng danh tính. Không gửi thay dưới danh nghĩa bot khi workflow yêu cầu chủ kho. Chọn SHA chính xác của main. Khi chỉ kiểm thử, để `auto_deploy` tắt. Build GHCR dùng máy ảo GitHub Ubuntu 24.04 dùng một lần.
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
- `BANKING_CHROMIUM_PATH=/usr/bin/chromium node scripts/workflow-studio-browser.js`. Dùng tệp thật của kho, cấu hình mẫu và máy chủ loopback. Không ghi GitHub. Thử giao diện vi/en ở 320, 360, 390, 412 và 1280 px. Trên khung di động, thử chạm các nút chính với vùng chạm tối thiểu 44 × 44 px, hạ chiều cao còn 375 px, ngắt mạng trong lúc nhập rồi đổi tab và trở lại. Đổi riêng thời gian chờ của deploy-isolated từ 25 thành 30 phút và đối chiếu đúng một dòng. Sau đó mở nhật ký lỗi mẫu của lần thử thứ hai.
- Sau khi phát hành, kiểm tra SHA đang phục vụ, health, readiness và kết quả smoke của pipeline. Xác nhận trên thiết bị có quyền bằng cách mở workflow, so sánh và hoàn tác. Không khởi chạy build hoặc deploy chỉ để thử nút.

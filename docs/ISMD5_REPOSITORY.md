# ISMD5 1.109.0 · Dùng GitHub App với repository public và private

Ứng dụng có thể khởi động, cài đặt và phục vụ dữ liệu cục bộ khi chưa kết nối GitHub. Tên hiển thị mặc định là **ISMD5**. Đặt `APP_NAME` khi cần tên riêng. Liên kết đến tài liệu của repo chỉ xuất hiện khi có tên nguồn hợp lệ.

## Kết nối lần đầu

1. Cài GitHub App vào tài khoản cá nhân hoặc tổ chức quản lý repo. Cấp quyền cho repo muốn dùng. Với luồng thiết lập Production, host kiểm tra quyền ghi Contents, Pull requests, Actions, Variables, Administration, Environments và Secrets. Các thao tác đọc dùng token giới hạn theo tác vụ.
2. Vào **Admin → Hệ thống nâng cao → GitHub → Cấu hình GitHub → GitHub App**. Nhập App ID, Installation ID và khóa PEM của App rồi chọn **Lưu nháp**. Chỉ host giữ khóa trong vault. Tránh gửi PEM qua chat, đưa vào repo hoặc ghi vào log.
3. Chọn **Kiểm tra**. Nếu installation chỉ trả về một repo, host kiểm tra repo đó. Nếu có nhiều repo, trong **Repository Production** chọn nguồn App nháp và chọn repo, sau đó kiểm tra lại. Nếu không thấy repo, kiểm tra phạm vi installation và trạng thái App trên GitHub.
4. Kiểm tra tên đầy đủ, owner, ID, trạng thái public/private và nhánh mặc định trước khi chọn **Áp dụng**. Các workflow phát hành của dự án dùng `main` và từ chối fork, repo đã lưu trữ hoặc bị vô hiệu hóa.
5. Nếu cần triển khai, thiết lập hồ sơ Production, chạy kiểm tra kết nối rồi kích hoạt đúng hồ sơ đã kiểm tra. Các bước xác minh nguồn và thay đổi nguồn được mô tả trong [hướng dẫn triển khai](../DEPLOYMENT.md).

Lưu nháp chưa cấp quyền phát hành. App có thể đọc metadata của repo public ngoài danh sách được cài đặt. Vì vậy host yêu cầu token giới hạn theo ID repo và đối chiếu tài khoản của installation trước khi chấp nhận kết quả.

## Nguồn dữ liệu

| Nơi sử dụng | Cách xác định repository |
| --- | --- |
| Admin, Code Editor, tác nhân máy chủ | Host đọc installation, danh sách repo và `/repositories/{id}`. Nguồn đang hoạt động được lấy từ trạng thái App và hồ sơ đã xác minh. Tên owner và tên ngắn được tách từ `full_name`. |
| GitHub Actions | Dùng repo, ID, owner và SHA của lần chạy. Kiểm tra metadata GitHub, quyền tác nhân và kết quả của đúng workflow, nhánh, SHA và lần thử khi phải cấp quyền. |
| Webhook, tiến độ Full CI và biên nhận | Đối chiếu chữ ký và ID với nguồn đã xác minh độc lập. Không tự đăng ký repo theo nội dung yêu cầu gửi đến. |
| Bộ cài offline | Kiểm tra chữ ký của nhà phát hành, khóa tin cậy, thông tin nguồn của bản phát hành, SHA và digest. Máy cài không cần token đọc mã nguồn để kiểm tra gói đã ký. |
| Bản cũ trước khi thiết lập App | Nếu cần, cấu hình đồng bộ `UPDATE_GITHUB_REPOSITORY` và `UPDATE_GITHUB_REPOSITORY_ID` trên host từ nguồn đã kiểm chứng. Đây là cấu hình chuyển tiếp. Khi đã có App, mất kết nối hoặc đang kích hoạt không cho phép quay lại một repo khác theo biến môi trường. |

**Đổi tên** giữ nguyên ID. Xác minh lại để cập nhật URL và tên image mới. **Chuyển owner** cần installation hợp lệ trên tài khoản đích. **Đổi public/private** cần kiểm tra lại cách cấp quyền và hồ sơ Production trước khi dùng bí mật. **Chuyển sang ID khác** cần phê duyệt riêng trên host nếu đã có nguồn Production. Dùng quy trình xác minh nguồn đang dùng, kiểm tra chuyển nguồn, kiểm tra kết nối đích và kích hoạt. Đối chiếu lại SHA, lượt chạy và lần thử. Không chuyển chứng cứ của repo trước sang repo mới.

Khi quyền bị thu hồi hoặc API lỗi, kiểm tra installation rồi thử xác minh lại. Không dùng thông tin trong một callback chưa xác minh để thay thế bản ghi đang dùng. Việc hệ thống cho phép chọn repo khác không mở rộng phạm vi của [phê duyệt vận hành trước đây](../REPOSITORY_APPROVAL.md).

## CI và triển khai

- App đồng bộ biến Actions `ISMD5_EDITOR_APP_IDENTITY` cho bot Code Editor. Bản nâng cấp vẫn đọc tên biến cũ. Không điền login cá nhân thay cho danh tính bot.
- Chạy PR public và mã chưa được tin cậy trên runner do GitHub cấp. Các nhánh dùng runner riêng vẫn cần điều kiện nguồn và quyền riêng của chúng. Chỉ tính những job bắt buộc đã thực sự chạy và thành công. Full CI vẫn do chủ repo yêu cầu riêng theo [chính sách CI](CI_POLICY.md).
- Đặt `ISMD5_PUBLIC_ORIGIN` trong Actions thành origin HTTPS thực tế của site khi chạy kiểm tra web production và gửi tiến độ trực tiếp. Audience mặc định là đường dẫn `/api/system/ci-progress` trên `APP_URL`. Nếu dùng `CI_LIVE_AUDIENCE`, cấu hình hai đầu khớp nhau.
- `PRODUCTION_CREDENTIAL_PREFIX` trỏ đến hồ sơ đã qua kiểm tra. Host tạo tiền tố `ISMD5_PROD_` cho private và `ISMD5_PROD_PUBLIC_` cho public, tiếp theo là mã riêng của hồ sơ. Với public, dùng GitHub Environment `ismd5-production-public` được bảo vệ, hạn chế nhánh triển khai là `main`. Không chuyển bí mật production sang biến Actions đọc công khai.
- Khi còn dùng environment cũ `quangit-production-public`, giữ quy tắc nhánh và bí mật trong đó. Đặt `ISMD5_PUBLIC_ENVIRONMENT` khớp trên host và Actions trong thời gian chuyển đổi. Chỉ bỏ cấu hình cũ sau khi đã kiểm tra hồ sơ thay thế. Biến phạm vi `ISMD5_PRODUCTION_REPOSITORY_ID` là tùy chọn cho bản cũ. Nếu có, giá trị phải khớp repo.

## Image, bằng chứng và bộ cài

| Thành phần | Quy tắc sử dụng |
| --- | --- |
| GHCR ứng dụng | Image mới có dạng `ghcr.io/<owner>/<repo>` với tên viết thường. Dùng digest để nhận diện bản đã kiểm chứng. |
| Rollback | Đặt đồng thời `GHCR_ROLLBACK_SHA` và `GHCR_ROLLBACK_DIGEST` của bản đã xác minh. Nếu bản cũ ở namespace khác, thêm `GHCR_ROLLBACK_REPOSITORY` và cấp quyền đọc gói tương ứng. Chỉ đặt repo lịch sử khi chủ ý dùng cặp SHA/digest lịch sử đã lưu. Thiếu toàn bộ cấu hình cho phép build ban đầu nhưng chưa chứng nhận khả năng rollback. |
| Bằng chứng của Portable Build | Private có thể dùng Draft Release riêng và đối chiếu checksum qua API. Public dùng bản ghi giới hạn trường trong log của đúng job do GitHub chạy. Không đưa mã nguồn riêng, khóa, thông tin đăng nhập hay gói OCI vào log. |
| Standalone | Image mới có dạng `ghcr.io/<owner>/<repo>-standalone`. Cả hai visibility đều cần lệnh phát hành thủ công, đúng SHA hiện tại của `main`, giấy phép có chữ ký và kiểm chứng provenance. Với public chọn `actions`. Private cho phép thêm `private-draft-release`. Xem [nội dung từng gói](../standalone-installer/GITHUB_PRIVATE_RELEASE.md). |

Tên ghép từ repo chỉ dùng cho bản mới. Giữ nguyên tên issuer, khóa, chứng chỉ, URL, SHA và digest trong metadata lịch sử. Một package GHCR có chính sách đọc riêng. Sau khi chuyển owner hoặc chuyển public, kiểm tra cả quyền tải image và quyền xem artifact trước khi chạy workflow.

## Nâng cấp và quay lui

1. Ghi nhận nguồn đang dùng, revision, SHA, trạng thái tác nhân và các dịch vụ. Sao lưu cấu hình host, vault theo quy trình bảo mật hiện hành, dữ liệu, tên project Docker, volume và bản phát hành đã xác minh.
2. Cập nhật ứng dụng, tác nhân host, workflow và các biến tương ứng cùng đợt. Bản cài mới dùng tiền tố `ISMD5_` hoặc `ismd5-`. Khi nâng cấp, giữ nguyên các thư mục và định danh dịch vụ đã có. Tránh chạy đồng thời hai timer cho cùng một tác vụ.
3. Với Standalone, giữ thư mục và project của bản đang chạy. Nếu có cả thư mục cũ và mới, dừng và đối chiếu dữ liệu trước khi chọn nguồn. Không dùng volume trống để thay thế volume cũ. Các script triển khai AWS hiện hữu còn ràng buộc với đường dẫn thật, project Docker, khóa triển khai và bí danh SSH của máy chủ đó.
4. Dùng tên miền HTTPS thực tế cho `APP_URL`. Cấu hình đích preview trong [cấu hình đích preview](../ops/code-editor-preview-target.json). Android dùng `ISMD5_SITE_HOST` cho site Native và `ISMD5_UPDATE_HOST` cho OTA tương ứng. Giá trị host chỉ gồm tên DNS. Giữ package ID, chữ ký và Digital Asset Links của app đã phân phối. Đổi thương hiệu không tự chuyển DNS.
5. Xác nhận `/api/system/health`, `/api/system/ready`, trang thiết lập, manifest PWA và truy cập dữ liệu cũ. Thực hiện lại kiểm tra kết nối, so khớp nguồn của PR và lượt CI. Khi cần quay lui, khôi phục đúng hồ sơ, phiên bản đã xác minh và dữ liệu tương ứng. Nếu thay đổi nguồn đang chờ đối soát, hoàn tất đối soát trước khi thực hiện thao tác khác.

Thông tin về tên miền, tài khoản, ID, lượt chạy và đường dẫn của những đợt triển khai cũ trong tài liệu có ngày tháng hoặc hồ sơ `observed` chỉ phản ánh thời điểm thu thập. Luôn lấy thông tin hiện hành từ GitHub và host đã xác minh.

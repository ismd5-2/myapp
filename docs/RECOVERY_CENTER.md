# Cập nhật, quay lui và khôi phục trên một máy ứng dụng

Áp dụng từ 1.126.0. Giữ hai lối vào **Hệ thống → Phát hành → Cập nhật** và **Hệ thống → Sao lưu & khôi phục → Sao lưu**. Người trực cần ghi lại mã tác vụ, bản ứng dụng, điểm dữ liệu và người duyệt trong hồ sơ sự cố. Dùng giờ UTC để đối chiếu các máy.

## Phiên đăng nhập, NotifyVN và sao lưu · 1.161.2

Triển khai cùng phiên bản cho web và worker. Production cần MongoDB replica set có giao dịch và hỗ trợ đọc snapshot ngoài giao dịch (MongoDB 5.0 trở lên). Trường nội bộ `users.notifyVnClock` được tạo khi ghi thông báo đủ điều kiện. Ứng dụng tiếp tục dùng mốc thời gian và ID hiện có. Không cần chạy migration hay xóa Redis. Tải lại tài liệu MongoDB đã mở nếu gặp xung đột phiên bản.

Nếu MongoDB báo `SnapshotTooOld`, kiểm tra thời gian xuất và cửa sổ lưu lịch sử, sau đó tạo lại bản sao. Giữ bản đã xác minh gần nhất cho đến khi bản mới vượt qua xác minh cô lập. Khi có `backup.incremental_damaged`, kiểm tra dung lượng và giới hạn 30 mốc. Lịch sẽ tạo mốc đầy đủ và giữ nguyên mốc hỏng.

Khôi phục ví, sổ giao dịch, dữ liệu bán hàng và hoa hồng cùng một mốc cơ sở dữ liệu. Nếu gặp `backup_finance_mismatch`, giữ khóa phục hồi, kiểm tra checkpoint và chọn bản nhất quán đã xác minh theo quy trình hiện hành. Trước khi mở lại hàng đợi, kiểm tra số lô thư và số người nhận còn lại. Nếu cần quay lui mã, dùng pipeline hiện có để đưa web và worker về cùng phiên bản, giữ dữ liệu và xác minh lại trước mọi lần khôi phục.

## Điều kiện triển khai

Triển khai đồng bộ API, tài nguyên Admin, worker, trình triển khai và bộ điều phối khôi phục theo [quy trình AWS](AWS_SOURCE_RELEASE.md). Đối chiếu App, VPS Manager, SHA, image, health, readiness, nhà cung cấp, Fleet và lần đồng bộ cuối. Khi đã kích hoạt đúng bản mà đồng bộ lỗi, kiểm tra biên nhận đúng lần thử và xử lý bước đồng bộ. Giữ nguyên các khóa khi có tác vụ cần cứu hộ.

Giữ volume sao lưu và thư mục `.control` qua lần phát hành. Khôi phục MongoDB yêu cầu bộ điều phối, công cụ, image đích và image dự phòng hiểu `review-before-dispatch-v1`. Khi hàng đợi đang bị giữ, duy trì cách ly và phiên bản tương thích đến khi hoàn tất đối soát. Tránh chuyển thủ công về worker cũ trong khoảng này. Chỉ cài khóa công khai Ed25519 để nghiệm thu diễn tập theo quy trình bên dưới. Thiếu khóa hoặc biên nhận giữ trạng thái chưa xác minh. Các kiểm tra sau phát hành chỉ đọc, không dùng dữ liệu thật để thử ghi đè hay quay lui.

## 1. Đọc tổng quan và tìm đúng lượt

| Quan sát | Việc cần làm |
| --- | --- |
| Có SHA mới trên main | Kiểm tra nguồn GitHub App, thay đổi, CI và Lab của đúng SHA. Trường hợp chỉ thay đổi ngoài ứng dụng có lý do bỏ qua riêng. |
| Ứng dụng đúng đích nhưng workflow lỗi ở bước đồng bộ | Mở đúng lần thử, đối chiếu image và biên nhận. Kiểm tra đồng bộ bộ điều phối qua [quy trình phát hành](AWS_SOURCE_RELEASE.md). Tránh phát lại lệnh triển khai khi chưa biết kết quả. |
| Chưa xác minh hoặc mất kết nối | Xem giờ quan sát, tải lại và mở đúng tác vụ. Mốc quan sát mới trên máy không làm mới biên nhận cũ của GitHub. |
| Hàng đợi tạm dừng | Mở Trung tâm tác vụ và thực hiện mục 4. Bảo trì vẫn giữ nguyên khi cho phép xử lý hàng đợi. |
| `recovery_required` | Giữ điểm an toàn, khóa và cách ly. Mở nhật ký của đúng tác vụ và làm theo mục cứu hộ. |

Trạng thái quan sát quá 90 giây cần kiểm tra lại. Liên kết tác vụ dùng ID kho, lượt chạy và lần thử. Nhật ký dùng thêm mã tương quan của yêu cầu. Khi nhiều lần thử cùng khớp và thiếu định danh chính xác, đối chiếu từng hồ sơ. Kết luận workflow, biên nhận ứng dụng và bước còn chờ được trình bày riêng. Quyền xem nhật ký chi tiết được kiểm tra lại trên máy chủ.

## 2. Cập nhật hoặc quay lui mã

1. Với `updates.read`, kiểm tra bản chạy, SHA đích, nội dung tệp thay đổi, migration, cấu hình và Docker. Xem CI/Lab, Fleet, dung lượng và tác vụ đang giữ khóa. Nếu thiếu số liệu, xác minh trên máy chủ trước khi thực hiện.
2. Chọn bản có biên nhận triển khai thành công hoặc nhập SHA đầy đủ theo chính sách máy chủ. So sánh với migration đã áp dụng trên dữ liệu hiện tại. Thiếu migration đã chạy, đổi checksum hoặc lịch sử dở dang cần bản vá tương thích hoặc phương án khôi phục dữ liệu được duyệt riêng.
3. Dùng `updates.write` và xác thực lại để xác nhận. Kiểm tra cuối trên máy chủ vẫn quyết định quyền chuyển phiên bản. Theo dõi bản sao an toàn, chuyển mã, App, VPS Manager, SHA và image, kiểm tra nhà cung cấp, Fleet và đồng bộ bộ điều phối. Nếu mất phản hồi, tra mã yêu cầu và lịch sử trước khi gửi tiếp.
4. Quay lui mã giữ dữ liệu nghiệp vụ hiện tại. Đối chiếu SHA thực chạy và image với bản dự kiến sau khi hoàn tất. Nếu hệ thống tự quay về bản trước, giữ cả thông tin ứng viên lỗi và biên nhận bản đang phục vụ. Đừng chuyển sang worker cũ khi hàng đợi sau khôi phục vẫn bị giữ.

## 3. Chọn điểm sao lưu và dọn theo chính sách

- Với `backups.read`, lọc theo ngày UTC, nguồn và SHA. Đối chiếu riêng lúc tạo bản tại chỗ, lần sao chép ngoài máy và lần nhập thử. Đổi đích lưu trữ hoặc thay tệp có thể làm mất hiệu lực biên nhận cũ. Xác minh lại bản chưa đủ bằng chứng.
- Để tạo, tải lên, xác minh, khôi phục hoặc dọn theo quyền riêng, dùng lần lượt `backups.create`, `backups.upload`, `backups.verify`, `backups.restore`, `backups.delete`. Tải xuống cần `backups.download` riêng hoặc vai trò Admin và xác thực gần đây. Giữ `backups.write` cho quyền tổng hợp tương thích.
- Chọn số bản cần giữ và xem trước ở đúng kho. Kiểm tra từng ID, lý do bảo vệ, bản thay thế và số byte dự kiến. Mỗi lượt dọn thủ công tối đa 50 mục, ràng buộc người duyệt và hết hạn sau 10 phút. Hủy trước khi xác nhận để giữ nguyên danh mục. Lập lại kế hoạch nếu tệp, đích lưu, danh sách hoặc bằng chứng thay đổi. Kiểm tra lượng thực tế sau mỗi lượt trước khi tiếp tục.
- Xem ngưỡng cảnh báo bản sao, dung lượng và diễn tập trong giám sát vận hành. Mục tiêu RPO và RTO lấy từ cấu hình, mặc định lần lượt 24 giờ và 120 phút. Kiểm tra tuổi điểm dữ liệu, kể cả khi vừa sao chép một bản cũ.

## 4. Khôi phục đúng phạm vi

Chọn rõ **mã**, **MongoDB**, **tệp runtime**, **tùy chọn** hoặc **toàn bộ**. Với tùy chọn, đánh dấu ít nhất một phần. Xác minh và đọc bản xem trước của chính tài khoản sẽ thực hiện. Đối chiếu mốc dữ liệu, phiên bản giữ lại hoặc thay thế, dung lượng, phiên đăng nhập, migration và tệp. So sánh tệp có giới hạn thời gian, kích thước và số tệp. Kết quả chưa rõ không chứng minh hai cây tệp giống nhau.

Ví dụ, chọn MongoDB lúc 08 giờ để khôi phục lúc 10 giờ 30 thì thay đổi trong ít nhất 2 giờ 30 phút có thể bị thay thế. Biên nhận ghi mốc dừng ghi thực tế. Số tài liệu chứa trong bản sao chỉ mô tả nội dung bản sao. Đối chiếu giao dịch với hệ thống ngoài để xác định khoản nào cần xử lý.

Xác thực lại và nhập chính xác chuỗi trên màn hình. Bản xem trước hết hạn sau 15 phút. Nếu chưa gửi, có thể hủy và chọn lại. Sau khi đã gửi, tải lại trang và tìm mã tác vụ ban đầu khi mất mạng. Đóng tab không hủy tác vụ đã nhận. Bộ điều phối kiểm tra lại khóa, dữ liệu, dung lượng, image, tương thích và điểm hoàn tác trước khi ghi.

### Mở lại sau khi ghi MongoDB

1. Duy trì cách ly luồng gửi ra ngoài. Chỉ cho phép đường kiểm tra đã duyệt. Xác minh SHA, đăng nhập quản trị, quyền, dữ liệu mẫu, chỉ mục, tệp và khả năng giải mã. Kiểm tra cả khi đã hoàn tác về điểm an toàn.
2. Tại **Trung tâm tác vụ**, đối chiếu CoreJob và CronRun gốc với lịch sử tác vụ được giữ lại. Chờ cả lượt quét đang hoạt động và gần đây của từng nguồn hoàn tất sau mốc khôi phục. Người có `system.read` và `system.write` xác thực lại và xác nhận đã rà soát.
3. Đối chiếu đơn hàng, ví, khoản thu, thư, webhook và lịch với biên nhận phía ngoài. Giao người xử lý từng mục chưa rõ. Khi còn rủi ro gửi hoặc thu tiền trùng, giữ hàng đợi. Các số lượng có thể trùng nhau.
4. Người có thêm `backups.restore` xem các số lượng mới nhất, chọn **Cho phép xử lý hàng đợi**, xác nhận đối soát bên ngoài và xác thực lại. Máy chủ kiểm tra mốc, kết quả quét, số lượng, tác vụ đang chạy và ghi nhật ký trước khi giải phóng. Nếu dữ liệu thay đổi, đọc lại và đối chiếu lại.
5. Theo dõi một tác vụ thử vô hại. Khi kết quả đúng, tắt bảo trì riêng theo quyền cấu hình và mở lưu lượng đã duyệt. Kiểm tra đăng nhập, health và readiness lần nữa. Với máy mới, lịch sử và cài đặt Trung tâm tác vụ của máy cũ không đi theo bản sao.

### Cứu hộ khi Admin không truy cập được

Người vận hành có quyền máy chủ đối chiếu mã 32 ký tự hex, nhật ký riêng và điểm an toàn trước khi chạy `--recover` theo [hướng dẫn cứu hộ](BACKUP_RECOVERY.md#host-installation-and-rescue). Dừng dịch vụ điều phối trong lúc cứu hộ thủ công. Chỉ dùng bản điều phối đáng tin cậy trên máy. Giữ khóa, volume, biên nhận và bản sao nếu chưa xác minh được kết quả. Không tự sửa nhật ký, xóa khóa hay ép chạy lại giai đoạn ghi.

## 5. Diễn tập mất máy và ký biên nhận

Tách ba mốc đo. RPO bằng thời điểm công bố sự cố trừ mốc dữ liệu. Thời gian khôi phục dữ liệu và tệp kết thúc khi công cụ nhập xong. RTO toàn dịch vụ kết thúc khi người duyệt xác nhận đích cách ly đã phục vụ được sau khi kiểm tra đủ các điều kiện.

### Chuẩn bị độc lập

1. Xác minh và diễn tập điểm ngoài máy mới nhất ở mục Khôi phục thảm họa. Lưu ID, SHA nguồn đầy đủ và SHA-256 của `recovery.json`. Dùng giá trị sau cùng làm `--backup-digest` khi đóng và mở gói khóa theo [quy trình lưu khóa độc lập](NC_OPERATIONS_RUNBOOK.md#independent-recipient-and-fresh-host-recovery). Giữ người nhận RSA từ 3072 bit riêng với người ký biên nhận.
2. Trên máy ký độc lập, tạo khóa Ed25519 riêng cho từng môi trường nếu chưa có. Ghi khóa mới vào thư mục riêng trống. Chỉ chuyển tệp khóa công khai đã kiểm tra dấu vân tay cho người quản trị máy chủ.

```sh
umask 077
openssl genpkey -algorithm ED25519 -out signer.pem
openssl pkey -in signer.pem -pubout -outform DER | openssl base64 -A > service-drill.pub
```

Trên máy ứng dụng, cài khóa công khai dạng SPKI DER mã hóa Base64 một dòng vào `<BACKUP_ROOT>/.control/service-drill.pub` với chủ sở hữu root, ứng dụng được đọc, nhóm và người khác không được ghi. Nếu cấu hình `DR_ACCEPTANCE_PUBLIC_KEY` trong môi trường ứng dụng thì giá trị này được ưu tiên. Thiếu khóa giữ trạng thái chưa xác minh. Lưu khóa riêng ngoài máy ứng dụng, máy phục hồi, bản sao và Git.

### Thực hiện và đo

1. Ghi `INCIDENT_AT` bằng UTC dạng `YYYY-MM-DDTHH:mm:ss.sssZ` trước khi mở gói khóa. Từ thời điểm đó không sử dụng máy nguồn. Dựng đích mới cách ly, thư mục sao lưu riêng và MongoDB trống. Mở gói khóa bằng người nhận độc lập. Giữ `receipt.json` riêng với thông tin bí mật.
2. Sử dụng công cụ đã xác minh đúng SHA và image. Cấp biến môi trường qua cơ chế quản lý bí mật. Chọn đúng `MONGO_URI` cho cơ sở dữ liệu trống, `BACKUP_ROOT` tuyệt đối, `RELEASE_SHA`, bộ khóa vừa khôi phục và quyền đọc R2 cần thiết. Xác nhận tên cơ sở dữ liệu đích trước khi chạy. Dòng kết quả sau chỉ chứng minh phần dữ liệu và tệp.

```sh
node scripts/r2-fresh-recovery.cjs \
  --backup-id "$BACKUP_ID" --recovery-digest "$RECOVERY_DIGEST" \
  --source-sha "$RELEASE_SHA" --incident-at "$INCIDENT_AT" \
  --confirm "FRESH_DATABASE_$DATABASE_NAME" > fresh-result.json
```

3. Giữ `activationAuthorized=false` của kết quả. Dùng quy trình cài đặt bình thường cho image đã chứng minh nguồn gốc. Không chạy mã chưa tin cậy từ bản sao. Thực hiện mục 4 trong môi trường cách ly. Đối chiếu chứng thư HTTPS, đăng nhập, dữ liệu mẫu, tệp, dữ liệu mã hóa, worker, hàng đợi, cách ly và bằng chứng đích mới.
4. Người duyệt lập `review.json` từ số liệu thực. Ví dụ dưới đây mô tả cấu trúc. Chỉ xác nhận từng mục sau khi kiểm tra. Nếu thiếu kết quả, lưu hồ sơ sự cố và dừng trước bước ký.

```json
{
  "environment": "production",
  "source": "external",
  "backupId": "<ID đúng điểm>",
  "recoveryDigest": "<SHA-256 của recovery.json>",
  "releaseSha": "<SHA nguồn 40 ký tự>",
  "image": "sha256:<64 ký tự hex của image đã kiểm tra>",
  "approver": "<định danh người duyệt>",
  "acceptedAt": "<giờ UTC có mili giây>",
  "checks": {
    "https": true,
    "login": true,
    "sample": true,
    "files": true,
    "credentials": true,
    "worker": true,
    "queueReview": true,
    "isolation": true,
    "freshTarget": true
  }
}
```

Dùng `lab` cho môi trường thử. Nguồn `fixture` chỉ dùng trong lab. Môi trường vận hành yêu cầu `production` và `external`. Định danh người duyệt dài tối đa 96 ký tự, chỉ dùng chữ và số ASCII cùng `_`, `.`, `@`, `-`.

5. Trên máy ký, dùng công cụ tin cậy với tệp khóa riêng của chính tài khoản ký, quyền `0600`. Đối chiếu ID, SHA, digest, đối tượng, thời điểm và danh tính người duyệt. Chỉ chuyển kết quả đã ký sang Admin.

```sh
node scripts/recovery-acceptance.cjs fresh-result.json receipt.json review.json signer.pem signed-result.json
```

6. Với `backups.read` và `backups.verify`, xác thực lại và chọn **Nhập biên nhận diễn tập** ở Sao lưu. Chỉ chọn `signed-result.json`. Hệ thống kiểm tra chữ ký, môi trường, điểm mới nhất, danh tính đối tượng, phiên bản khóa, thứ tự thời gian và độ mới trong 7 ngày. Xem lại RPO, RTO và các lý do còn chặn sau khi nhập. Không dùng kết quả mô phỏng để xác nhận môi trường vận hành.
7. Bảo quản bản ký độc lập cùng hồ sơ bên ngoài máy. Máy ứng dụng lưu lịch sử trong `.control/service-drills/` và bản hiện hành trong `.control/service-drill-<environment>.json`, ngoài phần MongoDB bị thay thế. Khi đổi điểm, đối tượng hoặc bộ khóa, diễn tập lại và cấp biên nhận mới.

[Phạm vi bộ sao lưu và giao thức máy chủ](BACKUP_RECOVERY.md) · [Quy trình phát hành và kiểm thử](CI_POLICY.md)

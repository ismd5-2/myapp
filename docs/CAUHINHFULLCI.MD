# Cấu hình nút Full CI cho QuangIT

Đối chiếu ngày **2026-10-08**, core **1.42.2**. Áp dụng cho repo **ismd5/myapp**, VPS aaPanel và ứng dụng tại `/www/wwwroot/quangit.pro`.

Sau khi cấu hình một lần, vào **Hệ thống nâng cao → Quản lý cập nhật → Chạy Full CI** để kiểm thử bản đang chạy. Nút không triển khai lại ứng dụng.

Khi Full CI FAIL, thẻ CI hiển thị job và bước thất bại, lý do thất bại/hết thời gian/hủy và link log của job. Chi tiết gắn đúng lượt chạy và lần chạy lại (attempt), không mượn lỗi cũ. Nếu GitHub chưa trả được bước lỗi, giữ kết quả FAIL và hướng dẫn mở log. Nội dung exception và stack trace đầy đủ xem trong log GitHub; không tải raw log vào ứng dụng.

## 1. Tạo token trên GitHub

Đăng nhập tài khoản **ismd5**, rồi mở [trang tạo fine-grained token](https://github.com/settings/personal-access-tokens/new). Có thể vào theo menu: ảnh đại diện → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token.

Điền như sau:

| Mục | Giá trị |
| --- | --- |
| Token name | `QuangIT Full CI` |
| Expiration | Chọn thời hạn thuận tiện, ví dụ 90 ngày; thay token trước khi hết hạn |
| Resource owner | `ismd5` |
| Repository access | **Only select repositories**, chọn **myapp** |
| Repository permissions → Actions | **Read and write** — cần để xem trạng thái và yêu cầu chạy workflow |
| Repository permissions → Contents | **Read-only** — dùng chung với cơ chế updater; không cần quyền ghi source |
| Metadata | Giữ quyền đọc mặc định |

Bấm **Generate token**, sao chép token để lưu vào VPS ở bước tiếp theo. Không cần cấp quyền Workflows ghi, Administration hoặc Secrets cho nút này.

Nếu đang có token chỉ được Actions đọc, chỉnh quyền thành Read and write hoặc tạo token mới và thay file trên VPS. Token phải thuộc tài khoản có quyền truy cập repo.

## 2. Lưu token trên VPS bằng aaPanel

Token nằm **ngoài thư mục source**, tại:

```text
/www/server/app-update/github-token
```

1. Mở **aaPanel → Files**, vào `/www/server/app-update`.
2. Tạo file tên **github-token** nếu chưa có; nếu đã có thì mở để thay nội dung.
3. Dán **chỉ token**, một dòng văn bản UTF-8, không BOM. Không thêm `Bearer`, dấu nháy, `TOKEN=` hoặc đoạn JSON.
4. Lưu file.
5. Mở Terminal của aaPanel bằng tài khoản root và chạy:

```bash
chown root:root /www/server/app-update/github-token
chmod 600 /www/server/app-update/github-token
stat -c '%a %U:%G %n' /www/server/app-update/github-token
```

Kết quả quyền file cần là:

```text
600 root:root /www/server/app-update/github-token
```

VPS hiện dùng updater SSH dưới tài khoản root. Với VPS khác, file phải thuộc tài khoản thực sự chạy host updater và chỉ tài khoản đó được đọc/ghi.

Nếu không có thư mục `/www/server/app-update` hoặc trang báo updater chưa cấu hình, làm phần updater trong [DEPLOYMENT.md](../DEPLOYMENT.md) trước; tạo riêng file token chưa đủ để thiết lập kết nối SSH.

Không đưa token vào Git, `.env` của app, Docker image, thư mục `public/`, nội dung lệnh `echo TOKEN...` hoặc tin nhắn hỗ trợ. Không cần sửa Compose hay restart container: host đọc token khi gọi GitHub API.

Hướng dẫn dùng đường dẫn mặc định. Nếu VPS đã đặt `UPDATE_GITHUB_TOKEN_FILE` trong môi trường host updater, lưu tại đường dẫn đã đặt; chỉ export biến trong một Terminal khác không đổi môi trường của forced-command SSH.

## 3. Kiểm tra kết nối mà chưa chạy Full CI

Trong Terminal của aaPanel, chạy:

```bash
cd /www/wwwroot/quangit.pro
docker compose exec -T app node -e 'const s=require("./services/systemUpdates"); s.ciStatus().then(d=>console.log(JSON.stringify(d))).catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>s.close())'
```

Lệnh chỉ đọc trạng thái qua kết nối app → host → GitHub; không dispatch workflow và không in token.

- `fullCi.available: true`: host đọc được danh sách lượt chạy trên GitHub. Nếu là `not_run`, commit này chưa có Full CI phù hợp, không phải lỗi cấu hình.
- `reason: token_missing`: host không tìm thấy token hợp lệ ở file cần đọc.
- `reason: github_unavailable`: kiểm lại token/quyền/repo và kết nối từ VPS tới GitHub.

Kiểm tra đọc thành công **chưa chứng minh quyền Actions ghi**. Quyền dispatch được xác nhận khi bạn chủ động bấm Chạy Full CI và GitHub tạo lượt chạy.

## 4. Chạy từ giao diện

1. Đăng nhập admin QuangIT, vào **Hệ thống nâng cao → Quản lý cập nhật**.
2. Bấm **Cập nhật trạng thái CI** sau khi lưu token để đọc lại ngay, hoặc mở lại trang. Cache trạng thái thường tối đa 15 giây.
3. Bấm **Chạy Full CI** và hoàn tất xác thực lại nếu hệ thống yêu cầu.
4. Chờ trạng thái chuyển từ đã yêu cầu → đang chờ → đang kiểm thử → kết quả.
5. Bấm **Xem lượt chạy / log CI** để xem chi tiết trên GitHub.

Người xem cần quyền `updates.read`; người chạy cần `updates.write`, cùng xác thực gần đây. Admin mặc định có quyền này. Hệ thống giới hạn tần suất và chặn yêu cầu trùng khi đang có lượt chạy.

| Trạng thái | Ý nghĩa |
| --- | --- |
| Đã yêu cầu / Đang chờ / Đang kiểm thử | Chưa có kết quả cuối |
| PASS | Lượt Full CI phù hợp đã hoàn thành thành công |
| FAIL / Hết thời gian / Đã hủy / Đã bỏ qua | Không được coi là PASS |
| Chưa xác nhận được lượt chạy | Mở GitHub và cập nhật trạng thái trước khi bấm lại; yêu cầu trước có thể đã được nhận |

Nút chọn SHA đầy đủ của bản đang chạy, gọi workflow trên nhánh main với `production=true`. Bộ test chạy trên runner GitHub và database kiểm thử riêng; bước browser production kiểm trang public của quangit.pro.

Chứng nhận release là bước riêng: Release Evidence xác minh run/jobs và đúng SHA/version/environment trước khi ghi evidence. PASS cũ của commit khác không chứng nhận bản hiện tại; deploy mới trong lúc kiểm thử có thể khiến browser/evidence của lượt cũ không còn phù hợp. Xem [AUTOMATED_RELEASE_EVIDENCE.md](AUTOMATED_RELEASE_EVIDENCE.md).

## 5. Xử lý lỗi thường gặp

| Hiện tượng | Cách kiểm tra |
| --- | --- |
| Nút Chạy Full CI bị khóa, báo thiếu token | Đúng tên `github-token`, đúng đường dẫn, file có token một dòng, quyền 600; bấm cập nhật trạng thái |
| Đọc được trạng thái nhưng yêu cầu chạy bị lỗi | Token phải có Actions **Read and write**, không chỉ Read-only; kiểm repo myapp và hạn token |
| Không đọc được GitHub | Token hết hạn/bị thu hồi, chọn sai Resource owner/repo hoặc VPS mất DNS/HTTPS tới api.github.com |
| Updater chưa cấu hình/không kết nối được host | Kiểm updater SSH, private key và fingerprint theo DEPLOYMENT.md |
| SHA không khớp khi yêu cầu chạy | Chờ deploy đang diễn ra kết thúc rồi mở lại trang; không tự sửa SHA để vượt kiểm tra |
| Có PASS nhưng certification vẫn chờ | Xem workflow Release Evidence và đối chiếu đúng SHA runtime; không ghi PASS thủ công |

## 6. Khi token hết hạn

Tạo token mới với cùng repo/quyền, thay nội dung file bằng aaPanel, giữ quyền 600 rồi cập nhật trạng thái CI. Xác nhận token mới dùng được trước khi thu hồi token cũ. Không cần build hoặc deploy lại.

## 7. Chạy trực tiếp từ GitHub khi chưa có token trên VPS

Mở [Full CI trên GitHub Actions](https://github.com/ismd5/myapp/actions/workflows/full-ci.yml), đăng nhập tài khoản có quyền repo, chọn **Run workflow**:

- Branch: `main`.
- `sha`: SHA 40 ký tự của bản đang chạy; lấy từ `release.releaseSha` ở `https://quangit.pro/api/system/health`.
- `production`: bật để kiểm production và yêu cầu recorder ghi evidence.

Chỉ để SHA trống khi muốn kiểm main hiện tại; main có thể khác bản đang deploy. Với SHA chưa deploy, dùng `production=false` để chỉ kiểm source.

Full CI chỉ chạy khi chủ repository yêu cầu rõ hoặc chủ động bấm nút; không còn lịch tuần và trigger PR/nhãn. Quy tắc test/merge/deploy tại [CI_POLICY.md](CI_POLICY.md).

## Tài liệu đối chiếu

- [GitHub: tạo và quản lý personal access token](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens).
- [GitHub: quyền Actions ghi cho workflow dispatch](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event).
- Source: `scripts/system-ci.php`, `scripts/update-agent.php`, `scripts/verify-release-evidence.php`, `services/systemUpdates.js`, `.github/workflows/full-ci.yml`.

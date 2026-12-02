# Tự sửa mã và phát hành QuangIT

## Trình chỉnh sửa trong Admin

Mở **Hệ thống nâng cao → Mã nguồn & trợ lý AI → Trình chỉnh sửa mã nguồn**.
Tìm tên file bằng Ctrl/⌘+P, mở các file thành tab và dùng **So với bản đã lưu**
để kiểm tra phần còn đang sửa. **Lưu tất cả** ghi từng bản nháp với revision
riêng. Xem **File đã thay đổi**, rồi chọn **Kiểm tra** hoặc **Áp dụng Docker**.
Dùng **Đồng bộ mã nguồn hệ thống** để lấy cây Git, rồi đối chiếu danh sách trong
hộp xác nhận. Hệ thống chạy kiểm thử đúng bản nháp trước khi build Docker.
Biên nhận liệt kê các tệp chờ phát hành qua GitHub, Android hoặc quy trình host. Theo dõi biên nhận nếu mất kết nối hoặc
trang được tải lại.

Áp dụng cục bộ trực tiếp là luồng một primary. Dùng thử trên lab trước khi áp
dụng ở production. Nếu có thay đổi schema, kiểm tra khả năng phiên bản cũ đọc dữ
liệu đã migrate trước khi dựa vào rollback bằng image. Fleet nhiều node vẫn dùng
cổng phát hành hiện có. Gói image bên dưới dành cho chuyển và thử ứng viên, không
phải bằng chứng được Fleet chấp nhận.

## Tạo và mang image sang máy khác

Dùng checkout Git riêng trên máy build/lab với Node.js, npm và Docker. Chuẩn bị
dependency với `npm ci` và hai fixture bằng `docker pull mongo:8` và
`docker pull redis:8-alpine`. Có thể clone từ Git riêng hoặc Git bundle đầy đủ.
Các lệnh build không gọi GitHub Actions hoặc GHCR. Docker Hub, npm và kho gói nền
vẫn cần kết nối hoặc bản mirror/cache phù hợp khi dựng image mới.

Tạo một khóa Ed25519 cho máy build và sao chép khóa **công khai** sang máy nhận.

```bash
umask 077
openssl genpkey -algorithm Ed25519 -out /secure/quangit-builder.pem
openssl pkey -in /secure/quangit-builder.pem -pubout -out /secure/quangit-builder.pub
```

Commit các thay đổi rồi build. Dùng SHA đầy đủ của bản gốc đã biết; nếu chỉ có
một commit, truyền SHA của HEAD để chạy nhóm kiểm tra chuẩn.

```bash
node scripts/local-release.js build "$(git rev-parse HEAD^)" /srv/quangit-release /secure/quangit-builder.pem
node scripts/local-release.js verify /srv/quangit-release /secure/quangit-builder.pub
node scripts/local-release.js load /srv/quangit-release /secure/quangit-builder.pub
```

Thêm `--clean` cho lần dựng không dùng build cache. Luồng lấy đúng mã đã commit,
chạy kiểm tra, build Docker bằng base image đã ghim digest, khởi động MongoDB, Redis và ứng dụng trong mạng thử
riêng. Nó xác nhận readiness, SHA và tài nguyên công khai trước khi ký manifest.
Gói gồm `image.tar`, `release.json` và `release.sig`. Chuyển cả ba file bằng kênh
anh kiểm soát. Máy nhận xác minh khóa và checksum rồi nhập đúng image. Giữ phiên
bản đang chạy và bản quay lui tốt gần nhất ở một nơi riêng. Lệnh load chỉ nhập
image; dùng quy trình deploy hiện có để thay thế ứng dụng.

## Kiểm tra qua SSH khi Admin gián đoạn

Chạy từ thư mục Docker Compose của QuangIT. Có thể đặt `QUANGIT_COMPOSE_DIR` nếu
script nằm ở checkout riêng đã xác minh. Với bản cài dùng `compose.json`, đặt
`QUANGIT_COMPOSE_FILE=compose.json` và truyền `COMPOSE_PROJECT_NAME` nếu dự án
được đặt tên riêng khi cài.

```bash
node /opt/quangit/scripts/local-ops.js status
node /opt/quangit/scripts/local-ops.js ready
node /opt/quangit/scripts/local-ops.js logs vps-manager 80
```

`ready` nhận SHA dự kiến để trả mã lỗi khi bản thực tế lệch. `logs` nhận
`app`, `vps-manager`, `mongodb` hoặc `redis`. Dùng **Máy chủ và Tự động hóa**
để xem các quy tắc hiện có và thử dry run. Tác vụ tự phục hồi bị gián đoạn chuyển sang
trạng thái cần đối soát sau khi hết heartbeat; phản hồi đến muộn không đổi kết quả này.
Kiểm tra trạng thái và biên nhận khi
lệnh bị ngắt giữa chừng trước khi chạy lại thao tác thay đổi dữ liệu.

## Module mẫu để cá nhân hóa

Sao chép `templates/personal-addon` ra thư mục làm việc. Đổi ID trong manifest,
selector và URL trong UI. `server.js` có handler kiểm tra đầu vào và có thể mở
rộng bằng các quyền addon thực sự cần. Đóng gói bằng trình kiểm tra addon sẵn có.

```bash
node scripts/pack-personal-addon.js /srv/my-addon /srv/my-addon.zip
```

Tải ZIP vào **Admin → Addon**, kiểm tra quyền và bật riêng trên lab. Manifest mẫu
dùng quyền truy cập Admin và không yêu cầu capability. Nâng version khi cập nhật.
Tắt addon để dừng phục vụ. Nếu thêm dữ liệu, dùng storage theo phạm vi addon và
khai báo hợp đồng phiên bản dữ liệu. Nếu thêm background job, dùng API
`jobs:enqueue` của native addon đã được duyệt. Với tính năng tích hợp trực tiếp
vào Core, dùng `services/featureFlags.js` để thử trên nhóm anh chọn trước khi mở
rộng. Tham khảo [hợp đồng Addon](ADDONS.md) cho quyền và migration.

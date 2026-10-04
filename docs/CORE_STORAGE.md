# Core Storage / Media Manager

Core Storage là lớp lưu file chung của hệ thống. Module không nên tự ghép đường dẫn `public/uploads` hoặc gọi `fs.writeFile` trực tiếp cho media công khai.

## API

`services/storage.js` cung cấp:

- `save(namespace, buffer, options)`
- `remove(urlOrName, options)`
- `list(namespace, options)`
- `stats()`
- `url(namespace, name)`
- `imageExtension(buffer, mime)`

Namespace hiện dùng:

- `avatars` — avatar tài khoản.
- `site` — logo, favicon và icon PWA.
- `site/studio` — media của trình chỉnh sửa giao diện.

Các URL public vẫn giữ dạng `/uploads/<namespace>/<file>` nên tương thích dữ liệu cũ và backup hiện tại.

## Quy tắc

- Luôn dùng Storage service thay vì require `fs/path` ở nhiều module.
- Storage service kiểm tra namespace, filename và path traversal.
- Module sở hữu dữ liệu chịu trách nhiệm xóa file của mình để tránh tham chiếu mồ côi.
- Trang Core Platform → Storage chỉ quan sát và liệt kê file; không xóa file trực tiếp.
- Backend hiện là `local` trên Docker volumes. Biến `STORAGE_ROOT` chỉ dùng khi cần thay root/test.
- `storage_driver` được tách riêng để sau này có thể bổ sung R2/S3/MinIO mà không đổi API của module.

## Permission

- `storage.read` — xem Storage Center và danh sách file.
- `storage.write` — dành cho thao tác quản trị storage trong các nâng cấp sau.

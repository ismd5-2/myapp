# Object Storage — S3 / R2 / MinIO

Core 1.47.0 bổ sung [Storage Lifecycle R7](STORAGE_LIFECYCLE.md) trên Core Storage hiện có. Admin → Hệ Thống Nâng Cao → Storage dùng quyền `storage.read`/`storage.write`. Mặc định `local`; triển khai bản mới không tự bật dịch vụ bên ngoài.

## Cấu hình và chuyển local → S3

1. Giữ Driver là `local`. Điền endpoint, region, bucket, prefix và access/secret key; lưu.
2. Chọn Thao tác → Kiểm tra đọc/ghi/xóa. Kiểm tra HeadBucket và tạo/đọc/checksum/xóa object ngẫu nhiên trong `<prefix>.health/`. Khóa cần ListBucket, GetObject, PutObject, DeleteObject; giới hạn quyền vào bucket/prefix riêng.
3. Chọn Xem trước và sao chép local. Hộp thoại hiện số file; Hủy không tạo job. Job `storage.copy` chạy qua Job Queue/System Tasks, recheck quyền actor và phiên bản cấu hình từng file.
4. Đợi job thành công; xử lý xung đột nếu có rồi chạy lại. File local được giữ, object cùng SHA-256 được bỏ qua; object khác nội dung chặn job, không bị ghi đè. Object mới dùng conditional Put (`If-None-Match: *`) và được GET/checksum sau ghi.
5. Dùng Storage Lifecycle: chuẩn bị target S3, Copy / resume rồi Activate verified target; manifest/checksum được kiểm lại trước commit. Save settings không chuyển driver. Avatar/logo/Site Studio/PWA giữ URL cũ.

| Backend | Endpoint | Region |
| --- | --- | --- |
| AWS S3 general-purpose bucket | Để trống dùng endpoint AWS chuẩn | Region thật của bucket, ví dụ `ap-southeast-1` |
| Cloudflare R2 | `https://<account-id>.r2.cloudflarestorage.com` | `auto` |
| MinIO / S3-compatible | HTTPS endpoint của S3 API, không phải console và không kèm bucket/path | Region của server, thường `us-east-1` |

Endpoint HTTPS; HTTP chỉ cho loopback để kiểm thử cục bộ. Không nhận user/password, query/hash/path trong endpoint. Endpoint tùy chỉnh dùng path-style. Prefix mặc định `media/`, kết thúc bằng `/`; bucket/prefix dành riêng cho **media công khai qua ứng dụng**. Bucket không cần public ACL: máy chủ ký request rồi stream dữ liệu. Không đặt file riêng tư vào prefix này.

Trước cutover R7, access/secret key là Config `storage_s3_access_key`/`storage_s3_secret_key`, mã hóa AES-GCM bằng `TOTP_ENCRYPTION_KEY` hiện có. Form/API chỉ trả cờ đã cấu hình; để trống giữ khóa cũ. Inventory Credentials có hai mục Object Storage riêng, không dùng `s3_access_key`/`s3_secret_key` của offsite backup. Sau cutover, storage_active_target chứa key mã hóa và là nguồn chuẩn; xoay key tại Storage, Credentials Center báo metadata của key đang hoạt động. Credential validation tại inventory là local; dùng Storage → Kiểm tra để kiểm tra provider thực tế.

## Contract, trạng thái và giới hạn

- Upload/xóa dùng Core Storage chung. Giới hạn tối đa 100 MiB/file, giới hạn thấp hơn của module vẫn áp dụng.
- Media GET/HEAD giữ URL, ETag, Last-Modified, single byte range và cache 5 phút. Object 404 được đọc từ local; provider lỗi/403/timeout trả 503.
- Xóa khi S3 hoạt động xóa cả object và bản local cùng đường dẫn để không xuất hiện lại qua fallback.
- Stats/list phản ánh driver chính; không cộng local fallback. Stats quét tối đa 10.000 object, trả `truncated`; list namespace tối đa 1.000, chỉ có file trực tiếp.
- Copy tối đa 10.000 file, bỏ symlink và file tại root không theo contract namespace. Có thể thành công một phần; giữ local và chạy lại an toàn. Job không tự retry; dùng preview mới khi cấu hình thay đổi.
- MongoDB lease `storage` tuần tự hóa copy, đổi cấu hình và save/remove trên replicas; thao tác khác nhận 409. Không chỉnh file trực tiếp bên ngoài ứng dụng trong lúc copy.
- Module Registry probe HeadBucket, hiển thị healthy/degraded. Audit/socket chỉ phát metadata theo quyền. Socket chung cập nhật tab sạch/reconnect, giữ draft chưa lưu, hủy listener khi rời tab; không polling.
- Copy legacy không phải đồng bộ hai chiều. R7 có đối soát local/remote/reference, reverse migration và purge theo manifest; legacy Repair orphan-media không còn được phép xóa.

## Chuyển VPS, backup và phục hồi

Giữ Config MongoDB, `TOTP_ENCRYPTION_KEY`, local và **bucket/prefix đang hoạt động** khi chuyển VPS. Core backup lưu MongoDB/local uploads; **không đóng gói object remote**. Offsite S3 backup là tính năng riêng. Thiết lập backup/versioning/lifecycle cho bucket ở provider và kiểm tra khôi phục trước khi xóa bản local.

Khi driver đã là S3, UI/API chặn đổi driver/endpoint/bucket/prefix để tránh mất truy cập file remote-only. Có thể xoay credential hoặc đổi region khi health pass. Chuyển target/quay về local dùng manifest R7 có checkpoint, checksum và bước kích hoạt riêng; không chỉnh Config thủ công. Xem STORAGE_LIFECYCLE.md cho reverse migration, rollback sau upload mới và pointer recovery. Các upload sau chuyển chỉ ở remote. Rollback source trước 1.27.0 cần phục hồi đầy đủ local và đặt driver local trước khi chạy source cũ.

Kiểm thử tự động dùng AWS SDK thật với HTTP S3 fixture có SigV4, MongoDB và Chrome. Cần chạy Kiểm tra với khóa AWS/R2/MinIO của bạn để xác nhận tài khoản thực tế.

Tài liệu provider: [AWS conditional writes](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html), [R2 S3 API](https://developers.cloudflare.com/r2/api/s3/api/).

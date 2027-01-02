# Quản lý Cloudflare · Cloudflare Manager

Admin Dashboard → Hệ Thống Nâng Cao → Hạ tầng → Cloudflare.

## Kết nối và phạm vi

Quản trị viên chọn zone trong Tổng quan. Zone hiện có trong Trung tâm phòng thủ được phát hiện theo ID và giữ nguyên quyền phòng thủ. Thêm zone bằng ID Cloudflare và API token có quyền đọc Zone cùng DNS. Token DNS Write và Cache Purge dùng riêng theo zone. Các cờ ghi DNS và xóa cache mặc định tắt. Token được mã hóa và chỉ gửi từ máy chủ. DNS, Bảo mật, Cache và Lịch sử luôn thuộc zone đang chọn. Khóa R2 được quản lý ở Sao lưu.

Bảng DNS hỗ trợ phân trang phía máy chủ. Các thao tác ghi yêu cầu phiên quản trị mới xác thực. Khi soạn thay đổi, xem trước các bản ghi và xác nhận. Tắt proxy cho toàn bộ nhóm A/AAAA cùng hostname hoặc xóa bản ghi yêu cầu nhập hostname đầy đủ. Trường hợp có thay đổi trong Cloudflare Dashboard, mở lại bản xem trước. Nếu tác vụ chưa rõ kết quả, dùng Đối soát trong Lịch sử để đọc lại trạng thái trước khi quyết định thao tác tiếp.

Bảo mật hiển thị thông tin SSL, Under Attack Mode, ruleset và trạng thái URL Blocklist bằng quyền đọc sẵn có. Số lượng ruleset đã đọc và phiên bản đã đối soát xác nhận cấu hình. Bằng chứng chặn thực tế được kiểm qua Trung tâm phòng thủ.

Tab Cache chấp nhận nhiều URL, mỗi dòng một URL, và giữ path/query đã nhập. Mỗi lô được ghi trong Lịch sử và chạy qua hàng đợi Trung tâm tác vụ. Lịch sử hiển thị số URL thuộc các lô Cloudflare đã chấp nhận. Dùng URL thử có ETag hoặc phiên bản nội dung để xác minh việc phục vụ dữ liệu mới. Với cache key tùy chỉnh phụ thuộc cookie/header, phiên bản này gửi purge URL cơ bản và kết quả hiệu lực với biến thể cần kiểm chứng riêng.

## Biểu mẫu, chẩn đoán và nhập/xuất

Trong bảng DNS, quản trị viên toàn quyền chọn **Sửa** ngay trên dòng cần đổi khi zone cho phép ghi. Sửa hostname và giá trị. Để trống TTL để dùng chế độ tự động hoặc nhập từ 60 đến 86.400 giây. TTL tự động được khóa khi bật proxy. MX có thêm ưu tiên, CAA có thêm cờ và thẻ. Loại bản ghi được giữ nguyên. Muốn bật hoặc tắt proxy, dùng menu **Thao tác**.

Chọn **Xem trước** để so sánh hai phiên bản trong dòng. **Quay lại chỉnh sửa** giữ các giá trị vừa nhập. **Hủy** hoặc Esc bỏ bản nháp. Chọn **Áp dụng** để ghi rồi kiểm tra kết quả. Nếu bản xem trước hết hạn hoặc xung đột, đối chiếu giá trị hiện tại trước khi xem trước lại. Hoàn tất dòng đang sửa trước khi đổi dòng, bộ lọc hoặc zone.

Thêm bản ghi, thêm tên miền phụ và cấu hình kết nối vẫn mở hộp thoại. Trong cấu hình kết nối, để trống ô token để giữ giá trị đã lưu.

Tại Tổng quan, **Kiểm tra kết nối** đọc danh tính zone và DNS theo quyền đã cấp. Chỉ thao tác thực tế mới cung cấp bằng chứng quyền ghi hoặc purge. **Kiểm tra DNS** hiển thị cấu hình Cloudflare, kết quả nameserver và resolver công khai, DNSSEC, TLS và phản hồi HTTPS khi áp dụng được. Trạng thái có mốc quan sát. Với proxy, địa chỉ công khai có thể là địa chỉ Cloudflare.

**Lịch sử** lọc theo thao tác, trạng thái, hostname, tên tài khoản và khoảng ngày UTC. Mở chi tiết để theo dõi lô purge, lỗi và tác vụ liên quan. Có thể đối chiếu ETag của một URL đã được Cloudflare chấp nhận purge với ETag phiên bản mới dự kiến. Kết quả dựa trên HEAD, giữ nguyên đường dẫn và query, và xác minh phiên bản quan sát được tại điểm kiểm tra.

JSON xuất tối đa 2.000 bản ghi A, AAAA, CNAME, MX, TXT và CAA theo zone. Khi nhập, chọn tối đa 25 dòng mỗi lần. Để thêm bản ghi, thêm dòng theo cấu trúc tệp và bỏ trường `id`. Để cập nhật, giữ ID và sửa giá trị, với trạng thái proxy cũ được giữ. Để xóa, thêm `"change": "delete"`, giữ ID và xác nhận bằng tên zone. Việc loại một dòng khỏi tệp chỉ bỏ qua dòng đó. Sau khi áp dụng, mở Lịch sử để kiểm tra DNS công khai hoặc xem trước phương án khôi phục.

## Website mới với HTTPS

Chọn Thêm tên miền phụ → Tạo DNS + Nginx/HTTPS, chọn đích Nginx và một upstream đã có. Host phải là Nginx hệ thống đang chạy, có năng lực sửa cấu hình, cho phép cổng 443 và có hồ sơ TLS. Hồ sơ cho phép hostname cụ thể hoặc wildcard một cấp và trỏ tới chứng chỉ tin cậy công khai đã cấp, được gia hạn bởi hệ điều hành hoặc công cụ hiện có. Ví dụ cấu hình root-owned trong policy Nginx Manager:

    "listenPorts": [80, 443],
    "tlsProfiles": {
      "lab": {
        "domains": ["*.lab.example.com"],
        "certificate": "/etc/letsencrypt/live/lab.example.com/fullchain.pem",
        "privateKey": "/etc/letsencrypt/live/lab.example.com/privkey.pem"
      }
    }

Đường dẫn và đích của symlink phải hợp lệ với chính sách tệp của host. Giữ reload sau gia hạn như cấu hình đích. Trên zone proxied, chứng chỉ edge phải phủ tên miền mới. Sau khi Nginx Manager xác nhận định tuyến cục bộ và chứng chỉ, ISMD5 tạo DNS rồi kiểm tra công khai HTTPS bằng dấu nhận diện vhost. Chế độ SSL/TLS của Cloudflare được đọc để chẩn đoán.

Khi Nginx thất bại, mở Nginx Manager để xem biên nhận và trạng thái hoàn tác. Nếu DNS đã xuất bản nhưng HTTPS còn chờ, kiểm tra cache phân giải, chứng chỉ edge và đích của bản ghi. Lịch sử giữ trạng thái đang chờ hoặc lỗi, cùng mã tác vụ. Khi cần gỡ cấu hình đã áp dụng, xác minh quyền sở hữu và dùng biên nhận Nginx Manager để khôi phục sau khi cập nhật DNS thích hợp.

## English

Select a zone under Advanced System → Infrastructure → Cloudflare. The manager can read the existing Defense zone and accepts additional scoped zone/DNS tokens. DNS Write and Cache Purge use separate credentials. Production starts in read-only mode. DNS preview binds the selected zone, credentials revision and record snapshot. Reopen the preview after out-of-band edits. Use Reconcile for uncertain writes, and use Restore in History only after reviewing the current record and proposed values. DNS resolution and configuration acceptance are separate checks.

To create a site, choose a running Nginx system instance with an approved upstream and a preinstalled TLS certificate profile covering the new hostname. Confirm the proposed DNS and Nginx change. The public HTTPS probe must match the generated vhost; proxy mode additionally expects Cloudflare HTTP evidence. Nginx Manager receipts control rollback and provide details if a host mutation needs attention. Purge only the listed URLs through Cache. The provider acceptance count represents accepted batches. Confirm fresh content independently using a known version or ETag.

With full admin access and zone writes enabled, choose **Edit** on a DNS row. Edit the hostname, value, MX priority or CAA flags and tag. Leave TTL blank for automatic mode or enter 60 to 86,400 seconds. Proxied records always use automatic TTL. The type is fixed. Use **Actions** to change proxy status.

Choose **Preview** to compare the values in the row. **Back to editing** keeps your draft. **Cancel** or Esc discards it. Choose **Apply** to write. If the preview expired or conflicts, check the current values and preview again. Finish the edit before switching rows, filters or zones.

Adding records, creating subdomains and updating connections still use dialogs. Open the connection check to see which read calls succeeded. DNS diagnostics show authoritative and recursive observations, DNSSEC, TLS and public HTTPS results. Filter History to review edits, cache batches and task details. For an accepted purge URL, enter the expected new ETag to compare it to a public HEAD response.

The version 1 JSON exchange supports A, AAAA, CNAME, MX, TXT and CAA on the same zone. Select at most 25 rows per preview. A row without an ID proposes a new record. A row with an ID updates that record. Set `"change": "delete"` on a selected row and confirm the zone name to delete it. Open History to observe public DNS after writing or to preview a restoration.

## Nghiệm thu theo môi trường

- Hai zone độc lập và đọc đúng quyền. Với mẫu DNS, xác minh tạo, sửa, tắt proxy nhóm, xóa, khôi phục, thay đổi từ Cloudflare Dashboard và kiểm tra công khai.
- Dùng hostname cách ly, hồ sơ chứng chỉ phù hợp và origin thử. Kiểm tra định tuyến Nginx, HTTPS, lỗi cấp chứng chỉ hoặc thiếu chứng chỉ và luồng khôi phục.
- Purge nội dung mẫu bằng URL, đối chiếu phiên bản mới và một URL ngoài danh sách. Kiểm tra kết quả từng lô và Retry-After.
- Sau khi các điều kiện đạt, mở production ở chế độ đọc và dùng pipeline hiện có để công bố đúng SHA. Bật quyền DNS và Cache theo yêu cầu trên từng zone.

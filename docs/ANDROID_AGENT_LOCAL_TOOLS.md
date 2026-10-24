> Cập nhật v0.6.17: mở **Postman** hoặc **Tự động hóa** trực tiếp từ footer; **Cài đặt** ở cuối. WebSocket nằm trong Postman → Thao tác khác. Xem hướng dẫn hiện hành tại [Postman và Recorder](ANDROID_AGENT_POSTMAN_RECORDER.md). Nội dung v0.6.13 bên dưới giữ để tham khảo lịch sử; các giới hạn hỗ trợ đã được mở rộng ở v0.6.14–0.6.17.

# Android Agent v0.6.13 — API Client và kịch bản cục bộ

## Mở công cụ

Android Agent → Cài đặt → Công cụ trên điện thoại → API Client & Kịch bản cục bộ. Giao diện native Morphe, không cần đăng nhập Admin Dashboard.

## API Client (lấy cảm hứng từ Postman PC)

- Hỗ trợ HTTP GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS; URL chứa query, headers JSON, raw body.
- Authentication: None, Bearer Token và Basic Auth; biến môi trường viết dạng dấu ngoặc kép {{name}} trong URL/headers/body/token.
- Test: expected HTTP status và expected response substring; phản hồi hiển thị status, duration, headers, text; hỗ trợ lưu nhiều request, Load/Delete, import/export collection dạng JSON qua clipboard.
- API presets và tokens được lưu bằng Android Keystore AES-GCM trong preferences riêng của APK; không đồng bộ với Admin. Export ra clipboard chỉ khi người dùng xác nhận, có cảnh báo lộ thông tin nhạy cảm.
- Giới hạn 50 request, body 128 KiB, response hiển thị 512 KiB, timeout 45 giây; không tự động retry hành động có tác dụng phụ. HTTP không có TLS nên chỉ dùng với mạng và API đáng tin cậy.
- Chưa hỗ trợ đầy đủ Postman PC: OAuth2 tự lấy token, cookie jar, multipart/SAF upload file, WebSocket/gRPC, pre-request JavaScript, import OpenAPI và visual Collection Runner.

## Kịch bản UIAutomator cục bộ

- Tạo, chỉnh sửa, lưu, load và chạy kịch bản JSON ngay trên điện thoại, import/export cục bộ, không cần Admin Dashboard hoặc server có mạng.
- Backend UI có sẵn: ADB Wireless, Shizuku hoặc Accessibility; phải bật Quyền điều khiển giao diện trước khi chạy.
- Bước chạy: tap, swipe, wait, tapText, waitText, text (Accessibility), back, home, recent, ocrContains, launchApp (ADB shell) và apiRequest (gọi một API preset được lưu bằng API Client).
- repeat có thể là số nguyên từ 1 đến 100000 hoặc chuỗi forever để chạy liên tục; bấm Dừng để hủy. Giới hạn cấu trúc JSON chỉ để tránh treo máy; không áp giới hạn tổng số vòng chạy khi repeat=forever.

Ví dụ nhập vào trình soạn thảo JSON:

    {
      "name":"Kiem tra don hang",
      "repeat":"forever",
      "steps":[
        {"type":"wait","ms":1000},
        {"type":"tapText","value":"Đặt món","match":"contains"},
        {"type":"waitText","value":"Thành công","match":"contains","timeoutMs":10000},
        {"type":"ocrContains","value":"Đã đặt"},
        {"type":"apiRequest","requestName":"Check order","expectedStatus":200}
      ]
    }

## Chỉ một loại kịch bản được chạy trong một thời điểm

1. Kịch bản Admin xin khóa thiết bị bằng lệnh automation_begin trước thao tác đầu và nhả bằng automation_end khi hoàn tất/dừng. Bảo vệ hai lớp: lease MongoDB và khóa thực thi Android.
2. Kịch bản cục bộ xin khóa local trước khi thực hiện. Khi một bên đang chạy, bên kia nhận lỗi AUTOMATION_BUSY; các kịch bản đã lưu, kết nối Admin và cấu hình vẫn tồn tại.
3. Android giữ khóa cho tới khi lệnh hiện tại thực thi xong, kể cả lúc mất kết nối. Hủy, thất bại hoặc hoàn thành sẽ nhả khóa. Khóa Admin cũ được xử lý bằng TTL khi không còn lệnh thực thi.
4. Không cho chạy lệnh shell tùy ý, không bypass màn hình bảo vệ hoặc root; không retry tự động lệnh chạm khi kết quả chưa xác định. Không có đồng bộ dữ liệu kịch bản tự phát giữa hai hệ thống.

## Quy trình phát hành

Tuân thủ AGENTS.md và docs/ANDROID_AGENT_RELEASE_VPS2.md. Bản v0.6.13 versionCode 20, ký đúng chứng chỉ cũ; sau Fast CI + Android Agent CI + Android Automation CI mới merge và phát hành qua VPS2. Không tự chạy Full CI.

Nghiệm thu trên Android thật còn cần kiểm chứng riêng: script không cần Admin, ADB/Accessibility, điều khiển xung đột, lệnh Dừng, API HTTP/HTTPS, import/export và giao diện sáng/tối.

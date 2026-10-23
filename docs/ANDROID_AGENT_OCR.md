# Android Agent OCR — v0.6.12

## Mục đích

Android Agent nhận dạng văn bản **tiếng Việt và tiếng Anh** xuất hiện trên màn hình hiện tại. OCR xử lý **offline trên điện thoại** bằng ML Kit Text Recognition v2, **bundled Latin** `com.google.mlkit:text-recognition:16.0.1`. Không gửi screenshot sang dịch vụ OCR bên ngoài hoặc yêu cầu root, Google Play Services hay tải mô hình lúc chạy. OCR là đọc ảnh, **không** giải CAPTCHA, màn hình khóa hay cửa sổ `FLAG_SECURE`.

## Sử dụng trên Admin Dashboard

1. Mở Admin → Android Agent, đăng nhập với quyền xem/điều khiển và xác thực gần đây.
2. Kết nối thiết bị, bật Quyền điều khiển giao diện trên Android Agent (ADB Wireless, Accessibility hoặc Shizuku), nhận quyền điều khiển tại Admin.
3. Nhấn **Đọc chữ trên màn hình (OCR)**. Kết quả xuất hiện tại thẻ **Nhận dạng chữ (OCR)** và có nút **Sao chép văn bản**.
4. Kết quả gồm văn bản và tọa độ bounding box `[left,top,right,bottom]` tính theo **độ phân giải màn hình thật**. Tác vụ được xử lý một lần cho mỗi requestId và không tự phát lại nếu kết quả chưa xác định.

## Sử dụng trong Kịch bản tự động hóa

Để nhận kết quả chữ đưa vào kịch bản, khai báo `screen.read` và bước `readOcr`:

```json
{
  "formatVersion": 1,
  "id": "doc_chu_man_hinh",
  "title": "Đọc chữ từ màn hình",
  "scopes": ["screen.read"],
  "steps": [{ "type": "readOcr", "output": "visibleText" }]
}
```

Biến `visibleText` chứa văn bản tiếng Việt/Anh nhận dạng được. Với QuickJS automation, sử dụng `api.readOcr()` (cũng yêu cầu `screen.read`); tác vụ thuần `screen.ocr` trả lời lệnh đọc màn hình. Các API cũ `ui.inspect`, `screen.capture` không thay đổi.

## Quyền và giới hạn

- Chỉ chạy khi người dùng đã cho phép tính năng điều khiển giao diện; dashboard cần quyền `android.read` **và** `android.write`, phiên điều khiển hợp lệ và xác thực gần đây.
- ADB/Shizuku chụp ảnh bằng `screencap` với UID shell 2000; Accessibility sử dụng `takeScreenshot`. Khung hình OCR có chiều rộng tối đa 1080px để ưu tiên chữ nhỏ (không dùng ảnh stream 480px).
- Ảnh chỉ truyền **cục bộ** qua Binder vào app và được giải phóng sau nhận dạng. Chỉ **văn bản/toạ độ** của kết quả được gửi qua phiên Socket.IO bảo mật tới Admin; không lưu OCR vào lịch sử lệnh Mongo, audit, console hoặc trên thiết bị. Kịch bản được phép trả text trong outputs của phiên chạy; logs chỉ lưu trạng thái bước.
- Tối đa 160 dòng, 12.000 ký tự, 500 ký tự/dòng; kết quả dài sẽ bị cắt, có cờ `truncated`. OCR và ảnh luôn có thể sai, nhất là chữ nhỏ, tương phản thấp hoặc nội dung chuyển động.
- Không quét nền liên tục; mỗi lần OCR do Admin/kịch bản kích hoạt. Không có bypass bảo vệ Android. Nếu ảnh không chụp được, trả lỗi; không ghi âm, không cần cấp thêm quyền mới.
- Quy trình build/ký/phát hành của Android Agent tuân thủ `AGENTS.md` và `docs/ANDROID_AGENT_RELEASE_VPS2.md`: tăng versionCode, Gradle test/lint/assemble, Fast CI + Android Agent CI, đúng chứng chỉ cũ trước khi tải lên `test.quangit.pro`. **Không chạy Full CI** nếu không yêu cầu.

## Kiểm thử

Unit Node: giao thức, lọc dữ liệu OCR/toạ độ, quyền `screen.read`, bảo vệ không truy cập shell, workflow outputs. Android/Robolectric: ảnh đúng kích thước, metadata. Test Android thật cần kiểm nhận dạng tiếng Việt có dấu và một màn hình `FLAG_SECURE`. Chưa kiểm trên thiết bị thật thì không chứng nhận độ chính xác thực tế.

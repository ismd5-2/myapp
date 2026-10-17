# IsMD5 — Android native package / dynamic branding (17/10/2026)

## Quy tắc

- Android native `applicationId` chính xác `com.ismd5.app`, `namespace` `com.ismd5.app`, Kotlin core `com.ismd5.core`; phiên bản debug `0.4.0-A3`, versionCode `6`. Đã bỏ debug suffix, release signing vẫn **disabled**.
- Backend vẫn chạy tại `https://quangit.pro/` đến khi kiểm chứng DNS, TLS, auth/cookie, OAuth callback, CAPTCHA và Android App Links cho miền IsMD5 mới. Host này **là địa chỉ kỹ thuật**, không phải tên hiển thị thương hiệu.
- TWA cũ `pro.quangit.app` được **giữ nguyên** vì đó là một package độc lập, có trạng thái phát hành/chữ ký riêng. APK native mới **cài như app mới**, không nâng cấp đè package `pro.quangit.app.native.dev`. Không chép token/cookie/Android Keystore xuyên package.
- Tên hiển thị cho trang login/register/loading và Dashboard lấy từ `services/siteSettings.get().appName` thông qua `GET /api/system/native-status` trả `siteName`, `Cache-Control: no-store`. Sau khi đổi tên trên admin website hoặc Android (quyền `settings.write`), mở lại/foreground app sẽ lấy bản mới.
- UI Website dùng `{{appName}}` trong tệp locale, xử lý bởi `services/i18n.translate` và `public/js/i18n.js`; không còn gắn thương hiệu cũ ở các thông điệp vi/en này. Không sửa các biến môi trường CI/đường dẫn production cũ, tên resource nội bộ mang tính tương thích.
- Ứng dụng dùng icon hình học trung tính để không đóng gói biểu tượng thương hiệu cũ. Tên trong **launcher trước khi chạy** cố định là `Application` / `Ứng dụng` theo AndroidManifest, vì Android không hỗ trợ gán nhãn launcher tuỳ ý từ server sau khi cài APK. Sau khi mở, tiêu đề task và nội dung app lấy từ server.
- API đổi tên từ app: `PUT /api/admin/site-settings` chỉ truyền `{ appName }`, CSRF cùng cookie phiên, chỉ mở qua grant `settings.write` và hộp xác nhận. Server xử lý và Audit, không client-side overwrite config local.
- `/.well-known/assetlinks.json` xuất cả binding TWA cũ theo cấu hình và binding native `com.ismd5.app` dùng fingerprint debug cố định. APK debug không dùng chung release signing key. Trên thiết bị thật còn phải xác minh `pm get-app-links com.ismd5.app`.

## Điều kiện nghiệm thu

1. Kiểm tra Kotlin `:core:test`, `:app:compileDebugKotlin`, Node/Fast CI, parity locales và release hygiene.
2. Sau A3 viết app_name mới và kiểm thử, mới chạy `:app:assembleDebug`/`:app:lintDebug`, xác thực package exact `com.ismd5.app`, versionCode 6, fingerprint debug.
3. Chỉ công nhận UI/Android App Links/CAPTCHA/session/process-death khi ADB có máy thử; VPS3 không có `/dev/kvm` và ở lượt trước không có máy ADB.
4. Chuyển thương hiệu trên production bằng config `app_name`/`site_title` (không sửa code để ghi tên cụ thể) sau khi build và deploy thích hợp. Không tự đổi domain, keystore, bảng dữ liệu hay app TWA cũ.
5. A3 native mới có đọc 23 mục và cập nhật tên website; các thao tác admin/write quan trọng khác, A4 device và Android release vẫn PENDING. Không tự chạy Full CI.

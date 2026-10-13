# QuangIT Android TWA/PWA — 2026-10-13

## Kiến trúc và phạm vi

Android package ID cố định `pro.quangit.app`; nguồn website HTTPS: `https://quangit.pro/`.
Launch TWA/WebAPK tại `/app` (cần đăng nhập), khác homepage `/` công khai.
Nguồn Bubblewrap: `android/twa/twa-manifest.json`. Không có mã nguồn Android native tự cập nhật từ server.

Ứng dụng TWA dùng Chrome mở website cùng origin. HTML / CSS / JavaScript / addon web / API
được phát hành bằng cơ chế deploy website hiện có. PWA service worker `public/sw.js` dùng
**network-first cho mọi navigation** và chỉ lưu trang offline chung, không lưu trang tài khoản,
admin, API hoặc session. Khởi động mới sẽ lấy mã web trên server (HTTP cache cần được cấu hình
đúng đối với tệp tĩnh — tránh giữ mã cũ do CDN). `public/js/pwa.js` yêu cầu SW kiểm tra
bản mới một lần mỗi tab/session; không tự reload khi người dùng đang nhập liệu.
Cập nhật JS/CSS thông qua cache browser có thể trễ tối đa TTL của tệp tĩnh nếu URL không đổi.

`GET /api/mobile/version`: metadata release + chính sách, không chứa thông tin xác thực, `no-store`.
`GET /.well-known/assetlinks.json`: Digital Asset Links. Trả `[]` cho đến khi admin cấu hình SHA-256
thật của chứng chỉ ký Android. Không yêu cầu đăng nhập hay phụ thuộc maintenance/setup.
`GET/PUT /api/admin/mobile-app`: cấu hình chứng chỉ, quyền settings.read/write, CSRF với PUT,
recent authentication ở frontend khi lưu, audit và locale vi/en.

Admin → Hệ thống nâng cao → Ứng dụng Android: cài đặt, xem trạng thái xác thực,
đường dẫn endpoint, và liên kết sang Hệ thống → Cập nhật để rollback mã web thật.
Không có chức năng rollback nội dung web riêng biệt cho điện thoại: TWA và website
dùng **cùng một release đang chạy**. Rollback bằng trang Cập nhật ảnh hưởng cả người dùng web.
App native/plugin hoặc thay đổi package ID yêu cầu APK/AAB mới; tuyệt đối không cố OTA mã native.

## Sinh APK/AAB (chưa thực hiện)

Thực hiện ở **máy build riêng / VPS test**, không cài Android SDK lên VPS production chỉ để build.
Cần Java/JDK, Android SDK và `@bubblewrap/cli` tương thích với phiên bản hiện tại.
Cần kết nối Internet và website HTTPS chạy đúng manifest, icon PNG 512x512 và service worker.

```bash
npm install -g @bubblewrap/cli
cd android/twa
bubblewrap doctor
bubblewrap update --skipVersionUpgrade
bubblewrap validate --url=https://quangit.pro/
bubblewrap build
```

Nếu Bubblewrap update không tạo được project từ bản manifest đã cung cấp (phụ thuộc phiên bản CLI),
chạy `bubblewrap init --manifest=https://quangit.pro/manifest.webmanifest` vào **thư mục tạm**,
đối chiếu các giá trị từ `twa-manifest.json` trong repository, rồi build ở đó.
Không ghi đè thông số package ID đã phát hành.

Bản build đầu yêu cầu **tạo/giữ riêng keystore**, alias và mật khẩu.
Bản ký phát hành tạo APK để cài thử và AAB để đưa lên Google Play. **Không commit**
keystore, mật khẩu hoặc APK/AAB vào repository. Cần tăng `appVersionCode` mỗi
lần phát hành native mới, nhưng không cần tăng mỗi khi sửa nội dung web.

Lấy SHA-256 chứng chỉ ký:
```bash
keytool -list -v -keystore android.keystore -alias android
```

Nhập SHA-256 hiển thị vào Admin → Ứng dụng Android. Nếu dùng Play App Signing:
thêm **cả fingerprint chứng chỉ App Signing** của Google Play; không nhầm với upload key.
Kiểm `https://quangit.pro/.well-known/assetlinks.json` (HTTP 200, JSON đúng package ID và SHA-256),
và chứng minh TWA fullscreen trên **Android thật** sau khi đã cài APK đúng chữ ký.
Nếu liên kết không đúng, ứng dụng có thể chỉ mở Custom Tab có thanh địa chỉ.
Không thể tuyên bố Android đã build/cài/test chỉ từ việc có file manifest.

## Acceptance và rollback

- Browser network-first: truy cập lần đầu/mở lại phải thấy bản frontend deploy mới,
  logout/login và single-session hoạt động như website.
- Biểu mẫu đang nhập không bị ép refresh khi SW update; đóng/mở lại mới nhận worker mới.
- Khi offline, chỉ hiển thị trang thử lại; không cache dữ liệu nhạy cảm.
- TWA không vượt origin: link ngoài có thể mở trong trình duyệt, không nhúng như trang nội bộ.
- Kiểm ký đúng sha256, link assetlinks chính xác trên HTTPS, deep link và các quyền thiết bị.
- Khi release web bị lỗi: mở Admin → Hệ thống → Cập nhật → chọn bản đã xác minh → rollback
  theo gate dự phòng hiện có; kiểm runtime SHA/health/readiness. Không rollback bằng việc đổi
  `appVersion` trong `twa-manifest.json`, thay fingerprint hay xóa cache.
- Kiểm riêng tuân thủ Play Store cho thanh toán số (ví/checkout) trước khi phát hành.

## Tests
`node --test test/unit/mobile-app.test.js`; tiếp theo cú pháp/format/static/Fast CI
và web smoke trên môi trường test. Không tự chạy Full CI. Android build + thiết bị thực
là gate riêng, vẫn đang chờ máy build và chứng chỉ ký.

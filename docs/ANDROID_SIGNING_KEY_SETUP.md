# QuangIT Android TWA — khóa ký cố định (2026-10-14)

QuangIT Android package ID: `pro.quangit.app`, signing alias phải là `android`.
Tất cả APK phát hành trực tiếp phải dùng **cùng một keystore**. Không tạo key mới
ở mỗi lần GitHub Actions chạy; không commit vào repo và không gửi key/password
qua tin nhắn.

## Bước 1. Tạo keystore đúng một lần

Thực hiện trên máy riêng tin cậy (hoặc VPS phụ, **không cần VPS production**),
đã cài JDK 17+ với lệnh `keytool`. Chạy:

```bash
umask 077
mkdir -p "$HOME/quangit-android-signing"
keytool -genkeypair \
  -keystore "$HOME/quangit-android-signing/quangit-release.jks" \
  -storetype PKCS12 -alias android -keyalg RSA -keysize 3072 \
  -validity 10000 -dname "CN=QuangIT, OU=Mobile, O=QuangIT, C=VN"
chmod 600 "$HOME/quangit-android-signing/quangit-release.jks"
```

Lệnh sẽ hỏi mật khẩu keystore tương tác; **không** ghi mật khẩu trong command line,
file dự án hoặc shell history. Với `PKCS12`, dùng cùng mật khẩu cho key password
và keystore password nếu chương trình hỏi cả hai.

Sao lưu keystore và mật khẩu vào **ít nhất hai nơi riêng biệt được mã hóa**
(ví dụ ổ ngoài an toàn và kho mật khẩu). Nếu mất khóa sau khi phân phối APK
bên ngoài Google Play, người dùng có thể không cập nhật được phiên bản tiếp theo.

## Bước 2. Đọc fingerprint SHA-256 để xác thực TWA fullscreen

```bash
keytool -list -v -keystore "$HOME/quangit-android-signing/quangit-release.jks" -alias android
```

Sao chép **SHA256** (64 chữ số HEX phân cách bởi dấu hai chấm). Đăng nhập
Admin Dashboard → Hệ thống nâng cao → Ứng dụng Android; nhập fingerprint
SHA-256 vào danh sách, bấm Lưu. Không nhập SHA1/MD5.

Mở `https://quangit.pro/.well-known/assetlinks.json` và xác nhận:
`package_name=pro.quangit.app`, fingerprint khớp hoàn toàn.

Nếu phát hành qua Google Play App Signing: lấy thêm **App signing key certificate**
fingerprint trong Google Play Console → App integrity, nhập vào Admin
**cùng với** fingerprint của APK ký trực tiếp/upload key. Chữ ký Play có thể
khác upload key. Chỉ APK được ký với fingerprint có trong assetlinks mới
xác thực thành công; APK debug có key tạm chỉ để thử ứng dụng.

## Bước 3. Thêm ba GitHub Actions Secrets

Trong repository `isbase64/myapp`, mở:
Settings → Secrets and variables → Actions → New repository secret.

Thêm:

- `ANDROID_TWA_KEYSTORE_BASE64`: nội dung Base64 của **file** keystore.
- `ANDROID_TWA_KEYSTORE_PASSWORD`: mật khẩu đã tạo ở bước 1.
- `ANDROID_TWA_KEY_PASSWORD`: mật khẩu key, thường giống keystore đối với PKCS12.

Để lấy chuỗi Base64 trên Linux:

```bash
base64 -w 0 "$HOME/quangit-android-signing/quangit-release.jks"
```

Copy toàn bộ kết quả vào secret đầu tiên. Không commit kết quả ra file,
không gửi lên chat, không paste vào issue, logs hoặc code. Sau khi tạo đủ
secrets, GitHub Actions runner sẽ giải mã key vào file tạm và ký bản build.

## Bước 4. Build APK/AAB phát hành

GitHub → Actions → Android TWA Package (manual) → Run workflow
→ branch `main`, chọn `release_signed` → Run workflow.

Sau khi PASS, tải artifact `quangit-twa-signed` gồm APK và AAB. Kiểm tra
chữ ký APK bằng apksigner và kiểm SHA-256 key matches website.
Không publish Play Store tự động. Mỗi lần thay đổi **native** cần tăng
`appVersionCode` trong `android/twa/twa-manifest.json` trước khi phát
hành; các thay đổi web/Metronic/backend không yêu cầu build lại APK.

Lựa chọn `qa_debug` không cần secrets, chỉ cho thử cài APK debug. APK debug
không bảo đảm TWA fullscreen vì khóa ký debug không khớp website.

## Phục hồi / rollback

Rollback web dùng Admin → Hệ thống → Cập nhật và áp dụng cho cả website/TWA,
không rollback keystore và không thay đổi package ID. Khi build APK release mới
phải dùng lại keystore đã sao lưu. Google Play App Signing quản lý khóa ký
cuối cùng theo chính sách Play; lưu khóa upload riêng để dự phòng.

# Tạo Android TWA keystore cố định trên VPS 3 (quangit3)

Đã kiểm tra môi trường VPS 3 ngày 2026-10-14:
- hostname `quangit3`, CentOS 8, Docker 26.1.4 hoạt động.
- Không có Java hoặc `keytool` trên host, nên dùng container JDK 17
  thay vì cài RPM vào CentOS 8 đã EOL.
- `/root/quangit-android-signing` hiện là thư mục trống với quyền `700`.
- Package Android: `pro.quangit.app`, alias bắt buộc: `android`.

## 1. Tạo duy nhất một keystore

SSH vào VPS 3 `quangit3` với tài khoản root:

```bash
umask 077
mkdir -p /root/quangit-android-signing
chmod 700 /root/quangit-android-signing

docker pull eclipse-temurin:17-jdk

docker run --rm -it \
  -v /root/quangit-android-signing:/keys \
  eclipse-temurin:17-jdk \
  keytool -genkeypair \
    -keystore /keys/quangit-release.jks \
    -storetype PKCS12 \
    -alias android \
    -keyalg RSA -keysize 3072 \
    -validity 10000 \
    -dname "CN=QuangIT, OU=Mobile, O=QuangIT, C=VN"

chmod 600 /root/quangit-android-signing/quangit-release.jks
ls -lh /root/quangit-android-signing/quangit-release.jks
```

Keytool hỏi mật khẩu hai lần; nhập một mật khẩu đủ mạnh và lưu vào
password manager. **Không chèn mật khẩu vào lệnh**, không gửi qua chat
hoặc ghi vào logs/repository. Không chạy lại `-genkeypair` với đường dẫn
đã có file vì sẽ tạo nguy cơ mất key cũ.

## 2. Xác minh alias và fingerprint

```bash
docker run --rm -it \
  -v /root/quangit-android-signing:/keys:ro \
  eclipse-temurin:17-jdk \
  keytool -list -v \
    -keystore /keys/quangit-release.jks -alias android
```

Copy duy nhất giá trị `SHA256:` (32 byte hex phân cách `:`) vào:
Admin Dashboard → Hệ thống nâng cao → Ứng dụng Android → SHA-256.
Sau khi Lưu, xem `https://quangit.pro/.well-known/assetlinks.json`
và xác nhận package `pro.quangit.app` cùng SHA256.

Nếu tải AAB lên Google Play App Signing, bổ sung cả fingerprint
**App Signing certificate** được Play Console cấp, có thể khác upload key.

## 3. Lưu ba GitHub Secrets

Settings → Secrets and variables → Actions của repo `isbase64/myapp`:

- `ANDROID_TWA_KEYSTORE_BASE64`: copy kết quả lệnh `base64 -w 0
  /root/quangit-android-signing/quangit-release.jks`
- `ANDROID_TWA_KEYSTORE_PASSWORD`: mật khẩu keystore vừa chọn.
- `ANDROID_TWA_KEY_PASSWORD`: mật khẩu alias android. Với PKCS12,
  thường dùng cùng mật khẩu keystore.

Không đưa ba giá trị này vào tin nhắn, ảnh chụp màn hình, file GitHub
hoặc commit. Base64 **không phải mã hóa**; ai có chuỗi đó có thể phục hồi
file key.

## 4. Sao lưu và build

Tạo thêm **bản sao được mã hóa**, lưu nơi khác ngoài VPS 3; kiểm tra có thể
khôi phục file và mật khẩu khi VPS hỏng. VPS 3 không nên là nơi lưu duy nhất.

GitHub Actions → Android TWA Package (manual) → Run workflow:
- `qa_debug`: kiểm quy trình trước, không dùng key cố định.
- `release_signed`: chỉ chạy khi 3 secrets và SHA256 đã cấu hình.
Bản đã ký xuất ra APK + AAB, không tự publish Play Store.

Không đổi `pro.quangit.app`, alias `android` hoặc keystore khi cập nhật
Android native. Thay đổi HTML/CSS/JS trên server vẫn cập nhật qua TWA/PWA
mà không cần build lại APK.


## QA Debug #4 – minSdkVersion compatibility

The `androidbrowserhelper:2.7.4` dependency requires Android API **24** or newer.
The source `android/twa/twa-manifest.json` now declares `minSdkVersion: 24`,
so Bubblewrap does not regenerate a Gradle project with API 23.
The static preflight fails if this is lowered below 24. No `tools:overrideLibrary`
workaround is used because it can cause runtime crashes. This sets the Android
minimum to Android 7.0; it does not affect web/PWA users or update policy.

QA rerun must be a **new manual workflow dispatch** from the merged `main` commit,
not a rerun of the failing commit. The APK artifact is not yet confirmed.
# QuangIT Mobile M4 — Android packaging và nghiệm thu (2026-10-14)

## Phạm vi hiện tại

- M4 bảo tồn kiến trúc Android Trusted Web Activity/PWA đã có:
  package `pro.quangit.app`, host `quangit.pro`, start `/app`.
- Trang web cập nhật khi mở lại: navigation qua service worker dùng network-first;
  frontend CSS/JS phiên bản RELEASE_SHA; không cập nhật mã Android native bằng web.
- Fix UX từ ảnh: đưa nút đăng ký Web Push lên ngay dưới header Thông báo;
  khi ấn lại tab Thông báo để đóng, footer chỉ có **một mục active**.
  Keyboard focus vẫn có outline riêng, touch hover không được tô nền giả.
- Không sửa API nghiệp vụ, addon, MongoDB hoặc auth. Không chạy Full CI.

## Kiểm tra tiền phát hành

Từ root repo:

```bash
node scripts/mobile-twa-check.js
node scripts/mobile-twa-check.js --live
```

`--live` kiểm tra HTTPS manifest, PNG icon, sw.js không cache, version API
no-store, chính sách on-launch/network-first, /app login và assetlinks.
Nếu cần xác minh đã cấu hình chứng chỉ ký:

```bash
node scripts/mobile-twa-check.js --live --require-trust
```

Khi assetlinks trả `[]`, TWA **chưa được xác thực** và có thể xuất hiện thanh trình
duyệt. Không suy diễn rằng apk được ký hay đã kiểm thử trên điện thoại thật.
Nginx aaPanel phải include `ops/mobile/nginx-sw.conf` vào
`/www/server/panel/vhost/nginx/extension/quangit.pro/mobile-sw.conf` và chạy
nginx -t trước khi reload, bảo đảm `/sw.js` bypass cache .js 60 giây.
File snippet này được lưu trong repository để phục hồi sau này.

**Hướng dẫn tạo khóa ký cố định và cấu hình GitHub Secrets:** [ANDROID_SIGNING_KEY_SETUP.md](ANDROID_SIGNING_KEY_SETUP.md).

Hướng dẫn riêng cho VPS 3: [ANDROID_KEYSTORE_VPS3.md](ANDROID_KEYSTORE_VPS3.md).

## Đóng gói Android — chỉ chạy thủ công

GitHub Actions → **Android TWA Package (manual)** → Run workflow.
Workflow **không** chạy cùng CI/merge/deploy và **không** publish Play Store.

- `qa_debug`: tạo APK debug có thể cài thử, artifact `quangit-twa-qa-debug`
  lưu 7 ngày. Debug keystore của runner tạm thời nên **không xác thực Digital Asset
  Links**, chỉ test trải nghiệm Android/browser/fallback; không dùng làm bản phát hành.
- `release_signed`: yêu cầu ba repository Actions secrets:
  `ANDROID_TWA_KEYSTORE_BASE64`, `ANDROID_TWA_KEYSTORE_PASSWORD`,
  `ANDROID_TWA_KEY_PASSWORD`; key phải có alias `android`.
  Output `quangit-twa-signed`: `app-release-signed.apk` và
  `app-release-bundle.aab`. Không đưa keystore hoặc mật khẩu vào artifact.
- Đặt đúng appVersionCode tăng dần khi phát hành **native** mới.
  Cập nhật web bình thường không cần tăng versionCode hay phát hành APK mới.
- Để fullscreen TWA: lấy SHA-256 keystore ký từ keytool (hoặc Google Play App
  Signing fingerprint), nhập vào Admin → Hệ thống nâng cao → Ứng dụng Android.
  Xác minh `/.well-known/assetlinks.json` trả đúng package & fingerprint.
  Không đổi key phát hành sau khi phân phối APK cho người dùng.
- QA debug có thể mở dưới Custom Tab còn thanh trình duyệt; chỉ APK ký/assetlinks
  đúng mới chứng minh trải nghiệm TWA fullscreen.

## Kiểm thử Android thực (gate còn chờ thiết bị và keystore)

1. Cài APK debug trên Android, mở từ launcher, kiểm login, đăng xuất, back gesture,
   đồng bộ tabs Trang chủ/Tiện ích/Thông báo/Tài khoản/Quản trị.
2. Thông báo: nút Push ở đầu, xác nhận permission, cuộn 80% tự tải, nhấn lại tab
   Thông báo đóng về đúng một active; footer không bị che.
3. Kiểm 320/390px, portrait, dark/light/system, bàn phím mở, keyboard accessibility.
4. Deploy một thay đổi web bằng CI nhanh; đóng/mở app thấy mã mới, form đang nhập
   không bị ép refresh. Xóa mạng: chỉ nhận trang offline chung, không cache dữ liệu
   cá nhân, cookie hay API.
5. Với APK release đã ký, kiểm browser URL bar biến mất, mở deep link cùng origin,
   liên kết ngoài mở browser, icon/splash và notification.
6. Với rollback Admin → System → Updates, website/TWA đồng thời trở về bản web
   ổn định; không đổi APK package/signature.
7. Kiểm quy định Google Play về thanh toán vật phẩm/dịch vụ số trước publish.

**Trạng thái M4 được coi là packaging-ready** nếu workflow và web preflight PASS;
**không coi là đã test trên Android thật hoặc đã phát hành Play Store** trước gate trên.

## Release signed #6 — Android SDK layout compatibility (2026-10-14)

Workflow #6 (`38461072693`) was **release_signed**. QA Debug #5
(`38460302995`) **PASS** and produced `quangit-twa-qa-debug` artifact.
In #6, setup-android, Bubblewrap installation, TWA/PWA preflight and
project generation all passed. The release signing step failed:

```
cli ERROR The provided androidSdk isn't correct.
```

Bubblewrap's `build` command in `@bubblewrap/core@1.27.0` validates
legacy `$ANDROID_HOME/bin` or `$ANDROID_HOME/tools`. Current GitHub
runners put SDK manager under `cmdline-tools/<version>/bin`. This is
**not evidence that the user's keystore or password is wrong**.

The workflow now delegates native compilation/signing to
`scripts/android-twa-release-sign.sh` after Bubblewrap successfully
regenerates the Android project:

- Gradle `assembleRelease bundleRelease`;
- fail-fast check of the existing keystore and `android` alias through
  JDK keytool without printing passwords;
- align the unsigned APK with installed SDK zipalign, sign with apksigner;
- sign the AAB using JDK jarsigner;
- verify the signed APK and AAB before artifact upload.

No obsolete SDK `tools` directory or bypass symlink is installed,
and no signing key is generated or changed. GitHub runner obtains
passwords from the three existing repository Secrets. Never echo passwords.
Re-run **a new** `release_signed` workflow on merged `main`. The
new signed APK/AAB must not be considered available until the workflow
and artifact verification succeed.

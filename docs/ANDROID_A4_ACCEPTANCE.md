# Android Native — A3 mở rộng và A4 nghiệm thu

## A3 bản 0.3.1

Dashboard Compose hiện có 23 nhóm API đọc, chia theo Chính / Website / Kinh doanh / Vận hành. Mọi nhóm dựa trên grants do server trả, chỉ lấy các trường thuộc whitelist. Danh sách hiển thị tối đa 20 bản ghi, có phân trang cho endpoint hỗ trợ page/limit.

| Nhóm | API |
| --- | --- |
| Chính | /api/admin; /api/admin/users; /api/admin/addons; /api/admin/audit; /api/admin/core/permissions |
| Website | /api/admin/site-settings; /api/admin/seo; /api/admin/analytics/dashboard; /api/admin/core/features |
| Kinh doanh | /api/admin/wallets; /api/admin/deposits; /api/admin/commerce/products; /api/admin/commerce/orders; /api/admin/affiliate/commissions |
| Vận hành | /api/admin/system/monitor; /api/admin/cron; /api/admin/backups; /api/admin/emails; /api/admin/core/jobs; /api/admin/core/incidents; /api/admin/core/storage; /api/admin/security-defense; /api/admin/core/migrations |

Các màn chỉ đọc, không tương đương toàn bộ 276 API quản trị. Chức năng ghi, hoàn tiền, cấp quyền, cấu hình tài chính, sao lưu/khôi phục, Docker, cân bằng tải, thông báo push, chi tiết record và addon HTML-only chưa có UI native. JSON khác schema có thể hiện trạng thái trống, không hiển thị raw JSON có secret.

## A4 — ma trận nghiệm thu

| Tiêu chí | Chứng cứ cần có | Trạng thái |
| --- | --- | --- |
| Kotlin core, quyền và projections | Gradle core:test, JUnit | Kiểm tra tại VPS3 |
| Build, lint, signing, package/versionCode | Gradle, apksigner, apkanalyzer | Kiểm tra tại VPS3 |
| Emulator và một Android thật | adb devices -l, API/ABI | CHỜ THIẾT BỊ |
| Cold start, offline, maintenance, chỉ nút Thử lại | Ảnh/video thực tế | CHỜ THIẾT BỊ |
| vi/en, light/dark, màn hẹp, xoay màn, keyboard/back | Ma trận ảnh và thao tác | CHỜ THIẾT BỊ |
| Login/register/reset/2FA/approval | Tài khoản test, kiểm tra server | CHỜ THIẾT BỊ VÀ TÀI KHOẢN |
| Verified Android App Links với SHA đúng APK | adb pm get-app-links, public DAL | CHỜ THIẾT BỊ VÀ DAL |
| CAPTCHA browser handoff, replay/expiry | Provider live và log đã làm sạch | CHỜ THIẾT BỊ VÀ PROVIDER |
| Session revoke/logout/foreground/process death | Android logcat loại token + server session | CHỜ THIẾT BỊ |
| Admin bị giới hạn quyền | Kiểm UI 401/403, menu grants | CHỜ TÀI KHOẢN TEST |
| Update bản debug cũ, rollback | Signer/cert, versionCode, data | CHỜ THIẾT BỊ |
| Push/passkey native | Platform integration | CHƯA TRIỂN KHAI |

Không đổi trạng thái CHỜ THIẾT BỊ thành PASS bằng test Kotlin, Fast CI, hay Chrome viewport. Khi kết nối ADB thực tế, dùng scripts/android-native-a4-device-gate.sh rồi đính kèm log/ảnh Issue #81.

## Phát hành

VersionCode 5, versionName 0.3.1-A3, package pro.quangit.app.native.dev, debug signer được giữ nguyên; không thay release key/TWA. Chỉ Fast CI theo yêu cầu. Không chạy Full CI và không coi APK debug là bản phân phối chính thức.

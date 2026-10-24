# Morphe OTA: Android Agent, NotifyVN, Native Android

## Cấu trúc UI
Phiên bản mới, so sánh bản cài và bản mới, các nhóm changelog tính năng / sửa lỗi / tối ưu hóa, lịch sử phát hành, tiến trình tải vòng tròn (% và MB), cài đặt bằng Android Package Installer. Đóng màn hình không hủy tải nền.

## Quy tắc OTA bắt buộc
- Giữ HTTPS, SHA-256, package name, signer identity và version check trước khi cài; không đổi khóa hoặc cài âm thầm.
- OTA feeds /api/updates/android-agent, /notifyvn, /native giữ trường bắt buộc schemaVersion=1, packageName, versionCode, versionName, apkUrl, sha256, sizeBytes.
- Mở rộng hiển thị tùy chọn: notes; changes.features/fixes/improvements; history. Tối đa 20 ghi chú mỗi nhóm; lịch sử 10 bản gần nhất, được lấy từ catalog APK thực.
- Ghi chú curations bên VPS2: /var/lib/ismd5-build-center/release-notes/{app}/{version}.json; không thay đổi checksum bản phát hành.
- Agent/NotifyVN: UpdatePrompt mở MorpheUpdateActivity, sử dụng UpdateManager/UpdateDownloadService cũ.
- Native: NativeUpdatesUI sử dụng NativeUpdateManager, không thêm downloader song song.
- Android bắt buộc hỏi người dùng khi cài; yêu cầu quyền cài ứng dụng từ nguồn này nếu cần.

## Kiểm thử/phát hành
Agent: Fast CI + Android Agent CI + Gradle test/lint. NotifyVN: source lưu trong android/notifyvn; build VPS2 với ký identity cũ. Native: AGP 8.13.2 / Gradle 8.13, dùng preserved keystore. Không chạy Full CI nếu không được yêu cầu.

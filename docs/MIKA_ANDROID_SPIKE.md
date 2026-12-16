# Mika · thử nghiệm Android P6

Chỉ áp dụng cho debug. Mã đọc phiên bản của chính Agent bằng PackageManager và so sánh với phiên bản mong đợi bằng AppVersion từ [Mika v0.1.65](https://github.com/wangzan101/Mika/blob/63f9853b4378e69a764088d16f0f0ae0c708ac7e/app/src/main/java/com/wangzan101/mika/about/AppVersion.kt). Đã đổi package. LICENSE và NOTICE nằm trong assets/mika của debug. Không thêm quyền, kết nối mạng, thay chữ ký hoặc thay kênh OTA.

Chạy tại android/agent bằng Gradle 8.13, JDK 17 với tác vụ :app:testDebugUnitTest --tests '*MikaVersionProbeTest' và :app:assembleDebug. Đây là phép thử sử dụng lại mã Kotlin độc lập. Không nhúng runtime AI, màn hình ảo hay dịch vụ điều khiển.

Giữ hai APK cho đến khi so sánh trên cùng thiết bị về RAM, pin, thời gian mở, kích thước, tính liên tục của khóa điều khiển, ký và nâng cấp. Khi đánh giá chuyển thêm chức năng cần rà soát riêng phụ thuộc :core, :app, Go, AAR, ABI, sandbox và giấy phép từng thư viện. Không phát hành thử nghiệm này qua OTA.

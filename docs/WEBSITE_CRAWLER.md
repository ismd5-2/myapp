# Website Crawler — core 1.63.0 / addon 1.0.0

Ngày đối chiếu: 2026-10-13. Tiện ích riêng trong examples/addons/website-crawler, cài từ /addons/examples; không nạp router/model/job khi chưa cài và bật. Mở /addons/website-crawler. Dùng Metronic V8.2.1, bản dịch addon Việt/Anh và toast/menu chuẩn.

## Sử dụng

1. Nhập URL bắt đầu; GET mặc định, POST và body chỉ áp dụng request trang đầu.
2. Headers là JSON object các giá trị string; Cookie là chuỗi name=value; Basic Auth/Bearer dùng thông tin tài khoản có quyền trên website đích. Tùy chọn request đăng nhập trước crawl nhận URL cùng origin, GET/POST, headers/body; giữ Set-Cookie theo path/secure/expiry trong tác vụ. Request đăng nhập/body có thể cần Content-Type, CSRF token hoặc cookie do người dùng cung cấp. Không tự suy đoán form đăng nhập, xử lý CAPTCHA/MFA/WAF hay nâng quyền tài khoản. HTTP200 không chứng nhận đăng nhập thành công.
3. Chọn số trang/độ sâu/tài nguyên/dung lượng/khoảng nghỉ; tiền tố loại trừ mỗi dòng một mục. Không tự gửi form trên trang; trang con chỉ GET. GET có thể có tác dụng phụ ở website thiết kế không chuẩn; mặc định loại /logout và /signout, có thể bổ sung tiền tố khác.
4. Bắt đầu, theo dõi Socket.IO chung, dừng nếu cần và tải ZIP từ menu. Danh sách tải bằng HTTP ban đầu/khi kết nối lại/nhấn Tải lại; không polling trình duyệt. Xóa tác vụ xóa file. ZIP chỉ là attachment; không thực thi source tải về trong QuangIT.

## Kết quả và phạm vi

HTML từ HTTP, tài nguyên khai báo qua src/href/srcset, inline style/style block, CSS url/@import, JS import/export và dynamic import có URL literal. Trang con phải cùng origin chính xác; CDN/domain tài nguyên ngoài được bật mặc định, chỉ đọc tài nguyên đã tham chiếu. Base URL, fragment, URL tương đối và query được xử lý; URL hash không tạo tác vụ trùng. Không có nguồn backend/database, JavaScript chạy trong browser, API runtime hay đường dẫn JS tính động/bare specifier/import map. Nội dung text được viết lại ở dạng UTF-8; source gốc giữ trong raw. Các website/charset/framework đặc biệt có thể cần điều chỉnh sau tải.

ZIP: raw/ là các body HTTP đã giải nén gốc; site/ là bản đổi URL cho các file tải thành công; manifest.json ghi URL, HTTP, file, lỗi, số byte, giới hạn và file chưa xử lý. Đường dẫn chưa tải được chuyển về URL gốc; trang offline/JS có thể tiếp tục gọi website gốc. ES module cần web server tĩnh, không bảo đảm chạy bằng file://. Không bảo đảm sao chép đầy đủ website động. completed nghĩa là tải đủ trong phạm vi đã chọn, không chứng nhận toàn bộ website. partial/cancelled/failed phản ánh kết quả; không giả lập file thành công.

## Xác thực và giới hạn

Toàn bộ header người dùng, cookie và Authorization chỉ gửi về origin URL đầu; không gửi sang CDN, redirect khác origin hoặc downgrade HTTPS. Body POST không được redirect sang origin khác. Cookie jar chỉ giữ trên origin chính xác, tôn trọng Path/Secure/expiry; không lưu Set-Cookie vào manifest. URL query và nội dung trang/JS có thể chứa dữ liệu riêng tư và vẫn có trong ZIP cá nhân.

DNS kiểm tất cả kết quả, chặn localhost/IP private/reserved/mapped và ghim IP cho request, giữ hostname cho TLS/Host. Mỗi redirect/robots/tài nguyên kiểm lại; chặn header smuggling. TLS được kiểm bình thường. Giới hạn cả compressed và decoded body, timeout toàn request 15 giây, redirect tối đa 5. Tuân thủ robots.txt mặc định; có nút tắt theo phạm vi người dùng chọn. Robots HTTP401/403/429/5xx không được coi là cho phép.

Giới hạn: 100 trang, 10 mức sâu, 1000 tài nguyên, 100 MiB body đã tải, 5 MiB/file, 240 giây crawl (sau đó đóng ZIP); nghỉ tối thiểu 100ms, chạy tuần tự trong mỗi crawl. Một tác vụ active/tài khoản bằng unique partial index; tối đa 3 record/tài khoản, admission toàn addon 20 record và kiểm dung lượng trống (count admission không là quota transaction toàn cluster). Core job queue giữ concurrency/lease/runtime 300 giây hiện có. Chỉ request ID trong queue payload; cấu hình/credentials AES-GCM với TOTP_ENCRYPTION_KEY trong addon model, không gửi qua API/socket/log/ZIP; xóa khi terminal. Request ID và fingerprint chống retry tạo trùng; UI giữ ID khi phản hồi lỗi nhưng không lưu credentials trong localStorage/sessionStorage. POST không được tự retry sau lỗi/worker chết.

Quyền API/router/assets theo core, owner-scoped job/download/delete, CSRF/rate limit. Worker kiểm lại tài khoản active, addon enabled/role và entitlement hiện tại trước mỗi request. Progress revision chống phản hồi cũ; menu đang mở không bị thay ở mỗi update. Hủy ở node khác được đọc từ DB trước request kế tiếp; request đang chờ tối đa timeout 15 giây. Dừng addon giải phóng handlers/controller. Tác vụ gián đoạn không được chạy lại POST tự động; recovery đánh dấu failed/cancelled và xóa secret.

## Vận hành

Core thêm dependency khai báo trực tiếp htmlparser2, dom-serializer, postcss-value-parser, es-module-lexer; yazl đã có. Host cung cấp thư viện lazily để addon vẫn hoạt động khi ADDON_ROOT ở ngoài thư mục app. Không service/env/port/migration mới. Giữ TOTP_ENCRYPTION_KEY hiện có; giữ Mongo addon_website-crawler_crawljob và addon-data/native/website-crawler/crawls cùng checkpoint nếu cần phục hồi tác vụ. Record và file giữ 24h, cron 60s xóa record hết hạn cùng thư mục, tránh TTL xóa DB trước file. Nếu addon tắt, cleanup dừng cùng addon; bật lại mới chạy cleanup. Shared mutable addon storage vẫn theo quy tắc R8 hiện có; không chứng nhận HA mới.

Rollback: tắt Website Crawler trước rollback core dưới 1.63.0; giữ addon data hoặc gỡ chọn xóa dữ liệu theo nhu cầu. Không dùng mã addon mới trên core thiếu thư viện host. Full CI chỉ theo yêu cầu; R8 vẫn PAUSED.

## Kiểm chứng

Unit có fixture HTTP thật cho login/POST/cookie, origin isolation, URL/IP/headers, CSS/imports/base/fragments, ZIP/raw/offline, robots, giới hạn và hủy. Mongo/HTTP dùng app và gói cài thật, owner/replay/CSRF/queue/socket/download/secret erasure/delete/disable. Chromium Việt/Anh 390/1280 dùng form/menu/xác nhận thực và realtime. Outbound của acceptance là fixture nội bộ, không chứng nhận mọi website bên ngoài. Fast CI và CI/main/runtime đúng SHA là gate riêng; kết quả cuối ghi tại PR phát hành.

VPS acceptance: Fast CI 643/643 PASS (0 FAIL/0 SKIP); isolated installed-addon Mongo/API and Chromium vi/en 390/1280 PASS, including real socket progress, owner boundaries, replay, CSRF, secret erasure, cancel/download/delete/disable and XSS-safe rendering. Mobile screenshot visually checked. Final CI/main/runtime evidence is recorded in the release PR.

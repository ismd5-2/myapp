## Cấu hình tập trung từ 1.50.6

Vào Admin Dashboard → Tiện ích → Kết nối OSINT (/admin?tab=osint). Bốn worker nội bộ và Epieos nằm trong một trang, sử dụng API admin-only của tiện ích OSINT đã cài, không chuyển hoặc ghi đè các key hiện có. Bấm từng tab để xem trạng thái, endpoint cố định dạng http://osint-TOOL:8765/, trường khóa để trống nhằm giữ khóa cũ, và Lưu hoặc Xóa khóa khi cần. Nếu cần khởi tạo/đổi khóa cho toàn bộ bốn worker, nhập một lần tại “Khóa chung của 4 worker” rồi xác nhận: ứng dụng ghi mã hóa cho từng tool, không thay khóa Docker hay khóa trên host và không động tới Epieos. Khóa nhập phải trùng khóa worker đang sử dụng (file /www/server/app-update/osint/key). Nếu một bước lưu lỗi, giao diện thông báo số worker đã lưu; có thể retry sau khi xử lý lỗi. Người không có quyền admin không có quyền đọc/ghi cấu hình.

Trang /addons/osint chỉ thực hiện tra cứu và xem lịch sử, cấu hình cũ ẩn với bản ZIP đã cài. Khi đóng gói/cài mới, JS trong examples/addons/_shared/osint-ui.js cũng không khởi tạo biểu mẫu. Việc thay đổi giao diện core không yêu cầu cài lại addon hay migrate DB. Epieos vẫn cần endpoint/API chính thức theo hợp đồng của nhà cung cấp.
# OSINT hợp nhất — core 1.50.1
Ngày 2026-10-10. Cài một gói osint 1.0.0 trong Tiện ích mẫu, mở OSINT và chọn một trong năm tab. Chỉ một mục menu/cài/bật/tắt; mỗi công cụ vẫn có lịch sử, cấu hình và một lượt active theo owner riêng. Minimum role admin và phạm vi nguồn dữ liệu bên dưới giữ nguyên; Epieos chưa có API live.

## Chuyển từ năm gói 1.0.0

Sau deploy đúng SHA, chạy trong container app: node scripts/consolidate-osint.js --sha FULL_MERGED_SHA. Script chỉ dùng MONGO_URI runtime, từ chối nếu SHA khác hoặc scan cũ chưa idle. Chờ/dừng scan cũ trong UI rồi chạy lại. Script cài gói chung, tắt năm gói cũ, copy Settings/Scan sang collection tách theo tool, giữ nguyên ciphertext/owner/ObjectId/result/ngày TTL, kiểm từng trường và ghi checkpoint. Chuyển menu của các tài khoản đã bật ít nhất một công cụ; không tự bật cho tài khoản chưa dùng. Bật gói chung rồi uninstall năm gói cũ với deleteData=false. Dữ liệu nguồn và ZIP backup được giữ; rerun bỏ qua checkpoint để không phục hồi lịch sử người dùng đã xóa sau cutover. Script kiểm addon không liên quan giữ nguyên digest/enabled.

Gói chung dùng API /api/addons/osint/tools/TOOL và trang /addons/osint. Năm ZIP legacy giữ source cho rollback, không xuất hiện trong catalog công khai. Để rollback: tắt osint, cài lại ZIP backup qua manager và bật gói cũ; không xóa dữ liệu osint cho tới khi xác nhận. Tra cứu mới sau cutover nằm ở collection chung riêng từng tool; rollback về nguồn cũ không tự đồng bộ các kết quả mới này. Không tự động chuyển database khi chỉ deploy core, cần chạy script một lần cho hệ thống cũ. Cài mới chỉ cần gói osint và cấu hình khóa worker tại bốn tab.

## Acceptance hợp nhất

Targeted unit/standalone ZIP/catalog PASS; isolated Mongo kiểm năm handler/model, owner/tool isolation, encrypted settings, cancel/failure/stop và history download; migration kiểm ciphertext/owner/result/menu/originals/checkpoint-rerun. Browser vi/en 390/1280 kiểm năm tab Bootstrap, đúng API, AJAX, safe text và cleanup 10 socket listeners. Những kiểm tra này dùng provider mô phỏng, không thay chứng nhận live nguồn bên dưới. Full CI không được yêu cầu. CI/deploy/current-SHA readiness và provider smoke kiểm khi phát hành.

## Lịch sử bản năm gói

# 5 tiện ích OSINT — core 1.50.0
Ngày 2026-10-10. Gói mẫu độc lập 1.0.0: Sherlock, SpiderFoot, theHarvester, OWASP Amass và Epieos.

## Sử dụng
Trong Tiện ích mẫu, cài từng gói rồi bật. Bản đầu chỉ dành cho Admin theo minimum role của manifest; chưa mở cho user/moderator. Mỗi tài khoản có lịch sử/kết quả riêng, một lượt đang chờ/chạy trên mỗi addon, giữ 7 ngày. Dùng Thao tác để xem/dừng/xóa; kết quả hoàn tất tải JSON. Thông báo qua socket riêng theo tài khoản, không polling frontend.

## Worker
Không đưa Python/Go hoặc Docker socket vào core Node.js. Bốn bridge CLI chạy container riêng trên network nội bộ, không publish port. API dùng khóa chung, lưu mã hóa trong model Settings riêng mỗi addon. Mỗi worker chạy một tác vụ, 320 MiB RAM/0.5 CPU/80 PID; timeout 180 giây, output 1 MiB, tối đa 1.000 mục. Hàng đợi core giữ lease/timeout và maxAttempts=1; không tự lặp tra cứu khi restart/lease mất. Lượt gián đoạn thành thất bại khi đối soát; queued bị tắt giữ chờ tới khi bật lại, có thể dừng trước khi tắt. Disable/uninstall dỡ handler và hủy công việc local; cancellation remote gửi theo ID ngẫu nhiên. Không nhận flag CLI từ người dùng.

Tạo khóa tại host (không commit):
~~~bash
install -d -m 700 /www/server/app-update/osint
openssl rand -hex 32 > /www/server/app-update/osint/key
chmod 644 /www/server/app-update/osint/key
cd /www/wwwroot/quangit.pro/ops/osint
export OSINT_KEY_FILE=/www/server/app-update/osint/key
COMPOSE_PARALLEL_LIMIT=1 docker compose -f compose.yml build
docker compose -f compose.yml up -d
~~~
Thư mục 700 giới hạn người dùng host; file 644 cho UID 1000 trong container đọc qua bind secret. Có thể build từng service tuần tự khi VPS thiếu tài nguyên. Nhập khóa trong Cấu hình kết nối của từng addon; địa chỉ cố định http://osint-TOOL:8765/. Không sửa core .env. Các node khác cần cùng network DNS hoặc bridge phù hợp; bản đầu chỉ chứng nhận cấu hình cùng VPS, chưa chứng nhận worker xuyên VPS.

## Phạm vi bản đầu
- Sherlock 0.16.0: tên người dùng, CSV các mục exists=true/yes; cần kiểm chứng người sở hữu. Website chặn/CAPTCHA có thể gây thiếu/sai kết quả.
- SpiderFoot 4.0: domain, chỉ module sfp_crt (Certificate Transparency), tắt fetchcerts/verify để không tải từng certificate hoặc chạy xác minh DNS. Dependency PyYAML được nâng 6.0.2 cho Python 3.11; theHarvester ghim pycares 4.9.0 để tương thích aiodns 3.5.0. Chưa mở mọi module hoặc API nguồn trả phí.
- theHarvester 4.8.2: domain, nguồn crtsh, tối đa 100 kết quả theo CLI; chưa cấu hình các nguồn cần API.
- OWASP Amass 4.2.0: domain, passive, tối đa 2 phút, resolver Docker 127.0.0.11 và tối đa 5 DNS QPS; không chạy active/port scan.
- Epieos: adapter POST JSON vào HTTPS endpoint epieos.com/*.epieos.com do nhà cung cấp cấp. Header Authorization (Bearer tùy chọn) hoặc X-API-Key, tên trường email/phone cấu hình theo hợp đồng. Không suy đoán endpoint, không vượt CAPTCHA, không scrape trang. Nếu hợp đồng yêu cầu request khác cần adapter tương ứng. Chưa có tài khoản/API thật nên chưa chứng nhận truy vấn Epieos; UI báo rõ configured không đồng nghĩa ready.

## Kiểm thử và phát hành
Test unit/isolated Mongo/native lifecycle/provider bridge và Fast CI theo đúng SHA; không chạy Full CI khi chưa được chủ repository yêu cầu. Không đổi 14 addon đã cài. Chỉ cài các gói OSINT mới khi triển khai yêu cầu này. Readiness core không chứng nhận mọi nguồn OSINT hoạt động; lỗi nguồn/timeout hiển thị trạng thái failed.

### VPS acceptance ngày 2026-10-10

- Unit source/capability/ZIP/i18n và kiểm tra phát hành/static/format; bộ unit chạy tuần tự để phù hợp RAM VPS. Các kiểm tra unit cần host token/evidence được skip theo điều kiện của test hiện có, không gọi chúng là PASS.
- Mongo database riêng osint_test: cấu hình mã hóa, role, owner isolation cho xem/tải/dừng/xóa, một active scan, queue, cancel, failure và disable/removeData PASS. Provider của test này dùng response mô phỏng; không thay cho smoke CLI bên dưới.
- Browser cô lập 390/1280 px, vi/en: AJAX submit, chèn kết quả bằng text, cleanup socket listener PASS.
- Bridge offline: 7 test validation/CSV/normalization/timeout/output cap/cancel trước và trong tác vụ/concurrency PASS.
- Bốn bridge Docker thật: health có khóa PASS, thiếu khóa 401, đầu vào flag 400; Sherlock dùng username probe hư cấu (0 hit), SpiderFoot/quangit.pro (2 event), theHarvester/quangit.pro (1 mục) và Amass/quangit.pro (0 tên miền phụ) trả JSON thành công. Kết quả rỗng là kết quả của lần chạy, không chứng nhận mọi website/data source đều truy cập được.
- Epieos chưa có API thật nên truy vấn live UNKNOWN; không có CAPTCHA bypass hoặc kết quả giả. Full CI không được yêu cầu, không chạy.

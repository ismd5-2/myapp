# Trình soạn thông báo — core 1.50.2

Ngày 2026-10-10. Website → Thông báo gửi cho một tài khoản, chọn hệ thống (tên/logo website) hoặc quản trị viên. Có mức info/success/warning/danger, xem trước bằng text, đếm ký tự, tìm người nhận và xác nhận trước gửi. API cũ không truyền category vẫn dùng messages; system không gắn sender user, actor vẫn ghi audit. Kênh in-app/email/push tuân theo preferences của category; API lưu thành công không chứng nhận thiết bị nhận push. Không có broadcast hoặc gửi thử tự động.

Website → Thiết lập website → Thông báo: xem trước ngay khi nhập, trạng thái bật/tắt, đếm ký tự và nút xem modal thật. Nội dung phải có khi bật; được lưu rỗng khi tắt. Chỉnh nội dung giữ thời gian ẩn 1/3 ngày của khách. Chọn Hiện lại cho người đã ẩn hoặc bật lại để đổi version; version tăng kể cả đồng hồ bằng/cũ hơn giá trị hiện tại. Thay đổi version áp dụng khi client tải lại cấu hình; không thêm polling hoặc ép hiện modal trên trang Admin.

Không thêm dependency/env/port/volume/schema migration. Config và notification collections hiện có được giữ. UI Metronic, App.t, toast; draft giữ khi gửi lỗi, khóa controls trong lúc xác nhận/gửi/lưu để tránh thao tác trùng và payload bị đổi. Link chỉ là path nội bộ, không nhận URL ngoài/protocol-relative/backslash/control characters. Preview không render HTML.

Kiểm tại VPS 2 bằng source fixture riêng: unit validation/legacy defaults/announcement version/preferences/serialization; browser Chromium vi/en 390/1280 cho hai trang, XSS text, counter, hủy xác nhận, lỗi giữ draft, duplicate submit và reshow. Test browser mock API, không gửi notification/email/push thật. Fast CI phải PASS exact latest head trước merge; triển khai đối chiếu merged SHA, health/readiness/provider smoke. Full CI chỉ theo yêu cầu rõ, chưa chạy trong thay đổi này.

## Chi tiết trên thanh thông báo — 1.50.4

Web Push gửi title/message của notification qua serializer dùng ngôn ngữ subscription; nội dung nhập tay giữ nguyên. Login approval giữ message an toàn hiện có. Không gửi params/data/url/sender trực tiếp trong push. Lọc user/preferences/phiên còn hiệu lực và kiểm owner của notification trước gửi. Nếu lời gọi cũ không có notification, giữ bản dịch generic.

Service worker nhận tối đa 160 ký tự tiêu đề/2000 ký tự nội dung; máy chủ cắt theo byte JSON (title 640, body 2700) và thêm … để payload dưới 3500 byte kể cả Unicode/escaping. Giao diện hệ điều hành có thể thu gọn nội dung. Chạm thông báo mở inbox đã xác thực cùng origin; không thực thi HTML/CSS/JS trong thanh hệ thống. Mở lại ứng dụng để nhận worker mới; thông báo đã xuất hiện vẫn giữ nội dung cũ.

12 targeted unit PASS tại VPS 2: create → push thật được mock, title/message/i18n vi/en, approval masking, UTF-8/JSON size, recipient/preference/inactive/revoked, worker body dài, fixed inbox, subscription validation. Static parity 2468 key PASS. Không gửi push/email thật trong test; chưa xác nhận bằng thiết bị Android thật. Fast CI và deploy health/readiness/SHA/provider smoke kiểm theo release cuối. Không Full CI.

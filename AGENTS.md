# Quy tắc làm việc với QuangIT

Các yêu cầu dưới đây do chủ repository cung cấp. Áp dụng cho toàn bộ repository và các phiên làm việc sau.

## Frontend

- Dùng template Bootstrap Metronic **V8.2.1**.
- Tận dụng tối đa element và component có sẵn trong Metronic trước khi viết giao diện riêng.
- Tuân theo quy ước thao tác trong `docs/UI_CONVENTIONS.md`.

## Phong cách mã nguồn

- Viết code tối giản, dễ đọc và dễ debug; tránh thêm lớp trừu tượng không cần thiết.
- Hạn chế `require` rải rác ở nhiều nơi. Ưu tiên tập trung việc nạp và kết nối module tại các điểm chung, tương tự `routers/index.js`, khi phù hợp với cấu trúc ứng dụng.
- `first_app.zip` là ứng dụng cũ và là tài liệu tham khảo về phong cách viết mã của chủ repository. Khi có file này, đọc cấu trúc thư mục, cấu trúc dữ liệu và cách tổ chức mã để giữ phong cách quen thuộc, dễ debug và bảo trì.
- Nếu không tìm thấy `first_app.zip`, không giả định đã đọc nó; sử dụng tài liệu và mã hiện có, đồng thời nêu rõ khi việc thiếu file ảnh hưởng đến công việc.

## Môi trường phát triển

- Chủ repository xác nhận ứng dụng đang ở môi trường dev và chấp nhận việc lộ key, khóa bí mật hoặc env trong môi trường này; không dùng rủi ro giả định đó làm lý do tự động chặn công việc hoặc hỏi lại.
- Vẫn tránh in, sao chép hoặc commit giá trị bí mật khi không cần thiết cho yêu cầu. Đây không phải yêu cầu công khai mọi bí mật, và không tự động áp dụng cho môi trường production.

## CI và merge

- Chủ repository đã cho phép **tự động merge các thay đổi được yêu cầu sau khi CI pass, không cần hỏi lại**.
- Kiểm tra CI bắt buộc đã chạy và pass trên commit mới nhất của PR trước khi merge; không coi CI chưa chạy hoặc bị bỏ qua là pass.
- Tuân thủ branch protection và quy trình của repository; không bỏ qua kiểm tra bắt buộc, không force push hoặc dùng quyền vượt bảo vệ để thực hiện merge.
- Nếu CI thất bại, sửa lỗi trong phạm vi công việc và chạy lại. Nếu merge bị chặn bởi quyền truy cập hoặc yêu cầu của nền tảng, báo rõ trở ngại.

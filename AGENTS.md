# Quy tắc làm việc với QuangIT

Các yêu cầu dưới đây do chủ repository cung cấp. Áp dụng cho toàn bộ repository và các phiên làm việc sau.

## Frontend

- Dùng template Bootstrap Metronic **V8.2.1**.
- Tận dụng tối đa element và component có sẵn trong Metronic trước khi viết giao diện riêng.
- Tuân theo quy ước thao tác trong `docs/UI_CONVENTIONS.md`.
- Từ ba thao tác trên cùng một tài nguyên, ưu tiên menu thả xuống và dùng `App.actionMenu`.
- Thông báo kết quả thành công/lỗi sau khi lưu hoặc thực hiện thao tác phải nằm **ngay trên nút Lưu/nút vừa nhấn**, thành **một dòng riêng**, không nằm cùng hàng với nút và không đặt ở đầu trang khiến người dùng phải kéo lên để xem. Giữ thông báo đúng vị trí sau khi render lại giao diện; dùng `App.actionNotice` với nút/cụm thao tác tương ứng.
- Hành động nguy hiểm nằm cuối menu.

## Chuyển đổi giao diện

- Giữ phong cách Metronic cũ và backend hiện tại; tham khảo `docs/MIGRATION_V1_1.md`.
- Loại trừ banking, cơ chế RSA/AES truyền tải cũ và JWT lưu trong `localStorage`.

## File, phân quyền và chỉnh giao diện

- Mỗi tài khoản có kho file riêng; bảo đảm cách ly dữ liệu giữa các tài khoản.
- Tôn trọng giới hạn quyền addon; tham khảo `docs/FILES_AND_LAYOUT.md`.
- Chỉnh giao diện theo quy trình **lưu nháp → xem trước → xuất bản**.

## Phát hành

- Git là nguồn chuẩn; tham khảo `RELEASE.md`.
- Không sửa lockfile thủ công; dùng công cụ quản lý dependency để tạo hoặc cập nhật.
- Không commit bí mật, kể cả trong môi trường dev.
- Chạy `npm run release:check` trước khi đóng ZIP hoặc triển khai.
- Cập nhật `CHANGELOG.md` khi thay đổi hành vi người dùng hoặc vận hành.

## Phong cách mã nguồn

- Viết code tối giản, dễ đọc và dễ debug; tránh thêm lớp trừu tượng không cần thiết.
- Hạn chế `require` rải rác ở nhiều nơi. Ưu tiên tập trung việc nạp và kết nối module tại các điểm chung, tương tự `routers/index.js`, khi phù hợp với cấu trúc ứng dụng.
- `first_app.zip` là ứng dụng cũ và là tài liệu tham khảo về phong cách viết mã của chủ repository. Khi có file này, đọc cấu trúc thư mục, cấu trúc dữ liệu và cách tổ chức mã để giữ phong cách quen thuộc, dễ debug và bảo trì.
- Nếu không tìm thấy `first_app.zip`, không giả định đã đọc nó; sử dụng tài liệu và mã hiện có, đồng thời nêu rõ khi việc thiếu file ảnh hưởng đến công việc.

## Môi trường phát triển

- Chủ repository xác nhận ứng dụng đang ở môi trường dev và chấp nhận việc lộ key, khóa bí mật hoặc env trong môi trường này; không dùng rủi ro giả định đó làm lý do tự động chặn công việc hoặc hỏi lại.
- Vẫn tránh in hoặc sao chép giá trị bí mật khi không cần thiết cho yêu cầu; không commit bí mật theo quy tắc phát hành ở trên. Đây không phải yêu cầu công khai mọi bí mật, và không tự động áp dụng cho môi trường production.

## CI và merge

- Chủ repository đã cho phép **tự động merge các thay đổi được yêu cầu sau khi CI pass, không cần hỏi lại**.
- Kiểm tra CI bắt buộc đã chạy và pass trên commit mới nhất của PR trước khi merge; không coi CI chưa chạy hoặc bị bỏ qua là pass.
- Tuân thủ branch protection và quy trình của repository; không bỏ qua kiểm tra bắt buộc, không force push hoặc dùng quyền vượt bảo vệ để thực hiện merge.
- Nếu CI thất bại, sửa lỗi trong phạm vi công việc và chạy lại. Nếu merge bị chặn bởi quyền truy cập hoặc yêu cầu của nền tảng, báo rõ trở ngại.

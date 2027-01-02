# QuangIT · Quản lý Package

## Kế hoạch và tiêu chí nghiệm thu

Truy cập Admin → Hệ thống nâng cao → Phát triển → Quản lý Package. Đối tượng đầu tiên là bản đang triển khai. Phân biệt khoảng phiên bản khai báo, phiên bản trong lockfile, phiên bản cài thực tế và bản ổn định trên npm. Không chạy nâng cấp trong thư mục ứng dụng.

| Giai đoạn | Công việc | Kiểm tra trước khi phát hành |
| --- | --- | --- |
| P0 | Đọc manifest, lockfile v3, overrides, gói trực tiếp và gián tiếp. Tra npm có cache và giới hạn song song. | Thiếu mạng vẫn đọc được danh mục. Không coi lỗi tra cứu là đã mới nhất. |
| P1 | Thẻ tổng quan, phân bố phiên bản, lọc, tìm kiếm, lịch sử, chi tiết, chọn nhiều gói. | Thử tiếng Việt và Anh, màn hình hẹp, chỉ đọc, tìm trang cuối và rời tab. |
| P2 | Thêm vào dependencies hoặc devDependencies, chọn phiên bản, hạ cấp, bỏ gói, khóa. | Tính lockfile trong thư mục tạm, cấm script, không nhận lệnh hay đường dẫn từ client. So sánh lại trước khi ghi. |
| P3 | Đối chiếu Node, peer, tham chiếu, script cài, tính toàn vẹn, cảnh báo bảo mật và chênh lệch gián tiếp. | Không phát hành khi xung đột, dữ liệu lỗi, bản xem trước cũ hoặc thêm rủi ro nghiêm trọng. |
| P4 | Tái dùng worker GitHub của Code Editor, Trung tâm tác vụ, CI, Deploy Production. | Lưu mã tác vụ trước khi chuyển giao. Không tạo hai PR khi mất phản hồi. Kiểm tra đúng SHA, Fast CI và Lab CI. Full CI chỉ thủ công. |
| P5 | Mặc định tắt. Lịch quét, giờ chạy, thời gian chờ bản mới, giới hạn lô, loại trừ, thông báo và dừng khi lỗi. | Patch đủ điều kiện mới được tự phát hành. Minor cần duyệt, major chọn thủ công. Thử lỗi mạng, khóa đồng thời, hủy quyền và quay lui. |
| P6 | Dùng nhà cung cấp AI đã cấu hình để giải thích tác động, đề xuất sửa và phân tích lỗi. | Chỉ gửi ngữ cảnh đã xem xét khi quản trị chủ động yêu cầu. Mã gợi ý cần kiểm tra trong Code Editor. |
| P7 | Mở rộng Soketi, addon, dự án Code Editor, Fleet và Standalone. | Xác định nguồn của từng manifest. Chỉ cho ghi khi có cặp lockfile, quyền và đường phát hành đã được kiểm tra. Không đẩy dữ liệu riêng của workspace lên kho core. |

## Kịch bản phát hành

1. Tài khoản chỉ đọc đối chiếu dữ liệu phiên bản. Quản trị viên làm mới, kiểm tra CVE/GHSA, chọn một phiên bản và xem tác động.
2. Chạy thử trên bản sao tách biệt. Đối chiếu hai tệp đầu vào, hash bản xem trước, quyền và kho đích trước lúc phát hành. Nếu main đi trước thì cập nhật và xem lại.
3. Kiểm tra lịch sử, PR, build Docker, smoke, SHA, health và readiness sau khi kiểm thử đạt. Xác minh không có thao tác lặp sau khi worker khởi động lại.
4. Khi có sự cố, tạm dừng lịch và kiểm tra tiến trình phát hành. Dùng cơ chế quay lui của Trung tâm phát hành về SHA tốt gần nhất. Tạo PR khôi phục cặp manifest và lockfile nếu cần sửa nguồn. Không hạ cấp riêng một container.
5. Để gỡ tính năng, tắt lịch, đợi tác vụ đang chạy kết thúc, quay về bản QuangIT trước đó và giữ lịch sử để đối soát.

## Vận hành bản 1.168.0

- Mở `/admin?tab=core&coreTab=packages`. Quyền `updates.read` xem danh mục. Để quét, đổi thiết lập, xem nhật ký, yêu cầu AI và phát hành, cần tài khoản Admin đang hoạt động, quyền cập nhật và sửa mã, thiết bị đã xác minh và xác thực lại trong 5 phút. Nhật ký thao tác ghi tên hành động và phạm vi.
- Chọn **Quét npm** để gửi tên và phiên bản trong lockfile Core hoặc Soketi tới registry.npmjs.org. Metadata mới nhất chỉ lấy cho gói trực tiếp. Dùng API bulk của npm audit cho cả các phiên bản phụ thuộc gián tiếp. Đây là cảnh báo theo tên gói, chưa kết luận mã đó có chạy hay có thể bị khai thác. Gói phụ có thể xuất hiện ở nhiều đường dẫn. Từ Trung tâm phòng thủ có thể mở thẳng bộ lọc cảnh báo.
- Chọn **Chi tiết và đổi phiên bản** để xem tham chiếu tĩnh, peer hiện tại và lịch sử bản ổn định. Lần xem trước ghim chính xác phiên bản chọn, giữ các khai báo còn lại. Lệnh npm chỉ tính lockfile trong thư mục tạm với môi trường riêng, tắt lifecycle và kiểm tra chặt Node và peer. Khi tuyến ra mặc định bắt buộc qua proxy, phần tính lockfile dừng vì npm CLI chưa kế thừa agent đó. Quét và tra cứu vẫn dùng tuyến mặc định.
- **Tạo PR** tính lại thay đổi. Chỉ gửi nếu nguồn, chính sách, kho đích và kết quả trùng khớp. Worker phải hỗ trợ cờ packageReview. Các thay đổi ngoài patch thuần, bản 0.x, script cài mới, thay đổi phụ thuộc gián tiếp, cảnh báo mới và Soketi cần duyệt trên GitHub. Chặn khi phát sinh cảnh báo cao hoặc nghiêm trọng. Worker kiểm tra trong Docker và mở PR qua GitHub App hiện có. CI và triển khai dùng quy trình của kho. Không mở PR thứ hai nếu chưa đối soát được phản hồi.
- **Lịch sử** lưu 40 lần gửi gần nhất và tiến độ theo giai đoạn. ETA chỉ tính khi có lịch sử triển khai thành công. Xem nhật ký theo bước trong trang, theo dõi tác vụ ở Trung tâm tác vụ. PR duyệt thủ công hiển thị trạng thái hợp nhất riêng. Xác minh triển khai trong Trung tâm phát hành. Quay lui dùng cơ chế phát hành hiện có, không tự tạo commit đảo ngược.
- **Tự động hóa** tắt mặc định. Khi bật, quét Core mỗi 6, 12 hoặc 24 giờ. Một đợt mỗi ngày trong giờ đã chọn theo GMT+7, mặc định 02 giờ, chờ 72 giờ, tối đa 5 gói. Xét nhãn latest ổn định. Ưu tiên cảnh báo, không gộp patch và minor. Major chọn thủ công. Lệnh khóa áp dụng theo tên ở cả hai nguồn. Lịch gắn với Admin đã lưu và kho đã chọn. Lỗi dừng lịch. Xem thông báo hệ thống, email và push theo cấu hình cá nhân. Không tự bật kênh nhắn tin ngoài.
- **AI** dùng cấu hình mặc định cho phép Code Editor và ngân sách trợ lý. Sau xác nhận, gửi tên thư viện, phiên bản, đường dẫn tham chiếu, peer, cảnh báo, mã lỗi và ghi chú GitHub công khai nếu có tag phù hợp. Không gửi nội dung tệp hay toàn bộ log. Đề nghị sửa chỉ là văn bản. Kiểm tra và áp dụng qua Code Editor.
- **Nguồn khác** đọc package.json cấp gốc của các addon và tối đa 40 workspace của chính Admin. Hiển thị SHA quan sát và mục tiêu của Fleet. Không cài trực tiếp trên node, không sửa gói addon bất biến. Standalone nhận thay đổi trong bản phát hành của kênh đã chọn. Bản cài thiếu kết nối worker và GitHub chỉ dùng được các thao tác độc lập với phát hành. Gói Soketi upstream được ghim theo checksum riêng trong prepare.sh.
- Trạng thái dùng collection `packagecenter`, một tài liệu cho chính sách, lease, lần quét và lịch sử. Không cần đặt thêm biến môi trường. Giữ thư mục tạm có quyền ghi, cập nhật đồng bộ cả host agent và image. Không dùng công cụ này để chạy lệnh tùy ý hoặc nhập URL tải package.

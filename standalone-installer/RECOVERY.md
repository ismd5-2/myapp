# Cài đặt và tiếp tục sau lỗi

Bản sửa 1.72.3 dùng luồng terminal ngắn: nhập tên miền, xác nhận `y` hoặc `n`,
chờ ứng dụng/HTTPS sẵn sàng rồi mở `https://TEN-MIEN/setup` để tạo admin bằng
chức năng web hiện có. Terminal không hỏi tên, username, email hoặc mật khẩu;
không in JSON kế hoạch hoặc yêu cầu chép lại domain/SHA. `--json` chỉ dành cho
người chủ động chọn đầu ra máy đọc.

## Chạy lại sau lỗi HTTPS

Tải lại bootstrap và chạy bằng root, dùng **đúng tên miền của lần cài trước**:

```bash
curl -fsS https://lab.quangit.pro/install.sh -o install.sh && bash install.sh --distribution-host lab.quangit.pro --domain app.example.com
```

Chọn `y` để tiếp tục khi bộ cài nhận diện được cài đặt dở thuộc chính nó.
Bộ cài xác minh metadata riêng tư, domain, bản phát hành gốc có chữ ký,
image digest, Compose, secrets và tài nguyên của project trước khi thực thi.
Nếu app vẫn khỏe, nó tiếp tục phần HTTPS mà không khởi động lại DB.
Nếu app dừng do bước cài trước thất bại, nó dùng lại cấu hình/volume cũ và yêu
cầu readiness đúng SHA cùng migrations compatible trước bước HTTPS. Ngay khi
app đạt readiness, checkpoint khỏe được lưu trước khi thử HTTPS; mọi lần chạy
sau đều bắt buộc đủ volume đã cài, kể cả khi HTTPS lại bị gián đoạn.

Bản app được tiếp tục là **bản đã cài trước lỗi**, không âm thầm nâng cấp theo
kênh mới. Secrets, tài khoản và volume không được tạo lại. Nếu trước lỗi đã tạo
admin bằng bản cài cũ, tài khoản đó vẫn giữ nguyên; `/setup` tự chuyển về luồng
bình thường khi hệ thống đã có tài khoản.

Certificate chỉ được dùng lại khi metadata Certbot, domain, webroot và đường
dẫn lineage khớp cài đặt đó. Các file gia hạn còn dở chỉ được thu hồi khi bytes
đúng mẫu thuộc bộ cài, và được giữ trong lịch sử riêng tư. Trên AlmaLinux,
policy đã nạp phải trùng chính xác package policy một cổng được biên dịch lại;
port mapping phải đúng listener cũ. SELinux không bị tắt hoặc mở rộng toàn cục.

## Khi nào bộ cài dừng để bảo toàn dữ liệu

Sai domain/release, metadata không xác minh được, symlink, secrets bị sửa,
volume của bản đã từng khỏe bị thiếu/thay mới, tài nguyên thuộc project khác,
site/certificate/policy bị sửa hoặc gate Fleet/host còn lỗi sẽ chặn khôi phục.
Bộ cài không thay một DB mất volume bằng DB rỗng để báo thành công. Cần khôi
phục bản sao lưu/metadata đúng hoặc xem xét thủ công các tài nguyên không rõ
quyền sở hữu trước khi chạy tiếp.

Không có lệnh xóa toàn bộ Docker hoặc gỡ package dùng chung với aaPanel.
Phương án sau lỗi là **tiếp tục phần đã xác minh**, giữ dữ liệu. Hai phiên cài
trên cùng máy bị khóa để không chạy chồng. Không đổi tên các ID kỹ thuật cũ,
project hoặc thư mục dữ liệu để “làm sạch” lỗi; chúng giúp nhận diện cài đặt
cũ và bảo toàn volume.

## Phạm vi xác minh và phát hành

Chỉ bản đã qua CI, ký và nghiệm thu thực tế mới được đưa vào kênh tải.
Xem [trạng thái phát hành](REMAINING_ACCEPTANCE.md) để biết commit đang phục vụ;
bằng chứng của bản `6c66c04` ngày 05/11 không thay thế nghiệm thu bản sửa này.
Kênh lab hiện đã phát hành đồng bộ bootstrap/client của signed source
`b86cf76334dcf05e128007b7035eeab832ebba88` (1.72.3). Phạm vi nghiệm thu mới chỉ
là Ubuntu 24.04 LTS x86_64 trên quangpro; không suy ra PASS các OS khác.
[Bằng chứng thực tế](LAB_ACCEPTANCE_2026-11-10.md).

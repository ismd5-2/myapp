# QUANGIT — kết quả sửa sau rà soát 2026-10-28

Phạm vi: hệ thống web/backend QUANGIT trong `issha-1/myapp`, dựa trên main `55256e5dded1952003ef395aca84b3ccb6edfde6`. Không sửa Leader Scanner hoặc Android App. Phiên bản core 1.63.3. Báo cáo này ghi các vấn đề được tái hiện/kiểm chứng, không phải chứng nhận rằng toàn bộ repository không còn lỗi.

| Mã | Kết quả và thay đổi |
| --- | --- |
| QG01 | `users.write` không cho phép sửa mật khẩu/2FA hoặc quản lý tài khoản Admin. Kiểm tra cả router và service; cập nhật credential có điều kiện theo vai trò. Các thao tác credential/session/control yêu cầu xác thực gần đây; UI hỗ trợ tái xác thực và dừng khi người dùng hủy. |
| QG02 | Chặn ghi tổng quát vào collection bảo mật/tài chính và collection thuộc các model đã đăng ký. Trả `editable=false`; vẫn cho đọc theo quyền và CRUD collection tùy chỉnh không thuộc model. Không sửa sổ cái hay dữ liệu người dùng thực tế. |
| QG03 | Chuẩn hóa selector phân quyền sang chữ thường để khớp routing Express. Giữ nguyên URL/ID/tham số gốc; đường dẫn hoa/thường không tạo đường vòng quyền. |
| QG04 | **Đã vá:** dependency audit 10 → 2 → 0. Build Monaco 0.57.0 từ ESM bằng esbuild, thay import sanitizer bằng DOMPurify 3.4.17 trước compile; override đồng bộ dependency graph. Chỉ phục vụ build mới có receipt/hash, chặn bundle upstream cũ. Chromium kiểm tra worker thật và hover HTML độc hại; không sửa chuỗi trong vendor minified. |
| QG05 | Web Inspector có deadline cho toàn bộ DNS/redirect/response, truyền AbortSignal tới transport, đóng stream khi đủ byte và xử lý aborted/error. Component ZIP được kiểm tra dùng đúng shared source mới. |
| QG06 | Backup/restore chờ HTTP/cron/email hiện có và registry tác vụ job/timer. Tác vụ đăng ký trước khi kiểm tra khóa; registry tồn tại tới khi handler thực sự kết thúc, kể cả bỏ qua hủy. Hết thời gian trả busy. **Giới hạn:** chỉ một app node; từ chối cấu hình nhiều node, không chứng nhận PITR/HA. Orphan sau crash chặn an toàn, cần xác minh trước khi xóa. |
| QG07 | Từ chối mật khẩu mới dài hơn 72 byte UTF-8 trước hash/tiêu thụ reset token, gồm setup/admin/share. Đăng nhập mật khẩu cũ giữ tương thích bcrypt. |
| QG08 | Khóa bản dịch dạng directory bằng proper-lockfile, kiểm tra stale sau 5 phút và deadline trước publish. Khóa legacy chưa xác minh không bị tự xóa. |
| QG09 | Memoize promise xác thực theo chính request và token; không cache xuyên request hoặc làm yếu kiểm tra thu hồi phiên. Socket vẫn dùng xác thực riêng. |
| QG10 | Dashboard đếm thư mục backup hợp lệ trực tiếp, không tính kích thước đệ quy mỗi lần tải. Màn hình danh sách/chi tiết vẫn giữ thông tin đầy đủ. |
| QG11 | Translator chụp danh sách ngôn ngữ/custom keys một lần cho request; không stat filesystem cho từng key dịch. Không tải toàn bộ từ điển chỉ để tạo translator. |
| QG12 | File Manager dùng khóa theo addon/chủ sở hữu, cho phép hai chủ sở hữu thao tác độc lập. Lifecycle giữ khóa addon và chờ data lease; writer mới bị từ chối trong thời gian thay thế. |
| QG13 | Promise nạp dialog được reset khi thất bại; lần thao tác tiếp theo có thể thử lại. Hủy tái xác thực không tiếp tục gửi credential request hoặc báo thành công giả. |
| QG14 | Label đăng nhập và 2FA liên kết đúng input. Kiểm tra fixture vi/en, light/dark, 320/390/1280px bằng Chromium. |
| QG15 | Lease addon 60 giây gia hạn mỗi 10 giây theo token và thời hạn còn hiệu lực; kiểm tra lease trước các điểm publish/ghi của lifecycle và File Manager. Khi gia hạn lỗi/hết hạn, thao tác tiếp theo thất bại. Không tuyên bố transaction nguyên tử xuyên filesystem/database hoặc hủy được mọi tác vụ không hợp tác. |
| QG16 | Điều chỉnh kết luận rà soát: builder đã tập trung mã dùng chung ở `_shared`, các bản nằm trong ZIP là sản phẩm build. Không refactor runtime không cần thiết; thêm regression so sánh source dùng chung trong năm package sinh ra. |
| QG17 | Backend từ chối SSH thiếu/sai fingerprint SHA-256 trước khi kết nối; hostVerifier luôn so sánh pin. UI bắt buộc nhập pin và hướng dẫn xác minh độc lập. |

## Bằng chứng kiểm thử

- Worktree VPS riêng `/opt/ismd5/worktrees/quangit-audit-20261028`, Node 22/npm 10; `npm ci` từ lockfile tạo bởi npm 10 thành công.
- Bộ unit đầy đủ trên VPS: 1.109/1.109 PASS trước phần hoàn tất. Fast CI trên commit cuối xác minh lại syntax/format/static/hygiene và toàn bộ unit do package/lock thay đổi; xem kết quả trong PR.
- `test/unit/quangit-audit-hardening.test.js`: ACL, collection ownership, UTF-8, request cache, translator, stale lock, deadline/truncation transport, shared ZIP source và SSH pin.
- `test/integration/quangit-audit-mongo.test.js`: HTTP thật với CSRF/session, Mongo replica set dùng riêng trên loopback, kiểm tra quyền sửa Admin/đường dẫn hoa-thường/raw DB, xác thực gần đây, bcrypt, owner/lifecycle lease và backup drain. Test chỉ nhận URI fixture cố định, không dùng database production.
- `test/browser/quangit-audit.browser.test.js`: dialog lỗi tải rồi retry, label đăng nhập và overflow của fixture ở 12 tổ hợp locale/theme/viewport. Đây là kiểm tra fixture bằng Chromium, không phải nghiệm thu trình duyệt production hay đăng nhập thiết bị thực.
- Không dispatch Full CI. Không thay đổi/chạy pipeline Android/Leader Scanner; workflow tự động của repository có thể vẫn chọn contract test hiện có.

## Vận hành và phần còn lại

Xem phần QUANGIT 1.63.3 trong [DEPLOYMENT.md](../DEPLOYMENT.md) cho backup một node, xử lý writer/locale orphan, pin SSH và mật khẩu mới. Backup job registry không có TTL tự xóa vì handler có thể vẫn ghi sau khi lease bên ngoài hết hạn. Chỉ xóa đúng orphan sau khi xác minh process/node liên quan đã dừng; không bulk-clear khóa.

File Manager 1.3.2, Website Inspector 2.0.2 và các inspector component có patch version mới. Gói đã cài là immutable: dùng helper `scripts/quangit-audit-addons.js` theo hướng dẫn DEPLOYMENT, cùng lifecycle tin cậy, audit và backup. Kiểm thử Mongo xác nhận giữ file bytes, namespace data, quyền, enabled và lịch sử rollback. Kết quả triển khai và phiên bản thật được ghi trong PR sau release.

Production hiện là một app node; vẫn từ chối backup nhiều node. Đây là giới hạn hợp đồng snapshot, không phải chứng nhận HA/PITR. Khi upstream Monaco phát hành bundle an toàn, có thể đánh giá bỏ bước rebuild; hiện không cần chờ upstream để khép cảnh báo. Không dùng `npm audit fix --force` hoặc phục vụ lại vendor cũ.

Bổ sung kiểm thử lease backup/storage không được hồi sinh sau hết hạn; helper nâng addon được đăng ký như background writer. Log CI lần thất bại trước đã đọc được qua host: fixture batch Mongo giả định `tick()` đã quét xong dù hàm có thể trả sớm khi scan khác đang chạy. Fixture nay chờ đúng reason đã lưu. Android App/Leader Scanner không thay đổi.

Kiểm thử editor dùng ESM thực tế, JS/JSON worker và hover XSS trong `code-editor-sanitizer.browser.test.js`; ma trận editor/API 12 tổ hợp vẫn giữ nguyên assertions. Fast CI/head CI và SHA/health/provider/phiên bản addon sau triển khai được ghi trong PR.

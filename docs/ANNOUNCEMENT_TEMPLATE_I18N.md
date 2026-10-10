# Thông báo template và dịch tự động — core 1.50.3

Ngày 2026-10-10. Thiết lập website → Thông báo có Văn bản (giữ tương thích, tối đa 5.000 ký tự) hoặc EJS / HTML / CSS / JavaScript (64.000 ký tự). Chọn ngôn ngữ xem trước, Chèn ví dụ, Xem trước rồi Lưu. Không tự bật hoặc sửa thông báo đang chạy khi deploy. Snooze 1/3 ngày và reshow giữ hành vi 1.50.2.

## Nội dung thông báo

Thêm key `system.modal_notification` ở Quản lý ngôn ngữ, nhập `Đây là thông báo` vào ô tiếng Việt, để trống ngôn ngữ khác và giữ Tự động dịch bật. Trong nội dung template:

```ejs
<style>.notice { padding: 16px; background: #eef6ff; border-radius: 12px; }</style>
<div class="notice">
  <h3><%= t("system.modal_notification") %></h3>
  <p><%= site.name %></p>
  <button id="notice-button"><%= t("site_announcement.close") %></button>
</div>
<script>
  document.getElementById("notice-button").addEventListener("click", function () {
    this.textContent = App.t("site_announcement.close");
  });
</script>
```

EJS có t(key, vars), lang và site.name; JavaScript có App.t(key, vars) trong khung riêng. HTML/CSS/JS được giữ nguyên, không sanitizer loại bỏ. Khung sandbox allow-scripts không có allow-same-origin, nên CSS/JS không thao tác DOM quản trị hoặc parent App. Không hỗ trợ include, require/process, dữ liệu tài khoản, truy cập App của trang cha hoặc server API trong template. EJS được compile/kiểm cú pháp và chạy trong context riêng ở child process không truyền env bí mật, giới hạn heap 64 MB, VM 250 ms, parent 1,5 giây và output 256 KB trước khi thêm dictionary. Tối đa hai child cùng lúc, gộp request cùng nội dung/ngôn ngữ/dictionary và cache 15 giây; thay key/nội dung làm đổi cache key. Save template kiểm cả render trước khi ghi Config. Đây là công cụ cho admin tin cậy, không phải môi trường thực thi mã không tin cậy hoặc OS sandbox. CSP được giữ; script nội tuyến nhận nonce của document hiện tại trước khi khung chạy. Không thêm unsafe-eval hoặc hạ CSP trang Admin.

## Dịch tự động

Quản lý ngôn ngữ → Dịch tự động có Google Cloud Translation, MyMemory và Tự động Google → MyMemory. Mặc định auto: có key thì thử Google trước; chưa có key hoặc Google lỗi thì MyMemory. Chọn Google riêng sẽ báo lỗi khi thiếu key, không tự chuyển dịch vụ. Key qua credentialProviders/secretCrypto, private Config, API/UI chỉ trả hasGoogleKey; không trả key hoặc ghi vào job payload/log/audit. Email MyMemory tùy chọn. Nguồn văn bản được gửi đến dịch vụ đã chọn.

Thêm key: chỉ dịch các ngôn ngữ đang cài mà ô dịch còn trống. Nguồn ưu tiên ô vi đã nhập, nếu không có thì ô ngôn ngữ đầu tiên có nội dung. Thêm ngôn ngữ: tự dịch key core và key custom còn thiếu; nguồn core là dictionary vi hiện tại, nguồn custom theo ngôn ngữ đã nhập. Giữ bản dịch đã nhập/copy/sửa thủ công. Backend default bật; API có autoTranslate:false để bỏ dịch khi cần. Không tự backfill ngôn ngữ cũ khi deploy; dùng menu Dịch phần còn thiếu.

CoreJob language.translate xử lý từng nhóm 10, ghi từng key vào localeStore atomic dưới locales/runtime/managed.json; checkpoint survives restart, source/generation được đối chiếu trước ghi, không ghi đè thao tác sửa tay hoặc language đã xóa/thêm lại. Editor đồng bộ các ô chưa sửa qua socket; revision chặn save từ form cũ xóa bản dịch vừa được tạo, giữ edits để retry. Token {{...}} được bảo vệ và kiểm lại; dịch vụ làm mất token thì báo lỗi thay vì lưu bản dịch hỏng. MyMemory chia q theo giới hạn UTF-8. Hết quota: pause, giữ phần đã dịch, đặt job tiếp tục sau 24 giờ. Lỗi provider có retry của Job Queue; admin xem trạng thái/số còn thiếu, sửa cấu hình và Dịch phần còn thiếu để tiếp tục. Trạng thái socket admin:languages giới hạn languages.read, cleanup khi rời trang, không polling.

Các bản dịch máy cần được rà trong editor. Live MyMemory vi → en/zh/ja trên VPS 2 trả kết quả; câu mẫu en là “Here's the report:” (chưa sát nghĩa), zh “这是一个通知”, ja “これは通知です”. Không coi kết nối PASS là chứng nhận chất lượng hoặc hứa luôn cho đúng “This is a notification”. Google adapter kiểm mock; Google live cần key thực tế chưa có, không tự mua quota.

## Vận hành và kiểm thử

Không thêm dependency/env/service/port/volume/schema migration. Thêm private Config translation_provider, translation_google_api_key, translation_mymemory_email và site_announcement_format; key mã hóa bằng khóa credential hiện có, phải giữ TOTP_ENCRYPTION_KEY khi chuyển VPS. Locale runtime và CoreJob dùng storage hiện có. Export/import website giữ format và nội dung template. R8 vẫn tạm dừng.

Targeted unit kiểm template/i18n/timeouts/không có process/constructor codegen, auto-key/auto-language, source generation/manual edits/checkpoint, adapter Google/fallback/MyMemory/quota/token; Chromium 390/1280 kiểm template EJS/CSS/JS dưới strict CSP và isolation, form tự dịch và listener cleanup; composer regression vi/en 390/1280. Fixture riêng VPS 2, không gửi thông báo/email/push thật. Fast CI cần PASS latest head; main deploy phải đúng merged SHA, health/readiness/provider smoke. Không chạy Full CI.

API chính thức tham khảo:
- https://docs.cloud.google.com/translate/docs/reference/rest/v2/translate
- https://mymemory.translated.net/doc/spec.php
- https://mymemory.translated.net/doc/usagelimits.php

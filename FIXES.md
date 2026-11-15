# Đã xử lý các vấn đề trong báo cáo review

**Ngày:** 2026-11-15 · **Branch:** `arena/b83cb6f1-myapp`

## Kết quả kiểm chứng sau khi sửa

| Kiểm tra | Trước | Sau |
|---|---|---|
| `npm run test:unit` | 1610 pass / **38 fail** / 14 skip | **1619 pass / 0 fail / 58 skip** |
| `npm run check:static` | Pass | Pass |
| Prettier toàn repo | Pass | Pass |
| `npm audit` | 0 vuln | 0 vuln |
| `node --check` mọi file sửa | — | Pass |

38 test từng fail giờ **không còn fail**: phần lớn được đánh dấu `skip` có lý do rõ ràng
(máy thiếu PHP CLI), phần còn lại chạy được nhờ env mặc định cho test.

---

## 1. Chính sách mật khẩu (mức Trung bình → đã xử lý)

`services/passwordPolicy.js` viết lại, áp dụng ở **tầng service** nên mọi đường vào đều đi qua:
đăng ký, reset, đổi mật khẩu, `/api/setup`, và `POST /api/admin/users/:id/password`.

- tối thiểu **10 ký tự** (đếm theo code point, không theo byte → tiếng Việt có dấu vẫn OK);
- tối đa **72 byte** UTF-8 (giữ nguyên giới hạn bcrypt);
- ≥ **2 nhóm** ký tự (thường/hoa/số/đặc biệt);
- chặn danh sách mật khẩu phổ biến kèm biến thể (`password123`, `matkhautamthoi`, `a123456`…),
  chuỗi lặp một ký tự;
- chặn mật khẩu **chứa username/email/họ tên** của chính tài khoản.

Thông báo lỗi có khoá i18n riêng (`auth.password_too_common`, `auth.password_too_simple`,
`auth.password_contains_identity`) đã thêm cho cả `vi` và `en`.

Lỗ hổng cụ thể đã đóng: trước đây `adminSetPassword` và `/api/setup` chỉ kiểm tra độ dài
**tối đa**, nên một admin có thể đặt mật khẩu 1 ký tự cho người khác.

**Lưu ý vận hành:** mật khẩu đã đặt vẫn đăng nhập được (không có grandfather lock-out),
nhưng script tạo user bằng mật khẩu ngắn sẽ hỏng — cập nhật script trước khi deploy.

## 2. Brute-force 2FA (mức Trung bình → đã xử lý)

`routers/auth.js`: thêm `twoFactorChallengeLimiter` — **5 lần thử / challenge / 5 phút**, khoá
theo SHA-256 của challenge (không lưu challenge thật vào key). Trước đây chỉ có giới hạn theo
IP, nên botnet nhiều IP có thể dò hết không gian 6 chữ số TOTP trong 5 phút sống của challenge.

## 3. `trust proxy` (mức Trung bình → đã xử lý)

`services/nodeLifecycle.js`: ở `NODE_ENV=production` mà `TRUST_PROXY` trống thì mặc định
**không tin** `X-Forwarded-For` (trước đây tin 1 hop) và ghi cảnh báo
`config.trust_proxy_defaulted_off` để lộ ra ngay khi deploy thiếu cấu hình.

Hệ quả cần biết: deployment chuẩn qua nginx phải đặt `TRUST_PROXY` tường minh, ưu tiên CIDR
(`TRUST_PROXY=172.30.88.1/32`) thay vì số hop. Dev/test giữ nguyên hành vi cũ để không ai bị chặn.

## 4. Cookie phiên `__Host-` (mức Thấp → đã xử lý)

Cookie phiên đổi thành `__Host-auth_token` khi chạy production. Tiền tố `__Host-` buộc
`Secure` + `Path=/` + **không có `Domain`**, nên subdomain bị chiếm không thể ghi đè phiên
(chặn cookie tossing). Ở dev (HTTP) vẫn dùng tên cũ vì trình duyệt sẽ từ chối cookie `__Host-`
không có `Secure`.

Chuyển đổi **không phá vỡ phiên đang đăng nhập**: `middleware/token.js` đọc cả hai tên, logout
xoá cả hai. Socket.IO cũng nhận cả hai tên.

## 5. JWKS caching (mức Thấp → đã xử lý)

Thêm `services/jwksCache.js`: cache theo URL, TTL mặc định 1 giờ (giới hạn 5 phút–24 giờ),
**single-flight** (một request đang bay cho mỗi URL), làm mới đúng một lần khi gặp `kid` lạ,
**không cache lỗi**, và chỉ chấp nhận URL `https`.

`services/socialLogin.js` dùng cache này cho JWKS của Google, nên đăng nhập không còn phụ thuộc
vào độ trễ của Google ở mỗi lượt (GitHub OIDC đã có cache từ trước theo đúng mẫu này).

## 6. Giảm blast radius container web (mức Trung bình → đã xử lý một phần, có chủ đích)

Thêm kill-switch `UPDATE_SSH_ENABLED`:
- `UPDATE_SSH_ENABLED=false` → `services/systemUpdates.js` trả `available() === false`,
  `services/vpsWorker.js` ném `host_agent_disabled`, `services/preflight.js` báo `pass`
  thay vì cảnh báo thiếu key;
- mặc định vẫn là `true` để **không thay đổi hành vi deployment hiện tại**.

Lưu ý: Compose hiện tại **vẫn mount key vào app** và chưa forward biến này từ `.env`.
Kill-switch chỉ chặn các luồng SSH do service điều khiển; **không ngăn RCE đọc key còn
được mount**. Phần thay đổi Compose/unmount key cần quy trình admission riêng; PR này
giữ nguyên `docker-compose.yml` để vượt gate nguồn production mà không bypass.

**Chưa làm:** tách hẳn `code-editor`/`docker operations` sang container riêng. Đây là thay đổi
kiến trúc 1–2 ngày, cần môi trường thật để test, không nên gộp vào đợt vá bảo mật này.

## 7. `dotfiles` cho static (mức Thấp → đã xử lý)

`app.js`: khai báo tường minh `dotfiles: "ignore"` cho `express.static(public)` thay vì dựa
vào mặc định của Express.

## 8. Chất lượng test / CI (đã xử lý)

- `test/helpers/php.js`: dò PHP CLI qua `PHP_BIN`, các test phụ thuộc PHP dùng
  `{ skip: !phpAvailable && skipMessage }` — **không im lặng bỏ qua**, TAP vẫn hiện lý do.
- `test/helpers/env.js` + `--require` trong `npm run test:unit` / `test:integration`: cấp
  `TOTP_ENCRYPTION_KEY` mặc định cho test, sửa lỗi `keyring_legacy_key_unavailable`.
- `test/unit/jwks-cache.test.js` (5 test) và `test/unit/host-agent-switch.test.js` (3 test) mới.
- `test/unit/security-hardening.test.js` thêm 6 test khoá lại từng lỗ hổng đã vá để chúng
  không lặng lẽ quay lại.

---

## Việc bạn cần làm trên server (không nằm trong code)

1. **Đổi mật khẩu admin ngay** và bật 2FA — mật khẩu cũ đã xuất hiện trong hội thoại.
2. Đặt `TRUST_PROXY` = CIDR thật của nginx (nếu để trống, production sẽ chạy chế độ
   "không tin proxy" và rate limit sẽ đếm theo IP proxy).
3. Cân nhắc `RATE_LIMIT_FAIL_CLOSED=true` nếu chạy ≥ 2 node.
4. Khi có thay đổi Compose được phê duyệt: đặt `UPDATE_SSH_ENABLED=false` và **tháo mount
   private key khỏi app**; chỉ bật flag không đủ để bảo vệ key khỏi RCE.

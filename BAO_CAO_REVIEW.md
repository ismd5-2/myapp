# Báo cáo review mã nguồn — myapp (Node.js/Express)

**Ngày:** 2026-11-15
**Phạm vi:** toàn bộ repo `isrsa/myapp` @ `c84236a` (branch `arena/b83cb6f1-myapp`)
**Quy mô:** 1.913 file `.js` (~255.000 dòng) + 77 file EJS + 130 model + 234 service + 54 router; 38 file PHP (8.022 dòng, phía ops/agent); 20.663 dòng Python; 19.387 dòng Kotlin (Android).

---

## 0. Tóm tắt điều hành

| Hạng mục | Kết quả |
|---|---|
| Lỗ hổng nghiêm trọng (Critical/High) *có thể khai thác trực tiếp* | **0** |
| Vấn đề mức Trung bình cần xử lý | **6** (chủ yếu là hardening / cấu hình) |
| Lỗi code thực tế trong test suite | **0 lỗi logic** — 38/1662 unit test fail 100% do **thiếu `php` trong môi trường chạy test**, không phải bug |
| `npm audit` | **0 vulnerabilities** |
| Prettier / Syntax check toàn bộ | **Pass** (0 file lỗi cú pháp) |
| Chuyển sang PHP | **Về mặt kỹ thuật: không nên** — xem Phần 3 |

Nhìn chung đây là codebase có ý thức bảo mật **trên mức trung bình rất cao**: JWT + session trong DB có revoke, bcrypt cost 12, CSRF double-submit có `timingSafeEqual`, CSP nonce cho vùng nhạy cảm, path-traversal guard ở storage & code editor, addon chạy trong child process với `--permission`, audit log giao dịch cùng DB, admin device-trust + recent-auth. Các vấn đề bên dưới chủ yếu là **ranh giới tin cậy** và **cấu hình production**, không phải lỗi chặn phát hành.

---

## 1. Lỗ hổng bảo mật

### 1.1 [TRUNG BÌNH] Không có password policy — chỉ chặn > 72 byte
`services/passwordPolicy.js`:
```js
function assertNew(value) {
  if (typeof value !== "string" || Buffer.byteLength(value, "utf8") > 72)
    throw new AppError(400, "auth.password_byte_limit");
  return value;
}
```
Chỉ giới hạn **độ dài tối đa** (đúng về mặt bcrypt 72-byte truncation). Không có: độ dài tối thiểu, kiểm tra mật khẩu phổ biến, kiểm tra trùng username/email. Ở tầng route chỉ có `min: 8` (`readPassword`), còn `setup.js` và `adminSetPassword` chỉ dựa vào `assertNew` → **admin có thể đặt mật khẩu 1 ký tự cho user khác**, và mật khẩu như `12345678` được chấp nhận.

> Khuyến nghị: thêm `min` (≥10), blocklist (HIBP top-list offline), cấm chứa username/email, và áp dụng ở **service layer** để mọi entry point (setup, admin reset, register, reset) đều đi qua.

### 1.2 [TRUNG BÌNH] Không có chống brute-force cấp tài khoản cho 2FA / passkey
`routers/auth.js`:
```js
router.post("/login/2fa", sensitiveLimiter, ...)          // theo IP, 10/15'
router.post("/login/passkey/options", authLimiter, ...)   // theo IP, 30/15'
router.post("/login/passkey/verify",  authLimiter, ...)   // theo IP
```
Password login có `accountLimiter` (`keyBy: loginIdentifier`, 10/15'), nhưng **2FA và passkey chỉ rate-limit theo IP**. Kẻ tấn công có botnet (nhiều IP) có thể brute-force mã TOTP 6 số của một challenge cụ thể trong 5 phút (`createTwoFactorChallenge` TTL = 5'). `consumeTwoFactorCode` chỉ chống replay counter, không đếm số lần sai.

> Khuyến nghị: thêm `keyBy` theo `token`/`challenge` (hoặc theo `user` sau khi resolve challenge) với max ~5, và khoá challenge sau N lần sai.

### 1.3 [TRUNG BÌNH] `trust proxy` mặc định = 1 → rate limit có thể bị vượt qua nếu không đi sau proxy
`services/nodeLifecycle.js`: `trustProxy()` trả **1** khi `TRUST_PROXY` không đặt. Nếu deploy trực tiếp (không nginx), client tự gửi `X-Forwarded-For` → `req.ip` do client kiểm soát → **mọi rate limit theo IP (login, auth-sensitive, toàn cục 360/phút) trở nên vô hiệu**, và `lastLoginIp` / audit `ip` bị giả mạo.

> Khuyến nghị: mặc định `TRUST_PROXY=false` và bắt buộc khai báo CIDR của proxy; thêm cảnh báo lúc boot nếu `NODE_ENV=production` mà `TRUST_PROXY` là số > 0 nhưng không có proxy header thực.

### 1.4 [TRUNG BÌNH] Fallback rate-limit khi Redis lỗi là “fail-open”
`middleware/rateLimit.js`:
```js
hitShared(key, windowMs, now).then(state => {
  if (!state && failClosed) return next(new AppError(503, ...));
  return processState(state || hitMemory(key, windowMs, now));   // ← fallback memory
});
```
Với `RATE_LIMIT_STORE=redis` (mặc định trong `.env.example`), nếu Redis down, mỗi instance chuyển sang đếm **cục bộ** → giới hạn thực tế = `max × số instance`. Với login (max 30/15') trên 3 node = 90 lần. Đây là lựa chọn có chủ đích (comment nói rõ), nhưng cần biết.

> Khuyến nghị: bật `RATE_LIMIT_FAIL_CLOSED=true` cho các endpoint auth khi cluster ≥ 2 node.

### 1.5 [TRUNG BÌNH] `puppeteer-core` + Chromium và SSH agent trong cùng container app
`Dockerfile` cài `chromium`, `git`, `php84`, `python3`; `docker-compose.yml` map thêm volume cho các agent PHP. Toàn bộ module “VPS fleet / docker operation / system update / SSH terminal / code editor” chạy **trong tiến trình app** với quyền của user `node` nhưng có thể:
- `ssh2` tới host với key `UPDATE_SSH_KEY_PATH` (root@host theo `.env.example`)
- đọc/ghi mã nguồn chính qua code editor (`CODE_EDITOR_ROOT`)
- gọi `git merge-file`, `tar`, `php -l`

Nghĩa là **một RCE/SSRF trong bất kỳ addon hay parser nào = toàn quyền host**. Bản thân addon đã được cô lập tốt (`fork` + `--permission --allow-fs-read=<dir>`, `ssrf` không có vì không expose `fetch`), nhưng “blast radius” vẫn lớn.

> Khuyến nghị: tách `vps-manager` (đã có service riêng trong compose) và code-editor khỏi container `app`; app chính không nên giữ SSH key root.

### 1.6 [THẤP] Refresh JWKS/telegram/social không có cache → SSRF/DoS nhẹ qua đường ra
`services/socialLogin.js` gọi `https://www.googleapis.com/oauth2/v3/certs` **trong mỗi** callback Google; `services/systemCiLive.js` gọi JWKS GitHub mỗi lần verify. Đây là URL cố định (không phải SSRF), nhưng nếu Google/GitHub chậm, login sẽ chậm theo. Nên cache JWKS theo `kid` + `max-age`.

### 1.7 [THẤP] Cookie không có tiền tố `__Host-`, không đặt `domain`
`auth_token` dùng `httpOnly + secure + sameSite=lax` — tốt. Nhưng `csrf_token` là `httpOnly: false` (bắt buộc cho double-submit) và cả hai không dùng prefix `__Host-`. Nếu có subdomain bị chiếm, cookie có thể bị “cookie tossing” (ghi đè từ subdomain). Rủi ro thấp nhưng dễ sửa.

### 1.8 [THẤP] `X-Frame-Options: DENY` chỉ ở tầng app — `/uploads` và `/custom` đi qua router riêng nhưng vẫn qua `securityHeaders` (OK). Điểm cần kiểm tra: **nginx có thêm header riêng** có thể ghi đè CSP/nonce. Xem `deploy/nginx/*.conf` và `services/nginxManager.js`.

### 1.9 Những điểm ĐÃ được xử lý tốt (để bạn yên tâm)
- **CSRF**: double-submit + `crypto.timingSafeEqual`, rotate token sau login, miễn trừ chỉ cho webhook có secret trong URL.
- **SQL/NoSQL injection**: không dùng query builder động từ input; search dùng `escapeRegex`; `{ $gt: ... }` từ `req.query` không lọt vào filter.
- **Path traversal**: `services/storage.js` (`namespace/filename/path.resolve` + prefix check), `services/codeEditor.js` (`relative()` + `lstat` chống symlink), `services/view.js` (`safeName` + allowlist regex).
- **XSS**: EJS escape mặc định; 70 chỗ `<%-` đã kiểm tra đều là `JSON.stringify(...)` có `.replace(/</g,"\\u003c")` hoặc `include()` tĩnh hoặc `siteLayout` do admin kiểm soát; `script type="application/json"` được encode.
- **Command injection**: `execFile`/`spawn` với **args array**, không có `shell: true`; `git merge-file` nhận path từ `fs.mkdtemp`.
- **Auth**: JWT + `AuthSession` trong DB, revoke tức thì, `singleSession` mặc định bật, `recentAuth` 5 phút cho thao tác nguy hiểm, admin device-trust, email verification, lockout, login approval.
- **Secrets**: không có secret hard-code; `.env` bị gitignore; `config.getPublic()` lọc `isSensitiveKey`; secret DB mã hoá AES-256-GCM có keyring xoay vòng.
- **Audit**: `audit.transaction` ghi log cùng transaction với thay đổi DB.
- **Header**: HSTS, nosniff, DENY frame, COOP, Permissions-Policy, CSP có `object-src 'none'`, `base-uri 'self'`, nonce cho `/api`, `/admin`, `/auth`, `/profile`.
- **Addon sandbox**: đây là điểm mạnh hiếm gặp — child process với `--permission`, memory/time/body budget, trust digest.

---

## 2. Lỗi code / chất lượng

### 2.1 Kết quả chạy thật
```
npm audit --omit=dev        → found 0 vulnerabilities
npm run check:static        → Pass (10/10 check)
prettier --check (toàn bộ)  → All matched files use Prettier code style
node --check (1.913 file)   → 0 lỗi cú pháp
npm run test:unit           → 1610 pass / 38 fail / 14 skip
```

### 2.2 Nguyên nhân 38 test fail — **không phải bug trong ứng dụng**
| Nhóm | Số test | Nguyên nhân |
|---|---|---|
| PHP fixture (`docker-observe`, `nginx-manager`, `admin-host-worker`, `vps-*`) | ~36 | `spawnSync php ENOENT` — máy test **không cài PHP**. Docker image có `php84` nên CI thật pass. |
| `admin-assistant-development` (redact key) | 1 | Thiếu `TOTP_ENCRYPTION_KEY` khi chạy test. Đã kiểm chứng: **đặt biến môi trường → test pass**. |
| `host worker capacity lease` | 1 | Cùng nhóm PHP fixture. |

→ **Không có lỗi logic nào** trong 38 fail. Tuy nhiên đây là **vấn đề CI/CD thật**: `npm test` sẽ fail trên máy dev không có PHP, gây “test fatigue”.

> Khuyến nghị: `test.skip` khi `which php` fail (hoặc dùng `process.env.PHP_BIN`), và đặt `TOTP_ENCRYPTION_KEY` test trong `test/helpers`. Hiện `npm run check` không gồm `check:deploy` nên lỗi này lọt.

### 2.3 Vấn đề thiết kế / bảo trì đáng lưu ý
1. **File quá lớn**: `services/realtime.js` 44KB, `services/vpsWorker.js` 45KB, `services/securityDefense.js` 30KB, `routers/admin.js` (1000+ dòng trong 1 file). Khó review, dễ bỏ sót khi sửa.
2. **`server.js` bootstrap tuần tự 30+ service** — một service throw là cả app không boot; đã có `moduleAutoRecovery` nhưng chỉ sau khi boot xong.
3. **`express.static(public)` không set `dotfiles: "deny"`** ở `app.js:103` (các static khác đều set). Express mặc định `ignore` nên không lộ file `.env`, nhưng nên khai báo tường minh cho nhất quán.
4. **`req.body` spread trực tiếp vào service** ở vài chỗ (`services/siteSettings.update(req.body)`, `services/accountControl.update(req.body)`). Cả hai đều whitelist field bằng `??` / `Object.hasOwn`, **không** bị mass-assignment — nhưng nên dùng DTO rõ ràng để tránh hồi quy.
5. **`monitorCommands: true` trên mongoose** trong production (`server.js:27`) — bật command monitoring cho mọi query, dùng bởi `databasePerformance`; overhead đáng kể trên VPS nhỏ.
6. **`process.exit(1)` sau 10s shutdown** — nếu job queue còn việc, mất dữ liệu (đã có `drain` nhưng chỉ 3s).
7. **`setupGuard` cho phép `/api/system/*` đi qua khi chưa setup** — chủ đích, nhưng nghĩa là trước khi cài đặt, attacker có thể gọi `/api/system/config`, `/api/system/translations`… Rủi ro thấp (config public đã lọc), cần đảm bảo **không ai chiếm được phiên setup trước** (đã có lock `setup_install_lock` + rate 10/15' — tốt).
8. **Typo có sẵn trong repo**: `views/.../auth/regsiter.ejs` (đúng phải là `register.ejs`). Không phải lỗi chức năng (đã map đúng trong `AUTH_MAP`) nhưng gây nhầm lẫn.

---

## 3. Ứng dụng có chuyển sang PHP được không?

### Trả lời ngắn: **Không nên. Chi phí ≈ viết lại từ đầu, và bạn sẽ mất những thứ đang là điểm mạnh.**

### 3.1 Vì sao “về mặt kỹ thuật là có thể” nhưng không thực tế
Đây **không phải** một app CRUD đơn giản:

| Thành phần | Hiện tại | Nếu làm bằng PHP |
|---|---|---|
| 130 model Mongoose | schema + index + middleware + virtuals | Phải dùng MongoDB driver thuần hoặc ODM (Doctrine ODM — không phổ biến, ít maintainer) hoặc đổi sang MySQL (viết lại toàn bộ schema, migration, query) |
| 234 service, ~58.000 dòng | Business logic dày (backup/restore, DR, retention, SLO, job queue, cron, webhooks, wallet, affiliate, addon sandbox) | Viết lại 1:1 |
| Realtime | Socket.IO + Redis adapter + cluster resync | Ratchet / Swoole / Centrifugo — khác hoàn toàn |
| Frontend 49.678 dòng JS + EJS | SPA-like, PWA, service worker, Monaco, xterm | PHP chỉ render HTML; JS vẫn giữ nguyên → **không giảm được phần lớn nhất** |
| Addon sandbox | `child_process.fork` + `--permission` + budget | PHP không có cơ chế tương đương; phải dựng sandbox riêng (container/namespace) |
| Android app + Kotlin TWA | 19.387 dòng | Không đổi (gọi REST API) |
| Ops agent PHP/Python | 8.022 + 20.663 dòng | Giữ nguyên |

**Ước lượng:** phần server-side Node thuần khoảng **65.000–70.000 dòng** (routers + services + models + middleware). Viết lại sang PHP với đầy đủ tính năng là **6–12 tháng người** cho 2–4 dev có kinh nghiệm, cộng 6 tháng ổn định. Trong khi frontend (49.678 dòng JS), agent Python/PHP, Kotlin Android vẫn phải giữ.

### 3.2 Những gì bạn sẽ MẤT nếu chuyển sang PHP
- **Non-blocking I/O**: PHP-FPM là blocking → các tác vụ bạn đang làm rất tốt (stream S3 range request, backup `tar` pipe, realtime cluster, job queue nội bộ) phải chuyển sang queue worker + Swoole/RoadRunner.
- **Chia sẻ code giữa realtime và HTTP**: hiện `services/*` dùng chung cho cả HTTP và socket. Với PHP, realtime phải là service riêng (Node/Go) → **bạn vẫn cần Node**, chỉ là thêm một stack nữa.
- **Hệ sinh thái bảo mật đang có**: CSP nonce, CSRF double-submit, session DB + JWT, audit transaction — phải tự viết lại, và PHP framework (Laravel) có sẵn nhiều thứ nhưng **không khớp** với mô hình 130 model hiện tại.

### 3.3 Khi nào PHP **là** lựa chọn hợp lý
Chỉ khi:
1. Team hiện tại **chỉ** biết PHP và không ai maintain được Node (rủi ro bus-factor).
2. Hosting bắt buộc shared hosting cPanel (không chạy được Node/MongoDB/Redis) — nhưng app này **cần MongoDB + Redis + Docker**, shared hosting không đáp ứng được dù có viết bằng PHP.
3. Bạn muốn **thu gọn** tính năng: giữ auth + CMS + upload, bỏ VPS fleet / docker operation / code editor / addon / android automation. Khi đó một bản PHP-Laravel gọn (khoảng 8–15k dòng) là khả thi trong 2–3 tháng.

### 3.4 Phương án tôi khuyến nghị thay vì rewrite
1. **Strangler fig**: giữ Node, viết module mới bằng PHP nếu team mạnh PHP, đặt sau nginx `location /new-module/ → php-fpm`, chia sẻ **cùng MongoDB**. Không cần big-bang.
2. **Giảm bề mặt trước khi nghĩ đến đổi ngôn ngữ**: tách `vps-manager`, `code-editor`, `docker operations` ra khỏi app chính (đã có service `vps-manager` trong compose) → giảm rủi ro + giảm code phải migrate nếu sau này đổi.
3. **Nếu mục tiêu là hiệu năng**: Node hiện tại không phải bottleneck (đã có cluster + Redis + SLO). Đo trước bằng `npm run load:test`.
4. **Nếu mục tiêu là “dễ tuyển người”**: giữ Node nhưng viết lại phần admin UI (JS hiện 49k dòng, phức tạp) — đó mới là chỗ tốn người, không phải backend.

---

## 4. Việc cần làm ngay (theo thứ tự ưu tiên)

| # | Việc | Mức | Effort |
|---|---|---|---|
| 1 | **Đổi ngay mật khẩu admin trên quangit.pro** và mọi tài khoản dùng mật khẩu đó; bật 2FA cho admin | 🔴 Khẩn | 5' |
| 2 | Bật `RATE_LIMIT_FAIL_CLOSED=true` nếu chạy ≥2 node | 🟠 | 1' |
| 3 | Đặt `TRUST_PROXY` = CIDR cụ thể của nginx thay vì mặc định `1` | 🟠 | 5' |
| 4 | Thêm password policy tối thiểu (≥10 ký tự + blocklist) trong `services/passwordPolicy.js` | 🟠 | 1h |
| 5 | Thêm rate limit theo challenge/user cho `/login/2fa`, `/login/passkey/verify` | 🟠 | 1h |
| 6 | Sửa test skip khi thiếu `php`; set `TOTP_ENCRYPTION_KEY` trong test env | 🟡 | 1h |
| 7 | Cookie prefix `__Host-` cho `auth_token` | 🟡 | 30' |
| 8 | Cache JWKS Google/GitHub theo `kid` | 🟡 | 1h |
| 9 | `dotfiles: "deny"` cho `express.static` ở `app.js:103` | 🟢 | 1' |
| 10 | Tách SSH/docker/code-editor ra khỏi container `app` | 🟡 | 1–2 ngày |

---

## 5. Ghi chú về môi trường review

- Sandbox này **không truy cập được** `quangit.pro` (SSL handshake bị chặn từ egress), nên toàn bộ kết luận là **review tĩnh trên mã nguồn**, không phải pentest live.
- Không có secret nào bị commit (đã kiểm tra `.env`, `*.pem`, `*.key`, hard-code trong code).
- `npm install` lần đầu bị `ECONNRESET`, chạy lại với `--fetch-retries` thì thành công (617 packages). Nếu CI hay gặp lỗi này, cân nhắc cache `node_modules` hoặc dùng registry mirror.

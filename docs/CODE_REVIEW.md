> Note: v1.2.3 addresses the remaining security and hygiene items; see CHANGELOG.md. Git history still contains the old archive, and CSP still permits inline scripts for Metronic.

# Code Review — `ismd5/myapp`

> **Cập nhật:** toàn bộ nhóm High và phần lớn nhóm Medium trong tài liệu này **đã được sửa**
> trong phiên làm việc tiếp theo (xem `CHANGELOG.md` mục 1.2.2). Bảng tổng kết ở cuối file
> ghi rõ mục nào đã xử lý, mục nào còn tồn đọng và vì sao.

## Nội dung review gốc (v1.2.1)

Phạm vi: toàn bộ backend Node/Express 5 (`app.js`, `server.js`, `middleware/`, `models/`, `routers/`, `services/`),
cấu hình build/CI/Docker. Không review chi tiết `public/default/**` (asset Metronic của theme).

Trạng thái kiểm thử tại thời điểm review:

- `npm run check:static` → PASS
- `npm run test:unit` → PASS (111/111)
- `npm audit --omit=dev` → 1 high (nodemailer)

**Đánh giá chung:** codebase tốt trên mức trung bình rất nhiều. Có nhiều điểm bảo mật được làm đúng và
hiếm gặp: chống SSRF cho cron HTTP (`services/cronHttp.js`), allow-list host cho Web Push, mã hoá TOTP
secret bằng AES-256-GCM, redact bí mật trong logger, double-submit CSRF, one-time token dạng hash, guard
`safeBackupId` cho backup, registry fragment thay vì nối đường dẫn EJS. Các vấn đề bên dưới chủ yếu là
lỗi logic/rò rỉ hẹp và vấn đề vận hành, không phải lỗ hổng kiến trúc.

---

## 1. Lỗi cần sửa (High)

### 1.1 Telegram webhook luôn bị CSRF chặn — tính năng chết hoàn toàn

`routers/integrations.js:8` đăng ký `POST /api/integrations/telegram/webhook/:secret`, nhưng `middleware/csrf.js`
áp dụng cho **mọi** method không an toàn. Telegram gửi POST không kèm cookie, không kèm header
`Authorization`/`X-API-Key`, nên `hasExplicitCredential = false` → so sánh token thất bại → 403.

Đã tái hiện được:

```
POST /api/integrations/telegram/webhook/abc
→ 403 {"status":false,"code":403,"message":"Lỗi CSRF, ..."}
```

Hướng sửa: bỏ qua CSRF cho các đường dẫn webhook server-to-server (đã có secret trong URL làm xác thực),
ví dụ trong `csrf.js`:

```js
const CSRF_EXEMPT = [/^\/api\/integrations\/telegram\/webhook\//];
if (CSRF_EXEMPT.some(rx => rx.test(req.path))) return next();
```

Nên kèm test integration cho webhook (hiện `test/unit/telegram.test.js` chỉ test `handleUpdate`, không đi qua HTTP stack).

### 1.2 Rò rỉ `recoveryCodeHashes` của 2FA qua cache user → `GET /api/auth/me`

`services/user.js:16-17` chỉ xoá `settings.f2a.secret` và `settings.f2a.pendingSecret`, **không** xoá
`recoveryCodeHashes`. Trong khi đó `services/auth.js` gọi `userService.set(user)` với document đã
`select("+settings.f2a.recoveryCodeHashes")` (`confirmTwoFactorSetup`, `disableTwoFactor`, `updateProfile`).
Kết quả: bản cache (TTL 5 phút) chứa mảng hash, và `req.user` được trả nguyên vẹn ở `GET /api/auth/me`,
`res.locals.user` (render ra view), payload admin…

Tái hiện:

```
node -e '...user.set({settings:{f2a:{secret:"S",pendingSecret:"P",recoveryCodeHashes:["h1","h2"]}}})'
→ {"f2a":{"active":true,"recoveryCodeHashes":["h1","h2"]}}
```

Mức độ: hash SHA-256 **không salt** của recovery code 12 hex (~2^48) — không vỡ tức thì nhưng tuyệt đối
không được rời khỏi server. Sửa 1 dòng:

```js
delete settings.f2a.recoveryCodeHashes;
```

và thêm unit test khoá hành vi này (`test/unit/two-factor-security.test.js`).

### 1.3 Không commit `package-lock.json` nhưng CI/Docker lại `npm install`

`package-lock.json` không nằm trong git (`git ls-files` = 0 kết quả), `.github/workflows/ci.yml` dùng
`npm install --ignore-scripts` với `cache-dependency-path: package.json`, `Dockerfile` dùng
`npm install --omit=dev`. Nghĩa là mỗi lần build có thể kéo về bộ dependency khác nhau (range `^`) —
build không tái lập được và là bề mặt tấn công supply-chain.

Sửa: commit lockfile, chuyển sang `npm ci` (CI) và `npm ci --omit=dev` (Dockerfile),
`cache-dependency-path: package-lock.json`.

### 1.4 `nodemailer ^7.0.6` — 1 CVE high đang mở

`npm audit` báo nhóm advisory nodemailer ≤9.1.0 (SMTP command injection qua `envelope.size`, CRLF injection
trong transport name / List-* header, bypass `disableFileAccess`…). Ứng dụng cho phép admin cấu hình SMTP và
gửi mail template, nên nên nâng lên `nodemailer@^10` (breaking, cần kiểm thử `services/email.js`).

---

## 2. Nên sửa (Medium)

### 2.1 `GET /api/admin/configs` trả về mọi secret dưới dạng plaintext

`routers/config.js:21-43` trả nguyên `Config.find({})`, tức là `smtp_password`, `telegram_bot_token`,
`tmproxy_api_key`, `pusher_secret`… trong khi `routers/admin.js` (`GET /smtp`) đã cẩn thận redact password.
Không nhất quán, và nếu token admin hoặc log HTTP bị lộ thì toàn bộ credential đi kèm.

Thêm nữa: `PUT /api/admin/configs/:key` cho phép đặt `public: true` trên bất kỳ key nào →
`GET /api/system/config` (không cần đăng nhập) sẽ phát tán secret ra công khai.

Đề xuất: danh sách key "nhạy cảm" (`/(password|secret|token|api_key|private)/i`) → luôn mask khi đọc và
cấm bật `public` cho nhóm này.

### 2.2 `middleware/apiKeyAuth.js` không kiểm tra trạng thái user và là code chết

- `services/auth.js#authenticateApiKey` chỉ trả `userService.getById(...)`, **không** kiểm tra
  `active/status/permissions.login`. Nghĩa là user bị ban/disable vẫn dùng API key bình thường
  (khác hẳn `middleware/auth.js` vốn chặn 403).
- Thực tế middleware này không được mount ở đâu (`grep apiKeyAuth` chỉ thấy trong `middleware/index.js`),
  trong khi `POST /api/auth/api-keys` vẫn phát key cho người dùng → key cấp ra mà không có endpoint nào tiêu thụ.

Quyết định một trong hai: bỏ hẳn (cùng endpoint tạo key), hoặc hoàn thiện + thêm check trạng thái, rate limit
và giới hạn số key/người.

### 2.3 Ghi DB trên **mọi** request đã đăng nhập

`services/auth.js:162-163` — `verifySession()` chạy `session.save()` mỗi request để cập nhật `lastUsedAt`,
cộng thêm `AuthSession.findOne` + `User.exists` + `User.findById` (khi cache miss). Với một trang SSR
kéo nhiều fragment, đây là điểm nghẽn tuyến tính theo traffic và tạo write amplification trên MongoDB.

Đề xuất: chỉ cập nhật khi `lastUsedAt` cũ hơn ~60s, và dùng `updateOne` thay vì `save()`:

```js
if (!session.lastUsedAt || Date.now() - session.lastUsedAt > 60_000) {
  AuthSession.updateOne({ _id: session._id }, { $set: { lastUsedAt: new Date() } }).catch(() => {});
}
```

### 2.4 Static file được phục vụ **trước** security headers và rate limit

`app.js:20-24`: `routers.public(app)` và `express.static(...)` đứng trước `middleware(app)` (trong đó có
`securityHeaders`) và trước `rateLimit`. Hệ quả: toàn bộ asset, `/sw.js`, `/manifest.webmanifest` không có
`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, HSTS, và không bị giới hạn tần suất.
`sw.js` thiếu `nosniff` là đáng chú ý vì nó là service worker phạm vi `/`.

Sửa: đưa `securityHeaders` (và `requestContext`) lên trên cùng, trước `static`.

### 2.5 Rate limit chống brute-force chỉ theo IP, lưu in-memory

`middleware/rateLimit.js` dùng `Map` trong tiến trình:

- Chạy nhiều replica / restart → mất state, giới hạn chia đều cho từng process.
- `/api/auth/login` giới hạn theo IP (30/15 phút) nhưng **không** có khoá theo tài khoản → password spraying
  phân tán IP vẫn qua được; và ngược lại, không có cơ chế tạm khoá account sau N lần sai.
- Khi chạm `MAX_KEYS = 50_000`, mọi client **mới** nhận 429 (fail-closed) → một kẻ tấn công rải IP có thể
  làm nghẽn người dùng thật.

Đề xuất: thêm counter theo `identifier` (email/username) cho login/2FA, và khi triển khai >1 instance thì
chuyển store sang Mongo/Redis.

### 2.6 Không validate kiểu dữ liệu đầu vào cho mật khẩu → 500 thay vì 400

`routers/auth.js:32` và `:246` dùng `password.length` trực tiếp. Với `{"password": 12345678}` hoặc
`{"password": {"length": 10}}`, điều kiện `< 8` là false → đi tiếp → `bcrypt.hash` ném lỗi → 500 +
log `error` + alert. Dự án đã có `services/validation.js#text`, nên dùng nó nhất quán cho tất cả
field body (register/login/reset/change-password) như phần admin router đang làm.

### 2.7 `TOTP_ENCRYPTION_KEY` không được validate lúc khởi động

`services/env.js#validate` kiểm tra `MONGO_URI`, `APP_NAME`, `APP_URL`, `JWT_SECRET` nhưng bỏ qua
`TOTP_ENCRYPTION_KEY`, trong khi `services/secretCrypto.js#key()` yêu cầu đúng 64 hex và ném lỗi **lúc chạy**.
Hệ quả: app boot bình thường rồi 500 khi người dùng đầu tiên bật 2FA. Thêm kiểm tra fail-fast:

```js
if (!/^[a-f0-9]{64}$/i.test(String(process.env.TOTP_ENCRYPTION_KEY || "")))
  errors.push("TOTP_ENCRYPTION_KEY must be exactly 64 hexadecimal characters");
```

---

## 3. Nhỏ / dọn dẹp (Low)

| # | Vấn đề | Vị trí |
|---|--------|--------|
| 3.1 | File zip 16 MB `quangit.v1.2.0.zip` được commit vào repo; cũng không có trong `.dockerignore` → phình repo và image | root |
| 3.2 | Duplicate index cảnh báo khi boot: `expiresAt: { index: true }` + `schema.index({expiresAt:1},{expireAfterSeconds:0})` | `models/AuthToken.js:23,36`, `models/AuthSession.js:29,45` |
| 3.3 | `unique: true` kèm `index: true` là thừa (unique đã tạo index) | `models/AuthToken.js`, `models/AuthSession.js`, `models/User.js` |
| 3.4 | `Dockerfile` chạy bằng root, không `USER node`, không `NODE_ENV=production`, `COPY . .` kéo cả zip/docs/test | `Dockerfile` |
| 3.5 | `.htaccess` (1 byte) và `.user.ini` là tàn dư hosting PHP, không còn ý nghĩa với Node | root |
| 3.6 | `.env.example` đặt `JSON_BODY_LIMIT=1mb` trong khi avatar cho phép 2 MB nhị phân (~2.7 MB base64) → upload hợp lệ bị 413 khó hiểu | `.env.example`, `services/auth.js#updateAvatar` |
| 3.7 | Style code rất không đồng nhất: `routers/config.js` xuống dòng cực thưa vs `routers/notifications.js` viết một dòng dài; `prettier` đã là dependency nhưng không có `.prettierrc`, không có script `format`/lint | toàn repo |
| 3.8 | `require()` giữa thân hàm (`services/auth.js` require `./realtime`, `routers/auth.js` require `../services/email`, `middleware/maintenance.js` require `../services/view`) — né circular dependency bằng cách ẩn nó đi, nên tách module chung | nhiều nơi |
| 3.9 | 15 file `MIGRATION_*.md` + `RELEASE_MANIFEST.json` (145 KB) ở thư mục gốc — nên gom vào `docs/` | root |
| 3.10 | `authenticate()` không dùng bcrypt "dummy compare" khi user không tồn tại → có timing khác biệt cho enumeration | `services/auth.js` |
| 3.11 | So sánh recovery code dùng `findIndex` trên hash (không constant-time) — rủi ro thấp nhưng nên `timingSafeEqual` cho nhất quán với `csrf.js` | `services/auth.js#completeTwoFactorLogin` |
| 3.12 | TOTP đã dùng không bị đánh dấu đã tiêu thụ → có thể replay cùng mã trong khung thời gian hiệu lực | `services/auth.js#completeTwoFactorLogin` |
| 3.13 | `apiKeyAuth` nhận `api_key` từ `req.query` → key rơi vào access log/referrer | `middleware/apiKeyAuth.js` |
| 3.14 | CSRF cookie không được xoay vòng sau khi đăng nhập/đăng xuất | `middleware/csrf.js` |
| 3.15 | Không có `Content-Security-Policy` (chỉ có nosniff/frame-options) trong khi admin có thể chèn custom JS/CSS | `middleware/securityHeaders.js` |

---

## 4. Điểm làm tốt (giữ nguyên)

- `services/cronHttp.js`: chặn SSRF đúng chỗ — validate URL **và** hook `lookup` để kiểm tra IP thật sau DNS
  (chống DNS rebinding), chặn redirect ngầm, giới hạn 64 KB body, blacklist header nguy hiểm.
- `services/push.js#normalizeSubscription`: allow-list endpoint push provider + kiểm tra độ dài khoá p256dh/auth
  và byte đầu `0x04`.
- `services/logger.js#clean`: redact theo tên field, che credential trong URI, cắt CRLF chống log injection.
- `services/backup.js`: `safeBackupId`, checkpoint rollback trước khi restore, bật maintenance sau restore.
- `middleware/requestContext.js`: cố ý không log `originalUrl` để tránh ghi lại reset token.
- `services/setup.js`: dùng unique key `setup_install_lock` làm khoá chống chạy setup song song.
- Hệ thống i18n có test parity key (`check-project.js`) — hiếm dự án làm.

---

## 5. Thứ tự đề xuất xử lý

1. `1.1` webhook CSRF + `1.2` rò rỉ recovery hash (2 patch nhỏ, kèm test).
2. `1.3` lockfile + `npm ci`, `1.4` nâng nodemailer.
3. `2.1` mask secret trong `/api/admin/configs`, `2.2` quyết định số phận API key, `2.7` fail-fast env.
4. `2.3` giảm write mỗi request, `2.4` thứ tự middleware, `2.5` rate limit theo tài khoản.
5. Dọn `3.x` theo đợt (repo hygiene, Dockerfile, prettier config).


---

## 6. Trạng thái xử lý (cập nhật sau khi sửa)

| Mục | Nội dung | Trạng thái |
|-----|----------|-----------|
| 1.1 | Telegram webhook bị CSRF chặn | ✅ Đã sửa — danh sách miễn trừ trong `middleware/csrf.js` + test |
| 1.2 | Rò rỉ `recoveryCodeHashes` | ✅ Đã sửa — `services/user.js` + test |
| 1.3 | Thiếu lockfile, CI/Docker dùng `npm install` | ✅ Đã sửa — commit `package-lock.json`, `npm ci` |
| 1.4 | nodemailer có CVE high | ✅ Đã sửa — nâng lên `^10.0.12`, `npm audit` = 0 lỗ hổng |
| 2.1 | `/api/admin/configs` lộ secret | ✅ Đã sửa — che giá trị + cấm `public` + lọc khỏi config công khai |
| 2.2 | API key bỏ qua trạng thái tài khoản / vòng đời dở dang | ✅ Đã sửa — kiểm tra trạng thái, thêm list & revoke, giới hạn 10 key |
| 2.3 | Ghi DB mỗi request | ✅ Đã sửa — throttle `lastUsedAt` 60 giây |
| 2.4 | File tĩnh thiếu security header | ✅ Đã sửa — đổi thứ tự middleware trong `app.js` |
| 2.5 | Rate limit chỉ theo IP | ⚠️ Đã bổ sung giới hạn theo tài khoản. Việc chuyển store sang Redis/Mongo vẫn cần làm **khi chạy nhiều instance** |
| 2.6 | Không validate kiểu đầu vào | ✅ Đã sửa — mọi field mật khẩu/định danh qua `services/validation` |
| 2.7 | Không validate `TOTP_ENCRYPTION_KEY` | ✅ Đã sửa — fail-fast trong `services/env.js` |
| 3.2 | Duplicate index Mongoose | ✅ Đã sửa |
| 3.3 | `unique` + `index` thừa | ✅ Đã sửa |
| 3.4 | Dockerfile chạy root | ✅ Đã sửa — `USER node`, `NODE_ENV=production`, `.dockerignore` mở rộng |
| 3.7 | Style code không đồng nhất | ⚠️ Đã viết lại các file xấu nhất và thêm chú thích toàn hệ thống; **chưa** thêm `.prettierrc` + script lint |
| 3.13 | API key trong query string | ✅ Đã sửa |
| 3.1 | File zip 16 MB trong repo | ❌ Chưa xử lý — xoá khỏi HEAD không giảm được dung lượng `.git`, cần quyết định riêng (git filter-repo / release asset) |
| 3.5 | `.htaccess`, `.user.ini` thừa | ❌ Chưa xử lý — chờ xác nhận môi trường hosting thực tế |
| 3.6 | `JSON_BODY_LIMIT=1mb` vs avatar 2 MB | ❌ Chưa xử lý — cần quyết định: nâng limit hay hạ giới hạn ảnh |
| 3.9 | 15 file `MIGRATION_*.md` ở thư mục gốc | ❌ Chưa xử lý — chỉ là dọn dẹp cấu trúc |
| 3.10 | Timing enumeration khi đăng nhập | ❌ Chưa xử lý — cần thêm "dummy bcrypt compare" |
| 3.11 | So sánh mã khôi phục không constant-time | ❌ Chưa xử lý |
| 3.12 | Mã TOTP có thể dùng lại trong cửa sổ hiệu lực | ❌ Chưa xử lý — cần lưu mã đã dùng gần nhất |
| 3.14 | CSRF token không xoay sau đăng nhập | ❌ Chưa xử lý |
| 3.15 | Chưa có Content-Security-Policy | ❌ Chưa xử lý — cần khảo sát inline script của theme Metronic trước |

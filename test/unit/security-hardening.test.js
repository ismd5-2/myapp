/**
 * Test khoá lại các lỗi bảo mật đã được sửa trong đợt review.
 * Mỗi test tương ứng với một lỗi cụ thể; nếu ai đó vô tình quay lại hành vi cũ,
 * test sẽ đỏ ngay thay vì để lỗ hổng lặng lẽ trở lại.
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
/** Đọc file và bỏ hết chú thích, để assertion soi đúng phần mã thực thi. */
const readCode = file =>
  read(file)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

process.env.TOTP_ENCRYPTION_KEY =
  process.env.TOTP_ENCRYPTION_KEY || "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

test("createSafeUser strips every 2FA secret, including recovery code hashes", () => {
  const userService = require("../../services/user");
  const safe = userService.createSafeUser({
    _id: "abc",
    name: "Test",
    email: "test@example.com",
    role: "user",
    settings: {
      notification: true,
      f2a: {
        active: true,
        secret: "encrypted-secret",
        pendingSecret: "encrypted-pending",
        recoveryCodeHashes: ["hash-1", "hash-2"]
      }
    }
  });

  assert.equal(safe.settings.f2a.active, true);
  assert.equal(safe.settings.f2a.secret, undefined);
  assert.equal(safe.settings.f2a.pendingSecret, undefined);
  assert.equal(safe.settings.f2a.recoveryCodeHashes, undefined, "recovery hashes must never leave the server");
  assert.doesNotMatch(JSON.stringify(safe), /hash-1|hash-2/);
});

test("machine-to-machine webhooks are exempt from the CSRF check", () => {
  const csrf = require("../../middleware/csrf");
  const exempt = csrf.CSRF_EXEMPT_PATHS;
  assert.ok(Array.isArray(exempt) && exempt.length > 0);
  assert.ok(exempt.some(pattern => pattern.test("/api/integrations/telegram/webhook/some-secret")));
  assert.ok(!exempt.some(pattern => pattern.test("/api/auth/login")));
  assert.ok(!exempt.some(pattern => pattern.test("/api/admin/users")));
});

test("environment validation fails fast on a missing or malformed TOTP key", () => {
  const env = require("../../services/env");
  assert.equal(env.isValidTotpKey(""), false);
  assert.equal(env.isValidTotpKey("replace-with-64-hex-characters"), false);
  assert.equal(env.isValidTotpKey("a".repeat(63)), false);
  assert.equal(env.isValidTotpKey("0123456789abcdef".repeat(4)), true);
});

test("sensitive config keys are masked and can never be published", () => {
  const config = require("../../services/config");

  assert.equal(config.isSensitiveKey("smtp_password"), true);
  assert.equal(config.isSensitiveKey("telegram_bot_token"), true);
  assert.equal(config.isSensitiveKey("tmproxy_api_key"), true);
  assert.equal(config.isSensitiveKey("pusher_secret"), true);
  assert.equal(config.isSensitiveKey("site_title"), false);

  const masked = config.maskConfig({ key: "smtp_password", value: "super-secret", public: false });
  assert.equal(masked.value, "");
  assert.equal(masked.masked, true);
  assert.equal(masked.hasValue, true);

  // Cấu hình không nhạy cảm giữ nguyên giá trị.
  const plain = config.maskConfig({ key: "site_title", value: "My site" });
  assert.equal(plain.value, "My site");
});

test("api keys follow the account status and support the full lifecycle", () => {
  const source = read("services/auth.js");
  // authenticateApiKey phải từ chối tài khoản bị khoá / cấm đăng nhập.
  assert.match(source, /async function authenticateApiKey[\s\S]*accountControl\.assertAccess\(user\)/);
  assert.match(source, /async function listApiKeys/);
  assert.match(source, /async function revokeApiKey/);
  // Lọc theo user chính là lớp chống IDOR khi thu hồi key.
  assert.match(source, /ApiKey\.updateOne\(\s*\{ _id: keyId, user: userId, active: true \}/);

  const router = read("routers/auth.js");
  assert.match(router, /router\.get\("\/api-keys"/);
  assert.match(router, /router\.delete\("\/api-keys\/:id"/);
});

test("api key middleware only accepts headers, never query strings", () => {
  const source = readCode("middleware/apiKeyAuth.js");
  assert.match(source, /X-Tool-Key/);
  assert.match(source, /X-API-Key/);
  assert.doesNotMatch(source, /req\.query/, "API keys in the URL leak into logs and Referer headers");
});

test("security headers and request context run before static files", () => {
  const source = readCode("app.js");
  const headersAt = source.indexOf("app.use(securityHeaders)");
  const staticAt = source.indexOf("express.static");
  assert.ok(headersAt > 0 && staticAt > 0);
  assert.ok(headersAt < staticAt, "static assets must also receive security headers");
});

test("session last-used timestamps are throttled instead of written per request", () => {
  const source = read("services/auth.js");
  assert.match(source, /LAST_USED_REFRESH_MS/);
  assert.doesNotMatch(source, /session\.lastUsedAt = new Date\(\);\s*\n\s*await session\.save\(\)/);
});

test("login is rate limited per account as well as per IP", () => {
  const source = read("routers/auth.js");
  assert.match(source, /scope: "auth-account"/);
  assert.match(source, /router\.post\("\/login", authLimiter, accountLimiter/);
});

test("password fields reject non-string payloads instead of throwing", () => {
  const validation = require("../../services/validation");
  assert.equal(validation.text(12345678, { min: 8, max: 128, trim: false }), null);
  assert.equal(validation.text({ length: 10 }, { min: 8, max: 128, trim: false }), null);
  assert.equal(validation.text("short", { min: 8, max: 128, trim: false }), null);
  assert.equal(validation.text("long-enough-password", { min: 8, max: 128, trim: false }), "long-enough-password");
});

test("builds are reproducible: lockfile is committed and CI/Docker use npm ci", () => {
  assert.ok(fs.existsSync(path.join(root, "package-lock.json")), "package-lock.json must be committed");
  assert.match(read("Dockerfile"), /npm ci --omit=dev/);
  assert.match(read(".github/workflows/ci.yml"), /npm ci/);
});

test("2FA login is rate limited per challenge, not only per IP", () => {
  const source = read("routers/auth.js");
  assert.match(source, /scope: "auth-2fa-challenge"/);
  assert.match(source, /router\.post\("\/login\/2fa", sensitiveLimiter, twoFactorChallengeLimiter/);
});

test("static files never serve dotfiles explicitly", () => {
  assert.match(readCode("app.js"), /express\.static\([\s\S]{0,200}?dotfiles: "ignore"/);
});

test("production defaults to trusting no proxy header unless configured", () => {
  const accountControl = readCode("services/nodeLifecycle.js");
  assert.match(accountControl, /config\.trust_proxy_defaulted_off/);
  assert.match(accountControl, /production\) {\s*[\s\S]*?return false;/);
});

test("password policy is enforced in the service layer for every entry point", () => {
  const policy = require("../../services/passwordPolicy");
  assert.equal(policy.MIN_CHARS >= 10, true);
  const auth = readCode("services/auth.js");
  assert.match(auth, /assertNew\(password, \{/);
  assert.match(auth, /assertNew\(newPassword, \{/);
  assert.match(readCode("services/setup.js"), /assertNew\(password, \{/);
  assert.match(readCode("routers/adminUsers.js"), /passwordPolicy"\)\.MIN_CHARS/);
});

test("session cookie uses the __Host- prefix in production only", () => {
  delete require.cache[require.resolve("../../middleware/token")];
  const token = require("../../middleware/token");
  assert.equal(token.SESSION_COOKIE, "__Host-auth_token");
  assert.equal(token.LEGACY_SESSION_COOKIE, "auth_token");

  // Cookie mới được ưu tiên; cookie legacy vẫn đọc được trong thời gian chuyển đổi.
  assert.deepEqual(token.readSessionCookie({ "__Host-auth_token": "new", auth_token: "old" }), {
    name: "__Host-auth_token",
    value: "new"
  });
  assert.deepEqual(token.readSessionCookie({ auth_token: "old" }), { name: "auth_token", value: "old" });
  assert.equal(token.readSessionCookie({}), null);
  assert.equal(token.getAuthToken({ cookies: { auth_token: "legacy" }, headers: {} }), "legacy");
  assert.equal(
    token.getAuthToken({ cookies: {}, headers: { authorization: "Bearer abc" } }),
    "abc",
    "API clients keep using the Authorization header"
  );

  // Router chỉ dùng tiền tố khi cookie Secure (production); dev HTTP vẫn là tên cũ.
  const source = readCode("routers/auth.js");
  assert.match(source, /return secureCookies\(\) \? SESSION_COOKIE : LEGACY_SESSION_COOKIE;/);
  assert.match(source, /res\.cookie\(sessionCookieName\(\)/);
  assert.doesNotMatch(source, /res\.cookie\("auth_token"/);
});

test("logout clears both the prefixed and the legacy session cookie", () => {
  const source = readCode("routers/auth.js");
  assert.match(source, /for \(const name of \[SESSION_COOKIE, LEGACY_SESSION_COOKIE\]\)/);
  assert.match(source, /res\.clearCookie\(name, \{/);
});

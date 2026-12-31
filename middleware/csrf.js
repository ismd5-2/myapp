/**
 * CSRF protection (double-submit cookie pattern).
 *
 * Cách hoạt động:
 *   1. Mỗi khách truy cập được cấp một cookie ngẫu nhiên `csrf_token` (đọc được bằng JS,
 *      vì frontend cần gửi lại giá trị đó trong header `X-CSRF-Token`).
 *   2. Với mọi request thay đổi dữ liệu (POST/PUT/PATCH/DELETE), giá trị trong cookie phải
 *      khớp với giá trị trong header `X-CSRF-Token` (hoặc field `_csrf` của form).
 *   3. Trình duyệt của site khác tuy gửi kèm được cookie nhưng KHÔNG đọc được nó,
 *      nên không thể tạo ra header khớp -> request giả mạo bị chặn.
 *
 * Hai trường hợp được miễn kiểm tra (xem chi tiết tại chỗ khai báo bên dưới):
 *   - Request dùng credential tường minh (Bearer / API key) thay vì cookie.
 *   - Webhook server-to-server đã tự xác thực bằng secret/slug khó đoán nằm trong URL.
 */
const AppError = require("../services/appError");
const crypto = require("crypto");
const { readSessionCookie } = require("./token");

const COOKIE = "csrf_token";
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Các endpoint được gọi bởi máy chủ bên thứ ba (không phải trình duyệt) nên không có
 * cookie phiên và không thể đính kèm CSRF token. Chúng tự xác thực bằng secret riêng
 * (ví dụ Telegram secret hoặc endpoint tạm `/share/webhook/:slug` do Webhook Tester cấp),
 * vì vậy bắt buộc CSRF ở đây chỉ làm tính năng chết chứ không tăng an toàn.
 */
const CSRF_EXEMPT_PATHS = [
  /^\/api\/integrations\/webhooks\/[a-f0-9]{24}$/,
  /^\/api\/integrations\/facebook\/(?:webhook|bridge)$/,
  /^\/api\/integrations\/(?:zalo|telegram-bot)\/webhook\/[\w-]{24}$/,
  // Exact machine endpoints authenticate exclusively by OAuth credentials.
  // Registration, consent and switch operations remain on the protected Admin API.
  /^\/mcp(?:\/oauth\/(?:token|revoke))?$/,
  /^\/mcp\/(?:zalo|telegram|facebook)\/assets$/,
  /^\/api\/integrations\/github\/webhook\/?$/i,
  /^\/api\/android-automation\/hooks\/[a-f0-9]{24}\/?$/i,
  /^\/share\/telegram-bot\/webhook\/?$/,
  /^\/api\/integrations\/telegram\/webhook\//,
  /^\/share\/webhook\//
];

function makeToken() {
  return crypto.randomBytes(32).toString("hex");
}

function rotateToken(req, res) {
  const token = makeToken();
  res.cookie(COOKIE, token, {
    httpOnly: false,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/"
  });
  req.csrfToken = () => token;
  res.locals.csrfToken = token;
  if (req.cookies) req.cookies[COOKIE] = token;
  return token;
}

/** So sánh chuỗi ở thời gian không đổi để tránh rò rỉ token qua timing attack. */
function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const aa = Buffer.from(a);
  const bb = Buffer.from(b);
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
}

/** Lấy CSRF token do client gửi lên: ưu tiên header (AJAX), fallback field ẩn của form. */
function tokenFromRequest(req) {
  return req.get("x-csrf-token") || req.body?._csrf || null;
}

/** Đường dẫn hiện tại có thuộc nhóm webhook được miễn CSRF hay không. */
function isExempt(req) {
  return CSRF_EXEMPT_PATHS.some(pattern => pattern.test(req.path));
}

function csrf(req, res, next) {
  let cookieToken = req.cookies?.[COOKIE];

  // Chưa có cookie -> phát hành token mới cho phiên duyệt web này.
  if (!cookieToken) {
    cookieToken = makeToken();
    res.cookie(COOKIE, cookieToken, {
      httpOnly: false,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/"
    });
  }

  // View và API đều cần token để nhúng vào HTML / trả cho client.
  req.csrfToken = () => cookieToken;
  res.locals.csrfToken = cookieToken;

  if (SAFE_METHODS.has(req.method)) return next();
  if (isExempt(req)) return next();

  // CSRF chỉ bảo vệ credential được trình duyệt gửi tự động (cookie).
  // Bearer token / API key phải do client chủ động đính kèm nên không bị CSRF.
  const hasExplicitCredential = Boolean(req.get("authorization") || req.get("x-api-key") || req.get("x-tool-key"));
  if (hasExplicitCredential && !readSessionCookie(req.cookies)) return next();

  const requestToken = tokenFromRequest(req);
  if (!safeEqual(cookieToken, requestToken)) {
    return next(new AppError(403, "csrf_error"));
  }

  next();
}

module.exports = csrf;
module.exports.CSRF_EXEMPT_PATHS = CSRF_EXEMPT_PATHS;

module.exports.rotateToken = rotateToken;

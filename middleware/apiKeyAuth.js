/**
 * Xác thực bằng API key (dành cho tích hợp máy-với-máy, không phải trình duyệt).
 *
 * Khác với middleware/auth.js (dựa trên JWT + phiên đăng nhập), middleware này nhận key
 * tĩnh do người dùng tạo tại POST /api/auth/api-keys.
 *
 * Lưu ý bảo mật: chỉ chấp nhận key qua HEADER. Trước đây key còn được đọc từ
 * `req.query.api_key`, khiến secret bị ghi vào access log, lịch sử trình duyệt và
 * header Referer khi trang chuyển hướng.
 */
const authService = require("../services/auth");

module.exports = async (req, res, next) => {
  try {
    const rawKey = req.get("X-Tool-Key") || req.get("X-API-Key") || null;

    if (!rawKey) {
      return res.apiError(401, "api_key.required");
    }

    // authenticateApiKey đã tự loại user bị khoá/ban (xem services/auth.js).
    const result = await authService.authenticateApiKey(rawKey, { details: true });
    const user = result?.user;

    if (!user) {
      return res.apiError(401, "api_key.invalid");
    }

    req.user = user;
    req.apiKeyId = result.id;
    req.apiKeyScopes = result.scopes;
    req.apiKeyRateLimit = result.rateLimit;
    res.locals.user = user;
    return next();
  } catch (error) {
    return next(error);
  }
};

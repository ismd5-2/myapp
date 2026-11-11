/**
 * Xác thực bắt buộc cho API: đọc JWT từ cookie `auth_token` hoặc header Bearer,
 * kiểm tra phiên trong DB còn hiệu lực, nạp user vào req.user.
 * Trả 401 khi token sai/hết hạn, 403 khi tài khoản bị vô hiệu hoá hoặc bị khoá.
 */
const authService = require("../services/auth");
const accountControl = require("../services/accountControl");
const { getAuthToken } = require("./token");

module.exports = async (req, res, next) => {
  const token = getAuthToken(req);

  if (!token) {
    return res.apiError(401, "errors.unauthorized");
  }

  try {
    const verified = await authService.verifyRequest(req, token);
    const user = verified.user;

    req.user = user;
    req.authSessionId = verified.sessionId;
    res.locals.user = user;

    const allowed = new Set([
      "/api/auth/password/change",
      "/api/auth/logout",
      "/api/auth/me",
      "/api/auth/email/verification/send"
    ]);
    const path = String(req.originalUrl || "").split("?")[0];
    accountControl.assertAccess(user, {
      allowPasswordChange: allowed.has(path),
      allowEmailVerification: ["/api/auth/email/verification/send", "/api/auth/logout", "/api/auth/me"].includes(path)
    });

    return next();
  } catch (error) {
    if (error.statusCode === 401 || error.name === "JsonWebTokenError" || error.name === "TokenExpiredError") {
      return res.apiError(401, "errors.invalid_token");
    }
    return next(error);
  }
};

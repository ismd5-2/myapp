/**
 * Xác thực bắt buộc cho API: đọc JWT từ cookie `auth_token` hoặc header Bearer,
 * kiểm tra phiên trong DB còn hiệu lực, nạp user vào req.user.
 * Trả 401 khi token sai/hết hạn, 403 khi tài khoản bị vô hiệu hoá hoặc bị khoá.
 */
const authService = require("../services/auth");
const userService = require("../services/user");
const { getAuthToken } = require("./token");

module.exports = async (req, res, next) => {
  const token = getAuthToken(req);

  if (!token) {
    return res.apiError(401, "errors.unauthorized");
  }

  try {
    const verified = await authService.verifySession(token);
    const user = await userService.getById(verified.userId);

    if (!user) {
      return res.apiError(401, "errors.user_not_found");
    }

    if (
      user.active === false ||
      user.status === "disabled" ||
      user.status === "banned"
    ) {
      return res.apiError(403, "errors.user_disabled");
    }

    req.user = user;
    req.authSessionId = verified.sessionId;
    res.locals.user = user;

    return next();
  } catch (error) {
    if (error.statusCode === 401 || error.name === "JsonWebTokenError" || error.name === "TokenExpiredError") {
      return res.apiError(401, "errors.invalid_token");
    }
    return next(error);
  }
};

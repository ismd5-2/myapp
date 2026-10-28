/**
 * Nhận diện người dùng nếu có đăng nhập, nhưng KHÔNG bắt buộc.
 * Dùng cho trang công khai cần biết trạng thái đăng nhập (hiện menu, avatar...).
 * Token hỏng/hết hạn thì coi như khách và xoá cookie để trình duyệt không gửi lại mãi.
 */
const authService = require("../services/auth");
const { getAuthToken } = require("./token");

module.exports = async (req, res, next) => {
  req.user = null;
  res.locals.user = null;

  const token = getAuthToken(req);
  if (!token) return next();

  try {
    const verified = await authService.verifyRequest(req, token);
    req.user = verified.user;
    req.authSessionId = verified.sessionId;
    res.locals.user = verified.user;
  } catch (error) {
    req.user = null;
    res.locals.user = null;
    const expectedAuthFailure =
      [401, 403, 423].includes(error.statusCode) ||
      error.name === "JsonWebTokenError" ||
      error.name === "TokenExpiredError";
    if (!expectedAuthFailure) return next(error);
    if (req.cookies?.auth_token) {
      res.clearCookie("auth_token", {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax"
      });
    }
  }

  return next();
};

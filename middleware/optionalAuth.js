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
  if (!token) {
    if (req.cookies?.qvps_admin) res.clearCookie("qvps_admin", { path: "/" });
    return next();
  }

  try {
    const verified = await authService.verifyRequest(req, token);
    req.user = verified.user;
    req.authSessionId = verified.sessionId;
    res.locals.user = verified.user;
    const adminRoute = require("../services/adminPermissions").any(verified.user);
    if (adminRoute && req.cookies?.qvps_admin !== "1")
      res.cookie("qvps_admin", "1", {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/"
      });
    if (!adminRoute && req.cookies?.qvps_admin) res.clearCookie("qvps_admin", { path: "/" });
  } catch (error) {
    req.user = null;
    res.locals.user = null;
    if (req.cookies?.qvps_admin) res.clearCookie("qvps_admin", { path: "/" });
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

/**
 * Nhận diện người dùng nếu có đăng nhập, nhưng KHÔNG bắt buộc.
 * Dùng cho trang công khai cần biết trạng thái đăng nhập (hiện menu, avatar...).
 * Token hỏng/hết hạn thì coi như khách và xoá cookie để trình duyệt không gửi lại mãi.
 */
const authService = require("../services/auth");
const { getAuthToken, readSessionCookie } = require("./token");

module.exports = async (req, res, next) => {
  req.user = null;
  res.locals.user = null;

  // An MCP bearer is not a web session. Never inherit or clear an ambient
  // Admin session when an independent OAuth client contacts these endpoints.
  if (
    /^\/mcp(?:\/oauth\/(?:authorize|token|revoke)|\/(?:zalo|telegram|facebook)\/(?:assets|attachments|inbox\/status|events\/wait))?$/.test(
      req.path
    )
  )
    return next();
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
    const path = String(req.originalUrl || "").split("?")[0];
    const verificationPaths = new Set([
      "/auth/verify-email",
      "/verify-email",
      "/change-language",
      "/api/auth/email/verification/send",
      "/api/auth/email/verification/confirm",
      "/api/auth/logout",
      "/api/auth/me",
      "/api/system/csrf-token"
    ]);
    if (
      req.user.emailVerification?.required === true &&
      req.user.emailVerification?.verified !== true &&
      !verificationPaths.has(path)
    ) {
      const redirect = "/auth/verify-email";
      if (path.startsWith("/api/") || req.get("X-Requested-Page") === "ajax")
        return res
          .status(403)
          .json({ status: false, code: 403, message: req.t("auth.email_verification_required"), data: { redirect } });
      return res.redirect(redirect);
    }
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
    const stale = readSessionCookie(req.cookies);
    if (stale) {
      res.clearCookie(stale.name, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" });
    }
  }

  return next();
};

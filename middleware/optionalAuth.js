const authService = require("../services/auth");
const userService = require("../services/user");
const { getAuthToken } = require("./token");

module.exports = async (req, res, next) => {
  req.user = null;
  res.locals.user = null;

  const token = getAuthToken(req);
  if (!token) return next();

  try {
    const verified = await authService.verifySession(token);
    const user = await userService.getById(verified.userId);

    if (
      user &&
      user.active !== false &&
      user.status !== "disabled" &&
      user.status !== "banned"
    ) {
      req.user = user;
      req.authSessionId = verified.sessionId;
      res.locals.user = user;
    }
  } catch (error) {
    req.user = null;
    res.locals.user = null;
    const expectedAuthFailure = error.statusCode === 401 || error.name === "JsonWebTokenError" || error.name === "TokenExpiredError";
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

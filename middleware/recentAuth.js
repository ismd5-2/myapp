const AuthSession = require("../models/AuthSession");
const AppError = require("../services/appError");
module.exports = async (req, res, next) => {
  try {
    if (req.adminAccessVerified) return next();
    const session =
      req.authSessionId &&
      (await AuthSession.findOne({
        _id: req.authSessionId,
        user: req.user._id,
        revokedAt: null,
        expiresAt: { $gt: new Date() }
      })
        .select("createdAt reauthenticatedAt")
        .lean());
    const at = session && new Date(session.reauthenticatedAt || session.createdAt).getTime();
    if (!at || Date.now() - at > 5 * 60 * 1000) throw new AppError(403, "auth.reauthentication_required");
    next();
  } catch (error) {
    next(error);
  }
};

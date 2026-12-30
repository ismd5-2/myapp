const AuthSession = require("../models/AuthSession");
const AppError = require("../services/appError");
const { ACTION_WINDOW_MS, satisfiesAdminReauth } = require("./adminAction");

function isRecent(session, now = Date.now()) {
  // Neither session creation nor device enrollment proves a fresh credential.
  const verified = session?.reauthenticatedAt ?? session?.credentialVerifiedAt;
  if (!verified) return false;
  const age = now - new Date(verified).getTime();
  return age >= 0 && age < ACTION_WINDOW_MS;
}

module.exports = async (req, res, next) => {
  try {
    if (/^\/api\/admin(?:\/|$)/i.test(req.originalUrl || "") && satisfiesAdminReauth(req)) return next();
    const session =
      req.authSessionId &&
      (await AuthSession.findOne({
        _id: req.authSessionId,
        user: req.user._id,
        revokedAt: null,
        expiresAt: { $gt: new Date() }
      })
        .select("credentialVerifiedAt reauthenticatedAt")
        .lean());
    if (!isRecent(session)) throw new AppError(403, "auth.reauthentication_required");
    next();
  } catch (error) {
    next(error);
  }
};
module.exports.isRecent = isRecent;

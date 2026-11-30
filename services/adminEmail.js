const User = require("../models/User");
const AuthToken = require("../models/AuthToken");
const AuthSession = require("../models/AuthSession");
const LoginApproval = require("../models/LoginApproval");
const validation = require("./validation");
const AppError = require("./appError");
const audit = require("./audit");

async function change(req, userId, value) {
  if (req.user?.role !== "admin") throw new AppError(403, "errors.forbidden");
  validation.objectId(String(userId));
  const email = validation.text(value, { min: 3, max: 254 })?.toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AppError(400, "auth.email_invalid");
  const keepSessionId = String(userId) === String(req.user._id) ? req.authSessionId : null;
  let result;
  try {
    result = await audit.transaction(
      req,
      ({ before, user }) => ({
        action: "user.email_change",
        resource: "user",
        target: userId,
        before: { email: before },
        after: { email: user.email, verified: true }
      }),
      async ({ session, afterCommit }) => {
        const user = await User.findOne({ _id: userId, archivedAt: null }).session(session);
        if (!user) throw new AppError(404, "errors.user_not_found");
        const before = user.email;
        user.email = email;
        user.emailVerification.verified = true;
        user.emailVerification.verifiedAt = new Date();
        user.emailVerification.lastSentAt = null;
        await user.save({ session });
        // Links delivered to the previous mailbox must no longer authorize recovery.
        await AuthToken.deleteMany({ user: userId }, { session });
        await LoginApproval.updateMany(
          { user: userId, state: { $in: ["pending", "approved"] } },
          { $set: { state: "rejected" } },
          { session }
        );
        await AuthSession.updateMany(
          { user: userId, revokedAt: null, ...(keepSessionId ? { _id: { $ne: keepSessionId } } : {}) },
          { $set: { revokedAt: new Date() } },
          { session }
        );
        afterCommit(async () => {
          await require("./accountControl").revokeSessions(userId, keepSessionId);
          await require("./userActivity").recordRequest(userId, "email_changed", req, {}, "admin");
        });
        return { before, user };
      }
    );
  } catch (error) {
    if (error.code === 11000) throw new AppError(409, "auth.email_exists");
    throw error;
  }
  return require("./auth").publicUser(result.user);
}

module.exports = { change };

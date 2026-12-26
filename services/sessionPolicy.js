const withOptionalTransaction = require("./optionalTransaction");
const config = require("./config");
const User = require("../models/User");
const AuthSession = require("../models/AuthSession");

function singleSession() {
  return config.get("single_login_session", true) !== false;
}
async function revokeOthers(user, keep, session, displaced) {
  if (!session && !displaced) return [];
  const filter = { user, revokedAt: null, _id: session ? { $ne: keep } : displaced };
  const old = await AuthSession.find(filter).select("_id").session(session).lean();
  if (old.length)
    await AuthSession.updateMany(
      { user, _id: { $in: old.map(s => s._id) }, revokedAt: null },
      { $set: { revokedAt: new Date() } },
      { session }
    );
  return old;
}

// Re-read the pointer on each transaction retry. Never resurrect an older login
// when the previously exclusive session has already signed out.
async function enforce(existingSingle = false) {
  const users = User.find({}).select("_id").cursor();
  for await (const { _id } of users) {
    const revoked = await withOptionalTransaction(User.db, async session => {
      const user = await User.findById(_id).select("+activeSessionId").session(session).lean();
      if (!user) return [];
      const candidates = await AuthSession.find({ user: _id, revokedAt: null })
        .sort({ createdAt: -1, _id: -1 })
        .select("_id expiresAt")
        .session(session)
        .lean();
      if (!candidates.length) return [];
      const now = new Date();
      const live = candidates.filter(item => item.expiresAt > now);
      const current = live.find(item => item._id.equals(user.activeSessionId));
      const keep = current || (existingSingle && user.activeSessionId ? null : live[0]);
      const pointer = keep?._id || user.activeSessionId || null;
      const result = await User.updateOne(
        { _id, activeSessionId: user.activeSessionId || null },
        { $set: { activeSessionId: pointer } },
        { session }
      );
      if (!result.matchedCount) return [];
      const old = candidates.filter(item => !item._id.equals(pointer));
      if (old.length)
        await AuthSession.updateMany(
          { user: _id, _id: { $in: old.map(s => s._id) }, revokedAt: null },
          { $set: { revokedAt: new Date() } },
          { session }
        );
      return old;
    });
    for (const old of revoked) require("./realtime").invalidateSession(String(_id), String(old._id));
  }
}
module.exports = { singleSession, enforce, revokeOthers };

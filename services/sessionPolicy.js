const config = require("./config");
const User = require("../models/User");
const AuthSession = require("../models/AuthSession");

function singleSession() {
  return config.get("single_login_session", true) !== false;
}
// Chạy lúc chuyển chế độ: thu hồi bền vững để phiên đã bị thay thế không sống lại.
async function enforce(existingSingle = false) {
  const users = User.find({}).select("_id +activeSessionId").cursor();
  for await (const user of users) {
    const latest = await AuthSession.findOne({
      user: user._id,
      revokedAt: null,
      expiresAt: { $gt: new Date() },
      ...(existingSingle && user.activeSessionId ? { _id: user.activeSessionId } : {})
    })
      .sort({ _id: -1 })
      .select("_id");
    if (!latest) {
      if (!user.activeSessionId) continue;
      const old = await AuthSession.find({ user: user._id, _id: { $lt: user.activeSessionId }, revokedAt: null })
        .select("_id")
        .lean();
      await AuthSession.updateMany(
        { user: user._id, _id: { $in: old.map(s => s._id) }, revokedAt: null },
        { $set: { revokedAt: new Date() } }
      );
      for (const session of old) require("./realtime").invalidateSession(String(user._id), String(session._id));
      continue;
    }
    // Không ghi đè con trỏ của một lần đăng nhập vừa hoàn tất song song.
    await User.updateOne(
      { _id: user._id, activeSessionId: user.activeSessionId || null },
      { $set: { activeSessionId: latest._id } }
    );
    const old = await AuthSession.find({ user: user._id, _id: { $lt: latest._id }, revokedAt: null })
      .select("_id")
      .lean();
    await AuthSession.updateMany(
      { user: user._id, _id: { $lt: latest._id }, revokedAt: null },
      { $set: { revokedAt: new Date() } }
    );
    for (const session of old) require("./realtime").invalidateSession(String(user._id), String(session._id));
  }
}
module.exports = { singleSession, enforce };

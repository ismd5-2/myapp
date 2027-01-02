const siteTime = require("./siteTime");
const crypto = require("crypto");
const bcrypt = require("bcrypt");
const deviceInfo = require("./deviceInfo");
const User = require("../models/User");
const AuthSession = require("../models/AuthSession");
const LoginApproval = require("../models/LoginApproval");
const Passkey = require("../models/Passkey");
const AppError = require("./appError");
const email = require("./email");
const emailTemplates = require("./emailTemplates");
const logger = require("./logger");
const userService = require("./user");
const sessionPolicy = require("./sessionPolicy");
const accountControl = require("./accountControl");
const approvalInfo = require("./loginApprovalInfo");

const hash = value => crypto.createHash("sha256").update(String(value)).digest("hex");
const metadata = req => ({
  ip: String(req.ip || "").slice(0, 160),
  userAgent: String(req.get("user-agent") || "").slice(0, 1000)
});
// Preserve the exact user-agent for approval checks. Display metadata may change independently.
const deviceDetails = item => ({
  ip: item.ip,
  userAgent: item.userAgent,
  deviceLabel: deviceInfo.describe(item.userAgent, item.deviceHints).label
});
const credentialHash = user =>
  hash([user.passwordHash, user.settings?.f2a?.active, user.settings?.f2a?.secret || ""].join(":"));
function canLogin(user) {
  return (
    user &&
    user.active !== false &&
    user.status !== "disabled" &&
    user.status !== "banned" &&
    user.permissions?.login !== false &&
    !accountControl.isLocked(user)
  );
}
function smtpReady() {
  const settings = email.smtpSettings();
  return Boolean(settings.host && settings.from);
}
async function notify(userId, title, message, data = {}) {
  await require("./notification").create({
    userId,
    type: "warning",
    category: "security",
    title,
    message,
    data: { url: "/profile?tab=security#login-security", ...data },
    // Security mail already uses dedicated templates below; avoid duplicate generic email.
    skipEmail: true
  });
}
async function watchApproval(challenge, req) {
  if (typeof challenge !== "string" || !/^[a-f0-9]{64}$/.test(challenge))
    throw new AppError(401, "login_security.invalid");
  const item = await LoginApproval.findOne({ challengeHash: hash(challenge), ...metadata(req) })
    .select("_id state expiresAt")
    .lean();
  if (!item) throw new AppError(401, "login_security.invalid");
  return {
    id: String(item._id),
    state: item.expiresAt <= new Date() ? "expired" : item.state,
    expiresAt: item.expiresAt
  };
}
async function rejectPending(userId) {
  const items = await LoginApproval.find({ user: userId, state: { $in: ["pending", "approved"] } })
    .select("_id")
    .lean();
  await LoginApproval.updateMany(
    { user: userId, _id: { $in: items.map(item => item._id) }, state: { $in: ["pending", "approved"] } },
    { $set: { state: "rejected" } }
  );
  for (const item of items) require("./realtime").approvalState(item._id, "rejected");
}
async function begin(user, req, { passkeyId = null, browserHash = undefined, credentialVerified = true } = {}) {
  // Đọc mới: thiết lập bảo mật có thể đã đổi trong bước nhập mật khẩu/2FA.
  const fresh = await User.findById(user._id).select("+passwordHash +settings.f2a.secret");
  if (!canLogin(fresh)) throw new AppError(403, "auth.login_disabled");
  if (Boolean(fresh.settings?.f2a?.active) !== Boolean(user.settings?.f2a?.active))
    throw new AppError(401, "login_security.invalid");
  if (passkeyId && !(await Passkey.exists({ _id: passkeyId, user: user._id })))
    throw new AppError(401, "passkey.invalid");
  if (!fresh.settings?.loginApproval) return null;
  if (!smtpReady()) throw new AppError(503, "login_security.smtp_required");
  await rejectPending(user._id);
  const challenge = crypto.randomBytes(32).toString("hex");
  const code = String(crypto.randomInt(100000, 1000000));
  const info = metadata(req);
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
  const item = await LoginApproval.create({
    user: user._id,
    challengeHash: hash(challenge),
    codeHash: hash(code),
    credentialHash: credentialHash(fresh),
    passkey: passkeyId,
    credentialVerified,
    browserHash,
    ...info,
    deviceHints: req.deviceHints,
    expiresAt
  });
  try {
    await emailTemplates.send("login_approval", fresh.email, {
      name: fresh.name || fresh.username || "",
      code,
      expiryMinutes: 10,
      ip: info.ip,
      userAgent: deviceInfo.describe(info.userAgent, req.deviceHints).label,
      time: siteTime.formatDateTime(Date.now()),
      link: siteLink("/login-approvals/" + item._id)
    });
  } catch (error) {
    await LoginApproval.deleteOne({ _id: item._id });
    throw error;
  }
  await notify(user._id, "Yêu cầu phê duyệt đăng nhập", "Bạn có một yêu cầu đăng nhập cần được phê duyệt", {
    approvalId: String(item._id),
    approvalState: "pending",
    expiresAt: item.expiresAt,
    url: "/login-approvals/" + item._id
  }).catch(error => logger.warn("auth.approval_notification_failed", { error }));
  return { requiresLoginApproval: true, challenge, expiresAt };
}
async function finish(challenge, code, req) {
  if (typeof challenge !== "string" || !/^[a-f0-9]{64}$/.test(challenge))
    throw new AppError(401, "login_security.invalid");
  const info = metadata(req);
  const filter = { challengeHash: hash(challenge), ...info, expiresAt: { $gt: new Date() } };
  let item = await LoginApproval.findOne(filter).select("+codeHash +credentialHash +browserHash");
  if (!item || ["rejected", "consumed"].includes(item.state)) throw new AppError(401, "login_security.invalid");
  if (item.browserHash && item.browserHash !== hash(req.cookies?.csrf_token || ""))
    throw new AppError(401, "passkey.invalid");
  if (item.state === "pending" && code) {
    if (typeof code !== "string" || !/^\d{6}$/.test(code)) throw new AppError(400, "login_security.code_invalid");
    // Atomic quota: không thể vượt 5 lần thử bằng request song song.
    const attempt = await LoginApproval.findOneAndUpdate(
      {
        ...filter,
        state: "pending",
        attempts: { $lt: 5 }
      },
      { $inc: { attempts: 1 } },
      { returnDocument: "after" }
    ).select("+codeHash");
    if (!attempt) throw new AppError(401, "login_security.invalid");
    if (hash(code) !== attempt.codeHash) {
      await LoginApproval.updateOne(
        { _id: item._id, attempts: { $gte: 5 }, state: "pending" },
        { $set: { state: "rejected" } }
      );
      throw new AppError(400, "login_security.code_invalid");
    }
    await LoginApproval.updateOne({ _id: item._id, state: "pending" }, { $set: { state: "approved" } });
  } else if (item.state === "pending") {
    return { requiresLoginApproval: true, expiresAt: item.expiresAt };
  }
  const user = await User.findById(item.user).select("+passwordHash +settings.f2a.secret");
  if (!canLogin(user) || credentialHash(user) !== item.credentialHash)
    throw new AppError(401, "login_security.invalid");
  if (item.passkey && !(await Passkey.exists({ _id: item.passkey, user: item.user })))
    throw new AppError(401, "passkey.invalid");
  // Chỉ một request được quyền cấp phiên; mã cũ không thể phát hành thêm JWT.
  item = await LoginApproval.findOneAndUpdate(
    { ...filter, state: "approved" },
    { $set: { state: "consumed" } },
    { returnDocument: "after" }
  );
  if (!item) throw new AppError(401, "login_security.invalid");
  return { user, passkeyId: item.passkey, credentialVerified: item.credentialVerified };
}
async function decide(userId, id, approve) {
  const item = await LoginApproval.findOneAndUpdate(
    {
      _id: id,
      user: userId,
      state: "pending",
      expiresAt: { $gt: new Date() }
    },
    { $set: { state: approve ? "approved" : "rejected" } },
    { returnDocument: "after" }
  );
  if (!item) throw new AppError(409, "login_security.invalid");
  require("./realtime").approvalState(item._id, item.state);
  await require("../models/Notification")
    .updateMany({ user: userId, "data.approvalId": String(item._id) }, { $set: { readAt: new Date() } })
    .catch(error => logger.warn("auth.approval_notification_update_failed", { error }));
  const realtime = require("./realtime");
  await realtime
    .emit(realtime.userChannel(userId), "notifications:refresh", {})
    .catch(error => logger.warn("auth.approval_refresh_failed", { error }));
  return { state: item.state, ...deviceDetails(item) };
}
async function approvalDetails(userId, id) {
  require("./validation").objectId(id);
  const item = await LoginApproval.findOne({ _id: id, user: userId })
    .select("_id ip userAgent deviceHints state createdAt expiresAt")
    .lean();
  if (!item) throw new AppError(404, "notifications.not_found");
  if (item.expiresAt <= new Date() && item.state === "pending") item.state = "expired";
  return { ...item, device: deviceInfo.describe(item.userAgent, item.deviceHints).label };
}
async function approvalLocation(userId, id, lang) {
  const item = await approvalDetails(userId, id);
  return { location: await approvalInfo.location(item.ip, lang) };
}
async function settings(userId, input) {
  if (
    typeof input?.loginAlerts !== "boolean" ||
    typeof input?.loginApproval !== "boolean" ||
    typeof input?.currentPassword !== "string" ||
    input.currentPassword.length > 128
  )
    throw new AppError(400, "errors.validation");
  const user = await User.findById(userId).select("+passwordHash");
  if (!user || !(await bcrypt.compare(input.currentPassword, user.passwordHash)))
    throw new AppError(400, "auth.current_password_invalid");
  if (input.loginApproval && !smtpReady()) throw new AppError(503, "login_security.smtp_required");
  await User.updateOne(
    { _id: userId },
    {
      $set: {
        "settings.loginAlerts": input.loginAlerts,
        "settings.loginApproval": input.loginApproval
      }
    }
  );
  // Không giữ yêu cầu đang chờ khi chính sách phê duyệt thay đổi.
  await rejectPending(userId);
  userService.remove(userId);
  return { loginAlerts: input.loginAlerts, loginApproval: input.loginApproval };
}
async function overview(userId, sessionId) {
  const user = await User.findById(userId).select("+loginHistory +activeSessionId");
  const history = (user.loginHistory || []).slice().reverse();
  const ids = history.map(item => item.sessionId);
  const sessions = await AuthSession.find({ user: userId, _id: { $in: ids } })
    .select("_id revokedAt expiresAt")
    .lean();
  let items = history.map(item => {
    const session = sessions.find(s => String(s._id) === String(item.sessionId));
    return {
      id: String(item.sessionId),
      ...deviceDetails(item),
      createdAt: item.createdAt,
      current: Boolean(
        session && !session.revokedAt && session.expiresAt > new Date() && String(item.sessionId) === String(sessionId)
      ),
      active: Boolean(
        session &&
        !session.revokedAt &&
        session.expiresAt > new Date() &&
        (!sessionPolicy.singleSession() || String(item.sessionId) === String(user.activeSessionId))
      )
    };
  });
  // Ghép phiên cũ vào lịch sử khi mới nâng cấp; bản ghi mới vẫn tồn tại sau TTL.
  const old = await AuthSession.find({ user: userId }).sort({ createdAt: -1 }).limit(5).lean();
  for (const session of old) {
    if (items.some(item => item.id === String(session._id))) continue;
    const active =
      !session.revokedAt &&
      session.expiresAt > new Date() &&
      (!sessionPolicy.singleSession() ||
        String(session._id) === String(user.activeSessionId) ||
        (!user.activeSessionId && String(session._id) === String(sessionId)));
    items.push({
      id: String(session._id),
      ...deviceDetails(session),
      createdAt: session.createdAt,
      current: active && String(session._id) === String(sessionId),
      active
    });
  }
  items = items.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 5);
  const pending = await LoginApproval.find({ user: userId, state: "pending", expiresAt: { $gt: new Date() } })
    .sort({ createdAt: -1 })
    .select("_id ip userAgent deviceHints createdAt expiresAt")
    .lean();
  const activeQuery = { user: userId, revokedAt: null, expiresAt: { $gt: new Date() } };
  if (sessionPolicy.singleSession() && user.activeSessionId) activeQuery._id = user.activeSessionId;
  const sessionsActive = await AuthSession.find(activeQuery)
    .sort({ createdAt: -1 })
    .select("_id ip userAgent deviceHints createdAt lastUsedAt expiresAt")
    .lean();
  return {
    singleLoginSession: sessionPolicy.singleSession(),
    sessions: sessionsActive.map(s => ({
      id: String(s._id),
      ...deviceDetails(s),
      createdAt: s.createdAt,
      lastUsedAt: s.lastUsedAt,
      expiresAt: s.expiresAt,
      current: String(s._id) === String(sessionId)
    })),
    loginAlerts: user.settings?.loginAlerts !== false,
    loginApproval: user.settings?.loginApproval === true,
    smtpReady: smtpReady(),
    items,
    pending: pending.map(item => ({ ...item, ...deviceDetails(item) }))
  };
}
async function revokeDeviceSession(userId, id) {
  const session = await AuthSession.findOneAndUpdate(
    {
      _id: id,
      user: userId,
      revokedAt: null,
      expiresAt: { $gt: new Date() }
    },
    { $set: { revokedAt: new Date() } },
    { returnDocument: "after" }
  );
  if (!session) throw new AppError(404, "login_security.session_not_found");
  const realtime = require("./realtime");
  try {
    if (session.adminDevice) {
      await require("../models/AdminTrustedDevice").updateOne(
        { _id: session.adminDevice, user: userId },
        { $set: { revokedAt: session.revokedAt } }
      );
      realtime.invalidateAdminAccess(String(userId));
    }
  } finally {
    realtime.invalidateSession(String(userId), String(session._id));
    realtime.emitLocalUser(String(userId), "auth:sessions-changed", {});
  }
  return { id: String(session._id), ...deviceDetails(session) };
}
function siteLink(path) {
  const base = String(process.env.APP_URL || globalThis.configs?.site_url || "").replace(/\/$/, "");
  return base + path;
}
async function loginAlert(user, req) {
  if (user.settings?.loginAlerts === false) return;
  const { ip, userAgent } = metadata(req);
  const deviceLabel = deviceInfo.describe(userAgent, req.deviceHints).label;
  const time = siteTime.formatDateTime(Date.now());
  const message = deviceLabel + "\nIP: " + ip + "\n" + time + "\nNếu không phải bạn, hãy đổi mật khẩu tại Bảo mật.";
  await notify(user._id, "Đăng nhập mới vào tài khoản", message);
  if (smtpReady())
    await emailTemplates.send("login_alert", user.email, {
      name: user.name || user.username || "",
      ip,
      userAgent: deviceLabel,
      time,
      link: siteLink("/profile?tab=security#login-security")
    });
}
module.exports = {
  begin,
  finish,
  decide,
  settings,
  overview,
  loginAlert,
  metadata,
  revokeDeviceSession,
  approvalDetails,
  approvalLocation,
  watchApproval
};

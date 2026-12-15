/**
 * Điều khiển truy cập tài khoản nâng cao cho Admin.
 * Tách riêng khỏi auth để mọi thao tác khóa / thu hồi phiên dùng chung một nơi.
 */
const User = require("../models/User");
const AuthSession = require("../models/AuthSession");
const AppError = require("./appError");
const userService = require("./user");

function isLocked(user, now = new Date()) {
  const until = user?.accountControl?.lockedUntil;
  return Boolean(until && new Date(until).getTime() > now.getTime());
}

// Dùng cùng chính sách cho HTTP, API key và Socket.IO.
function assertAccess(user, { allowPasswordChange = false, allowEmailVerification = false } = {}) {
  if (!user) throw new AppError(401, "errors.user_not_found");
  if (isLocked(user)) {
    throw new AppError(423, "auth.account_temporarily_locked", {
      until: new Date(user.accountControl.lockedUntil).toISOString()
    });
  }
  if (
    user.archivedAt ||
    user.active === false ||
    ["disabled", "banned"].includes(user.status) ||
    user.permissions?.login === false
  ) {
    throw new AppError(403, "auth.login_disabled");
  }
  if (
    !allowEmailVerification &&
    user.emailVerification?.required === true &&
    user.emailVerification?.verified !== true
  ) {
    throw new AppError(403, "auth.email_verification_required");
  }
  if (!allowPasswordChange && user.accountControl?.forcePasswordChange === true) {
    throw new AppError(403, "auth.password_change_required");
  }
}

function assertManage(actor, target) {
  if (!require("./adminPermissions").can(actor, "users.write") || (target?.role === "admin" && actor.role !== "admin"))
    throw new AppError(403, "errors.forbidden");
}

function state(user, now = new Date()) {
  const control = user?.accountControl || {};
  return {
    locked: isLocked(user, now),
    lockedUntil: control.lockedUntil || null,
    lockReason: control.lockReason || "",
    lockedAt: control.lockedAt || null,
    lockedBy: control.lockedBy || null,
    forcePasswordChange: control.forcePasswordChange === true,
    forcePasswordChangeSetAt: control.forcePasswordChangeSetAt || null
  };
}

async function revokeSessions(userId, keepSessionId = null) {
  await require("./adminDeviceTrust").revokeAll(userId);
  const now = new Date();
  const filter = {
    user: userId,
    revokedAt: null,
    ...(keepSessionId ? { _id: { $ne: keepSessionId } } : {})
  };
  const result = await AuthSession.updateMany(filter, { $set: { revokedAt: now } });

  if (!keepSessionId) {
    await User.updateOne({ _id: userId }, { $set: { activeSessionId: null } });
  }

  userService.remove(String(userId));
  const realtime = require("./realtime");
  realtime.invalidateUserSessions(String(userId), keepSessionId ? String(keepSessionId) : null);
  if (result.modifiedCount) realtime.emitLocalUser(String(userId), "auth:sessions-changed", {});
  return { revoked: result.modifiedCount || 0 };
}

async function update(userId, input, actorId = null) {
  const user = await User.findById(userId);
  if (!user) throw new AppError(404, "errors.user_not_found");

  const set = {};
  let shouldRevoke = false;

  if (Object.hasOwn(input, "lockedUntil")) {
    if (input.lockedUntil === null) {
      set["accountControl.lockedUntil"] = null;
      set["accountControl.lockReason"] = "";
      set["accountControl.lockedAt"] = null;
      set["accountControl.lockedBy"] = null;
    } else {
      const until = input.lockedUntil instanceof Date ? input.lockedUntil : new Date(input.lockedUntil);
      const maxUntil = Date.now() + 365 * 24 * 60 * 60 * 1000;
      if (!Number.isFinite(until.getTime()) || until.getTime() <= Date.now() || until.getTime() > maxUntil) {
        throw new AppError(400, "admin.account_lock_until_invalid");
      }
      const reason = String(input.lockReason || "").trim();
      if (!reason || reason.length > 500) throw new AppError(400, "admin.account_lock_reason_required");
      set["accountControl.lockedUntil"] = until;
      set["accountControl.lockReason"] = reason;
      set["accountControl.lockedAt"] = new Date();
      set["accountControl.lockedBy"] = actorId || null;
      shouldRevoke = true;
    }
  }

  if (Object.hasOwn(input, "forcePasswordChange")) {
    if (typeof input.forcePasswordChange !== "boolean") throw new AppError(400, "errors.validation");
    set["accountControl.forcePasswordChange"] = input.forcePasswordChange;
    set["accountControl.forcePasswordChangeSetAt"] = input.forcePasswordChange ? new Date() : null;
  }

  if (!Object.keys(set).length) throw new AppError(400, "errors.validation");

  const updated = await User.findByIdAndUpdate(userId, { $set: set }, { returnDocument: "after" });
  userService.remove(String(userId));
  if (shouldRevoke) await revokeSessions(userId);
  else if (input.forcePasswordChange === true) require("./realtime").invalidateUserSessions(String(userId));
  return state(updated);
}

async function clearExpired(userId) {
  await User.updateOne(
    {
      _id: userId,
      "accountControl.lockedUntil": { $ne: null, $lte: new Date() }
    },
    {
      $set: {
        "accountControl.lockedUntil": null,
        "accountControl.lockReason": "",
        "accountControl.lockedAt": null,
        "accountControl.lockedBy": null
      }
    }
  );
  userService.remove(String(userId));
}

module.exports = {
  isLocked,
  assertAccess,
  assertManage,
  state,
  update,
  revokeSessions,
  clearExpired
};

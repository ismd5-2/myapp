"use strict";
const crypto = require("crypto");
const AuthSession = require("../models/AuthSession");
const Device = require("../models/AdminTrustedDevice");
const permissions = require("./adminPermissions");
const AppError = require("./appError");

const TTL = 90 * 86400000;
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const cookieName = user => "admin_device_" + String(user._id);
const active = () => ({ revokedAt: null, expiresAt: { $gt: new Date() } });
const cookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "strict",
  path: "/"
});

function assertAdmin(req) {
  if (!permissions.any(req.user) || !req.authSessionId) throw new AppError(403, "errors.forbidden");
}

async function sessionFor(req) {
  return AuthSession.findOne({ _id: req.authSessionId, user: req.user._id, ...active() }).lean();
}

async function bind(req, device, session, verifiedAt = null) {
  // Only an explicit password/passkey check can renew credential freshness.
  // Rebinding an existing cookie must leave the credential timestamps alone.
  const update = { adminDevice: device._id, adminActionAt: null, adminReauthRequired: true };
  if (verifiedAt) update.reauthenticatedAt = verifiedAt;
  const result = await AuthSession.updateOne(
    {
      _id: session._id,
      user: req.user._id,
      ...active(),
      $or: [{ adminDevice: session.adminDevice || null }, { adminDevice: device._id }],
      adminTrustVersion: session.adminTrustVersion === undefined ? { $exists: false } : session.adminTrustVersion
    },
    { $set: update }
  );
  return result.matchedCount === 1;
}

async function trust(req, res, expectedVersion = null, verifiedAt = null) {
  assertAdmin(req);
  const session = await sessionFor(req);
  if (!session) throw new AppError(401, "errors.invalid_token");
  if (expectedVersion !== null && (session.adminTrustVersion || 0) !== expectedVersion) return false;
  const proof = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + TTL);
  const device = await Device.create({
    user: req.user._id,
    tokenHash: hash(proof),
    verificationVersion: 1,
    expiresAt,
    userAgent: String(req.get?.("user-agent") || "").slice(0, 1000),
    ip: String(req.ip || "").slice(0, 160)
  });
  if (!(await bind(req, device, session, verifiedAt))) {
    const current = await sessionFor(req);
    const accepted =
      current &&
      (current.adminTrustVersion || 0) === (session.adminTrustVersion || 0) &&
      (await authorize(
        { user: req.user, authSessionId: req.authSessionId, cookies: { [cookieName(req.user)]: proof } },
        res
      ));
    if (!accepted) {
      await Device.deleteOne({ _id: device._id });
      return false;
    }
  }
  res?.cookie(cookieName(req.user), proof, { ...cookieOptions(), expires: expiresAt });
  req.adminAccessVerified = true;
  req.adminDeviceEnrolled = true;
  return true;
}

async function authorize(req, res) {
  if (req.adminAccessVerified) return true;
  if (!permissions.any(req.user) || !req.authSessionId) return false;
  const session = await sessionFor(req);
  if (!session) return false;
  let device =
    session.adminDevice &&
    (await Device.findOne({ _id: session.adminDevice, user: req.user._id, verificationVersion: 1, ...active() })
      .select("+tokenHash")
      .lean());
  const proof = req.cookies?.[cookieName(req.user)];
  if (device && !(typeof proof === "string" && /^[a-f0-9]{64}$/.test(proof) && hash(proof) === device.tokenHash))
    device = null;
  let fromCookie = false;
  if (!device && typeof proof === "string" && /^[a-f0-9]{64}$/.test(proof)) {
    device = await Device.findOne({
      user: req.user._id,
      tokenHash: hash(proof),
      verificationVersion: 1,
      ...active()
    }).lean();
    if (device) {
      fromCookie = true;
      if (!(await bind(req, device, session))) return false;
    }
  }
  if (device) {
    // Active use renews trust once per day; IP/UA changes do not invalidate mobile devices.
    if (res && (Date.now() - new Date(device.lastUsedAt).getTime() > 86400000 || fromCookie)) {
      const expiresAt = new Date(Date.now() + TTL);
      const result = await Device.updateOne(
        { _id: device._id, ...active() },
        { $set: { lastUsedAt: new Date(), expiresAt } }
      );
      if (!result.matchedCount) return false;
      if (typeof proof === "string" && /^[a-f0-9]{64}$/.test(proof) && (fromCookie || hash(proof) === device.tokenHash))
        res?.cookie(cookieName(req.user), proof, { ...cookieOptions(), expires: expiresAt });
    }
    // A cookie rebind never transfers approval from another browser.
    req.adminActionContext = {
      device: device._id,
      version: session.adminTrustVersion,
      at: fromCookie ? null : session.adminActionAt,
      reauthRequired: fromCookie || session.adminReauthRequired !== false,
      credentialRecent: require("../middleware/recentAuth").isRecent(session)
    };
    req.adminAccessVerified = true;
    return true;
  }
  // Only explicit Admin password/Passkey verification may enroll an unfamiliar browser.
  return false;
}

async function revokeAll(userId) {
  await Device.updateMany({ user: userId, revokedAt: null }, { $set: { revokedAt: new Date() } });
  // Retained sessions must verify again too, including the session changing a password.
  await AuthSession.updateMany(
    { user: userId },
    {
      $set: { credentialVerifiedAt: null, reauthenticatedAt: null, adminActionAt: null, adminReauthRequired: true },
      $inc: { adminTrustVersion: 1 }
    }
  );
  require("./realtime").invalidateAdminAccess(String(userId));
}

async function forget(req, res) {
  assertAdmin(req);
  await revokeAll(req.user._id);
  res.clearCookie(cookieName(req.user), cookieOptions());
}

function socketRequest(user, authSessionId, socket) {
  const name = cookieName(user);
  const part = String(socket.handshake?.headers?.cookie || "")
    .split(";")
    .map(value => value.trim())
    .find(value => value.startsWith(name + "="));
  return { user, authSessionId, cookies: { [name]: part?.slice(name.length + 1) } };
}

async function verificationVersion(req) {
  const session = await sessionFor(req);
  if (!session) throw new AppError(401, "errors.invalid_token");
  return session.adminTrustVersion || 0;
}

module.exports = { authorize, trust, revokeAll, forget, cookieName, socketRequest, verificationVersion };

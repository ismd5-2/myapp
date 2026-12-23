const crypto = require("crypto");
const webauthn = require("@simplewebauthn/server");
const User = require("../models/User");
const Passkey = require("../models/Passkey");
const PasskeyChallenge = require("../models/PasskeyChallenge");
const AuthSession = require("../models/AuthSession");
const AuthToken = require("../models/AuthToken");
const LoginApproval = require("../models/LoginApproval");
const auth = require("./auth");
const accountControl = require("./accountControl");
const realtime = require("./realtime");
const validation = require("./validation");
const AppError = require("./appError");

const TTL_MS = 5 * 60 * 1000;
const MAX_PASSKEYS = 10;
const ALGORITHMS = [-7, -257, -8];
const TRANSPORTS = new Set(["usb", "nfc", "ble", "internal", "hybrid", "cable", "smart-card"]);
const hash = value => crypto.createHash("sha256").update(String(value)).digest("hex");
const authState = user =>
  hash([user.passwordHash, user.settings?.f2a?.active, user.settings?.f2a?.secret || ""].join(":"));
const invalid = () => new AppError(401, "passkey.invalid");

function relyingParty(req) {
  try {
    const url = new URL(process.env.APP_URL || globalThis.configs?.site_url || "");
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if ((url.protocol !== "https:" && !(local && url.protocol === "http:")) || url.username || url.password)
      throw new Error("Invalid origin");
    return {
      origin: require("./nativePasskeyOrigin").origin(req, url.origin),
      rpID: url.hostname,
      rpName: String(process.env.APP_NAME || globalThis.configs?.site_name || "ISMD5").slice(0, 100)
    };
  } catch (_) {
    throw new AppError(503, "passkey.unavailable");
  }
}

function browserHash(req) {
  const token = req.cookies?.csrf_token;
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) throw invalid();
  return hash(token);
}

function readResponse(value) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    value.type !== "public-key" ||
    typeof value.id !== "string" ||
    !/^[A-Za-z0-9_-]{1,2048}$/.test(value.id) ||
    value.rawId !== value.id ||
    !value.response ||
    typeof value.response !== "object" ||
    Array.isArray(value.response)
  )
    throw invalid();
  if (Buffer.from(value.id, "base64url").toString("base64url") !== value.id) throw invalid();
  const data = value.response.clientDataJSON;
  if (typeof data !== "string" || data.length > 8192) throw invalid();
  for (const [field, limit] of [
    ["attestationObject", 262144],
    ["authenticatorData", 65536],
    ["signature", 8192]
  ]) {
    const part = value.response[field];
    if (part !== undefined && (typeof part !== "string" || part.length > limit)) throw invalid();
  }
  try {
    const client = JSON.parse(Buffer.from(data, "base64url").toString("utf8"));
    // Only the site's own top-level login/enrollment pages may use these challenges.
    if (client.crossOrigin || client.topOrigin) throw invalid();
  } catch (_) {
    throw invalid();
  }
  return value;
}

async function challenge(type, options, req, extra = {}) {
  const rp = relyingParty(req);
  const item = await PasskeyChallenge.create({
    type,
    challenge: options.challenge,
    browserHash: browserHash(req),
    origin: rp.origin,
    rpID: rp.rpID,
    expiresAt: new Date(Date.now() + TTL_MS),
    ...extra
  });
  return { challengeId: String(item._id), options };
}

async function consume(type, id, req, extra = {}) {
  if (typeof id !== "string" || !/^[a-f0-9]{24}$/.test(id)) throw invalid();
  const rp = relyingParty(req);
  const item = await PasskeyChallenge.findOneAndUpdate(
    {
      _id: id,
      type,
      browserHash: browserHash(req),
      origin: rp.origin,
      rpID: rp.rpID,
      usedAt: null,
      expiresAt: { $gt: new Date() },
      ...extra
    },
    { $set: { usedAt: new Date() } },
    { returnDocument: "after" }
  ).select("+challenge +authState");
  if (!item) throw invalid();
  return item;
}

function serialize(item) {
  return {
    id: String(item._id),
    name: item.name,
    rpID: item.rpID,
    deviceType: item.deviceType,
    backedUp: item.backedUp,
    createdAt: item.createdAt,
    lastUsedAt: item.lastUsedAt
  };
}

async function list(userId) {
  const items = await Passkey.find({ user: userId }).sort({ createdAt: -1 }).lean();
  let available = true;
  try {
    relyingParty();
  } catch (_) {
    available = false;
  }
  return { items: items.map(serialize), limit: MAX_PASSKEYS, available };
}

async function registrationOptions(userId, input, req) {
  if (!req.authSessionId) throw new AppError(403, "errors.forbidden");
  const name = validation.text(input?.name, { min: 1, max: 100 });
  if (!name) throw new AppError(400, "errors.validation");
  const rp = relyingParty(req);
  const user = await auth.reauthenticate(userId, input);
  const existing = await Passkey.find({ user: userId }).select("+credentialID").lean();
  if (existing.length >= MAX_PASSKEYS) throw new AppError(409, "passkey.limit");
  await User.updateOne(
    { _id: userId, passkeyUserHandle: { $exists: false } },
    { $set: { passkeyUserHandle: crypto.randomBytes(32).toString("base64url") } }
  );
  const current = await User.findById(userId).select("+passkeyUserHandle");
  accountControl.assertAccess(current);
  const options = await webauthn.generateRegistrationOptions({
    rpID: rp.rpID,
    rpName: rp.rpName,
    userName: user.username || user.email,
    userDisplayName: user.name,
    userID: Buffer.from(current.passkeyUserHandle, "base64url"),
    timeout: 60000,
    attestationType: "none",
    supportedAlgorithmIDs: ALGORITHMS,
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
    excludeCredentials: existing
      .filter(item => item.rpID === rp.rpID)
      .map(item => ({
        id: item.credentialID,
        transports: item.transports
      }))
  });
  await PasskeyChallenge.deleteMany({ type: "registration", user: userId, session: req.authSessionId, usedAt: null });
  return challenge("registration", options, req, {
    user: userId,
    session: req.authSessionId,
    authState: authState(user),
    name
  });
}

async function registrationVerify(userId, input, req) {
  const response = readResponse(input?.response);
  const item = await consume("registration", input?.challengeId, req, { user: userId, session: req.authSessionId });
  let result;
  try {
    result = await webauthn.verifyRegistrationResponse({
      response,
      expectedChallenge: item.challenge,
      expectedOrigin: item.origin,
      expectedRPID: item.rpID,
      requireUserPresence: true,
      requireUserVerification: true,
      supportedAlgorithmIDs: ALGORITHMS
    });
  } catch (_) {
    throw invalid();
  }
  if (!result.verified) throw invalid();
  const user = await User.findById(userId).select("+passwordHash +settings.f2a.secret");
  accountControl.assertAccess(user);
  if (
    authState(user) !== item.authState ||
    !(await AuthSession.exists({
      _id: req.authSessionId,
      user: userId,
      revokedAt: null,
      expiresAt: { $gt: new Date() }
    }))
  )
    throw invalid();
  const info = result.registrationInfo;
  // A unique credential ID prevents one authenticator from being linked to two accounts.
  let created;
  for (let slot = 0; slot < MAX_PASSKEYS; slot++) {
    try {
      created = await Passkey.create({
        user: userId,
        slot,
        name: item.name,
        rpID: item.rpID,
        credentialID: info.credential.id,
        publicKey: Buffer.from(info.credential.publicKey),
        counter: info.credential.counter,
        deviceType: info.credentialDeviceType,
        backedUp: info.credentialBackedUp,
        transports: [
          ...new Set(
            (Array.isArray(response.response.transports) ? response.response.transports : []).filter(value =>
              TRANSPORTS.has(value)
            )
          )
        ].slice(0, TRANSPORTS.size)
      });
      break;
    } catch (error) {
      if (error.code !== 11000) throw error;
      if (error.keyPattern?.credentialID) throw new AppError(409, "passkey.exists");
    }
  }
  if (!created) throw new AppError(409, "passkey.limit");
  realtime.emitLocalUser(String(userId), "account:passkeys", {});
  return serialize(created);
}

async function authenticationOptions(req) {
  const options = await webauthn.generateAuthenticationOptions({
    rpID: relyingParty(req).rpID,
    timeout: 60000,
    userVerification: "required"
  });
  // No account lookup/allow-list: the authenticator offers its discoverable passkeys.
  return challenge("authentication", options, req);
}

async function availableFor(req) {
  let rpID;
  try {
    rpID = relyingParty(req).rpID;
  } catch (_) {
    return false;
  }
  return Boolean(await Passkey.exists({ user: req.user._id, rpID }));
}

// The route selects the purpose. A signed-in proof cannot be used for login or another action.
async function sessionOptions(req, purpose) {
  if (!req.authSessionId) throw new AppError(403, "errors.forbidden");
  const rp = relyingParty(req);
  const credentials = await Passkey.find({ user: req.user._id, rpID: rp.rpID }).select("+credentialID").lean();
  if (!credentials.length) throw new AppError(400, "passkey.invalid");
  const user = await User.findById(req.user._id).select("+passwordHash +settings.f2a.secret");
  accountControl.assertAccess(user);
  const options = await webauthn.generateAuthenticationOptions({
    rpID: rp.rpID,
    timeout: 60000,
    userVerification: "required",
    allowCredentials: credentials.map(item => ({ id: item.credentialID, transports: item.transports }))
  });
  return challenge(purpose, options, req, { user: user._id, session: req.authSessionId, authState: authState(user) });
}

async function authenticate(input, req, purpose = "authentication") {
  const sessionBound = purpose !== "authentication";
  if (sessionBound && !req.authSessionId) throw invalid();
  const response = readResponse(input?.response);
  const item = await consume(
    purpose,
    input?.challengeId,
    req,
    sessionBound ? { user: req.user._id, session: req.authSessionId } : {}
  );
  const credential = await Passkey.findOne({ credentialID: response.id, rpID: item.rpID }).select(
    "+credentialID +publicKey +counter"
  );
  if (!credential) throw invalid();
  if (sessionBound && String(credential.user) !== String(req.user._id)) throw invalid();
  const user = await User.findById(credential.user).select("+passkeyUserHandle +passwordHash +settings.f2a.secret");
  if (!user || !user.passkeyUserHandle || response.response.userHandle !== user.passkeyUserHandle) throw invalid();
  if (
    sessionBound &&
    (authState(user) !== item.authState ||
      !(await AuthSession.exists({
        _id: req.authSessionId,
        user: user._id,
        revokedAt: null,
        expiresAt: { $gt: new Date() }
      })))
  )
    throw invalid();
  let result;
  try {
    result = await webauthn.verifyAuthenticationResponse({
      response,
      expectedChallenge: item.challenge,
      expectedOrigin: item.origin,
      expectedRPID: item.rpID,
      credential: {
        id: credential.credentialID,
        publicKey: new Uint8Array(credential.publicKey),
        counter: credential.counter,
        transports: credential.transports
      },
      requireUserVerification: true
    });
  } catch (_) {
    throw invalid();
  }
  if (!result.verified || result.authenticationInfo.credentialDeviceType !== credential.deviceType) throw invalid();
  accountControl.assertAccess(user, { allowPasswordChange: true, allowEmailVerification: true });
  const updated = await Passkey.updateOne(
    { _id: credential._id, counter: credential.counter },
    {
      $set: {
        counter: result.authenticationInfo.newCounter,
        backedUp: result.authenticationInfo.credentialBackedUp,
        lastUsedAt: new Date()
      }
    }
  );
  if (updated.matchedCount !== 1) throw invalid();
  realtime.emitLocalUser(String(user._id), "account:passkeys", {});
  return { user, passkeyId: credential._id, browserHash: browserHash(req) };
}

async function rename(userId, id, input) {
  validation.objectId(id);
  const name = validation.text(input?.name, { min: 1, max: 100 });
  if (!name) throw new AppError(400, "errors.validation");
  const item = await Passkey.findOneAndUpdate(
    { _id: id, user: userId },
    { $set: { name } },
    { returnDocument: "after" }
  );
  if (!item) throw new AppError(404, "passkey.not_found");
  realtime.emitLocalUser(String(userId), "account:passkeys", {});
  return serialize(item);
}

async function remove(userId, id, input, req) {
  validation.objectId(id);
  await auth.reauthenticate(userId, input);
  const item = await Passkey.findOneAndDelete({ _id: id, user: userId });
  if (!item) throw new AppError(404, "passkey.not_found");
  await AuthToken.deleteMany({ user: userId, passkey: id });
  const approvals = await LoginApproval.find({
    user: userId,
    passkey: id,
    state: { $in: ["pending", "approved"] }
  }).select("_id");
  await LoginApproval.updateMany(
    { user: userId, passkey: id, state: { $in: ["pending", "approved"] } },
    { $set: { state: "rejected" } }
  );
  for (const approval of approvals) realtime.approvalState(approval._id, "rejected");
  await accountControl.revokeSessions(userId, req.authSessionId);
  realtime.emitLocalUser(String(userId), "account:passkeys", {});
  return true;
}

module.exports = {
  relyingParty,
  list,
  registrationOptions,
  registrationVerify,
  authenticationOptions,
  availableFor,
  sessionOptions,
  authenticate,
  rename,
  remove
};

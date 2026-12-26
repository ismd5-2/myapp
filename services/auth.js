const AppError = require("./appError");
const crypto = require("crypto");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const User = require("../models/User");
const AuthSession = require("../models/AuthSession");
const ApiKey = require("../models/ApiKey");
const AuthToken = require("../models/AuthToken");
const Passkey = require("../models/Passkey");
const emailTemplates = require("./emailTemplates");
const totp = require("./totp");
const userService = require("./user");
const secretCrypto = require("./secretCrypto");
const loginSecurity = require("./loginSecurity");
const sessionPolicy = require("./sessionPolicy");
const accountControl = require("./accountControl");
const storage = require("./storage");
const registration = require("./registrationPolicy");
const requestRateLimits = require("./requestRateLimits");

/** Thời gian sống của phiên đăng nhập (JWT + bản ghi AuthSession): 7 ngày. */
const TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;

/** Chỉ ghi lại `lastUsedAt` của phiên tối đa 1 lần mỗi 60 giây để giảm tải ghi DB. */
const LAST_USED_REFRESH_MS = 60 * 1000;

function hash(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function normalize(value) {
  return String(value || "")
    .trim()
    .toLowerCase();
}

function publicUser(user) {
  return userService.createSafeUser(user);
}

async function register({
  name,
  username,
  email,
  password,
  requireEmailVerification = false,
  privacyConsent = false,
  registrationSource = "password"
}) {
  registration.assertAllowed(privacyConsent);
  const normalizedEmail = normalize(email);
  const normalizedUsername = normalize(username);
  require("./passwordPolicy").assertNew(password, {
    email: normalizedEmail,
    username: normalizedUsername,
    name
  });

  const conditions = [{ email: normalizedEmail }];
  if (normalizedUsername) {
    conditions.push({ username: normalizedUsername });
  }

  const existing = await User.findOne({ $or: conditions }).select("_id email username").lean();

  if (existing) {
    throw new AppError(409, existing.email === normalizedEmail ? "auth.email_exists" : "auth.username_exists");
  }

  const passwordHash = await bcrypt.hash(password, 12);
  // Recheck after hashing to honor registration closures while credentials were being prepared.
  registration.assertEnabled();

  const user = await User.create({
    name: String(name || normalizedUsername || normalizedEmail).trim(),
    username: normalizedUsername || undefined,
    email: normalizedEmail,
    passwordHash,
    role: "user",
    permissions: { login: true },
    registrationConsent: registration.receipt(registrationSource),
    emailVerification: {
      required: requireEmailVerification === true,
      verified: false,
      verifiedAt: null
    }
  });

  if (requireEmailVerification === true) {
    try {
      await sendVerificationEmail(user);
    } catch (error) {
      // Không để lại tài khoản bị khóa vĩnh viễn nếu SMTP/token gặp lỗi ngay lúc đăng ký.
      await Promise.all([AuthToken.deleteMany({ user: user._id }), User.deleteOne({ _id: user._id })]);
      throw error;
    }
  }

  return publicUser(user);
}

const DUMMY_PASSWORD_HASH = bcrypt.hashSync("invalid-password-placeholder", 12);

async function authenticate(identifier, password) {
  const value = normalize(identifier);

  const user = await User.findOne({
    $or: [{ email: value }, { username: value }]
  }).select("+passwordHash");

  const valid = await bcrypt.compare(String(password ?? ""), user?.passwordHash || DUMMY_PASSWORD_HASH);
  if (!user || !valid) return null;

  accountControl.assertAccess(user, { allowPasswordChange: true, allowEmailVerification: true });
  if (user.accountControl?.lockedUntil) await accountControl.clearExpired(user._id);

  return user;
}

// Internal issuer after completed credential proof; federated login must explicitly opt out.
async function createSession(user, req, { passkeyId = null, credentialVerified = true } = {}) {
  const current = await User.findById(user._id).select("active status permissions emailVerification accountControl");
  accountControl.assertAccess(current, { allowPasswordChange: true, allowEmailVerification: true });
  user.accountControl = current.accountControl;
  if (req.cookies?.affiliate_ref) await require("./affiliate").attach(user._id, req);

  const token = jwt.sign(
    {
      userId: String(user._id),
      type: "auth",
      jti: crypto.randomUUID()
    },
    process.env.JWT_SECRET,
    { expiresIn: TOKEN_TTL_SECONDS }
  );

  const expiresAt = new Date(Date.now() + TOKEN_TTL_SECONDS * 1000);

  const { session, revoked } = await require("./optionalTransaction")(User.db, async tx => {
    const [session] = await AuthSession.create(
      [
        {
          user: user._id,
          tokenHash: hash(token),
          userAgent: req.get("user-agent") || "",
          deviceHints: req.deviceHints,
          ip: req.ip || "",
          expiresAt,
          credentialVerifiedAt: credentialVerified ? new Date() : null
        }
      ],
      { session: tx }
    );

    try {
      // Serialize logins on the user, independent of the ObjectId generator on each host.
      const previous = await User.findOneAndUpdate(
        { _id: user._id },
        {
          $set: {
            activeSessionId: session._id,
            lastLoginAt: new Date(),
            lastLoginIp: String(req.ip || "").slice(0, 160),
            lastLoginUserAgent: String(req.get("user-agent") || "").slice(0, 1000),
            lastSeenAt: null,
            lastPath: "",
            lastClient: {}
          },
          $push: {
            loginHistory: {
              $each: [
                {
                  sessionId: session._id,
                  ...loginSecurity.metadata(req),
                  deviceHints: req.deviceHints,
                  createdAt: new Date()
                }
              ],
              $slice: -5
            }
          }
        },
        { session: tx, returnDocument: "before" }
      )
        .select("_id +activeSessionId")
        .lean();
      if (!previous) throw new AppError(401, "errors.invalid_token");
      // On standalone Mongo only revoke the atomically displaced session, never an in-flight login.
      const revoked = sessionPolicy.singleSession()
        ? await sessionPolicy.revokeOthers(user._id, session._id, tx, previous.activeSessionId)
        : [];
      return { session, revoked };
    } catch (error) {
      if (!tx) await AuthSession.deleteOne({ _id: session._id });
      throw error;
    }
  });
  for (const old of revoked) require("./realtime").invalidateSession(String(user._id), String(old._id));

  userService.remove(String(user._id));
  if (passkeyId && !(await Passkey.exists({ _id: passkeyId, user: user._id }))) {
    await revokeSession(token);
    throw new AppError(401, "passkey.invalid");
  }
  require("./realtime").emitLocalUser(String(user._id), "auth:sessions-changed", {});
  await require("./userActivity").recordRequest(user._id, "login", req, { sessionId: String(session._id) });
  loginSecurity.loginAlert(user, req).catch(error => require("./logger").warn("auth.login_alert_failed", { error }));
  return { token, expiresAt, sessionId: String(session._id) };
}

// HTTP recognition permits the verification page; optionalAuth confines required
// unverified accounts before routing. Protected APIs also assert account access.
// Results belong to this request and this exact token only; sockets always revalidate.
const requestSessions = new WeakMap();
function verifyRequest(req, token) {
  const cached = requestSessions.get(req);
  if (cached?.token === token) return cached.promise;
  const promise = module.exports.verifySession(token, { allowEmailVerification: true });
  requestSessions.set(req, { token, promise });
  return promise;
}

async function verifySession(token, { allowEmailVerification = false } = {}) {
  const decoded = jwt.verify(token, process.env.JWT_SECRET);

  if (decoded.type !== "auth") {
    throw new AppError(401, "errors.invalid_token");
  }

  const session = await AuthSession.findOne({
    tokenHash: hash(token),
    revokedAt: null,
    expiresAt: { $gt: new Date() }
  }).select("_id user lastUsedAt expiresAt");

  if (!session || String(session.user) !== String(decoded.userId)) {
    throw new AppError(401, "errors.invalid_token");
  }

  // A null pointer permits sessions created before this feature was deployed.
  const current = await User.findOne({
    _id: session.user,
    ...(sessionPolicy.singleSession() ? { $or: [{ activeSessionId: session._id }, { activeSessionId: null }] } : {})
  });
  if (!current) throw new AppError(401, "errors.invalid_token");
  accountControl.assertAccess(current, { allowPasswordChange: true, allowEmailVerification });

  // Cập nhật "lần dùng cuối" có chủ đích là thông tin gần đúng: nếu ghi mỗi request thì
  // mỗi lượt xem trang sẽ sinh một lệnh write xuống MongoDB. Chỉ ghi khi giá trị đã cũ
  // hơn LAST_USED_REFRESH_MS, và ghi bất đồng bộ để không làm chậm request.
  const lastUsedAt = session.lastUsedAt ? session.lastUsedAt.getTime() : 0;
  if (Date.now() - lastUsedAt > LAST_USED_REFRESH_MS) {
    AuthSession.updateOne({ _id: session._id }, { $set: { lastUsedAt: new Date() } }).catch(error =>
      require("./logger").warn("auth.session_touch_failed", { error })
    );
  }

  return {
    userId: decoded.userId,
    sessionId: session._id,
    user: publicUser(current),
    expiresAt: new Date(Math.min(session.expiresAt.getTime(), decoded.exp * 1000))
  };
}

async function revokeSession(token) {
  if (!token) return;

  const session = await AuthSession.findOneAndUpdate(
    { tokenHash: hash(token), revokedAt: null },
    { $set: { revokedAt: new Date() } }
  );
  if (session) {
    const realtime = require("./realtime");
    realtime.invalidateSession(String(session.user), String(session._id));
    realtime.emitLocalUser(String(session.user), "auth:sessions-changed", {});
  }
  return session;
}

/** Số API key tối đa mỗi người dùng được giữ đồng thời (chống tạo key vô hạn). */
const MAX_API_KEYS_PER_USER = 10;

/**
 * Phát hành API key mới. Giá trị thô `qit_<prefix>_<secret>` chỉ tồn tại trong
 * response này; database chỉ lưu SHA-256 của nó nên không thể khôi phục về sau.
 */
async function createApiKey(userId, name = "Default API Key", options = {}) {
  const scopes = require("./apiScopes").normalize(options.scopes);
  const user = publicUser(await User.findById(userId));
  accountControl.assertAccess(user);
  if (!require("./apiScopes").allowed(user, scopes)) throw new AppError(403, "errors.forbidden");
  const expiresAt = options.expiresAt ? new Date(options.expiresAt) : null;
  if (expiresAt && (!Number.isFinite(expiresAt.getTime()) || expiresAt <= new Date()))
    throw new AppError(400, "errors.validation");
  const active = await ApiKey.countDocuments({
    user: userId,
    active: true,
    ...(options.replacing ? { _id: { $ne: options.replacing } } : {})
  });
  if (active >= MAX_API_KEYS_PER_USER) throw new AppError(409, "api_key.limit_reached");

  const secret = crypto.randomBytes(32).toString("hex");
  const prefix = secret.slice(0, 10);
  const rawKey = `qit_${prefix}_${secret}`;

  const apiKey = await ApiKey.create({
    user: userId,
    name,
    prefix,
    keyHash: hash(rawKey),
    scopes,
    expiresAt,
    rateLimit: options.rateLimit ?? requestRateLimits.get("api-key").requests
  });

  return {
    id: apiKey._id,
    name: apiKey.name,
    prefix,
    key: rawKey,
    createdAt: apiKey.createdAt,
    scopes,
    expiresAt,
    rateLimit: apiKey.rateLimit
  };
}

/**
 * Đổi một API key thô lấy user sở hữu nó.
 * Trả về null khi key sai, đã thu hồi, hết hạn, hoặc tài khoản không còn quyền đăng nhập.
 */
async function authenticateApiKey(rawKey, { details = false } = {}) {
  if (!rawKey) return null;

  const apiKey = await ApiKey.findOne({
    keyHash: hash(rawKey),
    active: true,
    $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }]
  }).lean();

  if (!apiKey) return null;

  const source = await User.findById(apiKey.user);
  const user = publicUser(source);

  try {
    accountControl.assertAccess(user);
  } catch (error) {
    if ([401, 403, 423].includes(error.statusCode)) return null;
    throw error;
  }

  // Cập nhật có điều kiện để không ghi đè key vừa xoay/thu hồi.
  if (!apiKey.lastUsedAt || Date.now() - apiKey.lastUsedAt.getTime() >= LAST_USED_REFRESH_MS) {
    await ApiKey.updateOne(
      { _id: apiKey._id, active: true, keyHash: apiKey.keyHash },
      { $max: { lastUsedAt: new Date() } }
    );
  }

  return details
    ? {
        user,
        id: String(apiKey._id),
        scopes: apiKey.scopes || ["profile.read"],
        rateLimit: apiKey.rateLimit ?? requestRateLimits.get("api-key").requests
      }
    : user;
}

/** Danh sách API key của một người dùng (không bao giờ kèm giá trị key thật). */
async function listApiKeys(userId) {
  const items = await ApiKey.find({ user: userId })
    .select("_id name prefix active lastUsedAt expiresAt createdAt scopes rateLimit rotatedAt revokedAt")
    .sort({ createdAt: -1 })
    .lean();
  const policy = requestRateLimits.get("api-key");
  return items.map(item => ({
    id: String(item._id),
    name: item.name,
    prefix: item.prefix,
    active: item.active !== false,
    rateLimit: item.rateLimit ?? policy.requests,
    rateLimitWindowMinutes: policy.windowMinutes,
    rotatedAt: item.rotatedAt,
    revokedAt: item.revokedAt,
    lastUsedAt: item.lastUsedAt,
    expiresAt: item.expiresAt,
    scopes: item.scopes || ["profile.read"],
    createdAt: item.createdAt
  }));
}

/**
 * Thu hồi (giữ metadata) một API key của chính người dùng đó.
 * Điều kiện `user: userId` trong filter chính là lớp chống IDOR:
 * không ai xoá được key của người khác kể cả khi đoán đúng id.
 */
async function revokeApiKey(userId, keyId) {
  const result = await ApiKey.updateOne(
    { _id: keyId, user: userId, active: true },
    { $set: { active: false, revokedAt: new Date(), keyHash: hash(crypto.randomBytes(32)) }, $unset: { fcm: 1 } }
  );
  return result.modifiedCount === 1;
}

async function issueOneTimeToken(userId, type, ttlMinutes, extra = {}) {
  await AuthToken.deleteMany({ user: userId, type, usedAt: null });
  const rawToken = crypto.randomBytes(32).toString("hex");
  await AuthToken.create({
    user: userId,
    type,
    tokenHash: hash(rawToken),
    expiresAt: new Date(Date.now() + ttlMinutes * 60 * 1000),
    ...extra
  });
  return rawToken;
}

async function consumeOneTimeToken(rawToken, type) {
  return AuthToken.findOneAndUpdate(
    { type, tokenHash: hash(rawToken), usedAt: null, expiresAt: { $gt: new Date() } },
    { $set: { usedAt: new Date() } },
    { returnDocument: "after" }
  );
}

function siteUrl() {
  return String(process.env.APP_URL || globalThis.configs?.site_url || "").replace(/\/$/, "");
}
function appName() {
  return String(globalThis.configs?.app_name || process.env.APP_NAME || "ISMD5").trim() || "ISMD5";
}

async function sendVerificationEmail(user) {
  await User.updateOne({ _id: user._id }, { $set: { "emailVerification.lastSentAt": new Date() } });
  const token = await issueOneTimeToken(user._id, "email_verify", 24 * 60);
  const url = `${siteUrl()}/verify-email?token=${encodeURIComponent(token)}`;
  await emailTemplates.send("verification", user.email, {
    name: user.name || user.username || "",
    link: url,
    expiryMinutes: 24 * 60
  });
}

async function requestVerificationEmail(identifier, userId = null) {
  const value = normalize(identifier);
  const now = new Date();
  // Username và email cùng tranh một thời gian chờ trên tài khoản, kể cả ở nhiều instance.
  const user = await User.findOneAndUpdate(
    {
      $and: [
        { $or: [{ email: value }, { username: value }] },
        {
          $or: [
            { "emailVerification.lastSentAt": null },
            { "emailVerification.lastSentAt": { $lte: new Date(now.getTime() - 60_000) } }
          ]
        }
      ],
      ...(userId ? { _id: userId } : {}),
      "emailVerification.verified": { $ne: true },
      active: { $ne: false },
      status: "active",
      "permissions.login": { $ne: false }
    },
    { $set: { "emailVerification.lastSentAt": now } },
    { returnDocument: "after" }
  );
  if (user) await sendVerificationEmail(user);
}

async function verifyEmail(rawToken) {
  const token = await consumeOneTimeToken(rawToken, "email_verify");
  if (!token) return false;
  await User.updateOne(
    { _id: token.user },
    { $set: { "emailVerification.verified": true, "emailVerification.verifiedAt": new Date() } }
  );
  userService.remove?.(String(token.user));
  return true;
}

async function requestPasswordReset(identifier, options = {}) {
  const value = normalize(identifier);
  const user = await User.findOne({ $or: [{ email: value }, { username: value }] });
  if (!user) return;
  try {
    const token = await issueOneTimeToken(user._id, "password_reset", 30);
    const url = `${siteUrl()}/reset-password?token=${encodeURIComponent(token)}${options.adminAccess ? "&admin=1" : ""}`;
    await emailTemplates.send(
      "reset",
      user.email,
      { name: user.name || user.username || "", link: url, expiryMinutes: 30 },
      { queued: true, expiresAt: new Date(Date.now() + 30 * 60000) }
    );
  } catch (error) {
    require("./logger").warn("auth.password_reset_delivery_failed", { error });
  }
}

async function resetPassword(rawToken, password, identity = {}) {
  // Đọc trước chủ sở hữu token (KHÔNG tiêu thụ) để chính sách mật khẩu có thể so
  // với email/username. Token chỉ bị đánh dấu used ở bước consume bên dưới, và bước
  // đó vẫn atomic nên không có khả năng dùng lại token.
  let owner = null;
  if (!identity.email && !identity.username) {
    const pending = await AuthToken.findOne({
      type: "password_reset",
      tokenHash: hash(rawToken),
      usedAt: null,
      expiresAt: { $gt: new Date() }
    })
      .select("user")
      .lean();
    owner = pending ? await User.findById(pending.user).select("email username name").lean() : null;
  }
  const context = identity.email || identity.username ? identity : owner || {};
  require("./passwordPolicy").assertNew(password, {
    email: context.email,
    username: context.username,
    name: context.name
  });
  const token = await consumeOneTimeToken(rawToken, "password_reset");
  if (!token) return false;
  const passwordHash = await bcrypt.hash(password, 12);
  await User.updateOne(
    { _id: token.user },
    {
      $set: {
        passwordHash,
        passwordSet: true,
        "accountControl.forcePasswordChange": false,
        "accountControl.forcePasswordChangeSetAt": null
      }
    }
  );
  await accountControl.revokeSessions(token.user);
  return true;
}

async function updateProfile(userId, { name }) {
  const value = String(name || "").trim();
  if (!value || value.length > 200) throw new AppError(400, "errors.validation");
  const user = await User.findById(userId);
  if (!user) throw new AppError(404, "errors.user_not_found");
  user.name = value;
  await user.save();
  userService.set(user);
  return publicUser(user);
}

async function changePassword(userId, currentPassword, newPassword, keepSessionId = null) {
  const user = await User.findById(userId).select("+passwordHash email username name");
  if (!user) throw new AppError(404, "errors.user_not_found");
  // Đọc user trước khi kiểm tra chính sách để mật khẩu mới không được chứa
  // chính email/username/họ tên của chủ tài khoản.
  require("./passwordPolicy").assertNew(newPassword, {
    email: user.email,
    username: user.username,
    name: user.name
  });
  if (!(await bcrypt.compare(String(currentPassword || ""), user.passwordHash))) {
    throw new AppError(400, "auth.current_password_invalid");
  }
  user.passwordHash = await bcrypt.hash(newPassword, 12);
  user.passwordSet = true;
  user.accountControl = user.accountControl || {};
  user.accountControl.forcePasswordChange = false;
  user.accountControl.forcePasswordChangeSetAt = null;
  await user.save();
  userService.remove?.(String(user._id));
  await accountControl.revokeSessions(user._id, keepSessionId);
  return true;
}

async function updateAvatar(userId, dataUrl) {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ""));
  if (!match) throw new AppError(400, "profile.avatar_invalid");
  const buffer = Buffer.from(match[2], "base64");
  if (!buffer.length || buffer.length > 2 * 1024 * 1024) throw new AppError(400, "profile.avatar_too_large");
  const extension = storage.imageExtension(buffer, match[1]);
  if (!extension) throw new AppError(400, "profile.avatar_invalid");

  const user = await User.findById(userId);
  if (!user) throw new AppError(404, "errors.user_not_found");

  const stored = await storage.save("avatars", buffer, {
    name: String(user._id) + "-" + Date.now() + "." + extension,
    maxBytes: 2 * 1024 * 1024
  });
  const oldAvatar = user.avatar || "";
  try {
    user.avatar = stored.url;
    await user.save();
    userService.set(user);
  } catch (error) {
    await storage.remove(stored.url, { namespace: "avatars" }).catch(() => {});
    throw error;
  }
  if (oldAvatar.startsWith("/uploads/avatars/")) {
    await storage.remove(oldAvatar, { namespace: "avatars" }).catch(() => {});
  }
  return publicUser(user);
}

async function createTwoFactorChallenge(user, { passkeyId = null, browserHash = undefined } = {}) {
  return issueOneTimeToken(user._id, "2fa_challenge", 5, { passkey: passkeyId, browserHash });
}

function recoveryCode() {
  return crypto
    .randomBytes(6)
    .toString("hex")
    .toUpperCase()
    .match(/.{1,4}/g)
    .join("-");
}

function normalizeRecoveryCode(value) {
  return String(value || "")
    .replace(/[^a-f0-9]/gi, "")
    .toUpperCase();
}

function findHashIndex(hashes, candidate) {
  const needle = Buffer.from(String(candidate));
  let found = -1;
  for (let i = 0; i < hashes.length; i++) {
    const value = Buffer.from(String(hashes[i]));
    const match = value.length === needle.length && crypto.timingSafeEqual(value, needle);
    if (match && found === -1) found = i;
  }
  return found;
}

async function consumeTwoFactorCode(user, code) {
  if (typeof code !== "string" || code.length > 100 || !user.settings?.f2a?.secret) return false;
  const secret = secretCrypto.decrypt(user.settings.f2a.secret);
  const result = totp.verifyWithCounter(secret, code);
  let valid = result.valid;
  if (valid) {
    const updated = await User.updateOne(
      {
        _id: user._id,
        $or: [
          { "settings.f2a.lastUsedCounter": { $lt: result.counter } },
          { "settings.f2a.lastUsedCounter": { $exists: false } }
        ]
      },
      { $set: { "settings.f2a.lastUsedCounter": result.counter } }
    );
    if (updated.modifiedCount !== 1) return null;
  } else {
    const candidateHash = hash(normalizeRecoveryCode(code));
    const hashes = user.settings.f2a.recoveryCodeHashes || [];
    const index = findHashIndex(hashes, candidateHash);
    if (index >= 0) {
      const updated = await User.updateOne(
        { _id: user._id, "settings.f2a.recoveryCodeHashes": candidateHash },
        { $pull: { "settings.f2a.recoveryCodeHashes": candidateHash } }
      );
      valid = updated.modifiedCount === 1;
    }
  }

  return valid;
}

async function reauthenticate(userId, { currentPassword, code } = {}) {
  if (typeof currentPassword !== "string" || !currentPassword || currentPassword.length > 128)
    throw new AppError(400, "auth.current_password_invalid");
  const user = await User.findById(userId).select(
    "+passwordHash +settings.f2a.secret +settings.f2a.recoveryCodeHashes +settings.f2a.lastUsedCounter"
  );
  accountControl.assertAccess(user);
  if (!(await bcrypt.compare(currentPassword, user.passwordHash)))
    throw new AppError(400, "auth.current_password_invalid");
  if (user.settings?.f2a?.active && !(await consumeTwoFactorCode(user, code)))
    throw new AppError(400, "auth.two_factor_invalid");
  return user;
}

async function completeTwoFactorLogin(challenge, code, req) {
  const token = await AuthToken.findOne({
    type: "2fa_challenge",
    tokenHash: hash(challenge),
    usedAt: null,
    expiresAt: { $gt: new Date() }
  }).select("+browserHash");
  if (!token) return null;
  if (
    (token.browserHash && token.browserHash !== hash(req.cookies?.csrf_token || "")) ||
    (token.passkey &&
      (token.browserHash !== hash(req.cookies?.csrf_token || "") ||
        !(await Passkey.exists({ _id: token.passkey, user: token.user }))))
  )
    return null;
  const user = await User.findById(token.user).select(
    "+settings.f2a.secret +settings.f2a.recoveryCodeHashes +settings.f2a.lastUsedCounter"
  );
  if (!user || !user.settings?.f2a?.active || !user.settings?.f2a?.secret) return null;
  accountControl.assertAccess(user, { allowPasswordChange: true, allowEmailVerification: true });
  if (!(await consumeTwoFactorCode(user, code))) return null;

  const consumed = await AuthToken.updateOne({ _id: token._id, usedAt: null }, { $set: { usedAt: new Date() } });
  if (consumed.modifiedCount !== 1) return null;

  const approval = await loginSecurity.begin(user, req, { passkeyId: token.passkey, browserHash: token.browserHash });
  if (approval) return { user, ...approval };
  return { user, ...(await createSession(user, req, { passkeyId: token.passkey })) };
}

async function beginTwoFactorSetup(userId) {
  const secret = totp.generateSecret();
  const user = await User.findByIdAndUpdate(
    userId,
    { $set: { "settings.f2a.pendingSecret": secretCrypto.encrypt(secret) } },
    { returnDocument: "after" }
  );
  if (!user) return null;

  const uri = totp.keyUri({ secret, account: user.email, issuer: appName() });
  let qrCode = null;
  try {
    qrCode = await require("qrcode").toDataURL(uri);
  } catch (_) {}
  return { secret, uri, qrCode };
}

async function confirmTwoFactorSetup(userId, code, keepSessionId = null) {
  const user = await User.findById(userId).select(
    "+settings.f2a.pendingSecret +settings.f2a.secret +settings.f2a.recoveryCodeHashes"
  );
  if (!user?.settings?.f2a?.pendingSecret) return null;

  const secret = secretCrypto.decrypt(user.settings.f2a.pendingSecret);
  if (!totp.verify(secret, code)) return null;

  const recoveryCodes = Array.from({ length: 8 }, recoveryCode);
  user.settings.f2a.secret = secretCrypto.encrypt(secret);
  user.settings.f2a.pendingSecret = "";
  user.settings.f2a.recoveryCodeHashes = recoveryCodes.map(value => hash(normalizeRecoveryCode(value)));
  user.settings.f2a.active = true;
  user.settings.f2a.lastUsedCounter = 0;
  await user.save();
  userService.set(user);

  await accountControl.revokeSessions(user._id, keepSessionId);

  return { recoveryCodes };
}

async function disableTwoFactor(userId, code, keepSessionId = null) {
  const user = await User.findById(userId).select("+settings.f2a.secret +settings.f2a.recoveryCodeHashes");
  if (!user?.settings?.f2a?.active || !user.settings.f2a.secret) return false;

  const secret = secretCrypto.decrypt(user.settings.f2a.secret);
  if (!totp.verify(secret, code)) return false;

  user.settings.f2a.active = false;
  user.settings.f2a.secret = "";
  user.settings.f2a.pendingSecret = "";
  user.settings.f2a.recoveryCodeHashes = [];
  await user.save();
  userService.set(user);

  await accountControl.revokeSessions(user._id, keepSessionId);

  return true;
}

async function adminSetPassword(userId, password, actor) {
  const target = await User.findById(userId).select("role email username name");
  if (!target) throw new AppError(404, "errors.user_not_found");
  accountControl.assertManage(actor, target);
  // Admin cũng phải tuân chính sách: nếu không, một admin có thể đặt mật khẩu
  // 1 ký tự cho người khác và vô hiệu hoá toàn bộ kiểm soát mật khẩu.
  require("./passwordPolicy").assertNew(password, {
    email: target.email,
    username: target.username,
    name: target.name
  });
  const passwordHash = await bcrypt.hash(password, 12);
  const user = await User.findOneAndUpdate(
    { _id: userId, ...(actor.role === "admin" ? {} : { role: { $ne: "admin" } }) },
    { $set: { passwordHash, passwordSet: true, activeSessionId: null } }
  );
  if (!user) throw new AppError(404, "errors.user_not_found");
  await accountControl.revokeSessions(userId);
}

async function adminSetTwoFactor(userId, active, actor) {
  const user = await User.findById(userId).select("+settings.f2a.secret");
  if (!user) throw new AppError(404, "errors.user_not_found");
  accountControl.assertManage(actor, user);
  if (active && !user.settings?.f2a?.secret) throw new AppError(409, "admin.two_factor_not_enrolled");
  user.settings.f2a.active = active;
  // Keep the encrypted secret and recovery codes, so reactivation uses the same authenticator.
  const changed = await User.updateOne({ _id: user._id, role: user.role }, { $set: { "settings.f2a.active": active } });
  if (changed.matchedCount !== 1) throw new AppError(409, "errors.conflict");
  await accountControl.revokeSessions(userId);
  return { active, enrolled: Boolean(user.settings.f2a.secret) };
}

module.exports = {
  register,
  authenticate,
  reauthenticate,
  createSession,
  verifySession,
  verifyRequest,
  revokeSession,
  createApiKey,
  listApiKeys,
  revokeApiKey,
  authenticateApiKey,
  MAX_API_KEYS_PER_USER,
  publicUser,
  sendVerificationEmail,
  requestVerificationEmail,
  verifyEmail,
  requestPasswordReset,
  resetPassword,
  updateProfile,
  changePassword,
  updateAvatar,
  createTwoFactorChallenge,
  completeTwoFactorLogin,
  beginTwoFactorSetup,
  confirmTwoFactorSetup,
  disableTwoFactor,
  adminSetPassword,
  adminSetTwoFactor
};

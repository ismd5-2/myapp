const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const User = require("../models/User");
const AuthSession = require("../models/AuthSession");
const LoginFlow = require("../models/LoginFlow");
const SocialIdentity = require("../models/SocialIdentity");
const settings = require("./loginMethodsSettings");
const secretCrypto = require("./secretCrypto");
const http = require("./authHttp");
const jwksCache = require("./jwksCache");

const GOOGLE_JWKS = "https://www.googleapis.com/oauth2/v3/certs";
const accountControl = require("./accountControl");
const AppError = require("./appError");
const userService = require("./user");
const hash = value => crypto.createHash("sha256").update(String(value)).digest("hex");
const browserHash = req => hash(req.cookies?.oauth_browser || "");
const freshUser = id => User.findById(id).select("+passwordHash +settings.f2a.secret");
const credentialHash = user =>
  hash([user.passwordHash, user.settings?.f2a?.active, user.settings?.f2a?.secret || ""].join(":"));
function safeRedirect(value) {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || /[\\\x00-\x1f\x7f]/.test(value))
    return "/";
  return value;
}
function enabled(provider) {
  if (!["google", "facebook"].includes(provider) || !settings.publicSettings()[provider])
    throw new AppError(403, "login_methods.disabled");
}
async function start(provider, req, res, linking = false) {
  enabled(provider);
  const s = settings.read(provider);
  const state = crypto.randomBytes(32).toString("hex");
  const nonce = crypto.randomBytes(24).toString("hex");
  const verifier = crypto.randomBytes(32).toString("base64url");
  const browser = crypto.randomBytes(32).toString("hex");
  const user = linking ? await freshUser(req.user._id) : null;
  if (linking) accountControl.assertAccess(user);
  await LoginFlow.create({
    type: "oauth",
    tokenHash: hash(state),
    provider,
    browserHash: hash(browser),
    nonce,
    verifier: secretCrypto.encrypt(verifier),
    configHash: settings.fingerprint(provider),
    user: user?._id,
    session: linking ? req.authSessionId : null,
    credentialHash: user ? credentialHash(user) : null,
    privacyConsent: !linking && req.body?.privacyConsent === true,
    redirect: safeRedirect(req.body?.redirect),
    expiresAt: new Date(Date.now() + 10 * 60000)
  });
  res.cookie("oauth_browser", browser, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 10 * 60000,
    path: "/api/auth/social"
  });
  const redirectUri = settings.origin() + "/api/auth/social/" + provider + "/callback";
  const url = new URL(
    provider === "google"
      ? "https://accounts.google.com/o/oauth2/v2/auth"
      : "https://www.facebook.com/v24.0/dialog/oauth"
  );
  for (const [key, value] of Object.entries({
    client_id: provider === "google" ? s.googleClientId : s.facebookAppId,
    redirect_uri: redirectUri,
    response_type: "code",
    state,
    scope: provider === "google" ? "openid email profile" : "email,public_profile"
  }))
    url.searchParams.set(key, value);
  if (provider === "google") {
    url.searchParams.set("nonce", nonce);
    url.searchParams.set("code_challenge", crypto.createHash("sha256").update(verifier).digest("base64url"));
    url.searchParams.set("code_challenge_method", "S256");
  }
  return { url: url.href };
}
async function identity(provider, code, flow) {
  const s = settings.read(provider);
  const redirectUri = settings.origin() + "/api/auth/social/" + provider + "/callback";
  if (provider === "google") {
    const token = await http.json("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: s.googleClientId,
        client_secret: s.googleClientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
        code_verifier: secretCrypto.decrypt(flow.verifier)
      })
    });
    if (typeof token.id_token !== "string" || token.id_token.length > 16384)
      throw new AppError(401, "login_methods.identity_invalid");
    const decoded = jwt.decode(token.id_token, { complete: true });
    if (decoded?.header?.alg !== "RS256" || typeof decoded.header.kid !== "string")
      throw new AppError(401, "login_methods.identity_invalid");
    // Cache JWKS: không tải lại bộ khoá của Google cho mỗi lượt đăng nhập.
    let jwk;
    try {
      jwk = await jwksCache.key(GOOGLE_JWKS, decoded.header.kid);
    } catch {
      throw new AppError(503, "login_methods.provider_unavailable");
    }
    if (!jwk || jwk.kty !== "RSA") throw new AppError(401, "login_methods.identity_invalid");
    let payload;
    try {
      payload = jwt.verify(token.id_token, crypto.createPublicKey({ key: jwk, format: "jwk" }), {
        algorithms: ["RS256"],
        audience: s.googleClientId,
        issuer: ["https://accounts.google.com", "accounts.google.com"]
      });
    } catch {
      throw new AppError(401, "login_methods.identity_invalid");
    }
    if (
      !payload.exp ||
      payload.nonce !== flow.nonce ||
      payload.email_verified !== true ||
      typeof payload.sub !== "string" ||
      !payload.sub ||
      payload.sub.length > 255
    )
      throw new AppError(401, "login_methods.identity_invalid");
    return { subject: payload.sub, email: payload.email, name: payload.name, verified: true };
  }
  const token = await http.json("https://graph.facebook.com/v24.0/oauth/access_token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: s.facebookAppId,
      client_secret: s.facebookAppSecret,
      redirect_uri: redirectUri
    })
  });
  if (typeof token.access_token !== "string" || token.access_token.length > 4096)
    throw new AppError(401, "login_methods.identity_invalid");
  const debug = new URL("https://graph.facebook.com/v24.0/debug_token");
  debug.searchParams.set("input_token", token.access_token);
  const check = await http.json(debug.href, {
    headers: { authorization: "Bearer " + s.facebookAppId + "|" + s.facebookAppSecret }
  });
  if (
    check.data?.is_valid !== true ||
    String(check.data.app_id) !== s.facebookAppId ||
    typeof check.data.user_id !== "string" ||
    !check.data.user_id ||
    !Number.isFinite(check.data.expires_at) ||
    check.data.expires_at * 1000 <= Date.now()
  )
    throw new AppError(401, "login_methods.identity_invalid");
  const url = new URL("https://graph.facebook.com/v24.0/me");
  url.searchParams.set("fields", "id,name,email");
  url.searchParams.set(
    "appsecret_proof",
    crypto.createHmac("sha256", s.facebookAppSecret).update(token.access_token).digest("hex")
  );
  const profile = await http.json(url.href, { headers: { authorization: "Bearer " + token.access_token } });
  if (profile.id !== check.data.user_id || profile.id.length > 255)
    throw new AppError(401, "login_methods.identity_invalid");
  return { subject: profile.id, email: profile.email, name: profile.name, verified: false };
}
async function resolve(provider, profile, flow, req) {
  const existing = await SocialIdentity.findOne({ provider, subject: profile.subject });
  if (flow.user) {
    const user = await freshUser(flow.user);
    accountControl.assertAccess(user);
    const session = await AuthSession.exists({
      _id: flow.session,
      user: flow.user,
      revokedAt: null,
      expiresAt: { $gt: new Date() }
    });
    if (
      !session ||
      String(req.user?._id) !== String(flow.user) ||
      String(req.authSessionId) !== String(flow.session) ||
      credentialHash(user) !== flow.credentialHash
    )
      throw new AppError(401, "login_methods.flow_invalid");
    if (existing && String(existing.user) !== String(flow.user))
      throw new AppError(409, "login_methods.already_linked");
    if (!existing) {
      try {
        await SocialIdentity.create({ user: flow.user, provider, subject: profile.subject });
      } catch (error) {
        if (error.code === 11000) throw new AppError(409, "login_methods.already_linked");
        throw error;
      }
    }
    return { linked: true };
  }
  if (existing) return { user: await freshUser(existing.user) };
  const email = typeof profile.email === "string" ? profile.email.trim().toLowerCase() : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200)
    throw new AppError(400, "login_methods.email_required");
  // Same email is never sufficient proof to attach a new login identity to an existing account.
  if (await User.exists({ email })) throw new AppError(409, "login_methods.link_required");
  const requireVerification = require("./siteSettings").get().requireEmailVerification && !profile.verified;
  const safe = await require("./auth").register({
    name: String(profile.name || provider).slice(0, 200),
    email,
    password: crypto.randomBytes(48).toString("base64url"),
    requireEmailVerification: requireVerification,
    privacyConsent: flow.privacyConsent === true,
    registrationSource: provider
  });
  await User.updateOne({ _id: safe._id }, { $set: { passwordSet: false } });
  const user = await freshUser(safe._id);
  try {
    await SocialIdentity.create({ user: user._id, provider, subject: profile.subject });
  } catch (error) {
    await User.deleteOne({ _id: user._id });
    if (error.code === 11000) throw new AppError(409, "login_methods.already_linked");
    throw error;
  }
  if (profile.verified) {
    await User.updateOne(
      { _id: user._id },
      { $set: { "emailVerification.verified": true, "emailVerification.verifiedAt": new Date() } }
    );
    user.emailVerification.verified = true;
  }
  userService.remove(String(user._id));
  require("./analyticsGoals")
    .registered(req)
    .catch(() => require("./logger").warn("analytics.goal_failed"));
  return { user };
}
async function callback(provider, req, res) {
  enabled(provider);
  const state = req.query.state;
  if (typeof state !== "string" || !/^[a-f0-9]{64}$/.test(state) || !req.cookies?.oauth_browser)
    throw new AppError(401, "login_methods.flow_invalid");
  const flow = await LoginFlow.findOneAndUpdate(
    {
      type: "oauth",
      provider,
      tokenHash: hash(state),
      browserHash: browserHash(req),
      usedAt: null,
      expiresAt: { $gt: new Date() }
    },
    { $set: { usedAt: new Date() } },
    { returnDocument: "after" }
  ).select("+verifier +nonce +configHash +credentialHash");
  if (!flow || flow.configHash !== settings.fingerprint(provider))
    throw new AppError(401, "login_methods.flow_invalid");
  if (req.query.error) throw new AppError(400, "login_methods.cancelled");
  if (typeof req.query.code !== "string" || !req.query.code || req.query.code.length > 2048)
    throw new AppError(401, "login_methods.flow_invalid");
  const profile = await identity(provider, req.query.code, flow);
  const result = await resolve(provider, profile, flow, req);
  if (result.linked) return { linked: true };
  accountControl.assertAccess(result.user, { allowPasswordChange: true });
  const ticket = crypto.randomBytes(32).toString("hex");
  await LoginFlow.create({
    type: "oauth_result",
    tokenHash: hash(ticket),
    provider,
    user: result.user._id,
    browserHash: browserHash(req),
    credentialHash: credentialHash(result.user),
    configHash: settings.fingerprint(provider),
    redirect: flow.redirect,
    expiresAt: new Date(Date.now() + 2 * 60000)
  });
  res.cookie("oauth_result", ticket, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 2 * 60000,
    path: "/api/auth/social"
  });
  return { linked: false };
}
async function complete(req, res) {
  const ticket = req.cookies?.oauth_result;
  res.clearCookie("oauth_result", { path: "/api/auth/social" });
  if (typeof ticket !== "string" || !/^[a-f0-9]{64}$/.test(ticket))
    throw new AppError(401, "login_methods.flow_invalid");
  const flow = await LoginFlow.findOneAndUpdate(
    {
      type: "oauth_result",
      tokenHash: hash(ticket),
      browserHash: browserHash(req),
      usedAt: null,
      expiresAt: { $gt: new Date() }
    },
    { $set: { usedAt: new Date() } },
    { returnDocument: "after" }
  ).select("+credentialHash +configHash");
  if (!flow) throw new AppError(401, "login_methods.flow_invalid");
  enabled(flow.provider);
  if (flow.configHash !== settings.fingerprint(flow.provider)) throw new AppError(401, "login_methods.flow_invalid");
  const user = await freshUser(flow.user);
  accountControl.assertAccess(user, { allowPasswordChange: true });
  if (credentialHash(user) !== flow.credentialHash) throw new AppError(401, "login_methods.flow_invalid");
  return { user, redirect: flow.redirect };
}
async function list(userId) {
  return SocialIdentity.find({ user: userId }).select("provider createdAt").lean();
}
async function remove(userId, provider, req) {
  if (!["google", "facebook"].includes(provider)) throw new AppError(400, "errors.validation");
  await require("./loginIdentityPolicy").remove(userId, provider, async () => {
    await SocialIdentity.deleteOne({ user: userId, provider });
  });
  require("./realtime").emitLocalUser(String(userId), "auth:methods", {});
  await LoginFlow.deleteMany({ user: userId, provider });
  await require("./audit").record(req, {
    action: "auth.social_unlink",
    resource: "user",
    target: String(userId),
    metadata: { provider }
  });
}
module.exports = { start, callback, complete, list, remove, hash, credentialHash, safeRedirect };

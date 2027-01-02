/**
 * Router xác thực: /api/auth/*
 *
 * Nhóm chức năng:
 *   - Đăng ký / đăng nhập / đăng xuất (cookie `auth_token` httpOnly chứa JWT).
 *   - Đăng nhập hai bước (2FA TOTP) và quản lý thiết lập 2FA.
 *   - Hồ sơ cá nhân: đổi tên hiển thị, đổi ảnh đại diện, đổi mật khẩu.
 *   - Xác minh email và quên/đặt lại mật khẩu bằng one-time token.
 *
 * Quy ước chung của mọi handler:
 *   - Mọi giá trị lấy từ req.body đều đi qua services/validation trước khi dùng,
 *     để dữ liệu sai kiểu trả về lỗi 400 rõ ràng thay vì ném exception -> 500.
 *   - Lỗi nghiệp vụ dùng AppError + khoá i18n; lỗi bất ngờ đẩy sang next(error).
 */
const express = require("express");
const services = require("../services");
const authService = services.auth;
const safeLoginRedirect = require("../services/loginRedirect");
const adminDeviceTrust = require("../services/adminDeviceTrust");
const registration = require("../services/registrationPolicy");
const middleware = require("../middleware");
const { getAuthToken, SESSION_COOKIE, LEGACY_SESSION_COOKIE } = require("../middleware/token");
const rateLimit = require("../middleware/rateLimit");
const recentAuth = require("../middleware/recentAuth");
const maintenancePolicy = services.maintenancePolicy;
const emailTemplates = services.emailTemplates;
const logger = services.logger;
const validation = require("../services/validation");
const csrf = require("../middleware/csrf");
const AuthSession = require("../models/AuthSession");
const User = require("../models/User");

// Giới hạn theo IP: chống một máy spam nhiều tài khoản.
const authLimiter = rateLimit({ scope: "auth", managed: true });
const sensitiveLimiter = rateLimit({ scope: "auth-sensitive", managed: true });

/** Lấy định danh đăng nhập (email hoặc username) từ body, đã chuẩn hoá. */
function loginIdentifier(req) {
  const raw = req.body?.identifier ?? req.body?.username ?? req.body?.email;
  return typeof raw === "string" ? raw.trim().toLowerCase().slice(0, 320) : null;
}

// Giới hạn riêng theo định danh để bảo vệ tài khoản qua nhiều IP.
const accountLimiter = rateLimit({
  scope: "auth-account",
  managed: true,
  keyBy: loginIdentifier
});

const verificationLimiter = rateLimit({
  scope: "auth-verification-account",
  managed: true,
  keyBy: req => String(req.user?._id || req.ip || "")
});

/** Mật khẩu hợp lệ: chuỗi thật, 8..128 ký tự, không cắt khoảng trắng hai đầu. */
function readPassword(value) {
  return validation.text(value, { min: require("../services/passwordPolicy").MIN_CHARS, max: 128, trim: false });
}

const router = express.Router();

function loginRedirect(user, requested) {
  if (user?.emailVerification?.verified !== true) return "/auth/verify-email";
  if (user?.accountControl?.forcePasswordChange === true) return "/profile?tab=security&forcePassword=1";
  return safeLoginRedirect(requested, user?.role === "admin" ? "/admin" : "/");
}

/**
 * Thuộc tính cookie phiên.
 *
 * `__Host-` yêu cầu Secure + Path=/ + KHÔNG có Domain. Trình duyệt chỉ giữ cookie
 * như vậy khi kết nối HTTPS, nên ở môi trường dev (HTTP) phải dùng tên không tiền tố,
 * nếu không sẽ không đăng nhập được. Nhánh production vì vậy cũng là nhánh bảo mật cao nhất.
 */
function secureCookies() {
  return process.env.NODE_ENV === "production";
}
function sessionCookieName() {
  return secureCookies() ? SESSION_COOKIE : LEGACY_SESSION_COOKIE;
}
function sessionCookieOptions(remember, expiresAt, extra = {}) {
  return {
    httpOnly: true,
    secure: secureCookies(),
    sameSite: "lax",
    path: "/",
    ...(remember === true ? { expires: expiresAt } : {}),
    ...extra
  };
}
/** Xoá cả cookie mới lẫn cookie legacy để không còn phiên "mồ côi" sau khi đổi tên. */
function clearSessionCookies(res) {
  for (const name of [SESSION_COOKIE, LEGACY_SESSION_COOKIE])
    res.clearCookie(name, { httpOnly: true, secure: secureCookies(), sameSite: "lax", path: "/" });
}

async function bindTrustedLoginDevice(user, req, res, session) {
  // Reuse only this browser's existing Admin proof; login never enrolls a new device.
  await adminDeviceTrust.authorize(
    { user, authSessionId: session.sessionId, cookies: req.cookies, get: req.get.bind(req), ip: req.ip },
    res
  );
}

// Password and passkey logins share all account, 2FA, approval and cookie policies.
async function finishLogin(user, req, res, context = {}) {
  if (maintenancePolicy.enabled() && maintenancePolicy.hasAdminLane(req) && user.role !== "admin")
    return res.apiError(403, "maintenance.admin_only");
  const redirect = loginRedirect(user, context.redirect);
  const loginContext = { credentialVerified: false, ...context, redirect };
  if (user.settings?.f2a?.active)
    return res.apiSuccess({
      redirect,
      requiresTwoFactor: true,
      challenge: await authService.createTwoFactorChallenge(user, loginContext)
    });
  const approval = await services.loginSecurity.begin(user, req, loginContext);
  if (approval) return res.apiSuccess({ ...approval, redirect });
  const session = await authService.createSession(user, req, loginContext);
  await bindTrustedLoginDevice(user, req, res, session);
  const { token, expiresAt } = session;
  csrf.rotateToken(req, res);
  res.cookie(sessionCookieName(), token, sessionCookieOptions(loginContext.remember, expiresAt));
  if (user.role === "admin") maintenancePolicy.clearAdminLane(res);
  return res.apiSuccess({
    user: authService.publicUser(user),
    redirect
  });
}

// POST /api/auth/register — tạo tài khoản mới (role "user").
router.post("/register", authLimiter, async (req, res, next) => {
  try {
    registration.assertEnabled();
    const name = validation.text(req.body?.name, { max: 200 });
    const username = validation.text(req.body?.username, { max: 100 });
    const email = validation.text(req.body?.email, { min: 3, max: 320 });
    const password = readPassword(req.body?.password);
    const { confirmPassword } = req.body || {};

    if (!email || !req.body?.password || (!name && !username)) {
      return res.apiError(400, "auth.required_register_fields");
    }

    // Sai kiểu (số, object, mảng...) hoặc quá ngắn/dài đều rơi vào nhánh này.
    if (!password) {
      return res.apiError(400, "auth.password_min", { min: require("../services/passwordPolicy").MIN_CHARS });
    }

    if (confirmPassword !== undefined && password !== confirmPassword) {
      return res.apiError(400, "auth.password_mismatch");
    }

    registration.assertAllowed(req.body?.privacyConsent);
    if (req.body?.nativeCaptcha) await services.nativeCaptcha.consume(req, "register");
    else await services.loginCaptcha.verify(req.body?.captchaToken, req, "register");
    const requireEmailVerification = services.siteSettings.get().requireEmailVerification === true;
    const user = await authService.register({
      name,
      username,
      email,
      password,
      requireEmailVerification,
      privacyConsent: req.body?.privacyConsent
    });

    require("../services/analyticsGoals")
      .registered(req)
      .catch(() => logger.warn("analytics.goal_failed"));
    if (req.cookies?.affiliate_ref) await require("../services/affiliate").attach(user._id, req);

    // Tài khoản bắt buộc xác minh đã nhận email trong authService.register().
    // Tài khoản thường vẫn giữ email chào mừng như trước.
    if (!requireEmailVerification && services.email.smtpSettings().host) {
      emailTemplates
        .send("welcome", user.email, { name: user.name || user.username || "" })
        .catch(error => logger.warn("email.welcome_failed", { error }));
    }
    return res.apiSuccess({ user, requiresEmailVerification: requireEmailVerification }, 201);
  } catch (error) {
    return next(error);
  }
});

// POST /api/auth/login — đăng nhập bằng email/username + mật khẩu.
// Nếu tài khoản bật 2FA, trả về { requiresTwoFactor: true, challenge } thay vì cấp cookie.
router.post("/login", authLimiter, accountLimiter, async (req, res, next) => {
  try {
    const identifier = loginIdentifier(req);
    const password = typeof req.body?.password === "string" ? req.body.password : "";

    if (!identifier || !password) {
      return res.apiError(400, "auth.login_fields_required");
    }

    if (await services.loginCaptcha.required(identifier, req)) {
      if (req.body?.nativeCaptcha) await services.nativeCaptcha.consume(req, "login");
      else await services.loginCaptcha.verify(req.body?.captchaToken, req, "login");
    }
    const user = await authService.authenticate(identifier, password);

    if (!user) {
      await services.loginCaptcha.failed(identifier, req);
      return res.apiError(401, "auth.invalid_credentials");
    }

    await services.loginCaptcha.passed(identifier, req);
    return await finishLogin(user, req, res, {
      redirect: req.body?.redirect,
      remember: req.body?.remember === true,
      credentialVerified: true
    });
  } catch (error) {
    return next(error);
  }
});

router.get("/login/methods", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const identifier = typeof req.query.identifier === "string" ? req.query.identifier.slice(0, 320) : "";
  res.apiSuccess({
    ...services.loginMethodsSettings.publicSettings(),
    captchaRequired: await services.loginCaptcha.required(identifier, req)
  });
});
router.post("/social/:provider/start", authLimiter, async (req, res) => {
  res.set("Cache-Control", "no-store");
  res.apiSuccess(await services.socialLogin.start(req.params.provider, req, res));
});
router.post("/social/:provider/link", middleware.auth, recentAuth, sensitiveLimiter, async (req, res) => {
  res.set("Cache-Control", "no-store");
  res.apiSuccess(await services.socialLogin.start(req.params.provider, req, res, true));
});
router.get("/social/:provider/callback", async (req, res) => {
  res.set("Cache-Control", "no-store");
  res.set("Referrer-Policy", "no-referrer");
  try {
    const result = await services.socialLogin.callback(req.params.provider, req, res);
    await services.audit.record(req, {
      action: result.linked ? "auth.social_link" : "auth.social_verified",
      resource: "user",
      metadata: { provider: req.params.provider }
    });
    res.redirect(result.linked ? "/profile?tab=security&linked=1" : "/auth/login?social=1");
  } catch (error) {
    const known = [
      "login_methods.cancelled",
      "login_methods.link_required",
      "login_methods.email_required",
      "auth.registration_disabled",
      "auth.registration_consent_required"
    ];
    const key = known.includes(error.i18nKey) ? error.i18nKey : "login_methods.social_failed";
    const destination = req.user
      ? "/profile?tab=security&socialError="
      : key.startsWith("auth.registration_")
        ? "/auth/register?socialError="
        : "/auth/login?socialError=";
    res.redirect(destination + encodeURIComponent(key));
  }
});
router.post("/social/complete", authLimiter, async (req, res) => {
  const { user, redirect } = await services.socialLogin.complete(req, res);
  return finishLogin(user, req, res, {
    redirect,
    browserHash: services.socialLogin.hash(req.cookies?.csrf_token || "")
  });
});
router.get("/social", middleware.auth, async (req, res) => {
  res.set("Cache-Control", "no-store");
  res.apiSuccess({ items: await services.socialLogin.list(req.user._id) });
});
router.delete("/social/:provider", middleware.auth, recentAuth, sensitiveLimiter, async (req, res) => {
  await services.socialLogin.remove(req.user._id, req.params.provider, req);
  res.apiSuccess(null);
});
const telegramOtpLimiter = rateLimit({
  scope: "telegram-otp-account",
  managed: true,
  keyBy: loginIdentifier
});
router.post("/login/telegram/request", authLimiter, telegramOtpLimiter, async (req, res) => {
  const identifier = loginIdentifier(req);
  if (!identifier) return res.apiError(400, "auth.identifier_required");
  if (await services.loginCaptcha.required(identifier, req))
    await services.loginCaptcha.verify(req.body?.captchaToken, req, "telegram_login");
  const { challenge, expiresAt } = services.telegramLogin.prepareOtp();
  res.set("Cache-Control", "no-store");
  // Reply before any account lookup or network delivery: account existence remains private.
  res.apiSuccess({ challenge, expiresAt }, 200, "login_methods.otp_sent");
  services.telegramLogin
    .deliverOtp(identifier, challenge, expiresAt, req)
    .catch(() => logger.warn("auth.telegram_otp_delivery_failed"));
});
router.post("/login/telegram/verify", sensitiveLimiter, async (req, res) => {
  const user = await services.telegramLogin.verifyOtp(req.body, req);
  await services.audit.record(req, { action: "auth.telegram_login", resource: "user", target: String(user._id) });
  return finishLogin(user, req, res, {
    redirect: req.body?.redirect,
    browserHash: services.socialLogin.hash(req.cookies?.csrf_token || "")
  });
});
router.get("/telegram", middleware.auth, async (req, res) => {
  res.set("Cache-Control", "no-store");
  res.apiSuccess(await services.telegramLogin.status(req.user._id));
});
router.post("/telegram/link", middleware.auth, recentAuth, sensitiveLimiter, async (req, res) => {
  res.set("Cache-Control", "no-store");
  res.apiSuccess(await services.telegramLogin.link(req.user._id, req));
});
router.delete("/telegram", middleware.auth, recentAuth, sensitiveLimiter, async (req, res) => {
  await services.telegramLogin.unlink(req.user._id, req);
  res.apiSuccess(null);
});

router.post("/login/passkey/options", authLimiter, async (req, res, next) => {
  try {
    res.set("Cache-Control", "no-store");
    return res.apiSuccess(await services.passkeys.authenticationOptions(req));
  } catch (error) {
    return next(error);
  }
});

router.post("/login/passkey/verify", authLimiter, async (req, res, next) => {
  try {
    const { user, passkeyId, browserHash } = await services.passkeys.authenticate(req.body, req);
    return await finishLogin(user, req, res, {
      passkeyId,
      browserHash,
      credentialVerified: true,
      redirect: req.body?.redirect,
      remember: req.body?.remember === true
    });
  } catch (error) {
    return next(error);
  }
});

router.get("/passkeys", middleware.auth, async (req, res, next) => {
  try {
    res.set("Cache-Control", "no-store");
    return res.apiSuccess(await services.passkeys.list(req.user._id));
  } catch (error) {
    return next(error);
  }
});

router.post("/passkeys/options", middleware.auth, sensitiveLimiter, async (req, res, next) => {
  try {
    res.set("Cache-Control", "no-store");
    return res.apiSuccess(await services.passkeys.registrationOptions(req.user._id, req.body, req));
  } catch (error) {
    return next(error);
  }
});

router.post("/passkeys/verify", middleware.auth, sensitiveLimiter, async (req, res, next) => {
  try {
    const passkey = await services.passkeys.registrationVerify(req.user._id, req.body, req);
    await services.userActivity.recordRequest(req.user._id, "passkey_added", req);
    return res.apiSuccess({ passkey }, 201, "passkey.added");
  } catch (error) {
    return next(error);
  }
});

router.patch("/passkeys/:id", middleware.auth, sensitiveLimiter, async (req, res, next) => {
  try {
    const passkey = await services.passkeys.rename(req.user._id, req.params.id, req.body);
    await services.userActivity.recordRequest(req.user._id, "passkey_renamed", req);
    return res.apiSuccess({ passkey }, 200, "passkey.renamed");
  } catch (error) {
    return next(error);
  }
});

router.delete("/passkeys/:id", middleware.auth, sensitiveLimiter, async (req, res, next) => {
  try {
    await services.passkeys.remove(req.user._id, req.params.id, req.body, req);
    await services.userActivity.recordRequest(req.user._id, "passkey_removed", req);
    return res.apiSuccess(null, 200, "passkey.removed");
  } catch (error) {
    return next(error);
  }
});

// POST /api/auth/logout — thu hồi phiên hiện tại và xoá cookie.
router.post("/logout", async (req, res, next) => {
  try {
    const token = getAuthToken(req);
    const session = await authService.revokeSession(token);
    if (session) await services.userActivity.recordRequest(session.user, "logout", req);

    clearSessionCookies(res);

    csrf.rotateToken(req, res);
    return res.apiSuccess(null);
  } catch (error) {
    return next(error);
  }
});

// GET /api/auth/me — thông tin người dùng đang đăng nhập (đã lọc field nhạy cảm).
router.get("/me", middleware.auth, (req, res) => {
  if (maintenancePolicy.enabled() && req.user.role !== "admin") return res.apiError(403, "maintenance.admin_only");
  return res.apiSuccess({ user: req.user });
});

router.get("/activity", middleware.auth, async (req, res, next) => {
  try {
    res.set("Cache-Control", "private, no-store");
    const limit = validation.integer(req.query.limit, { min: 1, max: 50, fallback: 25 });
    const before = req.query.before ? validation.objectId(req.query.before) : null;
    return res.apiSuccess(await services.userActivity.list(req.user._id, { limit, before }));
  } catch (error) {
    return next(error);
  }
});

// PATCH /api/auth/profile — đổi tên hiển thị.
router.patch("/profile", middleware.auth, async (req, res, next) => {
  try {
    const user = await authService.updateProfile(req.user._id, { name: req.body.name });
    await services.userActivity.recordRequest(req.user._id, "profile_updated", req);
    return res.apiSuccess({ user }, 200, "profile.updated");
  } catch (error) {
    return next(error);
  }
});

// POST /api/auth/avatar — tải ảnh đại diện dạng data URL (jpeg/png/webp, tối đa 2MB).
router.post("/avatar", middleware.auth, async (req, res, next) => {
  try {
    const user = await authService.updateAvatar(req.user._id, req.body.data);
    await services.userActivity.recordRequest(req.user._id, "avatar_updated", req);
    return res.apiSuccess({ user }, 200, "profile.avatar_updated");
  } catch (error) {
    return next(error);
  }
});

// POST /api/auth/password/change — đổi mật khẩu; mọi phiên khác sẽ bị thu hồi.
router.post("/password/change", middleware.auth, sensitiveLimiter, async (req, res, next) => {
  try {
    const { confirmPassword } = req.body || {};
    const currentPassword = typeof req.body?.currentPassword === "string" ? req.body.currentPassword : "";
    const newPassword = readPassword(req.body?.newPassword);
    if (!currentPassword || !req.body?.newPassword) return res.apiError(400, "auth.change_password_fields_required");
    if (!newPassword)
      return res.apiError(400, "auth.password_min", { min: require("../services/passwordPolicy").MIN_CHARS });
    if (confirmPassword !== undefined && newPassword !== confirmPassword)
      return res.apiError(400, "auth.password_mismatch");
    await authService.changePassword(req.user._id, currentPassword, newPassword, req.authSessionId);
    await services.userActivity.recordRequest(req.user._id, "password_changed", req, {
      sessionId: String(req.authSessionId || "")
    });
    return res.apiSuccess(null, 200, "auth.password_changed_current_session");
  } catch (error) {
    return next(error);
  }
});

router.get("/trash", middleware.auth, async (req, res) =>
  res.apiSuccess(await services.trash.list(req, req.query, true))
);
router.post("/trash/:resource/:id/restore", middleware.auth, async (req, res) => {
  await services.trash.act(req, req.params.resource, req.params.id, "restore", true);
  res.apiSuccess(null);
});
router.delete("/trash/:resource/:id", middleware.auth, async (req, res) => {
  await services.trash.act(req, req.params.resource, req.params.id, "purge", true);
  res.apiSuccess(null);
});

router.use("/api-keys", (_req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});

// GET /api/auth/api-keys — danh sách key của chính mình (chỉ prefix, không có giá trị thật).
router.get("/api-keys", middleware.auth, async (req, res, next) => {
  try {
    return res.apiSuccess({ items: await authService.listApiKeys(req.user._id) });
  } catch (error) {
    return next(error);
  }
});

router.use("/admin-access", middleware.auth, require("./adminAccess"));

router.get("/reauth-status", middleware.auth, async (req, res) => {
  res.set("Cache-Control", "no-store");
  const [session, user, passkey] = await Promise.all([
    AuthSession.findOne({
      _id: req.authSessionId,
      user: req.user._id,
      revokedAt: null,
      expiresAt: { $gt: new Date() }
    })
      .select("credentialVerifiedAt reauthenticatedAt")
      .lean(),
    User.findById(req.user._id).select("passwordSet settings.f2a.active").lean(),
    services.passkeys.availableFor(req)
  ]);
  if (!session || !user) return res.apiError(401, "errors.invalid_token");
  res.apiSuccess({
    recent: recentAuth.isRecent(session),
    passkey,
    passwordAvailable: user.passwordSet !== false,
    twoFactorRequired: user.settings?.f2a?.active === true
  });
});
router.post("/reauthenticate/passkey/options", middleware.auth, sensitiveLimiter, async (req, res) => {
  res.set("Cache-Control", "no-store");
  res.apiSuccess(await services.passkeys.sessionOptions(req, "reauthentication"));
});
router.post("/reauthenticate", middleware.auth, sensitiveLimiter, async (req, res) => {
  res.set("Cache-Control", "no-store");
  if (req.body?.method === "passkey") {
    await services.passkeys.authenticate(req.body, req, "reauthentication");
  } else {
    await authService.reauthenticate(req.user._id, req.body);
  }
  const verifiedAt = new Date();
  const updated = await AuthSession.updateOne(
    { _id: req.authSessionId, user: req.user._id, revokedAt: null, expiresAt: { $gt: verifiedAt } },
    { $set: { reauthenticatedAt: verifiedAt } }
  );
  if (updated.matchedCount !== 1) return res.apiError(401, "errors.invalid_token");
  res.apiSuccess({ recent: true, expiresAt: new Date(verifiedAt.getTime() + 5 * 60000) });
});

router.patch("/api-keys/:id", middleware.auth, sensitiveLimiter, async (req, res) => {
  const { name, scopes, expiresAt } = req.body || {};
  const item = await services.apiManagement.update(req, req.params.id, { name, scopes, expiresAt }, true);
  res.apiSuccess(item);
});
router.get("/api-keys/:id/usage", middleware.auth, async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  res.apiSuccess(await services.apiManagement.history(req.params.id, req.user._id));
});

// POST /api/auth/api-keys — phát hành API key mới (giá trị thô chỉ hiển thị đúng một lần).
router.post("/api-keys", middleware.auth, recentAuth, sensitiveLimiter, async (req, res, next) => {
  res.set("Cache-Control", "no-store");
  try {
    const name = validation.text(req.body?.name, { max: 100 }) || undefined;
    const result = await authService.createApiKey(req.user._id, name, {
      scopes: req.body.scopes,
      expiresAt: req.body.expiresAt
    });
    await services.apiManagement.changed(req, "create", result);

    return res.apiSuccess({ ...result, notice: req.t("auth.api_key_notice") }, 201);
  } catch (error) {
    return next(error);
  }
});

router.get("/api-key-scopes", middleware.auth, (req, res) =>
  res.apiSuccess(
    require("../services/apiScopes").SCOPES.filter(scope => require("../services/apiScopes").allowed(req.user, [scope]))
  )
);
router.post("/api-keys/:id/rotate", middleware.auth, recentAuth, sensitiveLimiter, async (req, res) => {
  res.set("Cache-Control", "no-store");
  validation.objectId(req.params.id);
  const next = await services.apiManagement.rotate(req, req.params.id, req.body || {});
  res.apiSuccess(next, 201);
});

// DELETE /api/auth/api-keys/:id — thu hồi key. Bổ sung cho vòng đời vốn chỉ có "tạo":
// trước đây một key bị lộ sẽ không thể vô hiệu hoá bằng bất kỳ endpoint nào.
router.delete("/api-keys/:id", middleware.auth, sensitiveLimiter, async (req, res, next) => {
  try {
    validation.objectId(req.params.id);
    const removed = await authService.revokeApiKey(req.user._id, req.params.id);
    if (!removed) return res.apiError(404, "api_key.not_found");
    await services.apiManagement.changed(req, "revoke", { id: req.params.id });
    return res.apiSuccess(null, 200, "api_key.revoked");
  } catch (error) {
    return next(error);
  }
});

// Cộng dồn lượt xác minh của cùng một challenge qua các IP.
const twoFactorChallengeLimiter = rateLimit({
  scope: "auth-2fa-challenge",
  managed: true,
  keyBy: req => {
    const challenge = req.body?.challenge;
    return typeof challenge === "string" && challenge
      ? require("crypto").createHash("sha256").update(challenge).digest("hex")
      : null;
  }
});

// POST /api/auth/login/2fa — hoàn tất đăng nhập bằng mã TOTP hoặc mã khôi phục.
router.post("/login/2fa", sensitiveLimiter, twoFactorChallengeLimiter, async (req, res, next) => {
  try {
    const { challenge, code } = req.body;
    if (!challenge || !code) return res.apiError(400, "auth.two_factor_fields_required");
    const result = await authService.completeTwoFactorLogin(challenge, code, req);
    if (!result) return res.apiError(401, "auth.two_factor_invalid");
    if (maintenancePolicy.enabled() && maintenancePolicy.hasAdminLane(req) && result.user.role !== "admin") {
      return res.apiError(403, "maintenance.admin_only");
    }
    const redirect = loginRedirect(result.user, req.body?.redirect);
    if (result.requiresLoginApproval)
      return res.apiSuccess({
        requiresLoginApproval: true,
        challenge: result.challenge,
        expiresAt: result.expiresAt,
        redirect
      });
    await bindTrustedLoginDevice(result.user, req, res, result);
    csrf.rotateToken(req, res);
    res.cookie(sessionCookieName(), result.token, sessionCookieOptions(req.body?.remember === true, result.expiresAt));
    if (result.user.role === "admin") maintenancePolicy.clearAdminLane(res);
    return res.apiSuccess({ user: authService.publicUser(result.user), redirect });
  } catch (error) {
    if (error.name === "JsonWebTokenError" || error.name === "TokenExpiredError") {
      return res.apiError(401, "auth.two_factor_challenge_invalid");
    }
    return next(error);
  }
});

router.post("/email/verification/send", sensitiveLimiter, middleware.auth, verificationLimiter, (req, res) => {
  const identifier = validation.text(req.user.email, { min: 3, max: 320 });
  if (!identifier) return res.apiError(400, "errors.validation");
  // Phản hồi trước khi tra tài khoản/gửi SMTP để thời gian và kết quả không lộ tài khoản tồn tại.
  res.apiSuccess(null, 200, "auth.verification_resend_accepted");
  authService
    .requestVerificationEmail(identifier, req.user._id)
    .catch(error => logger.warn("auth.verification_resend_failed", { error }));
});

router.post("/email/verification/confirm", async (req, res, next) => {
  try {
    if (!req.body.token) return res.apiError(400, "auth.verification_token_required");
    const ok = await authService.verifyEmail(req.body.token);
    if (!ok) return res.apiError(400, "auth.verification_token_invalid");
    return res.apiSuccess(null, 200, "auth.email_verified");
  } catch (error) {
    return next(error);
  }
});

// POST /api/auth/password/forgot — luôn trả về thành công để không lộ email nào tồn tại.
router.post("/password/forgot", sensitiveLimiter, accountLimiter, async (req, res, next) => {
  try {
    const identifier = loginIdentifier(req);
    if (!identifier) return res.apiError(400, "auth.identifier_required");
    if (req.body?.nativeCaptcha && services.loginMethodsSettings.publicCaptchaSettings().captcha)
      await services.nativeCaptcha.consume(req, "forgot_password");
    else await services.loginCaptcha.verify(req.body?.captchaToken, req, "forgot_password");
    await authService.requestPasswordReset(identifier, {
      adminAccess: maintenancePolicy.enabled() && maintenancePolicy.hasAdminLane(req)
    });
    return res.apiSuccess(null, 200, "auth.password_reset_sent");
  } catch (error) {
    return next(error);
  }
});

// POST /api/auth/password/reset — đặt lại mật khẩu bằng token gửi qua email (hạn 30 phút).
router.post("/password/reset", sensitiveLimiter, async (req, res, next) => {
  try {
    const { confirmPassword } = req.body || {};
    const token = validation.text(req.body?.token, { min: 1, max: 200 });
    const password = readPassword(req.body?.password);
    if (!token || !req.body?.password) return res.apiError(400, "auth.reset_fields_required");
    if (!password)
      return res.apiError(400, "auth.password_min", { min: require("../services/passwordPolicy").MIN_CHARS });
    if (confirmPassword !== undefined && password !== confirmPassword)
      return res.apiError(400, "auth.password_mismatch");
    // resetPassword tự resolve chủ sở hữu token để chính sách mật khẩu so được với
    // email/username mà không lộ thông tin qua phản hồi lỗi.
    const ok = await authService.resetPassword(token, password);
    if (!ok) return res.apiError(400, "auth.reset_token_invalid");
    return res.apiSuccess(null, 200, "auth.password_changed");
  } catch (error) {
    return next(error);
  }
});

// POST /api/auth/2fa/setup — sinh secret tạm + QR code để quét bằng app authenticator.
router.post("/2fa/setup", middleware.auth, sensitiveLimiter, async (req, res, next) => {
  try {
    const result = await authService.beginTwoFactorSetup(req.user._id);
    return res.apiSuccess(result);
  } catch (error) {
    return next(error);
  }
});

// POST /api/auth/2fa/confirm — xác nhận mã 6 số, kích hoạt 2FA và trả về mã khôi phục (chỉ 1 lần).
router.post("/2fa/confirm", middleware.auth, sensitiveLimiter, async (req, res, next) => {
  try {
    const result = await authService.confirmTwoFactorSetup(req.user._id, req.body.code, req.authSessionId);
    if (!result) return res.apiError(400, "auth.two_factor_invalid");
    await services.userActivity.recordRequest(req.user._id, "two_factor_enabled", req, {
      sessionId: String(req.authSessionId || "")
    });
    return res.apiSuccess(result, 200, "auth.two_factor_enabled");
  } catch (error) {
    return next(error);
  }
});

// POST /api/auth/2fa/disable — tắt 2FA, yêu cầu nhập mã hiện tại để xác thực.
router.post("/2fa/disable", middleware.auth, sensitiveLimiter, async (req, res, next) => {
  try {
    const ok = await authService.disableTwoFactor(req.user._id, req.body.code, req.authSessionId);
    if (!ok) return res.apiError(400, "auth.two_factor_invalid");
    await services.userActivity.recordRequest(req.user._id, "two_factor_disabled", req, {
      sessionId: String(req.authSessionId || "")
    });
    return res.apiSuccess(null, 200, "auth.two_factor_disabled");
  } catch (error) {
    return next(error);
  }
});

// Bảo mật đăng nhập: chỉ chính chủ xem lịch sử và phê duyệt yêu cầu.
router.get("/table-presentation", middleware.auth, async (req, res) => {
  const tablePresentation = require("../services/tablePresentation");
  const table = req.query.table;
  if (tablePresentation.grant(table) !== null) throw new (require("../services/appError"))(403, "errors.forbidden");
  res.set("Cache-Control", "private, no-store");
  const { value } = await tablePresentation.get();
  return res.apiSuccess(tablePresentation.resolve(value, table));
});

router.get("/login-security", middleware.auth, async (req, res, next) => {
  try {
    res.set("Cache-Control", "private, no-store");
    return res.apiSuccess(await services.loginSecurity.overview(req.user._id, req.authSessionId));
  } catch (error) {
    return next(error);
  }
});
router.patch("/login-security", middleware.auth, sensitiveLimiter, async (req, res, next) => {
  try {
    const result = await services.loginSecurity.settings(req.user._id, req.body);
    await services.userActivity.recordRequest(req.user._id, "security_settings_changed", req, {
      loginAlerts: result.loginAlerts,
      loginApproval: result.loginApproval
    });
    return res.apiSuccess(result);
  } catch (error) {
    return next(error);
  }
});
router.get("/login-approvals/:id/location", middleware.auth, async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  if (!req.authSessionId) return res.apiError(403, "errors.forbidden");
  return res.apiSuccess(await services.loginSecurity.approvalLocation(req.user._id, req.params.id, req.lang));
});
router.post("/login-approvals/:id/decision", middleware.auth, sensitiveLimiter, async (req, res, next) => {
  try {
    if (!req.authSessionId) return res.apiError(403, "errors.forbidden");
    validation.objectId(req.params.id);
    if (typeof req.body?.approve !== "boolean") return res.apiError(400, "errors.validation");
    const result = await services.loginSecurity.decide(req.user._id, req.params.id, req.body.approve);
    await services.userActivity.recordRequest(
      req.user._id,
      req.body.approve ? "login_approved" : "login_rejected",
      req,
      {
        approvalId: req.params.id,
        targetIp: result.ip || "",
        targetDeviceLabel: result.deviceLabel,
        targetUserAgent: result.userAgent || ""
      }
    );
    return res.apiSuccess(result);
  } catch (error) {
    return next(error);
  }
});
router.delete("/sessions", middleware.auth, sensitiveLimiter, async (req, res) => {
  if (!req.authSessionId) return res.apiError(403, "errors.forbidden");
  const result = await services.accountControl.revokeSessions(req.user._id);
  await services.userActivity.recordRequest(req.user._id, "sessions_revoked", req, result);
  clearSessionCookies(res);
  csrf.rotateToken(req, res);
  return res.apiSuccess({ ...result, current: true }, 200, "login_security.all_signed_out");
});

router.patch("/email", middleware.auth, sensitiveLimiter, recentAuth, async (req, res) => {
  const user = await require("../services/adminEmail").change(req, req.user._id, req.body?.email);
  return res.apiSuccess({ user }, 200, "profile.email_updated");
});

router.delete("/sessions/:id", middleware.auth, sensitiveLimiter, async (req, res, next) => {
  try {
    if (!req.authSessionId) return res.apiError(403, "errors.forbidden");
    validation.objectId(req.params.id);
    const revoked = await services.loginSecurity.revokeDeviceSession(req.user._id, req.params.id);
    const current = String(req.authSessionId) === revoked.id;
    await services.userActivity.recordRequest(req.user._id, "session_revoked", req, {
      sessionId: revoked.id,
      targetIp: revoked.ip || "",
      targetDeviceLabel: revoked.deviceLabel,
      targetUserAgent: revoked.userAgent || "",
      currentSession: current
    });
    if (current) {
      clearSessionCookies(res);
      csrf.rotateToken(req, res);
    }
    return res.apiSuccess({ current });
  } catch (error) {
    return next(error);
  }
});
// Người đang đăng nhập dùng challenge riêng; tuyệt đối chưa cấp cookie khi đang chờ.
router.post("/login/approval", authLimiter, async (req, res, next) => {
  try {
    const result = await services.loginSecurity.finish(req.body?.challenge, req.body?.code, req);
    if (result.requiresLoginApproval) return res.apiSuccess(result);
    if (maintenancePolicy.enabled() && maintenancePolicy.hasAdminLane(req) && result.user.role !== "admin")
      return res.apiError(403, "maintenance.admin_only");
    const session = await authService.createSession(result.user, req, {
      passkeyId: result.passkeyId,
      credentialVerified: result.credentialVerified
    });
    const redirect = loginRedirect(result.user, req.body?.redirect);
    await bindTrustedLoginDevice(result.user, req, res, session);
    csrf.rotateToken(req, res);
    res.cookie(
      sessionCookieName(),
      session.token,
      sessionCookieOptions(req.body?.remember === true, session.expiresAt)
    );
    if (result.user.role === "admin") maintenancePolicy.clearAdminLane(res);
    return res.apiSuccess({ user: authService.publicUser(result.user), redirect });
  } catch (error) {
    return next(error);
  }
});

module.exports = router;

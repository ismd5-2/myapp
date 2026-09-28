const express = require("express");
const authService = require("../services/auth");
const middleware = require("../middleware");
const { getAuthToken } = require("../middleware/token");
const rateLimit = require("../middleware/rateLimit");
const maintenancePolicy = require("../services/maintenancePolicy");
const emailTemplates = require("../services/emailTemplates");
const logger = require("../services/logger");

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 30, scope: "auth" });
const sensitiveLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 10, scope: "auth-sensitive" });

const router = express.Router();

router.post("/register", authLimiter, async (req, res, next) => {
  try {
    const {
      name,
      username,
      email,
      password,
      confirmPassword
    } = req.body;

    if (!email || !password || (!name && !username)) {
      return res.apiError(
        400,
        "auth.required_register_fields"
      );
    }

    if (password.length < 8) {
      return res.apiError(
        400,
        "auth.password_min", { min: 8 }
      );
    }

    if (
      confirmPassword !== undefined &&
      password !== confirmPassword
    ) {
      return res.apiError(400, "auth.password_mismatch");
    }

    const user = await authService.register({
      name,
      username,
      email,
      password
    });

    if (require("../services/email").smtpSettings().host) {
      emailTemplates.send("welcome", user.email, { name: user.name || user.username || "" })
        .catch(error => logger.warn("email.welcome_failed", { error }));
    }
    return res.apiSuccess({ user }, 201);
  } catch (error) {
    return next(error);
  }
});

router.post("/login", authLimiter, async (req, res, next) => {
  try {
    const identifier =
      req.body.identifier ||
      req.body.username ||
      req.body.email;
    const { password } = req.body;

    if (!identifier || !password) {
      return res.apiError(
        400,
        "auth.login_fields_required"
      );
    }

    const user = await authService.authenticate(
      identifier,
      password
    );

    if (!user) {
      return res.apiError(
        401,
        "auth.invalid_credentials"
      );
    }

    if (maintenancePolicy.enabled() && maintenancePolicy.hasAdminLane(req) && user.role !== "admin") {
      return res.apiError(403, "maintenance.admin_only");
    }

    if (user.settings?.f2a?.active) {
      return res.apiSuccess({
        requiresTwoFactor: true,
        challenge: await authService.createTwoFactorChallenge(user)
      });
    }

    const { token, expiresAt } =
      await authService.createSession(user, req);

    res.cookie("auth_token", token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      expires: expiresAt
    });
    if (user.role === "admin") maintenancePolicy.clearAdminLane(res);

    return res.apiSuccess({
      user: authService.publicUser(user)
    });
  } catch (error) {
    return next(error);
  }
});

router.post("/logout", async (req, res, next) => {
  try {
    const token = getAuthToken(req);
    await authService.revokeSession(token);

    res.clearCookie("auth_token", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax"
    });

    return res.apiSuccess(null);
  } catch (error) {
    return next(error);
  }
});

router.get("/me", middleware.auth, (req, res) => {
  return res.apiSuccess({ user: req.user });
});

router.patch("/profile", middleware.auth, async (req, res, next) => {
  try {
    const user = await authService.updateProfile(req.user._id, { name: req.body.name });
    return res.apiSuccess({ user }, 200, "profile.updated");
  } catch (error) { return next(error); }
});

router.post("/avatar", middleware.auth, async (req, res, next) => {
  try {
    const user = await authService.updateAvatar(req.user._id, req.body.data);
    return res.apiSuccess({ user }, 200, "profile.avatar_updated");
  } catch (error) { return next(error); }
});

router.post("/password/change", middleware.auth, sensitiveLimiter, async (req, res, next) => {
  try {
    const { currentPassword, newPassword, confirmPassword } = req.body;
    if (!currentPassword || !newPassword) return res.apiError(400, "auth.change_password_fields_required");
    if (newPassword.length < 8) return res.apiError(400, "auth.password_min", { min: 8 });
    if (confirmPassword !== undefined && newPassword !== confirmPassword) return res.apiError(400, "auth.password_mismatch");
    await authService.changePassword(req.user._id, currentPassword, newPassword, req.authSessionId);
    return res.apiSuccess(null, 200, "auth.password_changed_current_session");
  } catch (error) { return next(error); }
});

router.post(
  "/api-keys",
  middleware.auth,
  async (req, res, next) => {
    try {
      const result = await authService.createApiKey(
        req.user._id,
        req.body.name
      );

      return res.apiSuccess(
        {
          ...result,
          notice: req.t("auth.api_key_notice")
        },
        201
      );
    } catch (error) {
      return next(error);
    }
  }
);


router.post("/login/2fa", sensitiveLimiter, async (req, res, next) => {
  try {
    const { challenge, code } = req.body;
    if (!challenge || !code) return res.apiError(400, "auth.two_factor_fields_required");
    const result = await authService.completeTwoFactorLogin(challenge, code, req);
    if (!result) return res.apiError(401, "auth.two_factor_invalid");
    if (maintenancePolicy.enabled() && maintenancePolicy.hasAdminLane(req) && result.user.role !== "admin") {
      return res.apiError(403, "maintenance.admin_only");
    }
    res.cookie("auth_token", result.token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      expires: result.expiresAt
    });
    if (result.user.role === "admin") maintenancePolicy.clearAdminLane(res);
    return res.apiSuccess({ user: authService.publicUser(result.user) });
  } catch (error) {
    if (error.name === "JsonWebTokenError" || error.name === "TokenExpiredError") {
      return res.apiError(401, "auth.two_factor_challenge_invalid");
    }
    return next(error);
  }
});

router.post("/email/verification/send", middleware.auth, async (req, res, next) => {
  try {
    const user = await require("../models/User").findById(req.user._id);
    if (user.emailVerification?.verified) return res.apiSuccess(null, 200, "auth.email_already_verified");
    await authService.sendVerificationEmail(user);
    return res.apiSuccess(null, 200, "auth.verification_sent");
  } catch (error) { return next(error); }
});

router.post("/email/verification/confirm", async (req, res, next) => {
  try {
    if (!req.body.token) return res.apiError(400, "auth.verification_token_required");
    const ok = await authService.verifyEmail(req.body.token);
    if (!ok) return res.apiError(400, "auth.verification_token_invalid");
    return res.apiSuccess(null, 200, "auth.email_verified");
  } catch (error) { return next(error); }
});

router.post("/password/forgot", sensitiveLimiter, async (req, res, next) => {
  try {
    const identifier = req.body.identifier || req.body.email || req.body.username;
    if (!identifier) return res.apiError(400, "auth.identifier_required");
    await authService.requestPasswordReset(identifier, { adminAccess: maintenancePolicy.enabled() && maintenancePolicy.hasAdminLane(req) });
    return res.apiSuccess(null, 200, "auth.password_reset_sent");
  } catch (error) { return next(error); }
});

router.post("/password/reset", sensitiveLimiter, async (req, res, next) => {
  try {
    const { token, password, confirmPassword } = req.body;
    if (!token || !password) return res.apiError(400, "auth.reset_fields_required");
    if (password.length < 8) return res.apiError(400, "auth.password_min", { min: 8 });
    if (confirmPassword !== undefined && password !== confirmPassword) return res.apiError(400, "auth.password_mismatch");
    const ok = await authService.resetPassword(token, password);
    if (!ok) return res.apiError(400, "auth.reset_token_invalid");
    return res.apiSuccess(null, 200, "auth.password_changed");
  } catch (error) { return next(error); }
});

router.post("/2fa/setup", middleware.auth, async (req, res, next) => {
  try {
    const result = await authService.beginTwoFactorSetup(req.user._id);
    return res.apiSuccess(result);
  } catch (error) { return next(error); }
});

router.post("/2fa/confirm", middleware.auth, async (req, res, next) => {
  try {
    const result = await authService.confirmTwoFactorSetup(req.user._id, req.body.code, req.authSessionId);
    if (!result) return res.apiError(400, "auth.two_factor_invalid");
    return res.apiSuccess(result, 200, "auth.two_factor_enabled");
  } catch (error) { return next(error); }
});

router.post("/2fa/disable", middleware.auth, async (req, res, next) => {
  try {
    const ok = await authService.disableTwoFactor(req.user._id, req.body.code, req.authSessionId);
    if (!ok) return res.apiError(400, "auth.two_factor_invalid");
    return res.apiSuccess(null, 200, "auth.two_factor_disabled");
  } catch (error) { return next(error); }
});

module.exports = router;

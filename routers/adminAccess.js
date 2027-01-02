const router = require("express").Router();
const trust = require("../services/adminDeviceTrust");
const permissions = require("../services/adminPermissions");
const passkeys = require("../services/passkeys");
const auth = require("../services/auth");
const audit = require("../services/audit");
const AppError = require("../services/appError");
const AuthSession = require("../models/AuthSession");
const { ACTION_WINDOW_MS, fresh, optional } = require("../middleware/adminAction");
const rateLimit = require("../middleware/rateLimit");

router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  if (!permissions.any(req.user)) return next(new AppError(403, "errors.forbidden"));
  next();
});
const verifyLimiter = rateLimit({
  windowMs: 15 * 60000,
  max: 30,
  scope: "admin-device-verification",
  keyBy: req => String(req.user._id)
});
router.use((req, res, next) => (req.method === "GET" ? next() : verifyLimiter(req, res, next)));
router.use(async (req, _res, next) => {
  if (req.method === "POST" && ["/password", "/passkey/verify"].includes(req.path))
    req.adminVerificationVersion = await trust.verificationVersion(req);
  next();
});
router.get("/status", async (req, res) => {
  const verified = await trust.authorize(req, res);
  res.apiSuccess({
    verified,
    refreshSocket: req.adminDeviceEnrolled === true,
    reauthRequired: req.adminActionContext?.reauthRequired !== false,
    passkey: !verified && (await passkeys.availableFor(req)),
    twoFactor: req.user.settings?.f2a?.active === true
  });
});
// Step-up is separate from device enrollment and never rotates the device cookie.
router.use("/action", async (req, res, next) => {
  if (!(await trust.authorize(req, res)) || !req.adminActionContext) throw new AppError(403, "admin_device.required");
  next();
});
router.get("/action/status", async (req, res) => {
  const recent = fresh(req);
  res.apiSuccess({
    recent,
    credentialRecent: recent || req.adminActionContext.credentialRecent === true,
    reauthRequired: req.adminActionContext.reauthRequired !== false,
    passwordAvailable: req.user.passwordSet !== false,
    passkey: await passkeys.availableFor(req),
    twoFactor: req.user.settings?.f2a?.active === true
  });
});
// Switching from On to Off requires an actual, unexpired Admin verification.
router.put("/action/policy", async (req, res) => {
  const required = req.body?.required;
  if (typeof required !== "boolean") throw new AppError(400, "admin_device.policy_invalid");
  if (!required && optional(req)) return res.apiSuccess({ reauthRequired: false });
  if (!required && !fresh(req)) throw new AppError(403, "auth.reauthentication_required");
  const { device, version, at } = req.adminActionContext;
  await audit.transaction(
    req,
    { action: "admin.action_policy", resource: "auth", target: String(req.authSessionId), metadata: { required } },
    async ({ session }) => {
      const result = await AuthSession.updateOne(
        {
          _id: req.authSessionId,
          user: req.user._id,
          revokedAt: null,
          expiresAt: { $gt: new Date() },
          adminDevice: device,
          adminTrustVersion: version === undefined ? { $exists: false } : version,
          ...(!required ? { adminActionAt: { $eq: at, $gt: new Date(Date.now() - ACTION_WINDOW_MS) } } : {})
        },
        { $set: { adminReauthRequired: required } },
        { session }
      );
      if (result.matchedCount !== 1) throw new AppError(403, "admin_device.required");
    }
  );
  res.apiSuccess({ reauthRequired: required });
});
router.post("/action/passkey/options", async (req, res) =>
  res.apiSuccess(await passkeys.sessionOptions(req, "admin-action"))
);
router.post("/action/verify", async (req, res) => {
  const { device, version } = req.adminActionContext;
  const method = req.body?.method;
  if (method === "passkey") {
    await passkeys.authenticate(req.body, req, "admin-action");
  } else if (
    method === "totp" &&
    req.user.settings?.f2a?.active &&
    typeof req.body?.code === "string" &&
    /^[0-9]{6}$/.test(req.body.code)
  ) {
    const user = await auth.reauthenticate(req.user._id, req.body);
    if (!user.settings?.f2a?.active) throw new AppError(403, "auth.reauthentication_required");
  } else throw new AppError(403, "auth.reauthentication_required");
  const verifiedAt = new Date();
  await audit.transaction(
    req,
    { action: "admin.action_verified", resource: "auth", target: String(req.authSessionId), metadata: { method } },
    async ({ session }) => {
      const result = await AuthSession.updateOne(
        {
          _id: req.authSessionId,
          user: req.user._id,
          revokedAt: null,
          expiresAt: { $gt: new Date() },
          adminDevice: device,
          adminTrustVersion: version === undefined ? { $exists: false } : version
        },
        { $set: { adminActionAt: verifiedAt } },
        { session }
      );
      if (result.matchedCount !== 1) throw new AppError(403, "admin_device.required");
    }
  );
  res.apiSuccess({ recent: true });
});
async function complete(req, res, method) {
  const verifiedAt = new Date();
  const receipt = await audit.record(req, {
    action: "admin.device_trusted",
    resource: "auth",
    target: String(req.authSessionId),
    after: { method }
  });
  if (!receipt) throw new AppError(503, "errors.service_unavailable");
  if (!(await trust.trust(req, res, req.adminVerificationVersion, verifiedAt)))
    throw new AppError(403, "admin_device.required");
  res.apiSuccess({ verified: true });
}
router.post("/password", async (req, res) => {
  await auth.reauthenticate(req.user._id, req.body);
  await complete(req, res, "password");
});
router.post("/passkey/options", async (req, res) => res.apiSuccess(await passkeys.sessionOptions(req, "admin")));
router.post("/passkey/verify", async (req, res) => {
  await passkeys.authenticate(req.body, req, "admin");
  await complete(req, res, "passkey");
});
router.post("/forget", async (req, res) => {
  if (!(await trust.authorize(req, res))) throw new AppError(403, "admin_device.required");
  await audit.record(req, { action: "admin.devices_forgotten", resource: "auth", target: String(req.user._id) });
  await trust.forget(req, res);
  res.apiSuccess({ verified: false });
});
module.exports = router;

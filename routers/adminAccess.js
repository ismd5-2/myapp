const router = require("express").Router();
const trust = require("../services/adminDeviceTrust");
const permissions = require("../services/adminPermissions");
const passkeys = require("../services/passkeys");
const auth = require("../services/auth");
const audit = require("../services/audit");
const AppError = require("../services/appError");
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
  const verified = await trust.authorize(req, res, { fresh: true });
  const data = verified ? null : await passkeys.list(req.user._id);
  res.apiSuccess({
    verified,
    refreshSocket: req.adminDeviceEnrolled === true,
    passkey: Boolean(data?.available && data.items.length),
    twoFactor: req.user.settings?.f2a?.active === true
  });
});
async function complete(req, res, method) {
  const receipt = await audit.record(req, {
    action: "admin.device_trusted",
    resource: "auth",
    target: String(req.authSessionId),
    after: { method }
  });
  if (!receipt) throw new AppError(503, "errors.service_unavailable");
  if (!(await trust.trust(req, res, req.adminVerificationVersion))) throw new AppError(403, "admin_device.required");
  res.apiSuccess({ verified: true });
}
router.post("/password", async (req, res) => {
  await auth.reauthenticate(req.user._id, req.body);
  await complete(req, res, "password");
});
router.post("/passkey/options", async (req, res) => res.apiSuccess(await passkeys.adminOptions(req)));
router.post("/passkey/verify", async (req, res) => {
  await passkeys.authenticate(req.body, req, true);
  await complete(req, res, "passkey");
});
router.post("/forget", async (req, res) => {
  if (!(await trust.authorize(req, res))) throw new AppError(403, "admin_device.required");
  await audit.record(req, { action: "admin.devices_forgotten", resource: "auth", target: String(req.user._id) });
  await trust.forget(req, res);
  res.apiSuccess({ verified: false });
});
module.exports = router;

const express = require("express");
const services = require("../services");
const rateLimit = require("../middleware/rateLimit");
const router = express.Router();
const limit = rateLimit({ windowMs: 15 * 60000, max: 20, scope: "native-captcha" });
router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
router.get("/capabilities", limit, (req, res) =>
  res.apiSuccess({
    passkeys: require("../services/nativePasskeyOrigin").available(req.get("x-native-passkey") ?? "review")
  })
);
router.post("/admin-entry", limit, (req, res) => {
  services.maintenancePolicy.openAdminLane(res);
  res.apiSuccess(null);
});
router.post("/captcha/start", limit, async (req, res) => res.apiSuccess(await services.nativeCaptcha.start(req)));
router.post("/captcha/info", limit, async (req, res) =>
  res.apiSuccess(await services.nativeCaptcha.info(req.body?.id))
);
router.post("/captcha/complete", limit, async (req, res) => {
  await services.nativeCaptcha.complete(req);
  res.apiSuccess(null);
});
module.exports = router;

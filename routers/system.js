/**
 * Router hệ thống công khai: /api/system/*
 * health/ready cho load balancer, csrf-token cho frontend, config public và đổi ngôn ngữ.
 */
const express = require("express");
const configService = require("../services/config");
const i18n = require("../services/i18n");
const health = require("../services/health");
const frontendI18n = require("../services/frontendI18n");

const router = express.Router();

router.get("/health", (req, res) => res.status(200).json(health.live()));
router.get("/ready", (req, res) => {
  const data = health.ready();
  return res.status(data.ready ? 200 : 503).json(data);
});

router.get("/csrf-token", (req, res) => {
  return res.apiSuccess({ csrfToken: req.csrfToken() });
});

router.get("/config", async (req, res) => {
  const configs = await configService.getPublic();
  const data = {};
  for (const item of configs) data[item.key] = item.value;
  return res.apiSuccess(data);
});

router.get("/languages", (req, res) => res.apiSuccess(i18n.languages().map(({ code, name }) => ({ code, name }))));
router.get("/translations.js", async (req, res) => {
  res.set({ "Cache-Control": "private, no-store", "Cross-Origin-Resource-Policy": "same-origin" });
  if (req.get("Sec-Fetch-Site") === "cross-site") return res.apiError(403, "errors.forbidden");
  const bundle = await frontendI18n.refresh(req);
  return res.type("application/javascript").send(frontendI18n.bootstrap(bundle));
});
router.get("/translations", async (req, res) => {
  res.set("Cache-Control", "no-store");
  if (req.query.scope === "push")
    return res.apiSuccess({
      lang: req.lang,
      messages: i18n.bundle(req.lang, [
        "frontend.notifications.new_notification",
        "frontend.notifications.open_app_to_read"
      ])
    });
  return res.apiSuccess(await frontendI18n.refresh(req));
});

router.post("/language", (req, res) => {
  const rawLang = String(req.body?.lang || "").trim();
  const lang = i18n.normalize(rawLang, null);
  if (!lang) {
    return res.apiError(400, "system.unsupported_language");
  }

  res.cookie("lang", lang, {
    httpOnly: false,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 365 * 24 * 60 * 60 * 1000,
    path: "/"
  });

  return res.apiSuccess({ lang });
});

module.exports = router;

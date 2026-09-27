const express =
require("express");

const middleware =
require("../middleware");

const maintenancePolicy =
require("../services/maintenancePolicy");

const {
page
} = require("../services/view");

const router =
express.Router();

// ================================
// LANGUAGE
// ================================

router.get("/change-language", (req, res) => {
  const i18n = require("../services/i18n");
  const rawLang = req.query.lang ?? req.query.locale;
  const lang = i18n.normalize(typeof rawLang === "string" ? rawLang : "", null);

  if (!lang) {
    return res.redirect("/");
  }

  res.cookie("lang", lang, {
    httpOnly: false,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 365 * 24 * 60 * 60 * 1000,
    path: "/"
  });

  let redirect = "/";
  const referer = req.get("referer");
  if (referer) {
    try {
      const url = new URL(referer);
      if (url.host === req.get("host") && url.protocol === req.protocol + ":") {
        redirect = url.pathname + url.search + url.hash;
      }
    } catch {}
  }

  return res.redirect(redirect);
});

// ================================
// HOME
// ================================

router.get(
  "/",
  page("home", req => req.t("pages.home_title"))
);

// ================================
// LOGIN
// ================================

router.get(
"/auth/login",
(req, res, next) => {

if (req.user && !(maintenancePolicy.enabled() && maintenancePolicy.hasAdminLane(req) && req.user.role !== "admin")) {
  return res.redirect(
    "/"
  );
}

next();

},
page(
"login",
req => `${req.t("pages.login_title")} - ${process.env.APP_NAME || "Application"}`,
{
redirect: (
req
) => {

    const value =
      req.query.redirect;

    if (
      typeof value !==
      "string"
    ) {
      return "/";
    }

    if (
      !value.startsWith("/") ||
      value.startsWith("//")
    ) {
      return "/";
    }

    return value;
  }
}

)
);


// ================================
// REGISTER
// ================================

router.get(
  "/auth/register",
  (req, res, next) => req.user ? res.redirect("/") : next(),
  page("register", req => `${req.t("pages.register_title")} - ${process.env.APP_NAME || "Application"}`)
);

// ================================
// AUTH SUPPORT PAGES
// ================================

router.get(
  "/auth/forgot-password",
  (req, res, next) => req.user && !(maintenancePolicy.enabled() && maintenancePolicy.hasAdminLane(req) && req.user.role !== "admin") ? res.redirect("/") : next(),
  page("forgot-password", req => `${req.t("pages.forgot_title")} - ${process.env.APP_NAME || "Application"}`, { mode: "forgot" })
);

router.get(
  "/auth/reset-password",
  (req, res, next) => req.user && !(maintenancePolicy.enabled() && maintenancePolicy.hasAdminLane(req) && req.user.role !== "admin") ? res.redirect("/") : next(),
  page("reset-password", req => `${req.t("pages.reset_title")} - ${process.env.APP_NAME || "Application"}`, {
    mode: "reset",
    token: req => typeof req.query.token === "string" ? req.query.token : ""
  })
);

router.get(
  "/auth/verify-email",
  page("verify-email", req => `${req.t("pages.verify_email")} - ${process.env.APP_NAME || "Application"}`, {
    token: req => typeof req.query.token === "string" ? req.query.token : ""
  })
);

// ================================
// LEGACY AUTH URL COMPATIBILITY
// ================================

const redirectLegacyAuth = target => (req, res) => {
  const query = req.originalUrl.includes("?")
    ? req.originalUrl.slice(req.originalUrl.indexOf("?"))
    : "";
  return res.redirect(308, target + query);
};

router.get("/login", redirectLegacyAuth("/auth/login"));
router.get("/register", redirectLegacyAuth("/auth/register"));
router.get("/forgot-password", redirectLegacyAuth("/auth/forgot-password"));
router.get("/reset-password", redirectLegacyAuth("/auth/reset-password"));
router.get("/verify-email", redirectLegacyAuth("/auth/verify-email"));

// ================================
// PROFILE
// ================================

router.get(
"/profile",
middleware.pageAuth,
page(
"profile",
req => `${req.t("pages.profile_title")} - ${process.env.APP_NAME || "Application"}`,
{
  initialAccountTab: req => req.query.tab === "security" ? "security" : "profile"
}
)
);

// ================================
// SETTINGS
// ================================

router.get(
  "/settings",
  middleware.pageAuth,
  (req, res) => res.redirect(302, "/profile?tab=security")
);

// ================================
// ADMIN
// ================================

router.get(
  "/admin",
  middleware.pageAuth,
  middleware.admin,
  page("admin", req => `${req.t("pages.admin_title")} - ${process.env.APP_NAME || "Application"}`)
);

module.exports =
router;

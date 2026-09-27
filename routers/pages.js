const express =
require("express");

const middleware =
require("../middleware");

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
"/login",
(req, res, next) => {

if (req.user) {
  return res.redirect(
    "/"
  );
}

next();

},
page(
"login",
req => `${req.t("pages.login_title")} - QuangIT`,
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
  "/register",
  (req, res, next) => req.user ? res.redirect("/") : next(),
  page("register", req => `${req.t("pages.register_title")} - QuangIT`)
);

// ================================
// AUTH SUPPORT PAGES
// ================================

router.get(
  "/forgot-password",
  (req, res, next) => req.user ? res.redirect("/") : next(),
  page("forgot-password", req => `${req.t("pages.forgot_title")} - QuangIT`)
);

router.get(
  "/reset-password",
  (req, res, next) => req.user ? res.redirect("/") : next(),
  page("reset-password", req => `${req.t("pages.reset_title")} - QuangIT`, {
    token: req => typeof req.query.token === "string" ? req.query.token : ""
  })
);

router.get(
  "/verify-email",
  page("verify-email", req => `${req.t("pages.verify_email")} - QuangIT`, {
    token: req => typeof req.query.token === "string" ? req.query.token : ""
  })
);

// ================================
// PROFILE
// ================================

router.get(
"/profile",
middleware.pageAuth,
page(
"profile",
req => `${req.t("pages.profile_title")} - QuangIT`
)
);

// ================================
// SETTINGS
// ================================

router.get(
"/settings",
middleware.pageAuth,
page(
"settings",
req => `${req.t("pages.settings_title")} - QuangIT`
)
);

// ================================
// ADMIN
// ================================

router.get(
  "/admin",
  middleware.pageAuth,
  middleware.admin,
  page("admin", req => `${req.t("pages.admin_title")} - QuangIT`)
);

module.exports =
router;

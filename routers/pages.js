/**
 * Router các TRANG web (SSR) — không phải API.
 *
 * Bản đồ đường dẫn:
 *   /                        Trang chủ (công khai)
 *   /change-language         Đổi ngôn ngữ rồi quay lại trang trước
 *   /auth/login              Đăng nhập (đã đăng nhập thì về trang được yêu cầu hoặc /)
 *   /auth/register           Đăng ký
 *   /auth/forgot-password    Quên mật khẩu
 *   /auth/reset-password     Đặt lại mật khẩu (nhận ?token=)
 *   /auth/verify-email       Xác minh email (nhận ?token=)
 *   /login, /register, ...   Đường dẫn cũ -> redirect 308 sang /auth/*
 *   /profile                 Hồ sơ cá nhân (cần đăng nhập), ?tab=security mở tab Bảo mật
 *   /settings                Đường dẫn cũ -> /profile?tab=security
 *   /admin                   Trang quản trị (cần đăng nhập + quyền admin)
 *
 * Ghi chú bảo mật: mọi giá trị redirect lấy từ query/referer đều phải là đường dẫn
 * nội bộ (bắt đầu bằng "/" và không bắt đầu bằng "//") để chống open redirect.
 */
const express = require("express");
const middleware = require("../middleware");
const maintenancePolicy = require("../services/maintenancePolicy");
const i18n = require("../services/i18n");
const loginSecurity = require("../services/loginSecurity");
const safeLoginRedirect = require("../services/loginRedirect");
const { publicCaptchaSettings } = require("../services/loginMethodsSettings");
const { page } = require("../services/view");

const router = express.Router();
const realtimeApps = require("../services/realtimeApps/policy");
const permissions = require("../services/permissionEngine");
router.get("/realtime", middleware.pageAuth, (req, res, next) => {
  const staff = req.query.admin === "1";
  if (!realtimeApps.configured || !(staff ? permissions.can(req.user, "api.read") : realtimeApps.permitted(req.user)))
    return res.sendStatus(403);
  if (staff) return res.redirect("/admin?tab=core&coreTab=pusher");
  return page("realtime/content", req.t("rt.title"))(req, res, next);
});

router.get(
  "/open-api",
  page("docs/open-api", req => req.t("open_api.title"), {
    specification: require("../services/coreApiSpec")
  })
);

// Authenticated mobile home is separate from the public website homepage.
router.get(
  "/app",
  middleware.pageAuth,
  page("mobile/home", req => req.t("mobile.home_title"))
);

router.get(
  "/wallet",
  middleware.pageAuth,
  page("wallet/content", req => req.t("wallet.my_wallet"), { returnToShop: req => req.query.return === "shop" })
);

router.get(
  "/wallet/deposits",
  middleware.pageAuth,
  page("wallet/deposits", req => req.t("deposits.title"), { returnToShop: req => req.query.return === "shop" })
);

router.use("/support", require("./supportCenter"));

router.get(
  "/shop",
  middleware.pageAuth,
  page("shop/content", req => req.t("shop.title"))
);

router.get(
  "/affiliate",
  middleware.pageAuth,
  page("affiliate/content", req => req.t("affiliate.title"))
);

router.get("/auth/native-captcha", async (req, res) => {
  const view = require("../services/view");
  res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
  res.send(await view.renderPage("auth/native-captcha", view.commonData(req)));
});

const appName = () => process.env.APP_NAME || "ISMD5";
const title = (req, key) => `${req.t(key)} - ${appName()}`;

/**
 * Trong lúc bảo trì, người dùng thường (không phải admin) vẫn phải xem được trang
 * đăng nhập để admin có thể đăng nhập; vì vậy không redirect họ về trang chủ.
 */
function shouldRedirectAuthenticated(req) {
  if (!req.user) return false;
  const maintenanceLaneForNonAdmin =
    maintenancePolicy.enabled() && maintenancePolicy.hasAdminLane(req) && req.user.role !== "admin";
  return !maintenanceLaneForNonAdmin;
}

function redirectAuthenticated(req, res, next) {
  if (req.user && req.user.emailVerification?.verified !== true) return res.redirect("/auth/verify-email");
  if (req.user?.accountControl?.forcePasswordChange === true) {
    return res.redirect("/profile?tab=security&forcePassword=1");
  }
  if (!shouldRedirectAuthenticated(req)) return next();
  return res.redirect(req.route.path === "/auth/login" ? safeLoginRedirect(req.query.redirect) : "/");
}

/** Chỉ chấp nhận đường dẫn nội bộ; mọi giá trị khác trả về "/" (chống open redirect). */
function safeInternalPath(value) {
  if (typeof value !== "string") return "/";
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\") || /[\r\n\0]/.test(value)) return "/";
  return value;
}

/** Lấy token từ query string dưới dạng chuỗi an toàn cho view. */
function queryToken(req) {
  return typeof req.query.token === "string" ? req.query.token : "";
}

// ================================
// NGÔN NGỮ
// ================================

// Lưu lựa chọn ngôn ngữ vào cookie rồi quay lại đúng trang người dùng đang xem.
router.get("/change-language", (req, res) => {
  const rawLang = req.query.lang ?? req.query.locale;
  const lang = i18n.normalize(typeof rawLang === "string" ? rawLang : "", null);

  if (!lang) return res.redirect("/");

  res.cookie("lang", lang, {
    httpOnly: false,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 365 * 24 * 60 * 60 * 1000,
    path: "/"
  });

  // Ưu tiên URL trang hiện tại được nhúng trực tiếp vào menu ngôn ngữ.
  // Referer chỉ là fallback cho link cũ/trình duyệt cũ.
  let redirect = safeInternalPath(req.query.redirect);
  const referer = req.get("referer");
  if (redirect === "/" && referer) {
    try {
      const url = new URL(referer);
      if (url.host === req.get("host") && url.protocol === `${req.protocol}:`) {
        redirect = safeInternalPath(url.pathname + url.search + url.hash);
      }
    } catch {
      /* referer không hợp lệ -> giữ mặc định "/" */
    }
  }

  return res.redirect(redirect);
});

// ================================
// TRANG CHỦ
// ================================

router.get(
  "/",
  page("home", req => req.t("pages.home_title"))
);

// ================================
// ĐIỀU KHOẢN VÀ QUYỀN RIÊNG TƯ — luôn công khai, kể cả khi chưa đăng nhập
// ================================
router.get(
  "/terms",
  page("legal/terms", req => req.t("legal.terms"))
);
router.get(
  "/privacy",
  page("legal/privacy", req => req.t("legal.privacy"))
);
router.get(
  "/about",
  page("legal/about", req => req.t("legal.about"))
);
router.get(
  "/contact",
  page("contact/content", req => req.t("contact_page.title"), { pageDescription: req => req.t("contact_page.intro") })
);
router.get("/about-us", (req, res) => res.redirect(308, "/about"));
router.get("/terms-of-service", (req, res) => res.redirect(308, "/terms"));
router.get("/privacy-policy", (req, res) => res.redirect(308, "/privacy"));

// ================================
// TRANG XÁC THỰC
// ================================

router.get(
  "/auth/login",
  redirectAuthenticated,
  page("login", req => title(req, "pages.login_title"), {
    redirect: req => safeLoginRedirect(req.query.redirect)
  })
);

router.get(
  "/auth/register",
  (req, res, next) =>
    req.user?.accountControl?.forcePasswordChange === true
      ? res.redirect("/profile?tab=security&forcePassword=1")
      : req.user
        ? res.redirect("/")
        : next(),
  page("register", req => title(req, "pages.register_title"))
);

router.get(
  "/auth/forgot-password",
  redirectAuthenticated,
  page("forgot-password", req => title(req, "pages.forgot_title"), {
    mode: "forgot",
    captchaSettings: publicCaptchaSettings
  })
);

router.get(
  "/auth/reset-password",
  redirectAuthenticated,
  page("reset-password", req => title(req, "pages.reset_title"), {
    mode: "reset",
    token: queryToken
  })
);

router.get(
  "/auth/verify-email",
  page("verify-email", req => title(req, "pages.verify_email"), {
    token: queryToken,
    verificationSent: req => req.query.sent === "1"
  })
);

// ================================
// TƯƠNG THÍCH URL CŨ
// ================================

// Redirect 308 giữ nguyên method và query (ví dụ /reset-password?token=... vẫn hoạt động).
const redirectLegacyAuth = target => (req, res) => {
  const queryIndex = req.originalUrl.indexOf("?");
  const query = queryIndex >= 0 ? req.originalUrl.slice(queryIndex) : "";
  return res.redirect(308, target + query);
};

router.get("/login", redirectLegacyAuth("/auth/login"));
router.get("/register", redirectLegacyAuth("/auth/register"));
router.get("/forgot-password", redirectLegacyAuth("/auth/forgot-password"));
router.get("/reset-password", redirectLegacyAuth("/auth/reset-password"));
router.get("/verify-email", redirectLegacyAuth("/auth/verify-email"));

// ================================
// HỒ SƠ CÁ NHÂN
// ================================

router.get(
  "/profile",
  middleware.pageAuth,
  page("profile", req => title(req, "pages.profile_title"), {
    // Tab ban đầu được render sẵn ở server; việc đổi tab sau đó dùng AJAX.
    initialAccountTab: req =>
      ["security", "notifications", "activity"].includes(req.query.tab) ? req.query.tab : "profile"
  })
);

router.get(
  "/login-approvals/:id",
  middleware.pageAuth,
  page("account/login-approval", req => title(req, "login_security.request_title"), {
    approval: req => loginSecurity.approvalDetails(req.user._id, req.params.id)
  })
);

// Đường dẫn /settings cũ nay là tab Bảo mật của trang hồ sơ.
router.get("/settings", middleware.pageAuth, (req, res) => res.redirect(302, "/profile?tab=security"));

// ================================
// QUẢN TRỊ
// ================================

router.get(
  "/admin",
  middleware.pageAuth,
  middleware.admin,
  page(
    "admin",
    req => title(req, "pages.admin_title"),
    req => ({
      pusherAccess: realtimeApps.configured &&
        permissions.can(req.user, "api.read") && {
          write: permissions.can(req.user, "api.write"),
          operate: permissions.can(req.user, "system.write")
        }
    })
  )
);

router.get("/p/:slug", async (req, res, next) => {
  try {
    const layout = require("../services/siteLayout");
    const appearance = require("../services/appearance");
    const project = await layout.publicProject();
    const { status, page: custom } = appearance.selectPage(project, req.params.slug, req.user);
    if (status === "missing") return next(new (require("../services/appError"))(404, "errors.page_not_found"));
    if (status === "login") return res.redirect("/auth/login?redirect=" + encodeURIComponent(req.originalUrl));
    return require("../services/view").content(custom.title, { pageDescription: custom.description }, () =>
      appearance.variables(custom.html, project, { user: req.user, title: custom.title })
    )(req, res, next);
  } catch (error) {
    next(error);
  }
});
module.exports = router;

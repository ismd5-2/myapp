const crypto = require("crypto");

function extra(name) {
  return String(process.env[name] || "")
    .split(/\s+/)
    .filter(Boolean);
}

function safeScriptSources(values = [], strictScript = false) {
  return values.filter(value => {
    const source = String(value || "").trim();
    if (!source || source === "'unsafe-eval'") return false;
    if (strictScript && source === "'unsafe-inline'") return false;
    return true;
  });
}

function buildPolicy({
  appearance = false,
  captcha = false,
  nonce = "",
  strictScript = false,
  allowPreview = false,
  reportUri = "/api/security/csp-report"
} = {}) {
  const configuredPreview = require("../services/codeEditorPreviewConfig").origin();
  const previewOrigin =
    allowPreview && /^https:\/\/[a-z0-9][a-z0-9.-]*\.[a-z]{2,63}$/.test(configuredPreview) ? [configuredPreview] : [];
  const custom = appearance ? globalThis.configs?.appearance_csp || {} : {};
  const sources = key => (Array.isArray(custom[key]) ? custom[key] : []);
  const captchaScript = captcha
    ? [
        "https://www.google.com/recaptcha/",
        "https://www.recaptcha.net/recaptcha/",
        "https://www.gstatic.com/recaptcha/",
        "https://challenges.cloudflare.com"
      ]
    : [];
  const scriptSources = [
    "'self'",
    ...(strictScript ? (nonce ? [`'nonce-${nonce}'`] : []) : ["'unsafe-inline'"]),
    "'report-sample'",
    ...captchaScript,
    ...safeScriptSources(extra("CSP_EXTRA_SCRIPT_SRC"), strictScript),
    ...safeScriptSources(sources("script"), strictScript)
  ];

  const directives = {
    "default-src": ["'self'"],
    "script-src": scriptSources,
    "style-src": [
      "'self'",
      "'unsafe-inline'",
      "https://fonts.googleapis.com",
      ...extra("CSP_EXTRA_STYLE_SRC"),
      ...sources("style")
    ],
    "font-src": ["'self'", "https://fonts.gstatic.com", "data:", ...sources("font")],
    "img-src": ["'self'", "data:", "blob:", ...extra("CSP_EXTRA_IMG_SRC"), ...sources("img")],
    "connect-src": [
      ...(captcha
        ? [
            "https://www.google.com/recaptcha/",
            "https://www.recaptcha.net/recaptcha/",
            "https://www.gstatic.com/recaptcha/",
            "https://challenges.cloudflare.com"
          ]
        : []),
      "'self'",
      "ws:",
      "wss:",
      ...extra("CSP_EXTRA_CONNECT_SRC"),
      ...sources("connect")
    ],
    "media-src": ["'self'", "data:", "blob:", ...sources("media")],
    "frame-src": [
      ...(captcha
        ? [
            "https://www.google.com/recaptcha/",
            "https://www.recaptcha.net/recaptcha/",
            "https://recaptcha.google.com/recaptcha/",
            "https://challenges.cloudflare.com"
          ]
        : []),
      "'self'",
      ...sources("frame")
    ],
    "worker-src": ["'self'", "blob:"],
    "manifest-src": ["'self'"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'", ...previewOrigin, ...sources("form")],
    "frame-ancestors": ["'none'"],
    ...(strictScript ? { "script-src-attr": ["'none'"] } : {})
  };

  const parts = Object.entries(directives).map(([name, values]) => `${name} ${values.join(" ")}`);
  if (reportUri) parts.push(`report-uri ${reportUri}`);
  if (process.env.NODE_ENV === "production") parts.push("upgrade-insecure-requests");
  return parts.join("; ");
}

function isMobileShellPath(pathname = "") {
  return /^\/(?:profile|addons\/manage)\/?$/.test(pathname);
}

function isStrictScriptPath(pathname = "") {
  return (
    isMobileShellPath(pathname) ||
    /^(?:\/api(?:\/|$)|\/admin(?:\/|$)|\/auth(?:\/|$)|\/profile(?:\/|$)|\/app(?:\/|$)|\/wallet(?:\/|$)|\/shop(?:\/|$)|\/affiliate(?:\/|$)|\/support(?:\/|$)|\/forgot-password(?:\/|$)|\/reset-password(?:\/|$))/.test(
      pathname
    )
  );
}

function isPublicDocumentPath(pathname = "") {
  if (/^\/(?:api|app|admin|auth|support|setup|forgot-password|reset-password|maintenance)(?:\/|$)/.test(pathname))
    return false;
  return !/\.[a-z0-9]{1,8}$/i.test(pathname);
}

const MODE = String(process.env.CSP_MODE || "enforce").toLowerCase();
const PUBLIC_REPORT_ONLY = String(process.env.CSP_PUBLIC_REPORT_ONLY || "on").toLowerCase() !== "off";

module.exports = (req, res, next) => {
  const protectedPage =
    isMobileShellPath(req.path) ||
    /^\/(?:api|app|admin|auth|wallet|shop|affiliate|support|setup|reset-password|forgot-password|maintenance)(?:\/|$)/.test(
      req.path
    );
  const strictScript = isStrictScriptPath(req.path);
  const supportCaptchaPage = /^\/support\/access\/?$/i.test(req.path);
  const nonce = crypto.randomBytes(18).toString("base64");

  req.cspNonce = nonce;
  res.locals.cspNonce = nonce;

  const policy = buildPolicy({
    appearance: !protectedPage,
    allowPreview: /^\/admin\/?$/i.test(req.path),
    captcha:
      (supportCaptchaPage || /^\/auth\/(?:login|register|forgot-password|native-captcha)\/?$/i.test(req.path)) &&
      globalThis.configs?.login_captcha_enabled === true,
    nonce,
    strictScript
  });

  res.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    // Explicit user gesture + browser grant are still required; other routes deny camera.
    "Permissions-Policy": /^\/addons\/developer-toolbox\/?$/.test(req.path)
      ? "camera=(self), microphone=(self), geolocation=()"
      : "camera=(), microphone=(), geolocation=()",
    "Cross-Origin-Opener-Policy": "same-origin",
    // Contact can run its own published JS. Cross this boundary with a fresh document.
    "X-App-CSP-Scope": /^\/contact\/?$/i.test(req.path)
      ? "contact"
      : supportCaptchaPage
        ? "support-access"
        : strictScript
          ? isMobileShellPath(req.path)
            ? "protected"
            : req.path.startsWith("/profile/")
              ? "profile"
              : "protected"
          : "appearance"
  });

  if (MODE === "report-only") {
    res.set("Content-Security-Policy-Report-Only", policy);
  } else if (MODE !== "off") {
    res.set("Content-Security-Policy", policy);

    if (PUBLIC_REPORT_ONLY && isPublicDocumentPath(req.path)) {
      res.set(
        "Content-Security-Policy-Report-Only",
        buildPolicy({
          appearance: true,
          nonce,
          strictScript: true
        })
      );
    }
  }

  if (process.env.NODE_ENV === "production")
    res.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");

  next();
};

module.exports.buildPolicy = buildPolicy;
module.exports.isStrictScriptPath = isStrictScriptPath;
module.exports.safeScriptSources = safeScriptSources;

/** Security headers for both dynamic and static responses. */
function extra(name) {
  return String(process.env[name] || "")
    .split(/\s+/)
    .filter(Boolean);
}
function buildPolicy({ appearance = false, captcha = false } = {}) {
  const custom = appearance ? globalThis.configs?.appearance_csp || {} : {};
  const sources = key => (Array.isArray(custom[key]) ? custom[key] : []);
  const directives = {
    "default-src": ["'self'"],
    "script-src": [
      "'self'",
      "'unsafe-inline'",
      "'unsafe-eval'",
      ...(captcha
        ? [
            "https://www.google.com/recaptcha/",
            "https://www.gstatic.com/recaptcha/",
            "https://challenges.cloudflare.com"
          ]
        : []),
      ...extra("CSP_EXTRA_SCRIPT_SRC"),
      ...sources("script")
    ],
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
    "form-action": ["'self'", ...sources("form")],
    "frame-ancestors": ["'none'"]
  };
  const parts = Object.entries(directives).map(([name, values]) => `${name} ${values.join(" ")}`);
  if (process.env.NODE_ENV === "production") parts.push("upgrade-insecure-requests");
  return parts.join("; ");
}
const MODE = String(process.env.CSP_MODE || "enforce").toLowerCase();
module.exports = (req, res, next) => {
  const protectedPage = /^\/(?:api|admin|auth|setup|reset-password|forgot-password|maintenance)(?:\/|$)/.test(req.path);
  const policy = buildPolicy({
    appearance: !protectedPage,
    captcha: /^\/auth\/(?:login|register)\/?$/.test(req.path) && globalThis.configs?.login_captcha_enabled === true
  });
  res.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Cross-Origin-Opener-Policy": "same-origin"
  });
  if (MODE === "report-only") res.set("Content-Security-Policy-Report-Only", policy);
  else if (MODE !== "off") res.set("Content-Security-Policy", policy);
  if (process.env.NODE_ENV === "production")
    res.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  next();
};
module.exports.buildPolicy = buildPolicy;

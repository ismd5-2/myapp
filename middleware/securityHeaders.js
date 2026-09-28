/** Security headers for both dynamic and static responses. */
function extra(name) {
  return String(process.env[name] || "")
    .split(/\s+/)
    .filter(Boolean);
}
function buildPolicy() {
  const directives = {
    "default-src": ["'self'"],
    "script-src": ["'self'", "'unsafe-inline'", "'unsafe-eval'", ...extra("CSP_EXTRA_SCRIPT_SRC")],
    "style-src": ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com", ...extra("CSP_EXTRA_STYLE_SRC")],
    "font-src": ["'self'", "https://fonts.gstatic.com", "data:"],
    "img-src": ["'self'", "data:", "blob:", ...extra("CSP_EXTRA_IMG_SRC")],
    "connect-src": ["'self'", "ws:", "wss:", ...extra("CSP_EXTRA_CONNECT_SRC")],
    "media-src": ["'self'", "data:", "blob:"],
    "worker-src": ["'self'", "blob:"],
    "manifest-src": ["'self'"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"]
  };
  const parts = Object.entries(directives).map(([name, values]) => `${name} ${values.join(" ")}`);
  if (process.env.NODE_ENV === "production") parts.push("upgrade-insecure-requests");
  return parts.join("; ");
}
const POLICY = buildPolicy();
const MODE = String(process.env.CSP_MODE || "enforce").toLowerCase();
module.exports = (req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Cross-Origin-Opener-Policy": "same-origin"
  });
  if (MODE === "report-only") res.set("Content-Security-Policy-Report-Only", POLICY);
  else if (MODE !== "off") res.set("Content-Security-Policy", POLICY);
  if (process.env.NODE_ENV === "production")
    res.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  next();
};
module.exports.buildPolicy = buildPolicy;

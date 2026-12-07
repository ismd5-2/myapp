const proxyaddr = require("proxy-addr");
const { matches } = require("../services/urlBlocklistMatcher");
const { isProbePath } = require("../services/trafficClassification");
const { observeSensitivePath } = require("../services/securityDefense");

const trustedProxyRanges = String(process.env.URL_BLOCKLIST_TRUSTED_PROXY_CIDRS || "")
  .split(",")
  .map(value => value.trim())
  .filter(Boolean);
const trustedLogProxy = proxyaddr.compile(trustedProxyRanges);

module.exports = async (req, res, next) => {
  if (!matches(req.headers.host, req.method, req.url)) return next();
  if (isProbePath(req.path)) await observeSensitivePath(req);
  // Preserve the existing security headers installed before this middleware.
  res.set("Cache-Control", "no-store");
  // Use only the verified socket peer. The public-facing proxy strips this header.
  if (req.socket.remoteAddress && trustedLogProxy(req.socket.remoteAddress, 0)) res.set("X-Origin-URL-Blocklist", "1");
  if (/^\/api(?:\/|$)/i.test(req.path)) {
    return res
      .status(403)
      .json({ status: false, code: 403, message: "Forbidden", messageKey: "url_blocklist.blocked", data: null });
  }
  return res.status(403).type("text").send("Forbidden");
};

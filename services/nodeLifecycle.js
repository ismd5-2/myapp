/** Local drain is controlled by the host, never by a public HTTP endpoint. */
let draining = false,
  activeHttp = 0;
function beginDrain() {
  draining = true;
  // An SSE subscription can outlive the Fleet drain window. Finish it normally
  // so the same response accounting still protects all in-flight requests.
  require("./notifyVn").close();
  require("./zaloBot/waiters").close();
  require("./zaloBot/waiters").telegram.close();
  require("./zaloBot/waiters").facebook.close();
}
function isDraining() {
  return draining;
}
function middleware(req, res, next) {
  if (["/api/system/health", "/api/system/ready"].includes(req.path)) return next();
  if (!draining) {
    activeHttp++;
    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      activeHttp--;
    };
    res.once("finish", done);
    res.once("close", done);
    return next();
  }
  if (require("./productionUpdate").active()) {
    res.set("Cache-Control", "private, no-store");
    res.set("X-Production-Update", "1");
    if (req.method === "GET" && !req.path.startsWith("/api/") && req.accepts(["html", "json"]) === "html") {
      res.set("Retry-After", "20");
      return res.status(503).sendFile(require("node:path").resolve(__dirname, "../deploy/error-pages/updating.html"));
    }
  }
  return rejectDraining(res);
}
function rejectDraining(res) {
  res.set("Retry-After", "2");
  return res.status(503).json({ error: { code: "node_draining" } });
}
/**
 * Số hop proxy tin cậy.
 *
 * Mặc định là 1 (đúng cho kiến trúc nginx -> app của repo này). Nhưng tin cậy
 * `X-Forwarded-For` khi KHÔNG có proxy phía trước là lỗ hổng: client tự đặt header
 * này và mọi rate limit / audit theo IP đều bị vô hiệu. Vì vậy khi chạy production
 * mà TRUST_PROXY chưa được khai báo, chọn mặc định AN TOÀN là false và cảnh báo rõ.
 */
let warned = false;
function trustProxy(value = process.env.TRUST_PROXY) {
  const production = process.env.NODE_ENV === "production";
  if (value === undefined || value === "") {
    if (production) {
      if (!warned) {
        warned = true;
        require("./logger").warn("config.trust_proxy_defaulted_off", {
          alert: true,
          hint: "Set TRUST_PROXY to the number of proxy hops or the proxy CIDR list."
        });
      }
      return false;
    }
    return 1;
  }
  if (value === "false") return false;
  if (value === "true") return true;
  if (/^[0-8]$/.test(value)) return Number(value);
  return value
    .split(",")
    .map(v => v.trim())
    .filter(Boolean);
}
module.exports = { beginDrain, isDraining, rejectDraining, middleware, trustProxy, active: () => activeHttp };

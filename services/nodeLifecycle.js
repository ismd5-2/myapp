/** Local drain is controlled by the host, never by a public HTTP endpoint. */
let draining = false;
function beginDrain() {
  draining = true;
}
function isDraining() {
  return draining;
}
function middleware(req, res, next) {
  if (!draining || ["/api/system/health", "/api/system/ready"].includes(req.path)) return next();
  res.set("Retry-After", "2");
  return res.status(503).json({ error: { code: "node_draining" } });
}
function trustProxy(value = process.env.TRUST_PROXY) {
  if (value === undefined || value === "") return 1;
  if (value === "false") return false;
  if (/^[0-8]$/.test(value)) return Number(value);
  return value
    .split(",")
    .map(v => v.trim())
    .filter(Boolean);
}
module.exports = { beginDrain, isDraining, middleware, trustProxy };

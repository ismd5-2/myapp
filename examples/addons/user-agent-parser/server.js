/** Worker entry keeps the standard addon contract; User-Agent parsing is client-only. */
exports.handle = async request => ({
  ok: true,
  action: request.body?.action || "status",
  version: "1.0.0"
});

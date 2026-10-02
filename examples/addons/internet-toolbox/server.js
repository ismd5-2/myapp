/** Client-only utility keeps the standard addon worker contract. */
exports.handle = async request => ({
  ok: true,
  action: request.body?.action || "status",
  version: "1.0.0"
});

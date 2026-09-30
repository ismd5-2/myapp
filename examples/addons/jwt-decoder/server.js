/** Client-only utility; sensitive input never needs to leave the browser. */
exports.handle = async request => ({
  ok: true,
  action: request.body?.action || "status",
  version: "1.0.0"
});

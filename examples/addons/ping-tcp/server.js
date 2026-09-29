/** Built-in Internet utility; network operations are mediated by the host API. */
exports.handle = async request => ({
  ok: true,
  action: request.body?.action || "status",
  version: "1.0.0"
});

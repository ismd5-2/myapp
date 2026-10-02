/** Native addon handles privileged operations; worker entry keeps the standard addon contract. */
exports.handle = async request => ({
  ok: true,
  action: request.body?.action || "status",
  version: "1.0.0"
});

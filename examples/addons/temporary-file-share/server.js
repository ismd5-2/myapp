/** Native addon owns privileged routes; worker entry preserves the standard addon contract. */
exports.handle = async request => ({
  ok: true,
  action: request.body?.action || "status",
  version: "1.0.0"
});

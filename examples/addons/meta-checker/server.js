/** Worker entry keeps the standard addon contract; Part 8 work is client/native hosted. */
exports.handle = async request => ({
  ok: true,
  action: request.body?.action || "status",
  version: "1.0.0"
});

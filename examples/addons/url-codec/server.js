/** Built-in utility; privileged operations are mediated by host APIs when needed. */
exports.handle = async request => ({
  ok: true,
  action: request.body?.action || "status",
  version: "1.0.0"
});

/** Built-in developer utility; privileged work is handled by addon-native routes when required. */
exports.handle = async request => ({
  ok: true,
  action: request.body?.action || "status",
  version: "1.0.0"
});

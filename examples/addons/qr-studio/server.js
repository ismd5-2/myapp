/** QR Studio is a built-in utility; persistent data and public routes are mediated by the host core. */
exports.handle = async request => ({
  ok: true,
  action: request.body?.action || "status",
  version: "1.2.0"
});

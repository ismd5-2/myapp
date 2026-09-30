module.exports = host => {
  const { manager, AppError } = host.services;
  const qr = host.service;
  async function enabledFor(user) {
    const doc = await manager.get(qr.ADDON_ID);
    if (!manager.allowed(doc, user)) throw new AppError(404, "addons.not_found");
    return doc;
  }

  async function enabledPublic() {
    const doc = await manager.get(qr.ADDON_ID);
    if (!doc.enabled) throw new AppError(404, "addons.not_found");
    return doc;
  }

  return { enabledFor, enabledPublic };
};

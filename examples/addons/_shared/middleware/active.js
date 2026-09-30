module.exports = host => async (id, user) => {
  const { manager, AppError } = host.services;
  if (id !== host.id) throw new AppError(404, "addons.not_found");
  const doc = await manager.get(id);
  if (!manager.allowed(doc, user)) throw new AppError(404, "addons.not_found");
  return doc;
};

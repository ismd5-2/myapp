module.exports = host => {
  const { manager, AppError } = host.services;
  const files = host.service;
  async function check(user) {
    if (!manager.allowed(await manager.get(files.SHARE_ADDON), user)) throw new AppError(404, "addons.not_found");
  }

  return check;
};

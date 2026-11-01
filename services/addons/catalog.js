const Addon = require("../../models/Addon");
const UserAddon = require("../../models/UserAddon");
const manager = require("./manager");
const commerceAccess = require("../commerceAccess");
const navigation = require("./navigation");

async function list(req) {
  const items = await commerceAccess.filter(
    (await Addon.find({ enabled: true }).lean()).filter(doc => manager.allowed(doc, req.user)),
    req.user
  );
  const ids = items.map(doc => doc._id);
  const preferences = ids.length
    ? await UserAddon.find({ user: req.user._id, addon: { $in: ids } })
        .select("addon enabled lastOpenedAt pinned")
        .lean()
    : [];
  const preferenceByAddon = new Map(preferences.map(item => [item.addon, item]));

  return items.map(doc => ({
    id: doc._id,
    kind: "addon",
    name: manager.display(doc).name,
    description: manager.display(doc).description,
    version: doc.manifest.version,
    href: "/addons/" + encodeURIComponent(doc._id),
    navigation: navigation(doc),
    userEnabled: preferenceByAddon.get(doc._id)?.enabled === true,
    pinned: preferenceByAddon.get(doc._id)?.pinned === true,
    lastOpenedAt: preferenceByAddon.get(doc._id)?.lastOpenedAt || null
  }));
}
module.exports = { list };

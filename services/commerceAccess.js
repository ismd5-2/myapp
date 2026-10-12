const Policy = require("../models/CommerceAddonPolicy");
const Entitlement = require("../models/CommerceEntitlement");
const AppError = require("./appError");
const current = () => ({ $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }] });
async function allowed(addon, user) {
  if (user?.role === "admin") return true;
  const policy = await Policy.findById(addon).lean();
  if (!policy?.required) return true;
  const userId = user?._id || user?.id;
  return !!(userId && (await Entitlement.exists({ user: userId, addon, status: "active", ...current() })));
}
async function enforce(addon, user) {
  if (!(await allowed(addon, user))) throw new AppError(403, "shop.purchase_required");
}
async function filter(docs, user) {
  if (user?.role === "admin") return docs;
  const policies = await Policy.find({ _id: { $in: docs.map(d => d._id) }, required: true }).lean();
  const locked = new Set(policies.map(p => p._id));
  if (!locked.size) return docs;
  const owned = await Entitlement.find({
    user: user._id || user.id,
    addon: { $in: [...locked] },
    status: "active",
    ...current()
  })
    .select("addon")
    .lean();
  const grants = new Set(owned.map(e => e.addon));
  return docs.filter(d => !locked.has(d._id) || grants.has(d._id));
}
module.exports = { allowed, enforce, filter, current };

const crypto = require("crypto");
const mongoose = require("mongoose");
const FeatureFlag = require("../models/FeatureFlag");
const AppError = require("./appError");
const cache = require("./cache");

const CACHE_NAMESPACE = "features";
cache.configure(CACHE_NAMESPACE, { ttlMs: 0, maxEntries: 1000 });

function normalize(input = {}) {
  const key = String(input.key || "")
    .trim()
    .toLowerCase();
  const name = String(input.name || "").trim();
  if (!/^[a-z][a-z0-9_.-]{2,80}$/.test(key) || !name || name.length > 140) throw new AppError(400, "errors.validation");
  const rollout = Number(input.rollout ?? 100);
  if (!Number.isFinite(rollout) || rollout < 0 || rollout > 100) throw new AppError(400, "errors.validation");
  const roles = [
    ...new Set((Array.isArray(input.roles) ? input.roles : []).map(value => String(value).trim()).filter(Boolean))
  ];
  const users = [
    ...new Set((Array.isArray(input.users) ? input.users : []).map(value => String(value).trim()).filter(Boolean))
  ];
  if (
    roles.some(role => !/^[a-z][a-z0-9_.-]{1,60}$/i.test(role)) ||
    users.some(id => !mongoose.Types.ObjectId.isValid(id))
  )
    throw new AppError(400, "errors.validation");
  return {
    key,
    name,
    description: String(input.description || "")
      .trim()
      .slice(0, 500),
    enabled: input.enabled === true,
    rollout,
    roles: roles.slice(0, 50),
    users: users.slice(0, 500)
  };
}

async function reload() {
  cache.clear(CACHE_NAMESPACE);
  const items = await FeatureFlag.find({ _trash: { $exists: false } })
    .select("-_trash")
    .lean();
  for (const item of items) cache.set(CACHE_NAMESPACE, item.key, item);
  return items;
}

async function init() {
  await reload();
}

function bucket(key, identity) {
  const hex = crypto
    .createHash("sha256")
    .update(key + ":" + identity)
    .digest("hex")
    .slice(0, 8);
  return parseInt(hex, 16) % 100;
}

function enabled(key, context = {}) {
  const flag = cache.get(CACHE_NAMESPACE, String(key || "").toLowerCase());
  return matches(flag, context);
}

// Evaluate a flag read from the current datastore using the same targeting rules.
function matches(flag, context) {
  if (!flag?.enabled) return false;
  const userId = String(context.userId || context.user?._id || "");
  if (userId && (flag.users || []).some(value => String(value) === userId)) return true;
  if (flag.roles?.length) {
    const roles = new Set([
      context.role || context.user?.role,
      ...(context.roles || context.user?.permissions?.roles || [])
    ]);
    if (!flag.roles.some(role => roles.has(role))) return false;
  }
  if (flag.rollout >= 100) return true;
  if (flag.rollout <= 0 || !userId) return false;
  return bucket(flag.key, userId) < flag.rollout;
}

async function list() {
  return FeatureFlag.find({ _trash: { $exists: false } })
    .select("-_trash")
    .sort({ key: 1 })
    .lean();
}

async function save(input, actor = null, options = {}) {
  const value = normalize(input);
  const expected = options.expectedRevision;
  if (expected != null && (!Number.isSafeInteger(expected) || expected < 0))
    throw new AppError(400, "errors.validation");

  const changes = { ...value, updatedBy: actor || null };
  let item;
  try {
    if (expected === null) {
      [item] = await FeatureFlag.create([{ ...changes, revision: 1 }], { session: options.session });
    } else {
      const filter = { key: value.key, _trash: { $exists: false } };
      if (expected === 0) filter.$or = [{ revision: 0 }, { revision: { $exists: false } }];
      else if (expected !== undefined) filter.revision = expected;
      item = await FeatureFlag.findOneAndUpdate(
        filter,
        { $set: changes, $inc: { revision: 1 } },
        {
          returnDocument: "after",
          upsert: expected === undefined,
          runValidators: true,
          setDefaultsOnInsert: true,
          session: options.session
        }
      );
    }
  } catch (error) {
    if (error.code === 11000)
      throw new AppError(409, expected === undefined ? "errors.validation" : "admin_roadmap.flag_conflict");
    throw error;
  }
  if (!item) throw new AppError(409, "admin_roadmap.flag_conflict");
  const publish = async () => {
    await reload();
    require("./eventBus")
      .emit("feature_flag.updated", { key: item.key, enabled: item.enabled }, { source: "features" })
      .catch(() => {});
  };
  if (options.afterCommit) options.afterCommit(publish);
  else await publish();
  return item.toObject();
}

async function remove(key, req, options = {}) {
  const item = await require("./trash").discard("core.features", { key }, req, false, options);
  const publish = () =>
    require("./eventBus")
      .emit("feature_flag.deleted", { key }, { source: "features" })
      .catch(() => {});
  if (options.afterCommit) options.afterCommit(publish);
  else await publish();
  return item;
}

cache.registerRebuilder(CACHE_NAMESPACE, reload, 30);
module.exports = { init, reload, enabled, matches, list, save, remove };

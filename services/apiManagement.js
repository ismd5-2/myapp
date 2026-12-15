const crypto = require("node:crypto");
const mongoose = require("mongoose");
const ApiKey = require("../models/ApiKey");
const Usage = require("../models/ApiUsageHour");
const User = require("../models/User");
const auth = require("./auth");
const scopes = require("./apiScopes");
const validation = require("./validation");
const accountControl = require("./accountControl");
const AppError = require("./appError");
const tablePresentation = require("./tablePresentation");
const audit = require("./audit");
const realtime = require("./realtime");
const logger = require("./logger");
const rateLimit = require("../middleware/rateLimit");
const requestRateLimits = require("./requestRateLimits");
const SAFE = "_id user name prefix scopes active rateLimit lastUsedAt expiresAt createdAt rotatedAt revokedAt";
const writes = new Set();
let timer = null;
const owners = new Set();
function invalidate(userId) {
  if (userId) realtime.emitLocalUser(String(userId), "account:api-keys", {});
  realtime.emitLocalPermission("api.read", "core:api-management", {});
}
async function changed(req, action, item) {
  await audit.record(req, {
    action: "api_key." + action,
    resource: "api_key",
    target: item.id || item._id,
    metadata: { owner: String(item.user || req.user._id), scopes: item.scopes, rateLimit: item.rateLimit }
  });
  const owner = item.user || req.user._id;
  const types = {
    create: "api_key_created",
    update: "api_key_updated",
    rotate: "api_key_rotated",
    revoke: "api_key_revoked"
  };
  if (types[action])
    await require("./userActivity").recordRequest(
      owner,
      types[action],
      req,
      { keyId: String(item.id || item._id || ""), keyName: item.name || "" },
      String(owner) === String(req.user._id) ? "self" : "admin"
    );
  invalidate(owner);
}
function quota(value) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > 10000) throw new AppError(400, "errors.validation");
  return number;
}
function fields(input, current) {
  const result = {};
  if (input.name !== undefined) {
    result.name = validation.text(input.name, { min: 1, max: 100 });
    if (!result.name) throw new AppError(400, "errors.validation");
  }
  if (input.scopes !== undefined) result.scopes = scopes.normalize(input.scopes);
  if (input.expiresAt !== undefined) {
    result.expiresAt = input.expiresAt === null || input.expiresAt === "" ? null : new Date(input.expiresAt);
    if (result.expiresAt && (!Number.isFinite(result.expiresAt.getTime()) || result.expiresAt <= new Date()))
      throw new AppError(400, "errors.validation");
  }
  if (input.rateLimit !== undefined) result.rateLimit = quota(input.rateLimit);
  return { ...current, ...result };
}
async function validateOwner(userId, actor, values) {
  const user = auth.publicUser(await User.findById(userId));
  accountControl.assertAccess(user);
  if (!scopes.allowed(user, values) || (actor && !scopes.allowed(actor, values)))
    throw new AppError(403, "errors.forbidden");
  return user;
}
async function list(query = {}) {
  const page = Math.min(100000, Math.max(1, Math.floor(Number(query.page) || 1)));
  const limit = Math.min(100, Math.max(1, Math.floor(Number(query.limit) || 10)));
  const filter = {};
  const now = new Date();
  if (query.user) {
    validation.objectId(query.user);
    filter.user = query.user;
  }
  if (query.scope) {
    scopes.normalize([query.scope]);
    filter.scopes = query.scope;
  }
  if (query.status === "active")
    Object.assign(filter, { active: true, $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] });
  else if (query.status === "revoked") filter.active = false;
  else if (query.status === "expired") Object.assign(filter, { active: true, expiresAt: { $lte: now, $ne: null } });
  else if (query.status) throw new AppError(400, "errors.validation");
  const match = tablePresentation.pattern(query.q);
  if (match) filter.$and = [{ $or: [{ name: match }, { prefix: match }] }];
  const [total, items] = await Promise.all([
    ApiKey.countDocuments(filter),
    ApiKey.find(filter)
      .select(SAFE)
      .populate("user", "name username")
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean()
  ]);
  const usage = await Usage.aggregate([
    { $match: { key: { $in: items.map(item => item._id) }, bucket: { $gte: new Date(Date.now() - 86400000) } } },
    {
      $group: {
        _id: "$key",
        requests: { $sum: "$requests" },
        errors: { $sum: "$errorCount" },
        limited: { $sum: "$limited" },
        durationMs: { $sum: "$durationMs" }
      }
    }
  ]);
  const policy = requestRateLimits.get("api-key");
  return {
    total,
    page,
    limit,
    scopes: scopes.SCOPES,
    items: items.map(item => {
      const metric = usage.find(entry => String(entry._id) === String(item._id));
      return {
        ...item,
        scopes: item.scopes || ["profile.read"],
        rateLimit: item.rateLimit ?? policy.requests,
        rateLimitWindowMinutes: policy.windowMinutes,
        status: item.active === false ? "revoked" : item.expiresAt && item.expiresAt <= now ? "expired" : "active",
        usage: metric
          ? {
              requests: metric.requests,
              errors: metric.errors,
              limited: metric.limited,
              averageMs: Math.round(metric.durationMs / metric.requests)
            }
          : { requests: 0, errors: 0, limited: 0, averageMs: 0 }
      };
    })
  };
}
async function create(req, input) {
  const userId = req.user._id;
  validation.objectId(String(userId));
  if (input.user != null && input.user !== "" && input.user !== String(userId))
    throw new AppError(403, "errors.forbidden");
  const values = fields(input, { name: "Integration", scopes: ["profile.read"], expiresAt: null });
  await validateOwner(userId, req.user, values.scopes);
  const item = await auth.createApiKey(userId, values.name, values);
  await changed(req, "create", { ...item, user: userId });
  return item;
}
async function update(req, id, input, own = false) {
  validation.objectId(id);
  const old = await ApiKey.findOne({ _id: id, active: true, ...(own ? { user: req.user._id } : {}) }).lean();
  if (!old) throw new AppError(404, "errors.not_found");
  const values = fields(input, {
    name: old.name,
    scopes: old.scopes || ["profile.read"],
    expiresAt: old.expiresAt,
    rateLimit: old.rateLimit ?? requestRateLimits.get("api-key").requests
  });
  await validateOwner(old.user, req.user, values.scopes);
  const result = await ApiKey.findOneAndUpdate(
    { _id: id, active: true, updatedAt: old.updatedAt },
    { $set: values, ...(!values.scopes.includes("notifyvn.read") ? { $unset: { fcm: 1 } } : {}) },
    { returnDocument: "after", runValidators: true }
  )
    .select(SAFE)
    .lean();
  if (!result) throw new AppError(409, "errors.validation");
  await changed(req, "update", result);
  return result;
}
async function rotate(req, id, input = {}) {
  validation.objectId(id);
  const owner = req.user._id;
  validation.objectId(String(owner));
  const old = await ApiKey.findOne({ _id: id, user: owner, active: true }).lean();
  if (!old) throw new AppError(404, "errors.not_found");
  const values = fields(
    { scopes: input.scopes, expiresAt: input.expiresAt },
    { scopes: old.scopes || ["profile.read"], expiresAt: old.expiresAt }
  );
  if (values.expiresAt && values.expiresAt <= new Date()) throw new AppError(400, "errors.validation");
  await validateOwner(old.user, req.user, values.scopes);
  const secret = crypto.randomBytes(32).toString("hex"),
    prefix = secret.slice(0, 10),
    key = "qit_" + prefix + "_" + secret;
  const item = await ApiKey.findOneAndUpdate(
    { _id: id, user: owner, active: true, keyHash: old.keyHash, updatedAt: old.updatedAt },
    {
      $unset: { fcm: 1 },
      $set: { ...values, prefix, keyHash: crypto.createHash("sha256").update(key).digest("hex"), rotatedAt: new Date() }
    },
    { returnDocument: "after", runValidators: true }
  )
    .select(SAFE)
    .lean();
  if (!item) throw new AppError(409, "errors.validation");
  await changed(req, "rotate", item);
  return { ...item, id: String(item._id), key };
}
async function revoke(req, id) {
  validation.objectId(id);
  const item = await ApiKey.findOne({ _id: id, active: true }).select(SAFE).lean();
  if (!item || !(await auth.revokeApiKey(item.user, id))) throw new AppError(404, "errors.not_found");
  await changed(req, "revoke", item);
}
async function history(id, userId = null) {
  validation.objectId(id);
  if (!(await ApiKey.exists({ _id: id, ...(userId ? { user: userId } : {}) })))
    throw new AppError(404, "errors.not_found");
  const items = await Usage.find({ key: id, expiresAt: { $gt: new Date() } })
    .select("-_id -key -__v")
    .sort({ bucket: -1 })
    .limit(720)
    .lean();
  return items.map(({ errorCount, ...item }) => ({ ...item, errors: errorCount }));
}
function observe(req, res, next) {
  const started = Date.now();
  res.once("finish", () => {
    const now = new Date(),
      bucket = new Date(Math.floor(now.getTime() / 3600000) * 3600000);
    const work = Usage.updateOne(
      { key: new mongoose.Types.ObjectId(req.apiKeyId), bucket },
      {
        $inc: {
          requests: 1,
          errorCount: res.statusCode >= 400 ? 1 : 0,
          limited: res.statusCode === 429 ? 1 : 0,
          durationMs: Math.max(0, Date.now() - started)
        },
        $setOnInsert: { expiresAt: new Date(bucket.getTime() + 30 * 86400000) }
      },
      { upsert: true }
    )
      .exec()
      .then(() => {
        if (owners.size < 1000) owners.add(String(req.user._id));
        if (!timer) {
          timer = setTimeout(() => {
            timer = null;
            invalidate();
            for (const owner of owners) realtime.emitLocalUser(owner, "account:api-keys", {});
            owners.clear();
          }, 5000);
          timer.unref();
        }
      })
      .catch(() => logger.warn("api_usage.write_failed", {}));
    writes.add(work);
    work.finally(() => writes.delete(work));
  });
  next();
}
const limiter = rateLimit({
  scope: "api-key",
  managed: true,
  keyBy: req => req.apiKeyId,
  max: req => req.apiKeyRateLimit,
  store: "mongo",
  failClosed: true
});
async function flush() {
  await Promise.all([...writes]);
}
function stop() {
  if (timer) clearTimeout(timer);
  timer = null;
  owners.clear();
}
module.exports = { list, create, update, rotate, revoke, history, changed, observe, limiter, flush, stop, quota };

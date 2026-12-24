const crypto = require("node:crypto");
const App = require("../../models/RealtimeApp");
const Policy = require("../../models/RealtimePolicy");
const secrets = require("../secretCrypto");
const AppError = require("../appError");
const tables = require("../tablePresentation");
const access = require("./policy");
const usage = require("./metrics");
const audit = require("../audit");
const bounds = { connections: 500, rate: 100, reads: 100, payload: 16, channels: 10, apps: 20 };
function valid(ok) {
  if (!ok) throw new AppError(400, "errors.validation");
}
function limit(key, value) {
  valid(Number.isSafeInteger(value) && value > 0 && value <= bounds[key]);
  return value;
}
function nameOf(value) {
  valid(typeof value === "string" && value.trim() && value.length <= 80);
  return value.trim();
}
function originsOf(items = []) {
  valid(Array.isArray(items) && items.length <= 16);
  return [
    ...new Set(
      items.map(item => {
        valid(typeof item === "string" && item.length < 256);
        let url;
        try {
          url = new URL(item);
        } catch {
          valid(false);
        }
        valid(url.protocol === "https:" && url.origin === item);
        return url.origin;
      })
    )
  ];
}
function keyPair() {
  const secret = crypto.randomBytes(32).toString("base64url");
  return {
    secret,
    values: { key: crypto.randomBytes(18).toString("base64url"), secretEncrypted: secrets.encrypt(secret) }
  };
}
function view(row, admin = false) {
  const {
    name,
    appId,
    key,
    revision,
    paused,
    blocked,
    origins,
    keyVersion,
    connections,
    rate,
    reads,
    payload,
    channels
  } = row;
  return {
    name,
    appId,
    key,
    revision,
    paused,
    blocked,
    origins,
    keyVersion,
    connections,
    rate,
    reads,
    payload,
    channels,
    metrics: usage.forApp(appId),
    ...(admin ? { ownerId: String(row.ownerId), reason: row.reason } : {})
  };
}
async function list(user, query, admin) {
  const filter = admin ? {} : { ownerId: user._id };
  const re = tables.pattern(query.q);
  if (re) {
    filter.$or = [{ name: re }, { appId: re }];
    if (admin && /^[a-f0-9]{24}$/i.test(query.q)) filter.$or.push({ ownerId: query.q });
  }
  const size = Number(query.limit || 50);
  valid(Number.isInteger(size) && size >= 1 && size <= 100);
  const result = await tables.mongoPage(
    App,
    filter,
    { page: query.page ?? "1" },
    { limit: size, serialize: row => view(row, admin), maxTimeMS: 3000 }
  );
  return {
    ...result,
    policy: await access.policy(),
    ...usage.status(),
    ...(admin ? { operator: require("./operations").installed(), engine: usage.engineInfo() } : {}),
    host: access.host,
    used: admin ? result.total : await App.countDocuments({ ownerId: user._id })
  };
}
function find(user, id, admin = false) {
  valid(/^\d{12,18}$/.test(id));
  return { appId: id, ...(admin ? {} : { ownerId: user._id }) };
}
async function create(req) {
  const user = req.user,
    policy = await access.policy();
  if (!policy.enabled || !usage.status().online) throw new AppError(503, "rt.offline");
  const name = nameOf(req.body.name),
    origins = originsOf(req.body.origins);
  const { values, secret } = keyPair();
  const appId = String(crypto.randomInt(10000000000000, 99999999999999));
  await App.init();
  return audit.operation(req, { action: "realtime.create", resource: "realtime", target: appId }, async () => {
    for (let slot = 1; slot <= policy.apps; slot++) {
      try {
        const row = await App.create({ ownerId: user._id, appId, name, origins, slot, ...values });
        return { ...view(row), secret };
      } catch (e) {
        if (e.code !== 11000 || !e.keyPattern?.slot) throw e;
      }
    }
    throw new AppError(409, "rt.full");
  });
}
async function change(req, admin) {
  const { action, revision, ...body } = req.body;
  const filter = { ...find(req.user, req.params.id, admin), revision };
  valid(Number.isSafeInteger(revision) && revision > 0);
  const set = {},
    inc = { revision: 1 };
  let secret;
  if (admin) {
    valid(["block", "unblock", "limits"].includes(action));
    if (action === "limits") {
      for (const field of ["connections", "reads", "rate", "channels", "payload"])
        set[field] = limit(field, body[field]);
    } else set.blocked = action === "block";
    set.reason = nameOf(body.reason);
  } else {
    valid(["rotate", "pause", "resume", "edit", "delete"].includes(action));
    if (action === "rotate") {
      const pair = keyPair();
      secret = pair.secret;
      Object.assign(set, pair.values);
      inc.keyVersion = 1;
    } else if (action === "edit") {
      set.name = nameOf(body.name);
      set.origins = originsOf(body.origins);
    } else if (action !== "delete") set.paused = action === "pause";
    if (action !== "pause") filter.blocked = false;
  }
  return audit.operation(
    req,
    {
      action: "realtime." + action,
      resource: "realtime",
      target: filter.appId,
      metadata: { revision, reason: set.reason }
    },
    async () => {
      const row =
        action === "delete"
          ? await App.findOneAndDelete(filter)
          : await App.findOneAndUpdate(
              filter,
              { $set: set, $inc: inc },
              { returnDocument: "after", runValidators: true }
            );
      if (!row) throw new AppError(409, "rt.conflict");
      return action === "delete" ? { removed: true } : { ...view(row, admin), ...(secret ? { secret } : {}) };
    }
  );
}
async function configure(req) {
  const { enabled, apps, revision } = req.body;
  valid(typeof enabled === "boolean" && Number.isSafeInteger(revision) && revision >= 0);
  limit("apps", apps);
  if (enabled) {
    if (await App.exists({ slot: { $gt: apps } })) throw new AppError(409, "rt.maxExisting");
    await require("./operations").checkTls();
  }
  if (enabled && !usage.status().online) throw new AppError(503, "rt.offline");
  try {
    const row = await Policy.findOneAndUpdate(
      { _id: "core", revision },
      { $set: { enabled, apps }, $inc: { revision: 1 } },
      { upsert: revision === 0, returnDocument: "after", runValidators: true, setDefaultsOnInsert: false }
    );
    if (!row) throw new AppError(409, "rt.conflict");
    return row;
  } catch (error) {
    if (error.code === 11000) throw new AppError(409, "rt.conflict");
    throw error;
  }
}
module.exports = { list, find, create, change, configure, originsOf, view, limit };

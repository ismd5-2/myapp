"use strict";
const Preview = require("../../models/AdminOperationPreview");
const AuditLog = require("../../models/AuditLog");
const audit = require("../audit");
const secret = require("../secretCrypto");
const inspector = require("../redisInspector");
const { invalid, name, hash, can, need, ordinary, classify, prefix, ttl, validateValue } = require("./policy");
const { snapshot, mutate } = require("./storage");
const actions = new Set([
  "create",
  "edit",
  "copy",
  "rename",
  "delete",
  "ttl",
  "restore",
  "import",
  "invalidate",
  "reset"
]);
const conflict = () => invalid("redis_manager.conflict", 409);
function authorize(req, target, action, key) {
  need(req, "redis.inspect");
  if (!actions.has(action)) invalid();
  const meta = classify(name(key));
  if (action === "invalidate" || action === "reset") {
    const cache = action === "invalidate";
    if (target.id !== "main" || meta.kind !== (cache ? "cache" : "limit")) invalid("errors.forbidden", 403);
    if (cache) need(req, "redis.delete", "cache.write", meta.grant);
    else need(req, "redis.delete", "redis.sensitive", "security.write");
  } else {
    ordinary(key);
    if (action !== "delete") need(req, "redis.write");
    if (action === "delete" || action === "rename") need(req, "redis.delete");
  }
}
function checkedId(id) {
  if (typeof id !== "string" || !/^[a-f0-9]{24}$/.test(id)) invalid();
  return id;
}
function scope(req, target, kind) {
  return { kind, owner: req.user._id, target: target.fingerprint, expiresAt: { $gt: new Date() } };
}
async function store(req, target, kind, content, duration) {
  const serialized = JSON.stringify(content);
  if (Buffer.byteLength(serialized) > 262144) invalid("redis_manager.too_large", 413);
  const doc = await Preview.create({
    kind,
    owner: req.user._id,
    target: target.fingerprint,
    digest: hash(serialized),
    revision: secret.encrypt(serialized),
    expiresAt: new Date(Date.now() + duration)
  });
  return String(doc._id);
}
function unpack(doc) {
  if (!doc) conflict();
  const text = secret.decrypt(doc.revision);
  if (hash(text) !== doc.digest) conflict();
  return JSON.parse(text);
}
async function backup(req, target, key, state) {
  const data = { key, type: state.type, value: state.value, expiry: state.expiry };
  const id = await store(req, target, "redis-backup", data, 86400000);
  const older = await Preview.find(scope(req, target, "redis-backup"))
    .sort({ _id: -1 })
    .skip(100)
    .limit(30)
    .select("_id")
    .lean();
  if (older.length)
    await Preview.deleteMany({ ...scope(req, target, "redis-backup"), _id: { $in: older.map(x => x._id) } });
  return id;
}
async function save(req, target, run, input) {
  need(req, "redis.inspect", "redis.write");
  const key = ordinary(input.key);
  const state = await snapshot(run, key);
  if (state.readOnly || state.stamp !== input.stamp || state.type === "none") conflict();
  await record(req, target, key, "backup", "requested", true);
  return { id: await backup(req, target, key, state) };
}
async function journal(req, target) {
  const backups =
    can(req, "redis.inspect") && can(req, "redis.write")
      ? await Preview.find(scope(req, target, "redis-backup"))
          .sort({ _id: -1 })
          .limit(100)
          .lean()
      : [];
  const query = {
    resource: "redis",
    "metadata.connection": target.id,
    ...(can(req, "audit.read") ? {} : { actor: req.user._id })
  };
  const logs = await AuditLog.find(query)
    .sort({ createdAt: -1 })
    .limit(100)
    .select("action actor createdAt target metadata.outcome")
    .lean();
  return {
    logs,
    backups: backups.map(doc => {
      const { key, type, expiry } = unpack(doc);
      return { id: String(doc._id), at: doc.createdAt, expiresAt: doc.expiresAt, key, type, expiry };
    })
  };
}
function record(req, target, key, action, outcome, strict = false) {
  return audit.record(
    req,
    {
      action: "operations.redis." + action,
      resource: "redis",
      target: hash(key),
      metadata: { connection: target.id, outcome }
    },
    { strict }
  );
}
async function prepare(req, target, run, input) {
  const { action } = input;
  let rows;
  if (input.keys !== undefined) {
    need(req, "redis.bulk");
    if (
      !["ttl", "delete"].includes(action) ||
      !Array.isArray(input.keys) ||
      !input.keys.length ||
      input.keys.length > 25 ||
      new Set(input.keys).size !== input.keys.length
    )
      invalid();
    rows = input.keys.map(key => ({ key }));
  } else if (action === "import") {
    if (
      !Array.isArray(input.items) ||
      input.items.length < 1 ||
      input.items.length > 25 ||
      new Set(input.items.map(x => x?.key)).size !== input.items.length
    )
      invalid();
    if (input.items.length > 1) need(req, "redis.bulk");
    rows = input.items;
  } else if (action === "restore") {
    const doc = await Preview.findOne({ ...scope(req, target, "redis-backup"), _id: checkedId(input.backupId) }).lean();
    const item = unpack(doc);
    rows = [{ ...item, ttl: input.ttl ?? (item.expiry > 0 ? { at: item.expiry } : "persist") }];
  } else rows = [input];
  const items = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") invalid();
    const key = name(row.key);
    authorize(req, target, action, key);
    const before = await snapshot(run, key);
    const creating = action === "create" || action === "import";
    if (
      before.readOnly ||
      (creating && before.type !== "none") ||
      (!creating && action !== "restore" && before.type === "none")
    )
      conflict();
    if (!creating && action !== "restore" && !input.keys && before.stamp !== input.stamp) conflict();
    let policy = "keep";
    if (["ttl", "create", "import", "edit", "restore"].includes(action))
      policy = ttl(action === "import" || action === "restore" ? row.ttl : input.ttl);
    if (action === "ttl" && policy === "keep") invalid();
    const item = { key, before, action, ttl: policy };
    if (action === "copy" || action === "rename") {
      item.to = ordinary(input.to);
      if (await run(["EXISTS", item.to])) conflict();
    }
    if (["edit", "restore", "create", "import"].includes(action)) {
      if (before.type !== "none" && row.type !== before.type) invalid();
      item.after = { type: row.type, value: validateValue(row.type, row.value) };
    }
    items.push(item);
  }
  return { items, bulk: Boolean(input.keys) || rows.length > 1 };
}
async function preview(req, target, run, input) {
  const plan = await prepare(req, target, run, input);
  const id = await store(req, target, "redis-plan", plan, 120000);
  return {
    id,
    items: plan.items.map(({ key, action, before, after, to, ttl }) => ({
      key,
      action,
      to,
      ttl,
      expiry: before.expiry,
      type: after?.type || before.type,
      ...(classify(key).kind === "data" && !plan.bulk ? { oldValue: before.value, newValue: after?.value } : {})
    }))
  };
}
async function invalidate(run, item) {
  const { key, before } = item;
  const { namespace, id } = classify(key);
  const revision = prefix() + ":cache-revision:key:" + namespace + ":" + Buffer.from(id).toString("base64url");
  const message = JSON.stringify({ op: "key", namespace, key: id, source: "redis-manager", at: Date.now() });
  const result = await run([
    "EVAL",
    inspector.LUA_MUTATE,
    2,
    key,
    revision,
    before.type,
    before.revision,
    before.expiry,
    "delete",
    "preserve",
    "null",
    prefix() + ":cache:invalidate",
    message
  ]);
  if (!result[0]) conflict();
}
async function execute(req, target, run, plan) {
  if (plan.bulk) need(req, "redis.bulk");
  for (const item of plan.items) {
    authorize(req, target, item.action, item.key);
    if (item.to) ordinary(item.to);
  }
  const results = [];
  for (const item of plan.items) {
    const { key, action, before } = item;
    let outcome = "failed";
    try {
      await record(req, target, key, action, "requested", true);
      if (action === "invalidate") await invalidate(run, item);
      else {
        if (before.type !== "none" && !["copy", "reset", "rename"].includes(action))
          await backup(req, target, key, before);
        await mutate(run, action === "reset" ? { ...item, action: "delete" } : item);
      }
      outcome = "applied";
    } catch (error) {
      outcome = error.statusCode === 409 ? "conflict" : "unconfirmed";
      if (!plan.bulk) throw error;
    } finally {
      await record(req, target, key, action, outcome);
    }
    results.push({ key, outcome });
  }
  return { results };
}
async function consume(req, target, kind, id) {
  const doc = await Preview.findOneAndUpdate(
    { ...scope(req, target, kind), _id: checkedId(id), usedAt: { $exists: false } },
    { $set: { usedAt: new Date() } },
    { returnDocument: "after" }
  ).lean();
  return unpack(doc);
}
async function apply(req, target, run, input) {
  return execute(req, target, run, await consume(req, target, "redis-plan", input.id));
}
async function exportData(req, target, run, input) {
  need(req, "redis.inspect");
  if (!Array.isArray(input.keys) || !input.keys.length || input.keys.length > 25) invalid();
  if (input.keys.length > 1) need(req, "redis.bulk");
  const items = [];
  for (const k of input.keys) {
    const key = ordinary(k);
    const state = await snapshot(run, key);
    if (state.type === "none" || state.readOnly) conflict();
    items.push({ key, type: state.type, value: state.value, ttl: state.expiry > 0 ? { at: state.expiry } : "persist" });
    if (Buffer.byteLength(JSON.stringify(items)) > 80000) invalid("redis_manager.too_large", 413);
    await record(req, target, key, "export", "read", true);
  }
  return { items };
}
module.exports = { preview, apply, save, journal, exportData, prepare, execute, store, consume };

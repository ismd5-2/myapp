"use strict";
const { Agent } = require("../../models/Mcp");
const access = require("./policy");
const catalog = require("./catalog");
const AppError = require("../appError");
const signals = require("./signals");
const writes = require("../backgroundWrites");
const fail = () => new AppError(409, "mcp.stale");
const key = name => "watch:" + name;
const names = signals.names;
function permitted(user, name) {
  const spec = signals.signals[name];
  return (
    !!spec &&
    access.scoped(user) &&
    access.scoped(user, "system.write") &&
    (spec.tool ? catalog.permitted(user, spec.tool) : spec.grants.every(g => access.scoped(user, g)))
  );
}
async function list(req) {
  access.requireGrant(req.user);
  const policy = await access.policy();
  const saved = await Agent.find({ owner: req.user._id, kind: { $in: names.map(key) } }).lean();
  const items = [];
  for (const name of names) {
    const row = saved.find(r => r.kind === key(name)),
      canUse = policy.operations && permitted(req.user, name);
    if (!canUse && !row?.enabled) continue;
    const spec = signals.signals[name];
    items.push({
      name,
      canUse,
      enabled: row?.enabled === true,
      revision: row?.revision || null,
      max: spec.max,
      defaults: { hold: spec.hold, threshold: spec.threshold },
      ...(row && canUse ? { config: row.config, lastAt: row.lastAt, history: row.history, state: row.state } : {})
    });
  }
  return { items, canNotify: access.scoped(req.user, "notifications.write") };
}
async function save(req) {
  const { name } = req.params;
  if (!names.includes(name) || !permitted(req.user, name)) throw new AppError(403, "errors.forbidden");
  const args = signals.schema(name).safeParse(req.body);
  if (!args.success) throw new AppError(400, "mcp.invalid");
  const { revision, background, ...config } = args.data;
  if (config.channel === "notifyvn") access.requireGrant(req.user, "notifications.write");
  const policy = await access.policy();
  if (!policy.operations) throw fail();
  const owner = req.user._id,
    kind = key(name);
  const row = {
    owner,
    kind,
    config,
    emergencyEpoch: policy.emergencyEpoch,
    operationsRevision: policy.operationsRevision,
    device: req.adminActionContext.device,
    origin: access.origin(),
    revision: access.nonce(),
    enabled: true,
    state: "scheduled",
    started: new Date(),
    lang: req.lang === "en" ? "en" : "vi",
    nextAt: new Date()
  };
  await Agent.init();
  await access.receipt(req, "watch", null, "admit", name);
  try {
    const write = await Agent.updateOne(
      { owner, kind, revision: revision ?? { $exists: false }, enabled: false },
      { $set: row, $unset: { signalState: 1, leaseUntil: 1, runRef: 1 } },
      { upsert: revision === null }
    );
    if (!write.matchedCount && !write.upsertedCount) throw fail();
  } catch (e) {
    if (e.code === 11000) throw fail();
    throw e;
  }
  access.changed(owner);
  return { enabled: true };
}
async function disable(req) {
  access.requireGrant(req.user);
  const { name, revision } = req.params;
  if (!names.includes(name)) throw fail();
  const result = await Agent.updateOne(
    { kind: key(name), owner: req.user._id, revision, enabled: true },
    {
      $set: { enabled: false, revision: access.nonce(), state: "paused" },
      $unset: { device: 1, nextAt: 1, leaseUntil: 1, runRef: 1, signalState: 1 }
    }
  );
  if (!result.modifiedCount) throw fail();
  access.changed(req.user._id);
  await access.receipt(req, "watch", null, "allow", "paused", { kind: name });
  return { enabled: false };
}
async function verify(row, name, match, lease) {
  lease.assertLease();
  const p = await access.policy(),
    user = await access.backgroundActor(row.owner, row.device);
  if (
    !p.operations ||
    p.emergencyEpoch !== row.emergencyEpoch ||
    p.operationsRevision !== row.operationsRevision ||
    row.origin !== access.origin() ||
    !user ||
    !permitted(user, name) ||
    (row.config.channel === "notifyvn" && !access.scoped(user, "notifications.write"))
  )
    throw fail();
  if (!(await Agent.exists({ ...match, leaseUntil: { $gt: new Date() } }))) throw fail();
  lease.assertLease();
  return user;
}
async function run(rule, lease) {
  const now = Date.now(),
    ref = access.nonce(),
    name = rule.kind.slice(6);
  const row = await Agent.findOneAndUpdate(
    {
      _id: rule._id,
      revision: rule.revision,
      enabled: true,
      nextAt: { $lte: new Date(now) },
      $or: [{ leaseUntil: null }, { leaseUntil: { $lte: new Date(now) } }]
    },
    {
      $set: {
        runRef: ref,
        leaseUntil: new Date(now + 90000),
        nextAt: new Date(now + 45000),
        lastAt: new Date(now),
        state: "running"
      }
    },
    { returnDocument: "after" }
  )
    .select("+device")
    .lean();
  if (!row) return false;
  const match = { _id: row._id, enabled: true, revision: row.revision, runRef: ref };
  const userReq = { user: { _id: row.owner } };
  const check = () => verify(row, name, match, lease);
  try {
    const user = await check();
    const config = { ...row.config, started: +row.started };
    const point = await signals.observe(name, config, user, now).catch(() => null);
    const step = signals.signals[name].max ? signals.transition : signals.occurrence;
    const { state, event, status } = step(config, row.signalState, point, Date.now());
    const notify = event && config.channel === "notifyvn";
    const item = {
      at: new Date(),
      status,
      delivery: notify ? "unknown" : "none",
      value: point?.value ?? null,
      measuredAt: point && Number.isFinite(point.at) ? new Date(point.at) : null
    };
    await check();
    if (event) await access.receipt(userReq, "watch_event", null, "admit", event, { kind: name });
    // Commit the cursor and the uncertain receipt before any external side effect.
    const update = { $set: { state: status, signalState: state } };
    if (event || row.history?.[0]?.status !== status)
      update.$push = { history: { $each: [item], $position: 0, $slice: 20 } };
    const saved = await Agent.updateOne({ ...match, leaseUntil: { $gt: new Date() } }, update);
    if (!saved.matchedCount) throw fail();
    if (notify) {
      await check();
      try {
        const t = k => require("../i18n").translate(row.lang, "mcp." + k);
        await require("../notifyVn").send(row.owner, "MCP", "watch:" + row._id, {
          eventId: ref,
          title: t("watch_" + name),
          message: t("watch_" + event)
        });
        await Agent.updateOne(match, { $set: { "history.0.delivery": "sent" } });
      } catch {
        /* keep unknown, never resend */
      }
    }
    await Agent.updateOne(match, { $unset: { leaseUntil: 1, runRef: 1 } });
    if (event) access.changed(row.owner);
    return true;
  } catch {
    await Agent.updateOne(match, {
      $set: { state: "revoked", enabled: false, revision: access.nonce() },
      $unset: { device: 1, runRef: 1, leaseUntil: 1, nextAt: 1 }
    });
    access.changed(row.owner);
    return false;
  }
}
async function tick() {
  const now = new Date();
  const rows = await Agent.find({
    enabled: true,
    kind: { $in: names.map(key) },
    nextAt: { $lte: now },
    $or: [{ leaseUntil: null }, { leaseUntil: { $lte: now } }]
  })
    .sort({ nextAt: 1 })
    .limit(12)
    .lean();
  for (const r of rows) await writes.run(lease => run(r, lease));
}
module.exports = { list, save, disable, tick, run, verify, permitted };

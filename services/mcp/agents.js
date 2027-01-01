"use strict";
const { z } = require("zod");
const { Agent } = require("../../models/Mcp");
const writes = require("../backgroundWrites");
const notify = require("../notifyVn");
const AppError = require("../appError");
const access = require("./policy");
const report = require("./report");
const team = require("./desk/team");
const sources = require("./desk/sources");
const advanced = kind => kind === "team" || report.advanced(kind);
const valid = (user, kind, config) => (kind === "team" ? team.permitted(user, config) : report.permitted(user, kind));
const hours = 3600000;
const rev = z.string().regex(/^[\w-]{43}$/);
const kindSchema = z.enum([...Object.keys(report.recipes), "team"]);
const common = {
  revision: rev.nullable(),
  background: z.literal(true),
  notify: z.boolean(),
  ai: z
    .strictObject({
      id: z.string().regex(/^(legacy|[a-f\d]{24})$/),
      revision: z.number().int().nonnegative(),
      shareAggregates: z.literal(true)
    })
    .optional()
};
const periodic = z.strictObject({ ...common, interval: z.union([z.literal(1), z.literal(6)]) });
const daily = z.strictObject({ ...common, hour: z.number().int().min(0).max(23) });
const invalid = () => new AppError(409, "mcp.stale");
const parse = (schema, data) => {
  const value = schema.safeParse(data);
  if (!value.success) throw new AppError(400, "mcp.invalid");
  return value.data;
};
function next(rule, now = Date.now()) {
  if (rule.kind !== "daily" && !(rule.kind === "team" && Number.isInteger(rule.hour)))
    return new Date(now + rule.interval * hours);
  // Asia/Ho_Chi_Minh is UTC+07 year-round. A delayed run skips missed slots.
  const local = new Date(now + 7 * hours);
  const candidate = local.setUTCHours(rule.hour, 0, 0, 0) - 7 * hours;
  return new Date(candidate > now ? candidate : candidate + 24 * hours);
}
function ownerKey(req) {
  access.requireGrant(req.user);
  return { owner: req.user._id, kind: parse(kindSchema, req.params.kind) };
}
async function list(req) {
  access.requireGrant(req.user);
  const rows = await Agent.find({ owner: req.user._id }).lean();
  const policy = await access.policy();
  const items = Object.keys(report.recipes).flatMap(kind => {
    const row = rows.find(entry => entry.kind === kind);
    const canUse = report.permitted(req.user, kind) && (!report.advanced(kind) || policy.operations);
    if (!canUse && !row?.enabled) return [];
    const item = { kind, canUse, revision: row?.revision || null, enabled: !!row?.enabled };
    if (row && canUse)
      Object.assign(item, {
        interval: row.interval,
        hour: row.hour,
        notify: row.notify,
        profile: req.user.role === "admin" ? row.profile : undefined,
        state: row.state === "running" && !(row.leaseUntil > new Date()) ? "unknown" : row.state,
        lastAt: row.lastAt,
        nextAt: row.enabled ? row.nextAt : null,
        history: row.history || []
      });
    return [item];
  });
  const profiles = await report.available(req.user).catch(() => []);
  return { items, profiles, canNotify: access.scoped(req.user, "notifications.write") };
}
async function save(req, config, expected) {
  const key = ownerKey(req);
  const args = parse(
    key.kind === "daily" || (key.kind === "team" && req.body?.hour !== undefined) ? daily : periodic,
    req.body
  );
  if (!valid(req.user, key.kind, config)) throw new AppError(403, "errors.forbidden");
  if (args.notify) access.requireGrant(req.user, "notifications.write");
  const item = {
    emergencyEpoch: await require("./safety").guard(),
    ...key,
    ...(config ? { config, history: [] } : {}),
    revision: access.nonce(),
    enabled: true,
    state: "scheduled",
    origin: access.origin(),
    notify: args.notify,
    lang: req.lang === "en" ? "en" : "vi",
    device: req.adminActionContext.device,
    interval: args.interval || null,
    hour: args.hour ?? null,
    profile: args.ai?.id || null,
    profileRevision: args.ai?.revision ?? null
  };
  if (advanced(key.kind)) {
    const p = await access.policy();
    if (
      !p.operations ||
      (expected &&
        (p.operationsRevision !== expected.operationsRevision || item.emergencyEpoch !== expected.emergencyEpoch))
    )
      throw invalid();
    item.operationsRevision = p.operationsRevision;
  }
  if (args.ai) {
    try {
      await report.model(item, req.user);
    } catch {
      throw new AppError(409, "mcp.agentProfile");
    }
  }
  item.nextAt = next(item);
  await Agent.init();
  await access.receipt(req, "agent_schedule", null, "admit", item.kind, { ai: !!item.profile, notify: item.notify });
  try {
    const filter = { ...key, enabled: false, revision: args.revision ?? { $exists: false } };
    const result = await Agent.updateOne(
      filter,
      { $set: item, $unset: { lastAlert: 1, leaseUntil: 1, runRef: 1 } },
      { upsert: args.revision === null }
    );
    if (!result.matchedCount && !result.upsertedCount) throw invalid();
  } catch (e) {
    if (e.code === 11000) throw invalid();
    throw e;
  }
  access.changed(key.owner);
  return { enabled: true, nextAt: item.nextAt };
}
async function disable(req) {
  const key = ownerKey(req);
  const result = await Agent.updateOne(
    { ...key, revision: parse(rev, req.params.revision), enabled: true },
    {
      $set: { enabled: false, state: "paused", revision: access.nonce() },
      $unset: { leaseUntil: 1, runRef: 1, nextAt: 1, device: 1, profile: 1, profileRevision: 1 }
    }
  );
  if (!result.matchedCount) throw invalid();
  access.changed(key.owner);
  await access.receipt(req, "agent_pause", null, "allow", key.kind);
  return { enabled: false };
}
async function actor(rule) {
  await require("./safety").guard(rule);
  if (advanced(rule.kind)) {
    const p = await access.policy();
    if (!p.operations || p.operationsRevision !== rule.operationsRevision) throw invalid();
  }
  const user = await access.backgroundActor(rule.owner, rule.device);
  if (
    !user ||
    !valid(user, rule.kind, rule.config) ||
    (rule.notify && !access.scoped(user, "notifications.write")) ||
    access.origin() !== rule.origin
  )
    throw new Error("revoked");
  const profile = await report.model(rule, user);
  return { user, profile };
}
function alertBody(rule, ref, recovered) {
  const en = rule.lang === "en",
    summary = rule.kind === "daily" || (rule.kind === "team" && Number.isInteger(rule.hour));
  return {
    eventId: ref,
    title: en ? "Operations report" : "Báo cáo vận hành",
    message: en
      ? summary
        ? "Your daily report is ready in MCP Admin."
        : recovered
          ? "The monitored condition recovered. Check MCP Admin."
          : "An observation requires review in MCP Admin."
      : summary
        ? "Báo cáo ngày đã sẵn sàng trong Quản trị MCP."
        : recovered
          ? "Điều kiện theo dõi đã trở lại bình thường. Mở Quản trị MCP để xem."
          : "Có chỉ số cần xem trong Quản trị MCP."
  };
}
async function execute(rule, manual, lease) {
  const now = Date.now(),
    ref = access.nonce();
  const match = { _id: rule._id, owner: rule.owner, enabled: true, revision: rule.revision };
  const gate = { ...match, $or: [{ leaseUntil: null }, { leaseUntil: { $lte: new Date(now) } }] };
  const update = { runRef: ref, leaseUntil: new Date(now + 90000), lastAt: new Date(now), state: "running" };
  if (manual) {
    gate.$and = [{ $or: [{ lastManual: null }, { lastManual: { $lte: new Date(now - 60000) } }] }];
    update.lastManual = new Date(now);
  } else {
    gate.nextAt = { $lte: new Date(now) };
    update.nextAt = next(rule, now);
  }
  lease.assertLease();
  const claimed = await Agent.findOneAndUpdate(gate, { $set: update }, { returnDocument: "after" })
    .select("+device")
    .lean();
  if (!claimed) {
    if (manual) throw new AppError(409, "mcp.agentBusy");
    return false;
  }
  rule = claimed;
  const current = { ...match, runRef: ref, leaseUntil: { $gt: new Date() } };
  let revoked = false;
  const check = async () => {
    lease.assertLease();
    if (!(await Agent.exists({ ...current, leaseUntil: { $gt: new Date() } }))) throw invalid();
    let identity;
    try {
      identity = await actor(rule);
    } catch {
      revoked = true;
      throw invalid();
    }
    lease.assertLease();
    return identity;
  };
  const receipt = (decision, reason) =>
    access.receipt({ user: { _id: rule.owner } }, "agent_run", null, decision, reason, { kind: rule.kind, manual });
  try {
    const { user, profile } = await check();
    await receipt("admit", "verified");
    const projectCheck = async () => {
      if (rule.kind === "team" && (await sources.project()) !== rule.config.project) {
        revoked = true;
        throw invalid();
      }
    };
    await projectCheck();
    const observed =
      rule.kind === "team"
        ? await team.execute(user, rule.config, {
            check,
            signal: AbortSignal.any([lease.signal, AbortSignal.timeout(45000)])
          })
        : await report.observe(rule, user);
    await projectCheck();
    const priority = await report.prioritize(user, profile, observed, {
      check: async () => {
        await projectCheck();
        await check();
      },
      signal: lease.signal
    });
    // Detailed results may include short-lived imports. Never retain them in the schedule.
    const summary = rule.kind === "team" ? { issues: observed.issues, metrics: observed.metrics } : observed;
    const item = { ...summary, ...priority, at: new Date(), manual, delivery: "none" };
    const signature = item.issues.join("|") || "clear";
    const changed = signature !== rule.lastAlert && (signature !== "clear" || !!rule.lastAlert);
    if (rule.notify && (rule.kind === "daily" || (rule.kind === "team" && Number.isInteger(rule.hour)) || changed)) {
      await projectCheck();
      await check();
      try {
        await notify.send(rule.owner, "MCP", "report:" + rule._id, alertBody(rule, ref, signature === "clear"));
        item.delivery = "sent";
      } catch {
        // An uncertain delivery is never replayed automatically.
        item.delivery = "unknown";
      }
    }
    await check();
    await projectCheck();
    await receipt("allow", item.mode);
    const saved = await Agent.updateOne(
      { ...current, leaseUntil: { $gt: new Date() } },
      {
        $set: { state: "done", lastAlert: signature },
        $unset: { runRef: 1, leaseUntil: 1 },
        $push: { history: { $each: [item], $position: 0, $slice: 7 } }
      }
    );
    if (!saved.matchedCount) throw invalid();
    if (!manual && (rule.kind === "daily" || Number.isInteger(rule.hour) || changed))
      require("../zaloBot/signals").emit("alert", {
        topic: "desk",
        agent: rule.kind,
        owner: rule.owner,
        count: item.issues.length,
        eventId: ref,
        proof: { rule: rule._id, revision: rule.revision, at: item.at.getTime() }
      });
    return true;
  } catch (error) {
    const state = revoked ? "revoked" : error.i18nKey === "mcp.deskExhausted" ? "exhausted" : "unknown";
    await Agent.updateOne(
      { ...current, leaseUntil: { $gt: new Date() } },
      {
        $set: { state, ...(revoked ? { enabled: false, revision: access.nonce() } : {}) },
        $unset: {
          runRef: 1,
          leaseUntil: 1,
          ...(revoked ? { device: 1, nextAt: 1, profile: 1, profileRevision: 1 } : {})
        }
      }
    );
    await receipt("deny", state);
    if (manual) throw new AppError(409, revoked ? "mcp.agentRevoked" : "mcp.agentUnknown");
    return false;
  } finally {
    access.changed(rule.owner);
  }
}
async function run(req) {
  const key = ownerKey(req);
  const { revision } = parse(z.strictObject({ revision: rev }), req.body);
  if (key.kind === "team" || !report.permitted(req.user, key.kind)) throw new AppError(403, "errors.forbidden");
  const rule = await Agent.findOne({ ...key, enabled: true, revision }).lean();
  if (!rule) throw invalid();
  await writes.run(guard => execute(rule, true, guard));
  return { completed: true };
}
let timer,
  pending,
  planPending,
  stopping = false;
async function tick() {
  const now = new Date();
  for (const worker of [require("./automation"), require("./flows")]) {
    if (stopping) return;
    await worker.tick().catch(() => require("../logger").warn("mcp.agent_tick_failed"));
  }
  const due = await Agent.find({
    kind: { $in: [...Object.keys(report.recipes), "team"] },
    enabled: true,
    nextAt: { $lte: now },
    $or: [{ leaseUntil: null }, { leaseUntil: { $lte: now } }]
  })
    .sort({ nextAt: 1, _id: 1 })
    .limit(12)
    .lean();
  for (const rule of due) {
    if (stopping) return;
    await writes.run(guard => execute(rule, false, guard));
  }
}
function start() {
  if (timer) return;
  stopping = false;
  timer = setInterval(() => {
    if (stopping) return;
    if (!planPending)
      planPending = require("./chatgpt/worker")
        .tick()
        .catch(() => require("../logger").warn("mcp.chatgpt_tick_failed"))
        .finally(() => {
          planPending = null;
        });
    if (pending) return;
    pending = tick()
      .catch(() => require("../logger").warn("mcp.agent_tick_failed"))
      .finally(() => {
        pending = null;
      });
  }, 30000);
  timer.unref();
}
async function stop() {
  stopping = true;
  clearInterval(timer);
  timer = null;
  await Promise.all([pending, planPending]);
}
module.exports = { actor, list, save, disable, run, tick, start, stop, next };

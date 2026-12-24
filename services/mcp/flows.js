"use strict";
// A bounded release checklist, never a script interpreter. The only possible
// external effect is one optional alert to the trusted owner.
const { z } = require("zod");
const { Agent } = require("../../models/Mcp");
const access = require("./policy"),
  catalog = require("./catalog"),
  evidence = require("./evidence");
const AppError = require("../appError");
const { stale } = require("./metrics");
const kind = "flow:release";
const template = ["deployment", "verify", "timeline", "condition", "notify", "request", "wait", "finish"];
const config = z
  .strictObject({
    steps: z.array(z.enum(template)).min(5).max(8).refine(ordered),
    threshold: z.number().min(0).max(100),
    channel: z.enum(["admin", "notifyvn"])
  })
  .refine(c => c.channel !== "notifyvn" || c.steps.includes("notify"));
const rev = z.string().regex(/^[\w-]{43}$/);
const attempt = z.strictObject({ runId: z.number().int().positive(), attempt: z.number().int().positive() });
function ordered(steps) {
  const [first, a, b, test, ...tail] = steps;
  return (
    first === "deployment" &&
    a !== b &&
    [a, b].every(k => ["verify", "timeline"].includes(k)) &&
    test === "condition" &&
    ["finish", "notify finish", "request wait finish", "notify request wait finish"].includes(tail.join(" "))
  );
}
function parse(schema, body) {
  const result = schema.safeParse(body);
  if (!result.success) throw new AppError(400, "mcp.invalid");
  return result.data;
}
const staleFlow = () => new AppError(409, "mcp.stale");
function permitted(user) {
  return (
    !!user &&
    access.scoped(user, "system.write") &&
    ["deployment_verify", "deployment_timeline"].every(tool => catalog.permitted(user, tool))
  );
}
async function guard(user, channel, row) {
  const policy = await access.policy();
  if (!policy.operations || !permitted(user) || (channel === "notifyvn" && !access.scoped(user, "notifications.write")))
    throw new AppError(403, "errors.forbidden");
  if (
    row &&
    (row.origin !== access.origin() ||
      row.emergencyEpoch !== policy.emergencyEpoch ||
      row.operationsRevision !== policy.operationsRevision)
  )
    throw staleFlow();
  return policy;
}
function verdict(proof, timeline, threshold, target) {
  const { before, after, item } = timeline || {};
  if (!proof || proof.expectedSha !== target || !target || !item?.success || item.sha !== target) return "incomplete";
  if (proof.state === "mismatch" || proof.state === "unready") return "regression";
  const valid = w =>
    w && !w.limited && w.samples > 0 && w.reporters === proof.expectedReporters && Number.isFinite(w.ratePct);
  if (proof.state !== "verified" || !valid(before) || !valid(after)) return "incomplete";
  return after.ratePct - before.ratePct > threshold ? "regression" : "healthy";
}
function fixture(name) {
  const sha = "a".repeat(40);
  const reading = { limited: false, samples: 200, reporters: 2, ratePct: 1 };
  return {
    verify: { state: "verified", expectedSha: sha, expectedReporters: 2, matchedReporters: 2 },
    timeline: {
      item: { sha, success: true },
      before: reading,
      after: name === "incomplete" ? null : { ...reading, ratePct: name === "regression" ? 10 : 1 }
    }
  };
}
async function evaluate(user, plan, args, target, example) {
  const demo = example ? fixture(example) : null;
  const receipts = [];
  let proof, timeline, result;
  for (const step of plan.steps) {
    const at = new Date();
    if (step === "verify" || step === "timeline") {
      const tool = step === "verify" ? "deployment_verify" : "deployment_timeline";
      const data = demo ? demo[step] : await catalog.read(user, { owner: user._id, tool }, args);
      if (step === "verify") proof = data;
      else timeline = data;
    }
    if (step === "condition")
      result = verdict(proof, timeline, plan.threshold, demo ? demo.verify.expectedSha : target || proof?.expectedSha);
    const conditional = ["request", "wait", "notify"].includes(step);
    const skipped = conditional && (result === "healthy" || (step !== "notify" && result !== "regression"));
    receipts.push({
      step,
      at,
      status: skipped ? "skipped" : step === "wait" ? "pending" : step === "notify" ? "planned" : "done"
    });
    if (step === "wait" && !skipped) break;
  }
  return {
    result,
    receipts,
    sha: proof?.expectedSha || null,
    expected: proof?.expectedReporters ?? null,
    matched: proof?.matchedReporters ?? null,
    before: timeline?.before?.ratePct ?? null,
    after: timeline?.after?.ratePct ?? null
  };
}
async function view(req) {
  await guard(req.user);
  const row = await Agent.findOne({ owner: req.user._id, kind }).lean();
  return {
    enabled: !!row?.enabled,
    state: row?.state,
    revision: row?.revision || null,
    version: row?.flowVersion || 0,
    config: row?.config || { steps: template, channel: "admin", threshold: 2 },
    canNotify: access.scoped(req.user, "notifications.write"),
    history: (row?.history || []).slice(0, 10).map(entry => ({
      ...entry,
      pending: !!(row.enabled && entry.version === row.flowVersion && entry.pending && entry.expiresAt > new Date())
    }))
  };
}
async function preview(req) {
  const data = parse(
    z
      .strictObject({
        config,
        example: z.enum(["healthy", "regression", "incomplete"]).optional(),
        attempt: attempt.optional()
      })
      .refine(a => !!a.attempt !== !!a.example),
    req.body
  );
  await guard(req.user, data.config.channel);
  const result = await evaluate(req.user, data.config, data.attempt, null, data.example);
  const actor = await access.adminActor(req);
  await guard(actor, data.config.channel);
  return { ...result, dryRun: true };
}
async function save(req) {
  const input = parse(z.strictObject({ config, background: z.literal(true), revision: rev.nullable() }), req.body);
  const policy = await guard(req.user, input.config.channel);
  const owner = req.user._id;
  const update = {
    kind,
    owner,
    revision: access.nonce(),
    emergencyEpoch: policy.emergencyEpoch,
    operationsRevision: policy.operationsRevision,
    config: input.config,
    device: req.adminActionContext.device,
    started: new Date(),
    origin: access.origin(),
    lang: req.lang === "en" ? "en" : "vi",
    enabled: true,
    nextAt: new Date(),
    state: "scheduled"
  };
  await access.receipt(req, "flow", null, "admit", "schedule");
  await Agent.init();
  try {
    const saved = await Agent.updateOne(
      { owner, kind, enabled: false, revision: input.revision ?? { $exists: false } },
      { $set: update, $inc: { flowVersion: 1 }, $unset: { runRef: 1, leaseUntil: 1, signalState: 1 } },
      { upsert: input.revision === null }
    );
    if (!saved.modifiedCount && !saved.upsertedCount) throw staleFlow();
  } catch (e) {
    if (e.code === 11000) throw staleFlow();
    throw e;
  }
  access.changed(owner);
  return { enabled: true };
}
async function pause(req) {
  access.requireGrant(req.user);
  const result = await Agent.updateOne(
    { owner: req.user._id, kind, enabled: true, revision: req.params.revision },
    {
      $set: { enabled: false, state: "paused", revision: access.nonce() },
      $unset: { device: 1, runRef: 1, leaseUntil: 1, nextAt: 1 }
    }
  );
  if (!result.matchedCount) throw staleFlow();
  access.changed(req.user._id);
  await access.receipt(req, "flow", null, "allow", "paused");
  return { enabled: false };
}
function candidate(p, row, now) {
  if (!p?.repositoryId || !p.repository || !Array.isArray(p.runs) || stale(p.historyObservedAt * 1000, now, 45000))
    return null;
  // Don't assess an older deployment while a dispatch or attempt is unresolved.
  if (p.runs.some(r => r.status !== "completed")) return null;
  const seen = +row.signalState?.at || +row.started;
  const runs = p.runs
    .filter(
      r =>
        r.repositoryId === p.repositoryId &&
        r.repository === p.repository &&
        r.assessment?.eligibleHistory &&
        Date.parse(r.assessment.observedAt) > seen &&
        !stale(r.assessment.observedAt, now, 3600000)
    )
    .sort((a, b) => Date.parse(b.assessment.observedAt) - Date.parse(a.assessment.observedAt));
  const r = runs[0];
  if (r && p.runs.some(other => other.runId > r.runId || (other.runId === r.runId && other.attempt > r.attempt)))
    return null;
  return (
    r && {
      repositoryId: p.repositoryId,
      sha: r.sha,
      runId: r.runId,
      attempt: r.attempt,
      at: new Date(r.assessment.observedAt)
    }
  );
}
async function decide(req) {
  const { revision, receipt, accept } = parse(
    z.strictObject({ revision: rev, receipt: rev, accept: z.boolean() }),
    req.body
  );
  const filter = {
    owner: req.user._id,
    kind,
    enabled: true,
    revision,
    "history.0.receipt": receipt,
    "history.0.pending": true,
    "history.0.expiresAt": { $gt: new Date() }
  };
  const row = await Agent.findOne(filter).select("+device").lean();
  if (!row) throw staleFlow();
  await guard(req.user, row.config.channel, row);
  const user = await access.backgroundActor(row.owner, row.device);
  await guard(user, row.config.channel, row);
  const entry = row.history[0];
  if (accept) {
    const latest = candidate(await evidence.production(), { started: row.started }, Date.now());
    if (!latest || ["repositoryId", "sha", "runId", "attempt"].some(k => latest[k] !== entry[k])) throw staleFlow();
  }
  await access.receipt(req, "flow_decision", null, "admit", accept ? "review" : "declined", {
    ref: receipt.slice(0, 16)
  });
  const result = await Agent.updateOne(
    { ...filter, "history.0.expiresAt": { $gt: new Date() } },
    {
      $set: {
        "history.0.pending": false,
        "history.0.decision": accept ? "reviewed" : "declined",
        "history.0.receipts": [
          ...entry.receipts.slice(0, -1),
          { step: "wait", at: new Date(), status: accept ? "reviewed" : "declined" },
          { step: "finish", at: new Date(), status: "done" }
        ],
        state: "done"
      }
    }
  );
  if (!result.modifiedCount) throw staleFlow();
  access.changed(req.user._id);
  await access.receipt(req, "flow_decision", null, "allow", accept ? "review" : "declined", {
    ref: receipt.slice(0, 16)
  });
  return { state: accept ? "reviewed" : "declined" };
}
async function run(rule, lease) {
  const now = Date.now(),
    ref = access.nonce();
  const match = { _id: rule._id, kind, revision: rule.revision, enabled: true };
  const row = await Agent.findOneAndUpdate(
    { ...match, nextAt: { $lte: new Date(now) }, $or: [{ leaseUntil: null }, { leaseUntil: { $lte: new Date(now) } }] },
    { $set: { runRef: ref, leaseUntil: new Date(now + 90000), nextAt: new Date(now + 45000) } },
    { returnDocument: "after" }
  )
    .select("+device")
    .lean();
  if (!row) return;
  const lock = { ...match, runRef: ref };
  const release = () => Agent.updateOne(lock, { $unset: { runRef: 1, leaseUntil: 1 } });
  const check = async () => {
    lease.assertLease();
    const user = await access.backgroundActor(row.owner, row.device);
    await guard(user, row.config.channel, row);
    if (!(await Agent.exists({ ...lock, leaseUntil: { $gt: new Date() } }))) throw staleFlow();
    return user;
  };
  let revoked = false;
  try {
    const user = await check().catch(e => {
      revoked = true;
      throw e;
    });
    const plan = parse(config, row.config);
    const previous = row.history?.[0];
    if (previous?.pending && previous.version === row.flowVersion) {
      if (previous.expiresAt > new Date()) return;
      await Agent.updateOne(
        { ...lock, "history.0.pending": true },
        { $set: { "history.0.pending": false, "history.0.decision": "expired", state: "expired" } }
      );
    }
    const source = candidate(await evidence.production(), row, now);
    // Give the after-window time to fill. An old receipt can never be replayed on restart.
    if (!source || now - source.at < 15 * 60000) return;
    const args = { runId: source.runId, attempt: source.attempt };
    const result = await evaluate(user, plan, args, source.sha);
    const pending = result.receipts.at(-1).status === "pending";
    const notify = result.result !== "healthy" && plan.steps.includes("notify") && plan.channel === "notifyvn";
    const entry = {
      ...source,
      ...result,
      sha: source.sha,
      version: row.flowVersion,
      receipt: ref,
      pending,
      expiresAt: new Date(Date.now() + 300000),
      delivery: notify ? "unknown" : "none"
    };
    const notification = entry.receipts.find(s => s.step === "notify" && s.status === "planned");
    if (notification) notification.status = notify ? "unknown" : "done";
    await check();
    await access.receipt({ user }, "flow_run", null, "admit", result.result, { version: entry.version });
    const saved = await Agent.updateOne(
      { ...lock, leaseUntil: { $gt: new Date() } },
      {
        $set: { signalState: { at: source.at }, state: pending ? "pending" : "done", lastAt: new Date() },
        $push: { history: { $each: [entry], $position: 0, $slice: 10 } }
      }
    );
    if (!saved.matchedCount) throw staleFlow();
    if (notify) {
      await check();
      const t = k => require("../i18n").translate(row.lang, "mcp." + k);
      await require("../notifyVn").send(row.owner, "MCP", "release:" + row._id, {
        eventId: ref,
        title: t("releaseFlow"),
        message: t("flow_" + result.result)
      });
      await Agent.updateOne(
        { ...lock, "history.0.receipt": ref },
        {
          $set: {
            "history.0.delivery": "sent",
            ["history.0.receipts." + entry.receipts.indexOf(notification) + ".status"]: "sent"
          }
        }
      );
    }
    access.changed(row.owner);
  } catch {
    if (revoked)
      await Agent.updateOne(lock, {
        $set: { enabled: false, state: "revoked", revision: access.nonce() },
        $unset: { device: 1, nextAt: 1 }
      });
    else await Agent.updateOne(lock, { $set: { state: "unknown" } });
    access.changed(row.owner);
  } finally {
    await release();
  }
}
async function tick() {
  const rows = await Agent.find({ kind, enabled: true, nextAt: { $lte: new Date() } })
    .limit(8)
    .sort({ nextAt: 1 })
    .lean();
  for (const r of rows) await require("../backgroundWrites").run(lease => run(r, lease));
}
module.exports = {
  template,
  config,
  ordered,
  permitted,
  view,
  preview,
  save,
  pause,
  decide,
  verdict,
  evaluate,
  tick,
  candidate
};

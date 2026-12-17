"use strict";
const { randomUUID } = require("node:crypto");
const mongoose = require("mongoose");
const { Connection, Run } = require("../../models/Mika");
const Device = require("../../models/AndroidDevice");
const Lease = require("../../models/AndroidAutomationLease");
const transport = require("./transport");
const { check, allowed, enabled, flags, goal, template, secret, reveal } = require("./policy");
const cipher = require("../secretCrypto");
const audit = require("../audit");
const AppError = require("../appError");
const DAY = 86400000;
const phases = Object.freeze({
  starting: "running",
  running: "running",
  queued: "queued",
  paused: "waiting",
  waiting_for_answer: "waiting",
  waiting_on_phone: "waiting",
  done: "success",
  failed: "failed",
  cancelled: "cancelled"
});
const finished = s => ["success", "failed", "cancelled"].includes(s);
const validDevice = (owner, device) => ({ _id: device, createdBy: owner, revokedAt: null });
const scope = r => ({ owner: r.owner, device: r.device, revision: r.revision });
const openFilter = r => ({ _id: r._id, version: r.version, closed: null });
function summary(r) {
  return {
    id: String(r._id),
    device: String(r.device),
    template: r.template,
    source: r.source,
    channel: r.channel,
    status: r.status,
    phase: r.phase,
    stop: !!r.stop,
    step: r.step ?? null,
    reason: r.reason || "",
    mikaVerified: r.mikaVerified ?? null,
    verified: r.verified ?? null,
    created: r.createdAt,
    observed: r.observed,
    closed: r.closed,
    version: r.version,
    batch: r.batch || null,
    parent: r.parent || null
  };
}
function projected(r, v) {
  check(v?.task_id === r.uuid && Object.hasOwn(phases, v.status));
  const patch = {
    phase: v.status,
    status: phases[v.status],
    step: Number.isSafeInteger(v.step) && v.step >= 0 ? v.step : r.step,
    question: "",
    reason: ""
  };
  if (v.status === "waiting_for_answer") patch.question = secret(v.question);
  if (v.status === "done") {
    const answer = String(v.answer || "").trim();
    patch.mikaVerified = typeof v.verified === "boolean" ? v.verified : null;
    patch.verified = /^\d{1,3}(\.\d{1,3}){2}$/.test(answer) && answer === r.expected && v.verified !== false;
    patch.status = patch.verified ? "success" : "failed";
    patch.answer = patch.verified ? cipher.encrypt(answer) : "";
    if (!patch.verified) patch.reason = "mismatch";
    if (Array.isArray(v.files) && v.files.length && flags().files) {
      const files = v.files
        .filter(
          f =>
            /^[-\w]{1,128}$/.test(f.id) &&
            Number.isSafeInteger(f.size) &&
            f.size > 0 &&
            f.size <= 10485760 &&
            /^[0-9a-f]{64}$/.test(f.sha256)
        )
        .slice(0, 3)
        .map(({ id, size, sha256 }) => ({ id, size, sha256 }));
      if (files.reduce((a, x) => a + x.size, 0) <= 10485760) patch.files = cipher.encrypt(JSON.stringify(files));
    }
  }
  return patch;
}
function chatPatch(r, v) {
  // A completed reply is NOT proof that the phone has finished every subtask.
  return {
    status: "waiting",
    phase: v.replying ? "replying" : "review_on_phone",
    conversation: cipher.encrypt(v.conversation),
    cursor: cipher.encrypt(v.cursor),
    answer: secret(v.text) || r.answer,
    reason: ""
  };
}
async function project(r) {
  const adapter = require("../tasks/adapters/mika");
  try {
    await require("../tasks/projector").apply(adapter.id, adapter.map(r));
  } catch {
    require("../logger").warn("mika.projection_pending", { id: String(r._id) });
  }
}
async function save(r, patch) {
  const terminal = finished(patch.status),
    now = Date.now();
  const data = {
    ...patch,
    worker: null,
    control: null,
    due: new Date(now + (patch.status === "unknown" ? 30000 : 5000)),
    ...(patch.phase !== "offline" && patch.status !== "unknown" && { observed: new Date(now) }),
    ...(terminal && { closed: new Date(now), expires: new Date(now + 30 * DAY) })
  };
  if (patch.status === "waiting" && !r.waitingSince) {
    data.interventions = (r.interventions || 0) + 1;
    data.waitingSince = new Date(now);
  }
  if (r.waitingSince && patch.status !== "waiting") {
    data.waitingMs = (r.waitingMs || 0) + Math.max(0, now - r.waitingSince);
    data.waitingSince = null;
  }
  const updated = await mongoose.connection.transaction(async session => {
    const item = await Run.findOneAndUpdate(
      openFilter(r),
      { $set: data, $inc: { version: 1 } },
      { session, returnDocument: "after" }
    ).lean();
    if (!item) return null;
    if (terminal) {
      await Connection.updateOne(
        { ...scope(r), active: r.uuid },
        { $unset: { active: 1 }, ...(patch.verified === true && { $set: { verifiedAt: new Date() } }) },
        { session }
      );
      await Lease.updateOne(
        { _id: String(r.device), token: r.uuid, session: "mika:" + r.uuid },
        { $set: { expiresAt: new Date(0) } },
        { session }
      );
      await Device.updateOne({ _id: r.device, mikaRun: r.uuid }, { $unset: { mikaRun: 1 } }, { session });
    }
    return item;
  });
  if (updated) await project(updated);
  return updated;
}
async function current(r) {
  const c = await Connection.findOne({ ...scope(r), active: r.uuid, disabled: { $ne: true } })
    .select("+secret")
    .lean();
  check(
    c &&
      (await Device.exists({ ...validDevice(r.owner, r.device), mikaRun: r.uuid })) &&
      (await Lease.exists({
        _id: String(r.device),
        token: r.uuid,
        session: "mika:" + r.uuid,
        expiresAt: { $gt: new Date() }
      }))
  );
  return c;
}
async function initial(ctx, c, opts) {
  const { request, source = "admin", client, batch, parent, text, files = [] } = opts;
  const channel = text ? "chat" : "task",
    uuid = randomUUID(),
    now = Date.now(),
    day = new Date(now + 25200000).toISOString().slice(0, 10);
  const fingerprint = transport.hash(
    JSON.stringify([c.revision, client, channel, text, source, parent, batch, files.map(f => f.digest)])
  );
  const key = { owner: c.owner, device: c.device, request };
  const replay = async () => {
    const previous = await Run.findOne(key).lean();
    if (previous) check(previous.fingerprint === fingerprint);
    return previous;
  };
  let prior = await replay();
  if (prior) return { prior };
  try {
    const run = await mongoose.connection.transaction(async session => {
      const updated = await Connection.findOneAndUpdate(
        {
          ...scope(c),
          confirmed: true,
          disabled: { $ne: true },
          active: null,
          $or: [{ limitDay: { $ne: day } }, { used: { $lt: 20 } }]
        },
        [
          {
            $set: {
              active: uuid,
              limitDay: day,
              used: { $cond: [{ $eq: ["$limitDay", day] }, { $add: ["$used", 1] }, 1] }
            }
          }
        ],
        { session, updatePipeline: true, returnDocument: "after" }
      );
      check(updated, 409, "mika.busy");
      const held = await Device.updateOne(
        {
          ...validDevice(c.owner, c.device),
          mikaRun: null,
          busy: null,
          $or: [{ controller: null }, { controllerUntil: { $lt: new Date() } }]
        },
        { $set: { mikaRun: uuid } },
        { session }
      );
      check(held.matchedCount, 409, "mika.busy");
      // This reservation survives a crash or uncertain write. Only this run can release it.
      await Lease.findOneAndUpdate(
        { _id: String(c.device), expiresAt: { $lte: new Date() } },
        { $set: { token: uuid, session: "mika:" + uuid, expiresAt: new Date("9999-01-01") } },
        { upsert: true, session }
      );
      const [item] = await Run.create(
        [
          {
            ...key,
            uuid,
            source,
            channel,
            client,
            batch,
            parent,
            fingerprint,
            revision: c.revision,
            template: text ? "conversation" : template,
            expected: c.expected,
            version: 1,
            status: "queued",
            phase: "submitting",
            worker: uuid,
            due: new Date(now + 600000)
          }
        ],
        { session }
      );
      await audit.record(
        ctx,
        { action: "mika.submit", resource: "android-device", target: String(c.device), metadata: { source, channel } },
        { strict: true, session }
      );
      return item.toObject();
    });
    return { run };
  } catch (e) {
    prior = await replay();
    if (prior) return { prior };
    if (e.code === 11000) throw new AppError(409, "mika.busy");
    throw e;
  }
}
async function launch(ctx, c, opts) {
  enabled();
  allowed(ctx.user, "run");
  check(String(c.owner) === String(ctx.user._id) && c.confirmed);
  if (opts.text) {
    enabled("conversation");
    check(ctx.user.role === "admin" && c.mcp);
  }
  if (opts.files?.length) {
    enabled("files");
    allowed(ctx.user, "files");
    check(c.capabilities.includes("task_files") && !opts.text);
  }
  const { prior, run } = await initial(ctx, c, opts);
  if (prior) return summary(prior);
  await project(run);
  let sent = false,
    patch,
    api;
  const uploads = [];
  try {
    api = transport.api(await current(run));
    for (const f of opts.files || []) {
      enabled("files");
      await current(run);
      uploads.push(await api.upload(f.name, f.bytes));
    }
    if (opts.validate) await opts.validate();
    if (!(await Run.exists(openFilter(run)))) throw new Error("expired");
    enabled();
    await current(run);
    sent = true;
    patch = opts.text
      ? chatPatch(run, await api.chat(opts.text))
      : projected(run, await api.start(run.uuid, goal, uploads));
  } catch (e) {
    // A task with an uncertain receipt may still need the uploads on the phone.
    if (!sent && uploads.length) {
      await Promise.allSettled(
        uploads.map(async id => {
          await current(run);
          await api.discard(id);
        })
      );
    }
    patch = sent
      ? { status: "unknown", phase: "uncertain", reason: "lostReceipt" }
      : { status: "failed", phase: "rejected", reason: "preflight" };
  }
  return summary((await save(run, patch)) || run);
}
async function reserve(r, op) {
  const claim = await Run.findOneAndUpdate(
    { ...openFilter(r), $or: [{ worker: null }, { due: { $lte: new Date() } }] },
    { $set: { worker: randomUUID(), control: op, due: new Date(Date.now() + 60000) }, $inc: { version: 1 } },
    { returnDocument: "after" }
  )
    .select("+conversation +cursor +answer")
    .lean();
  check(claim, 409, "mika.busy");
  return claim;
}
const pollOnly = Symbol("poll");
async function poll(r) {
  return operate({ user: { _id: r.owner }, [pollOnly]: true }, r._id, "read", null, r.version);
}
async function operate(ctx, id, op, text, expectedVersion, client) {
  const owner = ctx.user._id;
  if (!ctx[pollOnly] || op !== "read") allowed(ctx.user, op === "cancel" ? "cancel" : op === "read" ? "read" : "run");
  const r = await Run.findOne({ _id: id, owner, closed: null, ...(client && { client }) }).lean();
  check(r && (!expectedVersion || r.version === expectedVersion));
  if (op === "release") {
    check(
      ctx.user.role === "admin" &&
        (await Device.exists({ _id: r.device, createdBy: owner, mikaRun: r.uuid })) &&
        (["unknown", "waiting"].includes(r.status) ||
          (await Device.exists({ _id: r.device, revokedAt: { $ne: null } })))
    );
    await audit.record(
      ctx,
      { action: "mika.manual_close", resource: "android-device", target: String(r.device) },
      { strict: true }
    );
    const held = await reserve(r, op);
    return summary(await save(held, { status: "failed", phase: "manual_close", reason: "manual" }));
  }
  check(["cancel", "answer", "steer", "read"].includes(op));
  if (op !== "read") {
    if (op !== "cancel") {
      enabled();
      check(!r.stop && r.source === "admin" && flags().conversation && ctx.user.role === "admin");
    }
    check(r.channel === "task");
    check(
      op === "cancel"
        ? !r.stop
        : op === "answer"
          ? r.phase === "waiting_for_answer" && !!text
          : r.phase === "running" && !!text
    );
    await audit.record(
      ctx,
      { action: "mika." + op, resource: "android-device", target: String(r.device) },
      { strict: true }
    );
  }
  const held = await reserve(r, op);
  let patch;
  try {
    const c = await current(held),
      api = transport.api(c);
    if (op === "read") {
      if (held.channel === "task") patch = projected(held, await api.read(held.uuid));
      else {
        enabled("conversation");
        check(held.conversation);
        patch = chatPatch(held, await api.chat(null, reveal(held.conversation), reveal(held.cursor)));
      }
    } else {
      if (op === "steer") check(c.capabilities.includes("task_steer"));
      const reply = await api.action(held.uuid, op, text);
      check(reply?.task_id === held.uuid && typeof reply.accepted === "boolean");
      patch = {
        status: held.status,
        phase: held.phase,
        stop: (op === "cancel" && reply.accepted) || held.stop,
        reason: reply.accepted ? "" : "rejected"
      };
    }
  } catch {
    patch = { status: "unknown", phase: "uncertain", reason: op === "read" ? "offline" : "lostReceipt" };
  }
  return summary((await save(held, patch)) || held);
}
module.exports = { poll, scope, summary, validDevice, launch, operate, projected, finished, current, project };

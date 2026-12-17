"use strict";
const express = require("express");
const { z } = require("zod");
const { randomUUID } = require("node:crypto");
const p = require("../services/mika/policy");
const { Connection, Run, Schedule, Proposal, Batch } = require("../models/Mika");
const Device = require("../models/AndroidDevice");
const transport = require("../services/mika/transport");
const jobs = require("../services/mika/jobs");
const files = require("../services/mika/files");
const cipher = require("../services/secretCrypto");
const policy = require("../services/mcp/policy");
const audit = require("../services/audit");
const recent = require("../middleware/recentAuth");
const limit = require("../middleware/rateLimit")({
  windowMs: 60000,
  max: 60,
  scope: "mika-control",
  keyBy: req => String(req.user._id)
});
const router = express.Router();
const id = z.string().regex(/^[a-f0-9]{24}$/);
const revision = z.uuid();
const check = p.check;
const send = (res, data) => res.apiSuccess(data);
const binding = req => ({ owner: req.user._id, device: req.params.device });
const record = (req, action) =>
  audit.record(
    req,
    { action: "mika." + action, resource: "android-device", target: req.params.device },
    { strict: true }
  );
router.use((req, res, next) => {
  p.allowed(req.user);
  next();
});
router.get("/", async (req, res) => {
  const f = p.flags();
  const items = await Connection.find({ owner: req.user._id })
    .select("device revision confirmed verifiedAt active")
    .limit(100)
    .lean();
  send(res, {
    ...f,
    items: items.map(c => ({
      id: String(c.device),
      revision: c.revision,
      active: !!c.active,
      verified: !!c.confirmed && !!c.verifiedAt
    }))
  });
});
router.use("/:device", async (req, res, next) => {
  const device = p.parse(id, req.params.device);
  const row = await Device.findOne({ _id: device, createdBy: req.user._id }).select("name revokedAt mikaRun").lean();
  check(row, 404, "errors.forbidden");
  req.mikaDevice = row;
  if (row.revokedAt && req.method !== "GET" && !/^(\/unlink|\/runs\/[a-f0-9]{24}\/release)$/.test(req.path))
    throw new (require("../services/appError"))(403, "errors.forbidden");
  next();
});
router.get("/:device", async (req, res) => {
  const key = binding(req),
    now = Date.now();
  const [c, schedule, proposals, counts] = await Promise.all([
    Connection.findOne(key).lean(),
    Schedule.findOne(key).select("enabled next until hour state").lean(),
    p.permit(req.user, "approve")
      ? Proposal.find({ ...key, state: "pending", until: { $gt: new Date() } })
          .select("client template until")
          .sort({ _id: -1 })
          .limit(12)
          .lean()
      : [],
    Run.aggregate([
      {
        $match: {
          owner: new (require("mongoose").Types.ObjectId)(String(key.owner)),
          device: req.mikaDevice._id,
          createdAt: { $gte: new Date(now - 86400000) }
        }
      },
      {
        $group: {
          _id: "$status",
          count: { $sum: 1 },
          waitingMs: { $sum: "$waitingMs" },
          interventions: { $sum: "$interventions" },
          avgMs: { $avg: { $subtract: ["$closed", "$createdAt"] } }
        }
      }
    ])
  ]);
  send(res, {
    flags: p.flags(),
    agent: require("../services/androidDevices").automationOnline(req.params.device),
    name: req.mikaDevice.name,
    grants: ["pair", "run", "cancel", "approve", "files", "schedule"].filter(k => p.permit(req.user, k)),
    admin: req.user.role === "admin",
    connection: c
      ? {
          revision: c.revision,
          confirmed: c.confirmed,
          version: c.version,
          expected: c.expected,
          checked: c.checked,
          mcp: c.mcp,
          actions: c.capabilities,
          verifiedAt: c.verifiedAt,
          busy: !!c.active
        }
      : null,
    schedule,
    proposals: proposals.map(x => ({
      id: x._id,
      client: policy.clientRef(x.client),
      template: x.template,
      until: x.until
    })),
    counts
  });
});
router.get("/:device/runs", async (req, res) => {
  const tables = require("../services/tablePresentation");
  const { before, limit } = require("../services/apiPagination").parse(req.query, { defaultLimit: 50 });
  const filter = { ...binding(req), archived: { $ne: true } };
  if (before) filter._id = { $lt: before };
  const match = tables.pattern(req.query.q);
  if (match) filter.$or = ["status", "phase", "template", "batch", "source"].map(k => ({ [k]: match }));
  const { nextCursor, ...page } = await tables.mongoPage(Run, filter, req.query, {
    limit,
    serialize: jobs.summary,
    maxTimeMS: 3000
  });
  send(res, { ...page, cursor: nextCursor });
});
router.get("/:device/runs/:id", async (req, res) => {
  const r = await Run.findOne({ ...binding(req), _id: p.parse(id, req.params.id), archived: { $ne: true } })
    .select("+question +answer +files")
    .lean();
  check(r);
  send(res, {
    ...jobs.summary(r),
    question: p.reveal(r.question),
    answer: p.reveal(r.answer),
    files:
      r.files && p.permit(req.user, "files") && r.closed > Date.now() - 86400000
        ? JSON.parse(p.reveal(r.files)).length
        : 0
  });
});
router.get("/:device/batch/:batch", async (req, res) => send(res, await batchStatus(await findBatch(req))));
router.use(
  (req, res, next) => limit(req, res, next),
  require("../middleware/adminAction").requireConfiguredAction,
  recent
);
router.post("/:device/pair", async (req, res) => {
  p.enabled();
  p.allowed(req.user, "pair");
  const data = p.parse(
    z.strictObject({
      token: z.string().regex(/^[\x21-\x7e]{20,512}$/),
      expected: z.string().regex(/^\d{1,3}(\.\d{1,3}){2}$/),
      previous: revision.nullable()
    }),
    req.body
  );
  const key = binding(req),
    pin = transport.target(key.device).pin,
    secret = cipher.encrypt(data.token);
  await record(req, "pair");
  const info = await transport.api({ ...key, pin, secret }).probe();
  const rev = randomUUID();
  try {
    const c = await Connection.findOneAndUpdate(
      { ...key, active: null, revision: data.previous },
      {
        $set: {
          ...info,
          pin,
          secret,
          checked: new Date(),
          revision: rev,
          confirmed: false,
          verifiedAt: null,
          expected: data.expected
        }
      },
      { upsert: !data.previous, returnDocument: "after" }
    );
    check(c);
    send(res, { revision: rev, version: info.version, mcp: info.mcp });
  } catch (e) {
    if (e.code === 11000) check(false, 409, "mika.busy");
    throw e;
  }
});
router.post(["/:device/confirm", "/:device/unlink", "/:device/probe"], async (req, res) => {
  const op = req.path.split("/").at(-1),
    key = binding(req);
  p.allowed(req.user, "pair");
  if (op !== "unlink") p.enabled();
  const data = p.parse(z.strictObject({ revision }), req.body);
  const filter = { ...key, revision: data.revision, active: null };
  await record(req, op);
  if (op === "unlink") {
    check((await Connection.deleteOne(filter)).deletedCount);
    await Schedule.deleteOne({ ...key, revision: data.revision });
    send(res, { removed: true });
    return;
  }
  const c = await Connection.findOne(filter).select("+secret").lean();
  check(c);
  const info = await transport.api(c).probe();
  check(
    (
      await Connection.updateOne(filter, {
        $set: { ...info, checked: new Date(), ...(op === "confirm" && { confirmed: true }) }
      })
    ).matchedCount
  );
  send(res, info);
});
const requestSchema = z.strictObject({
  requestId: z.uuid(),
  revision,
  text: z.string().trim().min(1).max(1500).optional(),
  parent: id.optional(),
  images: z.array(z.string().max(13981016)).max(3).optional()
});
router.post("/:device/run", async (req, res) => {
  p.enabled();
  p.allowed(req.user, "run");
  const data = p.parse(requestSchema, req.body);
  const c = await Connection.findOne({ ...binding(req), revision: data.revision, confirmed: true }).lean();
  check(c);
  if (data.parent)
    check(
      !data.text &&
        (await Run.exists({
          ...jobs.scope(c),
          _id: data.parent,
          closed: { $ne: null },
          channel: "task",
          source: "admin"
        }))
    );
  const images = (data.images || []).map(s => ({ buffer: Buffer.from(s, "base64") }));
  check(images.reduce((sum, x) => sum + x.buffer.length, 0) <= 10485760);
  const attachments = await files.prepare(req, images);
  send(
    res,
    await jobs.launch(req, c, {
      source: "admin",
      request: data.requestId,
      text: data.text,
      parent: data.parent,
      files: attachments
    })
  );
});
router.post("/:device/runs/:id/file", async (req, res) => {
  const key = p.parse(id, req.params.id);
  const data = p.parse(z.strictObject({ index: z.number().int().min(0).max(2) }), req.body);
  check(await Run.exists({ ...binding(req), _id: key }));
  await record(req, "file");
  const image = await files.download(req, key, data.index);
  send(res, { image: image.toString("base64") });
});
router.post("/:device/runs/:id/:op", async (req, res) => {
  const op = p.parse(z.enum(["cancel", "answer", "steer", "read", "release", "archive"]), req.params.op);
  const data = p.parse(
    z.strictObject({
      version: z.number().int().positive(),
      text: z.string().trim().min(1).max(500).optional(),
      confirmed: z.boolean().optional()
    }),
    req.body
  );
  const filter = { ...binding(req), _id: p.parse(id, req.params.id), version: data.version };
  check(await Run.exists(filter));
  if (op === "archive") {
    p.allowed(req.user, "run");
    await record(req, "archive");
    check((await Run.updateOne({ ...filter, closed: { $ne: null } }, { $set: { archived: true } })).matchedCount);
    return send(res, { archived: true });
  }
  if (op === "release") check(data.confirmed === true);
  send(res, await jobs.operate(req, filter._id, op, data.text, data.version));
});
router.post("/:device/schedule", async (req, res) => {
  p.allowed(req.user, "schedule");
  const key = binding(req);
  const data = p.parse(
    z.strictObject({ hour: z.number().int().min(0).max(23), revision, enabled: z.boolean() }),
    req.body
  );
  await record(req, "schedule");
  if (!data.enabled) {
    await Schedule.updateOne(key, { $set: { enabled: false, nonce: randomUUID() } });
    return send(res, { enabled: false });
  }
  p.enabled("schedules");
  p.allowed(req.user, "run");
  const c = await Connection.findOne({
    ...key,
    confirmed: true,
    revision: data.revision,
    verifiedAt: { $ne: null }
  }).lean();
  check(req.adminActionContext?.device && c);
  await Schedule.updateOne(
    key,
    {
      $set: {
        ...data,
        digest: p.binding(c),
        next: p.next(data.hour),
        nonce: randomUUID(),
        origin: policy.origin(),
        state: "scheduled",
        until: new Date(Date.now() + 7 * 86400000),
        adminDevice: req.adminActionContext.device
      }
    },
    { upsert: true }
  );
  send(res, { enabled: true });
});
async function batchStatus(batch) {
  const rows = await Run.find({
    owner: batch.owner,
    batch: batch.request,
    source: "batch",
    device: { $in: batch.targets }
  }).lean();
  const items = batch.targets.map(target => {
    const run = rows.find(x => String(x.device) === String(target));
    return run ? jobs.summary(run) : { device: String(target), status: batch.admitted ? "blocked" : "queued" };
  });
  const done = items.filter(x => x.closed || x.status === "blocked").length;
  const success = items.filter(x => x.status === "success").length;
  return {
    batch: batch.request,
    items,
    done,
    total: items.length,
    status:
      done < items.length ? "running" : success === items.length ? "success" : success ? "partial_success" : "failed"
  };
}
async function findBatch(req) {
  const batch = await Batch.findOne({
    owner: req.user._id,
    request: p.parse(revision, req.params.batch),
    targets: req.params.device
  }).lean();
  check(batch);
  return batch;
}

router.post("/:device/batch/:batch/cancel", async (req, res) => {
  p.allowed(req.user, "cancel");
  const batch = await findBatch(req);
  check(batch.admitted);
  const { items } = await batchStatus(batch);
  const outcomes = await Promise.allSettled(
    items.filter(x => x.id && !x.closed && !x.stop).map(x => jobs.operate(req, x.id, "cancel", null, x.version))
  );
  const result = await batchStatus(batch);
  send(res, { ...result, unconfirmed: outcomes.filter(x => x.status === "rejected").length });
});
router.post("/:device/batch", async (req, res) => {
  p.enabled("multiDevice");
  p.allowed(req.user, "run");
  const data = p.parse(
    z.strictObject({ requestId: z.uuid(), targets: z.array(z.strictObject({ device: id, revision })).length(2) }),
    req.body
  );
  check(data.targets[0].device === req.params.device && data.targets[0].device !== data.targets[1].device);
  const links = await Promise.all(
    data.targets.map(t =>
      Connection.findOne({ ...t, owner: req.user._id, verifiedAt: { $ne: null }, confirmed: true }).lean()
    )
  );
  check(links.every(Boolean));
  const receipt = { owner: req.user._id, request: data.requestId },
    digest = transport.hash(JSON.stringify(links.map(p.binding)));
  const created = await Batch.updateOne(
    receipt,
    {
      $setOnInsert: {
        digest,
        targets: links.map(c => c.device),
        expires: new Date(Date.now() + 30 * 86400000),
        admitted: false
      }
    },
    { upsert: true }
  );
  const batch = await Batch.findOne(receipt).lean();
  check(batch && batch.digest === digest);
  if (!created.upsertedCount) return send(res, await batchStatus(batch));
  await Promise.allSettled(
    links.map(c =>
      jobs.launch(req, c, {
        request: data.requestId,
        source: "batch",
        batch: data.requestId,
        validate: async () => p.enabled("multiDevice")
      })
    )
  );
  await Batch.updateOne(receipt, { $set: { admitted: true } });
  send(res, await batchStatus({ ...batch, admitted: true }));
});
router.post("/:device/proposals/:id", async (req, res) => {
  const data = p.parse(z.strictObject({ approve: z.boolean() }), req.body);
  const key = p.parse(id, req.params.id);
  p.allowed(req.user, "approve");
  check(await Proposal.exists({ ...binding(req), _id: key }));
  await record(req, data.approve ? "approve" : "decline");
  send(res, await require("../services/mika/delegation").decide(req, key, data.approve));
});
module.exports = router;

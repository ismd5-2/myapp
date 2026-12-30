"use strict";
// A web request and the single child that owns this connection may be on different hosts.
// Keep one short-lived, encrypted envelope per run. Never re-issue a claimed operation.
const { setTimeout: sleep } = require("node:timers/promises");
const { z } = require("zod");
const { Operation, Setup } = require("../../models/Facebook");
const access = require("../mcp/policy");
const accounts = require("./accounts");
const { eligible, kind, slotPattern } = require("./config");
const { validate } = require("./catalog");
const { adminFile } = require("./media");
const { id, wrap, unwrap } = require("../zaloBot/common");
const AppError = require("../appError");

const request = z.strictObject({
  slot: z
    .string()
    .regex(slotPattern)
    .refine(s => kind(s) === "personal"),
  revision: z.string().max(64),
  name: z.string().min(1).max(32),
  confirmed: z.boolean(),
  values: z.unknown()
});
const unavailable = () => {
  throw new AppError(409, "mcp.fbOffline");
};
const uncertain = () => {
  throw new AppError(504, "mcp.fbUncertain");
};
const binding = (cfg, run, lease) => ({
  _id: run,
  owner: cfg.owner,
  slot: cfg.slot,
  version: cfg.version,
  lease
});
function decode(record, context, phase) {
  const envelope = unwrap(record.sealed);
  if (
    envelope.phase !== phase ||
    envelope.ticket !== record.ticket ||
    Object.keys(context).some(k => context[k] !== envelope[k])
  )
    throw Error("invalid_operation");
  return envelope.content;
}
async function execute(req) {
  const user = await access.adminActor(req);
  if (!eligible(user) || accounts.external()) throw new AppError(403, "errors.forbidden");
  const parsed = request.safeParse(req.body);
  if (!parsed.success) throw new AppError(400, "mcp.fbBadOperation");
  const { slot, revision, name, confirmed, values } = parsed.data;
  const row = await accounts.read();
  if (row.host || row.owner !== String(user._id)) throw new AppError(403, "errors.forbidden");
  if (row.revision !== revision) throw new AppError(409, "mcp.stale");
  const saved = accounts.stored(row, slot);
  if (!saved?.run || !saved.lease || saved.probe || saved.state !== "online" || !(+saved.until > Date.now()))
    unavailable();
  const cfg = accounts.resolve(row, slot);
  if (!cfg?.session) unavailable();
  const args = validate(name, values, confirmed, cfg.session);
  if (args.file) args.file = await adminFile(name, args.file);
  const context = binding(cfg, saved.run, saved.lease);
  const ticket = id(),
    match = { ...context, ticket };
  const audit = decision => access.receipt(req, "facebook_operation", null, decision, name);
  await audit("admit");
  const expires = new Date(Date.now() + 40000);
  const sealed = wrap({ ...match, phase: "request", content: { name, args, deadline: +expires } });
  try {
    await Operation.deleteOne({ _id: saved.run, expires: { $lte: new Date() } });
    await Operation.create({ ...match, sealed, expires, phase: "request" });
  } catch (err) {
    if (err.code === 11000) throw new AppError(409, "mcp.fbBusy");
    throw new AppError(503, "mcp.failed");
  }
  try {
    const prefix = accounts.path(slot);
    while (Date.now() < +expires && !req.res?.destroyed) {
      const record = await Operation.findOne({ ...match, phase: "response" })
        .select("+sealed")
        .lean();
      if (record) {
        if (
          !eligible(await access.adminActor(req)) ||
          accounts.external() ||
          !(await Setup.exists({
            _id: row._id,
            owner: cfg.owner,
            [prefix + ".run"]: saved.run,
            [prefix + ".lease"]: saved.lease,
            [prefix + ".until"]: { $gt: new Date() }
          }))
        )
          throw new AppError(403, "errors.forbidden");
        const result = decode(record, context, "response");
        await audit(result.ok ? "allow" : "deny");
        if (!result.ok) uncertain();
        return result;
      }
      await sleep(400);
    }
    uncertain();
  } finally {
    // A closed browser cannot cancel work already dispatched. Keep that lease
    // until the child returns or the deadline passes.
    await Operation.deleteOne({ ...match, phase: { $ne: "claimed" } });
  }
}
async function claim(cfg, run, lease) {
  const context = binding(cfg, run, lease);
  const record = await Operation.findOneAndUpdate(
    { ...context, phase: "request", expires: { $gt: new Date(Date.now() + 3000) } },
    { $set: { phase: "claimed" }, $unset: { sealed: 1 } },
    { returnDocument: "before" }
  )
    .select("+sealed")
    .lean();
  if (!record) return null;
  const content = decode(record, context, "request");
  return { operation: { ticket: record.ticket, ...content } };
}
async function finish(cfg, run, lease, message) {
  const match = { ...binding(cfg, run, lease), ticket: message.ticket };
  const content = message.ok ? { ok: true, output: message.output } : { ok: false };
  const sealed = wrap({ ...match, phase: "response", content });
  await Operation.updateOne(
    { ...match, phase: "claimed", expires: { $gt: new Date() } },
    { $set: { sealed, phase: "response" } }
  );
}
module.exports = { execute, claim, finish };

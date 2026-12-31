"use strict";
// A web request and the single child that owns this connection may be on different hosts.
// Keep one short-lived, encrypted envelope per run. Never re-issue a claimed operation.
const { setTimeout: sleep } = require("node:timers/promises");
const segments = require("./segments");
const { Operation, Setup } = require("../../models/Facebook");
const accounts = require("./accounts");
const { validate } = require("./catalog");
const { adminFile } = require("./media");
const { id, wrap, unwrap } = require("../zaloBot/common");
const AppError = require("../appError");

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
async function dispatch(row, { slot, name, values, confirmed }, { audit, authorize, cancelled, agent }) {
  const saved = accounts.stored(row, slot);
  if (!saved?.run || !saved.lease || saved.probe || saved.state !== "online" || !(+saved.until > Date.now()))
    unavailable();
  const cfg = accounts.resolve(row, slot);
  if (!cfg?.session) unavailable();
  const args = validate(name, values, confirmed, cfg.session, cfg.account);
  if (args.file) args.file = await adminFile(name, args.file);
  const context = binding(cfg, saved.run, saved.lease);
  const ticket = id(),
    match = { ...context, ticket };
  await audit?.("admit");
  const expires = new Date(Date.now() + 40000);
  const sealed = wrap({ ...match, phase: "request", content: { name, args, deadline: +expires, agent } });
  try {
    await Operation.deleteOne({ _id: saved.run, expires: { $lte: new Date() } });
    await Operation.create({ ...match, sealed, expires, phase: "request" });
  } catch (err) {
    if (err.code === 11000) throw new AppError(409, "mcp.fbBusy");
    throw new AppError(503, "mcp.failed");
  }
  try {
    const prefix = accounts.path(slot);
    while (Date.now() < +expires && !cancelled?.()) {
      const record = await Operation.findOne({ ...match, phase: "response" })
        .select("+sealed")
        .lean();
      if (record) {
        if (
          !(await authorize()) ||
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
        if (result.parts) {
          const { base64 } = await segments.read(cfg.owner, result.parts);
          if (!agent || name !== "download" || !(await authorize())) throw new AppError(403, "errors.forbidden");
          result.output = base64;
          delete result.parts;
        }
        await audit?.(result.ok ? "allow" : "deny");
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
async function claim(cfg, run, lease, authorize) {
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
  if (content.agent && (!authorize || !(await authorize(content.agent)))) {
    await finish(cfg, run, lease, { ticket: record.ticket, ok: false });
    return null;
  }
  delete content.agent;
  return { operation: { ticket: record.ticket, ...content } };
}
async function finish(cfg, run, lease, message) {
  const match = { ...binding(cfg, run, lease), ticket: message.ticket };
  const content = message.ok ? { ok: true, output: message.output } : { ok: false };
  if (message.ok && message.output?.length >= 4 * 1024 * 1024) {
    const parts = await segments.persist(cfg.owner, new Date(Date.now() + 40000), { base64: message.output });
    delete content.output;
    content.parts = parts;
  }
  const sealed = wrap({ ...match, phase: "response", content });
  await Operation.updateOne(
    { ...match, phase: "claimed", expires: { $gt: new Date() } },
    { $set: { sealed, phase: "response" } }
  );
}
module.exports = { dispatch, claim, finish };

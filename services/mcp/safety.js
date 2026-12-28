"use strict";
const { z } = require("zod");
const { Policy, Agent, Approval, Remote } = require("../../models/Mcp");
const access = require("./policy");
const AppError = require("../appError");
const bad = () => new AppError(409, "mcp.stale");
async function guard(row) {
  const p = await access.policy();
  if (p.halted || (row && (row.emergencyEpoch || "initial") !== p.emergencyEpoch)) throw bad();
  return p.emergencyEpoch;
}
async function sweep() {
  await Promise.all([
    Agent.updateMany(
      { enabled: true },
      {
        $set: { enabled: false, state: "revoked", revision: access.nonce() },
        $unset: { nextAt: 1, device: 1, runRef: 1, leaseUntil: 1 }
      }
    ),
    Approval.updateMany({ state: "pending" }, { $set: { state: "invalid" } }),
    Remote.updateMany({}, { $set: { ok: false } })
  ]);
}
async function control(req) {
  access.requireGrant(req.user);
  access.requireGrant(req.user, "system.write");
  const args = z
    .strictObject({
      action: z.enum(["enableOps", "disableOps", "haltAll", "releaseHalt"]),
      revision: z.string().max(64),
      operationsRevision: z.string().max(64)
    })
    .safeParse(req.body);
  if (!args.success) throw new AppError(400, "mcp.invalid");
  const { action, revision, operationsRevision } = args.data;
  const current = await access.policy();
  const stop = action === "haltAll",
    resume = action === "releaseHalt",
    enable = action === "enableOps";
  if (
    current.revision !== revision ||
    current.operationsRevision !== operationsRevision ||
    current.halted !== resume ||
    (!stop && !resume && current.operations === enable)
  )
    throw bad();
  if (!stop) await access.receipt(req, "control", null, "admit", action);
  if (resume) await sweep();
  const update = { actions: {}, operations: enable, operationsRevision: access.nonce() };
  if (stop || resume)
    Object.assign(update, { halted: stop, enabled: false, revision: access.nonce(), emergencyEpoch: access.nonce() });
  if (revision === "off") Object.assign(update, { enabled: false, revision: access.nonce() });
  const match = {
    _id: access.key,
    revision: revision === "off" ? { $exists: false } : revision,
    operationsRevision: operationsRevision === "off" ? null : operationsRevision
  };
  try {
    const result = await Policy.updateOne(match, { $set: update }, { upsert: revision === "off" });
    if (!result.modifiedCount && !result.upsertedCount) throw bad();
  } catch (e) {
    if (e.code === 11000) throw bad();
    throw e;
  }
  access.changed();
  // Persist the block first. A failed cleanup or audit cannot release the lock.
  if (stop || action === "disableOps") {
    await require("../zaloBot/outbox").cancel({ source: { $in: ["mcp", "consent"] } });
    await require("../zaloBot/inbox").cancel({});
    await require("../zaloBot/outbox").telegram.cancel({ source: { $in: ["mcp", "consent"] } });
    await require("../zaloBot/inbox").telegram.cancel({});
    await require("../facebook/inbox").cancel({});
  }
  if (stop) await sweep();
  if (action === "disableOps") {
    await Agent.updateMany(
      { enabled: true, operationsRevision },
      {
        $set: { enabled: false, state: "revoked", revision: access.nonce() },
        $unset: { device: 1, runRef: 1, leaseUntil: 1, nextAt: 1 }
      }
    );
    await Approval.updateMany(
      { state: "pending", tool: { $in: require("./requests").names } },
      { $set: { state: "invalid" } }
    );
  }
  await access.receipt(req, "control", null, "allow", action);
  return { updated: true };
}
async function setAction(req) {
  access.requireGrant(req.user);
  access.requireGrant(req.user, "system.write");
  const registry = require("./requests");
  const data = z
    .strictObject({
      name: z.enum(registry.names),
      operationsRevision: z.string(),
      previous: z.string().nullable(),
      enabled: z.boolean()
    })
    .safeParse(req.body);
  if (!data.success) throw new AppError(400, "mcp.invalid");
  const { name, operationsRevision, previous, enabled } = data.data;
  if (Boolean(previous) === enabled) throw bad();
  for (const grant of registry.actions[name].grants) access.requireGrant(req.user, grant);
  const field = "actions." + name;
  await access.receipt(req, "control", null, "admit", enabled ? "enable_action" : "disable_action", { tool: name });
  const result = await Policy.updateOne(
    { _id: access.key, halted: { $ne: true }, operations: true, operationsRevision, [field]: previous },
    enabled ? { $set: { [field]: access.nonce() } } : { $unset: { [field]: 1 } }
  );
  if (!result.modifiedCount) throw bad();
  access.changed();
  if (!enabled) await Approval.updateMany({ state: "pending", tool: name }, { $set: { state: "invalid" } });
  await access.receipt(req, "control", null, "allow", enabled ? "enable_action" : "disable_action", { tool: name });
  return { updated: true };
}
module.exports = { control, guard, setAction };

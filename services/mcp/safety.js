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
  const update = { operations: enable, operationsRevision: access.nonce() };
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
  if (stop) await sweep();
  await access.receipt(req, "control", null, "allow", action);
  return { updated: true };
}
module.exports = { control, guard };

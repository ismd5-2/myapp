"use strict";
const { randomUUID } = require("node:crypto");
const Account = require("../../../models/McpChatgpt");
const access = require("../policy");
const vault = require("../../secretCrypto");
const AppError = require("../../appError");
const { check, Fault } = require("./openai");
const day = 86400000;
const calendar = now => new Date(now + 7 * 3600000).toISOString().slice(0, 10);
function initial() {
  return {
    host: "urn:uuid:" + randomUUID(),
    accounts: [],
    links: [],
    notes: [],
    tasks: [],
    history: [],
    seen: [],
    models: [],
    settings: {
      mode: "read",
      tools: ["system_health", "system_version"],
      day: 20,
      month: 300,
      hour: 7,
      watch: false,
      daily: false,
      inbox: false,
      notify: false,
      media: false,
      handoff: false
    },
    usage: {},
    state: "idle"
  };
}
function account(data) {
  return data.accounts.find(a => a.id === data.active);
}
function clean(data, now = Date.now()) {
  const today = calendar(now);
  if (data.report?.expires <= now) delete data.report;
  if (data.pending?.expires <= now) delete data.pending;
  for (const key of ["tasks", "notes", "seen", "history"]) data[key] = data[key].filter(t => t.expires > now);
  if (data.usage.month !== today.slice(0, 7))
    data.usage = { month: today.slice(0, 7), calls: 0, tokens: 0, unknown: 0, byRole: {} };
  if (data.usage.date !== today) Object.assign(data.usage, { date: today, today: 0 });
  return data;
}
function load(row) {
  return clean(row?.secret ? JSON.parse(vault.decrypt(row.secret)) : initial());
}
function permit(user) {
  if (user?.role !== "admin") throw new AppError(403, "errors.forbidden");
  for (const grant of ["mcp.write", "system.write", "secrets.write"]) access.requireGrant(user, grant);
}
function activePolicy(row, p) {
  return !!(
    p.enabled &&
    p.operations &&
    !p.halted &&
    row.origin === access.origin() &&
    row.serverRevision === p.revision &&
    row.operationsRevision === p.operationsRevision &&
    row.emergencyEpoch === p.emergencyEpoch
  );
}
function bind(row, p, req) {
  check(p.enabled && p.operations && !p.halted, "stopped");
  Object.assign(row, {
    device: req.adminActionContext.device,
    origin: access.origin(),
    serverRevision: p.revision,
    operationsRevision: p.operationsRevision,
    emergencyEpoch: p.emergencyEpoch
  });
}
const stale = () => new AppError(409, "mcp.stale");
function failure(err) {
  return err instanceof Fault ? err.message : "unavailable";
}
async function pause(owner) {
  await Account.updateOne(
    { _id: owner },
    { $set: { enabled: false }, $inc: { revision: 1 }, $unset: { lease: 1, until: 1, nextAt: 1 } }
  );
  access.changed(owner);
}
async function transact(owner, revision, work, background) {
  const lease = access.nonce();
  if (revision === 0 && !background) {
    try {
      await Account.updateOne({ _id: owner }, { $setOnInsert: { revision: 0, enabled: false } }, { upsert: true });
    } catch (err) {
      if (err.code !== 11000) throw err;
    }
  }
  const row = await Account.findOneAndUpdate(
    {
      _id: owner,
      revision,
      $or: [{ until: null }, { until: { $lte: new Date() } }],
      ...(background && { enabled: true, nextAt: { $lte: new Date() } })
    },
    { $set: { lease, until: new Date(Date.now() + 150000) } },
    { returnDocument: "after" }
  )
    .select("+secret")
    .lean();
  if (!row) {
    if (background) return;
    throw stale();
  }
  const filter = () => ({ _id: owner, revision: row.revision, lease, until: { $gt: new Date() } });
  const signal = AbortSignal.timeout(110000);
  try {
    const data = load(row);
    async function guard() {
      signal.throwIfAborted();
      background?.assertLease();
      const p = await access.policy();
      check(activePolicy(row, p) && (await Account.exists(filter())), "stopped");
      const user = await access.backgroundActor(owner, row.device);
      check(user, "stopped");
      try {
        permit(user);
      } catch {
        check(false, "stopped");
      }
      return user;
    }
    async function save(final = false) {
      background?.assertLease();
      const state = JSON.stringify(clean(data));
      check(Buffer.byteLength(state) < 1800000, "full");
      const fields = { secret: vault.encrypt(state) };
      for (const key of [
        "device",
        "enabled",
        "origin",
        "nextAt",
        "operationsRevision",
        "serverRevision",
        "emergencyEpoch"
      ])
        if (row[key] !== undefined) fields[key] = row[key];
      const updated = await Account.updateOne(filter(), {
        $set: fields,
        ...(final && !background && { $inc: { revision: 1 } })
      });
      if (!updated.matchedCount) throw stale();
      if (final && !background) row.revision++;
    }
    const result = await work({ data, row, guard, save, signal, owner });
    await save(true);
    return result;
  } finally {
    await Account.updateOne({ _id: owner, lease }, { $unset: { lease: 1, until: 1 } });
    if (!background) access.changed(owner);
  }
}
module.exports = {
  day,
  calendar,
  initial,
  clean,
  load,
  account,
  permit,
  activePolicy,
  bind,
  failure,
  pause,
  transact,
  Account
};

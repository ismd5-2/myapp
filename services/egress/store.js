"use strict";
const mongoose = require("mongoose");
const AppError = require("../appError");
const policy = require("./policy");
const scopes = require("./scopes");
const collection = () => mongoose.connection.db.collection("outboundstate");
const catalog = require("./catalog");
const { randomUUID } = require("node:crypto");
const { profiles } = catalog;
// Discovery is shared across app and worker processes, independent of both
// the rolling activity log and the administrator's encrypted policy revision.
const registrations = new WeakMap();
async function observe(scope) {
  const db = mongoose.connection.db;
  if (!db || !scopes.dynamic(scope)) return;
  let seen = registrations.get(db);
  if (!seen) registrations.set(db, (seen = new Map()));
  if (!seen.has(scope)) {
    const write = collection()
      .updateOne({ _id: "service:" + scope }, { $setOnInsert: { scope } }, { upsert: true })
      .then(result => {
        seen.set(scope, true);
        if (result.upsertedCount) changed?.();
      })
      .catch(() => {
        // A catalogue hint is optional. Retry next time without changing the
        // route or repeating a delivery. Policy reads must still succeed.
        seen.delete(scope);
      });
    seen.set(scope, write);
  }
  return seen.get(scope);
}
async function services() {
  const rows = await collection()
    .find({ _id: /^service:/ }, { projection: { scope: 1 } })
    .sort({ _id: 1 })
    .toArray();
  return rows.filter(r => scopes.dynamic(r.scope) && r._id === "service:" + r.scope).map(r => r.scope);
}
async function load(request) {
  if (request) await observe(request.scope);
  const { state, byId, byGroup } = await catalog.load();
  if (!request) return state;
  const { scope, override } = request;
  const target = policy.routeFor(state, scope, override)?.target;
  const group = byGroup.get(target);
  const selected = group ? group.members.map(id => byId.get(id)) : [byId.get(target)];
  // Decrypt credentials only for the member that is actually attempted.
  // A strict route can refer to a large group but will only need one record.
  const rows = selected.filter(p => p && (!group || p.enabled));
  return { ...state, profiles: rows, groups: group ? [group] : [] };
}
async function validateVpn(p) {
  const path = require("node:path").join(__dirname, "../../scripts/vpn_gateway.py");
  await new Promise((resolve, reject) => {
    const child = require("node:child_process").execFile(
      "python3",
      ["-I", path, "check"],
      { timeout: 4000, env: { PATH: process.env.PATH } },
      err => (err ? reject(new AppError(400, "egress.badVpn")) : resolve())
    );
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify({ type: p.type, conf: p.conf }));
  });
}
async function write({ revision, action, row }) {
  const current = await catalog.load();
  if (revision !== current.state.revision) throw catalog.conflict();
  // Manual preconfiguration and the installed crawler use the same ID.
  // Preserve any old alias so its owner can still remove it explicitly.
  if (action === "rule" && scopes.addon(row?.scope) && !Object.hasOwn(current.state.rules, row.scope))
    row = { ...row, scope: scopes.addonScope(row.scope.slice(6)) };
  if (action === "rule" && scopes.dynamic(row?.scope) && !Object.hasOwn(current.state.rules, row.scope)) {
    // Only the server transport can introduce a new service, never an API payload.
    const known = await collection().findOne(
      { _id: "service:" + row.scope, scope: row.scope },
      { projection: { _id: 1 } }
    );
    if (!known) throw new AppError(400, "egress.invalid");
  }
  let original;
  if (action === "profile" && row?.id && current.byId.has(row.id))
    [original] = await catalog.hydrate([current.byId.get(row.id)]);
  const next = policy.change(current.state, action, row, original);
  if (action === "profile") {
    const p = row.id ? next.profiles.find(p => p.id === row.id) : next.profiles.at(-1);
    if (policy.vpn(p) && (!original || row.conf)) await validateVpn(p);
  }
  return catalog.save(current, next, action, row);
}
async function statuses(items) {
  const health = {};
  for (let i = 0; i < items.length; i += 500) {
    const generations = new Map(items.slice(i, i + 500).map(p => [p.id, p.generation]));
    const rows = profiles().find(
      { _id: { $in: [...generations.keys()] } },
      { projection: { generation: 1, health: 1 } }
    );
    for await (const r of rows) if (r.health && generations.get(r._id) === r.generation) health[r._id] = r.health;
  }
  return health;
}
async function due(cutoff, limit) {
  const { byId } = await catalog.load();
  const rows = await profiles()
    .find(
      { enabled: true, next: { $lte: cutoff }, until: { $lte: Date.now() } },
      { projection: { _id: 1, generation: 1 } }
    )
    .sort({ next: 1, _id: 1 })
    .limit(limit)
    .toArray();
  const batch = rows.filter(r => byId.get(r._id)?.generation === r.generation).map(r => byId.get(r._id));
  return catalog.hydrate(batch);
}
async function queue(revision) {
  const state = await load();
  if (revision !== state.revision) throw catalog.conflict();
  const now = Date.now();
  const result = await profiles().updateMany(
    { enabled: true, until: { $lte: now }, next: { $gt: now } },
    { $set: { next: now, requested: true } }
  );
  return { queued: result.modifiedCount };
}
async function claim(p, manual) {
  const now = Date.now();
  return profiles().findOneAndUpdate(
    {
      _id: p.id,
      generation: p.generation,
      enabled: true,
      until: { $lte: now },
      ...(manual ? {} : { next: { $lte: now } })
    },
    { $set: { until: now + 55000, claimId: randomUUID() } },
    { returnDocument: "after", projection: { until: 1, generation: 1, health: 1, claimId: 1, requested: 1 } }
  );
}
function fence(row) {
  return {
    _id: row._id,
    generation: row.generation,
    until: { $eq: row.until, $gt: Date.now() },
    claimId: row.claimId,
    enabled: true
  };
}
async function report(row, health) {
  const result = await profiles().updateOne(fence(row), {
    $set: { health, until: 0, next: Date.now() + 120000 },
    $unset: { requested: "", claimId: "" }
  });
  return result.modifiedCount === 1;
}
async function release(row) {
  await profiles().updateOne(fence(row), { $set: { until: 0 }, $unset: { claimId: "" } });
}
async function disable(p, lease, health) {
  // A re-enable or edit creates a new generation. A late check may never
  // disable that replacement, even if another worker has claimed its lease.
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = await catalog.load();
    const item = current.byId.get(p.id);
    if (
      !item?.enabled ||
      item.generation !== lease.generation ||
      lease._id !== p.id ||
      p.generation !== lease.generation
    )
      return false;
    const next = { ...current.state, revision: current.state.revision + 1, profiles: current.state.profiles.slice() };
    next.profiles[next.profiles.indexOf(item)] = { ...p, enabled: false, generation: randomUUID() };
    try {
      await catalog.save(current, next, "profile", { id: p.id }, { lease, health });
      return true;
    } catch (error) {
      if (error.i18nKey !== "egress.conflict") throw error;
    }
  }
  return false;
}
const pending = [];
let timer,
  changed,
  lastSignal = 0;
function listen(callback) {
  changed = callback;
}
function event(scope, id, start, ok, code, up = 0, down = 0) {
  if (!mongoose.connection.db) return;
  const at = Date.now();
  pending.push({ at, scope, id: id || "direct", ms: at - start, ok, code, up, down });
  if (pending.length > 250) pending.shift();
  if (!timer) timer = setTimeout(flush, 1000).unref();
}
async function flush() {
  clearTimeout(timer);
  timer = null;
  if (!pending.length) return;
  const batch = pending.splice(0);
  try {
    await collection().updateOne(
      { _id: "recent" },
      { $push: { items: { $each: batch, $slice: -250 } } },
      { upsert: true }
    );
    if (changed && Date.now() - lastSignal >= 10000) {
      lastSignal = Date.now();
      changed();
    }
  } catch {
    // Telemetry must never trigger a duplicate delivery.
  }
}
async function recent() {
  const row = await collection().findOne({ _id: "recent" });
  return row?.items?.slice().reverse() || [];
}
module.exports = {
  listen,
  services,
  load,
  write,
  claim,
  release,
  disable,
  report,
  statuses,
  event,
  flush,
  recent,
  due,
  queue,
  vpnProfiles: catalog.vpnProfiles,
  hydrate: catalog.hydrate
};

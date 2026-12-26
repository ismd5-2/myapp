"use strict";
const mongoose = require("mongoose");
const cipher = require("../secretCrypto");
const AppError = require("../appError");
const policy = require("./policy");
const collection = () => mongoose.connection.db.collection("outboundstate");
const confidential = () => mongoose.connection.db.collection("outboundpolicies");
let cached;
async function load() {
  // Read the revision on the primary before opening a new route, including on workers.
  if (!mongoose.connection.db) {
    if (process.env.NODE_ENV === "test" && !cached) return policy.empty();
    throw new AppError(503, "egress.unavailable");
  }
  const head = await confidential().findOne({ _id: "active" }, { projection: { version: 1 } });
  if (!head) return policy.empty();
  if (head.version && cached?.version === head.version) return cached.state;
  const row = await confidential().findOne({ _id: "active" });
  if (!row?.secretEncrypted) throw new AppError(503, "egress.unavailable");
  const state = JSON.parse(cipher.decrypt(row.secretEncrypted));
  if (state.revision !== row.revision || !state.rules || !Array.isArray(state.profiles))
    throw new AppError(503, "egress.unavailable");
  cached = { version: row.version, state };
  return state;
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
  const state = await load();
  if (revision !== state.revision) throw new AppError(409, "egress.conflict");
  const next = policy.change(state, action, row);
  if (
    action === "delete" &&
    (await mongoose.connection.db
      .collection("cronjobs")
      .findOne({ "request.outbound": row.id }, { projection: { _id: 1 } }))
  )
    throw new AppError(409, "egress.inUse");
  if (action === "profile") {
    const p = row.id ? next.profiles.find(p => p.id === row.id) : next.profiles.at(-1);
    if (policy.vpn(p)) await validateVpn(p);
  }
  const secretEncrypted = cipher.encrypt(JSON.stringify(next));
  const version = require("node:crypto").randomUUID();
  try {
    const result = await confidential().updateOne(
      { _id: "active", revision },
      { $set: { secretEncrypted, revision: next.revision, version } },
      { upsert: revision === 0 }
    );
    if (!result.modifiedCount && !result.upsertedCount) throw new AppError(409, "egress.conflict");
  } catch (error) {
    if (error.code === 11000) throw new AppError(409, "egress.conflict");
    throw error;
  }
  cached = { version, state: next };
  if (action === "delete") await collection().deleteOne({ _id: row.id });
  return next;
}
async function statuses(profiles) {
  if (!profiles.length) return {};
  const rows = await collection()
    .find({ _id: { $in: profiles.map(p => p.id) } }, { projection: { health: 1, generation: 1 } })
    .toArray();
  return Object.fromEntries(
    rows
      .filter(r => r.health && profiles.some(p => p.id === r._id && p.generation === r.generation))
      .map(r => [r._id, r.health])
  );
}
async function claim(p, manual) {
  const now = Date.now();
  try {
    const row = await collection().findOneAndUpdate(
      {
        _id: p.id,
        $and: [
          { $or: [{ until: { $exists: false } }, { until: { $lte: now } }] },
          ...(manual
            ? []
            : [{ $or: [{ next: { $exists: false } }, { next: { $lte: now } }, { generation: { $ne: p.generation } }] }])
        ]
      },
      { $set: { until: now + 55000, generation: p.generation } },
      { upsert: true, returnDocument: "after" }
    );
    return row;
  } catch (error) {
    if (error.code === 11000) return null;
    throw error;
  }
}
async function report(row, health) {
  const result = await collection().updateOne(
    { _id: row._id, generation: row.generation, until: row.until },
    { $set: { health, until: 0, next: Date.now() + 120000 } }
  );
  return result.modifiedCount === 1;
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
module.exports = { listen, load, write, claim, report, statuses, event, flush, recent };

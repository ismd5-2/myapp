"use strict";
const { randomUUID } = require("node:crypto");
const mongoose = require("mongoose");
const cipher = require("../secretCrypto");
const AppError = require("../appError");
const policy = require("./policy");
const bootstrap = require("../../migrations/20261231_001_outbound_catalog");

const db = () => mongoose.connection.db;
const heads = () => db().collection("outboundpolicies");
const profiles = () => db().collection("outboundprofiles");
const routes = () => db().collection("outboundroutes");
const seal = data => cipher.encrypt(JSON.stringify(data));
const read = data => JSON.parse(cipher.decrypt(data));
const unavailable = () => new AppError(503, "egress.unavailable");
const conflict = () => new AppError(409, "egress.conflict");
const transaction = work =>
  mongoose.connection.getClient().withSession(session =>
    session.withTransaction(() => work(session), {
      readConcern: { level: "snapshot" },
      writeConcern: { w: "majority" }
    })
  );
let cached, indexes;
async function ensureIndexes() {
  const database = db();
  if (indexes?.database !== database) {
    const ready = bootstrap.up({ db: database });
    indexes = { database, ready };
    ready.catch(() => {
      if (indexes?.ready === ready) indexes = null;
    });
  }
  await indexes.ready;
}
function header(state) {
  const { revision, maxActiveVpn } = state;
  return {
    _id: "active",
    storage: 2,
    revision,
    version: randomUUID(),
    secretEncrypted: seal({
      revision,
      maxActiveVpn,
      activeVpn: policy.activeVpn(state),
      profiles: state.profiles.length,
      groups: state.groups.length,
      rules: Object.keys(state.rules).length
    })
  };
}
function document(p, order) {
  return {
    _id: p.id,
    order,
    enabled: p.enabled,
    vpn: policy.vpn(p),
    generation: p.generation,
    next: 0,
    until: 0,
    summaryEncrypted: seal(policy.summary(p)),
    secretEncrypted: seal(p)
  };
}
function decode(row, field) {
  const p = read(row[field]);
  if (p.id !== row._id || p.enabled !== row.enabled || p.generation !== row.generation || policy.vpn(p) !== row.vpn)
    throw unavailable();
  return p;
}
function route(kind, id, value, order) {
  return { _id: id, order, secretEncrypted: seal({ kind, id, value }) };
}
// Legacy readers require a profiles array in the encrypted head. A v2 head
// deliberately omits it so a stale worker cannot silently use a direct route.
async function migrate(old) {
  const legacy = read(old.secretEncrypted);
  if (
    !Array.isArray(legacy.profiles) ||
    !Array.isArray(legacy.groups) ||
    !legacy.rules ||
    legacy.revision !== old.revision
  )
    throw unavailable();
  const state = { ...legacy, maxActiveVpn: policy.defaultVpnLimit };
  policy.checkCapacity(state);
  await ensureIndexes();
  await transaction(async session => {
    const result = await heads().replaceOne(
      { _id: "active", revision: old.revision, secretEncrypted: old.secretEncrypted },
      header(state),
      { session }
    );
    if (!result.matchedCount) return;
    if (
      (await profiles().findOne({}, { projection: { _id: 1 }, session })) ||
      (await routes().findOne({}, { projection: { _id: 1 }, session }))
    )
      throw unavailable();
    const rows = state.profiles.map(document);
    if (rows.length) {
      const previous = await db()
        .collection("outboundstate")
        .find({ _id: { $in: rows.map(p => p._id) } }, { session })
        .toArray();
      for (const p of rows) {
        const last = previous.find(r => r._id === p._id && r.generation === p.generation);
        if (last?.health) {
          p.health = last.health;
          p.next = last.next || 0;
        }
      }
      await profiles().insertMany(rows, { session });
    }
    const entries = [
      ...state.groups.map((g, i) => route("group", g.id, g, i)),
      ...Object.entries(state.rules).map(([scope, r], i) => route("rule", scope, r, i))
    ];
    if (entries.length) await routes().insertMany(entries, { session });
  });
}
function remember(version, state) {
  cached = {
    database: db(),
    version,
    state,
    byId: new Map(state.profiles.map(p => [p.id, p])),
    byGroup: new Map(state.groups.map(g => [g.id, g]))
  };
  return cached;
}
async function load() {
  if (!db()) {
    if (process.env.NODE_ENV === "test" && !cached)
      return { state: policy.empty(), byId: new Map(), byGroup: new Map() };
    throw unavailable();
  }
  // Only summaries without credentials are cached. Never load every VPN file on
  // a cache miss. Recheck the version after both cursors to fence mixed reads.
  for (let attempt = 0; attempt < 5; attempt++) {
    const head = await heads().findOne({ _id: "active" });
    if (!head) {
      if (cached?.database === db() && cached.version === null) return cached;
      if (
        (await routes().findOne({}, { projection: { _id: 1 } })) ||
        (await profiles().findOne({}, { projection: { _id: 1 } }))
      ) {
        if (await heads().findOne({ _id: "active" })) continue;
        throw unavailable();
      }
      return remember(null, policy.empty());
    }
    if (head.storage === undefined) {
      await migrate(head);
      continue;
    }
    if (head.storage !== 2 || !head.version) throw unavailable();
    if (cached?.database === db() && cached.version === head.version) return cached;
    const config = read(head.secretEncrypted);
    if (config.revision !== head.revision) throw unavailable();
    const state = { ...policy.empty(), revision: head.revision, maxActiveVpn: config.maxActiveVpn };
    const projection = { summaryEncrypted: 1, enabled: 1, generation: 1, vpn: 1 };
    for await (const row of profiles().find({}, { projection }).sort({ order: 1, _id: 1 }))
      state.profiles.push(decode(row, "summaryEncrypted"));
    for await (const row of routes().find({}).sort({ order: 1, _id: 1 })) {
      const { kind, id, value } = read(row.secretEncrypted);
      if (id !== row._id) throw unavailable();
      if (kind === "group" && value.id === id) state.groups.push(value);
      else if (kind === "rule" && id !== "__proto__") state.rules[id] = value;
      else throw unavailable();
    }
    if (!(await heads().findOne({ _id: "active", version: head.version }, { projection: { _id: 1 } }))) continue;
    if (
      policy.activeVpn(state) !== config.activeVpn ||
      state.profiles.length !== config.profiles ||
      state.groups.length !== config.groups ||
      Object.keys(state.rules).length !== config.rules
    )
      throw unavailable();
    policy.checkCapacity(state);
    return remember(head.version, state);
  }
  throw unavailable();
}
// The host launches a short-lived process on each timer tick. Avoid loading
// disabled profiles, ordinary proxies or the routing catalogue in that process.
async function* vpnProfiles() {
  let head = await heads().findOne({ _id: "active" });
  if (head?.storage !== 2) {
    await load();
    head = await heads().findOne({ _id: "active" });
    if (!head) return;
  }
  const config = read(head.secretEncrypted);
  const { activeVpn, maxActiveVpn } = config;
  if (
    head.storage !== 2 ||
    !head.version ||
    head.revision !== config.revision ||
    !Number.isSafeInteger(activeVpn) ||
    activeVpn < 0 ||
    (maxActiveVpn !== null && (!Number.isSafeInteger(maxActiveVpn) || activeVpn > maxActiveVpn))
  )
    throw unavailable();
  let count = 0;
  const cursor = profiles()
    .find({ enabled: true, vpn: true }, { projection: { summaryEncrypted: 0 } })
    .sort({ _id: 1 })
    .batchSize(32);
  for await (const row of cursor) {
    if (++count > activeVpn) throw unavailable();
    yield decode(row, "secretEncrypted");
  }
  // The host accepts only a complete array and a successful exit code.
  if (
    count !== activeVpn ||
    !(await heads().findOne({ _id: "active", version: head.version }, { projection: { _id: 1 } }))
  )
    throw unavailable();
}
async function hydrate(summaries) {
  const result = [];
  for (let i = 0; i < summaries.length; i += 100) {
    const batch = summaries.slice(i, i + 100);
    const rows = await profiles()
      .find({ _id: { $in: batch.map(p => p.id) } }, { projection: { summaryEncrypted: 0 } })
      .toArray();
    const lookup = new Map(rows.map(row => [row._id, row]));
    for (const p of batch) {
      const row = lookup.get(p.id);
      if (!row || p.generation !== row.generation || p.enabled !== row.enabled) throw conflict();
      result.push(decode(row, "secretEncrypted"));
    }
  }
  return result;
}
async function save(current, next, action, row, automatic) {
  await ensureIndexes();
  const head = header(next);
  const { version } = current;
  const isProfile = action === "profile";
  const list = isProfile ? next.profiles : next.groups;
  const value = row.id ? list.find(item => item.id === row.id) : list.at(-1);
  try {
    await transaction(async session => {
      if (!version) await heads().insertOne(head, { session });
      else {
        const result = await heads().replaceOne({ _id: "active", version, revision: current.state.revision }, head, {
          session
        });
        if (!result.matchedCount) throw conflict();
      }
      if (action === "delete") {
        if (
          await db()
            .collection("cronjobs")
            .findOne({ "request.outbound": row.id }, { projection: { _id: 1 }, session })
        )
          throw new AppError(409, "egress.inUse");
        const collection = current.byId.has(row.id) ? profiles() : routes();
        if (!(await collection.deleteOne({ _id: row.id }, { session })).deletedCount) throw conflict();
      } else if (isProfile) {
        const doc = document(value, next.revision);
        if (!row.id) await profiles().insertOne(doc, { session });
        else {
          const match = { _id: value.id, generation: current.byId.get(value.id).generation };
          if (automatic) {
            match.enabled = true;
            match.claimId = automatic.lease.claimId;
            match.until = { $eq: automatic.lease.until, $gt: Date.now() };
            doc.health = { ...automatic.health, autoDisabled: true };
          }
          const old = await profiles().findOne(match, { session, projection: { order: 1 } });
          if (!old) throw conflict();
          doc.order = old.order;
          await profiles().replaceOne(match, doc, { session });
        }
      } else if (action === "group" || action === "rule") {
        const id = action === "group" ? value.id : row.scope;
        const entry = action === "group" ? value : next.rules[id];
        if (!entry) await routes().deleteOne({ _id: id }, { session });
        else
          await routes().updateOne(
            { _id: id },
            {
              $set: { secretEncrypted: route(action, id, entry).secretEncrypted },
              $setOnInsert: { order: next.revision }
            },
            { session, upsert: true }
          );
      }
    });
  } catch (error) {
    if (error.code === 11000) throw conflict();
    throw error;
  }
  if (isProfile) list[list.indexOf(value)] = policy.summary(value);
  return remember(head.version, next).state;
}
module.exports = { load, save, hydrate, profiles, conflict, vpnProfiles };

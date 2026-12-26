"use strict";
const { z } = require("zod");
const { createHash, randomBytes } = require("node:crypto");
const { Record, Meter } = require("../../../models/McpDesk");
const crypto = require("../../secretCrypto");
const source = require("../../githubRepository");
const AppError = require("../../appError");
const day = 86400000;
const digest = s => createHash("sha256").update(s).digest("hex");
const version = z.string().regex(/^[\w-]{43}$/);
const count = z.number().int().min(0).max(1e10);
const money = z.number().min(0).max(1e9).nullable();
const sha = z.string().regex(/^[a-f0-9]{64}$/);
const at = z.iso.datetime();
const apk = z.strictObject({
  product: z.enum(["agent", "native", "notifyvn"]),
  version: z
    .string()
    .regex(/^\d+\.\d+\.\d+$/)
    .max(24),
  code: count.positive(),
  bytes: count.positive(),
  digest: sha,
  expected: sha.nullable(),
  builtAt: at
});
const schemas = {
  costs: z.strictObject({ at, aws: money, vps: money, r2: money, ai: money, budget: money }),
  analytics: z.strictObject({ at, sessions: count, conversions: count, previous: count }),
  sentry: z.strictObject({ at, issues: count, errors: count, slowRequests: count }),
  telemetry: z.strictObject({ at, batteryPct: count.max(100), availableMb: count, background: z.boolean() }),
  packages: z
    .strictObject({ at, builds: z.array(apk).min(1).max(12) })
    .refine(
      d =>
        new Set(d.builds.map(r => r.product + ":" + r.code)).size === d.builds.length &&
        d.builds.every(r => Date.parse(r.builtAt) <= Date.parse(d.at))
    ),
  architecture: z.strictObject({
    at,
    commit: z.string().regex(/^[a-f0-9]{40}$/),
    modules: count,
    duplicates: count,
    unreferenced: count,
    dependencies: count,
    drift: count,
    majorUpdates: count.nullable()
  }),
  migration: z.strictObject({
    at,
    requiredMb: count,
    availableMb: count,
    missingSettings: count,
    changedSettings: count,
    latencyMs: count.nullable(),
    previousMs: count.nullable(),
    duplicateBytes: z.number().int().nonnegative()
  })
};
const lifetimes = {
  costs: 3,
  analytics: 2,
  sentry: 1,
  telemetry: 1 / 24,
  packages: 30,
  architecture: 30,
  migration: 2
};
async function project() {
  const r = await source.current();
  if (!r && process.env.UPDATE_SSH_FINGERPRINT && process.env.UPDATE_SSH_ENABLED !== "false")
    throw new AppError(409, "mcp.remoteSource");
  return digest(
    JSON.stringify([
      require("../../loginMethodsSettings").origin(),
      r?.repositoryId,
      r?.repository,
      r?.installationId,
      r?.sourceRevision,
      r?.appRevision
    ])
  );
}
const stale = () => new AppError(409, "mcp.stale");
function validate(slot, data, now) {
  if (!Object.hasOwn(schemas, slot)) return false;
  const checked = schemas[slot].safeParse(data);
  return checked.success && Date.parse(data.at) <= now && now - Date.parse(data.at) < lifetimes[slot] * day;
}
async function write(owner, key, slot, revision, data, expiresAt) {
  const filter = { owner, project: key, slot };
  await Record.init();
  if (data === null) {
    if (!revision || !(await Record.deleteOne({ ...filter, revision })).deletedCount) throw stale();
    return;
  }
  const update = {
    secret: crypto.encrypt(JSON.stringify(data)),
    revision: randomBytes(32).toString("base64url"),
    expiresAt
  };
  try {
    const result = await Record.updateOne(
      { ...filter, ...(revision ? { revision, expiresAt: { $gt: new Date() } } : { expiresAt: { $lte: new Date() } }) },
      { $set: update },
      { upsert: revision === null }
    );
    if (!result.matchedCount && !result.upsertedCount) throw stale();
  } catch (e) {
    if (e.code === 11000) throw stale();
    throw e;
  }
}
async function read(owner, key, slot, now = Date.now()) {
  const row = await Record.findOne({ owner, project: key, slot, expiresAt: { $gt: new Date(now) } })
    .select("+secret")
    .maxTimeMS(900)
    .lean();
  if (!row) return null;
  const data = JSON.parse(crypto.decrypt(row.secret));
  return { data, revision: row.revision, expiresAt: row.expiresAt };
}
async function inputs(owner, key, slots, now) {
  const rows = await Record.find({ owner, project: key, slot: { $in: slots }, expiresAt: { $gt: new Date(now) } })
    .select("+secret")
    .maxTimeMS(900)
    .lean();
  const results = {};
  for (const row of rows) {
    const data = JSON.parse(crypto.decrypt(row.secret));
    if (validate(row.slot, data, now)) results[row.slot] = data;
  }
  return results;
}
const daily = 96;
async function quota(owner, units = 0, now = Date.now()) {
  const start = Math.floor((now + 7 * 3600000) / day) * day - 7 * 3600000;
  const key = digest(String(owner) + "/" + start);
  if (!units)
    return { limit: daily, used: (await Meter.findById(key).lean())?.used || 0, reset: new Date(start + day) };
  if (!Number.isInteger(units) || units < 1 || units > daily) throw stale();
  try {
    await Meter.findOneAndUpdate(
      { _id: key, $or: [{ used: { $lte: daily - units } }, { used: { $exists: false } }] },
      { $inc: { used: units }, $setOnInsert: { expiresAt: new Date(start + 2 * day) } },
      { upsert: true }
    );
  } catch (e) {
    if (e.code === 11000) throw new AppError(429, "mcp.deskExhausted");
    throw e;
  }
}
module.exports = { day, project, version, schemas, lifetimes, validate, read, write, quota, inputs };

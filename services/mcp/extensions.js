"use strict";
const { z } = require("zod");
const { createHash } = require("node:crypto");
const semver = require("semver");
const Addon = require("../../models/Addon");
const governance = require("../addons/governance");
const sdk = require("../addons/mcp");
const id = z.string().regex(/^[a-z][a-z0-9-]{2,49}$/);
const name = z.string().regex(/^[a-z][a-z0-9_]{1,31}$/);
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const extension = z.strictObject({ id, name, revision: digest });
const base = { id, name, version: z.string().max(128) };
const outputSchema = z.discriminatedUnion("projection", [
  z.strictObject({ ...base, projection: z.literal("release"), dataVersion: z.number().int().positive() }),
  z.strictObject({
    ...base,
    projection: z.literal("health"),
    failures: z.number().int().nonnegative(),
    lastSuccess: z.iso.datetime().nullable()
  }),
  z.strictObject({
    ...base,
    projection: z.literal("capabilities"),
    native: z.boolean(),
    permissions: z.number().int().min(0).max(5)
  })
]);
const definition = {
  description:
    "Read one operator-approved addon report, bound to an exact installation and declaration. Executes no addon code.",
  inputSchema: z.strictObject({}),
  outputSchema: z.strictObject({ report: outputSchema })
};
const eligible = { enabled: true, "health.quarantinedAt": null, "manifest.mcp.version": 1 };
const fields =
  "_id digest manifest.id manifest.version manifest.mcp manifest.dataVersion manifest.permissions manifest.native.execution trust health.consecutiveFailures health.lastSuccessAt";
async function inspect(row) {
  if (
    !row ||
    !id.safeParse(row._id).success ||
    row.manifest?.id !== row._id ||
    !semver.valid(row.manifest.version) ||
    row.manifest.version.length > 128 ||
    !digest.safeParse(row.digest).success ||
    !digest.safeParse(row.trust?.contentDigest).success
  )
    return [];
  let tools;
  try {
    tools = sdk.parse(row.manifest.mcp).tools;
  } catch {
    return [];
  }
  const trust = await governance.trustStatus({ manifest: row.manifest, contentDigest: row.trust.contentDigest });
  if (!trust.trusted || (row.manifest.native && !trust.allowNative)) return [];
  return tools.map(tool => {
    const item = { id: row._id, version: row.manifest.version, ...tool };
    const identity = [item, row.digest, trust.contentDigest, trust.approvedAt, row.trust.approvedAt];
    return { ...item, revision: createHash("sha256").update(JSON.stringify(identity)).digest("hex") };
  });
}
async function list() {
  const rows = await Addon.find(eligible).select(fields).sort({ _id: 1 }).limit(48).lean();
  return (await Promise.all(rows.map(inspect))).flat();
}
async function resolve(input) {
  if (!extension.safeParse(input).success) return null;
  const row = await Addon.findOne({ ...eligible, _id: input.id })
    .select(fields)
    .lean();
  const match = (await inspect(row)).find(t => t.name === input.name && t.revision === input.revision);
  if (!match) return null;
  const { revision, ...info } = match;
  return { row, info, revision };
}
function key(client) {
  const { id, name } = client.extension || {};
  return { id, name, revision: client.binding };
}
async function read(client) {
  const doc = await resolve(key(client));
  if (!doc) return null;
  const { row, info } = doc;
  const values =
    info.projection === "release"
      ? { dataVersion: row.manifest.dataVersion || 1 }
      : info.projection === "health"
        ? {
            failures: row.health?.consecutiveFailures || 0,
            lastSuccess: row.health?.lastSuccessAt ? new Date(row.health.lastSuccessAt).toISOString() : null
          }
        : { native: Boolean(row.manifest.native), permissions: row.manifest.permissions?.length || 0 };
  return definition.outputSchema.parse({ report: { ...info, ...values } });
}
module.exports = { extension, definition, key, list, resolve, read };

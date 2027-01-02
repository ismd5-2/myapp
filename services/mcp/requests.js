"use strict";
const { z } = require("zod");
const { createHash } = require("node:crypto");
const id = z.string().regex(/^[a-f0-9]{24}$/);
const actions = {
  ...require("./reviews"),
  incident_acknowledge_request: {
    grants: ["incidents.read", "incidents.write"],
    description:
      "Propose acknowledging one bound incident episode. Only the owner may approve in Admin. Never changes incident status.",
    schema: z.strictObject({ incidentId: id }),
    sample: { incidentId: "0".repeat(24) },
    async inspect(user, params) {
      const item = await require("../../models/Incident")
        .findOne({ ...require("../incidents").filterFor({ status: "active" }, user._id), _id: params.incidentId })
        .select("status episode updatedAt lastSeenAt acknowledgement.episode")
        .maxTimeMS(1200)
        .lean();
      if (!item || item.acknowledgement?.episode === item.episode) return null;
      return {
        episode: item.episode,
        status: item.status,
        updatedAt: item.updatedAt.toISOString(),
        lastSeenAt: item.lastSeenAt.toISOString()
      };
    },
    async apply(user, params, preview, ref) {
      return require("../incidents").acknowledge(user, params.incidentId, preview, ref);
    }
  }
};
const names = Object.keys(actions);
const has = name => Object.hasOwn(actions, name);
const scopes = Object.fromEntries(names.map(n => [n, "mcp." + n.replaceAll("_", ".")]));
async function resolve(user, client) {
  const action = actions[client.tool],
    parsed = action?.schema?.safeParse(client.parameters);
  if (!parsed?.success) return null;
  const preview = await action.inspect(user, parsed.data);
  if (!preview) return null;
  const binding = createHash("sha256")
    .update(
      JSON.stringify([
        client.tool,
        parsed.data,
        client.boundary,
        client.operationsRevision,
        client.actionRevision,
        preview
      ])
    )
    .digest("hex");
  return { binding, preview };
}
module.exports = { actions, names, has, scopes, resolve };

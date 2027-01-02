"use strict";
const { z } = require("zod");
const identity = require("../releaseIdentity");
const reference = z.string().regex(/^[a-f0-9]{16}$/);
const options = {
  boundary: z.enum(["production", "test"]).optional(),
  validMinutes: z.number().int().min(1).max(129600).optional(),
  targetRef: reference.optional()
};
// A resource-limited bundle cannot combine a filtered view with another
// inventory or a fleet-wide summary. Removing this limit requires new consent.
const families = {
  vps_list: ["vps_list", "vps_health"],
  docker_list: ["docker_list", "docker_health"],
  cloudflare_zones: [
    "cloudflare_zones",
    "dns_list",
    "dns_diagnostics",
    "dns_change_preview",
    "domain_health",
    "cloudflare_traffic"
  ],
  android_list_devices: ["android_list_devices", "android_device_health"],
  addon_list: ["addon_list", "addon_status"]
};
function family(tool) {
  return Object.keys(families).find(k => families[k].includes(tool));
}
function live(client, now = Date.now()) {
  if (client.boundary && client.boundary !== identity.current().environment) return false;
  if (client.validUntil != null && !(new Date(client.validUntil).getTime() > now)) return false;
  if (!client.targetRef) return true;
  const names = client.tool === "bundle" ? client.tools : [client.tool];
  const group = family(names?.[0]);
  return reference.safeParse(client.targetRef).success && !!group && names.every(n => family(n) === group);
}
async function target(source, user, client, now) {
  if (!live(client, now) || !client.targetRef) return null;
  const name = family(client.tool === "bundle" ? client.tools[0] : client.tool);
  const rows = await source[name].read(user, {}, now);
  const matches = rows?.items?.filter(row => row.ref === client.targetRef);
  if (
    matches?.length !== 1 ||
    (matches[0].environment && client.boundary && matches[0].environment !== client.boundary)
  )
    return null;
  return matches[0];
}
async function restricted(source, user, client, args, now) {
  const row = await target(source, user, client, now);
  if (!row) return null;
  const name = client.tool;
  if (name === family(name)) return { items: [row], limited: false };
  switch (name) {
    case "domain_health":
    case "cloudflare_traffic":
    case "dns_diagnostics":
    case "dns_change_preview":
    case "dns_list":
      return row.ref === args.zoneRef ? source[name].read(user, args, now) : null;
    case "addon_status":
      return { total: 1, enabled: +row.enabled, quarantined: +row.quarantined, limited: false };
    case "android_device_health":
      return { total: 1, busy: +row.busy, stale: +row.stale, limited: false };
    case "docker_health":
      return {
        total: 1,
        active: +(!row.stale && row.state === "running"),
        failed: +(!row.stale && ["dead", "exited", "restarting"].includes(row.state)),
        stale: +row.stale,
        limited: false,
        staleNodes: +row.stale
      };
    case "vps_health":
      return {
        total: 1,
        active: +(row.ready === true && !row.maintenance && row.state === "active"),
        failed: +(row.state === "failed" || row.ready === false),
        stale: +row.stale
      };
    default:
      return null;
  }
}
module.exports = { options, live, target, restricted, family };

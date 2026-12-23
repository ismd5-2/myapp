"use strict";

const Node = require("../models/VpsNode");
const Zone = require("../models/CloudflareManagerZone");
const Flag = require("../models/FeatureFlag");
const features = require("./featureFlags");
const inventory = require("./dockerInventory");
const workers = require("./workerOverview");
const config = require("./config");
const release = require("./releaseIdentity");
const cache = require("./cache");
const health = require("./health");

async function eligible(user) {
  const flag = await Flag.findOne({ key: "system_map", _trash: { $exists: false } })
    .select("enabled roles users key rollout")
    .maxTimeMS(1500)
    .lean();
  return flag ? features.matches(flag, { user }) : user.role === "admin";
}

// The Fleet dashboard also initializes its cluster on first use. This view must
// stay read-only, including on installations without a Fleet configuration.
async function fleet(docker) {
  const projection = "label role maintenance observed.routing" + (docker ? " revision machineId dockerView" : "");
  return Node.find({ activeRegistration: true, environment: release.current().environment })
    .sort({ _id: 1 })
    .select(projection)
    .limit(65)
    .maxTimeMS(1800)
    .lean();
}

async function cloudflare() {
  const site = config.get("site_url") || process.env.APP_URL;
  if (!site) return null;
  const url = new URL(site);
  if (!["https:", "http:"].includes(url.protocol)) return null;
  const labels = url.hostname.toLowerCase().replace(/\.$/, "").split(".");
  if (labels.length < 2 || labels.some(label => !/^[a-z0-9-]{1,63}$/.test(label))) return null;
  const candidates = labels.slice(0, -1).map((_, i) => labels.slice(i).join("."));
  const rows = await Zone.find({ name: { $in: candidates } })
    .select("-_id name metadata.name metadata.checkedAt")
    .limit(100)
    .maxTimeMS(1500)
    .lean();
  // A zone match is configuration evidence only, never proof of proxying.
  for (const name of candidates) {
    const zone = rows.find(row => row.name === name && row.metadata?.name === name);
    if (zone) return { checkedAt: zone.metadata.checkedAt };
  }
  return null;
}

module.exports = {
  eligible,
  fleet,
  cloudflare,
  docker: () => inventory.snapshot(),
  workers: async user => workers.view(await workers.collect(), user),
  redis: () => cache.redisStatus(),
  application: () => health.ready()
};

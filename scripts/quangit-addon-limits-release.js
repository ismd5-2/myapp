"use strict";
/** Operator-only rollout of the reviewed QUANGIT 1.64 addon packages. */
const mongoose = require("mongoose");
const semver = require("semver");
const Addon = require("../models/Addon");
const example = require("../services/addons/example");
const pkg = require("../services/addons/package");
const governance = require("../services/addons/governance");
const manager = require("../services/addons/manager");
const versions = {
  "api-tools": "2.1.0",
  banking: "1.4.0",
  "base64-tools": "1.2.0",
  "code-formatter": "1.1.0",
  "developer-toolbox": "2.1.0",
  "dns-ssl-monitor": "1.1.0",
  "domain-dns": "1.2.0",
  "domain-network": "2.1.0",
  "email-tools": "1.1.0",
  "favicon-generator": "1.1.0",
  "file-manager": "1.4.0",
  "food-order": "1.12.0",
  "hash-generator": "1.2.0",
  "http-headers": "1.2.0",
  "http-status": "1.2.0",
  "image-tools": "1.1.0",
  "internet-toolbox": "1.1.0",
  "ip-lookup": "1.2.0",
  "json-tools": "1.2.0",
  "jwt-decoder": "1.2.0",
  "markdown-editor": "1.1.0",
  "media-studio": "2.1.0",
  "meta-checker": "1.1.0",
  "password-generator": "1.2.0",
  pastebin: "1.1.0",
  "personal-notes": "2.5.0",
  "personal-profile": "1.1.0",
  "ping-tcp": "1.2.0",
  "port-checker": "1.2.0",
  "qr-studio": "1.6.0",
  "quick-share": "2.1.0",
  "redirect-tester": "1.2.0",
  "request-builder": "1.1.0",
  "robots-sitemap": "1.1.0",
  "share-clipboard": "1.1.0",
  "source-viewer": "1.1.0",
  "ssl-checker": "1.2.0",
  "subnet-calculator": "1.1.0",
  "technology-detector": "1.1.0",
  "telegram-bot": "1.5.0",
  "temporary-file-share": "1.1.0",
  "text-tools": "1.1.0",
  "uptime-monitor": "1.3.0",
  "url-codec": "1.2.0",
  "url-shortener": "1.3.0",
  "uuid-generator": "1.2.0",
  "webhook-tester": "1.1.0",
  "website-crawler": "1.2.0",
  "website-inspector": "2.1.0",
  "website-monitor": "2.1.0",
  "website-screenshot": "1.1.0"
};
function reviewed(id, change) {
  return (
    ["file-manager", "personal-notes", "url-shortener"].includes(id) &&
    change.fromDataVersion === 1 &&
    change.toDataVersion === 2 &&
    change.addedPermissions.every(value => id === "file-manager" && value === "cron:manage") &&
    !change.removedPermissions.length &&
    !change.addedRoutes.length &&
    !change.removedRoutes.length &&
    !change.publicAssetsAdded.length &&
    !change.accessExpanded &&
    !change.nativeAdded &&
    !change.homepageAdded &&
    !change.executionChanged
  );
}
async function plan() {
  const items = [];
  for (const [id, version] of Object.entries(versions)) {
    const current = await Addon.findById(id).lean();
    if (!current) continue;
    const manifest = await example.manifest(id);
    if (manifest.version !== version) throw new Error("Release catalog changed: " + id);
    const change = governance.capabilityDiff(current.manifest, manifest);
    const upgrade = semver.gt(version, current.manifest.version);
    const compatible = governance.migrationCompatibility(current.manifest, manifest);
    if (upgrade && (!compatible.compatible || (change.requiresApproval && !reviewed(id, change))))
      throw new Error("Unreviewed capability/data change: " + id);
    if (upgrade && current.trust?.source !== "official")
      throw new Error("Custom installed package requires source review: " + id);
    items.push({
      id,
      from: current.manifest.version,
      to: version,
      upgrade,
      enabled: current.enabled,
      capabilityApproval: change.requiresApproval ? change.fingerprint : null
    });
  }
  return items;
}
async function apply(expectedSha, actor = null) {
  if (!/^[a-f0-9]{40}$/.test(expectedSha) || process.env.RELEASE_SHA !== expectedSha)
    throw new Error("Exact running release is required");
  if (actor && (actor.role !== "admin" || actor.active === false || ["disabled", "banned"].includes(actor.status)))
    throw new Error("An active administrator is required");
  const request = { user: actor, ip: "127.0.0.1", get: () => "QUANGIT addon limits rollout" };
  await require("../services/addons/limits").init();
  return require("../services/backgroundWrites").run(async guard => {
    const result = [];
    try {
      for (const item of await plan()) {
        if (!item.upgrade) {
          result.push({ ...item, status: "current" });
          continue;
        }
        guard.assertLease();
        const current = await Addon.findById(item.id).lean();
        const retained = row =>
          governance.fingerprint({
            enabled: row.enabled,
            access: row.access,
            homepage: row.homepage,
            settings: row.settings || {},
            presentation: row.presentation || {}
          });
        const intent = await require("../services/audit").record(request, {
          action: "addon.limits-upgrade.requested",
          resource: "addon",
          target: item.id,
          metadata: {
            operator: "host-release",
            release: expectedSha,
            from: item.from,
            to: item.to,
            capabilityApproval: item.capabilityApproval
          }
        });
        if (!intent) throw new Error("Audit intent unavailable");
        const archive = await example(item.id),
          parsed = await pkg.inspect(archive);
        await governance.requireTrusted(parsed);
        const doc = await manager.install(
          {
            archive: archive.toString("base64"),
            digest: parsed.digest,
            ...(item.capabilityApproval ? { capabilityApproval: item.capabilityApproval } : {})
          },
          actor?._id || null,
          { source: "quangit-addon-limits-release" }
        );
        guard.assertLease();
        if (doc.manifest.version !== item.to || retained(current) !== retained(doc))
          throw new Error("Addon state changed during rollout: " + item.id);
        const receipt = {
          id: item.id,
          from: item.from,
          to: item.to,
          status: "upgraded",
          digest: doc.digest,
          backup: doc.lastBackup,
          dataVersion: doc.manifest.dataVersion || 1
        };
        result.push(receipt);
        await require("../services/audit").record(request, {
          action: "addon.limits-upgrade.completed",
          resource: "addon",
          target: item.id,
          metadata: { operator: "host-release", release: expectedSha, ...receipt }
        });
      }
      return result;
    } finally {
      for (const id of Object.keys(versions)) await require("../services/addons/native").unload(id);
    }
  });
}
async function main() {
  const mutate = process.argv.includes("--apply"),
    index = process.argv.indexOf("--expected-release"),
    sha = index < 0 ? "" : process.argv[index + 1];
  if (mutate && (!/^[a-f0-9]{40}$/.test(sha) || sha !== process.env.RELEASE_SHA))
    throw new Error("Exact running release is required");
  await mongoose.connect(process.env.MONGO_URI);
  try {
    await require("../services/config").load();
    console.log(JSON.stringify(mutate ? await apply(sha) : await plan()));
  } finally {
    await mongoose.disconnect();
    await require("../services/cache").stop();
    await require("../services/realtimeCluster").stop();
  }
}
module.exports = { plan, apply, reviewed, versions };
if (require.main === module)
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });

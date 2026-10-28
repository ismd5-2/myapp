"use strict";
/** Exact-release operator helper; all mutations use the normal trusted addon lifecycle. */
const mongoose = require("mongoose");
const semver = require("semver");
const Addon = require("../models/Addon");
const example = require("../services/addons/example");
const pkg = require("../services/addons/package");
const governance = require("../services/addons/governance");
const manager = require("../services/addons/manager");
const targets = [
  "file-manager",
  "website-inspector",
  "meta-checker",
  "robots-sitemap",
  "technology-detector",
  "website-screenshot",
  "source-viewer"
];
async function plan() {
  const items = [];
  for (const id of targets) {
    const installed = await Addon.findById(id).lean();
    if (!installed) continue;
    const parsed = await pkg.inspect(await example(id));
    const newer = semver.gt(parsed.manifest.version, installed.manifest.version);
    const compatibility = governance.migrationCompatibility(installed.manifest, parsed.manifest);
    const capabilities = governance.capabilityDiff(installed.manifest, parsed.manifest);
    const trust = await governance.requireTrusted(parsed);
    if (newer && (!compatibility.compatible || capabilities.requiresApproval || !trust.trusted))
      throw new Error("Unexpected addon migration/capabilities: " + id);
    items.push({
      id,
      from: installed.manifest.version,
      to: parsed.manifest.version,
      upgrade: newer,
      enabled: installed.enabled
    });
  }
  return items;
}
async function apply(expectedSha, actor = null) {
  if (!/^[a-f0-9]{40}$/.test(expectedSha) || process.env.RELEASE_SHA !== expectedSha)
    throw new Error("Release mismatch");
  if (actor && (actor.role !== "admin" || actor.active === false || ["disabled", "banned"].includes(actor.status)))
    throw new Error("An active administrator is required");
  const request = { user: actor, ip: "127.0.0.1", get: () => "QUANGIT audited release helper" };
  return require("../services/backgroundWrites").run(async guard => {
    const result = [];
    try {
      for (const item of await plan()) {
        if (!item.upgrade) {
          result.push({ ...item, status: "current" });
          continue;
        }
        guard.assertLease();
        const intent = await require("../services/audit").record(request, {
          action: "addon.audit-upgrade.requested",
          resource: "addon",
          target: item.id,
          metadata: { operator: "host-release", release: expectedSha, from: item.from, to: item.to }
        });
        if (!intent) throw new Error("Audit intent unavailable");
        const bytes = await example(item.id);
        const parsed = await pkg.inspect(bytes);
        const doc = await manager.install(
          { archive: bytes.toString("base64"), digest: parsed.digest },
          actor?._id || null,
          {
            source: "quangit-audit-release"
          }
        );
        guard.assertLease();
        if (doc.manifest.version !== item.to || doc.enabled !== item.enabled)
          throw new Error("Addon upgrade verification failed: " + item.id);
        const receipt = { ...item, status: "upgraded", digest: doc.digest, backup: doc.lastBackup };
        result.push(receipt);
        await require("../services/audit").record(request, {
          action: "addon.audit-upgrade.completed",
          resource: "addon",
          target: item.id,
          metadata: {
            operator: "host-release",
            release: expectedSha,
            version: item.to,
            digest: doc.digest,
            backup: doc.lastBackup
          }
        });
      }
      return result;
    } finally {
      // Only this helper's local sessions are unloaded. The running app reconciles the new registry.
      for (const id of targets) await require("../services/addons/native").unload(id);
    }
  });
}
async function main() {
  const mutate = process.argv.includes("--apply");
  const index = process.argv.indexOf("--expected-release");
  const sha = index < 0 ? "" : process.argv[index + 1];
  if (mutate && (!/^[a-f0-9]{40}$/.test(sha) || sha !== process.env.RELEASE_SHA))
    throw new Error("Exact running release is required");
  await mongoose.connect(process.env.MONGO_URI);
  try {
    await require("../services/config").load();
    // Container exec is the operator boundary; do not impersonate an arbitrary account.
    console.log(JSON.stringify(mutate ? await apply(sha) : await plan()));
  } finally {
    await mongoose.disconnect();
    await require("../services/cache").stop();
    await require("../services/realtimeCluster").stop();
  }
}
module.exports = { plan, apply };
if (require.main === module)
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });

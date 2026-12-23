"use strict";

/**
 * One-time, guarded upgrade of the officially bundled Personal Profile homepage.
 *
 * This uses the same immutable-package manager as the Admin Addons installer:
 * it creates a backup and retains rollback history. It does NOT edit package
 * files, profiles or the homepage selection in place.
 *
 * From inside the production app container:
 *   node scripts/upgrade-official-profile-footer.js --check
 *   node scripts/upgrade-official-profile-footer.js --apply <capability fingerprint from --check>
 *
 * Check the active homepage after native addon reconciliation.
 */
const mongoose = require("mongoose");
const Addon = require("../models/Addon");
const addonManager = require("../services/addons/manager");
const officialExample = require("../services/addons/example");

const ID = "personal-profile";
const FROM_VERSIONS = ["1.1.0", "1.1.1", "1.2.0"];
const TO_VERSION = "1.5.0";

async function main() {
  const flag = process.argv[2] || "--check";
  const capabilityApproval = process.argv[3];
  if (!["--check", "--apply"].includes(flag) || process.argv.length > (flag === "--check" ? 3 : 4))
    throw new Error("Use --check or --apply <capability fingerprint>");
  if (require("../examples/addons/personal-profile/addon.json").version !== TO_VERSION)
    throw new Error("Unexpected bundled Personal Profile version");
  const uri = process.env.MONGO_URI;
  if (!uri) throw new Error("MONGO_URI is not configured");
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 12000 });
  try {
    const current = await Addon.findById(ID);
    if (!current) throw new Error("Personal Profile is not installed");
    const currentVersion = current.manifest?.version;
    if (currentVersion === TO_VERSION) {
      if (!current.enabled || !current.homepage) throw new Error("Installed add-on no longer owns the homepage");
      console.log(JSON.stringify({ result: "ALREADY_CURRENT", addon: ID, version: currentVersion }));
      return;
    }
    if (current.trust?.source !== "official") throw new Error("Only upgrade an official installation");
    if (!FROM_VERSIONS.includes(currentVersion)) throw new Error("Unexpected installed Personal Profile version");
    if (!current.enabled || !current.homepage) throw new Error("Installed add-on is not the active homepage");

    const archive = (await officialExample(ID)).toString("base64");
    const inspected = await addonManager.inspect(archive);
    if (
      inspected.installedVersion !== currentVersion ||
      inspected.manifest.id !== ID ||
      inspected.manifest.version !== TO_VERSION ||
      inspected.trust?.trusted !== true ||
      inspected.trust?.source !== "official" ||
      inspected.trust?.allowNative !== true ||
      !inspected.capabilityDiff.requiresApproval ||
      JSON.stringify(inspected.capabilityDiff.publicAssetsAdded) !== '["assets/playback.js"]' ||
      JSON.stringify({
        ...inspected.capabilityDiff.before,
        publicAssets: ["assets/playback.js", "assets/profile.css"]
      }) !== JSON.stringify(inspected.capabilityDiff.after) ||
      inspected.migration.migrationRequired ||
      inspected.manifest.native?.homepage !== current.manifest.native?.homepage
    )
      throw new Error("Official package identity, trust, homepage or compatibility failed");
    if (JSON.stringify(inspected.manifest.native?.routes) !== JSON.stringify(current.manifest.native?.routes))
      throw new Error("Unexpected change to native routes");
    if (flag === "--apply" && capabilityApproval !== inspected.capabilityDiff.fingerprint)
      throw new Error("Review the public playback script with --check and supply its capability fingerprint");
    console.log(
      JSON.stringify({
        result: flag === "--check" ? "READY" : "APPLYING",
        addon: ID,
        from: currentVersion,
        to: TO_VERSION,
        official: true,
        publicAssetsAdded: inspected.capabilityDiff.publicAssetsAdded,
        capabilityFingerprint: inspected.capabilityDiff.fingerprint,
        dataMigration: false
      })
    );
    if (flag === "--check") return;

    const updated = await addonManager.install(
      { archive, digest: inspected.digest, capabilityApproval },
      current.installedBy || null,
      {
        source: "library"
      }
    );
    const persisted = await Addon.findById(ID);
    if (
      !persisted ||
      persisted.manifest?.version !== TO_VERSION ||
      !persisted.enabled ||
      !persisted.homepage ||
      persisted.digest !== updated.digest ||
      persisted.trust?.source !== "official"
    )
      throw new Error("Upgrade was applied but post-install invariants failed");
    console.log(
      JSON.stringify({
        result: "UPGRADED",
        addon: ID,
        version: persisted.manifest.version,
        enabled: persisted.enabled,
        homepage: persisted.homepage,
        backup: Boolean(persisted.lastBackup),
        previousVersionInHistory: persisted.history?.some(item => item.manifest?.version === currentVersion)
      })
    );
  } finally {
    await mongoose.disconnect();
  }
}

main().catch(error => {
  console.error("PERSONAL_PROFILE_UPGRADE_BLOCKED", error.message);
  process.exitCode = 1;
});

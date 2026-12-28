const crypto = require("node:crypto");
const Addon = require("../../models/Addon");
const AddonTrust = require("../../models/AddonTrust");
const AppError = require("../appError");
const logger = require("../logger");

const FAILURE_WINDOW_MS = 5 * 60 * 1000;
const QUARANTINE_AFTER = 3;
const ROLE_RANK = { user: 1, moderator: 2, admin: 3 };

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map(key => [key, stable(value[key])])
    );
  return value;
}

function fingerprint(value) {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(stable(value)))
    .digest("hex");
}

function capabilitySnapshot(manifest = {}) {
  return {
    access: manifest.access || "admin",
    permissions: [...(manifest.permissions || [])].sort(),
    ...(manifest.mcp ? { mcp: manifest.mcp } : {}),
    native: Boolean(manifest.native),
    execution: !manifest.native ? "worker" : manifest.native.execution || "in_process",
    homepage: Boolean(manifest.native?.homepage),
    routes: (manifest.native?.routes || [])
      .map(route => `${route.public ? "public" : "private"}:${route.prefix}`)
      .sort(),
    publicAssets: [...(manifest.display?.publicAssets || [])].sort(),
    dataVersion: Number(manifest.dataVersion || 1)
  };
}

function capabilityDiff(currentManifest, incomingManifest) {
  const before = currentManifest ? capabilitySnapshot(currentManifest) : null;
  const after = capabilitySnapshot(incomingManifest);
  const beforePermissions = new Set(before?.permissions || []);
  const afterPermissions = new Set(after.permissions);
  const beforeRoutes = new Set(before?.routes || []);
  const afterRoutes = new Set(after.routes);
  const addedPermissions = after.permissions.filter(value => !beforePermissions.has(value));
  const removedPermissions = [...beforePermissions].filter(value => !afterPermissions.has(value));
  const addedRoutes = after.routes.filter(value => !beforeRoutes.has(value));
  const removedRoutes = [...beforeRoutes].filter(value => !afterRoutes.has(value));
  const accessExpanded = Boolean(before && ROLE_RANK[after.access] < ROLE_RANK[before.access]);
  const nativeAdded = Boolean(before && !before.native && after.native);
  const homepageAdded = Boolean(before && !before.homepage && after.homepage);
  const publicAssetsAdded = after.publicAssets.filter(value => !new Set(before?.publicAssets || []).has(value));
  const dataVersionChanged = Boolean(before && before.dataVersion !== after.dataVersion);
  const mcpChanged = Boolean(before && fingerprint(before.mcp || null) !== fingerprint(after.mcp || null));
  const change = {
    ...(mcpChanged ? { mcpChanged: true, mcpFingerprint: fingerprint(after.mcp || null) } : {}),
    addedPermissions,
    removedPermissions,
    addedRoutes,
    removedRoutes,
    publicAssetsAdded,
    accessExpanded,
    nativeAdded,
    homepageAdded,
    dataVersionChanged,
    executionChanged: Boolean(before && before.execution !== after.execution),
    fromDataVersion: before?.dataVersion || null,
    toDataVersion: after.dataVersion
  };
  const requiresApproval = Boolean(
    before &&
    (mcpChanged ||
      addedPermissions.length ||
      addedRoutes.length ||
      publicAssetsAdded.length ||
      accessExpanded ||
      nativeAdded ||
      homepageAdded ||
      change.executionChanged ||
      dataVersionChanged)
  );
  return {
    ...change,
    before,
    after,
    requiresApproval,
    fingerprint: fingerprint({ addon: incomingManifest.id, version: incomingManifest.version, ...change })
  };
}

function defaults(manifest = {}) {
  const permissions = new Set(manifest.permissions || []);
  const large = permissions.has("storage:large");
  const native = Boolean(manifest.native && manifest.native.execution !== "process");
  return {
    uploadBytes: native ? 32 * 1024 * 1024 : large ? 8 * 1024 * 1024 : 1024 * 1024,
    bodyBytes: native ? 4 * 1024 * 1024 : large ? 2 * 1024 * 1024 : 64 * 1024,
    responseBytes: native || large ? 2 * 1024 * 1024 : 128 * 1024,
    runtimeMs: native ? 30000 : large ? 5000 : 3500,
    workerMemoryMb: large ? 96 : 64,
    maxConcurrent: native ? 4 : large ? 1 : 2,
    hostCalls: large ? 40 : 30,
    networkRequests: permissions.has("network:outbound") ? 20 : 0,
    jobsPerMinute: permissions.has("jobs:enqueue") ? 10 : 0,
    cronEntries: permissions.has("cron:manage") ? 3 : 0,
    jobHandlers: 8,
    nodeConcurrency: manifest.native?.execution === "process" ? 4 : 8,
    requestsPerMinute: 90,
    storageBytes: large ? 6 * 1024 * 1024 : 64 * 1024,
    storageKeys: 100,
    lifecycleMs: 30000,
    shutdownMs: 5000,
    stdoutBytes: 4096,
    externalRuntimeMs: 630000
  };
}
function budget(manifest = {}, actor) {
  return require("./limits").resolve(manifest, defaults(manifest), actor);
}

async function officialStatus(parsed) {
  const example = require("./example");
  if (!example.has(parsed.manifest.id)) return null;
  try {
    const official = await require("./package").inspect(await example(parsed.manifest.id));
    if (official.manifest.version === parsed.manifest.version && official.contentDigest === parsed.contentDigest)
      return {
        trusted: true,
        source: "official",
        allowNative: true,
        contentDigest: parsed.contentDigest
      };
  } catch (error) {
    logger.warn("addon.official_trust_check_failed", { addon: parsed.manifest.id, error: error?.message });
  }
  return null;
}

async function trustStatus(parsed) {
  const official = await officialStatus(parsed);
  if (official) return official;
  const record = await AddonTrust.findById(parsed.contentDigest).lean();
  return {
    trusted: Boolean(record && !record.revokedAt),
    source: record && !record.revokedAt ? "checksum" : "untrusted",
    allowNative: Boolean(record && !record.revokedAt && record.allowNative),
    contentDigest: parsed.contentDigest,
    approvedAt: record?.approvedAt || null,
    label: record?.label || ""
  };
}

async function approve(parsed, actor, { allowNative = false, label = "" } = {}) {
  if (typeof allowNative !== "boolean" || typeof label !== "string" || label.length > 160)
    throw new AppError(400, "errors.validation");
  const record = await AddonTrust.findByIdAndUpdate(
    parsed.contentDigest,
    {
      $set: {
        addon: parsed.manifest.id,
        version: parsed.manifest.version,
        archiveDigest: parsed.digest,
        allowNative,
        label: label.trim(),
        approvedBy: actor || null,
        approvedAt: new Date(),
        revokedAt: null
      }
    },
    { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
  );
  return record.toObject();
}

async function revoke(contentDigest) {
  if (!/^[a-f0-9]{64}$/.test(String(contentDigest || ""))) throw new AppError(400, "errors.validation");
  const item = await AddonTrust.findByIdAndUpdate(
    contentDigest,
    { $set: { revokedAt: new Date() } },
    { returnDocument: "after" }
  );
  if (!item) throw new AppError(404, "addons.not_found");
  return item.toObject();
}

async function requireTrusted(parsed) {
  const trust = await trustStatus(parsed);
  if (!trust.trusted) throw new AppError(409, "addons.trust_required");
  if (parsed.manifest.native && !trust.allowNative) throw new AppError(409, "addons.native_trust_required");
  return trust;
}

function migrationCompatibility(currentManifest, incomingManifest) {
  if (!currentManifest)
    return { compatible: true, migrationRequired: false, from: null, to: Number(incomingManifest.dataVersion || 1) };
  const from = Number(currentManifest.dataVersion || 1);
  const to = Number(incomingManifest.dataVersion || 1);
  const compatible = (incomingManifest.dataCompatibility || [to]).includes(from);
  return { compatible, migrationRequired: from !== to && !compatible, from, to };
}

// Only rejections before execution count as capacity pressure. An addon can
// itself fail with HTTP 429, e.g. after exceeding its host-call budget.
class CapacityError extends AppError {
  constructor() {
    super(429, "addons.busy");
  }
}

async function markHealthy(addonId, digest, failureCount = 0) {
  // A concurrent failure since dispatch must not be erased by a late success.
  await Addon.updateOne(
    {
      _id: addonId,
      digest,
      "health.status": { $ne: "quarantined" },
      "health.failureCount": failureCount || { $in: [0, null] }
    },
    {
      $set: {
        "health.status": "healthy",
        "health.consecutiveFailures": 0,
        "health.windowStartedAt": null,
        "health.lastSuccessAt": new Date(),
        "health.lastReason": ""
      }
    }
  );
}

async function markFailure(addonId, error, phase, digest) {
  if (error instanceof CapacityError) return { quarantined: false, failures: 0 };
  const inWindow = { $gte: ["$health.windowStartedAt", { $subtract: ["$$NOW", FAILURE_WINDOW_MS] }] };
  const threshold = { $gte: ["$health.consecutiveFailures", QUARANTINE_AFTER] };
  const reason = `${phase}:${String(error?.i18nKey || error?.message || error || "failure").slice(0, 240)}`;
  // Count against the committed row. Only the writer crossing the threshold
  // can match the filter and return the new quarantined state.
  const doc = await Addon.findOneAndUpdate(
    { _id: addonId, digest, "health.status": { $ne: "quarantined" } },
    [
      {
        $set: {
          "health.consecutiveFailures": {
            $cond: [inWindow, { $add: [{ $ifNull: ["$health.consecutiveFailures", 0] }, 1] }, 1]
          },
          "health.failureCount": { $add: [{ $ifNull: ["$health.failureCount", 0] }, 1] },
          "health.windowStartedAt": { $cond: [inWindow, "$health.windowStartedAt", "$$NOW"] },
          "health.lastFailureAt": "$$NOW",
          "health.lastReason": { $literal: reason },
          ...(phase === "worker" ? { lastError: "addons.execution_failed" } : {})
        }
      },
      {
        $set: {
          "health.status": { $cond: [threshold, "quarantined", "degraded"] },
          "health.quarantinedAt": { $cond: [threshold, "$$NOW", null] },
          homepage: { $cond: [threshold, false, "$homepage"] }
        }
      }
    ],
    { updatePipeline: true, returnDocument: "after", projection: { health: 1, "manifest.version": 1 } }
  ).lean();
  if (!doc) return { quarantined: false, failures: 0 };
  const failures = doc.health.consecutiveFailures;
  const quarantined = doc.health.status === "quarantined";
  if (quarantined) {
    require("./navigation").changed();
    logger.error("addon.quarantined", { addon: addonId, version: doc.manifest?.version, phase, failures });
    await require("../audit").record(null, {
      action: "addon.quarantined",
      resource: "addon",
      target: addonId,
      metadata: { version: doc.manifest?.version, phase, failures, reason: doc.health.lastReason }
    });
    await require("../incidents")
      .capture({
        level: "error",
        alert: true,
        message: "addon.quarantined",
        path: `addon:${addonId}`,
        statusCode: 503,
        error: { name: "AddonQuarantine", message: doc.health.lastReason }
      })
      .catch(() => {});
  }
  return { quarantined, failures };
}

async function recover(addonId) {
  const doc = await Addon.findById(addonId);
  if (!doc) throw new AppError(404, "addons.not_found");
  doc.health = {
    status: "healthy",
    consecutiveFailures: 0,
    failureCount: Number(doc.health?.failureCount || 0),
    windowStartedAt: null,
    lastSuccessAt: new Date(),
    lastFailureAt: doc.health?.lastFailureAt || null,
    quarantinedAt: null,
    lastReason: ""
  };
  doc.lastError = "";
  await doc.save();
  return doc;
}

module.exports = {
  FAILURE_WINDOW_MS,
  QUARANTINE_AFTER,
  fingerprint,
  capabilitySnapshot,
  capabilityDiff,
  budget,
  defaults,
  trustStatus,
  approve,
  revoke,
  requireTrusted,
  migrationCompatibility,
  capacityError: () => new CapacityError(),
  isCapacityError: error => error instanceof CapacityError,
  markHealthy,
  markFailure,
  recover
};

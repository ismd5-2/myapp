"use strict";
const Pref = require("../models/AdminWorkspacePreference");
const permissions = require("./adminPermissions");
const AppError = require("./appError");

const PRESETS = {
  operations: [
    ["incidents", "incidents.read"],
    ["updates", "updates.read"],
    ["backups", "backups.read"]
  ],
  support: [
    ["support", "support.write"],
    ["users", "users.read"],
    ["incidents", "incidents.read"]
  ],
  commerce: [
    ["commerce", "commerce.read"],
    ["deposits", "deposits.read"],
    ["wallets", "wallets.read"]
  ]
};
const FILTERS = new Set(["status", "severity", "assignment", "q", "host", "module", "code", "release", "from", "to"]);
function available(user) {
  if (!permissions.any(user)) throw new AppError(403, "errors.forbidden");
  return Object.fromEntries(
    Object.entries(PRESETS)
      .map(([key, items]) => [key, items.filter(([, grant]) => permissions.can(user, grant)).map(([id]) => id)])
      .filter(([, items]) => items.length)
  );
}
async function get(req) {
  const presets = available(req.user);
  const current = await Pref.findById(req.user._id).lean();
  const order =
    req.user.role === "admin"
      ? ["operations", "support", "commerce"]
      : permissions.can(req.user, "support.write")
        ? ["support", "commerce", "operations"]
        : ["commerce", "operations", "support"];
  const preset = Object.hasOwn(presets, current?.preset || "")
    ? current.preset
    : order.find(key => Object.hasOwn(presets, key));
  return {
    presets,
    preset: preset || null,
    incidentFilters: permissions.can(req.user, "incidents.read") ? current?.incidentFilters || {} : {}
  };
}
async function save(req, input) {
  const presets = available(req.user);
  const patch = {};
  if (input?.preset !== undefined) {
    if (typeof input.preset !== "string" || !Object.hasOwn(presets, input.preset))
      throw new AppError(400, "errors.validation");
    patch.preset = input.preset;
  }
  if (input?.incidentFilters !== undefined) {
    if (!permissions.can(req.user, "incidents.read")) throw new AppError(403, "errors.forbidden");
    const filters = input.incidentFilters;
    if (
      !filters ||
      typeof filters !== "object" ||
      Array.isArray(filters) ||
      Object.entries(filters).some(
        ([name, value]) => !FILTERS.has(name) || typeof value !== "string" || value.length > 200
      )
    )
      throw new AppError(400, "errors.validation");
    require("./incidents").filterFor(filters, req.user._id);
    patch.incidentFilters = filters;
  }
  if (!Object.keys(patch).length) throw new AppError(400, "errors.validation");
  await Pref.updateOne({ _id: req.user._id }, { $set: patch }, { upsert: true });
  return get(req);
}

const sha = value => (typeof value === "string" && /^[a-f0-9]{40}$/.test(value) ? value : "");
const id = value => (typeof value === "string" && /^[a-z0-9_.:-]{1,160}$/i.test(value) ? value : "");
const string = value => (typeof value === "string" ? value.slice(0, 100) : "");
const stamp = value => (value && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null);
const scope = (req, grant) => permissions.can(req.user, grant);

async function release(req) {
  if (!scope(req, "updates.read")) throw new AppError(403, "errors.forbidden");
  const runtime = require("./releaseIdentity").current();
  const [source, editor, health] = await Promise.all([
    require("./systemUpdates").status(),
    scope(req, "layout.code")
      ? require("./codeEditorPublish")
          .status(String(req.user._id))
          .catch(() => null)
      : null,
    scope(req, "system.read")
      ? require("./systemHealth")
          .snapshot()
          .catch(() => null)
      : null
  ]);
  const history = Array.isArray(source.history)
    ? source.history.slice(0, 15).map(row => ({
        id: id(row.id),
        action: id(row.action),
        status: id(row.status),
        sha: sha(row.target || row.commit),
        previousSha: sha(row.fromCommit),
        completedAt: stamp(row.completedAt || row.finishedAt)
      }))
    : [];
  const production = source.production || {};
  const channels = [production.runs, production.evidence, source.fullCi].flat().filter(Boolean);
  // Only explicit SHA-associated provider observations belong to the running release.
  const runs = channels
    .flatMap(row => {
      const commit = sha(row.sha || row.headSha || row.head_sha || row.target || row.targetSha || row.commit);
      return commit
        ? [
            {
              sha: commit,
              id: Number.isSafeInteger(Number(row.runId || row.id)) ? String(row.runId || row.id) : "",
              status: id(row.status),
              result: id(row.outcome || row.conclusion),
              source: id(row.workflow || "deploy")
            }
          ]
        : [];
    })
    .slice(0, 15);
  return {
    runtime,
    status: source.available ? "available" : "unavailable",
    health: health ? { state: string(health.status), checkedAt: stamp(health.checkedAt || health.at) } : null,
    history,
    runs,
    editor: editor?.id
      ? {
          id: id(editor.id),
          mode: id(editor.mode),
          status: id(editor.status),
          baseSha: sha(editor.baseSha),
          sha: sha(editor.commit || editor.sha),
          updatedAt: stamp(editor.updatedAt),
          phase: id(editor.phase)
        }
      : null
  };
}

async function feature(req, key, account) {
  if (!scope(req, "features.read")) throw new AppError(403, "errors.forbidden");
  if (account && !scope(req, "users.read")) throw new AppError(403, "errors.forbidden");
  const user = account
    ? await require("../models/User")
        .findById(require("./validation").objectId(account))
        .select("role permissions.roles status")
        .lean()
    : req.user;
  if (!user) throw new AppError(404, "errors.not_found");
  const flags = require("./featureFlags");
  const flag = await require("../models/FeatureFlag")
    .findOne({ key: typeof key === "string" ? key.slice(0, 100) : "", _trash: { $exists: false } })
    .lean();
  if (!flag) throw new AppError(404, "errors.not_found");
  const runtime = require("./releaseIdentity").current();
  const errors =
    scope(req, "incidents.read") && runtime.releaseSha
      ? await require("../models/Incident")
          .countDocuments({
            releaseSha: runtime.releaseSha,
            status: { $in: ["open", "investigating", "mitigating", "monitoring"] }
          })
          .maxTimeMS(1500)
      : null;
  return {
    key: flag.key,
    userId: String(user._id),
    enabled: flags.enabled(flag.key, { user, role: user.role, userId: String(user._id) }),
    rollout: flag.rollout,
    release: runtime.releaseSha,
    openOnRelease: errors
  };
}
module.exports = { get, save, release, feature };

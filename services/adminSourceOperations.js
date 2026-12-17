"use strict";
const crypto = require("node:crypto");
const os = require("node:os");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const exec = promisify(execFile);
const bridge = require("./adminHostBridge");
const editor = require("./codeEditor");
const repository = require("./codeEditorRepository");
const capacity = require("./adminCapacity");
const AppError = require("./appError");
const release = require("./releaseIdentity");
const lockfile = require("./adminEditorPolicy");
let cached = null,
  pending = null;
const digest = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map(key => [key, canonical(value[key])])
    );
  return value;
}
async function localDrift() {
  const [addons, migrations] = await Promise.all([
    require("../models/Addon").find().select("_id digest enabled").sort({ _id: 1 }).limit(500).lean().maxTimeMS(1500),
    require("../models/CoreMigration")
      .find()
      .select("migrationId checksum status compatibility -_id")
      .sort({ migrationId: 1 })
      .limit(500)
      .lean()
      .maxTimeMS(1500)
  ]);
  const config = globalThis.configs || {},
    key = process.env.TOTP_ENCRYPTION_KEY;
  const fingerprints = {};
  for (const name of Object.keys(config).sort().slice(0, 2000)) {
    if (/^lang_|translation|locale|^backup_last_|_history$|_lock$/.test(name)) continue;
    fingerprints[name] = {
      present: config[name] !== null && config[name] !== "",
      fingerprint: key
        ? crypto
            .createHmac("sha256", key)
            .update(JSON.stringify(canonical(config[name])))
            .digest("hex")
        : null
    };
  }
  return {
    release: release.current(),
    addons: addons.map(row => ({ id: row._id, digest: row.digest, enabled: row.enabled })),
    addonDigest: digest(addons),
    migrationDigest: digest(migrations),
    migrations,
    config: {
      algorithm: "HMAC-SHA256",
      comparableWith: "same_encryption_key_only",
      fingerprint: key ? crypto.createHmac("sha256", key).update(JSON.stringify(fingerprints)).digest("hex") : null,
      keys: fingerprints
    }
  };
}
async function snapshot() {
  if (pending) return pending;
  if (cached && Date.now() - Date.parse(cached.measuredAt) < 60000) return cached;
  pending = (async () => {
    const [branches, local, hosts] = await Promise.all([
      bridge.run("primary", "branches").then(
        data => ({ state: "available", data }),
        () => ({ state: "unavailable", data: null })
      ),
      localDrift(),
      capacity.snapshot()
    ]);
    const desired = branches.data?.desiredSha;
    cached = {
      measuredAt: new Date().toISOString(),
      branches,
      local,
      nodes: hosts.items.map(item => ({
        id: item.host.id,
        label: item.host.label,
        state: item.state,
        measuredAt: item.measuredAt,
        identity: item.data?.identity,
        applications:
          item.data?.containers?.data?.items
            .filter(container => container.releaseSha)
            .map(container => ({
              id: container.id,
              image: container.image,
              sha: container.releaseSha,
              drift: desired ? container.releaseSha !== desired : null
            })) || [],
        addonConfigMigrationCoverage: item.host.id === "primary" ? "local_process" : "not_configured"
      })),
      publication: {
        flow: "draft-preview-explicit-push-exact-head-ci-merge-pipeline",
        rollbackCompatibility: "review_migration_and_release_evidence_before_rollback"
      }
    };
    return cached;
  })().finally(() => {
    pending = null;
  });
  return pending;
}
async function comparison(req, input) {
  const owner = String(req.user._id),
    current = await editor.conflictView(owner, input.path);
  const targetSha = input.targetSha || current.runtimeSha;
  if (!/^[a-f0-9]{40}$/.test(targetSha) || (targetSha !== current.runtimeSha && current.baseSha !== current.runtimeSha))
    throw new AppError(409, "code_editor.publish_stale");
  let targetBranch;
  if (input.targetBranch !== undefined) {
    const branches = await bridge.run("primary", "branches");
    const expected = branches.items?.find(entry => entry.branch === input.targetBranch);
    if (!expected || expected.sha !== targetSha) throw new AppError(409, "code_editor.release_target_changed");
    targetBranch = expected.branch;
  }
  const result = await bridge.run("primary", "compare", {
    baseSha: current.baseSha,
    targetSha,
    path: current.path,
    mergeBase: targetSha !== current.runtimeSha,
    unlimited: req.user.role === "admin"
  });
  if (targetSha === current.runtimeSha && result.theirs.sha256 !== current.theirsHash)
    throw new AppError(409, "code_editor.conflict");
  const base = result.base.content || "",
    ours = current.ours.content,
    theirs = result.theirs.content || "";
  let merged, conflict;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "app-merge-"));
  try {
    await Promise.all(
      [
        ["ours", ours],
        ["base", base],
        ["theirs", theirs]
      ].map(([name, text]) => fs.writeFile(path.join(dir, name), text, { mode: 0o600 }))
    );
    const args = [
      "merge-file",
      "-p",
      "-L",
      "draft",
      "-L",
      "base",
      "-L",
      "runtime",
      path.join(dir, "ours"),
      path.join(dir, "base"),
      path.join(dir, "theirs")
    ];
    try {
      merged = (await exec("git", args, { timeout: 5000, maxBuffer: lockfile.cap(4 * 1024 * 1024) })).stdout;
      conflict = false;
    } catch (error) {
      if (!Number.isInteger(error.code) || error.code < 1 || error.code > 127 || typeof error.stdout !== "string")
        throw new AppError(503, "errors.service_unavailable");
      merged = error.stdout;
      conflict = true;
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
  const source = repository.connected() ? await require("./ciEconomy").currentSource() : "local";
  const comparisonKey = digest([
    owner,
    require("./codeEditorBranches").id(),
    source,
    current.path,
    current.baseSha,
    current.runtimeSha,
    current.ours.revision,
    current.theirsHash,
    result.baseSha,
    result.theirs.sha256,
    targetSha,
    targetBranch
  ]);
  return {
    ...current,
    comparisonKey,
    targetBranch,
    theirs,
    comparisonBaseSha: result.baseSha,
    comparisonSha: targetSha,
    comparisonMode: targetSha === current.runtimeSha ? "runtime" : "branch",
    base,
    merged,
    conflict
  };
}
async function resolve(req, input) {
  const fresh = await comparison(req, {
    path: input.path,
    targetSha: input.comparisonSha,
    targetBranch: input.targetBranch
  });
  if (fresh.comparisonKey !== input.comparisonKey) throw new AppError(409, "code_editor.release_target_changed");
  const receipt = await require("./audit").record(req, {
    action: "operations.source.resolve",
    resource: "code-editor",
    target: input.path,
    metadata: {
      comparisonSha: /^[a-f0-9]{40}$/.test(input.comparisonSha || "") ? input.comparisonSha : undefined,
      baseSha: input.baseSha,
      runtimeSha: input.runtimeSha,
      revision: fresh.ours.revision
    }
  });
  if (!receipt) throw new AppError(503, "code_editor.audit_failed");
  return editor.resolveConflict(String(req.user._id), input);
}
async function staging(req, hostId, action, input) {
  const hosts = await bridge.list(),
    host = hosts.find(item => item.id === hostId);
  if (!host || host.id === "primary" || !host.roles.includes("staging")) throw new AppError(403, "errors.forbidden");
  const payload = { id: input.id, owner: capacity.owner(req), sha: input.sha, ttlSeconds: input.ttlSeconds };
  const result = await bridge.run(hostId, action, payload);
  await require("./audit").record(req, {
    action: "operations." + action,
    resource: "staging",
    target: payload.id,
    metadata: { hostId, sha: input.sha, status: result.status }
  });
  return result;
}
module.exports = { snapshot, localDrift, comparison, resolve, staging, canonical, digest };

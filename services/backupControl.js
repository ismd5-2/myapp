/** Durable recovery control files live outside the database being restored. */
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { safeBackupId, DATABASE_RESTORE_POLICY } = require("./backupFormat");
const AppError = require("./appError");
const backup = () => require("./backup");
const root = () => path.join(backup().BACKUP_ROOT, ".control");
let recoveryEnvelope = false;
// Set only by the host's one-shot recovery tool, which bind-mounts this fixed
// root-owned request read-only. Never use an app-controlled path for it.
function useRecoveryEnvelope() {
  recoveryEnvelope = true;
}
function key() {
  // Existing host recovery receipts keep their original signing key even while
  // encryption uses a newer active key. Escrow must retain this legacy key.
  try {
    return require("./secretKeyring").legacy("backup");
  } catch {
    return null;
  }
}
function mac(value) {
  const secret = key();
  if (!secret) throw new AppError(409, "admin.backup_encryption_key_invalid");
  return crypto.createHmac("sha256", secret).update("application-backup-control-v1\n").update(value).digest("hex");
}
function authentic(value, signature) {
  if (!key() || !/^[a-f0-9]{64}$/.test(signature || "")) return false;
  return crypto.timingSafeEqual(Buffer.from(mac(value), "hex"), Buffer.from(signature, "hex"));
}
async function atomic(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = file + "." + crypto.randomUUID() + ".tmp";
  await fs.writeFile(temporary, JSON.stringify(value), { mode: 0o600, flag: "wx" });
  await fs.rename(temporary, file);
}
async function signBackup(directory) {
  if (!key()) return;
  const digest = await backup().checksumFile(path.join(directory, "recovery.json"));
  await atomic(path.join(directory, "signature.json"), { version: 1, digest, signature: mac(digest) });
}
async function provenance(directory) {
  try {
    const proof = JSON.parse(await fs.readFile(path.join(directory, "signature.json"), "utf8"));
    const digest = await backup().checksumFile(path.join(directory, "recovery.json"));
    return { trusted: proof.version === 1 && proof.digest === digest && authentic(digest, proof.signature) };
  } catch {
    return { trusted: false };
  }
}
async function digest(id) {
  return (await digestWithReadiness(id)).value;
}
async function digestWithReadiness(id) {
  if (!safeBackupId(id)) throw new AppError(400, "errors.validation");
  const info = await backup().inspect(id);
  if (!info.restorable) throw new AppError(409, "admin.backup_not_restorable");
  const directory = backup().backupDirectory(id);
  const checksum = relative => backup().checksumFile(path.join(directory, relative));
  const optional = async relative => {
    try {
      return await checksum(relative);
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
  };
  // Bind the actual NDJSON even for older manifests without per-file hashes,
  // plus the identity/provenance manifest. Receipts from the old digest must
  // be reverified rather than silently authorizing weaker evidence.
  const collections = [];
  for (const item of [...info.collections].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    collections.push([item.name, await checksum("mongodb/" + item.name + ".ndjson")]);
  }
  const value = crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        version: 2,
        backup: await checksum("backup.json"),
        database: await checksum("mongodb/manifest.json"),
        recovery: await optional("recovery.json"),
        signature: await optional("signature.json"),
        source: info.source?.sha256 || null,
        files: info.files?.sha256 || null,
        collections
      })
    )
    .digest("hex");
  return { value, recoveryReady: info.recoveryReady === true };
}
async function archiveFingerprint(id) {
  const directory = backup().backupDirectory(id);
  const fingerprint = crypto.createHash("sha256");
  // Check storage metadata only. Full content validation still runs during verification and recovery.
  async function visit(relative) {
    const file = path.join(directory, relative);
    const info = await fs.lstat(file, { bigint: true });
    if (!(info.isDirectory() || (relative && info.isFile()))) throw new Error("invalid_backup_artifact");
    fingerprint.update(
      JSON.stringify([relative, info.dev, info.ino, info.mode, info.size, info.mtimeNs, info.ctimeNs].map(String))
    );
    if (info.isDirectory()) {
      for (const name of (await fs.readdir(file)).sort()) await visit(path.join(relative, name));
    }
  }
  try {
    await visit("");
    return fingerprint.digest("hex");
  } catch {
    return null;
  }
}
function lastVerifiedLocal() {
  const config = require("./config");
  for (const name of ["backup_local_last_verification", "backup_last_verification"]) {
    const row = config.get(name, null);
    if (row?.success === true && row.source !== "offsite" && row.id) return row.id;
  }
  return null;
}
async function recordVerification(id, result) {
  const before = result.success === true && result.recoveryReady === true ? await archiveFingerprint(id) : null;
  const { value: checkedDigest, recoveryReady } = await digestWithReadiness(id);
  const value = { id, digest: checkedDigest, checkedAt: new Date().toISOString(), result };
  if (before && recoveryReady && before === (await archiveFingerprint(id))) value.archiveFingerprint = before;
  await atomic(path.join(root(), "verified", id + ".json"), { ...value, signature: mac(JSON.stringify(value)) });
  return value;
}
async function verificationReceipt(id) {
  if (!safeBackupId(id)) return null;
  try {
    const { signature, ...value } = JSON.parse(await fs.readFile(path.join(root(), "verified", id + ".json"), "utf8"));
    if (value.id !== id || !authentic(JSON.stringify(value), signature)) return null;
    return value;
  } catch {
    return null;
  }
}
async function verification(id) {
  const receipt = await verificationReceipt(id);
  if (!receipt) return null;
  try {
    return receipt.digest === (await digest(id)) ? receipt : null;
  } catch {
    return null;
  }
}
async function canReplaceArchivedBackup(id) {
  const receipt = await verificationReceipt(id);
  return (
    receipt?.result?.success === true &&
    typeof receipt.archiveFingerprint === "string" &&
    receipt.archiveFingerprint === (await archiveFingerprint(id))
  );
}
async function jobs() {
  const directory = path.join(root(), "jobs");
  const names = await fs.readdir(directory).catch(() => []);
  const result = [];
  for (const name of names
    .filter(name => /^[a-f0-9]{32}\.json$/.test(name))
    .sort()
    .reverse()) {
    try {
      const value = JSON.parse(await fs.readFile(path.join(directory, name), "utf8"));
      result.push({ id: name.slice(0, -5), ...value });
    } catch {
      /* A partial external journal is never a completed operation. */
    }
  }
  return result.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}
async function history({ limit = 10, cursor = null, offset = null, pattern = null } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new AppError(400, "errors.validation");
  let after = null;
  if (cursor) {
    try {
      after = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
      if (
        !Array.isArray(after) ||
        after.length !== 2 ||
        !/^\d{4}-\d\d-\d\dT/.test(after[0]) ||
        !/^[a-f0-9]{32}$/.test(after[1])
      )
        throw Error();
    } catch {
      throw new AppError(400, "errors.validation");
    }
  }
  const values = (await jobs())
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)) || b.id.localeCompare(a.id))
    .filter(item => !after || String(item.createdAt) < after[0] || (item.createdAt === after[0] && item.id < after[1]))
    .filter(
      item => !pattern || [item.id, item.backupId, item.status, item.scope].some(value => pattern.test(value || ""))
    );
  const start = offset ?? 0;
  const items = values.slice(start, start + limit);
  if (offset !== null) return { items, total: values.length };
  return {
    items,
    nextCursor:
      values.length > limit
        ? Buffer.from(JSON.stringify([items.at(-1).createdAt, items.at(-1).id])).toString("base64url")
        : null
  };
}
async function protectedBackup(id) {
  return (await protectedBackupIds()).has(id);
}
async function protectedBackupIds() {
  const active = (await jobs()).filter(job => !["success", "rolled_back", "rejected"].includes(job.status));
  return new Set(active.flatMap(job => [job.backupId, job.rollbackId]));
}
function selection(scope, components = null) {
  if (scope === "partial") {
    const partial = require("./backupSelection").validate(components);
    return {
      scope,
      components,
      partial,
      code: false,
      database: partial.kind === "collection",
      files: partial.kind !== "collection"
    };
  }
  const valid = ["code", "database", "runtime-files"];
  if (components !== null && components !== undefined) {
    if (
      !Array.isArray(components) ||
      !components.length ||
      components.some(component => !valid.includes(component)) ||
      new Set(components).size !== components.length
    )
      throw new AppError(400, "errors.validation");
    const selected = [...components].sort();
    return {
      scope: "custom",
      components: selected,
      code: selected.includes("code"),
      database: selected.includes("database"),
      files: selected.includes("runtime-files")
    };
  }
  if (!["full", ...valid].includes(scope)) throw new AppError(400, "errors.validation");
  return {
    scope,
    components: null,
    code: scope === "full" || scope === "code",
    database: scope === "full" || scope === "database",
    files: scope === "full" || scope === "runtime-files"
  };
}
function previewPayload(plan, approval = null) {
  return JSON.stringify({
    purpose: "recovery-preview-v2",
    backupId: plan.backupId,
    scope: plan.scope,
    components: plan.components,
    databaseRestorePolicy: plan.databaseRestorePolicy,
    dispatchPolicy: plan.dispatchPolicy,
    digest: plan.digest,
    currentSha: plan.current.releaseSha,
    targetSha: plan.target?.release?.releaseSha || "",
    ...(approval && { approval })
  });
}
function explicitSelection(body) {
  const scope = body?.scope;
  const components = body?.components ?? null;
  if (!scope || ["custom", "partial"].includes(scope) !== (components !== null))
    throw new AppError(400, "errors.validation");
  return selection(scope, components);
}
async function plan(id, scope = "full", components = null, { includeImpact = false } = {}) {
  if (!safeBackupId(id)) throw new AppError(400, "errors.validation");
  const selected = selection(scope, components);
  const info = await backup().inspect(id);
  const partial = selected.partial ? await require("./backupSelection").impact(id, selected.partial, info) : null;
  const verified = await verification(id);
  const current = require("./releaseIdentity").current();
  const blockers = [];
  if (!info.restorable) blockers.push("invalid_backup");
  if (!verified?.result?.success) blockers.push("isolated_verification_required");
  if (selected.code && !info.recoveryReady) blockers.push("trusted_complete_code_backup_required");
  if (selected.files && !info.filesRestorable) blockers.push("runtime_files_required");
  if (selected.code && !/^[a-f0-9]{40}$/.test(info.recovery?.application?.release?.releaseSha || ""))
    blockers.push("release_identity_required");
  if (!/^[a-f0-9]{40}$/.test(current.releaseSha)) blockers.push("current_release_identity_required");
  if (Number(process.env.CLUSTER_EXPECTED_NODES || 1) !== 1) blockers.push("single_node_required");
  const snapshot = info.restorable
    ? await backup()
        .snapshotFootprint(id, info)
        .catch(() => null)
    : null;
  if (info.restorable && !snapshot) blockers.push("invalid_backup");
  const capacity = snapshot
    ? await require("./disasterRecovery")
        .resources(snapshot.bytes, {
          info,
          verification: verified?.result,
          scope: partial ? (selected.database ? "database" : "runtime-files") : selected.scope,
          components: partial ? null : selected.components,
          snapshot,
          snapshotAlreadyFrozen: backup().isRecoverySnapshot(id)
        })
        .catch(() => ({ sufficient: false }))
    : { sufficient: false };
  if (!capacity.sufficient) blockers.push("insufficient_capacity");
  const host = await require("./backupHostPreview").plan({
    controlRoot: root(),
    currentSha: current.releaseSha,
    targetSha: selected.code ? info.recovery?.application?.release?.releaseSha : current.releaseSha,
    selected,
    info,
    snapshot,
    snapshotAlreadyFrozen: backup().isRecoverySnapshot(id),
    capacity
  });
  // Host telemetry is advisory. Only a known incompatible migration or
  // insufficient measured capacity may make the preview more restrictive.
  blockers.push(...host.blockers);
  const currentDigest = info.restorable ? await digest(id) : null;
  if (verified?.result?.success && currentDigest !== verified.digest) blockers.push("isolated_verification_required");
  const result = {
    backupId: id,
    scope: selected.scope,
    components: selected.components,
    ...(partial && { partial }),
    availableComponents: ["database", "code", "runtime-files"],
    dataAt: Number.isFinite(Date.parse(info.createdAt)) ? new Date(info.createdAt).toISOString() : null,
    dispatchPolicy: selected.database ? require("./recoveryDispatch").policy : null,
    databaseRestorePolicy: selected.database ? DATABASE_RESTORE_POLICY : null,
    allowed: !blockers.length,
    blockers,
    capacity,
    host,
    verification: verified,
    // The compressed archive checksum is distinct from the verified source
    // inventory hash. The host needs both when safely rebuilding a pruned image.
    sourceArchiveSha256: info.source?.sha256 || null,
    target: selected.code ? info.recovery?.application || null : { release: current },
    backupTarget: info.recovery?.application || null,
    current,
    provenanceTrusted: info.provenance?.trusted === true,
    confirmation: `RESTORE ${id} ${selected.scope.toUpperCase()}`,
    digest: currentDigest
  };
  if (includeImpact) {
    if (await require("./recoveryDispatch").held()) {
      result.allowed = false;
      blockers.push("dispatch_held");
    }
    result.impact = partial || (await require("./backupImpact").describe({ info, selected, verified, host }));
  }
  result.previewToken = result.allowed ? mac(previewPayload(result)) : null;
  result.requestKey = result.allowed ? crypto.randomBytes(16).toString("hex") : null;
  return result;
}
function operatorApproval(plan, actor) {
  if (!plan.allowed) return plan;
  const expiresAt = Date.now() + 15 * 60 * 1000;
  const approval = { actor: String(actor), expiresAt, requestKey: plan.requestKey, mode: "long" };
  return { ...plan, expiresAt, previewToken: mac(previewPayload(plan, approval)) };
}
function prepareApproval(plan, actor, task) {
  if (!plan.allowed) return plan;
  const expiresAt = new Date(task.finishedAt).getTime() + 15 * 60 * 1000;
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now())
    throw new AppError(409, "admin.backup_preview_changed");
  const requestKey = mac("recovery-approval:" + String(task._id)).slice(0, 32);
  const approval = { actor: String(actor), expiresAt, requestKey };
  return { ...plan, confirmation: "YES", expiresAt, requestKey, previewToken: mac(previewPayload(plan, approval)) };
}
async function enqueue(id, scope, confirmation, actor, preview = null, components = null) {
  const requestKey = preview?.requestKey;
  if (requestKey != null && (typeof requestKey !== "string" || !/^[a-f0-9]{32}$/.test(requestKey)))
    throw new AppError(400, "errors.validation");
  const previewProofHash = requestKey
    ? crypto
        .createHash("sha256")
        .update(String(preview.token || ""))
        .digest("hex")
    : "";
  const jobId = requestKey
    ? crypto
        .createHash("sha256")
        .update(JSON.stringify(["backup-recovery", String(actor), requestKey]))
        .digest("hex")
        .slice(0, 32)
    : crypto.randomBytes(16).toString("hex");
  const jobFile = path.join(root(), "jobs", jobId + ".json");
  let previous;
  if (requestKey) {
    previous = await readRequest(jobId, { verifyDigest: false }).catch(error => {
      if (error.code !== "ENOENT") throw error;
      return null;
    });
    if (previous) {
      const selected = selection(scope, components);
      if (
        previous.actor !== String(actor) ||
        previous.backupId !== id ||
        previous.scope !== selected.scope ||
        JSON.stringify(previous.components) !== JSON.stringify(selected.components) ||
        previous.digest !== preview.digest ||
        previous.currentSha !== preview.currentSha ||
        previous.previewProofHash !== previewProofHash ||
        confirmation !== (previous.confirmation || `RESTORE ${id} ${selected.scope.toUpperCase()}`)
      )
        throw new AppError(409, "admin.backup_preview_changed");
      try {
        const job = JSON.parse(await fs.readFile(jobFile, "utf8"));
        if (job.backupId !== id || job.scope !== selected.scope || typeof job.status !== "string")
          throw new AppError(409, "admin.backup_preview_changed");
        return { id: jobId, status: job.status };
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        // Only the queue mirror is missing. Recheck the ordinary admission below.
      }
    }
  }
  if (preview?.requireBound) await require("./recoveryDispatch").assertReleased();
  const result = await plan(id, scope, components);
  const shortConfirmation = confirmation === "YES";
  if (!result.allowed || (!shortConfirmation && confirmation !== result.confirmation))
    throw new AppError(409, "admin.backup_not_restorable");
  const expiresAt = preview?.expiresAt;
  const bound = shortConfirmation || preview?.requireBound;
  if (bound && (!requestKey || !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()))
    throw new AppError(409, "admin.backup_preview_changed");
  const approval = bound
    ? { actor: String(actor), expiresAt, requestKey, ...(!shortConfirmation && { mode: "long" }) }
    : null;
  if (
    !preview ||
    preview.digest !== result.digest ||
    preview.currentSha !== result.current.releaseSha ||
    !authentic(previewPayload(result, approval), preview.token)
  )
    throw new AppError(409, "admin.backup_preview_changed");
  const existing = (await jobs()).find(job => !["success", "rolled_back", "rejected"].includes(job.status));
  if (existing) throw new AppError(409, "admin.backup_busy");
  // A host heartbeat proves configuration, not that preflight/activation will succeed.
  const heartbeat = JSON.parse(await fs.readFile(path.join(root(), "host.json"), "utf8").catch(() => "{}"));
  const age = Date.now() - Date.parse(heartbeat.at);
  if (
    !Number.isFinite(age) ||
    age < 0 ||
    age > 60000 ||
    (preview?.requireBound && result.dispatchPolicy && heartbeat.dispatchPolicy !== result.dispatchPolicy)
  )
    throw new AppError(409, "admin.backup_host_unavailable");
  const request = previous || {
    version: 1,
    ...(shortConfirmation && { confirmation }),
    id: jobId,
    backupId: id,
    scope: result.scope,
    components: result.components,
    databaseRestorePolicy: result.databaseRestorePolicy,
    dispatchPolicy: result.dispatchPolicy,
    digest: result.digest,
    actor: String(actor),
    createdAt: new Date().toISOString(),
    targetSha: result.target?.release?.releaseSha || "",
    currentSha: result.current.releaseSha,
    ...(requestKey ? { previewProofHash } : {})
  };
  if (!previous) {
    const envelope = { request, signature: mac(JSON.stringify(request)) };
    await atomic(path.join(root(), "requests", jobId + ".json"), envelope);
  }
  await atomic(jobFile, {
    backupId: id,
    scope: result.scope,
    components: result.components,
    status: "queued",
    createdAt: request.createdAt,
    progress: 0
  });
  return { id: jobId, status: "queued" };
}
async function diagnostics(id) {
  // BK6: read sanitized recovery diagnostics for a job from the control
  // volume. Diagnostics are written by the host coordinator; a missing file
  // returns null so the UI degrades gracefully to the job's own error field.
  if (!/^[a-f0-9]{32}$/.test(id)) throw new AppError(400, "errors.validation");
  const file = path.join(root(), "jobs", id + ".diagnostics.json");
  const raw = await fs.readFile(file, "utf8").catch(() => null);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
async function readRequest(id, { verifyDigest = true, envelope: returnEnvelope = false } = {}) {
  if (!/^[a-f0-9]{32}$/.test(id)) throw new Error("invalid_recovery_job");
  let file = path.join(root(), "requests", id + ".json");
  if (recoveryEnvelope) {
    file = "/run/ismd5-recovery/request.json";
    try {
      await fs.lstat(file);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      file = "/run/quangit-recovery/request.json";
    }
  }
  const envelope = JSON.parse(await fs.readFile(file, "utf8"));
  if (!authentic(JSON.stringify(envelope.request), envelope.signature) || envelope.request.id !== id)
    throw new Error("invalid_recovery_signature");
  const request = envelope.request;
  if (verifyDigest && request.digest !== (await digest(request.backupId))) throw new Error("backup_changed");
  return returnEnvelope ? envelope : request;
}
let watcher = null;
async function watch() {
  if (watcher) return;
  const directory = path.join(root(), "jobs");
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  let pending = false;
  watcher = require("node:fs").watch(directory, { persistent: false }, () => {
    if (pending) return;
    pending = true;
    setTimeout(() => {
      pending = false;
      require("./realtime").emitLocalPermission("backups.read", "backup:changed", {});
    }, 100).unref();
  });
  watcher.on("error", () => {
    watcher?.close();
    watcher = null;
  });
}
module.exports = {
  history,
  watch,
  root,
  atomic,
  authentic,
  mac,
  signBackup,
  provenance,
  digest,
  lastVerifiedLocal,
  recordVerification,
  verificationReceipt,
  verification,
  canReplaceArchivedBackup,
  archiveFingerprint,
  selection,
  explicitSelection,
  operatorApproval,
  plan,
  prepareApproval,
  enqueue,
  jobs,
  protectedBackup,
  protectedBackupIds,
  useRecoveryEnvelope,
  readRequest,
  diagnostics
};

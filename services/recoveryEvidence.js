"use strict";

const crypto = require("node:crypto");
const path = require("node:path");
const fs = require("node:fs/promises");
const { O_NOFOLLOW, O_RDONLY, O_NONBLOCK } = require("node:fs").constants;
const { safeBackupId } = require("./backupFormat");
const control = require("./backupControl");
const storage = require("./backupR2Trash");
const AppError = require("./appError");
const keyring = require("./secretKeyring");
const hex = /^[a-f0-9]{64}$/;
const checks = [
  "https",
  "login",
  "sample",
  "files",
  "credentials",
  "worker",
  "queueReview",
  "isolation",
  "freshTarget"
];
const fields = [
  "version",
  "environment",
  "source",
  "backupId",
  "recoveryDigest",
  "backupSha256",
  "storageScope",
  "objectIdentity",
  "releaseSha",
  "image",
  "pointAt",
  "incidentAt",
  "openedAt",
  "dataFilesRestoredAt",
  "acceptedAt",
  "recipientSha256",
  "cipherSha256",
  "keySet",
  "approver",
  "checks"
];
const environment = () => (process.env.NODE_ENV === "production" ? "production" : "lab");
const invalid = () => {
  throw new AppError(409, "recovery_center.receipt_invalid");
};
const exact = (value, keys) =>
  value &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  Object.keys(value).length === keys.length &&
  keys.every(key => Object.hasOwn(value, key));
const validTime = value =>
  typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;

function keySet() {
  if (!process.env.JWT_SECRET) invalid();
  const secret = keyring.status("secrets"),
    backup = keyring.status("backup");
  return crypto
    .createHmac("sha256", keyring.legacy("backup"))
    .update("recovery-drill-key-set-v1\n")
    .update(JSON.stringify([secret.fingerprint, backup.fingerprint, process.env.JWT_SECRET]))
    .digest("hex");
}

function matchesObject(row, proof, destination) {
  if (
    !row ||
    !proof ||
    !destination?.enabled ||
    !destination.hasCredentials ||
    !safeBackupId(row.id) ||
    row.id !== (proof.backupId ?? proof.id) ||
    !proof.success ||
    !proof.recoveryReady ||
    proof.source !== "offsite" ||
    proof.scope !== "isolated-data-files-credentials" ||
    proof.evidenceVersion !== 2 ||
    !hex.test(proof.recoveryDigest || "") ||
    proof.remoteEvidence?.scope !== storage.scope(destination) ||
    !row.etag ||
    !(row.bytes > 0) ||
    !(Date.parse(row.at) <= Date.parse(proof.checkedAt))
  )
    return false;
  try {
    return proof.remoteEvidence.identity === storage.identity({ ETag: row.etag, ContentLength: row.bytes });
  } catch {
    return false;
  }
}

function message(proof) {
  if (
    !exact(proof, fields) ||
    !exact(proof.checks, checks) ||
    checks.some(key => proof.checks[key] !== true) ||
    proof.version !== 1 ||
    !["production", "lab"].includes(proof.environment) ||
    !(proof.source === "external" || (proof.environment === "lab" && proof.source === "fixture")) ||
    typeof proof.backupId !== "string" ||
    !safeBackupId(proof.backupId) ||
    typeof proof.approver !== "string" ||
    !/^[A-Za-z0-9_.@-]{1,96}$/.test(proof.approver) ||
    ![
      "recoveryDigest",
      "backupSha256",
      "storageScope",
      "objectIdentity",
      "recipientSha256",
      "cipherSha256",
      "keySet"
    ].every(k => typeof proof[k] === "string" && hex.test(proof[k])) ||
    typeof proof.releaseSha !== "string" ||
    !/^[a-f0-9]{40}$/.test(proof.releaseSha) ||
    !(
      (proof.environment === "lab" && proof.source === "fixture" && proof.image === null) ||
      (typeof proof.image === "string" && /^sha256:[a-f0-9]{64}$/.test(proof.image))
    )
  )
    invalid();
  const times = [proof.pointAt, proof.incidentAt, proof.openedAt, proof.dataFilesRestoredAt, proof.acceptedAt];
  if (!times.every(validTime) || times.some((t, i) => i && t < times[i - 1]) || proof.incidentAt >= proof.acceptedAt)
    invalid();
  return Buffer.from(
    "application-service-recovery-v1\n" +
      JSON.stringify(fields.map(k => (k === "checks" ? checks.map(c => [c, proof.checks[c]]) : [k, proof[k]])))
  );
}

async function read(file, rootOwned = false) {
  const handle = await fs.open(path.join(control.root(), file), O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size < 1 || stat.size > 16384 || (rootOwned && (stat.uid !== 0 || stat.mode & 0o022)))
      invalid();
    const buffer = Buffer.alloc(stat.size + 1);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length);
    if (bytesRead !== stat.size) invalid();
    return buffer.toString("utf8", 0, bytesRead);
  } finally {
    await handle.close();
  }
}
async function verifier() {
  // Only an independently provisioned trust anchor is accepted. The key is
  // never taken from Mongo, an uploaded archive or the signed document.
  const value = process.env.DR_ACCEPTANCE_PUBLIC_KEY || (await read("service-drill.pub", true)).trim();
  if (!/^[a-zA-Z0-9+/]{59}=$/.test(value)) invalid();
  const key = crypto.createPublicKey({ key: Buffer.from(value, "base64"), format: "der", type: "spki" });
  if (key.asymmetricKeyType !== "ed25519") invalid();
  return key;
}
async function verify(envelope, drill, policy, now = Date.now()) {
  const proof = envelope?.proof;
  if (
    !exact(envelope, ["proof", "signature"]) ||
    typeof envelope.signature !== "string" ||
    !/^[A-Za-z0-9_-]{86}$/.test(envelope.signature) ||
    proof?.environment !== environment()
  )
    invalid();
  const bytes = message(proof);
  const signature = Buffer.from(envelope.signature, "base64url");
  if (
    signature.toString("base64url") !== envelope.signature ||
    !crypto.verify(null, bytes, await verifier(), signature)
  )
    invalid();
  const accepted = Date.parse(proof.acceptedAt);
  if (
    accepted > now ||
    now - accepted > 168 * 3600000 ||
    !drill ||
    !drill.success ||
    proof.backupId !== drill.backupId ||
    proof.recoveryDigest !== drill.recoveryDigest ||
    proof.pointAt !== drill.recoveryCreatedAt ||
    proof.storageScope !== drill.remoteEvidence?.scope ||
    proof.objectIdentity !== drill.remoteEvidence?.identity ||
    proof.releaseSha !== drill.application?.release?.releaseSha ||
    proof.keySet !== keySet()
  )
    invalid();
  const incident = Date.parse(proof.incidentAt);
  const fullServiceRtoMs = accepted - incident;
  const rpoMs = incident - Date.parse(proof.pointAt);
  return {
    environment: proof.environment,
    source: proof.source,
    backupId: proof.backupId,
    releaseSha: proof.releaseSha,
    image: proof.image,
    acceptedAt: proof.acceptedAt,
    approver: proof.approver,
    openedAt: proof.openedAt,
    incidentAt: proof.incidentAt,
    pointAt: proof.pointAt,
    dataFilesRestoredAt: proof.dataFilesRestoredAt,
    fullServiceRtoMs,
    dataFilesRtoMs: Date.parse(proof.dataFilesRestoredAt) - incident,
    rpoMs,
    rpoMet: rpoMs <= policy.rpoHours * 3600000,
    rtoMet: fullServiceRtoMs <= policy.rtoMinutes * 60000,
    keyVersion: proof.keySet.slice(0, 12)
  };
}

const name = () => "service-drill-" + environment() + ".json";
async function current(drill, policy) {
  if (!drill) return null;
  try {
    return await verify(JSON.parse(await read(name())), drill, policy);
  } catch {
    return null;
  }
}

async function accept(req) {
  const permissions = require("./adminPermissions");
  if (!["backups.read", "backups.verify"].every(grant => permissions.can(req.user, grant)))
    throw new AppError(403, "errors.forbidden");
  return require("./operationLock").run("dr-acceptance", async lease => {
    const config = require("./config"),
      offsite = require("./backupOffsite");
    const policy = require("./disasterRecovery").targets();
    const drill = config.get("dr_last_offsite_drill", null);
    let result;
    try {
      if (!require("./disasterRecovery").validRemoteDrill(drill)) invalid();
      result = await verify(req.body, drill, policy);
    } catch {
      invalid();
    }
    const before = await current(drill, policy);
    if (before && before.acceptedAt >= result.acceptedAt) invalid();
    const destination = offsite.settings();
    const latest = (await offsite.list())[0];
    if (!matchesObject(latest, drill, destination) || storage.scope(offsite.settings()) !== storage.scope(destination))
      invalid();
    lease.assert();
    const receipt = await require("./audit").record(
      req,
      {
        action: "disaster_recovery.acceptance",
        resource: "backup",
        target: result.backupId,
        metadata: {
          acceptedAt: result.acceptedAt,
          environment: result.environment,
          approver: result.approver,
          releaseSha: result.releaseSha,
          rtoMs: result.fullServiceRtoMs,
          rpoMs: result.rpoMs
        }
      },
      { strict: true }
    );
    if (!receipt) throw new AppError(503, "errors.service_unavailable");
    lease.assert();
    await control.atomic(
      path.join(
        control.root(),
        "service-drills",
        String(Date.parse(result.acceptedAt)) + "-" + result.backupId + ".json"
      ),
      req.body
    );
    await control.atomic(path.join(control.root(), name()), req.body);
    require("./realtime").emitLocalPermission("backups.read", "backup:changed", {});
    return result;
  });
}
module.exports = { keySet, message, matchesObject, verify, current, accept };

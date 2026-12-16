#!/usr/bin/env node
"use strict";

// Offline operator utility. Keep the Ed25519 signing key apart from both
// application hosts and the independent escrow recipient's private key.
const fs = require("node:fs");
const crypto = require("node:crypto");
const { message } = require("../services/recoveryEvidence");

function sign(recovery, escrow, review, key) {
  if (
    recovery?.scope !== "r2-fresh-database-and-files" ||
    recovery.evidenceVersion !== 1 ||
    recovery.activationAuthorized !== false ||
    recovery.fullServiceRtoMs !== null ||
    escrow?.format !== "app-recovery-key-escrow-v1" ||
    escrow.backupDigest !== recovery.recoveryDigest ||
    review?.releaseSha !== recovery.releaseSha ||
    review?.backupId !== recovery.backupId ||
    review?.recoveryDigest !== recovery.recoveryDigest ||
    key.type !== "private" ||
    key.asymmetricKeyType !== "ed25519" ||
    Date.parse(review.acceptedAt) > Date.now()
  )
    throw Error("drill_evidence_invalid");
  const proof = {
    version: 1,
    environment: review.environment,
    source: review.source,
    backupId: recovery.backupId,
    recoveryDigest: recovery.recoveryDigest,
    backupSha256: recovery.backupSha256,
    storageScope: recovery.remoteEvidence?.scope,
    objectIdentity: recovery.remoteEvidence?.identity,
    releaseSha: recovery.releaseSha,
    image: review.image,
    pointAt: recovery.pointAt,
    incidentAt: recovery.incidentAt,
    openedAt: escrow.openedAt,
    dataFilesRestoredAt: recovery.dataFilesRestoredAt,
    acceptedAt: review.acceptedAt,
    recipientSha256: escrow.recipientSha256,
    cipherSha256: escrow.cipherSha256,
    keySet: recovery.keySet,
    approver: review.approver,
    checks: review.checks
  };
  return { proof, signature: crypto.sign(null, message(proof), key).toString("base64url") };
}

function read(file, secret = false) {
  const fd = fs.openSync(file, fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK | fs.constants.O_RDONLY);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > 16384 || (secret && (stat.mode & 0o077 || stat.uid !== process.getuid())))
      throw Error();
    const value = fs.readFileSync(fd, "utf8");
    return secret ? crypto.createPrivateKey(value) : JSON.parse(value.trim().replace(/^R2_FRESH_RECOVERY /, ""));
  } finally {
    fs.closeSync(fd);
  }
}
if (require.main === module) {
  try {
    const [recovery, escrow, review, privateKey, out] = process.argv.slice(2);
    if (process.argv.length !== 7) throw Error();
    const result = sign(read(recovery), read(escrow), read(review), read(privateKey, true));
    fs.writeFileSync(out, JSON.stringify(result) + "\n", { flag: "wx", mode: 0o600 });
    process.stdout.write("DR_ACCEPTANCE_SIGNED\n");
  } catch {
    process.stderr.write("DR_ACCEPTANCE_REJECTED\n");
    process.exitCode = 1;
  }
}
module.exports = { sign };

"use strict";
// Lab-only R2 transport. No production settings, ambient credential chain or delete API.
const { createHash } = require("node:crypto");
const {repositoryId: REPO_ID} = require("./ci-repository.cjs").repositoryContext();
const BUCKET = "ismd5-ci-lab-dr";
const MAX = 67 * 1024 * 1024;
const SMALL = 16 * 1024;
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
function check(ok, code) {
  if (!ok) throw new Error(code);
}
function validHash(s) {
  return typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
}
function identity(id) {
  check(
    id &&
      typeof id.backupId === "string" &&
      /^[A-Za-z0-9-]{1,80}$/.test(id.backupId) &&
      typeof id.sourceSha === "string" &&
      /^[a-f0-9]{40}$/.test(id.sourceSha) &&
      validHash(id.sha256),
    "ldr_identity_invalid"
  );
  check(REPO_ID, "ldr_repository_missing");
  return "lab-dr/v1/" + REPO_ID + "/" + id.sourceSha + "/" + id.backupId + "/";
}
function receipt(id, bytes) {
  return {
    schema: 1,
    repository_id: REPO_ID,
    source_sha: id.sourceSha,
    backup_id: id.backupId,
    cipher: "age-x25519",
    size: bytes.length,
    sha256: sha(bytes),
    status: "local-only"
  };
}
function canonicalReceipt(id, bytes, raw) {
  check(
    Buffer.isBuffer(bytes) &&
      bytes.length > 0 &&
      bytes.length <= MAX &&
      bytes.subarray(0, 21).toString() === "age-encryption.org/v1" &&
      sha(bytes) === id.sha256,
    "ldr_cipher_invalid"
  );
  check(Buffer.isBuffer(raw) && raw.length <= SMALL, "ldr_receipt_invalid");
  let value;
  try {
    value = JSON.parse(raw.toString("utf8"));
  } catch {
    throw new Error("ldr_receipt_invalid");
  }
  const expected = receipt(id, bytes);
  check(
    value &&
      Object.keys(value).length === Object.keys(expected).length &&
      Object.entries(expected).every(([k, v]) => value[k] === v),
    "ldr_receipt_invalid"
  );
  return Buffer.from(JSON.stringify(expected));
}
async function identicalPut(writer, reader, key, body) {
  try {
    await writer.putNew(key, body);
  } catch (e) {
    // A timeout may have committed; do not infer success or overwrite. An explicit
    // retry can reconcile an existing object through the read-only client.
    if (e?.code !== "ldr_object_exists") throw new Error("ldr_upload_unconfirmed");
  }
  const downloaded = await reader.get(key, body.length);
  check(Buffer.isBuffer(downloaded) && downloaded.equals(body), "ldr_remote_bytes_mismatch");
}
async function stageUpload({ writer, reader, id, cipher, localReceipt }) {
  const prefix = identity(id);
  const canonical = canonicalReceipt(id, cipher, localReceipt);
  await identicalPut(writer, reader, prefix + "backup.age", cipher);
  await identicalPut(writer, reader, prefix + "receipt.json", canonical);
  // Deliberately no complete marker: independent decryption and fixture proof needed.
  return {
    status: "uploaded-readback-only",
    repositoryId: REPO_ID,
    backupId: id.backupId,
    sourceSha: id.sourceSha,
    cipherSha256: id.sha256,
    bytes: cipher.length,
    completeMarker: false
  };
}
async function fetchStaged({ reader, id, signal }) {
  const prefix = identity(id);
  const cipher = await reader.get(prefix + "backup.age", MAX, signal);
  signal?.throwIfAborted();
  const raw = await reader.get(prefix + "receipt.json", SMALL, signal);
  return { cipher, localReceipt: canonicalReceipt(id, cipher, raw), status: "downloaded-not-restored" };
}
function buildR2({ accountId, bucket, purpose, accessKeyId, secretAccessKey, approved }) {
  check(
    approved === true &&
      bucket === BUCKET &&
      /^[a-f0-9]{32}$/.test(accountId || "") &&
      ["upload", "restore"].includes(purpose),
    "ldr_r2_scope_unapproved"
  );
  check(
    typeof accessKeyId === "string" &&
      accessKeyId.length >= 16 &&
      typeof secretAccessKey === "string" &&
      secretAccessKey.length >= 32,
    "ldr_r2_credentials_missing"
  );
  const { S3Client, PutObjectCommand, GetObjectCommand } = require("@aws-sdk/client-s3");
  const client = new S3Client({
    endpoint: "https://" + accountId + ".r2.cloudflarestorage.com",
    region: "auto",
    forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
    maxAttempts: 1,
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED"
  });
  function validKey(key) {
    check(
      !!REPO_ID && key.startsWith("lab-dr/v1/" + REPO_ID + "/") && /^lab-dr\/v1\/[1-9][0-9]*\/[a-f0-9]{40}\/[A-Za-z0-9-]{1,80}\/(?:backup\.age|receipt\.json|complete\.json)$/.test(
        key
      ),
      "ldr_key_invalid"
    );
  }
  const api = { close: () => client.destroy() };
  if (purpose === "upload") {
    api.putNew = async (key, body) => {
      validKey(key);
      check(Buffer.isBuffer(body) && body.length <= MAX, "ldr_body_invalid");
      try {
        await client.send(
          new PutObjectCommand({
            Bucket: BUCKET,
            Key: key,
            Body: body,
            IfNoneMatch: "*",
            ContentLength: body.length
          }),
          { abortSignal: AbortSignal.timeout(90000) }
        );
      } catch (e) {
        if (e?.$metadata?.httpStatusCode === 412)
          throw Object.assign(new Error("ldr_object_exists"), { code: "ldr_object_exists" });
        throw new Error("ldr_upload_unconfirmed");
      }
    };
  } else {
    api.get = async (key, limit, signal) => {
      validKey(key);
      check(Number.isSafeInteger(limit) && limit > 0 && limit <= MAX, "ldr_limit_invalid");
      const timeout = AbortSignal.timeout(90000);
      const budget = signal ? AbortSignal.any([signal, timeout]) : timeout;
      let response;
      const abortBody = () => response?.Body?.destroy?.();
      budget.addEventListener("abort", abortBody, { once: true });
      try {
        response = await client.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }), {
          abortSignal: budget
        });
        budget.throwIfAborted();
        check(
          Number.isSafeInteger(response.ContentLength) && response.ContentLength <= limit,
          "ldr_remote_size_invalid"
        );
        const chunks = [];
        let n = 0;
        for await (const chunk of response.Body) {
          n += chunk.length;
          check(n <= limit, "ldr_remote_size_invalid");
          chunks.push(Buffer.from(chunk));
        }
        budget.throwIfAborted();
        check(n === response.ContentLength, "ldr_remote_size_invalid");
        return Buffer.concat(chunks, n);
      } catch {
        abortBody();
        throw new Error("ldr_download_unconfirmed");
      } finally {
        budget.removeEventListener("abort", abortBody);
      }
    };
  }
  return Object.freeze(api);
}
function buildPair(upload, restore) {
  check(
    upload?.purpose === "upload" &&
      restore?.purpose === "restore" &&
      upload.accountId === restore.accountId &&
      upload.accessKeyId !== restore.accessKeyId &&
      upload.secretAccessKey !== restore.secretAccessKey,
    "ldr_credentials_not_separate"
  );
  const writer = buildR2(upload);
  try {
    return { writer, reader: buildR2(restore) };
  } catch (e) {
    writer.close();
    throw e;
  }
}

function verifyRestoreProof(raw, publicKey, id, bytes, now, fresh = false) {
  // Trust anchor is pinned by the independent operator, not supplied by the report.
  const { openEnvelope } = require("../services/labDisasterRecovery");
  const p = openEnvelope(raw, publicKey);
  const fields = [
    "schema",
    "type",
    "repositoryId",
    "bucket",
    "backupId",
    "sourceSha",
    "cipherSha256",
    "bytes",
    "createdUtc",
    "uploadVerifiedUtc",
    "restoreVerifiedUtc",
    "manifestVerified",
    "fixtureVerified",
    "fromOffsite",
    "independentHost"
  ];
  check(
    p &&
      Object.keys(p).length === fields.length &&
      fields.every(k => Object.hasOwn(p, k)) &&
      p.schema === 1 &&
      p.type === "lab-dr-restore-verification" &&
      p.repositoryId === REPO_ID &&
      p.bucket === BUCKET &&
      p.backupId === id.backupId &&
      p.sourceSha === id.sourceSha &&
      p.cipherSha256 === id.sha256 &&
      p.bytes === bytes &&
      p.manifestVerified === true &&
      p.fixtureVerified === true &&
      p.fromOffsite === true &&
      p.independentHost === true,
    "ldr_restore_proof_invalid"
  );
  const times = [p.createdUtc, p.uploadVerifiedUtc, p.restoreVerifiedUtc].map(t => {
    if (typeof t !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(t)) return NaN;
    const ms = Date.parse(t);
    return Number.isFinite(ms) && new Date(ms).toISOString() === t ? ms : NaN;
  });
  check(
    times.every(Number.isFinite) &&
      times[0] <= times[1] &&
      times[1] <= times[2] &&
      times[2] <= now &&
      (!fresh || now - times[2] <= 86400000),
    "ldr_restore_proof_time_invalid"
  );
  return p;
}
function pointFromProof(p) {
  return {
    schema: 1,
    repositoryId: REPO_ID,
    backupId: p.backupId,
    sourceSha: p.sourceSha,
    cipherSha256: p.cipherSha256,
    bytes: p.bytes,
    cipher: "age-x25519",
    storageClass: "lab-only-offsite",
    createdUtc: p.createdUtc,
    uploadVerifiedUtc: p.uploadVerifiedUtc,
    restoreVerifiedUtc: p.restoreVerifiedUtc,
    uploadSha256: p.cipherSha256,
    downloadSha256: p.cipherSha256,
    manifestVerified: true,
    fixtureVerified: true,
    completeMarker: true
  };
}
async function publishComplete({ writer, reader, id, signedProof, publicKey, now = Date.now() }) {
  const prefix = identity(id);
  check(Buffer.isBuffer(signedProof) && signedProof.length <= SMALL, "ldr_proof_size_invalid");
  const staged = await fetchStaged({ reader, id });
  const p = verifyRestoreProof(signedProof, publicKey, id, staged.cipher.length, now, true);
  await identicalPut(writer, reader, prefix + "complete.json", signedProof);
  return {
    status: "attested-complete-marker",
    repositoryId: REPO_ID,
    backupId: id.backupId,
    sourceSha: id.sourceSha,
    cipherSha256: id.sha256,
    bytes: p.bytes,
    restoreVerifiedUtc: p.restoreVerifiedUtc,
    completeMarker: true,
    readinessAuthorized: false,
    point: pointFromProof(p)
  };
}
async function fetchComplete({ reader, id, publicKey, now = Date.now(), signal }) {
  const staged = await fetchStaged({ reader, id, signal });
  signal?.throwIfAborted();
  const proof = await reader.get(identity(id) + "complete.json", SMALL, signal);
  signal?.throwIfAborted();
  const p = verifyRestoreProof(proof, publicKey, id, staged.cipher.length, now);
  return { ...staged, point: pointFromProof(p), status: "downloaded-attested-marker-not-restored-here" };
}

module.exports = {
  BUCKET,
  MAX,
  identity,
  receipt,
  stageUpload,
  fetchStaged,
  buildR2,
  buildPair,
  publishComplete,
  fetchComplete,
  verifyRestoreProof
};

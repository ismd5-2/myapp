"use strict";
// Lab-only R2 transport. No production settings, ambient credential chain or delete API.
const { createHash } = require("node:crypto");
const REPO_ID = 1414460988;
const BUCKET = "quangit-ci-lab-dr";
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
  check(id && typeof id.backupId === "string" && /^[A-Za-z0-9-]{1,80}$/.test(id.backupId) &&
    typeof id.sourceSha === "string" && /^[a-f0-9]{40}$/.test(id.sourceSha) && validHash(id.sha256), "ldr_identity_invalid");
  return "lab-dr/v1/" + REPO_ID + "/" + id.sourceSha + "/" + id.backupId + "/";
}
function receipt(id, bytes) {
  return { schema: 1, repository_id: REPO_ID, source_sha: id.sourceSha, backup_id: id.backupId,
    cipher: "age-x25519", size: bytes.length, sha256: sha(bytes), status: "local-only" };
}
function canonicalReceipt(id, bytes, raw) {
  check(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= MAX &&
    bytes.subarray(0, 21).toString() === "age-encryption.org/v1" && sha(bytes) === id.sha256, "ldr_cipher_invalid");
  check(Buffer.isBuffer(raw) && raw.length <= SMALL, "ldr_receipt_invalid");
  let value;
  try { value = JSON.parse(raw.toString("utf8")); } catch { throw new Error("ldr_receipt_invalid"); }
  const expected = receipt(id, bytes);
  check(value && Object.keys(value).length === Object.keys(expected).length &&
    Object.entries(expected).every(([k, v]) => value[k] === v), "ldr_receipt_invalid");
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
  return { status: "uploaded-readback-only", repositoryId: REPO_ID, backupId: id.backupId,
    sourceSha: id.sourceSha, cipherSha256: id.sha256, bytes: cipher.length, completeMarker: false };
}
async function fetchStaged({ reader, id }) {
  const prefix = identity(id);
  const cipher = await reader.get(prefix + "backup.age", MAX);
  const raw = await reader.get(prefix + "receipt.json", SMALL);
  return { cipher, localReceipt: canonicalReceipt(id, cipher, raw), status: "downloaded-not-restored" };
}
function buildR2({ accountId, bucket, purpose, accessKeyId, secretAccessKey, approved }) {
  check(approved === true && bucket === BUCKET && /^[a-f0-9]{32}$/.test(accountId || "") &&
    ["upload", "restore"].includes(purpose), "ldr_r2_scope_unapproved");
  check(typeof accessKeyId === "string" && accessKeyId.length >= 16 &&
    typeof secretAccessKey === "string" && secretAccessKey.length >= 32, "ldr_r2_credentials_missing");
  const { S3Client, PutObjectCommand, GetObjectCommand } = require("@aws-sdk/client-s3");
  const client = new S3Client({
    endpoint: "https://" + accountId + ".r2.cloudflarestorage.com", region: "auto", forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey }, maxAttempts: 1,
    requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED"
  });
  function validKey(key) {
    check(/^lab-dr\/v1\/1414460988\/[a-f0-9]{40}\/[A-Za-z0-9-]{1,80}\/(?:backup\.age|receipt\.json)$/.test(key),
      "ldr_key_invalid");
  }
  const api = { close: () => client.destroy() };
  if (purpose === "upload") {
    api.putNew = async (key, body) => {
      validKey(key);
      check(Buffer.isBuffer(body) && body.length <= MAX, "ldr_body_invalid");
      try {
        await client.send(new PutObjectCommand({
          Bucket: BUCKET, Key: key, Body: body, IfNoneMatch: "*", ContentLength: body.length
        }), { abortSignal: AbortSignal.timeout(90000) });
      } catch (e) {
        if (e?.$metadata?.httpStatusCode === 412) throw Object.assign(new Error("ldr_object_exists"), { code: "ldr_object_exists" });
        throw new Error("ldr_upload_unconfirmed");
      }
    };
  } else {
    api.get = async (key, limit) => {
      validKey(key);
      check(Number.isSafeInteger(limit) && limit > 0 && limit <= MAX, "ldr_limit_invalid");
      let response;
      try {
        response = await client.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }),
          { abortSignal: AbortSignal.timeout(90000) });
        check(Number.isSafeInteger(response.ContentLength) && response.ContentLength <= limit, "ldr_remote_size_invalid");
        const chunks = [];
        let n = 0;
        for await (const chunk of response.Body) {
          n += chunk.length;
          check(n <= limit, "ldr_remote_size_invalid");
          chunks.push(Buffer.from(chunk));
        }
        check(n === response.ContentLength, "ldr_remote_size_invalid");
        return Buffer.concat(chunks, n);
      } catch {
        response?.Body?.destroy?.();
        throw new Error("ldr_download_unconfirmed");
      }
    };
  }
  return Object.freeze(api);
}
function buildPair(upload, restore) {
  check(upload?.purpose === "upload" && restore?.purpose === "restore" &&
    upload.accountId === restore.accountId && upload.accessKeyId !== restore.accessKeyId &&
    upload.secretAccessKey !== restore.secretAccessKey, "ldr_credentials_not_separate");
  const writer = buildR2(upload);
  try { return { writer, reader: buildR2(restore) }; }
  catch (e) { writer.close(); throw e; }
}
module.exports = { BUCKET, MAX, identity, receipt, stageUpload, fetchStaged, buildR2, buildPair };

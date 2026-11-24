"use strict";
// R2 quarantine is metadata-only: the encrypted backup remains at its original key.
const crypto = require("node:crypto");
const { ListObjectsV2Command, HeadObjectCommand, PutObjectCommand } = require("@aws-sdk/client-s3");
const { safeBackupId } = require("./backupFormat");
const AppError = require("./appError");
const prefix = current => current.prefix + ".qit-trash/";
function marker(current, id) {
  if (!safeBackupId(id)) throw new AppError(400, "errors.validation");
  return prefix(current) + id + ".json";
}
function object(current, id) {
  if (!safeBackupId(id)) throw new AppError(400, "errors.validation");
  return current.prefix + id + ".qit.enc";
}
function scope(current) {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify([current.endpoint, current.region, current.bucket, current.prefix]))
    .digest("hex");
}
function identity(result) {
  if (
    typeof result.ETag !== "string" ||
    !result.ETag ||
    !Number.isSafeInteger(result.ContentLength) ||
    result.ContentLength < 1
  )
    throw new AppError(409, "errors.validation");
  return crypto
    .createHash("sha256")
    .update(JSON.stringify([result.ETag, result.ContentLength]))
    .digest("hex");
}
async function headMarker(s3, current, id, signal) {
  try {
    const row = await s3.send(new HeadObjectCommand({ Bucket: current.bucket, Key: marker(current, id) }), {
      abortSignal: signal
    });
    if (
      !row.ETag ||
      !["active", "quarantined"].includes(row.Metadata?.state) ||
      !/^[a-f0-9]{64}$/.test(row.Metadata?.identity || "") ||
      !/^[a-f0-9-]{36}$/.test(row.Metadata?.deletion || "")
    )
      throw new AppError(503, "errors.storage_unavailable");
    return row;
  } catch (error) {
    if (error.$metadata?.httpStatusCode === 404 || error.name === "NotFound" || error.name === "NoSuchKey") return null;
    throw error;
  }
}
async function entries(s3, current, signal = AbortSignal.timeout(30000)) {
  if (current.provider !== "cloudflare-r2") return [];
  const keys = new Set(),
    seen = new Set();
  let token;
  do {
    const result = await s3.send(
      new ListObjectsV2Command({
        Bucket: current.bucket,
        Prefix: prefix(current),
        ContinuationToken: token,
        MaxKeys: 1000
      }),
      { abortSignal: signal }
    );
    for (const item of result.Contents || []) {
      if (typeof item.Key !== "string" || !item.Key.startsWith(prefix(current)) || !item.Key.endsWith(".json"))
        continue;
      const id = item.Key.slice(prefix(current).length, -5);
      if (safeBackupId(id)) keys.add(id);
    }
    token = result.NextContinuationToken;
    if (keys.size > 1000 || (token && (seen.has(token) || token.length > 4096)))
      throw new AppError(503, "errors.storage_unavailable");
    seen.add(token);
  } while (token);
  const rows = [],
    all = [...keys];
  for (let start = 0; start < all.length; start += 8) {
    const batch = await Promise.all(
      all.slice(start, start + 8).map(async id => {
        const item = await headMarker(s3, current, id, signal);
        if (!item) throw new AppError(503, "errors.storage_unavailable");
        return item.Metadata.state === "quarantined"
          ? { id, deletion: item.Metadata.deletion, deletedAt: item.LastModified, scope: scope(current) }
          : null;
      })
    );
    rows.push(...batch.filter(Boolean));
  }
  return rows.sort((a, b) => b.id.localeCompare(a.id));
}
async function ids(s3, current, signal) {
  return new Set((await entries(s3, current, signal)).map(x => x.id));
}
async function assertActive(s3, current, id) {
  if (
    current.provider === "cloudflare-r2" &&
    (await headMarker(s3, current, id, AbortSignal.timeout(30000)))?.Metadata.state === "quarantined"
  )
    throw new AppError(409, "errors.validation");
}
async function write(s3, current, id, metadata, prior, signal) {
  try {
    await s3.send(
      new PutObjectCommand({
        Bucket: current.bucket,
        Key: marker(current, id),
        Body: JSON.stringify({ id, ...metadata }),
        ContentType: "application/json",
        ...(prior ? { IfMatch: prior.ETag } : { IfNoneMatch: "*" }),
        Metadata: metadata
      }),
      { abortSignal: signal }
    );
  } catch (error) {
    if (error.$metadata?.httpStatusCode === 412) throw new AppError(409, "errors.validation");
    throw error;
  }
}
async function archive(s3, current, id, assert = () => {}) {
  const signal = AbortSignal.timeout(30000),
    prior = await headMarker(s3, current, id, signal);
  if (prior?.Metadata.state === "quarantined") throw new AppError(409, "errors.validation");
  const source = await s3.send(new HeadObjectCommand({ Bucket: current.bucket, Key: object(current, id) }), {
    abortSignal: signal
  });
  const hash = identity(source),
    deletion = crypto.randomUUID();
  assert();
  await write(s3, current, id, { identity: hash, deletion, state: "quarantined" }, prior, signal);
  return { id, deletion, scope: scope(current) };
}
async function recover(s3, current, id, deletion, expectedScope, assert = () => {}) {
  if (scope(current) !== expectedScope || !/^[a-f0-9-]{36}$/.test(deletion || ""))
    throw new AppError(409, "errors.validation");
  const signal = AbortSignal.timeout(30000),
    prior = await headMarker(s3, current, id, signal);
  if (prior?.Metadata.state !== "quarantined" || prior.Metadata.deletion !== deletion)
    throw new AppError(409, "errors.validation");
  const source = await s3.send(new HeadObjectCommand({ Bucket: current.bucket, Key: object(current, id) }), {
    abortSignal: signal
  });
  if (prior.Metadata.identity !== identity(source)) throw new AppError(409, "admin.backup_not_restorable");
  assert();
  await write(s3, current, id, { identity: prior.Metadata.identity, deletion, state: "active" }, prior, signal);
  return { id };
}
module.exports = { entries, ids, assertActive, archive, recover, scope, marker, identity };

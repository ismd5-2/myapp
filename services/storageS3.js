const job = require("./storageJobContext");
const crypto = require("crypto");
const {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
  HeadBucketCommand
} = require("@aws-sdk/client-s3");
const config = require("./config");
const AppError = require("./appError");
const secretCrypto = require("./secretCrypto");
const FIELDS = {
  driver: "storage_driver",
  endpoint: "storage_s3_endpoint",
  region: "storage_s3_region",
  bucket: "storage_s3_bucket",
  prefix: "storage_s3_prefix",
  accessKey: "storage_s3_access_key",
  secretKey: "storage_s3_secret_key"
};
function settings(includeSecrets = false) {
  const raw = {},
    out = {};
  const pointer = config.get("storage_active_target", null);
  for (const [field, key] of Object.entries(FIELDS)) {
    const fallback =
      field === "driver" ? "local" : field === "region" ? "us-east-1" : field === "prefix" ? "media/" : "";
    const secret = ["accessKey", "secretKey"].includes(field);
    raw[field] = String(
      pointer ? pointer[field] || "" : (secret ? globalThis.configs?.[key] : config.get(key, fallback)) || ""
    );
    out[field] = secret
      ? includeSecrets
        ? pointer
          ? secretCrypto.decrypt(raw[field])
          : String(config.get(key, "") || "")
        : ""
      : raw[field];
    if (secret && !includeSecrets) out[field + "Configured"] = !!raw[field];
  }
  out.localGeneration = raw.localGeneration = pointer?.localGeneration || "";
  out.configured = !!(raw.bucket && raw.accessKey && raw.secretKey);
  out.version = crypto
    .createHmac("sha256", process.env.JWT_SECRET || "storage-settings")
    .update(JSON.stringify(raw))
    .digest("hex");
  return out;
}
function validate(s) {
  if (!["local", "s3"].includes(s.driver)) throw new AppError(400, "errors.validation");
  for (const field of Object.keys(FIELDS))
    if (typeof s[field] !== "string" || s[field].length > 1000 || /[\x00-\x1f\x7f]/.test(s[field]))
      throw new AppError(400, "errors.validation");
  if (s.endpoint) {
    let u;
    try {
      u = new URL(s.endpoint);
    } catch {
      throw new AppError(400, "errors.validation");
    }
    if (
      u.username ||
      u.password ||
      u.search ||
      u.hash ||
      u.pathname !== "/" ||
      !(u.protocol === "https:" || (u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)))
    )
      throw new AppError(400, "errors.validation");
  }
  if (s.bucket && !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(s.bucket)) throw new AppError(400, "errors.validation");
  if (
    !/^[a-z0-9-]{1,80}$/i.test(s.region) ||
    !s.prefix ||
    s.prefix.length > 120 ||
    !s.prefix.endsWith("/") ||
    s.prefix.includes("..") ||
    !/^[a-z0-9][a-z0-9/_-]*\/$/i.test(s.prefix)
  )
    throw new AppError(400, "errors.validation");
  if (s.driver === "s3" && !(s.bucket && s.accessKey && s.secretKey)) throw new AppError(400, "storage.not_configured");
  return s;
}
function client(s = settings(true)) {
  validate({ ...s, driver: "s3" });
  return new S3Client({
    region: s.region,
    endpoint: s.endpoint || undefined,
    forcePathStyle: !!s.endpoint,
    maxAttempts: 2,
    requestChecksumCalculation: "WHEN_REQUIRED",
    credentials: { accessKeyId: s.accessKey, secretAccessKey: s.secretKey }
  });
}
function missing(error) {
  return error?.$metadata?.httpStatusCode === 404 || ["NoSuchKey", "NotFound"].includes(error?.name);
}
function conflict(error) {
  return [409, 412].includes(error?.$metadata?.httpStatusCode);
}
async function call(Command, input, s = settings(true)) {
  job.check();
  const c = client(s);
  let result;
  try {
    result = await c.send(new Command({ Bucket: s.bucket, ...input }), {
      abortSignal: job.signal()
        ? AbortSignal.any([AbortSignal.timeout(30000), job.signal()])
        : AbortSignal.timeout(30000)
    });
    job.check();
    return result;
  } catch (error) {
    result?.Body?.destroy?.();
    job.check();
    if (missing(error) || conflict(error) || [304, 416].includes(error?.$metadata?.httpStatusCode)) throw error;
    throw new AppError(503, "errors.storage_unavailable");
  } finally {
    if (result?.Body?.once) {
      result.Body.once("close", () => c.destroy());
      result.Body.once("end", () => c.destroy());
    } else c.destroy();
  }
}
const key = (ns, name, s = settings(true)) => s.prefix + ns + "/" + name;
async function put(ns, name, buffer, overwrite = false, s = settings(true)) {
  try {
    await call(
      PutObjectCommand,
      {
        Key: key(ns, name, s),
        Body: buffer,
        ContentLength: buffer.length,
        Metadata: { sha256: crypto.createHash("sha256").update(buffer).digest("hex") },
        ...(overwrite ? {} : { IfNoneMatch: "*" })
      },
      s
    );
  } catch (error) {
    if (conflict(error)) throw new AppError(409, "storage.conflict");
    throw error;
  }
}
async function head(ns, name, s = settings(true)) {
  try {
    return await call(HeadObjectCommand, { Key: key(ns, name, s) }, s);
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}
async function open(ns, name, options = {}, s = settings(true)) {
  try {
    return await call(
      options.head ? HeadObjectCommand : GetObjectCommand,
      {
        Key: key(ns, name, s),
        ...(options.range ? { Range: options.range } : {}),
        ...(options.etag ? { IfNoneMatch: options.etag } : {})
      },
      s
    );
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}
async function remove(ns, name, s = settings(true), etag = "") {
  const exists = await head(ns, name, s);
  try {
    await call(DeleteObjectCommand, { Key: key(ns, name, s), ...(etag ? { IfMatch: etag } : {}) }, s);
    return !!exists;
  } catch (error) {
    if (conflict(error)) throw new AppError(409, "storage.conflict");
    if (missing(error)) return false;
    throw error;
  }
}
async function scan(prefix = "", limit = 10000, s = settings(true)) {
  const files = [],
    tombstones = [];
  let token;
  let truncated = false;
  do {
    job.check();
    const result = await call(
      ListObjectsV2Command,
      {
        Prefix: s.prefix + prefix,
        MaxKeys: Math.min(1000, limit - files.length - tombstones.length),
        ContinuationToken: token
      },
      s
    );
    for (const object of result.Contents || []) {
      const relative = object.Key?.slice(s.prefix.length);
      if (!relative || relative.startsWith(".") || relative.endsWith("/")) continue;
      if (/^site\/studio\/[^/]+$/.test(relative) && object.Size === 0) {
        const item = await head("site/studio", relative.slice("site/studio/".length), s);
        if (!item || item.ETag !== object.ETag) throw new AppError(409, "storage.source_changed");
        if (studioTombstone(item)) {
          tombstones.push(relative);
          continue;
        }
      }
      files.push({ relative, bytes: object.Size, modifiedAt: object.LastModified, etag: object.ETag });
    }
    token = result.NextContinuationToken;
    if (result.IsTruncated && !token) throw new AppError(503, "errors.storage_unavailable");
    if (token && files.length + tombstones.length >= limit) {
      truncated = true;
      break;
    }
  } while (token);
  return { files, truncated, tombstones };
}
const STUDIO_TRASH = ".studio-trash/";
function studioKey(relative, s) {
  if (
    typeof relative !== "string" ||
    !/^(?:site\/studio\/[a-f0-9-]{36}-[^/\\\x00-\x1f]+|\.studio-trash\/[a-f0-9-]{36}\.(?:json|bin))$/.test(relative)
  )
    throw new AppError(400, "errors.validation");
  return s.prefix + relative;
}
function strongETag(value) {
  return typeof value === "string" && /^"[a-zA-Z0-9-]+"$/.test(value);
}
async function studioHead(relative, s) {
  try {
    return await call(HeadObjectCommand, { Key: studioKey(relative, s) }, s);
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}
async function studioRead(relative, s, etag, maxBytes) {
  if (!strongETag(etag)) throw new AppError(409, "storage.conflict");
  const result = await call(GetObjectCommand, { Key: studioKey(relative, s), IfMatch: etag }, s);
  const chunks = [];
  let bytes = 0;
  const unwatch = job.watch(result.Body);
  try {
    if (result.ETag !== etag || !Number.isSafeInteger(result.ContentLength) || result.ContentLength > maxBytes)
      throw new AppError(409, "storage.source_changed");
    for await (const chunk of result.Body) {
      job.check();
      bytes += chunk.length;
      if (bytes > maxBytes) throw new AppError(413, "errors.payload_too_large");
      chunks.push(chunk);
    }
    if (bytes !== result.ContentLength) throw new AppError(409, "storage.source_changed");
    return Buffer.concat(chunks);
  } finally {
    unwatch();
    result.Body?.destroy?.();
  }
}
async function studioWrite(relative, s, buffer, metadata, etag = null) {
  if (etag !== null && !strongETag(etag)) throw new AppError(409, "storage.conflict");
  try {
    await call(
      PutObjectCommand,
      {
        Key: studioKey(relative, s),
        Body: buffer,
        ContentLength: buffer.length,
        Metadata: metadata,
        ...(etag === null ? { IfNoneMatch: "*" } : { IfMatch: etag })
      },
      s
    );
  } catch (error) {
    if (conflict(error)) throw new AppError(409, "storage.source_changed");
    throw error;
  }
}
async function studioRecords(s) {
  const ids = [],
    seen = new Set();
  let token,
    scanned = 0;
  do {
    const result = await call(
      ListObjectsV2Command,
      { Prefix: s.prefix + STUDIO_TRASH, MaxKeys: 1000, ContinuationToken: token },
      s
    );
    for (const row of result.Contents || []) {
      if (++scanned > 2000) throw new AppError(503, "storage.copy_limit");
      if (!row.Key?.startsWith(s.prefix + STUDIO_TRASH)) throw new AppError(503, "errors.storage_unavailable");
      const relative = row.Key.slice((s.prefix + STUDIO_TRASH).length);
      if (!/^[a-f0-9-]{36}\.(?:json|bin)$/.test(relative)) throw new AppError(409, "storage.conflict");
      if (relative.endsWith(".json")) ids.push(relative.slice(0, -5));
    }
    token = result.NextContinuationToken;
    if (ids.length > 1000 || (result.IsTruncated && !token) || (token && seen.has(token)))
      throw new AppError(503, "storage.copy_limit");
    seen.add(token);
  } while (token);
  return ids;
}
function studioTombstone(head) {
  return head?.ContentLength === 0 && /^[a-f0-9-]{36}$/.test(head.Metadata?.["qit-studio-trash"] || "");
}
async function health(s = settings(true), roundtrip = false) {
  const started = Date.now();
  await call(HeadBucketCommand, {}, s);
  if (roundtrip) {
    const name = crypto.randomUUID(),
      buffer = crypto.randomBytes(32),
      ns = ".health";
    try {
      await put(ns, name, buffer, false, s);
      const item = await open(ns, name, {}, s);
      const actual = await digest(item.Body, buffer.length);
      if (actual !== crypto.createHash("sha256").update(buffer).digest("hex"))
        throw new AppError(503, "errors.storage_unavailable");
    } finally {
      await job.run({}, () => call(DeleteObjectCommand, { Key: key(ns, name, s) }, s));
    }
  }
  return { connected: true, roundtrip, durationMs: Date.now() - started };
}
async function digest(stream, maxBytes = 100 * 1024 * 1024) {
  const hash = crypto.createHash("sha256");
  const unwatch = job.watch(stream);
  let bytes = 0;
  try {
    job.check();
    for await (const chunk of stream) {
      job.check();
      bytes += chunk.length;
      if (bytes > maxBytes) throw new AppError(413, "errors.payload_too_large");
      hash.update(chunk);
    }
    job.check();
    return hash.digest("hex");
  } finally {
    unwatch();
    stream?.destroy?.();
  }
}
function pack(s) {
  return Object.fromEntries(
    [...Object.keys(FIELDS), "localGeneration"].map(field => [
      field,
      ["accessKey", "secretKey"].includes(field) ? secretCrypto.encrypt(s[field]) : s[field] || ""
    ])
  );
}
function unpack(s) {
  return { ...s, accessKey: secretCrypto.decrypt(s.accessKey), secretKey: secretCrypto.decrypt(s.secretKey) };
}
function versionFor(raw) {
  return crypto
    .createHmac("sha256", process.env.JWT_SECRET || "storage-settings")
    .update(JSON.stringify(raw))
    .digest("hex");
}
module.exports = {
  studioHead,
  studioRead,
  studioWrite,
  studioRecords,
  studioTombstone,
  strongETag,
  versionFor,
  pack,
  unpack,
  FIELDS,
  settings,
  validate,
  put,
  head,
  open,
  remove,
  scan,
  health,
  digest
};

const fs = require("fs/promises");
const fsSync = require("fs");
const path = require("path");
const crypto = require("crypto");
const { pipeline } = require("stream/promises");
const {
  S3Client,
  GetObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
  HeadObjectCommand,
  HeadBucketCommand
} = require("@aws-sdk/client-s3");
const config = require("./config");
const operationLock = require("./operationLock");
const library = require("./backupLibrary");
const AppError = require("./appError");
const logger = require("./logger");
const { safeBackupId } = require("./backupFormat");
const r2Trash = require("./backupR2Trash");
const batch = require("./backupTrashBatch");

function boolEnv(name, fallback = false) {
  const value = String(process.env[name] || "")
    .trim()
    .toLowerCase();
  if (!value) return fallback;
  return ["1", "true", "yes", "on"].includes(value);
}

function safeRetention(value) {
  const count = Number(value);
  return Number.isInteger(count) && count >= 1 && count <= 365 ? count : 30;
}

function r2Endpoint(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      url.pathname === "/" &&
      !url.search &&
      !url.hash &&
      /^[a-f0-9]{32}(?:\.(?:eu|fedramp))?\.r2\.cloudflarestorage\.com$/.test(url.hostname)
      ? url.origin
      : null;
  } catch {
    return null;
  }
}

function settings({ secrets = false } = {}) {
  const secretKey = String(config.get("backup_s3_secret_key", process.env.BACKUP_S3_SECRET_KEY || ""));
  const accessKey = String(config.get("backup_s3_access_key", process.env.BACKUP_S3_ACCESS_KEY || ""));
  const rawPrefix = String(config.get("backup_s3_prefix", process.env.BACKUP_S3_PREFIX || "app/"));
  const endpoint = String(config.get("backup_s3_endpoint", process.env.BACKUP_S3_ENDPOINT || ""));
  const r2 = r2Endpoint(endpoint);
  return {
    provider: r2 ? "cloudflare-r2" : "s3",
    enabled: config.get("backup_offsite_enabled", boolEnv("BACKUP_OFFSITE_ENABLED")) === true,
    endpoint: r2 || endpoint,
    region: r2 ? "auto" : String(config.get("backup_s3_region", process.env.BACKUP_S3_REGION || "us-east-1")),
    bucket: String(config.get("backup_s3_bucket", process.env.BACKUP_S3_BUCKET || "")),
    prefix: rawPrefix.replace(/([^/])$/, "$1/"),
    retentionCount: safeRetention(
      config.get("backup_offsite_retention_count", process.env.BACKUP_OFFSITE_RETENTION_COUNT || 30)
    ),
    accessKey: secrets ? accessKey : "",
    secretKey: secrets ? secretKey : "",
    hasCredentials: !!(accessKey && secretKey)
  };
}

async function update(input) {
  const current = settings({ secrets: true });
  const next = { ...current, ...input };
  if (input.provider !== undefined && !["s3", "cloudflare-r2"].includes(input.provider))
    throw new AppError(400, "errors.validation");
  const r2 = r2Endpoint(next.endpoint);
  if ((input.provider === "cloudflare-r2" && !r2) || (input.provider === "s3" && r2))
    throw new AppError(400, "errors.validation");
  if (r2) {
    next.endpoint = r2;
    next.region = "auto";
    if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(next.bucket)) throw new AppError(400, "errors.validation");
  }
  if ((r2 || current.provider === "cloudflare-r2") && next.endpoint !== current.endpoint) {
    // Never send stored credentials to a newly selected endpoint.
    if (!input.accessKey || !input.secretKey) throw new AppError(400, "errors.validation");
  }
  if (!next.secretKey) next.secretKey = current.secretKey;
  if (!next.accessKey) next.accessKey = current.accessKey;
  next.retentionCount = safeRetention(next.retentionCount);

  if (next.endpoint) {
    let url;
    try {
      url = new URL(next.endpoint);
    } catch {
      throw new AppError(400, "errors.validation");
    }
    if (
      url.username ||
      url.password ||
      (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname)))
    )
      throw new AppError(400, "errors.validation");
  }
  if (!/^[A-Za-z0-9._/-]*$/.test(next.prefix) || next.prefix.includes("..") || /[\r\n]/.test(next.bucket + next.region))
    throw new AppError(400, "errors.validation");
  if (next.enabled && (!next.bucket || !next.accessKey || !next.secretKey))
    throw new AppError(400, "errors.validation");

  const mapping = {
    enabled: ["backup_offsite_enabled", "boolean"],
    endpoint: ["backup_s3_endpoint", "string"],
    region: ["backup_s3_region", "string"],
    bucket: ["backup_s3_bucket", "string"],
    prefix: ["backup_s3_prefix", "string"],
    retentionCount: ["backup_offsite_retention_count", "number"],
    accessKey: ["backup_s3_access_key", "string"],
    secretKey: ["backup_s3_secret_key", "string"]
  };
  await config.setMany(
    Object.entries(mapping).map(([name, [key, type]]) => ({
      key,
      value: next[name],
      type,
      description: "Offsite backup " + name
    }))
  );
  return settings();
}

function client(s = settings({ secrets: true })) {
  if (!s.bucket || !s.accessKey || !s.secretKey) throw new AppError(503, "admin.offsite_not_configured");
  return new S3Client({
    region: s.region,
    endpoint: s.endpoint || undefined,
    forcePathStyle: !!s.endpoint,
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    maxAttempts: 4,
    credentials: { accessKeyId: s.accessKey, secretAccessKey: s.secretKey }
  });
}

function key() {
  try {
    return require("./secretKeyring").legacy("backup");
  } catch {
    throw new AppError(503, "admin.backup_encryption_key_invalid");
  }
}

async function encrypt(input, output) {
  const iv = crypto.randomBytes(12);
  const active = require("./secretKeyring").active("backup");
  const cipher = crypto.createCipheriv("aes-256-gcm", active.key, iv);
  const id = Buffer.from(active.id);
  const header =
    active.id === "legacy"
      ? Buffer.concat([Buffer.from("QITB1"), iv])
      : Buffer.concat([Buffer.from("QITB2"), Buffer.from([id.length]), id, iv]);
  if (active.id !== "legacy") cipher.setAAD(Buffer.from("app-backup-v2:" + active.id));
  await fs.writeFile(output, header, { flag: "wx", mode: 0o600 });
  try {
    await pipeline(fsSync.createReadStream(input), cipher, fsSync.createWriteStream(output, { flags: "a" }));
    await fs.appendFile(output, cipher.getAuthTag());
  } catch (error) {
    await fs.rm(output, { force: true });
    throw error;
  }
}

async function decrypt(input, output) {
  const handle = await fs.open(input, "r");
  let created = false,
    out;
  try {
    const size = (await handle.stat()).size;
    if (size < 33) throw new Error("Invalid encrypted backup");
    const prefix = Buffer.alloc(6);
    const tag = Buffer.alloc(16);
    await handle.read(prefix, 0, 6, 0);
    await handle.read(tag, 0, 16, size - 16);
    const format = prefix.subarray(0, 5).toString();
    let headerSize = 17,
      iv,
      secret = key(),
      aad;
    if (format === "QITB1") {
      iv = Buffer.alloc(12);
      await handle.read(iv, 0, 12, 5);
    } else if (format === "QITB2") {
      const length = prefix[5];
      if (!length || length > 40) throw new Error("Invalid encrypted backup");
      headerSize = 18 + length;
      const header = Buffer.alloc(length + 12);
      if ((await handle.read(header, 0, header.length, 6)).bytesRead !== header.length)
        throw new Error("Invalid encrypted backup");
      const id = header.subarray(0, length).toString();
      if (!require("./secretKeyring").validId(id)) throw new Error("Invalid encrypted backup");
      iv = header.subarray(length);
      secret = require("./secretKeyring").key(id, "backup");
      aad = Buffer.from("app-backup-v2:" + id);
    } else throw new Error("Invalid encrypted backup");
    if (size < headerSize + 16) throw new Error("Invalid encrypted backup");
    const decipher = crypto.createDecipheriv("aes-256-gcm", secret, iv);
    if (aad) decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    out = await fs.open(output, "wx", 0o600);
    created = true;
    await pipeline(
      fsSync.createReadStream(input, { start: headerSize, end: size - 17 }),
      decipher,
      fsSync.createWriteStream(output, { fd: out.fd, autoClose: false })
    );
  } catch (error) {
    if (created) await fs.rm(output, { force: true });
    throw error;
  } finally {
    await out?.close();
    await handle.close();
  }
}

async function listWithClient(s3, current = settings()) {
  const quarantined = await r2Trash.ids(s3, current);
  const items = [];
  let token;
  const seen = new Set();
  do {
    const result = await s3.send(
      new ListObjectsV2Command({
        Bucket: current.bucket,
        Prefix: current.prefix,
        ContinuationToken: token
      }),
      { abortSignal: AbortSignal.timeout(30000) }
    );
    for (const item of result.Contents || []) {
      if (!item.Key?.startsWith(current.prefix) || !item.Key.endsWith(".qit.enc")) continue;
      const id = item.Key.slice(current.prefix.length, -8);
      if (safeBackupId(id) && !quarantined.has(id) && (current.provider !== "cloudflare-r2" || item.Size > 0))
        items.push({
          id,
          bytes: item.Size,
          at: item.LastModified,
          ...(item.ETag && { etag: item.ETag }),
          ...(current.provider === "cloudflare-r2" ? { trashScope: r2Trash.scope(current) } : {})
        });
    }
    token = result.NextContinuationToken;
    if (
      (result.IsTruncated && !token) ||
      (token && (typeof token !== "string" || seen.has(token) || token.length > 4096))
    )
      throw new AppError(503, "errors.storage_unavailable");
    seen.add(token);
  } while (token);
  return items.sort((a, b) => new Date(b.at) - new Date(a.at));
}

async function list() {
  const s3 = client();
  try {
    return await listWithClient(s3);
  } finally {
    s3.destroy();
  }
}

async function verifiedObject(s3, current, proof, signal = AbortSignal.timeout(30000)) {
  if (!safeBackupId(proof?.id) || proof.remoteEvidence?.scope !== r2Trash.scope(current)) return false;
  await r2Trash.assertActive(s3, current, proof.id, signal);
  const head = await s3.send(
    new HeadObjectCommand({ Bucket: current.bucket, Key: current.prefix + proof.id + ".qit.enc" }),
    { abortSignal: signal }
  );
  const row = { id: proof.id, etag: head.ETag, bytes: head.ContentLength, at: head.LastModified };
  return require("./recoveryEvidence").matchesObject(row, proof, settings());
}

// The dashboard needs a single object and its quarantine marker. Never load
// the entire remote inventory just to display a past verification.
async function currentVerification(proof = config.get("backup_offsite_last_verification", null)) {
  const current = settings({ secrets: true });
  if (
    !current.enabled ||
    !current.hasCredentials ||
    !current.bucket ||
    !safeBackupId(proof?.id) ||
    proof.remoteEvidence?.scope !== r2Trash.scope(current)
  )
    return null;
  const s3 = client(current);
  const signal = AbortSignal.timeout(4000);
  try {
    return (await verifiedObject(s3, current, proof, signal)) ? { id: proof.id, checkedAt: proof.checkedAt } : null;
  } finally {
    s3.destroy();
  }
}

// Inventory uses provider pages; legacy list/retention keeps newest-first scans.
async function page({ limit = 10, cursor, q = "", signal } = {}) {
  const current = settings();
  const query = q.trim();
  if (query && !/^[0-9TZ.-]{1,64}$/.test(query)) return { items: [], nextCursor: null };
  const prefix = current.prefix + query;
  const scope = crypto
    .createHash("sha256")
    .update(JSON.stringify([current.endpoint, current.region, current.bucket, prefix]))
    .digest("hex");
  let token;
  if (cursor !== undefined) {
    try {
      const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
      if (parsed.scope !== scope || typeof parsed.token !== "string" || !parsed.token || parsed.token.length > 4096)
        throw new Error("Invalid cursor");
      token = parsed.token;
    } catch {
      throw new AppError(400, "errors.validation");
    }
  }
  const s3 = client();
  const readSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000);
  try {
    const proof = config.get("backup_offsite_last_verification", null);
    const items = [];
    const seen = new Set([token]);
    let next;
    do {
      const result = await s3.send(
        new ListObjectsV2Command({
          Bucket: current.bucket,
          Prefix: prefix,
          MaxKeys: limit,
          ...(current.provider === "cloudflare-r2" && { Delimiter: "/" }),
          ContinuationToken: token
        }),
        { abortSignal: readSignal }
      );
      const quarantined = await r2Trash.hidden(s3, current, result.Contents || [], readSignal);
      for (const item of result.Contents || []) {
        if (!item.Key?.startsWith(prefix) || !item.Key.endsWith(".qit.enc")) continue;
        const id = item.Key.slice(current.prefix.length, -8);
        if (safeBackupId(id) && !quarantined.has(id) && (current.provider !== "cloudflare-r2" || item.Size > 0))
          items.push({
            id,
            bytes: item.Size,
            at: item.LastModified,
            ...(id === proof?.id &&
            require("./recoveryEvidence").matchesObject(
              { id, at: item.LastModified, bytes: item.Size, etag: item.ETag },
              proof,
              current
            )
              ? { verifiedAt: proof.checkedAt }
              : {}),
            ...(current.provider === "cloudflare-r2" ? { trashScope: r2Trash.scope(current) } : {})
          });
      }
      next = result.NextContinuationToken;
      if ((result.IsTruncated && !next) || (next && (seen.has(next) || typeof next !== "string" || next.length > 4096)))
        throw new Error("Invalid remote continuation token");
      if (next) seen.add(next);
      token = next;
    } while (!items.length && next);
    return {
      items,
      nextCursor: next ? Buffer.from(JSON.stringify({ scope, token: next })).toString("base64url") : null
    };
  } finally {
    s3.destroy();
  }
}

async function removeUnlocked(id, s3 = null, current = settings({ secrets: true }), ifMatch = null) {
  if (!safeBackupId(id)) throw new AppError(400, "errors.validation");
  const own = !s3;
  const remote = s3 || client(current);
  try {
    await r2Trash.assertActive(remote, current, id);
    await remote.send(
      new DeleteObjectCommand({
        Bucket: current.bucket,
        Key: current.prefix + id + ".qit.enc",
        ...(ifMatch ? { IfMatch: ifMatch } : {})
      }),
      {
        abortSignal: AbortSignal.timeout(30000)
      }
    );
    return true;
  } finally {
    if (own) remote.destroy();
  }
}

async function activeIdentity(id, scope) {
  const current = settings({ secrets: true });
  if (r2Trash.scope(current) !== scope) throw new AppError(409, "errors.validation");
  const s3 = client(current);
  try {
    return await r2Trash.headIdentity(s3, current, id);
  } finally {
    s3.destroy();
  }
}
async function calendarPlan(rules) {
  const current = settings({ secrets: true });
  requireR2(current);
  const s3 = client(current);
  try {
    return await offsitePlan(
      s3,
      current,
      await listWithClient(s3, current),
      rules.enabled ? 1 : current.retentionCount,
      rules
    );
  } finally {
    s3.destroy();
  }
}
async function offsitePlan(s3, current, items, keep, rules = null) {
  const isR2 = current.provider === "cloudflare-r2";
  if (isR2) rules ??= await library.policy("r2");
  const pins = isR2 ? await library.pins("r2") : new Set();
  const calendar = rules?.enabled ? library.keepSet(items, rules) : new Set();
  const control = require("./backupControl");
  const scope = r2Trash.scope(current);
  const verified = config.get("backup_offsite_last_verification", null);
  const protectedIds = await control.protectedBackupIds();
  const index = items.findIndex(item => item.id === verified?.id);
  let replacement = null,
    proof = null;
  if (
    index >= 0 &&
    require("./recoveryEvidence").matchesObject(items[index], verified, current) &&
    (await verifiedObject(s3, current, verified))
  ) {
    replacement = verified.id;
    proof = verified.remoteEvidence.identity;
  }
  const candidates = [],
    retained = [];
  for (const [i, item] of items.entries()) {
    if (i < keep) continue;
    const reason = pins.has(item.id)
      ? "pinned"
      : calendar.has(item.id)
        ? "calendar"
        : protectedIds.has(item.id)
          ? "recoveryJob"
          : item.id === verified?.id
            ? "verified"
            : !replacement ||
                i <= index ||
                item.id >= replacement ||
                !item.etag ||
                !Number.isSafeInteger(item.bytes) ||
                item.bytes < 1
              ? "verification"
              : null;
    if (reason) retained.push({ id: item.id, reason });
    else candidates.push({ ...item, identity: r2Trash.identity({ ETag: item.etag, ContentLength: item.bytes }) });
  }
  return { candidates, retained, replacement, proof, scope, calendar: !!rules?.enabled };
}

async function pruneUnlocked(
  keep = settings().retentionCount,
  current = settings({ secrets: true }),
  assertLease = () => {},
  approve = null
) {
  const safeKeep = safeRetention(keep);
  const s3 = client(current);
  try {
    const items = await listWithClient(s3, current);
    const rules = current.provider === "cloudflare-r2" ? await library.policy("r2") : null;
    const plan = await offsitePlan(s3, current, items, rules?.enabled && !approve ? 1 : safeKeep, rules);
    if (approve) {
      const preview = await approve(plan);
      if (preview) return preview;
    }
    const removed = [];
    for (const item of plan.candidates.slice(
      0,
      approve || rules?.enabled ? require("./backupRetentionPlan").batch : undefined
    )) {
      assertLease();
      const verified = config.get("backup_offsite_last_verification", null);
      if (
        verified?.id !== plan.replacement ||
        verified.success !== true ||
        verified.remoteEvidence?.identity !== plan.proof ||
        verified.remoteEvidence.scope !== plan.scope ||
        plan.scope !== r2Trash.scope(settings()) ||
        (await require("./backupControl").protectedBackup(item.id)) ||
        (await r2Trash.headIdentity(s3, current, item.id)) !== item.identity ||
        !(await verifiedObject(s3, current, verified))
      )
        throw new AppError(409, "recovery_center.prune_changed");
      assertLease();
      if (rules?.enabled) {
        if (Number(process.env.CLUSTER_EXPECTED_NODES || 1) !== 1)
          throw new AppError(409, "admin.backup_single_node_required");
        await require("./audit").record(
          null,
          {
            action: "backup.r2_calendar_archive",
            resource: "backup",
            target: item.id,
            metadata: { replacement: plan.replacement }
          },
          { strict: true }
        );
        await r2Trash.archive(s3, current, item.id, assertLease, item.identity);
      } else await removeUnlocked(item.id, s3, current, item.etag);
      removed.push(item.id);
    }
    if (removed.length) logger.info("backup.offsite_pruned", { count: removed.length, keep: safeKeep });
    return { keep: safeKeep, removed, retained: plan.retained, replacement: plan.replacement };
  } finally {
    s3.destroy();
  }
}

async function uploadUnlocked(id, { task, assertLease = () => {}, expectedScope = null } = {}) {
  if (!safeBackupId(id)) throw new AppError(400, "errors.validation");
  const backup = require("./backup");
  const archive = await backup.archiveUnlocked(id, {
    assert: () => {
      assertLease();
      task?.assertLease();
    }
  });
  if (!archive) throw new AppError(404, "admin.backup_not_found");
  const output = archive.path + "." + crypto.randomUUID() + ".enc";
  let destination, s3;
  try {
    destination = settings({ secrets: true });
    if (
      expectedScope !== null &&
      (destination.provider !== "cloudflare-r2" || r2Trash.scope(destination) !== expectedScope)
    )
      throw new AppError(409, "recovery_center.prune_changed");
    s3 = client(destination);
    await r2Trash.assertActive(s3, destination, id);
    await task?.update({ stage: "backup_encrypting" });
    await encrypt(archive.path, output);
    await archive.cleanup();
    let last = -1;
    await require("./backupMultipart").uploadFile(
      s3,
      output,
      {
        Bucket: destination.bucket,
        Key: destination.prefix + id + ".qit.enc",
        ContentType: "application/octet-stream",
        Metadata: { format: "qitb1", backupid: id }
      },
      {
        signal: task?.signal,
        assertLease: () => {
          assertLease();
          task?.assertLease();
        },
        progress: async (sent, total) => {
          const percent = Math.floor((sent / total) * 100);
          if (percent > last) {
            last = percent;
            await task?.update({ completed: sent, total, unit: "bytes", stage: "backup_uploading" });
          }
        }
      }
    );
    await task?.update({ stage: "finalizing" });
    assertLease();
    task?.assertLease();
    if (JSON.stringify(destination) === JSON.stringify(settings({ secrets: true })))
      await config.setMany([
        { key: "backup_offsite_last_success", value: new Date().toISOString(), type: "string" },
        {
          key: "backup_offsite_last_copy",
          value: { id, scope: r2Trash.scope(destination), at: new Date().toISOString() },
          type: "object"
        }
      ]);
    require("./realtime").emitLocalPermission("backups.read", "backup:changed", {});
  } finally {
    try {
      s3?.destroy();
    } finally {
      await Promise.all([fs.rm(output, { force: true }), archive.cleanup()]);
    }
  }

  const retention = await (
    JSON.stringify(destination) === JSON.stringify(settings({ secrets: true }))
      ? pruneUnlocked(destination.retentionCount, destination, () => {
          assertLease();
          task?.assertLease();
          if (JSON.stringify(destination) !== JSON.stringify(settings({ secrets: true })))
            throw new Error("offsite_destination_changed");
        })
      : Promise.resolve({ keep: destination.retentionCount, removed: [] })
  ).catch(error => {
    logger.warn("backup.offsite_prune_failed", { error: error.message });
    return { keep: settings().retentionCount, removed: [] };
  });
  return { id, encrypted: true, uploadedAt: new Date(), retention };
}

const upload = (id, task, expectedScope = null) =>
  operationLock.run("offsite", lease => uploadUnlocked(id, { task, assertLease: lease.assert, expectedScope }));

async function withOffsiteArchive(id, work, { requireR2Provider = false } = {}) {
  if (!safeBackupId(id)) throw new AppError(400, "errors.validation");
  const backup = require("./backup");
  const destination = settings({ secrets: true });
  if (requireR2Provider) requireR2(destination);
  await fs.mkdir(backup.BACKUP_ROOT, { recursive: true });
  const s3 = client(destination);
  let stage;
  try {
    stage = await fs.mkdtemp(path.join(backup.BACKUP_ROOT, ".offsite-"));
    const encrypted = path.join(stage, "download.enc");
    const archive = path.join(stage, "archive.tar.gz");
    await r2Trash.assertActive(s3, destination, id);
    const result = await s3.send(
      new GetObjectCommand({ Bucket: destination.bucket, Key: destination.prefix + id + ".qit.enc" }),
      {
        abortSignal: AbortSignal.timeout(10 * 60000)
      }
    );
    if (requireR2Provider) {
      const policy = require("./backupUploadPolicy");
      const reserved = await require("./backupTransfer").reservedBytes();
      const free = await policy.available(backup.BACKUP_ROOT);
      const limit = Math.floor((free - reserved) / 2);
      if (!Number.isSafeInteger(result.ContentLength) || result.ContentLength < 1 || result.ContentLength > limit) {
        result.Body?.destroy();
        throw new AppError(409, "admin.backup_capacity");
      }
      await pipeline(
        result.Body,
        new (require("node:stream").Transform)({
          transform(chunk, _encoding, done) {
            this.bytes = (this.bytes || 0) + chunk.length;
            if (this.bytes > result.ContentLength) done(new Error("offsite_download_size_changed"));
            else done(null, chunk);
          }
        }),
        fsSync.createWriteStream(encrypted, { flags: "wx" })
      );
      if ((await fs.stat(encrypted)).size !== result.ContentLength) throw new Error("offsite_download_size_changed");
    } else await pipeline(result.Body, fsSync.createWriteStream(encrypted, { flags: "wx" }));
    await decrypt(encrypted, archive);
    const remoteEvidence =
      destination.provider === "cloudflare-r2" || (result.ETag && Number.isSafeInteger(result.ContentLength))
        ? { scope: r2Trash.scope(destination), identity: r2Trash.identity(result) }
        : null;
    return await work(archive, stage, remoteEvidence);
  } finally {
    s3.destroy();
    if (stage) await fs.rm(stage, { recursive: true, force: true });
  }
}

async function downloaded(id, work) {
  const backup = require("./backup");
  return withOffsiteArchive(id, async (archive, stage, remoteEvidence) => {
    const entries = (await backup.command("tar", ["-tzf", archive])).split("\n").filter(Boolean);
    if (entries.some(name => name.split("/")[0] !== id || name.split("/").includes("..")))
      throw new Error("Unsafe backup archive");
    const listing = (await backup.command("tar", ["-tvzf", archive])).split("\n").filter(Boolean);
    if (listing.some(line => !["-", "d"].includes(line[0]))) throw new Error("Unsafe backup archive type");

    const extraction = path.join(stage, "extracted");
    await fs.mkdir(extraction);
    await backup.command("tar", ["-xzf", archive, "-C", extraction, "--no-same-owner", "--no-same-permissions"]);
    const directory = path.join(extraction, id);

    async function check(dir) {
      for (const name of await fs.readdir(dir)) {
        const file = path.join(dir, name);
        const stat = await fs.lstat(file);
        if (stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile()))
          throw new Error("Unsafe backup archive entry");
        if (stat.isDirectory()) await check(file);
      }
    }
    await check(directory);
    const validation = await backup.inspectDirectory(directory, id);
    if (!validation.restorable) throw new Error("Invalid imported backup");
    return work(directory, validation, remoteEvidence);
  });
}

async function importBackup(id) {
  return operationLock.run("offsite", async () =>
    downloaded(id, async directory => {
      const backup = require("./backup");
      if ((await backup.inspect(id)).exists) throw new AppError(409, "errors.validation");
      const target = path.join(backup.BACKUP_ROOT, id);
      await fs.cp(directory, target, { recursive: true, errorOnExist: true, force: false });
      const validation = await backup.inspect(id);
      if (!validation.restorable) {
        await fs.rm(target, { recursive: true, force: true });
        throw new Error("Invalid imported backup");
      }
      return validation;
    })
  );
}

async function verify(id, { assertLease } = {}) {
  return operationLock.run("offsite-verify", lease =>
    downloaded(id, (directory, validation, remoteEvidence) =>
      require("./backupVerification").perform(id, { directory, source: "offsite", remoteEvidence, assertLease }, lease)
    )
  );
}

const prune = keep => operationLock.run("offsite-prune", lease => pruneUnlocked(keep, undefined, lease.assert));
const remove = id =>
  operationLock.run("offsite-delete", () => {
    const current = settings({ secrets: true });
    if (current.provider === "cloudflare-r2") throw new AppError(409, "errors.validation");
    return removeUnlocked(id, null, current);
  });

function requireR2(current) {
  if (current.provider !== "cloudflare-r2") throw new AppError(409, "errors.validation");
}
async function trashList(req, query = {}) {
  const p = require("./adminPermissions");
  if (!p.can(req.user, "backups.read") || !p.can(req.user, "trash.read")) throw new AppError(403, "errors.forbidden");
  const current = settings({ secrets: true });
  requireR2(current);
  const s3 = client(current);
  try {
    const limit = require("./validation").integer(query.limit, { min: 1, max: 100, fallback: 10 });
    return await r2Trash.page(s3, current, limit, query.cursor);
  } finally {
    s3.destroy();
  }
}
async function trashChange(req, id, restore = false) {
  const p = require("./adminPermissions");
  if (!p.can(req.user, restore ? "backups.restore" : "backups.delete") || !p.can(req.user, "trash.write"))
    throw new AppError(403, "errors.forbidden");
  if (!safeBackupId(id)) throw new AppError(400, "errors.validation");
  const run = () =>
    operationLock.run("offsite-trash", async lease => {
      await config.load();
      const current = settings({ secrets: true });
      requireR2(current);
      const s3 = client(current);
      const assert = () => {
        lease.assert();
        if (JSON.stringify(current) !== JSON.stringify(settings({ secrets: true })))
          throw new AppError(409, "errors.validation");
      };
      try {
        let result;
        if (restore) {
          await require("./audit").record(
            req,
            {
              action: "backup.r2_trash_restore_requested",
              resource: "backup",
              target: id
            },
            { strict: true }
          );
          result = await r2Trash.recover(s3, current, id, req.body?.deletion, req.body?.scope, assert);
        } else {
          if (req.body?.scope !== r2Trash.scope(current)) throw new AppError(409, "errors.validation");
          const items = await listWithClient(s3, current);
          const verified = config.get("backup_offsite_last_verification", null);
          if (!items.some(x => x.id === id)) throw new AppError(404, "admin.backup_not_found");
          if ((await library.pins("r2")).has(id) || items[0]?.id === id || (verified?.success && verified.id === id))
            throw new AppError(409, "admin.backup_busy");
          if (await require("./backupControl").protectedBackup(id)) throw new AppError(409, "admin.backup_busy");
          await require("./audit").record(
            req,
            {
              action: "backup.r2_trash_archive_requested",
              resource: "backup",
              target: id
            },
            { strict: true }
          );
          result = await r2Trash.archive(s3, current, id, assert);
        }
        await require("./audit").record(req, {
          action: restore ? "backup.r2_trash_restore" : "backup.r2_trash_archive",
          resource: "backup",
          target: id
        });
        return result;
      } finally {
        s3.destroy();
      }
    });
  return require("./systemTasks").observe(
    {
      kind: restore ? "backup.r2.recover" : "backup.r2.trash",
      title: restore ? "Recover R2 backup from trash" : "Move R2 backup to trash",
      actor: req.user._id
    },
    run
  );
}
function authorizeTrashPurge(req) {
  const p = require("./adminPermissions");
  if (!p.can(req.user, "backups.delete") || !p.can(req.user, "trash.write"))
    throw new AppError(403, "errors.forbidden");
}
async function trashPurge(req, id) {
  authorizeTrashPurge(req);
  if (!safeBackupId(id) || req.body?.confirm !== "PURGE " + id + " " + req.body?.deletion)
    throw new AppError(400, "errors.validation");
  return require("./systemTasks").observe(
    { kind: "backup.r2.purge", title: "Purge R2 backup", actor: req.user._id },
    () => trashPurgeInternal(req, { id, deletion: req.body.deletion, scope: req.body.scope })
  );
}
async function trashPurgeBatch(req) {
  authorizeTrashPurge(req);
  const { items, confirm } = req.body || {};
  batch.validate(items, item => item?.id);
  const rows = items.map(item => {
    if (
      typeof item?.id !== "string" ||
      !safeBackupId(item.id) ||
      typeof item.deletion !== "string" ||
      !/^[a-f0-9-]{36}$/.test(item.deletion) ||
      typeof item.scope !== "string" ||
      !/^[a-f0-9]{64}$/.test(item.scope) ||
      item.scope !== items[0].scope
    )
      throw new AppError(400, "errors.validation");
    return { id: item.id, deletion: item.deletion, scope: item.scope };
  });
  if (confirm !== "PURGE " + rows.map(row => row.id + " " + row.deletion).join(" "))
    throw new AppError(400, "errors.validation");
  return batch.submit(
    req,
    { total: rows.length, kind: "backup.r2.purge", title: "Purge selected R2 backups", actor: req.user._id },
    (report, fence) => trashPurgeInternal(req, rows, null, report, fence)
  );
}
async function trashPurgeInternal(req, target, automatic = null, report, fence) {
  return operationLock.run("offsite-trash-purge", async lease => {
    await config.load();
    const current = settings({ secrets: true });
    requireR2(current);
    const s3 = client(current);
    const assert = () => {
      lease.assert();
      fence?.();
      automatic?.assert();
      if (automatic) require("./backupTrashRetention").assertEligible("r2", automatic.row, r2Trash.scope(current));
      if (JSON.stringify(current) !== JSON.stringify(settings({ secrets: true })))
        throw new AppError(409, "errors.validation");
    };
    try {
      const verified = config.get("backup_offsite_last_verification", null);
      const protectedIds = await require("./backupControl").protectedBackupIds();
      for (const id of await library.pins("r2")) protectedIds.add(id);
      // HEAD the verified object and its marker directly, without listing
      // every object and every quarantine marker for each selected backup.
      let verification;
      async function purgeOne(input) {
        const { id } = input;
        const result = await r2Trash.purge(
          s3,
          current,
          id,
          input.deletion,
          input.scope,
          async row => {
            if (automatic) {
              require("./backupTrashRetention").assertEligible("r2", row, r2Trash.scope(current));
              assert();
            }
            if (protectedIds.has(id)) throw new AppError(409, "admin.backup_busy");
            if (!verified || verified.id <= id) throw new AppError(409, "admin.backup_not_restorable");
            verification ??= verifiedObject(s3, current, verified);
            if (!(await verification)) throw new AppError(409, "admin.backup_not_restorable");
            assert();
            await require("./audit").record(
              req,
              {
                action: "backup.r2_trash_purge_requested",
                resource: "backup",
                target: id,
                metadata: {
                  deletion: input.deletion,
                  scope: input.scope,
                  verifiedAlternative: verified.id,
                  automatic: !!automatic
                }
              },
              { strict: true }
            );
          },
          assert
        );
        await require("./audit").record(req, {
          action: "backup.r2_trash_purge",
          resource: "backup",
          target: id,
          metadata: { automatic: !!automatic }
        });
        return result;
      }
      return await (Array.isArray(target) ? batch.run(target, purgeOne, assert, report) : purgeOne(target));
    } finally {
      s3.destroy();
    }
  });
}
// Chargeable encrypted bytes include quarantine. Only the daily sampler
// walks the entire bucket. Ordinary dashboard reads use its last snapshot.
async function storageTotals() {
  const current = settings({ secrets: true });
  requireR2(current);
  const s3 = client(current);
  const signal = AbortSignal.timeout(120000);
  try {
    const sizes = new Map(),
      seen = new Set();
    let token;
    do {
      const result = await s3.send(
        new ListObjectsV2Command({
          Bucket: current.bucket,
          Prefix: current.prefix,
          Delimiter: "/",
          MaxKeys: 1000,
          ContinuationToken: token
        }),
        { abortSignal: signal }
      );
      for (const { Key, Size } of result.Contents || []) {
        if (!Key?.startsWith(current.prefix) || !Key.endsWith(".qit.enc") || !Size) continue;
        const id = Key.slice(current.prefix.length, -8);
        if (safeBackupId(id)) sizes.set(id, Size);
      }
      token = r2Trash.continuation(result, seen);
    } while (token);
    const rows = await r2Trash.entries(s3, current, signal);
    return {
      scope: r2Trash.scope(current),
      count: sizes.size,
      bytes: [...sizes.values()].reduce((a, b) => a + b, 0),
      trash: rows.length,
      trashBytes: rows.reduce((sum, x) => sum + (sizes.get(x.id) || 0), 0)
    };
  } finally {
    s3.destroy();
  }
}
async function retentionRows() {
  const current = settings({ secrets: true });
  requireR2(current);
  const s3 = client(current);
  try {
    return { scope: r2Trash.scope(current), rows: await r2Trash.entries(s3, current) };
  } finally {
    s3.destroy();
  }
}
const retentionPurge = (row, assert) => trashPurgeInternal(null, row, { row, assert });
async function test() {
  const s3 = client();
  try {
    const current = settings();
    const command =
      current.provider === "cloudflare-r2"
        ? new ListObjectsV2Command({ Bucket: current.bucket, Prefix: current.prefix, MaxKeys: 1 })
        : new HeadBucketCommand({ Bucket: current.bucket });
    await s3.send(command, { abortSignal: AbortSignal.timeout(15000) });
    return { connected: true };
  } finally {
    s3.destroy();
  }
}

module.exports = {
  settings,
  activeIdentity,
  calendarPlan,
  trashList,
  trashChange,
  trashPurge,
  trashPurgeBatch,
  storageTotals,
  retentionRows,
  retentionPurge,
  update,
  upload,
  uploadUnlocked,
  list,
  currentVerification,
  page,
  importBackup,
  withOffsiteArchive,
  verify,
  prune,
  pruneUnlocked,
  remove,
  test,
  encrypt,
  decrypt
};

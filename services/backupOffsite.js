const fs = require("fs/promises");
const fsSync = require("fs");
const path = require("path");
const crypto = require("crypto");
const { pipeline } = require("stream/promises");
const {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  HeadBucketCommand
} = require("@aws-sdk/client-s3");
const config = require("./config");
const operationLock = require("./operationLock");
const AppError = require("./appError");
const { safeBackupId } = require("./backupFormat");
function settings({ secrets = false } = {}) {
  const secretKey = String(config.get("backup_s3_secret_key", process.env.BACKUP_S3_SECRET_KEY || ""));
  const accessKey = String(config.get("backup_s3_access_key", process.env.BACKUP_S3_ACCESS_KEY || ""));
  return {
    enabled: config.get("backup_offsite_enabled", false) === true,
    endpoint: String(config.get("backup_s3_endpoint", process.env.BACKUP_S3_ENDPOINT || "")),
    region: String(config.get("backup_s3_region", process.env.BACKUP_S3_REGION || "us-east-1")),
    bucket: String(config.get("backup_s3_bucket", process.env.BACKUP_S3_BUCKET || "")),
    prefix: String(config.get("backup_s3_prefix", "app/")).replace(/([^/])$/, "$1/"),
    accessKey: secrets ? accessKey : "",
    secretKey: secrets ? secretKey : "",
    hasCredentials: !!(accessKey && secretKey)
  };
}
async function update(input) {
  const next = { ...settings({ secrets: true }), ...input };
  if (!next.secretKey) next.secretKey = settings({ secrets: true }).secretKey;
  if (!next.accessKey) next.accessKey = settings({ secrets: true }).accessKey;
  if (next.endpoint) {
    const url = new URL(next.endpoint);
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
    enabled: "backup_offsite_enabled",
    endpoint: "backup_s3_endpoint",
    region: "backup_s3_region",
    bucket: "backup_s3_bucket",
    prefix: "backup_s3_prefix",
    accessKey: "backup_s3_access_key",
    secretKey: "backup_s3_secret_key"
  };
  await config.setMany(
    Object.entries(mapping).map(([name, key]) => ({
      key,
      value: next[name],
      type: name === "enabled" ? "boolean" : "string",
      description: "Offsite backup " + name
    }))
  );
  return settings();
}
function client() {
  const s = settings({ secrets: true });
  if (!s.bucket || !s.accessKey || !s.secretKey) throw new AppError(503, "admin.offsite_not_configured");
  return new S3Client({
    region: s.region,
    endpoint: s.endpoint || undefined,
    forcePathStyle: !!s.endpoint,
    requestChecksumCalculation: "WHEN_REQUIRED",
    credentials: { accessKeyId: s.accessKey, secretAccessKey: s.secretKey }
  });
}
function key() {
  const raw = process.env.BACKUP_ENCRYPTION_KEY || process.env.TOTP_ENCRYPTION_KEY;
  if (!/^[a-f0-9]{64}$/i.test(raw || "")) throw new AppError(503, "admin.backup_encryption_key_invalid");
  return Buffer.from(raw, "hex");
}
async function encrypt(input, output) {
  const iv = crypto.randomBytes(12),
    cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
  await fs.writeFile(output, Buffer.concat([Buffer.from("QITB1"), iv]), { flag: "wx" });
  await pipeline(fsSync.createReadStream(input), cipher, fsSync.createWriteStream(output, { flags: "a" }));
  await fs.appendFile(output, cipher.getAuthTag());
}
async function decrypt(input, output) {
  const handle = await fs.open(input, "r");
  try {
    const size = (await handle.stat()).size;
    if (size < 33) throw new Error("Invalid encrypted backup");
    const header = Buffer.alloc(17),
      tag = Buffer.alloc(16);
    await handle.read(header, 0, 17, 0);
    await handle.read(tag, 0, 16, size - 16);
    if (header.subarray(0, 5).toString() !== "QITB1") throw new Error("Invalid encrypted backup");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key(), header.subarray(5));
    decipher.setAuthTag(tag);
    await pipeline(
      fsSync.createReadStream(input, { start: 17, end: size - 17 }),
      decipher,
      fsSync.createWriteStream(output, { flags: "wx" })
    );
  } catch (error) {
    await fs.rm(output, { force: true });
    throw error;
  } finally {
    await handle.close();
  }
}
const objectKey = id => settings().prefix + id + ".qit.enc";
async function uploadUnlocked(id) {
  if (!safeBackupId(id)) throw new AppError(400, "errors.validation");
  const backup = require("./backup"),
    archive = await backup.archiveUnlocked(id);
  if (!archive) throw new AppError(404, "admin.backup_not_found");
  const output = archive.path + "." + crypto.randomUUID() + ".enc";
  const s3 = client();
  try {
    await encrypt(archive.path, output);
    await s3.send(
      new PutObjectCommand({
        Bucket: settings().bucket,
        Key: objectKey(id),
        Body: fsSync.createReadStream(output),
        ContentLength: (await fs.stat(output)).size,
        ContentType: "application/octet-stream"
      }),
      { abortSignal: AbortSignal.timeout(10 * 60000) }
    );
    await config.set("backup_offsite_last_success", new Date().toISOString(), "string");
    return { id, encrypted: true, uploadedAt: new Date() };
  } finally {
    s3.destroy();
    await fs.rm(output, { force: true });
  }
}
const upload = id => operationLock.run("offsite", () => uploadUnlocked(id));
async function list() {
  const s3 = client(),
    items = [];
  try {
    let token;
    do {
      const result = await s3.send(
        new ListObjectsV2Command({ Bucket: settings().bucket, Prefix: settings().prefix, ContinuationToken: token }),
        { abortSignal: AbortSignal.timeout(30000) }
      );
      for (const item of result.Contents || []) {
        const id = item.Key?.slice(settings().prefix.length).replace(/\.qit\.enc$/, "");
        if (safeBackupId(id)) items.push({ id, bytes: item.Size, at: item.LastModified });
      }
      token = result.NextContinuationToken;
    } while (token);
    return items.sort((a, b) => new Date(b.at) - new Date(a.at));
  } finally {
    s3.destroy();
  }
}
async function importBackup(id) {
  if (!safeBackupId(id)) throw new AppError(400, "errors.validation");
  return operationLock.run("offsite", async () => {
    const backup = require("./backup");
    await fs.mkdir(backup.BACKUP_ROOT, { recursive: true });
    const stage = await fs.mkdtemp(path.join(backup.BACKUP_ROOT, ".offsite-")),
      s3 = client();
    const encrypted = path.join(stage, "download.enc"),
      archive = path.join(stage, "archive.tar.gz");
    try {
      const result = await s3.send(new GetObjectCommand({ Bucket: settings().bucket, Key: objectKey(id) }), {
        abortSignal: AbortSignal.timeout(10 * 60000)
      });
      await pipeline(result.Body, fsSync.createWriteStream(encrypted, { flags: "wx" }));
      await decrypt(encrypted, archive);
      const entries = (await backup.command("tar", ["-tzf", archive])).split("\n").filter(Boolean);
      if (entries.some(name => name.split("/")[0] !== id || name.split("/").includes("..")))
        throw new Error("Unsafe backup archive");
      const listing = (await backup.command("tar", ["-tvzf", archive])).split("\n").filter(Boolean);
      if (listing.some(line => !["-", "d"].includes(line[0]))) throw new Error("Unsafe backup archive type");
      if ((await backup.inspect(id)).exists) throw new AppError(409, "errors.validation");
      const extraction = path.join(stage, "extracted");
      await fs.mkdir(extraction);
      await backup.command("tar", ["-xzf", archive, "-C", extraction, "--no-same-owner", "--no-same-permissions"]);
      async function check(dir) {
        for (const name of await fs.readdir(dir)) {
          const file = path.join(dir, name),
            stat = await fs.lstat(file);
          if (stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile()))
            throw new Error("Unsafe backup archive entry");
          if (stat.isDirectory()) await check(file);
        }
      }
      await check(extraction);
      await fs.rename(path.join(extraction, id), path.join(backup.BACKUP_ROOT, id));
      const validation = await backup.inspect(id);
      if (!validation.restorable) {
        await fs.rm(path.join(backup.BACKUP_ROOT, id), { recursive: true, force: true });
        throw new Error("Invalid imported backup");
      }
      return validation;
    } finally {
      s3.destroy();
      await fs.rm(stage, { recursive: true, force: true });
    }
  });
}
async function test() {
  const s3 = client();
  try {
    await s3.send(new HeadBucketCommand({ Bucket: settings().bucket }), { abortSignal: AbortSignal.timeout(15000) });
    return { connected: true };
  } finally {
    s3.destroy();
  }
}
module.exports = { settings, update, upload, uploadUnlocked, list, importBackup, test, encrypt, decrypt };

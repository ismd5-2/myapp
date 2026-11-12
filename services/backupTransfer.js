/** Resumable private uploads and a bounded tar reader: uploaded code is never executed. */
const fs = require("node:fs/promises");
const sync = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const zlib = require("node:zlib");
const { pipeline } = require("node:stream/promises");
const backup = require("./backup");
const control = require("./backupControl");
const lock = require("./operationLock");
const AppError = require("./appError");
const { safeBackupId } = require("./backupFormat");
const CHUNK = 512 * 1024;
const MAX = 4 * 1024 ** 3;
const EXPANDED = 16 * 1024 ** 3;
const TTL = 86400000;
const uploadRoot = () => path.join(control.root(), "uploads");
const invalid = () => new AppError(400, "errors.validation");
function uploadPath(id) {
  if (!/^[a-f0-9]{32}$/.test(id || "")) throw invalid();
  return path.join(uploadRoot(), id);
}
async function metadata(id, actor) {
  const directory = uploadPath(id);
  const item = JSON.parse(
    await fs.readFile(path.join(directory, "upload.json"), "utf8").catch(error => {
      if (error.code === "ENOENT") throw new AppError(404, "admin.backup_upload_expired");
      throw error;
    })
  );
  if (item.actor !== String(actor)) throw new AppError(403, "errors.forbidden");
  if (Date.now() - new Date(item.createdAt).getTime() > TTL) throw new AppError(410, "admin.backup_upload_expired");
  return { directory, item };
}
async function create({ bytes, sha256, scheme = "sha256" }, actor) {
  if (!["sha256", "chain-v1"].includes(scheme)) throw invalid();
  if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > MAX || !/^[a-f0-9]{64}$/.test(sha256 || "")) throw invalid();
  await fs.mkdir(uploadRoot(), { recursive: true, mode: 0o700 });
  return lock.run(
    "upload-init",
    async () => {
      const active = [];
      for (const id of await fs.readdir(uploadRoot())) {
        if (!/^[a-f0-9]{32}$/.test(id)) continue;
        const directory = uploadPath(id);
        const item = JSON.parse(await fs.readFile(path.join(directory, "upload.json"), "utf8").catch(() => "{}"));
        if (Date.now() - new Date(item.createdAt || 0).getTime() > TTL)
          await fs.rm(directory, { recursive: true, force: true });
        else active.push(item);
      }
      if (active.length >= 4) throw new AppError(409, "admin.backup_busy");
      const stat = await fs.statfs(backup.BACKUP_ROOT);
      const reserved = active.reduce((n, item) => n + item.bytes, 0);
      if (Number(stat.bavail) * Number(stat.bsize) < bytes + reserved + 512 * 1024 ** 2)
        throw new AppError(409, "admin.backup_capacity");
      const id = crypto.randomBytes(16).toString("hex");
      const directory = uploadPath(id);
      await fs.mkdir(directory, { mode: 0o700 });
      const item = { id, bytes, sha256, scheme, actor: String(actor), createdAt: new Date().toISOString() };
      await fs.writeFile(path.join(directory, "payload"), "", { flag: "wx", mode: 0o600 });
      await control.atomic(path.join(directory, "upload.json"), item);
      return { id, bytes, offset: 0, chunkBytes: CHUNK };
    },
    { key: "backup-upload-init" }
  );
}
async function status(id, actor) {
  const { directory, item } = await metadata(id, actor);
  return {
    id,
    bytes: item.bytes,
    sha256: item.sha256,
    offset: (await fs.stat(path.join(directory, "payload"))).size,
    chunkBytes: CHUNK
  };
}
async function append(id, actor, { offset, data }) {
  if (
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    typeof data !== "string" ||
    data.length > Math.ceil(CHUNK / 3) * 4 ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(data)
  )
    throw invalid();
  const chunk = Buffer.from(data, "base64");
  if (!chunk.length || chunk.length > CHUNK || chunk.toString("base64") !== data) throw invalid();
  return lock.run(
    "upload-chunk",
    async () => {
      const { directory, item } = await metadata(id, actor);
      const file = path.join(directory, "payload");
      const size = (await fs.stat(file)).size;
      if (offset + chunk.length > item.bytes) throw invalid();
      if (offset < size && offset + chunk.length <= size) {
        const handle = await fs.open(file, "r");
        try {
          const previous = Buffer.alloc(chunk.length);
          await handle.read(previous, 0, previous.length, offset);
          if (!previous.equals(chunk)) throw invalid();
        } finally {
          await handle.close();
        }
      } else {
        if (size !== offset) throw new AppError(409, "admin.backup_upload_offset");
        await fs.appendFile(file, chunk);
      }
      return status(id, actor);
    },
    { key: "backup-upload-" + id }
  );
}
function number(field) {
  const raw = field.toString("ascii").replace(/\0.*$/, "").trim();
  if (!/^[0-7]*$/.test(raw)) throw invalid();
  const value = parseInt(raw || "0", 8);
  if (!Number.isSafeInteger(value) || value < 0) throw invalid();
  return value;
}
function text(field) {
  return field.toString("utf8").replace(/\0.*$/, "");
}
async function extract(
  file,
  directory,
  { maxBytes = EXPANDED, maxEntries = 100000, kind = "bundle", runtimePaths = [] } = {}
) {
  let pending = Buffer.alloc(0),
    remaining = 0,
    padding = 0,
    output = null;
  let total = 0,
    entries = 0,
    root = "",
    longName = "",
    longParts = [],
    longBytes = 0,
    type = "";
  let ended = false;
  const seen = new Set();
  const gzip = zlib.createGunzip();
  const input = sync.createReadStream(file);
  const pumping = pipeline(input, gzip).catch(error => {
    gzip.destroy(error);
  });
  try {
    for await (const chunk of gzip) {
      total += chunk.length;
      if (total > maxBytes) throw new Error("backup_expansion_limit");
      pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
      while (pending.length) {
        if (remaining) {
          const length = Math.min(remaining, pending.length);
          const slice = pending.subarray(0, length);
          if (type === "L") {
            longParts.push(Buffer.from(slice));
            longBytes += length;
          } else if (output) await output.writeFile(slice);
          remaining -= length;
          pending = pending.subarray(length);
          if (!remaining) {
            if (output) {
              await output.close();
              output = null;
            }
            if (type === "L") {
              longName = text(Buffer.concat(longParts, longBytes));
              longParts = [];
              longBytes = 0;
            }
          }
          continue;
        }
        if (padding) {
          const length = Math.min(padding, pending.length);
          padding -= length;
          pending = pending.subarray(length);
          continue;
        }
        if (pending.length < 512) break;
        const header = pending.subarray(0, 512);
        pending = pending.subarray(512);
        if (header.every(value => value === 0)) {
          ended = true;
          continue;
        }
        if (ended) throw new Error("backup_trailing_archive");
        const expected = number(header.subarray(148, 156));
        const sum = [...header].reduce((n, v, i) => n + (i >= 148 && i < 156 ? 32 : v), 0);
        if (expected !== sum) throw new Error("backup_tar_header");
        const size = number(header.subarray(124, 136));
        type = String.fromCharCode(header[156] || 48);
        remaining = size;
        padding = (512 - (size % 512)) % 512;
        if (++entries > maxEntries) throw new Error("backup_entry_limit");
        if (type === "L") {
          if (size > 4096 || longName) throw invalid();
          continue;
        }
        let name =
          longName || [text(header.subarray(345, 500)), text(header.subarray(0, 100))].filter(Boolean).join("/");
        longName = "";
        name = name.replace(/\/$/, "");
        if (kind !== "bundle") name = name.replace(/^\.\//, "");
        if (kind !== "bundle" && name === "." && type === "5") continue;
        const parts = name.split("/");
        if (
          !name ||
          name.includes("\\") ||
          /[\x00-\x1f\x7f]/.test(name) ||
          parts.some(part => !part || part === "." || part === "..") ||
          (kind === "bundle" && (!safeBackupId(parts[0]) || (root && root !== parts[0])))
        )
          throw new Error("backup_unsafe_path");
        if (kind !== "bundle") {
          const blocked = name
            .split("/")
            .some(
              part =>
                ["node_modules", ".git", ".control"].includes(part) ||
                (kind === "source" && part === "backups") ||
                (part.startsWith(".env") && part !== ".env.example")
            );
          if (
            blocked ||
            (kind === "runtime" &&
              !runtimePaths.some(
                base => name === base || name.startsWith(base + "/") || (type === "5" && base.startsWith(name + "/"))
              ))
          )
            throw invalid();
          if (!["0", "5"].includes(type) || (type === "5" && size)) throw new Error("backup_unsafe_type");
          if (seen.has(name)) throw new Error("backup_duplicate_path");
          seen.add(name);
          root = "nested";
          continue;
        }
        root = parts[0];
        const relative = parts.slice(1).join("/");
        if (!["0", "5"].includes(type) || (type === "5" && size)) throw new Error("backup_unsafe_type");
        if (type === "5") {
          if (relative && relative !== "mongodb") throw invalid();
          await fs.mkdir(path.join(directory, name), { recursive: true, mode: 0o700 });
        } else {
          if (
            ![
              "backup.json",
              "recovery.json",
              "signature.json",
              "source.tar.gz",
              "files.tar.gz",
              "mongodb/manifest.json"
            ].includes(relative) &&
            !/^mongodb\/[A-Za-z0-9_.-]{1,120}\.ndjson$/.test(relative)
          )
            throw invalid();
          if (/\.json$/.test(relative) && size > 4 * 1024 ** 2) throw invalid();
          if (seen.has(name)) throw new Error("backup_duplicate_path");
          seen.add(name);
          await fs.mkdir(path.dirname(path.join(directory, name)), { recursive: true, mode: 0o700 });
          output = await fs.open(path.join(directory, name), "wx", 0o600);
          if (!remaining) {
            await output.close();
            output = null;
          }
        }
      }
    }
    if (remaining || padding || pending.some(value => value !== 0) || !ended || !root || longName)
      throw new Error("backup_truncated_archive");
    return root;
  } finally {
    input.destroy();
    gzip.destroy();
    await pumping;
    if (output) await output.close();
  }
}
async function transferDigest(file, scheme) {
  if (scheme !== "chain-v1") return backup.checksumFile(file);
  const handle = await fs.open(file, "r");
  let digest = Buffer.alloc(32),
    offset = 0;
  try {
    while (true) {
      const chunk = Buffer.alloc(CHUNK);
      const { bytesRead } = await handle.read(chunk, 0, CHUNK, offset);
      if (!bytesRead) break;
      digest = crypto.createHash("sha256").update(digest).update(chunk.subarray(0, bytesRead)).digest();
      offset += bytesRead;
    }
    return digest.toString("hex");
  } finally {
    await handle.close();
  }
}
async function finish(id, actor) {
  return lock
    .run("upload-import", async () => {
      const { directory, item } = await metadata(id, actor);
      const file = path.join(directory, "payload");
      if ((await fs.stat(file)).size !== item.bytes || (await transferDigest(file, item.scheme)) !== item.sha256)
        throw new Error("backup_upload_checksum");
      const stat = await fs.statfs(backup.BACKUP_ROOT);
      const available = Number(stat.bavail) * Number(stat.bsize) - 512 * 1024 ** 2;
      if (available <= 0) throw new Error("backup_capacity");
      const stage = await fs.mkdtemp(path.join(backup.BACKUP_ROOT, ".import-"));
      try {
        const backupId = await extract(file, stage, { maxBytes: Math.min(EXPANDED, available) });
        const source = path.join(stage, backupId);
        const info = await backup.inspectDirectory(source, backupId);
        if (!info.restorable || !info.checksummed) throw new Error("backup_import_invalid");
        if (info.sourceRestorable)
          await extract(path.join(source, "source.tar.gz"), null, {
            kind: "source",
            maxBytes: Math.min(EXPANDED, available)
          });
        if (info.filesRestorable)
          await extract(path.join(source, "files.tar.gz"), null, {
            maxBytes: Math.min(EXPANDED, available),
            kind: "runtime",
            runtimePaths: info.files.paths
          });
        const target = path.join(backup.BACKUP_ROOT, backupId);
        if ((await backup.inspect(backupId)).exists) {
          const files = await fs.readdir(source);
          for (const name of files.filter(name => name !== "mongodb")) {
            if (
              (await backup.checksumFile(path.join(source, name))) !==
              (await backup.checksumFile(path.join(target, name)))
            )
              throw new Error("backup_id_collision");
          }
          if (!(await backup.inspect(backupId)).restorable) throw new Error("backup_id_collision");
          return { id: backupId, duplicate: true, requiresVerification: true };
        }
        await fs.rename(source, target);
        await control.atomic(path.join(control.root(), "imports", backupId + ".json"), {
          actor: String(actor),
          uploadedAt: new Date().toISOString(),
          sha256: await backup.checksumFile(file)
        });
        return { id: backupId, duplicate: false, requiresVerification: true };
      } finally {
        await fs.rm(stage, { recursive: true, force: true });
      }
    })
    .catch(error => {
      if (error instanceof AppError && error.i18nKey !== "errors.validation") throw error;
      throw new AppError(400, "admin.backup_invalid_upload");
    });
}
async function remove(id, actor) {
  return lock.run(
    "upload-delete",
    async () => {
      await metadata(id, actor);
      await fs.rm(uploadPath(id), { recursive: true, force: true });
      return { removed: true };
    },
    { key: "backup-upload-" + id }
  );
}
module.exports = { create, status, append, finish, remove, extract, transferDigest, CHUNK, MAX };

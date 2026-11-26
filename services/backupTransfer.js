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
const uploadPolicy = require("./backupUploadPolicy");
const CHUNK = 512 * 1024;
const MAX = Number.MAX_SAFE_INTEGER;
const EXPANDED = Number.MAX_SAFE_INTEGER;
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
  if (uploadPolicy.expired(item) && !["queued", "running"].includes(item.import?.state))
    throw new AppError(410, "admin.backup_upload_expired");
  return { directory, item };
}
async function create({ bytes, sha256, scheme = "sha256", kind = "bundle" }, actor) {
  if (!["sha256", "chain-v1"].includes(scheme)) throw invalid();
  if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > MAX || !/^[a-f0-9]{64}$/.test(sha256 || "")) throw invalid();
  // Source uploads carry a backup-format gzip tar; bundle uploads carry a full
  // backup archive. Both share the chunked transfer pipeline.
  if (!["bundle", "source"].includes(kind)) throw invalid();
  if (uploadPolicy.policy().maxUploadBytes && bytes > uploadPolicy.policy().maxUploadBytes) throw invalid();
  await fs.mkdir(uploadRoot(), { recursive: true, mode: 0o700 });
  return lock.run(
    "upload-init",
    async () => {
      const active = [];
      for (const id of await fs.readdir(uploadRoot())) {
        if (!/^[a-f0-9]{32}$/.test(id)) continue;
        const directory = uploadPath(id);
        const item = JSON.parse(await fs.readFile(path.join(directory, "upload.json"), "utf8").catch(() => "{}"));
        if (uploadPolicy.expired(item) && !["queued", "running"].includes(item.import?.state))
          await fs.rm(directory, { recursive: true, force: true });
        else if (item.import?.state !== "imported")
          active.push({
            ...item,
            received: (await fs.stat(path.join(directory, "payload")).catch(() => ({ size: 0 }))).size
          });
      }
      if (active.length >= uploadPolicy.policy().maxSessions) throw new AppError(409, "admin.backup_busy");
      const reserved = active.reduce((n, item) => n + Math.max(0, item.bytes - item.received), 0);
      await uploadPolicy.requireSpace(backup.BACKUP_ROOT, bytes + reserved);
      const id = crypto.randomBytes(16).toString("hex");
      const directory = uploadPath(id);
      await fs.mkdir(directory, { mode: 0o700 });
      const item = { id, bytes, sha256, scheme, kind, actor: String(actor), createdAt: new Date().toISOString() };
      item.lastActivityAt = item.createdAt;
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
    offset: item.import?.state === "imported" ? item.bytes : (await fs.stat(path.join(directory, "payload"))).size,
    chunkBytes: CHUNK,
    import: item.import
      ? {
          state: item.import.state,
          queuedAt: item.import.queuedAt,
          updatedAt: item.import.updatedAt,
          result: item.import.result || null,
          errorKey: item.import.errorKey || null
        }
      : null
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
      if (item.import && ["queued", "running", "imported"].includes(item.import.state))
        throw new AppError(409, "admin.backup_busy");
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
        await uploadPolicy.requireSpace(backup.BACKUP_ROOT, chunk.length);
        await fs.appendFile(file, chunk);
      }
      item.lastActivityAt = new Date().toISOString();
      await control.atomic(path.join(directory, "upload.json"), item);
      return status(id, actor);
    },
    { key: "backup-upload-" + id }
  );
}
function number(field) {
  // GNU tar stores large positive entry sizes in base-256, including files
  // produced by our exporter beyond the 11-octal-digit size range.
  if (field[0] & 0x80) {
    if (field[0] & 0x40) throw invalid();
    let value = BigInt(field[0] & 0x7f);
    for (const byte of field.subarray(1)) value = value * 256n + BigInt(byte);
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw invalid();
    return Number(value);
  }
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
  {
    maxBytes = EXPANDED,
    maxEntries = uploadPolicy.policy().maxEntries,
    kind = "bundle",
    runtimePaths = [],
    reserved = async () => 0,
    assert = () => {},
    onEntry = () => {},
    onData = () => {},
    onEnd = () => {},
    onArchiveEnd = () => {}
  } = {}
) {
  let pending = Buffer.alloc(0),
    remaining = 0,
    padding = 0,
    output = null;
  let diskCheckedAt = 0;
  let total = 0,
    entries = 0,
    root = "",
    longName = "",
    longParts = [],
    longBytes = 0,
    type = "";
  let ended = false;
  const seen = new Set();
  const files = new Set(),
    parents = new Set();
  let pathBytes = 0,
    parentBytes = 0;
  const gzip = zlib.createGunzip();
  const input = sync.createReadStream(file);
  const pumping = pipeline(input, gzip).catch(error => {
    gzip.destroy(error);
  });
  try {
    for await (const chunk of gzip) {
      assert();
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
          } else {
            await onData(slice);
          }
          if (output) {
            if (total - diskCheckedAt >= 8 * 1024 * 1024) {
              await uploadPolicy.requireSpace(directory, 8 * 1024 * 1024 + (await reserved()));
              diskCheckedAt = total;
            }
            await output.writeFile(slice);
          }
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
            } else await onEnd();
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
        if (kind !== "bundle" && name === "." && type === "5") {
          if (size) throw new Error("backup_unsafe_type");
          await onEntry({ name: "", type, size });
          continue;
        }
        const parts = name.split("/");
        if (
          !name ||
          Buffer.byteLength(name) > 4096 ||
          parts.length > 128 ||
          name.includes("\\") ||
          /[\x00-\x1f\x7f]/.test(name) ||
          parts.some(part => !part || part === "." || part === "..") ||
          (kind === "bundle" && (!safeBackupId(parts[0]) || (root && root !== parts[0])))
        )
          throw new Error("backup_unsafe_path");
        pathBytes += Buffer.byteLength(name);
        if (pathBytes > 16 * 1024 ** 2) throw new Error("backup_metadata_limit");
        for (let n = 1; n < parts.length; n++) {
          const parent = parts.slice(0, n).join("/");
          if (files.has(parent)) throw new Error("backup_path_collision");
          if (!parents.has(parent)) {
            parentBytes += Buffer.byteLength(parent) + 64;
            if (parentBytes > 16 * 1024 ** 2) throw new Error("backup_metadata_limit");
            parents.add(parent);
          }
        }
        if (type === "0") {
          if (parents.has(name)) throw new Error("backup_path_collision");
          files.add(name);
        } else if (files.has(name)) throw new Error("backup_path_collision");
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
            (kind === "source" &&
              ["public/uploads", "public/custom", "addon-data", "locales/runtime"].some(
                base => name === base || name.startsWith(base + "/")
              )) ||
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
          await onEntry({ name, type, size });
          if (directory) {
            const target = path.join(directory, name);
            if (type === "5") await fs.mkdir(target, { recursive: true, mode: 0o700 });
            else {
              await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
              output = await fs.open(target, "wx", 0o600);
            }
          }
          if (type === "0" && !remaining) {
            if (output) {
              await output.close();
              output = null;
            }
            await onEnd();
          }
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
    await onArchiveEnd({ bytes: total, entries });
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
async function finish(id, actor, { assert: fence = () => {}, onStage = async () => {} } = {}) {
  return (async () => {
    // Source imports capture current data as well as the uploaded archive. Hold
    // a real backup lease once, rather than nesting backup.create() inside the
    // ordinary import lease; the former also closes the HTTP write gate.
    const sourceUpload = (await metadata(id, actor)).item.kind === "source";
    const run = sourceUpload
      ? work => backup.withCreateLease(work, { assert: fence })
      : work => lock.run("upload-import", work);
    return run(async lease => {
      const assert = () => {
        lease.assert();
        if (!sourceUpload) fence();
      };
      assert();
      const { directory, item } = await metadata(id, actor);
      if ((item.kind === "source") !== sourceUpload) throw invalid();
      const file = path.join(directory, "payload");
      if ((await fs.stat(file)).size !== item.bytes || (await transferDigest(file, item.scheme)) !== item.sha256)
        throw new Error("backup_upload_checksum");
      const reserved = () => reservations(id);
      const available = Math.max(0, (await uploadPolicy.available(backup.BACKUP_ROOT)) - (await reserved()));
      const expanded = uploadPolicy.policy().maxExpandedBytes || EXPANDED;
      if (available <= 0) throw new AppError(409, "admin.backup_capacity");
      // A source upload must be a backup-format gzip tar with root metadata.
      // This only prepares a backup of current data; the independent recovery
      // verification, preview and code provenance checks still apply.
      if (sourceUpload) {
        assert();
        const sourceStage = await fs.mkdtemp(path.join(backup.BACKUP_ROOT, ".import-"));
        try {
          await onStage(sourceStage);
          assert();
          // Verify the uploaded archive is a valid, safe source archive.
          // verifyArchive enforces its own expansion budget from policy.
          const source = await backup.verifyArchive(file, { kind: "source", extract: true, assert });
          if (source.applicationVersion !== require("../package.json").version)
            throw new AppError(409, "admin.backup_source_archive_unsupported");
          assert();
          const info = await lease.create({ pruneAfter: false, reason: "source-upload:" + id, sourceArchive: file });
          assert();
          if (!info.id) throw new Error("backup_import_invalid");
          await control.atomic(path.join(control.root(), "imports", info.id + ".json"), {
            actor: String(actor),
            uploadedAt: new Date().toISOString(),
            sha256: item.sha256,
            sourceUpload: true
          });
          return { id: info.id, duplicate: false, requiresVerification: true, sourceUpload: true };
        } finally {
          await fs.rm(sourceStage, { recursive: true, force: true });
        }
      }
      const stage = await fs.mkdtemp(path.join(backup.BACKUP_ROOT, ".import-"));
      try {
        await onStage(stage);
        assert();
        const backupId = await extract(file, stage, { maxBytes: Math.min(expanded, available), reserved, assert });
        assert();
        const source = path.join(stage, backupId);
        const info = await backup.inspectDirectory(source, backupId);
        if (!info.restorable || !info.checksummed) throw new Error("backup_import_invalid");
        if (info.sourceRestorable)
          await extract(path.join(source, "source.tar.gz"), null, {
            kind: "source",
            assert,
            maxBytes: Math.min(expanded, available)
          });
        if (info.filesRestorable)
          await extract(path.join(source, "files.tar.gz"), null, {
            maxBytes: Math.min(expanded, available),
            kind: "runtime",
            assert,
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
          assert();
          await control.atomic(path.join(control.root(), "imports", backupId + ".json"), {
            actor: String(actor),
            uploadedAt: new Date().toISOString(),
            sha256: await backup.checksumFile(file)
          });
          return { id: backupId, duplicate: true, requiresVerification: true };
        }
        assert();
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
    });
  })().catch(error => {
    if (error instanceof AppError && error.i18nKey !== "errors.validation") throw error;
    throw new AppError(400, "admin.backup_invalid_upload");
  });
}
async function remove(id, actor) {
  return lock.run(
    "upload-delete",
    async () => {
      const { item } = await metadata(id, actor);
      if (["queued", "running"].includes(item.import?.state)) throw new AppError(409, "admin.backup_busy");
      await fs.rm(uploadPath(id), { recursive: true, force: true });
      return { removed: true };
    },
    { key: "backup-upload-" + id }
  );
}
module.exports = {
  create,
  status,
  append,
  finish,
  remove,
  extract,
  transferDigest,
  CHUNK,
  MAX,
  policy: uploadPolicy.policy,
  tarNumber: number
};
// Internal worker access keeps the same actor, expiry and per-upload lock checks.
module.exports.journal = async (id, actor, work) =>
  lock.run(
    "upload-journal",
    async () => {
      const entry = await metadata(id, actor);
      const value = await work(entry.item, entry.directory);
      await control.atomic(path.join(entry.directory, "upload.json"), entry.item);
      return value;
    },
    { key: "backup-upload-" + id }
  );
module.exports.pendingImports = async () => {
  const result = [];
  for (const id of await fs.readdir(uploadRoot()).catch(() => [])) {
    if (!/^[a-f0-9]{32}$/.test(id)) continue;
    const item = JSON.parse(await fs.readFile(path.join(uploadPath(id), "upload.json"), "utf8").catch(() => "{}"));
    if (item.id === id && ["queued", "running"].includes(item.import?.state)) result.push({ id, actor: item.actor });
  }
  return result;
};
module.exports.listUploads = async actor => {
  const items = [];
  for (const id of await fs.readdir(uploadRoot()).catch(() => [])) {
    if (!/^[a-f0-9]{32}$/.test(id)) continue;
    try {
      items.push(await status(id, actor));
    } catch (error) {
      if (![403, 404, 410].includes(error.statusCode)) throw error;
    }
  }
  return [
    ...items.filter(item => item.import?.state !== "imported"),
    ...items
      .filter(item => item.import?.state === "imported")
      .sort((a, b) => String(b.import.updatedAt).localeCompare(String(a.import.updatedAt)))
      .slice(0, 20)
  ];
};

async function reservations(except = "") {
  let bytes = 0;
  for (const id of await fs.readdir(uploadRoot()).catch(() => [])) {
    if (id === except || !/^[a-f0-9]{32}$/.test(id)) continue;
    const item = JSON.parse(await fs.readFile(path.join(uploadPath(id), "upload.json"), "utf8").catch(() => "{}"));
    if (uploadPolicy.expired(item) || item.import?.state === "imported") continue;
    const received = (await fs.stat(path.join(uploadPath(id), "payload")).catch(() => ({ size: 0 }))).size;
    bytes += Math.max(0, item.bytes - received);
  }
  return bytes;
}
module.exports.admissionPolicy = async () => {
  const current = uploadPolicy.policy(),
    remaining = await reservations(),
    available = Math.max(0, (await uploadPolicy.available(backup.BACKUP_ROOT)) - remaining);
  return {
    ...current,
    availableBytes: available,
    reservedUploadBytes: remaining,
    effectiveMaxBytes: current.maxUploadBytes ? Math.min(current.maxUploadBytes, available) : available
  };
};
module.exports.reservedBytes = reservations;

module.exports.releasePayload = async (id, actor) =>
  module.exports.journal(id, actor, async (item, directory) => {
    if (item.import?.state === "imported") await fs.rm(path.join(directory, "payload"), { force: true });
  });

const job = require("./storageJobContext");
/** Public media only. Private addon bytes never enter these drivers. */
const fs = require("node:fs/promises");
const { constants, createReadStream } = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const storage = require("./storage");
const s3 = require("./storageS3");
const AppError = require("./appError");
const LIMIT = 100 * 1024 * 1024;
const hash = buffer => crypto.createHash("sha256").update(buffer).digest("hex");
const identity = rows =>
  hash(
    Buffer.from(
      JSON.stringify(
        rows.map(f => ({ url: f.url, bytes: f.bytes, hash: f.hash })).sort((a, b) => a.url.localeCompare(b.url))
      )
    )
  );
function localRoot(settings) {
  const generation = settings.localGeneration || "";
  if (generation && !/^[a-f0-9-]{36}$/.test(generation)) throw new AppError(400, "errors.validation");
  return generation ? path.join(storage.ROOT, ".r7", generation) : storage.ROOT;
}
function filePath(settings, file) {
  return path.join(localRoot(settings), storage.namespace(file.namespace), storage.filename(file.name));
}
async function safeParents(file, root, create = false) {
  job.check();
  const relative = path.relative(root, path.dirname(file));
  if (relative.startsWith("..") || path.isAbsolute(relative)) throw new AppError(400, "errors.validation");
  if (create) await fs.mkdir(root, { recursive: true });
  for (const component of ["", ...relative.split(path.sep).filter(Boolean)]) {
    job.check();
    root = path.join(root, component);
    if (create) await fs.mkdir(root, { recursive: true });
    const stat = await fs.lstat(root);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new AppError(409, "storage.conflict");
  }
}
async function localRows(settings) {
  job.check();
  const rows = [];
  const root = localRoot(settings);
  const walk = async (directory, relative = "") => {
    let entries;
    try {
      entries = await fs.readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (error.code === "ENOENT") return;
      throw error;
    }
    for (const entry of entries) {
      job.check();
      if (entry.name.startsWith(".")) continue; // Retained generations are never public namespace objects.
      if (entry.isSymbolicLink()) throw new AppError(409, "storage.conflict");
      const rel = relative ? relative + "/" + entry.name : entry.name;
      if (entry.isDirectory()) {
        await walk(path.join(directory, entry.name), rel);
        continue;
      }
      if (!entry.isFile()) throw new AppError(409, "storage.conflict");
      const parts = rel.split("/"),
        name = parts.pop();
      if (!parts.length) throw new AppError(400, "storage.copy_invalid");
      const namespace = storage.namespace(parts.join("/"));
      storage.filename(name);
      if (rows.length >= 10000) throw new AppError(413, "storage.copy_limit");
      const stat = await fs.lstat(path.join(directory, entry.name));
      if (stat.size > LIMIT) throw new AppError(413, "errors.payload_too_large");
      rows.push({
        namespace,
        name,
        url: storage.url(namespace, name),
        bytes: stat.size,
        modifiedAt: stat.mtime,
        origin: "local"
      });
    }
  };
  await walk(root);
  return rows;
}
async function read(settings, file) {
  job.check();
  if (settings.driver === "s3" && file.origin !== "local") {
    const object = await s3.open(file.namespace, file.name, {}, settings);
    if (!object) throw new AppError(409, "storage.source_changed");
    const unwatch = job.watch(object.Body);
    const chunks = [];
    let size = 0;
    try {
      for await (const chunk of object.Body) {
        job.check();
        size += chunk.length;
        if (size > LIMIT) throw new AppError(413, "errors.payload_too_large");
        chunks.push(chunk);
      }
      job.check();
      return Buffer.concat(chunks);
    } finally {
      unwatch();
      object.Body.destroy?.();
    }
  }
  const target = filePath(settings, file);
  await safeParents(target, storage.ROOT);
  const handle = await fs.open(target, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > LIMIT) throw new AppError(413, "errors.payload_too_large");
    const buffer = await handle.readFile();
    if (buffer.length > LIMIT) throw new AppError(413, "errors.payload_too_large");
    job.check();
    return buffer;
  } finally {
    await handle.close();
  }
}
async function checksum(settings, file) {
  job.check();
  if (settings.driver === "s3" && file.origin !== "local") {
    const object = await s3.open(file.namespace, file.name, {}, settings);
    if (!object) return null;
    return s3.digest(object.Body, LIMIT);
  }
  const target = filePath(settings, file);
  try {
    await safeParents(target, storage.ROOT);
    const stat = await fs.lstat(target);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > LIMIT) throw new AppError(409, "storage.conflict");
    return s3.digest(createReadStream(target, { flags: constants.O_RDONLY | constants.O_NOFOLLOW }), LIMIT);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}
async function inventory(settings, fallback = true) {
  job.check();
  const local = settings.driver === "s3" && !fallback ? [] : await localRows(settings);
  const rows = new Map(local.map(f => [f.url, f]));
  if (settings.driver === "s3") {
    if (!fallback) rows.clear();
    const remote = await s3.scan("", 10000, settings);
    if (remote.truncated) throw new AppError(413, "storage.copy_limit");
    for (const relative of remote.tombstones || []) {
      const parts = relative.split("/"),
        name = parts.pop();
      rows.delete(storage.url(parts.join("/"), name));
    }
    for (const file of remote.files) {
      const parts = file.relative.split("/"),
        name = parts.pop();
      if (!parts.length) throw new AppError(400, "storage.copy_invalid");
      const namespace = storage.namespace(parts.join("/"));
      storage.filename(name);
      rows.set(storage.url(namespace, name), {
        namespace,
        name,
        url: storage.url(namespace, name),
        bytes: file.bytes,
        modifiedAt: file.modifiedAt,
        etag: file.etag,
        origin: "s3"
      });
    }
  }
  if (rows.size > 10000) throw new AppError(413, "storage.copy_limit");
  const out = [];
  for (const row of rows.values()) {
    job.check();
    row.hash = await checksum(settings, row);
    if (!row.hash) throw new AppError(409, "storage.source_changed");
    out.push(row);
  }
  return out.sort((a, b) => a.url.localeCompare(b.url));
}
async function copy(source, target, file) {
  job.check();
  const buffer = await read(source, file);
  if (buffer.length !== file.bytes || hash(buffer) !== file.hash) throw new AppError(409, "storage.source_changed");
  const prior = await checksum(target, { ...file, origin: target.driver });
  job.check();
  if (prior) {
    if (prior !== file.hash) throw new AppError(409, "storage.conflict");
    return;
  }
  if (target.driver === "s3") await s3.put(file.namespace, file.name, buffer, false, target);
  else {
    const destination = filePath(target, file);
    await safeParents(destination, storage.ROOT, true);
    const temporary = path.join(
      path.dirname(destination),
      "." + path.basename(destination) + "." + crypto.randomUUID() + ".tmp"
    );
    try {
      job.check();
      await fs.writeFile(temporary, buffer, { flag: "wx", mode: 0o644 });
      // Link publishes atomically and refuses replacement; no partial media is ever served.
      job.check();
      await fs.link(temporary, destination);
    } finally {
      await fs.rm(temporary, { force: true });
    }
  }
  if ((await checksum(target, { ...file, origin: target.driver })) !== file.hash)
    throw new AppError(409, "storage.conflict");
}
module.exports = { localRoot, filePath, localRows, read, checksum, inventory, identity, hash, copy };

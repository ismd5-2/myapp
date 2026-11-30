const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const config = require("./config");
const AppError = require("./appError");
const s3 = require("./storageS3");
const lock = require("./operationLock");
const Lock = require("../models/OperationLock");

const ROOT = path.resolve(process.env.STORAGE_ROOT || path.resolve(__dirname, "../public/uploads"));
const MAX_LIST = 1000;

function driver() {
  return s3.settings().driver;
}
function localRoot() {
  const generation = s3.settings().localGeneration || "";
  if (generation && !/^[a-f0-9-]{36}$/.test(generation)) throw new AppError(503, "errors.storage_unavailable");
  return generation ? path.join(ROOT, ".r7", generation) : ROOT;
}
function assertTopology() {
  if (
    driver() === "local" &&
    Number(process.env.CLUSTER_EXPECTED_NODES || 1) > 1 &&
    process.env.STORAGE_SHARED_LOCAL !== "true"
  )
    throw new AppError(503, "storage.shared_local_required");
}

function assertLocal() {
  if (driver() !== "local") throw new AppError(503, "errors.storage_unavailable");
}

async function writeAllowed() {
  assertTopology();
  if (!["local", "s3"].includes(driver())) throw new AppError(503, "errors.storage_unavailable");
}

function namespace(value) {
  const clean = String(value || "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "");
  if (!clean || clean.length > 120 || clean.includes("..") || !/^[a-z0-9][a-z0-9/_-]*$/i.test(clean))
    throw new AppError(400, "errors.validation");
  return clean;
}

function filename(value) {
  const clean = String(value || "").trim();
  if (
    !clean ||
    clean.length > 180 ||
    clean !== path.basename(clean) ||
    clean.startsWith(".") ||
    /[\\/\u0000-\u001f]/.test(clean)
  )
    throw new AppError(400, "errors.validation");
  return clean;
}

function directory(ns) {
  return path.join(localRoot(), ...namespace(ns).split("/"));
}

function filePath(ns, name) {
  const dir = directory(ns);
  const target = path.resolve(dir, filename(name));
  if (!target.startsWith(dir + path.sep)) throw new AppError(400, "errors.validation");
  return target;
}

function url(ns, name) {
  return (
    "/uploads/" + namespace(ns).split("/").map(encodeURIComponent).join("/") + "/" + encodeURIComponent(filename(name))
  );
}

function parseUrl(value) {
  const raw = String(value || "");
  if (!raw.startsWith("/uploads/")) return null;
  const parts = raw
    .slice("/uploads/".length)
    .split("/")
    .map(part => {
      try {
        return decodeURIComponent(part);
      } catch {
        throw new AppError(400, "errors.validation");
      }
    });
  if (parts.length < 2) throw new AppError(400, "errors.validation");
  const name = parts.pop();
  return { namespace: namespace(parts.join("/")), name: filename(name) };
}

function safeStoredName(original, { prefix = "", extension = "" } = {}) {
  const base = String(original || "file")
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}._-]/gu, "_")
    .replace(/^\.+/, "")
    .slice(-120);
  const ext = String(extension || "")
    .replace(/^\./, "")
    .replace(/[^a-z0-9]/gi, "")
    .toLowerCase();
  const stem = base || "file";
  const suffix = ext && !stem.toLowerCase().endsWith("." + ext) ? "." + ext : "";
  return filename(String(prefix || "") + crypto.randomUUID() + "-" + stem + suffix);
}

async function saveUnlocked(ns, buffer, options = {}) {
  await writeAllowed();
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw new AppError(400, "errors.validation");
  const maxBytes = require("./adminEditorPolicy").unlimited()
    ? Infinity
    : Math.max(1, Math.min(100 * 1024 * 1024, Number(options.maxBytes) || 10 * 1024 * 1024));
  if (buffer.length > maxBytes) throw new AppError(413, "errors.payload_too_large");

  const dir = directory(ns);

  const name = options.name
    ? filename(options.name)
    : safeStoredName(options.originalName || options.prefix || "file", {
        prefix: options.prefix || "",
        extension: options.extension || ""
      });
  if (driver() === "s3") {
    await s3.put(namespace(ns), name, buffer, options.overwrite === true);
    return { name, url: url(ns, name), bytes: buffer.length, driver: "s3" };
  }
  await fs.mkdir(dir, { recursive: true });
  const target = filePath(ns, name);
  await fs.writeFile(target, buffer, { flag: options.overwrite === true ? "w" : "wx", mode: 0o644 });
  return { name, url: url(ns, name), bytes: buffer.length, driver: "local" };
}

async function removeUnlocked(value, options = {}) {
  await writeAllowed();
  const parsed =
    typeof value === "string" && value.startsWith("/uploads/")
      ? parseUrl(value)
      : { namespace: namespace(options.namespace), name: filename(value) };
  if (options.namespace && namespace(options.namespace) !== parsed.namespace)
    throw new AppError(400, "errors.validation");

  const remoteExisted = driver() === "s3" ? await s3.remove(parsed.namespace, parsed.name) : false;
  const target = filePath(parsed.namespace, parsed.name);
  let existed = true;
  try {
    await fs.access(target);
  } catch {
    existed = false;
  }
  await fs.rm(target, { force: true });
  return { deleted: existed || remoteExisted, url: url(parsed.namespace, parsed.name) };
}

async function list(ns, options = {}) {
  if (driver() === "s3") {
    const data = await s3.scan(namespace(ns) + "/", Math.max(1, Math.min(MAX_LIST, Number(options.limit) || 100)));
    return data.files
      .filter(item => !item.relative.slice(namespace(ns).length + 1).includes("/"))
      .map(item => ({
        name: filename(item.relative.split("/").pop()),
        url: url(ns, item.relative.split("/").pop()),
        bytes: item.bytes,
        modifiedAt: item.modifiedAt
      }));
  }
  assertLocal();
  const dir = directory(ns);
  const limit = Math.max(1, Math.min(MAX_LIST, Number(options.limit) || 100));
  await fs.mkdir(dir, { recursive: true });
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (!entry.isFile() || files.length >= limit) continue;
    const stat = await fs.stat(path.join(dir, entry.name));
    files.push({
      name: entry.name,
      url: url(ns, entry.name),
      bytes: stat.size,
      modifiedAt: stat.mtime
    });
  }
  return files.sort((a, b) => new Date(b.modifiedAt) - new Date(a.modifiedAt));
}

async function browse(ns, input = {}) {
  assertLocal();
  const table = require("./tablePresentation");
  const limit = require("./validation").integer(input.limit, { min: 1, max: 100, fallback: 50 });
  if (limit === null) throw new AppError(400, "errors.validation");
  const pageOffset = table.offset(input, limit);
  const cursor = input.cursor;
  if (cursor !== undefined && (typeof cursor !== "string" || !/^\d{1,8}$/.test(cursor)))
    throw new AppError(400, "errors.validation");
  const start = pageOffset ?? Number(cursor || 0);
  const match = table.pattern(input.q);
  const dir = directory(ns);
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(error => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const names = entries
    .filter(entry => entry.isFile() && (!match || match.test(entry.name)))
    .map(entry => entry.name)
    .sort();
  const items = (
    await Promise.all(
      names.slice(start, start + limit).map(async name => {
        const stat = await fs.lstat(path.join(dir, name)).catch(error => {
          if (error.code !== "ENOENT") throw error;
        });
        return stat?.isFile() ? { name, url: url(ns, name), bytes: stat.size, modifiedAt: stat.mtime } : null;
      })
    )
  ).filter(Boolean);
  return { items, total: names.length, ...(pageOffset === null ? { hasMore: start + limit < names.length } : {}) };
}

async function walk(dir, relative = "", result = { files: 0, bytes: 0, namespaces: new Map() }) {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return result;
    throw error;
  }

  for (const entry of entries) {
    if (entry.isSymbolicLink() || entry.name.startsWith(".")) continue;
    const nextRelative = relative ? relative + "/" + entry.name : entry.name;
    const target = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walk(target, nextRelative, result);
      continue;
    }
    if (!entry.isFile()) continue;
    const stat = await fs.stat(target);
    result.files += 1;
    result.bytes += stat.size;
    const key = nextRelative.includes("/") ? nextRelative.split("/").slice(0, -1).join("/") : "root";
    const current = result.namespaces.get(key) || { namespace: key, files: 0, bytes: 0 };
    current.files += 1;
    current.bytes += stat.size;
    result.namespaces.set(key, current);
  }
  return result;
}

async function stats() {
  if (driver() === "s3") {
    const data = await s3.scan();
    const namespaces = new Map();
    let bytes = 0;
    for (const item of data.files) {
      const parts = item.relative.split("/");
      parts.pop();
      const ns = parts.join("/");
      if (!ns) continue;
      const row = namespaces.get(ns) || { namespace: ns, files: 0, bytes: 0 };
      row.files++;
      row.bytes += item.bytes;
      bytes += item.bytes;
      namespaces.set(ns, row);
    }
    return {
      driver: "s3",
      files: data.files.length,
      bytes,
      namespaces: [...namespaces.values()].sort((a, b) => b.bytes - a.bytes),
      disk: null,
      truncated: data.truncated,
      localFallback: true
    };
  }
  assertLocal();
  await fs.mkdir(localRoot(), { recursive: true });
  const result = await walk(localRoot());
  let disk = null;
  try {
    const stat = await fs.statfs(localRoot());
    const totalBytes = stat.blocks * stat.bsize;
    const availableBytes = stat.bavail * stat.bsize;
    disk = {
      totalBytes,
      availableBytes,
      usedBytes: totalBytes - availableBytes,
      usedPercent: totalBytes ? Math.round(((totalBytes - availableBytes) / totalBytes) * 1000) / 10 : null
    };
  } catch {}
  return {
    driver: "local",
    root: localRoot(),
    files: result.files,
    bytes: result.bytes,
    namespaces: [...result.namespaces.values()].sort((a, b) => b.bytes - a.bytes),
    disk
  };
}

function imageExtension(buffer, mime) {
  if (mime === "image/jpeg" && buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff)
    return "jpg";
  if (
    mime === "image/png" &&
    buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  )
    return "png";
  if (
    mime === "image/webp" &&
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  )
    return "webp";
  return null;
}

async function mutate(work) {
  const result =
    Lock.db.readyState !== 1
      ? await work()
      : await lock.run(
          "storage-write",
          async () => {
            await config.load();
            await require("./storageLifecycle").assertNoTransition();
            return work();
          },
          { key: "storage" }
        );
  require("./realtime").emitLocalPermission("storage.read", "core:storage", {});
  return result;
}
const save = (...args) => mutate(() => saveUnlocked(...args));
const remove = (...args) => mutate(() => removeUnlocked(...args));

module.exports = {
  ROOT,
  localRoot,
  assertTopology,
  driver,
  namespace,
  filename,
  directory,
  filePath,
  url,
  parseUrl,
  safeStoredName,
  save,
  remove,
  list,
  browse,
  stats,
  imageExtension
};

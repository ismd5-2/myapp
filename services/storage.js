const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const config = require("./config");
const AppError = require("./appError");

const ROOT = path.resolve(process.env.STORAGE_ROOT || path.resolve(__dirname, "../public/uploads"));
const MAX_LIST = 1000;

function driver() {
  return String(config.get("storage_driver", "local") || "local")
    .trim()
    .toLowerCase();
}

function assertLocal() {
  if (driver() !== "local") throw new AppError(503, "errors.storage_unavailable");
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
  assertLocal();
  return path.join(ROOT, ...namespace(ns).split("/"));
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

async function save(ns, buffer, options = {}) {
  assertLocal();
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw new AppError(400, "errors.validation");
  const maxBytes = Math.max(1, Math.min(100 * 1024 * 1024, Number(options.maxBytes) || 10 * 1024 * 1024));
  if (buffer.length > maxBytes) throw new AppError(413, "errors.payload_too_large");

  const dir = directory(ns);
  await fs.mkdir(dir, { recursive: true });

  const name = options.name
    ? filename(options.name)
    : safeStoredName(options.originalName || options.prefix || "file", {
        prefix: options.prefix || "",
        extension: options.extension || ""
      });
  const target = filePath(ns, name);
  await fs.writeFile(target, buffer, { flag: options.overwrite === true ? "w" : "wx", mode: 0o644 });
  return { name, url: url(ns, name), bytes: buffer.length, driver: "local" };
}

async function remove(value, options = {}) {
  assertLocal();
  const parsed =
    typeof value === "string" && value.startsWith("/uploads/")
      ? parseUrl(value)
      : { namespace: namespace(options.namespace), name: filename(value) };
  if (options.namespace && namespace(options.namespace) !== parsed.namespace)
    throw new AppError(400, "errors.validation");

  const target = filePath(parsed.namespace, parsed.name);
  let existed = true;
  try {
    await fs.access(target);
  } catch {
    existed = false;
  }
  await fs.rm(target, { force: true });
  return { deleted: existed, url: url(parsed.namespace, parsed.name) };
}

async function list(ns, options = {}) {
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

async function walk(dir, relative = "", result = { files: 0, bytes: 0, namespaces: new Map() }) {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return result;
    throw error;
  }

  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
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
  assertLocal();
  await fs.mkdir(ROOT, { recursive: true });
  const result = await walk(ROOT);
  let disk = null;
  try {
    const stat = await fs.statfs(ROOT);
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
    root: ROOT,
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

module.exports = {
  ROOT,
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
  stats,
  imageExtension
};

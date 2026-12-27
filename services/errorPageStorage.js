"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const mountPoint = "/app/nginx-error-pages";
const marker = ".error-pages-shared";
const signature = "ep3-shared-error-pages-v1";
const codes = new Set([502, 503, 504]);

function issue(error) {
  if (error.code === "EROFS") return "read_only";
  if (["EPERM", "EACCES"].includes(error.code)) return "permission";
  if (["ENOSPC", "EDQUOT"].includes(error.code)) return "full";
  if (error.code === "ENOENT") return "missing";
  return "unavailable";
}

async function mountMode(folder) {
  // Check the mount itself, not the containing overlay or a directory in the image.
  const table = await fs.readFile("/proc/self/mountinfo", "utf8").catch(() => "");
  for (const line of table.split("\n")) {
    const [, , , , target, options] = line.split(" ", 6);
    if (target === folder) return options.split(",").includes("ro") ? "ro" : "rw";
  }
  return null;
}

async function write(target, text, replace) {
  const temporary = target + "." + randomUUID() + ".tmp";
  const handle = await fs.open(temporary, "wx", 0o600);
  try {
    try {
      await handle.writeFile(text);
      await handle.chmod(0o644);
    } finally {
      await handle.close();
    }
    if (replace) await fs.rename(temporary, target);
    else {
      // Atomic create-if-absent. Another web process or a publish may win the race.
      try {
        await fs.link(temporary, target);
      } catch (error) {
        if (error.code === "EEXIST") return false;
        throw error;
      }
    }
    return true;
  } finally {
    await fs.unlink(temporary).catch(() => {});
  }
}

async function validMarker(file) {
  const fd = await fs.open(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const stat = await fd.stat();
    return stat.isFile() && stat.size <= 128 && (await fd.readFile("utf8")).trim() === signature;
  } finally {
    await fd.close();
  }
}

async function inspect({ initialize = false } = {}) {
  const folder = process.env.ERROR_PAGES_STATIC_DIR || mountPoint;
  if (!path.isAbsolute(folder) || path.basename(folder) !== "nginx-error-pages") return { reason: "path" };
  try {
    const mode = await mountMode(folder);
    if (folder === mountPoint && !mode) return { reason: "unmounted" };
    if ((await fs.realpath(folder)) !== folder || !(await fs.lstat(folder)).isDirectory()) return { reason: "path" };
    if (mode === "ro") return { reason: "read_only" };
    await fs.access(folder, fs.constants.W_OK | fs.constants.X_OK);
    const file = path.join(folder, marker);
    try {
      if (!(await validMarker(file))) return { reason: "marker" };
    } catch (error) {
      if (error.code === "ELOOP") return { reason: "marker" };
      if (error.code !== "ENOENT") throw error;
      // Never self-certify an arbitrary directory or replace an invalid marker.
      if (!initialize || mode !== "rw") return { reason: "marker" };
      await write(file, signature + "\n", false);
      if (!(await validMarker(file))) return { reason: "marker" };
    }
    return { folder };
  } catch (error) {
    return { reason: issue(error) };
  }
}

async function page(code, storage) {
  if (!codes.has(code)) throw new RangeError("unsupported_static_page");
  if (storage.reason) return storage;
  const target = path.join(storage.folder, code + ".html");
  try {
    if (!(await fs.lstat(target)).isFile()) return { reason: "path" };
    return { target, exists: true };
  } catch (error) {
    return error.code === "ENOENT" ? { target, exists: false } : { reason: issue(error) };
  }
}

async function initialize(render) {
  const storage = await inspect({ initialize: true });
  const created = [],
    errors = [];
  if (storage.reason) return { created, errors: [{ reason: storage.reason }] };
  for (const code of codes) {
    try {
      const state = await page(code, storage);
      if (state.reason) errors.push({ code, reason: state.reason });
      else if (!state.exists && (await write(state.target, await render(code), false))) created.push(code);
    } catch (error) {
      errors.push({ code, reason: issue(error) });
    }
  }
  return { created, errors };
}

module.exports = { codes, inspect, page, initialize, publish: (target, text) => write(target, text, true) };

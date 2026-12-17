"use strict";

const fs = require("node:fs/promises");
const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK, O_DIRECTORY } = require("node:fs").constants;
const path = require("node:path");
const crypto = require("node:crypto");
const { preservesCollection } = require("./backupFormat");
const { RUNTIME_DIRS } = require("./backupVersionDiff");

// Compare the same canonical per-directory inventory as backup.verifyArchive.
// A directory handle pins the parent even when files are being renamed. Any
// change during the read, link, unsupported platform or budget overrun is
// inconclusive. Never return a file name or digest to the browser.
async function inventory(root, relative, budget) {
  if (process.platform !== "linux" || !RUNTIME_DIRS.includes(relative)) return null;
  const digest = crypto.createHash("sha256");
  let files = 0,
    bytes = 0;
  const unchanged = (before, after) =>
    before.size === after.size && before.ctimeNs === after.ctimeNs && before.mtimeNs === after.mtimeNs;
  const check = () => {
    if (--budget.entries < 0 || Date.now() > budget.end) throw new Error("preview_budget");
  };
  async function visit(dir, prefix = "", components = []) {
    check();
    const handle = await fs.open(dir, O_RDONLY | O_NOFOLLOW | O_DIRECTORY);
    try {
      const start = await handle.stat({ bigint: true });
      const base = "/proc/self/fd/" + handle.fd;
      if (components.length) await visit(path.join(base, components[0]), "", components.slice(1));
      else {
        const names = [];
        const entries = await fs.opendir(base);
        for await (const entry of entries) {
          check();
          if (!entry.isFile() && !entry.isDirectory()) throw new Error("preview_type");
          names.push(entry);
        }
        for (const entry of names.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
          const name = prefix + entry.name;
          if (name.length > 1024) throw new Error("preview_depth");
          const current = path.join(base, entry.name);
          if (entry.isDirectory()) {
            await visit(current, name + "/");
            continue;
          }
          const file = await fs.open(current, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
          try {
            const before = await file.stat({ bigint: true });
            if (!before.isFile() || before.size > budget.bytes) throw new Error("preview_budget");
            const hash = crypto.createHash("sha256");
            let size = 0;
            for await (const chunk of file.createReadStream({ autoClose: false })) {
              size += chunk.length;
              budget.bytes -= chunk.length;
              if (budget.bytes < 0 || Date.now() > budget.end) throw new Error("preview_budget");
              hash.update(chunk);
            }
            if (BigInt(size) !== before.size || !unchanged(before, await file.stat({ bigint: true })))
              throw new Error("preview_changed");
            files++;
            bytes += size;
            digest.update(JSON.stringify([name, size, hash.digest("hex")]));
          } finally {
            await file.close();
          }
        }
      }
      if (!unchanged(start, await handle.stat({ bigint: true }))) throw new Error("preview_changed");
    } finally {
      await handle.close();
    }
  }
  try {
    await visit(root, "", relative.split("/"));
    return { files, bytes, sha256: digest.digest("hex") };
  } catch {
    return null;
  }
}

async function describe({ info, selected, verified, host, root = path.resolve(__dirname, ".."), now = Date.now() }) {
  const point = Date.parse(info.createdAt);
  const runtime = [];
  if (selected.files) {
    const budget = { entries: 10000, bytes: 128 * 1024 ** 2, end: Date.now() + 4000 };
    for (const dir of RUNTIME_DIRS) {
      if (Array.isArray(info.files?.paths) && !info.files.paths.includes(dir)) continue;
      const expected = verified?.result?.runtimeArchive?.paths?.find(item => item.path === dir);
      const live = expected ? await inventory(root, dir, budget) : null;
      runtime.push({
        path: dir,
        files: expected?.files ?? null,
        bytes: expected?.bytes ?? null,
        currentFiles: live?.files ?? null,
        currentBytes: live?.bytes ?? null,
        state:
          live && /^[a-f0-9]{64}$/.test(expected?.sha256 || "")
            ? live.sha256 === expected.sha256
              ? "same"
              : "different"
            : "unknown"
      });
    }
  }
  const rows =
    info.restorable && Array.isArray(info.collections)
      ? info.collections.filter(item => !preservesCollection(item.name))
      : null;
  return {
    observedAt: new Date(now).toISOString(),
    lossWindowMs: (selected.files || selected.database) && Number.isFinite(point) && point <= now ? now - point : null,
    code: selected.code,
    database: selected.database,
    files: selected.files,
    sessionsRevoked: selected.database || selected.files,
    changes: selected.code ? (host.changes ?? null) : null,
    migrations: host.migrations ?? null,
    backupData:
      selected.database && rows
        ? { collections: rows.length, documents: rows.reduce((n, row) => n + row.documents, 0) }
        : null,
    runtime
  };
}
module.exports = { describe };

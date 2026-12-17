"use strict";

const fs = require("node:fs/promises");
const fsSync = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { pipeline } = require("node:stream/promises");
const yauzl = require("yauzl");
const AppError = require("./appError");

const MAX_ARCHIVE = 512 * 1024 * 1024;
const CHUNK = 4 * 1024 * 1024;
const pending = new Map();
let headLookup,
  headExpires = 0;

function invalid() {
  throw new AppError(503, "code_editor.repository_snapshot_unavailable");
}

async function unzip(file, destination, validatePath) {
  const archive = await new Promise((resolve, reject) =>
    yauzl.open(file, { lazyEntries: true, strictFileNames: true }, (error, zip) =>
      error ? reject(error) : resolve(zip)
    )
  );
  const names = new Set();
  let size = 0;
  await new Promise((resolve, reject) => {
    archive.once("error", reject);
    archive.once("end", resolve);
    archive.on("entry", entry => {
      void (async () => {
        const folder = entry.fileName.endsWith("/");
        const name = validatePath(folder ? entry.fileName.slice(0, -1) : entry.fileName);
        const mode = entry.externalFileAttributes >>> 16;
        if (names.has(name) || (mode & 0o170000) === 0o120000 || names.size >= 50000) invalid();
        names.add(name);
        const target = path.join(destination, name);
        if (folder) {
          await fs.mkdir(target, { recursive: true, mode: 0o700 });
          return;
        }
        size += entry.uncompressedSize;
        if (size > MAX_ARCHIVE) invalid();
        await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
        const stream = await new Promise((yes, no) =>
          archive.openReadStream(entry, (error, readable) => (error ? no(error) : yes(readable)))
        );
        await pipeline(stream, fsSync.createWriteStream(target, { flags: "wx", mode: mode & 0o111 ? 0o700 : 0o600 }));
      })().then(
        () => archive.readEntry(),
        error => {
          archive.close();
          reject(error);
        }
      );
    });
    archive.readEntry();
  });
}

async function fetchSnapshot(cache, target, sha, validatePath, run) {
  await fs.mkdir(cache, { recursive: true, mode: 0o700 });
  const staging = await fs.mkdtemp(path.join(cache, ".incoming-"));
  try {
    const file = path.join(staging, "source.zip");
    const digest = crypto.createHash("sha256");
    const out = await fs.open(file, "wx", 0o600);
    let size, expected;
    try {
      for (let offset = 0; size === undefined || offset < size;) {
        const part = await run("editor-source " + sha + " " + offset);
        if (
          part.sha !== sha ||
          part.offset !== offset ||
          !Number.isSafeInteger(part.size) ||
          part.size < 1 ||
          part.size > MAX_ARCHIVE ||
          !/^[a-f0-9]{64}$/.test(part.digest || "") ||
          (size !== undefined && (part.size !== size || part.digest !== expected)) ||
          typeof part.data !== "string"
        )
          invalid();
        ({ size, digest: expected } = part);
        const bytes = Buffer.from(part.data, "base64");
        if (bytes.toString("base64") !== part.data || bytes.length !== Math.min(CHUNK, size - offset)) invalid();
        await out.writeFile(bytes);
        digest.update(bytes);
        offset += bytes.length;
      }
    } finally {
      await out.close();
    }
    if (digest.digest("hex") !== expected) invalid();
    const source = path.join(staging, "source");
    await fs.mkdir(source, { mode: 0o700 });
    await unzip(file, source, validatePath);
    await fs.rename(source, target).catch(async error => {
      if (!["EEXIST", "ENOTEMPTY"].includes(error.code) || !(await fs.stat(target)).isDirectory()) throw error;
    });
    const versions = (await fs.readdir(cache, { withFileTypes: true }))
      .filter(entry => entry.isDirectory() && /^[a-f0-9]{40}$/.test(entry.name))
      .map(entry => path.join(cache, entry.name));
    const other = await Promise.all(
      versions
        .filter(dir => dir !== target && !pending.has(dir))
        .map(async dir => ({ dir, mtime: (await fs.stat(dir).catch(() => null))?.mtimeMs ?? 0 }))
    );
    other.sort((a, b) => b.mtime - a.mtime);
    for (const { dir } of other.slice(1)) await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    return target;
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
}

async function snapshot(workspace, sha, validatePath, run = require("./systemUpdates").run) {
  if (!/^[a-f0-9]{40}$/.test(sha || "")) invalid();
  const cache = path.join(path.resolve(workspace), ".repository");
  const target = path.join(cache, sha);
  if ((await fs.lstat(target).catch(error => (error.code === "ENOENT" ? null : Promise.reject(error))))?.isDirectory())
    return target;
  if (!pending.has(target)) {
    const job = fetchSnapshot(cache, target, sha, validatePath, run).finally(() => pending.delete(target));
    pending.set(target, job);
  }
  return pending.get(target);
}

// Match the updater's default-enabled switch, but retain local/standalone mode
// when no host connection is configured. An explicitly enabled connection must
// fail closed if its configured host is unavailable.
function connected() {
  const updates = require("./systemUpdates");
  const sha = process.env.SOURCE_EDITOR_BASE_SHA || process.env.RELEASE_SHA || "";
  return (
    updates.hostAgentEnabled() &&
    (process.env.UPDATE_SSH_ENABLED === "true" || !!String(process.env.UPDATE_SSH_FINGERPRINT || "").trim()) &&
    /^[a-f0-9]{40}$/.test(sha)
  );
}

async function main(run = require("./systemUpdates").run, fresh = false) {
  if (fresh || !headLookup || Date.now() >= headExpires) {
    headExpires = Date.now() + 5000;
    headLookup = run("editor-source-head")
      .then(value => {
        if (!/^[a-f0-9]{40}$/.test(value.main || "")) invalid();
        return value.main;
      })
      .catch(error => {
        headExpires = 0;
        throw error;
      });
  }
  return headLookup;
}

module.exports = { snapshot, main, connected };

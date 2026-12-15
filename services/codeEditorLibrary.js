"use strict";
const path = require("node:path");
const fs = require("node:fs/promises");
const crypto = require("node:crypto");
const policy = require("./adminEditorPolicy");
const lifetime = 7 * 86400000;
const valid = id => typeof id === "string" && /^[a-f0-9]{32}$/.test(id);
const storage = dir => path.join(path.dirname(dir), ".workspace", path.basename(dir), "library");
const optional = async request =>
  request.catch(error => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
module.exports = function createLibrary({
  root,
  resolve,
  relative,
  source,
  hash,
  fail,
  atomic,
  lock,
  protect,
  capacity,
  maxEntries,
  maxTotal,
  maxUpload
}) {
  async function area(owner) {
    const scope = hash(JSON.stringify([String(owner), await source(owner, true), policy.unlimited()]));
    return path.join(storage(await root(owner)), scope);
  }
  async function pins(dir) {
    const value = await optional(fs.readFile(path.join(dir, "pins.json"), "utf8"));
    return value ? JSON.parse(value).map(name => relative(name)) : [];
  }
  async function pin(owner, input) {
    return lock(owner, async () => {
      const name = relative(input?.path);
      if (typeof input.pinned !== "boolean") fail("invalid_path");
      const dir = await area(owner);
      const pinned = (await pins(dir)).filter(file => file !== name);
      if (input.pinned) {
        if (!(await fs.lstat(await resolve(owner, name))).isFile()) fail("invalid_path");
        if (pinned.length >= policy.cap(100)) fail("quota", 413);
        pinned.unshift(name);
      }
      await fs.mkdir(dir, { recursive: true, mode: 0o700 });
      await atomic(path.join(dir, "pins.json"), JSON.stringify(pinned));
      return { pinned };
    });
  }
  async function readItem(dir, id) {
    if (!valid(id)) fail("invalid_path");
    const raw = await optional(fs.readFile(path.join(dir, id, "info.json"), "utf8"));
    if (!raw) return null;
    const item = JSON.parse(raw);
    if (
      item.id !== id ||
      !Number.isSafeInteger(item.expiresAt) ||
      !Number.isSafeInteger(item.size) ||
      !/^[a-f0-9]{64}$/.test(item.revision)
    )
      fail("conflict", 409);
    relative(item.path);
    return item;
  }
  async function trash(dir, clean = false) {
    const list = [];
    for (const id of (await optional(fs.readdir(dir))) || []) {
      if (!valid(id)) continue;
      const item = await readItem(dir, id);
      if (item?.expiresAt > Date.now()) list.push(item);
      else if (clean) await fs.rm(path.join(dir, id), { force: true, recursive: true });
    }
    return list.sort((a, b) => b.time - a.time);
  }
  async function library(owner) {
    const dir = await area(owner);
    return { pinned: await pins(dir), trash: await trash(dir), canDelete: process.env.CODE_EDITOR_TRASH !== "off" };
  }
  async function durable(file, bytes, mode) {
    const h = await fs.open(file, "wx", mode);
    try {
      await h.writeFile(bytes);
      await h.sync();
    } finally {
      await h.close();
    }
  }
  // The original remains in place until the bytes and metadata are both durable.
  async function retain(owner, name, bytes, stat) {
    if (process.env.CODE_EDITOR_TRASH === "off") fail("trash_disabled", 409);
    const dir = await area(owner);
    const items = await trash(dir, true);
    if (
      items.reduce((n, f) => n + f.size, bytes.length) > policy.cap(maxTotal) ||
      items.length >= policy.cap(maxEntries)
    )
      fail("quota", 413);
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const id = crypto.randomBytes(16).toString("hex");
    const time = Date.now();
    const item = {
      id,
      path: name,
      size: bytes.length,
      revision: hash(bytes),
      time,
      expiresAt: time + lifetime,
      executable: !!(stat.mode & 0o111)
    };
    const dest = path.join(dir, id);
    await fs.mkdir(dest, { mode: 0o700 });
    try {
      await durable(path.join(dest, "data"), bytes, item.executable ? 0o700 : 0o600);
      await durable(path.join(dest, "info.json"), JSON.stringify(item), 0o600);
      for (const location of [dest, dir]) {
        const h = await fs.open(location, "r");
        try {
          await h.sync();
        } finally {
          await h.close();
        }
      }
      return item;
    } catch (error) {
      await fs.rm(dest, { force: true, recursive: true });
      throw error;
    }
  }
  async function restoreTrash(owner, input) {
    return lock(owner, async () => {
      const dir = await area(owner);
      const item = await readItem(dir, input?.id);
      if (!item || item.expiresAt <= Date.now()) fail("trash_expired", 410);
      const name = relative(input.to ?? item.path);
      const target = await resolve(owner, name);
      const original = path.join(dir, item.id, "data");
      if (item.size > policy.cap(maxUpload)) fail("file_too_large", 413);
      const stat = await fs.lstat(original);
      if (!stat.isFile() || stat.size !== item.size || hash(await fs.readFile(original)) !== item.revision)
        fail("conflict", 409);
      const entries = await capacity(owner, item.size);
      const folders = name.split("/").slice(0, -1);
      const found = new Set(entries.filter(e => e.directory).map(e => e.path));
      const missing = folders.filter((_, i) => !found.has(folders.slice(0, i + 1).join("/"))).length;
      if (entries.length + missing + 1 > policy.cap(maxEntries)) fail("quota", 413);
      await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
      // link(2) exposes the complete file atomically and refuses an existing destination.
      try {
        await fs.link(original, target);
      } catch (error) {
        if (error.code === "EEXIST") fail("exists", 409);
        throw error;
      }
      await fs.rm(path.join(dir, item.id), { force: true, recursive: true });
      return { path: name, revision: item.revision };
    });
  }
  return {
    retain,
    api: { library: protect(library), pin, restoreTrash },
    clear: dir => fs.rm(storage(dir), { recursive: true, force: true })
  };
};

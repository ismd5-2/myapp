"use strict";
const path = require("node:path");
const fs = require("node:fs/promises");
const crypto = require("node:crypto");
const { AsyncLocalStorage } = require("node:async_hooks");
const { validId, optional, privateDir, durable, flush } = require("./codeEditorStorage");
const policy = require("./adminEditorPolicy");
const storage = new AsyncLocalStorage();
const current = () => storage.getStore();
const id = () => current()?.id || "";
const key = owner => String(owner) + ":" + id();
function create({ base, fail, hash, source, batches, entries, resolve }) {
  function folder(owner) {
    if (!/^[a-f0-9]{24}$/i.test(String(owner))) fail("invalid_path");
    return path.join(path.resolve(base), ".branches", String(owner));
  }
  const scope = async (owner, force) =>
    hash(JSON.stringify([String(owner), await source(owner, force), policy.unlimited()]));
  function directory(owner) {
    if (!current()) return path.join(path.resolve(base), String(owner));
    if (String(owner) !== current().owner) fail("branch_missing", 404);
    return path.join(folder(owner), current().id, "files", String(owner));
  }
  async function metadata(owner, branch) {
    if (!validId(branch)) fail("invalid_path");
    const bytes = await optional(fs.readFile(path.join(folder(owner), branch, "branch.json"), "utf8"));
    if (!bytes) return null;
    const item = JSON.parse(bytes);
    if (item.id !== branch || item.owner !== String(owner)) fail("branch_missing", 404);
    return item;
  }
  async function withBranch(owner, branch, action) {
    if (branch === undefined || branch === "") return storage.run(undefined, action);
    const item = await metadata(owner, branch);
    if (!item || item.scope !== (await scope(owner, false))) fail("branch_missing", 404);
    return storage.run(item, action);
  }
  async function listBranches(owner) {
    const selected = await scope(owner, true);
    const items = [];
    for (const branch of (await optional(fs.readdir(folder(owner)))) || []) {
      if (!validId(branch)) continue;
      const item = await metadata(owner, branch);
      if (item?.scope === selected)
        items.push({ id: item.id, name: item.name, created: item.created, baseSha: item.baseSha });
    }
    return { active: id(), items: items.sort((a, b) => b.created - a.created) };
  }
  async function createBranch(owner, input) {
    const name = typeof input?.name === "string" ? input.name.trim() : "";
    if (
      !/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,94}[a-zA-Z0-9_-]$/.test(name) ||
      name === "main" ||
      name.includes("..") ||
      name.includes("//") ||
      name.split("/").some(part => part.startsWith(".") || part.endsWith(".lock"))
    )
      fail("branch_invalid");
    return batches.barrier(owner, true, async dir => {
      const listing = await listBranches(owner);
      if (listing.items.some(row => row.name === name)) fail("exists", 409);
      if (listing.items.length >= policy.cap(10)) fail("quota", 413);
      const binding = await scope(owner, false);
      const branch = crypto.randomBytes(16).toString("hex");
      const parent = folder(owner);
      const pending = path.join(parent, "." + branch + ".tmp");
      const draft = path.join(pending, "files", String(owner));
      const baseline = await optional(fs.readFile(path.join(dir, ".baseline.json"), "utf8"));
      const conflicts = await optional(fs.readFile(path.join(dir, ".sync-conflicts.json"), "utf8"));
      if (conflicts && JSON.parse(conflicts).length) fail("publish_stale", 409);
      const info = {
        id: branch,
        owner: String(owner),
        name,
        scope: binding,
        created: Date.now(),
        baseSha: baseline ? JSON.parse(baseline).sha : null
      };
      await privateDir(draft);
      try {
        for (const item of await entries(owner, "", true)) {
          const target = path.join(draft, item.path);
          if (item.directory) await privateDir(target);
          else {
            await privateDir(path.dirname(target));
            await fs.copyFile(
              await resolve(owner, item.path),
              target,
              fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE
            );
          }
        }
        if (baseline) await durable(path.join(draft, ".baseline.json"), baseline);
        await durable(path.join(pending, "branch.json"), JSON.stringify(info));
        await flush(pending);
        if (binding !== (await scope(owner, true))) fail("release_target_changed", 409);
        await fs.rename(pending, path.join(parent, branch));
        await flush(parent);
        return { id: branch, name };
      } finally {
        await fs.rm(pending, { force: true, recursive: true });
      }
    });
  }
  return { directory, api: { withBranch, listBranches, createBranch } };
}
module.exports = { current, id, key, create };

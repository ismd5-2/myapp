"use strict";
const path = require("node:path");
const fs = require("node:fs/promises");
const crypto = require("node:crypto");
const policy = require("./adminEditorPolicy");
const { workspace, validId, privateDir, optional, durable, flush } = require("./codeEditorStorage");
const lifetime = 30 * 86400000;
const storage = dir => path.join(workspace(dir), "checkpoints");
const enabled = () => process.env.CODE_EDITOR_CHECKPOINTS !== "off";
function summary({ id, name, time, expiresAt, bytes, files }) {
  return { id, name, time, expiresAt, bytes, count: files.length };
}
module.exports = function createCheckpoints({ batches, entries, download, source, relative, hash, fail, maxTotal }) {
  const location = async (owner, dir) =>
    path.join(storage(dir), hash(JSON.stringify([String(owner), await source(owner, true), policy.unlimited()])));
  async function read(dir, id) {
    if (!validId(id)) fail("invalid_path");
    const raw = await optional(fs.readFile(path.join(dir, id, "manifest.json"), "utf8"));
    if (!raw) fail("checkpoint_expired", 410);
    const data = JSON.parse(raw);
    if (data.id !== id || !Number.isSafeInteger(data.expiresAt) || !Array.isArray(data.files)) fail("conflict", 409);
    return data;
  }
  async function list(dir, clean = false) {
    const items = [];
    let total = 0;
    for (const id of (await optional(fs.readdir(dir))) || []) {
      if (clean && /^\.[\da-f]{32}\.tmp$/.test(id)) {
        await fs.rm(path.join(dir, id), { force: true, recursive: true });
        continue;
      }
      if (!validId(id)) continue;
      const record = await read(dir, id);
      if (record.expiresAt <= Date.now()) {
        if (clean) await fs.rm(path.join(dir, id), { force: true, recursive: true });
        continue;
      }
      items.push(summary(record));
      total += record.bytes;
    }
    items.sort((a, b) => b.time - a.time);
    return { items, total, canCreate: enabled() };
  }
  function checkpoints(owner) {
    return batches.barrier(owner, false, async dir => list(await location(owner, dir)));
  }
  function saveCheckpoint(owner, input) {
    return batches.barrier(owner, true, async dir => {
      if (!enabled()) fail("checkpoint_disabled", 409);
      const name = typeof input?.name === "string" ? input.name.trim() : "";
      if (!name || name.length > 100 || /[\x00-\x1f]/.test(name) || !name.isWellFormed()) fail("checkpoint_invalid");
      const area = await location(owner, dir);
      await privateDir(area);
      const retained = await list(area, true);
      if (retained.items.length >= policy.cap(30)) fail("quota", 413);
      const all = (await entries(owner, "", true)).filter(file => !file.directory);
      if (!all.length) fail("empty");
      const size = all.reduce((n, file) => n + file.size, 0);
      const stat = await fs.statfs(area);
      if (size + retained.total > policy.cap(2 * maxTotal) || size > stat.bsize * stat.bavail) fail("quota", 413);
      const id = crypto.randomBytes(16).toString("hex");
      const pending = path.join(area, "." + id + ".tmp");
      const time = Date.now();
      const state = { id, name, time, expiresAt: time + lifetime, bytes: 0, files: [] };
      await fs.mkdir(pending, { mode: 0o700 });
      try {
        for (const file of all) {
          const bytes = await download(owner, file.path);
          const revision = hash(bytes);
          await durable(path.join(pending, String(state.files.length)), bytes);
          state.files.push({ path: file.path, revision, executable: file.executable });
          state.bytes += bytes.length;
        }
        await durable(path.join(pending, "manifest.json"), JSON.stringify(state));
        await flush(pending);
        await fs.rename(pending, path.join(area, id));
        await flush(area);
        return summary(state);
      } finally {
        await fs.rm(pending, { force: true, recursive: true });
      }
    });
  }
  async function dropCheckpoint(owner, input) {
    return batches.barrier(owner, true, async dir => {
      const area = await location(owner, dir);
      const record = await read(area, input?.id);
      const temp = path.join(area, "." + record.id + ".tmp");
      await fs.rename(path.join(area, record.id), temp);
      await fs.rm(temp, { recursive: true, force: true });
      return { id: record.id };
    });
  }
  function previewCheckpoint(owner, input) {
    return batches.barrier(owner, true, async dir => {
      const area = await location(owner, dir);
      const record = await read(area, input?.id);
      if (record.expiresAt <= Date.now()) fail("checkpoint_expired", 410);
      const remaining = new Map(
        (await entries(owner, "", true)).filter(file => !file.directory).map(file => [file.path, file])
      );
      async function* changes() {
        for (const [index, file] of record.files.entries()) {
          const name = relative(file.path);
          const current = remaining.get(name);
          remaining.delete(name);
          const revision = current ? hash(await download(owner, name)) : null;
          if (current && file.revision === revision && current.executable === file.executable) continue;
          const bytes = await fs.readFile(path.join(area, record.id, String(index)));
          if (hash(bytes) !== file.revision) fail("conflict", 409);
          yield { path: name, revision, bytes, executable: file.executable };
        }
        // Files introduced after the checkpoint are explicit deletions in the review.
        for (const name of remaining.keys())
          yield { path: name, revision: hash(await download(owner, name)), bytes: null };
      }
      return batches.prepare(owner, dir, "checkpoint", changes(), 0, {
        proof: record.id,
        expiresAt: record.expiresAt
      });
    });
  }
  async function verify(owner, dir, plan) {
    const record = await read(await location(owner, dir), plan.proof);
    if (record.expiresAt <= Date.now()) fail("checkpoint_expired", 410);
    // Preflight already checks files in the diff. A full restore also needs
    // files that originally matched, and must never drop a new, unreviewed path.
    const touched = new Set(plan.files.map(file => file.path));
    const unchanged = new Map(record.files.filter(file => !touched.has(file.path)).map(file => [file.path, file]));
    for (const item of await entries(owner, "", true)) {
      if (item.directory || touched.has(item.path)) continue;
      const file = unchanged.get(item.path);
      if (!file || item.executable !== file.executable || hash(await download(owner, item.path)) !== file.revision)
        fail("conflict", 409);
      unchanged.delete(item.path);
    }
    if (unchanged.size) fail("conflict", 409);
  }
  return {
    verify,
    api: { checkpoints, saveCheckpoint, dropCheckpoint, previewCheckpoint },
    clear: dir => fs.rm(storage(dir), { force: true, recursive: true })
  };
};

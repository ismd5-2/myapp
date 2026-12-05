const job = require("./storageJobContext");
const fs = require("node:fs/promises");
const crypto = require("node:crypto");
const path = require("node:path");
const storage = require("./storage");
const s3 = require("./storageS3");
const config = require("./config");
const lock = require("./operationLock");
const tasks = require("./systemTasks");
const queue = require("./jobQueue");
const audit = require("./audit");
const AppError = require("./appError");
const realtime = require("./realtime");
const User = require("../models/User");
const accountControl = require("./accountControl");
const adminPermissions = require("./adminPermissions");
const { constants } = require("node:fs");
async function update(req, input = {}) {
  return lock.run(
    "storage-settings",
    async () => {
      await config.load();
      await require("./storageLifecycle").assertNoTransition();
      const prior = s3.settings(true);
      if (input.version !== prior.version) throw new AppError(409, "storage.stale");
      const next = { ...prior };
      for (const field of Object.keys(s3.FIELDS)) {
        if (!Object.hasOwn(input, field)) continue;
        if (typeof input[field] !== "string") throw new AppError(400, "errors.validation");
        if (["accessKey", "secretKey"].includes(field) && !input[field]) continue;
        next[field] = input[field].trim();
      }
      s3.validate(next);
      if (
        next.driver !== prior.driver ||
        (prior.driver === "s3" && ["endpoint", "bucket", "prefix"].some(field => next[field] !== prior[field]))
      )
        throw new AppError(409, "storage.active_target");
      if (next.driver === "s3") await s3.health(next, true);
      await config.setMany(
        Object.entries(s3.FIELDS).map(([field, key]) => ({ key, value: next[field], type: "string", public: false }))
      );
      await audit.record(req, { action: "storage.settings", resource: "storage", metadata: { driver: next.driver } });
      if (config.get("storage_active_target", null))
        await config.set("storage_active_target", s3.pack(next), "object", "", false);
      notify();
      return s3.settings();
    },
    { key: "storage" }
  );
}
function notify() {
  realtime.emitLocalPermission("storage.read", "core:storage", {});
}
async function localFiles(dir = storage.localRoot(), relative = "", files = []) {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return files;
    throw error;
  }
  for (const entry of entries) {
    if (entry.isSymbolicLink() || entry.name.startsWith(".")) continue;
    const rel = relative ? relative + "/" + entry.name : entry.name;
    const target = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await localFiles(target, rel, files);
      continue;
    }
    if (!entry.isFile()) continue;
    if (files.length >= 10000) throw new AppError(413, "storage.copy_limit");
    const parts = rel.split("/"),
      name = parts.pop();
    if (!parts.length) continue;
    let ns;
    try {
      ns = storage.namespace(parts.join("/"));
      storage.filename(name);
    } catch {
      throw new AppError(400, "storage.copy_invalid");
    }
    const stat = await fs.lstat(target);
    if (stat.size > 100 * 1024 * 1024) throw new AppError(413, "errors.payload_too_large");
    files.push({ namespace: ns, name, bytes: stat.size, modifiedAt: stat.mtime, url: storage.url(ns, name) });
  }
  return files;
}
async function preview() {
  const files = await localFiles();
  return {
    version: s3.settings().version,
    files: files.length,
    bytes: files.reduce((n, f) => n + f.bytes, 0),
    sample: files.slice(0, 10),
    retainsLocal: true
  };
}
async function assertActor(id) {
  const actor = await User.findById(id);
  accountControl.assertAccess(actor);
  if (!adminPermissions.can(actor, "storage.write")) throw new AppError(403, "errors.forbidden");
  return actor;
}
async function copyImpl({ actor, version }) {
  return lock.run(
    "storage-copy",
    async lease => {
      job.bindLease(lease);
      await config.load();
      await require("./storageLifecycle").assertNoTransition();
      const s = s3.settings(true);
      if (s.version !== version) throw new AppError(409, "storage.stale");
      const req = { user: await assertActor(actor), ip: "", get: () => "" };
      await s3.health(s);
      return tasks.run(
        {
          kind: "storage.copy",
          title: "Local → Object Storage",
          actor,
          cancellable: true,
          metadata: { storageVersion: version, coreJobId: job.id() }
        },
        async task => {
          const files = await localFiles();
          const result = { copied: 0, identical: 0, files: files.length, bytes: 0, retainsLocal: true };
          const progress = { completed: 0, total: files.length, unit: "files", stage: "storage_copying" };
          await task.update(progress);
          for (let i = 0; i < files.length; i++) {
            lease.assert();
            job.check();
            await task.checkCancellation();
            await assertActor(actor);
            if (s3.settings().version !== version) throw new AppError(409, "storage.stale");
            const file = files[i],
              handle = await fs.open(
                storage.filePath(file.namespace, file.name),
                constants.O_RDONLY | constants.O_NOFOLLOW
              );
            let buffer;
            try {
              const stat = await handle.stat();
              if (!stat.isFile() || stat.size > 100 * 1024 * 1024) throw new AppError(413, "errors.payload_too_large");
              buffer = await handle.readFile();
              if (buffer.length > 100 * 1024 * 1024) throw new AppError(413, "errors.payload_too_large");
            } finally {
              await handle.close();
            }
            const hash = crypto.createHash("sha256").update(buffer).digest("hex");
            const prior = await s3.open(file.namespace, file.name, {}, s);
            if (prior) {
              if ((await s3.digest(prior.Body)) !== hash) throw new AppError(409, "storage.conflict");
              result.identical++;
            } else {
              await s3.put(file.namespace, file.name, buffer, false, s);
              const verified = await s3.open(file.namespace, file.name, {}, s);
              if (!verified || (await s3.digest(verified.Body)) !== hash)
                throw new AppError(503, "errors.storage_unavailable");
              result.copied++;
            }
            result.bytes += buffer.length;
            if ((i + 1) % 10 === 0 || i + 1 === files.length) await task.update({ ...progress, completed: i + 1 });
          }
          await task.checkCancellation();
          await task.update({ stage: "finalizing" });
          await audit.record(req, { action: "storage.copy", resource: "storage", metadata: result });
          notify();
          return result;
        }
      );
    },
    { key: "storage" }
  );
}
async function enqueue(req, input) {
  if (input?.version !== s3.settings().version) throw new AppError(409, "storage.stale");
  if (!s3.settings().configured) throw new AppError(400, "storage.not_configured");
  await audit.record(req, { action: "storage.copy_requested", resource: "storage" });
  return queue.enqueue(
    "storage.copy",
    { actor: String(req.user._id), version: input.version },
    { createdBy: req.user._id, maxAttempts: 1 }
  );
}
async function copy(payload, context = {}) {
  return job.run(context, () => copyImpl(payload));
}
function init() {
  require("./storageLifecycle").init();
  queue.register("storage.copy", copy);
}
module.exports = { assertActor, notify, update, preview, copy, enqueue, init, localFiles };

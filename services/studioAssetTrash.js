"use strict";
const fs = require("node:fs/promises");
const { constants } = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const AppError = require("./appError");
const storage = require("./storage");
const permissions = require("./adminPermissions");
const NAMESPACE = "site/studio";
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const MAX_BYTES = 100 * 1024 * 1024;
const PURGE_GRACE_MS = 30 * 86400000;
function validName(name) {
  if (typeof name !== "string" || !/^[a-f0-9-]{36}-[^/\\\u0000-\u001f]+$/.test(name) || storage.filename(name) !== name)
    throw new AppError(400, "errors.validation");
  return name;
}
async function stat(file) {
  try {
    return await fs.lstat(file);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}
async function directory(dir, create = false) {
  if (create)
    await fs.mkdir(dir, { mode: 0o700 }).catch(error => {
      if (error.code !== "EEXIST") throw error;
    });
  const info = await stat(dir);
  if (!info?.isDirectory() || info.isSymbolicLink()) throw new AppError(409, "storage.conflict");
}
async function digest(file, cap = MAX_BYTES) {
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const initial = await handle.stat();
    if (!initial.isFile() || initial.size > cap) throw new AppError(409, "storage.conflict");
    const hash = crypto.createHash("sha256");
    let size = 0;
    for await (const chunk of handle.createReadStream({ autoClose: false })) {
      size += chunk.length;
      if (size > cap) throw new AppError(413, "errors.payload_too_large");
      hash.update(chunk);
    }
    const after = await handle.stat();
    if (
      size !== initial.size ||
      after.size !== initial.size ||
      after.mtimeMs !== initial.mtimeMs ||
      after.ctimeMs !== initial.ctimeMs
    )
      throw new AppError(409, "storage.source_changed");
    return { hash: hash.digest("hex"), bytes: size };
  } finally {
    await handle.close();
  }
}
function createStore(root, generation = "") {
  if (generation && !UUID.test(generation)) throw new AppError(409, "storage.conflict");
  const quarantine = path.join(root, ".studio-trash");
  const activeRoot = generation ? path.join(root, ".r7", generation) : root;
  const activeDir = path.join(activeRoot, "site", "studio");
  const itemDir = id => {
    if (typeof id !== "string" || !UUID.test(id)) throw new AppError(400, "errors.validation");
    return path.join(quarantine, id);
  };
  const payload = id => path.join(itemDir(id), "payload");
  async function checkActive(create = false) {
    await directory(root);
    if (generation) {
      await directory(path.join(root, ".r7"));
      await directory(activeRoot);
    }
    await directory(path.join(activeRoot, "site"), create);
    await directory(activeDir, create);
  }
  async function checkTrash(create = false) {
    await directory(root);
    await directory(quarantine, create);
  }
  async function read(id) {
    await directory(itemDir(id));
    const file = path.join(itemDir(id), "record.json");
    const info = await stat(file);
    if (!info?.isFile() || info.size > 4096) throw new AppError(409, "storage.conflict");
    const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    let record;
    try {
      record = JSON.parse(await handle.readFile("utf8"));
    } finally {
      await handle.close();
    }
    if (
      record.id !== id ||
      !Number.isSafeInteger(record.bytes) ||
      record.bytes < 0 ||
      !/^[a-f0-9]{64}$/.test(record.hash) ||
      (record.generation !== "" && !UUID.test(record.generation)) ||
      !Number.isFinite(Date.parse(record.deletedAt))
    )
      throw new AppError(409, "storage.conflict");
    validName(record.name);
    const data = await stat(payload(id));
    if (!data) return null;
    if (!data.isFile() || data.isSymbolicLink()) throw new AppError(409, "storage.conflict");
    return record;
  }
  async function list() {
    await directory(root);
    if (!(await stat(quarantine))) return [];
    await checkTrash();
    const rows = [];
    for (const entry of await fs.readdir(quarantine, { withFileTypes: true })) {
      if (!entry.isDirectory() || !UUID.test(entry.name)) continue;
      // An interrupted admission without a moved file is not a recoverable archive.
      if (!(await stat(payload(entry.name)))) continue;
      const record = await read(entry.name);
      if (record)
        rows.push({
          ...record,
          restorable: record.generation === generation,
          purgeAllowed: record.generation === generation && Date.now() - Date.parse(record.deletedAt) >= PURGE_GRACE_MS
        });
      if (rows.length > 1000) throw new AppError(503, "storage.copy_limit");
    }
    return rows.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt) || b.id.localeCompare(a.id));
  }
  async function archive(name, verify = async () => {}, assert = () => {}) {
    validName(name);
    await checkActive();
    const target = path.join(activeDir, name);
    const info = await stat(target);
    if (!info?.isFile() || info.isSymbolicLink()) throw new AppError(404, "errors.not_found");
    const content = await digest(target);
    await verify(name, content, info);
    await checkTrash(true);
    const id = crypto.randomUUID();
    const record = { id, name, generation, deletedAt: new Date().toISOString(), ...content };
    await fs.mkdir(itemDir(id), { mode: 0o700 });
    await fs.writeFile(path.join(itemDir(id), "record.json"), JSON.stringify(record), { flag: "wx", mode: 0o600 });
    const handle = await fs.open(path.join(itemDir(id), "record.json"), "r");
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
    const latest = await stat(target);
    if (
      !latest?.isFile() ||
      latest.ino !== info.ino ||
      latest.size !== info.size ||
      latest.mtimeMs !== info.mtimeMs ||
      latest.ctimeMs !== info.ctimeMs
    )
      throw new AppError(409, "storage.source_changed");
    assert();
    await fs.rename(target, payload(id));
    return record;
  }
  async function recover(id, assert = () => {}) {
    await checkTrash();
    const record = await read(id);
    if (!record) throw new AppError(404, "errors.not_found");
    if (record.generation !== generation) throw new AppError(409, "storage.stale");
    await checkActive(true);
    const target = path.join(activeDir, record.name);
    if (await stat(target)) throw new AppError(409, "storage.conflict");
    const actual = await digest(payload(id));
    if (actual.hash !== record.hash || actual.bytes !== record.bytes) throw new AppError(409, "storage.source_changed");
    assert();
    await fs.rename(payload(id), target);
    return record;
  }
  async function purge(id, verify, assert = () => {}) {
    await checkTrash();
    const record = await read(id);
    if (!record) throw new AppError(404, "errors.not_found");
    if (record.generation !== generation) throw new AppError(409, "storage.stale");
    if (Date.now() - Date.parse(record.deletedAt) < PURGE_GRACE_MS) throw new AppError(409, "storage.grace_required");
    const actual = await digest(payload(id));
    if (actual.hash !== record.hash || actual.bytes !== record.bytes) throw new AppError(409, "storage.source_changed");
    await verify(record);
    assert();
    // Never recursively delete a directory. Keep the record as an inert tombstone.
    await fs.unlink(payload(id));
    return record;
  }
  return { list, archive, recover, purge };
}
async function withStore(req, write, work) {
  if (
    !permissions.can(req.user, write ? "layout.write" : "layout.read") ||
    !permissions.can(req.user, write ? "trash.write" : "trash.read")
  )
    throw new AppError(403, "errors.forbidden");
  return withActiveStore(work);
}
async function withActiveStore(work) {
  return require("./operationLock").run(
    "studio-asset-trash",
    async lease => {
      await require("./config").load();
      await require("./storageLifecycle").assertNoTransition();
      const s3 = require("./storageS3");
      const settings = s3.settings();
      if (Number(process.env.CLUSTER_EXPECTED_NODES || 1) !== 1) throw new AppError(409, "storage.conflict");
      storage.assertTopology();
      const assert = () => {
        lease.assert();
        if (s3.settings().version !== settings.version) throw new AppError(409, "storage.stale");
      };
      const store =
        settings.driver === "local"
          ? createStore(storage.ROOT, settings.localGeneration)
          : require("./studioAssetS3Trash").createStore(s3.settings(true));
      return work(store, assert, settings);
    },
    { key: "storage" }
  );
}
async function list(req) {
  return withStore(req, false, store => store.list());
}
async function assertUnreferenced(name) {
  const repair = require("./repairTools");
  const refs = await repair.referencedMedia();
  const seen = new Set();
  for (const model of ["DocumentTemplate", "ErrorPage", "CommerceProduct"]) {
    for await (const doc of require("../models/" + model)
      .find({})
      .select(model === "CommerceProduct" ? "description +delivery" : "draft published history draftArchives")
      .lean()
      .cursor())
      await repair.collectSnapshotUrls(doc, refs, seen);
  }
  const url = storage.url(NAMESPACE, name);
  if (refs.has(url)) throw new AppError(409, "storage.reference_changed");
  return url;
}
async function archive(req, name) {
  return withStore(req, true, (store, assert, settings) =>
    require("./systemTasks").observe(
      { kind: "studio.asset.trash", title: "Move Media Studio asset to trash", actor: req.user._id },
      async () => {
        const record = await store.archive(
          name,
          async (name, content, info) => {
            const url = await assertUnreferenced(name);
            if (!Number.isFinite(info.mtimeMs) || Date.now() - info.mtimeMs < 86400000)
              throw new AppError(409, "storage.grace_required");
            // Refuse mixed local/remote source: removing an S3 object must not expose retained local fallback.
            if (settings.driver === "s3" && (await stat(storage.filePath(NAMESPACE, name))))
              throw new AppError(409, "storage.conflict");
            // Require the existing Storage Center's two-observation orphan proof.
            const key = crypto
              .createHash("sha256")
              .update(settings.version + ":" + url + ":" + content.hash + ":")
              .digest("hex");
            const observation = await require("../models/StorageObservation").findById(key).lean();
            if (
              !observation ||
              observation.observations < 2 ||
              Date.now() - new Date(observation.firstSeenAt).getTime() < 86400000
            )
              throw new AppError(409, "storage.grace_required");
            await require("./audit").record(
              req,
              {
                action: "appearance.asset_trash_requested",
                resource: "appearance",
                target: name,
                metadata: { driver: settings.driver, bytes: content.bytes }
              },
              { strict: true }
            );
          },
          assert
        );
        await require("./audit").record(req, {
          action: "appearance.asset_trash",
          resource: "appearance",
          target: record.name,
          metadata: { id: record.id, bytes: record.bytes }
        });
        return record;
      }
    )
  );
}
async function recover(req, id) {
  return withStore(req, true, (store, assert) =>
    require("./systemTasks").observe(
      { kind: "studio.asset.recover", title: "Recover Media Studio asset", actor: req.user._id },
      async () => {
        await require("./audit").record(
          req,
          {
            action: "appearance.asset_trash_restore_requested",
            resource: "appearance",
            target: id
          },
          { strict: true }
        );
        const record = await store.recover(id, assert);
        await require("./audit").record(req, {
          action: "appearance.asset_trash_restore",
          resource: "appearance",
          target: record.name,
          metadata: { id }
        });
        return record;
      }
    )
  );
}
async function purge(req, id, confirmation) {
  if (confirmation !== "PURGE " + id) throw new AppError(400, "errors.validation");
  return withStore(req, true, (store, assert, settings) =>
    require("./systemTasks").observe(
      { kind: "studio.asset.purge", title: "Purge Media Studio asset", actor: req.user._id },
      () => purgeFromStore(req, id, store, assert, settings)
    )
  );
}
async function purgeFromStore(req, id, store, assert, settings, automatic = null) {
  const checked = () => {
    assert();
    automatic?.assert();
    if (automatic) require("./studioAssetRetention").assertEligible(settings, automatic.row);
  };
  const record = await store.purge(
    id,
    async row => {
      if (automatic) {
        const retention = require("./studioAssetRetention");
        retention.assertCurrent(settings, automatic.row, row);
        checked();
        // Auto mode refuses a recreated local file, including a remote fallback.
        if (await stat(storage.filePath(NAMESPACE, row.name))) throw new AppError(409, "storage.conflict");
      }
      await assertUnreferenced(row.name);
      checked();
      await require("./audit").record(
        req,
        {
          action: "appearance.asset_trash_purge_requested",
          resource: "appearance",
          target: row.name,
          metadata: { id, bytes: row.bytes, automatic: !!automatic }
        },
        { strict: true }
      );
    },
    checked
  );
  await require("./audit").record(req, {
    action: "appearance.asset_trash_purge",
    resource: "appearance",
    target: record.name,
    metadata: { id, bytes: record.bytes, automatic: !!automatic }
  });
  return { id, bytes: record.bytes };
}
const retentionInventory = () =>
  withActiveStore(async (store, assert, settings) => {
    assert();
    const rows = await store.list();
    assert();
    return { rows, settings };
  });
const retentionPurge = (row, assert) =>
  withActiveStore((store, guard, settings) => purgeFromStore(null, row.id, store, guard, settings, { row, assert }));
// Read the active generation only. Never follow a symbolic link in a package path.
async function fingerprint(ns, name, maxBytes) {
  const cap = Math.min(MAX_BYTES, maxBytes);
  storage.assertTopology();
  if (storage.driver() === "s3") {
    const s3 = require("./storageS3"),
      obj = await s3.open(ns, name);
    if (!obj) throw new AppError(409, "storage.source_changed");
    return { bytes: obj.ContentLength, hash: await s3.digest(obj.Body, cap) };
  }
  const root = storage.localRoot(),
    dir = storage.directory(ns);
  if ((await fs.realpath(dir)) !== dir || !dir.startsWith(root + path.sep)) throw new AppError(409, "storage.conflict");
  return digest(storage.filePath(ns, name), cap);
}
module.exports = { fingerprint, createStore, list, archive, recover, purge, retentionInventory, retentionPurge };

const job = require("./storageJobContext");
/** Durable manifests preserve source bytes; activating a verified target is a separate action. */
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const Plan = require("../models/StorageMigration");
const Observation = require("../models/StorageObservation");
const storage = require("./storage");
const io = require("./storageMediaIO");
const s3 = require("./storageS3");
const config = require("./config");
const lock = require("./operationLock");
const tasks = require("./systemTasks");
const queue = require("./jobQueue");
const audit = require("./audit");
const management = require("./storageManagement");
const AppError = require("./appError");
const GRACE_MS = 24 * 3600000;
const managed = file => file.namespace === "avatars" || file.namespace === "site" || file.namespace.startsWith("site/");
const observationId = (version, file) =>
  io.hash(Buffer.from(version + ":" + file.url + ":" + file.hash + ":" + (file.localHash || "")));
function publicTarget(s) {
  return {
    driver: s.driver,
    endpoint: s.endpoint,
    bucket: s.bucket,
    prefix: s.prefix,
    region: s.region,
    localGeneration: s.localGeneration || ""
  };
}
function view(plan) {
  return {
    id: plan._id,
    kind: plan.kind,
    status: plan.status,
    sourceVersion: plan.sourceVersion,
    source: publicTarget(plan.source),
    target: plan.target ? publicTarget(plan.target) : null,
    manifestHash: plan.manifestHash,
    files: plan.files.length,
    bytes: plan.files.reduce((n, f) => n + (f.bytes || 0), 0),
    verified: plan.verified,
    error: plan.error,
    createdAt: plan.createdAt,
    updatedAt: plan.updatedAt,
    sample: plan.files
      .slice(0, 30)
      .map(f => ({ url: f.url, hash: f.hash, state: f.state, eligible: f.eligible, localHash: f.localHash || null })),
    counts: Object.fromEntries(
      ["referenced", "orphan", "missing", "checksum_mismatch", "unclassified"].map(state => [
        state,
        plan.files.filter(f => f.state === state).length
      ])
    )
  };
}
function classifications() {
  const multiple = Number(process.env.CLUSTER_EXPECTED_NODES || 1) > 1;
  const shared = process.env.STORAGE_SHARED_LOCAL === "true";
  return [
    {
      id: "public_media",
      backend: storage.driver(),
      access: "public",
      state:
        storage.driver() === "s3" ? "shared" : multiple && !shared ? "blocked" : multiple ? "shared_asserted" : "local"
    },
    {
      id: "private_files",
      backend: "mongodb",
      access: "owner_share_policy",
      state: "shared",
      maxFile: 10 * 1024 * 1024,
      maxOwner: 100 * 1024 * 1024
    },
    {
      id: "addon_data",
      backend: "mongo_or_native_files",
      access: "addon_policy",
      state:
        multiple && process.env.ADDON_SHARED_STORAGE !== "true" ? "blocked" : multiple ? "shared_asserted" : "local"
    },
    {
      id: "custom_assets",
      backend: "local",
      access: "published_policy",
      state:
        multiple && process.env.CUSTOM_ASSETS_SHARED !== "true" ? "blocked" : multiple ? "shared_asserted" : "local"
    }
  ];
}
async function snapshot() {
  const recent = await Plan.find().sort({ createdAt: -1 }).limit(20).lean();
  const pending = await Plan.find({ status: { $in: ["committing", "rolling_back"] } }).lean();
  const plans = [...new Map([...pending, ...recent].map(p => [p._id, p])).values()];
  return { classifications: classifications(), graceHours: GRACE_MS / 3600000, items: plans.map(view) };
}
async function get(id) {
  if (!/^[a-f0-9-]{36}$/.test(String(id))) throw new AppError(400, "errors.validation");
  const plan = await Plan.findById(id);
  if (!plan) throw new AppError(404, "errors.not_found");
  return plan;
}
async function references() {
  return require("./repairTools").referencedMedia();
}
async function reconcile(settings, version, task) {
  const files = await io.inventory(settings);
  const refs = await references();
  const local = settings.driver === "s3" ? new Map((await io.localRows(settings)).map(f => [f.url, f])) : new Map();
  const urls = new Set(files.map(f => f.url));
  const total = files.length;
  let completed = 0;
  await task.update({ completed, total, unit: "files", stage: "storage_verifying" });
  for (const file of files) {
    job.check();
    const fallback = local.get(file.url);
    file.localHash = fallback ? await io.checksum({ ...settings, driver: "local" }, fallback) : null;
    file.state = !managed(file) ? "unclassified" : refs.has(file.url) ? "referenced" : "orphan";
    if (file.localHash && file.localHash !== file.hash) file.state = "checksum_mismatch";
    if (managed(file) && !refs.has(file.url)) {
      const id = observationId(version, file);
      const now = new Date();
      job.check();
      const observation = await Observation.findOneAndUpdate(
        { _id: id },
        {
          $setOnInsert: { version, url: file.url, hash: file.hash, firstSeenAt: now },
          $set: { lastSeenAt: now },
          $inc: { observations: 1 }
        },
        { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
      );
      file.eligible =
        observation.observations >= 2 &&
        now - observation.firstSeenAt >= GRACE_MS &&
        now - new Date(file.modifiedAt) >= GRACE_MS;
    } else {
      job.check();
      await Observation.deleteMany({ version, url: file.url });
      file.eligible = false;
    }
    completed++;
    if (completed % 10 === 0 || completed === total)
      await task.update({ completed, total, unit: "files", stage: "storage_verifying" });
  }
  for (const url of refs) {
    if (urls.has(url)) continue;
    const parsed = storage.parseUrl(url);
    files.push({ ...parsed, url, state: "missing", hash: null, bytes: 0, eligible: false });
  }
  return files;
}
async function requireSource(plan) {
  await config.load(); // Writes and target transitions consult the shared authority, not stale L1.
  if (s3.settings().version !== plan.sourceVersion) throw new AppError(409, "storage.stale");
}
async function record(req, action, plan) {
  await audit.record(req, {
    action: "storage." + action,
    resource: "storage",
    target: plan._id,
    metadata: { files: plan.files.length, verified: plan.verified }
  });
  management.notify();
}
async function assertNoTransition(except = "") {
  if (await Plan.exists({ _id: { $ne: except }, status: { $in: ["committing", "rolling_back"] } }))
    throw new AppError(409, "storage.transition_pending");
}
async function prepare(req, input = {}) {
  const actor = await management.assertActor(req.user._id);
  return lock.run(
    "storage-plan",
    async () => {
      await config.load();
      await assertNoTransition();
      storage.assertTopology();
      const source = s3.settings(true);
      if (input.version !== source.version) throw new AppError(409, "storage.stale");
      const id = crypto.randomUUID();
      if (!["scan", "migration", "purge"].includes(input.kind)) throw new AppError(400, "errors.validation");
      let target = null;
      if (input.kind === "migration") {
        if (!input.target || typeof input.target !== "object") throw new AppError(400, "errors.validation");
        target = { ...source };
        for (const field of Object.keys(s3.FIELDS)) {
          if (field === "driver" && !["local", "s3"].includes(input.target[field]))
            throw new AppError(400, "errors.validation");
          if (input.target[field] !== undefined) {
            if (typeof input.target[field] !== "string") throw new AppError(400, "errors.validation");
            if (["accessKey", "secretKey"].includes(field) && !input.target[field]) continue;
            target[field] = input.target[field].trim();
          }
        }
        if (target.driver === "local") {
          if (Number(process.env.CLUSTER_EXPECTED_NODES || 1) > 1 && process.env.STORAGE_SHARED_LOCAL !== "true")
            throw new AppError(409, "storage.shared_local_required");
          target.localGeneration = id;
        }
        if (
          target.driver === "s3" &&
          source.driver === "s3" &&
          ["endpoint", "bucket", "prefix"].every(f => source[f] === target[f])
        )
          throw new AppError(409, "storage.same_target");
        s3.validate(target);
      }
      const plan = await Plan.create({
        _id: id,
        kind: input.kind,
        actor: actor._id,
        sourceVersion: source.version,
        source: s3.pack(source),
        target: target ? s3.pack(target) : null
      });
      await record(req, "plan_created", plan);
      return view(plan);
    },
    { key: "storage" }
  );
}
async function enqueue(req, id, input = {}) {
  await management.assertActor(req.user._id);
  const plan = await get(id);
  if (plan.kind === "purge" && (input.confirmation !== id || input.manifestHash !== plan.manifestHash))
    throw new AppError(400, "storage.confirm_manifest");
  if (["committed", "rolled_back", "purged", "committing", "rolling_back"].includes(plan.status))
    throw new AppError(409, "storage.plan_state");
  await record(req, "plan_queued", plan);
  return queue.enqueue(
    "storage.lifecycle",
    { id, actor: String(req.user._id), confirmation: input.confirmation, manifestHash: input.manifestHash },
    { createdBy: req.user._id, maxAttempts: 1 }
  );
}
async function migrate(plan, lease, task, actor) {
  const source = s3.unpack(plan.source),
    target = s3.unpack(plan.target);
  await require("./studioAssetS3Trash").assertNoQuarantine(source);
  await require("./studioAssetS3Trash").assertNoQuarantine(target);
  const current = await io.inventory(source);
  if (current.some(f => !managed(f))) throw new AppError(409, "storage.unclassified");
  const refs = await references();
  if ([...refs].some(url => !current.some(f => f.url === url))) throw new AppError(409, "storage.references_missing");
  const manifestHash = io.identity(current);
  if (!plan.manifestHash) {
    plan.files = current;
    plan.manifestHash = manifestHash;
    await plan.save(); // Persist complete immutable source manifest before the first write.
  } else if (plan.manifestHash !== manifestHash) throw new AppError(409, "storage.source_changed");
  const targetFiles = await io.inventory(target, false);
  if (targetFiles.some(f => !plan.files.some(row => row.url === f.url && row.hash === f.hash)))
    throw new AppError(409, "storage.conflict");
  for (let i = 0; i < plan.files.length; i++) {
    lease.assert();
    job.check();
    await management.assertActor(actor);
    await requireSource(plan);
    await io.copy(source, target, plan.files[i]);
    job.check();
    plan.verified = i + 1;
    await plan.save();
    if ((i + 1) % 10 === 0 || i + 1 === plan.files.length)
      await task.update({ completed: i + 1, total: plan.files.length, unit: "files", stage: "storage_verifying" });
  }
  job.check();
  plan.status = "copied";
  plan.error = "";
  await plan.save();
}
async function purge(plan, lease, task, actor) {
  if (!plan.manifestHash) throw new AppError(409, "storage.manifest_required");
  const source = s3.unpack(plan.source);
  for (let i = 0; i < plan.files.length; i++) {
    lease.assert();
    job.check();
    await management.assertActor(actor);
    await requireSource(plan);
    const file = plan.files[i];
    if (!managed(file) || (await references()).has(file.url)) throw new AppError(409, "storage.reference_changed");
    const observation = await Observation.findById(observationId(plan.sourceVersion, file)).lean();
    if (
      !observation ||
      observation.observations < 2 ||
      Date.now() - new Date(observation.firstSeenAt).getTime() < GRACE_MS
    )
      throw new AppError(409, "storage.grace_required");
    const actual = await io.checksum(source, { ...file, origin: source.driver });
    if (actual && actual !== file.hash) throw new AppError(409, "storage.source_changed");
    const localHash = await io.checksum({ ...source, driver: "local" }, file);
    if (source.driver === "s3" && localHash && localHash !== file.localHash)
      throw new AppError(409, "storage.source_changed");
    if (localHash) {
      const stat = await fs.lstat(io.filePath(source, file));
      if (Date.now() - stat.mtimeMs < GRACE_MS) throw new AppError(409, "storage.grace_required");
    }
    // Remote conditional delete protects a changed object; local writes are serialized by the shared lease.
    if (source.driver === "s3" && actual) {
      const head = await s3.head(file.namespace, file.name, source);
      if (!file.etag || head?.ETag !== file.etag || Date.now() - new Date(head.LastModified) < GRACE_MS)
        throw new AppError(409, "storage.source_changed");
      job.check();
      await s3.remove(file.namespace, file.name, source, file.etag);
    }
    if (localHash) {
      job.check();
      await fs.unlink(io.filePath(source, file));
    }
    job.check();
    plan.verified = i + 1;
    await plan.save();
    if ((i + 1) % 10 === 0 || i + 1 === plan.files.length)
      await task.update({ completed: i + 1, total: plan.files.length, unit: "files", stage: "storage_deleting" });
  }
  job.check();
  plan.status = "purged";
  await plan.save();
}
async function executeImpl({ id, actor, confirmation, manifestHash }) {
  return lock.run(
    "storage-lifecycle",
    async lease => {
      job.bindLease(lease);
      await management.assertActor(actor);
      const plan = await get(id);
      if (["committed", "rolled_back", "purged", "committing", "rolling_back"].includes(plan.status))
        throw new AppError(409, "storage.plan_state");
      await assertNoTransition();
      await requireSource(plan);
      return tasks.run(
        { kind: "storage." + plan.kind, title: "Storage " + plan.kind, actor, metadata: { manifest: id } },
        async task => {
          try {
            job.check();
            plan.status = "running";
            plan.error = "";
            await plan.save();
            if (plan.kind === "scan") {
              await task.update({ stage: "storage_scanning" });
              plan.files = await reconcile(s3.unpack(plan.source), plan.sourceVersion, task);
              plan.manifestHash = io.identity(plan.files);
              job.check();
              plan.status = "scanned";
              await plan.save();
            } else if (plan.kind === "migration") await migrate(plan, lease, task, actor);
            else {
              if (confirmation !== id || manifestHash !== plan.manifestHash)
                throw new AppError(400, "storage.confirm_manifest");
              await purge(plan, lease, task, actor);
            }
            await record({ user: await management.assertActor(actor) }, "plan_" + plan.status, plan);
            return view(plan);
          } catch (error) {
            plan.status = "failed";
            plan.error = error.i18nKey || "storage.migration_failed";
            await plan.save();
            management.notify();
            throw error;
          }
        }
      );
    },
    { key: "storage" }
  );
}
async function preparePurge(req, input) {
  const prepared = await prepare(req, { ...input, kind: "purge" });
  return lock.run(
    "storage-purge-manifest",
    async () => {
      const plan = await get(prepared.id);
      await requireSource(plan);
      const scan = await Plan.findOne({ kind: "scan", status: "scanned", sourceVersion: plan.sourceVersion }).sort({
        updatedAt: -1
      });
      if (!scan) throw new AppError(409, "storage.scan_required");
      plan.files = scan.files.filter(f => managed(f) && f.eligible && f.state === "orphan");
      plan.manifestHash = io.identity(plan.files);
      await plan.save();
      return view(plan);
    },
    { key: "storage" }
  );
}
async function verify(plan, target, source = false) {
  const actual = await io.inventory(target, source || target.driver !== "s3");
  if (io.identity(actual) !== plan.manifestHash) throw new AppError(409, "storage.source_changed");
}
async function transition(req, id, input = {}, rollback = false) {
  await management.assertActor(req.user._id);
  return lock.run(
    "storage-transition",
    async lease => {
      job.bindLease(lease);
      const plan = await get(id);
      if (plan.kind !== "migration" || input.confirmation !== id || input.manifestHash !== plan.manifestHash)
        throw new AppError(400, "storage.confirm_manifest");
      await config.load();
      await assertNoTransition(id);
      const expected = rollback ? plan.rollbackVersion : plan.committedVersion;
      if (
        ((rollback && plan.status === "rolling_back") || (!rollback && plan.status === "committing")) &&
        expected &&
        s3.settings().version === expected
      ) {
        job.check();
        plan.status = rollback ? "rolled_back" : "committed";
        await plan.save();
        await record(req, "transition_recovered", plan);
        return view(plan);
      }
      await require("./studioAssetS3Trash").assertNoQuarantine(s3.unpack(plan.source));
      await require("./studioAssetS3Trash").assertNoQuarantine(s3.unpack(plan.target));
      if (rollback) {
        if (!["committed", "rolling_back"].includes(plan.status) || s3.settings().version !== plan.committedVersion)
          throw new AppError(409, "storage.plan_state");
        await verify(plan, s3.unpack(plan.target));
        await verify(plan, s3.unpack(plan.source), true);
      } else {
        if (!["copied", "committing"].includes(plan.status)) throw new AppError(409, "storage.plan_state");
        await requireSource(plan);
        await verify(plan, s3.unpack(plan.source), true);
        await verify(plan, s3.unpack(plan.target));
      }
      lease.assert();
      job.check();
      const destination = rollback ? plan.source : plan.target;
      if (
        destination.driver === "local" &&
        Number(process.env.CLUSTER_EXPECTED_NODES || 1) > 1 &&
        process.env.STORAGE_SHARED_LOCAL !== "true"
      )
        throw new AppError(409, "storage.shared_local_required");
      if (destination.driver === "s3") await s3.health(s3.unpack(destination), true);
      await management.assertActor(req.user._id);
      await config.load();
      if (s3.settings().version !== (rollback ? plan.committedVersion : plan.sourceVersion))
        throw new AppError(409, "storage.stale");
      lease.assert();
      job.check();
      if (rollback) plan.rollbackVersion = s3.versionFor(destination);
      else plan.committedVersion = s3.versionFor(destination);
      plan.status = rollback ? "rolling_back" : "committing";
      await plan.save(); // Crash-safe intent fences writes until the same transition is recovered.
      job.check();
      await config.set("storage_active_target", destination, "object", "", false);
      job.check();
      plan.status = rollback ? "rolled_back" : "committed";
      await plan.save();
      await record(req, rollback ? "rolled_back" : "committed", plan);
      return view(plan);
    },
    { key: "storage" }
  );
}
async function enqueueTransition(req, id, input = {}, rollback = false) {
  await management.assertActor(req.user._id);
  const plan = await get(id);
  if (plan.kind !== "migration" || input.confirmation !== id || input.manifestHash !== plan.manifestHash)
    throw new AppError(400, "storage.confirm_manifest");
  const states = rollback ? ["committed", "rolling_back"] : ["copied", "committing"];
  if (!states.includes(plan.status)) throw new AppError(409, "storage.plan_state");
  const job = await queue.enqueue(
    "storage.transition",
    {
      id,
      actor: String(req.user._id),
      confirmation: input.confirmation,
      manifestHash: input.manifestHash,
      rollback: rollback === true
    },
    { createdBy: req.user._id, maxAttempts: 1 }
  );
  await record(req, "transition_queued", plan);
  return job;
}
async function executeTransitionImpl({ id, actor, confirmation, manifestHash, rollback }) {
  const user = await management.assertActor(actor);
  return tasks.run(
    {
      kind: rollback ? "storage.rollback" : "storage.activate",
      title: rollback ? "Storage rollback verification" : "Storage target verification",
      actor,
      metadata: { manifest: id }
    },
    async task => {
      await task.update({ stage: "storage_transition_verifying" });
      return transition({ user }, id, { confirmation, manifestHash }, rollback === true);
    }
  );
}
async function execute(payload, context = {}) {
  return job.run(context, () => executeImpl(payload));
}
async function executeTransition(payload, context = {}) {
  return job.run(context, () => executeTransitionImpl(payload));
}
function init() {
  queue.register("storage.lifecycle", execute);
  queue.register("storage.transition", executeTransition);
}
module.exports = {
  snapshot,
  assertNoTransition,
  prepare,
  preparePurge,
  enqueue,
  execute,
  transition,
  enqueueTransition,
  executeTransition,
  get,
  view,
  init,
  GRACE_MS,
  classifications
};

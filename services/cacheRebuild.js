"use strict";

const cache = require("./cache");
const jobQueue = require("./jobQueue");
const CoreJob = require("../models/CoreJob");
const Preview = require("../models/AdminOperationPreview");
const User = require("../models/User");
const AppError = require("./appError");
const runtime = require("./runtimeIdentity");
const idempotency = require("./apiIdempotency");
const audit = require("./audit");
const lock = require("./operationLock");

const kind = "cache.rebuild";
const lockKey = "cache-rebuild";
const busy = "frontend.core_platform.cache_rebuild_busy";
const stale = "frontend.core_platform.cache_rebuild_stale";

function scope(namespace) {
  if (namespace !== undefined && (typeof namespace !== "string" || !namespace.trim()))
    throw new AppError(400, "errors.validation");
  return namespace?.trim();
}

async function preview(user, namespace) {
  namespace = scope(namespace);
  const groups = cache.rebuildGroups(namespace);
  const { configured, connected } = cache.stats().distributed;
  const background = !namespace && connected;
  const revision = {
    background,
    ...(namespace ? { namespace } : {}),
    groups: groups.map(({ name, reload }) => ({ name, reload }))
  };
  const digest = idempotency.fingerprint(revision);
  const plan = await Preview.create({
    owner: user._id,
    kind,
    target: namespace || "all",
    revision,
    digest,
    expiresAt: new Date(Date.now() + 120000)
  });
  return {
    id: String(plan._id),
    namespace,
    groups,
    revision: digest,
    node: runtime.nodeId(),
    redis: configured ? (connected ? "connected" : "unavailable") : "off",
    background
  };
}

function resultFor(job) {
  return { id: String(job._id), status: job.status, result: job.result || null };
}

async function execute(input, { assertJob = () => {}, consume } = {}) {
  return lock.run(
    kind,
    async ({ assert }) => {
      const checkLease = () => {
        assertJob();
        assert();
      };
      if (consume) await consume();
      checkLease();
      const groups = [];
      for (const { name, reload } of input.groups) {
        const result = await cache.rebuildGroupWithReport(name, checkLease);
        groups.push({ ...result, ...(reload && result.local === "cleared" ? { local: "no_reloader" } : {}) });
      }
      const partial = groups.some(
        ({ local, shared }) =>
          ["failed", "no_reloader"].includes(local) ||
          (shared.state !== "off" &&
            (shared.state !== "published" ||
              shared.peers.length < shared.expectedPeers ||
              shared.peers.some(peer => peer.outcome !== "applied")))
      );
      return {
        node: runtime.nodeId(),
        instanceId: runtime.instanceId,
        role: runtime.role(),
        groups,
        status: partial ? "partial" : "complete"
      };
    },
    { key: lockKey, busyMessage: busy }
  );
}

async function apply(req, input) {
  const namespace = scope(input.namespace);
  if (
    typeof input.planId !== "string" ||
    !/^[a-f0-9]{24}$/.test(input.planId) ||
    typeof input.background !== "boolean" ||
    (input.background && namespace !== undefined) ||
    typeof input.revision !== "string"
  )
    throw new AppError(400, "errors.validation");
  const dedupeKey = idempotency.scopedKey(kind, req.user._id, input.planId);
  const existing = await CoreJob.findOne({ dedupeKey, name: kind }).lean();
  if (existing) {
    if (!input.background || existing.payload.revision !== input.revision || existing.payload.namespace !== namespace)
      throw new AppError(409, stale);
    return { job: resultFor(existing) };
  }
  const filter = {
    _id: input.planId,
    owner: req.user._id,
    kind,
    digest: input.revision,
    usedAt: { $exists: false },
    expiresAt: { $gt: new Date() }
  };
  const plan = await Preview.findOne(filter).lean();
  if (!plan || plan.revision.background !== input.background || plan.revision.namespace !== namespace)
    throw new AppError(409, stale);
  const payload = {
    actor: String(req.user._id),
    ...(namespace ? { namespace } : {}),
    revision: plan.digest,
    groups: plan.revision.groups
  };
  if (input.background) {
    if (await lock.active(lockKey)) throw new AppError(409, busy);
    await audit.record(req, { action: "cache.rebuild_queued", resource: "cache", target: "all" }, { strict: true });
    const row = await jobQueue.enqueue(kind, payload, {
      createdBy: req.user._id,
      maxAttempts: 1,
      dedupeKey
    });
    return { job: resultFor(row) };
  }
  const result = await execute(payload, {
    consume: async () => {
      const claim = await Preview.updateOne(
        { ...filter, expiresAt: { $gt: new Date() } },
        { $set: { usedAt: new Date() } }
      );
      if (claim.modifiedCount !== 1) throw new AppError(409, stale);
    }
  });
  await audit.record(req, {
    action: kind,
    resource: "cache",
    target: payload.namespace || "all",
    metadata: result
  });
  return { result };
}

async function runJob(input, context) {
  const actor = await User.findById(input.actor);
  require("./accountControl").assertAccess(actor);
  if (!require("./adminPermissions").can(actor, "cache.write")) throw new AppError(403, "errors.forbidden");
  return execute(input, { assertJob: context.assertLease });
}

async function receipt(user, id) {
  require("./validation").objectId(id);
  const query = { _id: id, name: kind };
  if (user.role !== "admin") query.createdBy = user._id;
  const found = await CoreJob.findOne(query).select("status result").lean();
  if (!found) throw new AppError(404, "errors.not_found");
  return resultFor(found);
}

module.exports = { preview, apply, receipt, runJob, kind };

const timers = require("node:timers/promises");
const Delivery = require("../models/UrlBlocklistDelivery");
const AppError = require("./appError");
const logger = require("./logger");
const manager = require("./nginxManager");
const edge = require("./urlBlocklistEdge");
const expiry = require("./urlBlocklistExpiry");
const updates = require("./systemUpdates");
const lock = require("./operationLock");

const instance = "system";
const fail = (key, status = 409) => new AppError(status, "url_blocklist." + key);
const bootstrapAttempts = 24;
const bootstrapRetryReasons = new Set([
  "host_release_changed",
  "command_not_allowed",
  "nginx_helper_required",
  "host_release_unknown"
]);
let bootstrapController;

async function bootstrap() {
  const { releaseSha, environment } = require("./releaseIdentity").current();
  if (environment !== "production" || !releaseSha || bootstrapController) return;
  const controller = new AbortController();
  bootstrapController = controller;
  try {
    if (!(await updates.available())) return;
    const body = JSON.stringify({ release: releaseSha });
    for (let attempt = 1; attempt <= bootstrapAttempts && !controller.signal.aborted; attempt++) {
      const { status } = await updates.run("admin-operations nginx-blocklist-bootstrap", body).catch(error => {
        // The source deployment installs the matching host helper after the App starts.
        if (!bootstrapRetryReasons.has(error.vars?.reason)) throw error;
        return { status: "busy" };
      });
      if (status === "busy") {
        if (attempt < bootstrapAttempts) {
          await timers.setTimeout(10000, undefined, { signal: controller.signal, ref: false });
        }
        continue;
      }
      if (status === "restored" || status === "restored_config") {
        logger.info("url_blocklist.nginx_bootstrap", { status });
      } else if (status === "unseeded") {
        logger.warn("url_blocklist.nginx_bootstrap_unseeded");
      }
      return;
    }
    if (!controller.signal.aborted) logger.warn("url_blocklist.nginx_bootstrap_busy");
  } catch (error) {
    if (!controller.signal.aborted) {
      logger.warn("url_blocklist.nginx_bootstrap_failed", { reason: error.vars?.reason || error.i18nKey });
    }
  } finally {
    bootstrapController = null;
  }
}

function stopBootstrap() {
  bootstrapController?.abort();
}

function selectedSlot(items, site) {
  const baseline = edge.managedNginx(site, [], 0);
  const marker = "# URL Blocklist managed site " + site + "\n";
  const slots = items.filter(item => item.content?.startsWith(marker));
  if (slots.length !== 1) throw fail("nginx_slot_missing");
  const [slot] = slots;
  if (!slot.writable || slot.revision !== manager.digest(slot.content)) throw fail("nginx_slot_missing");
  // A prepared installation binds the known server directives to a single
  // reviewed virtual host. The Blocklist never edits that site's routing file.
  const bindings = items.filter(item => {
    const lines = item.content?.split("\n").map(line => line.trim()) || [];
    return (
      lines.includes(baseline.binding) &&
      lines.includes("server_name " + site + ";") &&
      lines.includes(baseline.server) &&
      lines.includes(baseline.publicProxy) &&
      lines.includes(baseline.publicRequest) &&
      baseline.probes.every(probe => lines.includes(probe)) &&
      lines.some(line => line.startsWith("access_log ") && line.endsWith(" " + baseline.accessLogCondition + ";"))
    );
  });
  if (bindings.length !== 1) throw fail("nginx_binding_missing");
  return slot;
}

async function inspectTarget(req, target, site) {
  const state = await manager.snapshot(req, target);
  const server = state.instances?.find(item => item.id === instance);
  if (server?.kind !== "system" || server.state !== "active" || !server.capabilities?.write)
    throw fail("nginx_owner_unverified");
  const { items } = await manager.config(req, target, instance);
  if (!Array.isArray(items)) throw fail("nginx_owner_unverified");
  return selectedSlot(items, site);
}

async function sync(req, site, target, snapshot, apply, guard) {
  manager.allowed(req.user, "nginx.config.read");
  if (apply) manager.allowed(req.user, "nginx.config.write");
  if (apply && expiry.pendingForTarget(snapshot.rules, site, "nginx")) throw fail("edge_expiry_pending");
  await manager.target(req.user, target);
  const id = "nginx:" + target + ":" + site;
  const rules = snapshot.rules.filter(rule => rule.enabled && rule.host === site && rule.layers.includes("nginx"));
  const content = edge.managedNginx(site, rules, snapshot._id).http;
  if (Buffer.byteLength(content) > 65536) throw fail("nginx_slot_too_large", 400);
  let row = await Delivery.findById(id).lean();
  const stamp = () => ({ checkedAt: new Date(), desired: snapshot._id });
  const record = (fields, removed = {}) =>
    Delivery.findOneAndUpdate(
      { _id: id },
      { $set: { ...stamp(), ...fields }, $setOnInsert: { layer: "nginx", site, target }, $unset: removed },
      { upsert: true, returnDocument: "after" }
    ).lean();
  const execute = async operationId => {
    if (expiry.pendingForTarget(snapshot.rules, site, "nginx")) throw fail("edge_expiry_pending");
    const followup = async () => {
      await lock
        .run(
          "security.url_blocklist_observe",
          async () => {
            const current = await Delivery.findById(id).lean();
            if (current?.pending?.operation !== operationId) return;
            await sync({ user: req.user }, site, target, snapshot, false);
            require("./realtime").emitLocalPermission("security.read", "security:url-blocklist", {
              revision: snapshot._id
            });
          },
          { key: "security:url-blocklist", busyMessage: "errors.conflict" }
        )
        .catch(error => {
          if (error.code !== "operation_lock_busy") throw error;
        });
    };
    const result = await manager.execute(req, operationId, { confirmed: true }, followup);
    await Delivery.updateOne(
      { _id: id, "pending.operation": operationId },
      { $set: { ...stamp(), state: "applying", error: "", taskId: result.taskId } }
    );
    return Delivery.findById(id).lean();
  };
  try {
    const slot = await inspectTarget(req, target, site);
    if (row?.pending) {
      const pending = row.pending;
      const receipt = await manager.detail(req, pending.operation);
      if (receipt.status === "preview") {
        if (!apply) return row;
        if (
          pending.revision !== snapshot._id ||
          (pending.actor && pending.actor !== String(req.user._id)) ||
          receipt.sourceSha !== require("./releaseIdentity").current().releaseSha ||
          new Date(receipt.expiresAt) <= new Date()
        ) {
          // This intent expired before any host action was admitted.
          if (slot.id !== pending.file || slot.revision !== pending.baseDigest) throw fail("edge_drift");
          row = await record({ state: "pending", error: "" }, { pending: 1 });
        } else {
          guard.assert();
          return await execute(pending.operation);
        }
      } else if (["queued", "running", "unknown"].includes(receipt.status)) {
        return record({
          state: receipt.status === "unknown" ? "unknown" : "applying",
          error: receipt.status === "unknown" ? "edge_outcome_unknown" : "",
          taskId: receipt.taskId
        });
      } else if (receipt.status === "success") {
        if (slot.id !== pending.file || slot.revision !== pending.digest) throw fail("edge_drift");
        row = await record(
          {
            state: "configured",
            error: "",
            verified: pending.revision,
            observed: {
              digest: slot.revision,
              file: slot.id,
              hasRules: Boolean(pending.hasRules),
              effectiveRevision: pending.revision
            }
          },
          { pending: 1 }
        );
      } else {
        const restored = slot.id === pending.file && slot.revision === pending.baseDigest;
        if (!restored) throw fail("edge_outcome_unknown");
        row = await record({ state: receipt.status, error: "nginx_apply_failed" }, { pending: 1 });
        return row;
      }
    }
    const expected = row?.observed
      ? slot.id === row.observed.file && slot.revision === row.observed.digest
      : slot.content === edge.managedNginx(site, [], 0).http;
    if (!expected) throw fail("edge_drift");
    if (slot.content === content && row?.verified === snapshot._id && row.state === "configured") return row;
    const withRevision = revision => edge.managedNginx(site, rules, revision).http;
    const effectiveRevision = Number(/^# URL Blocklist revision ([0-9]{1,16})$/m.exec(slot.content)?.[1]);
    if (
      row?.observed &&
      Number.isSafeInteger(row.verified) &&
      Number.isSafeInteger(effectiveRevision) &&
      slot.content === withRevision(effectiveRevision)
    ) {
      if (
        row.state === "configured" &&
        row.verified === snapshot._id &&
        row.observed.effectiveRevision === effectiveRevision
      )
        return row;
      return record({
        state: "configured",
        error: "",
        verified: snapshot._id,
        "observed.effectiveRevision": effectiveRevision
      });
    }
    if (!apply) {
      return row || record({ state: "prepared", error: "", observed: { digest: slot.revision, file: slot.id } });
    }
    const params = { file: slot.id, revision: slot.revision, content };
    const checked = await manager.validate(req, target, { instance, params });
    if (checked.valid !== true) throw fail("nginx_preflight_failed");
    guard.assert();
    const candidate = await manager.preview(req, target, { action: "config", instance, params });
    const pending = {
      operation: candidate.id,
      actor: String(req.user._id),
      revision: snapshot._id,
      digest: manager.digest(content),
      baseDigest: slot.revision,
      hasRules: rules.length > 0,
      file: slot.id
    };
    await record({ state: "pending", error: "", pending });
    guard.assert();
    return await execute(candidate.id);
  } catch (error) {
    const code = error.i18nKey?.startsWith("url_blocklist.")
      ? error.i18nKey.slice("url_blocklist.".length)
      : "edge_outcome_unknown";
    return record({
      state: code === "edge_drift" ? "drift" : code === "edge_outcome_unknown" ? "unknown" : "failed",
      error: code
    });
  }
}

module.exports = { bootstrap, inspectTarget, selectedSlot, stopBootstrap, sync };

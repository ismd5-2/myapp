"use strict";
const User = require("../../models/User");
const AppError = require("../appError");
const store = require("./store");
const transport = require("./transport");
const audit = require("../audit");
const batchSize = 12;
const concurrency = 3;
const failureLimit = 3;
const tm = require("../tmproxy");
const { publicIp } = require("./policy");
let notify, changed, active, stop;
function setup(notification, realtime) {
  notify = notification;
  changed = () => realtime.emitLocalPermission("egress.admin", "egress:changed", {});
  store.listen(changed);
}
async function alert(p, kind) {
  if (!notify) return;
  const users = await User.find({ role: "admin", status: "active" }).select("_id").limit(100).lean();
  await Promise.allSettled(
    users.map(user =>
      notify.create({
        userId: user._id,
        category: "system",
        type: kind === "restored" ? "success" : "warning",
        titleKey: "egress.title",
        messageKey: "egress." + kind,
        params: { name: p.name },
        dedupeKey: ["egress", p.id, kind, Math.floor(Date.now() / 3600000)].join(":")
      })
    )
  );
}
async function probe(p, action = "check", outer) {
  const signal = AbortSignal.any([AbortSignal.timeout(28000), ...(outer ? [outer] : [])]);
  const lease = await store.claim(p, action !== "check");
  if (!lease) {
    if (action !== "check") throw new AppError(409, "egress.busy");
    return;
  }
  let start = Date.now(),
    health;
  const previous = lease.health;
  const scheduled = action === "check" && !lease.requested;
  try {
    let meta = {};
    if (p.type === "tmproxy") {
      const { expires, rotateAt } = await tm.resolve(
        p,
        lease.requested && action === "check" ? "test" : action,
        signal
      );
      meta = { expires, rotateAt };
    }
    start = Date.now();
    const response = await transport.fetchJSON(
      "https://api.ipify.org?format=json",
      { signal },
      transport.agentFor(true, [p], null, signal)
    );
    const ip = response.ok && (await response.json()).ip;
    if (!publicIp(ip)) throw new AppError(502, "egress.probeUnavailable");
    health = { ok: true, ip, ...meta };
  } catch (error) {
    if (outer?.aborted || error.i18nKey === "egress.cooldown") {
      await store.release(lease);
      if (outer?.aborted) return;
      throw error;
    }
    const code = error.i18nKey || (signal.aborted ? "egress.timeout" : "egress.probeUnavailable");
    const connectionFailed = error.tunnelFailed === true || code === "tmproxy.invalid_proxy";
    const failures = previous?.failures || 0;
    health = { ok: false, code, failures: scheduled ? (connectionFailed ? failures + 1 : 0) : failures };
  }
  if (outer?.aborted) return store.release(lease);
  health.at = Date.now();
  health.ms = health.at - start;
  if (scheduled && health.failures >= failureLimit && (await store.disable(p, lease, health))) {
    health.autoDisabled = true;
    changed?.();
    await audit.record(null, {
      action: "egress.autoDisable",
      resource: "egress",
      target: p.id,
      metadata: { code: health.code, failures: health.failures }
    });
    await alert(p, "suspended");
  } else if (await store.report(lease, health)) {
    if (!health.ok && previous?.ok !== false) await alert(p, "lost");
    if (health.ok && previous?.ok === false) await alert(p, "restored");
    if (health.ok && p.type === "tmproxy" && health.expires && health.expires - health.at < 300000 && !p.auto)
      await alert(p, "expiring");
    if (action !== "check") changed?.();
  }
  return health;
}
async function run(signal) {
  const cutoff = Date.now();
  let failed = false;
  // A stable cutoff prevents a long sweep from wrapping around to the same
  // entries. Leave unclaimed work in MongoDB for the next scheduler tick.
  while (!signal.aborted && Date.now() - cutoff < 45000) {
    const batch = await store.due(cutoff, batchSize);
    if (!batch.length) break;
    let cursor = 0;
    async function worker() {
      while (cursor < batch.length && !signal.aborted && Date.now() - cutoff < 45000) {
        const profile = batch[cursor++];
        try {
          await probe(profile, "check", signal);
        } catch {
          failed = true;
        }
      }
    }
    await Promise.all(Array.from({ length: concurrency }, worker));
    if (!signal.aborted) changed?.();
    if (failed || batch.length < batchSize) break;
  }
  if (failed) throw new Error("egress.monitor_failed");
}
function schedule(logger) {
  if (!active) {
    stop = new AbortController();
    active = run(stop.signal)
      .catch(() => logger.warn("egress.monitor_failed"))
      .finally(() => {
        active = null;
      });
  }
}
async function shutdown() {
  stop?.abort();
  await active;
  await store.flush();
}
module.exports = { setup, probe, run, schedule, shutdown, batchSize, concurrency, failureLimit };

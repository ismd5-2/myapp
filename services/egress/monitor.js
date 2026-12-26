"use strict";
const User = require("../../models/User");
const AppError = require("../appError");
const store = require("./store");
const { agentFor, fetchJSON } = require("./transport");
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
  try {
    let meta = {};
    if (p.type === "tmproxy") {
      const { expires, rotateAt } = await tm.resolve(p, action, signal);
      meta = { expires, rotateAt };
    }
    start = Date.now();
    const response = await fetchJSON(
      "https://api.ipify.org?format=json",
      { signal },
      agentFor(true, [p], null, signal)
    );
    const ip = response.ok && (await response.json()).ip;
    if (!publicIp(ip)) throw new AppError(502, "egress.connect");
    health = { ok: true, ip, ...meta };
  } catch (error) {
    if (error.i18nKey === "egress.cooldown") {
      await store.report(lease, lease.health || null);
      throw error;
    }
    health = { ok: false, code: error.i18nKey || (signal.aborted ? "egress.timeout" : "egress.connect") };
  }
  health.at = Date.now();
  health.ms = health.at - start;
  if (await store.report(lease, health)) {
    const previous = lease.health;
    if (!health.ok && previous?.ok !== false) await alert(p, "lost");
    if (health.ok && previous?.ok === false) await alert(p, "restored");
    if (health.ok && p.type === "tmproxy" && health.expires && health.expires - health.at < 300000 && !p.auto)
      await alert(p, "expiring");
    if (health.ok !== previous?.ok || previous?.ip !== health.ip) changed?.();
  }
  return health;
}
async function run(signal) {
  const state = await store.load();
  const todo = state.profiles.filter(p => p.enabled);
  async function worker() {
    while (todo.length && !signal.aborted) await probe(todo.shift(), "check", signal);
  }
  const results = await Promise.allSettled([worker(), worker()]);
  if (results.some(result => result.status === "rejected")) throw new Error("egress.monitor_failed");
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
module.exports = { setup, probe, schedule, shutdown };

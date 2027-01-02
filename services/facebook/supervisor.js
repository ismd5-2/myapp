"use strict";
const { Setup } = require("../../models/Facebook");
const sessionHealth = require("./sessionHealth");
const { id } = require("../zaloBot/common");
const { kind, connectionIssues, goDiagnostic } = require("./config");
const accounts = require("./accounts");
const access = require("../mcp/policy");
const writes = require("../backgroundWrites");
const runner = require("./runner");
const operations = require("./operations");
const { handle } = require("./hooks");
const policy = require("./agentPolicy");
const { Agent } = require("../../models/Facebook");
const logger = require("../logger");
const children = new Map();
const warn = () => logger.warn("facebook.bridge_unavailable");
const expiry = () => new Date(Date.now() + 18000);
const fields = (prefix, values) => Object.fromEntries(Object.entries(values).map(([k, v]) => [prefix + "." + k, v]));

async function claim(row, slot, saved, role) {
  const prefix = accounts.path(slot),
    lease = id(),
    { run, probe } = saved;
  const base = { _id: row._id, owner: row.owner, ...fields(prefix, { version: saved.version, run }) };
  const match = { ...base, ...fields(prefix, { lease }) };
  const update = async (filter, set, unset = {}) =>
    (await Setup.updateOne(filter, { $set: fields(prefix, set), $unset: fields(prefix, unset) })).matchedCount;
  const free = { $or: [{ [prefix + ".until"]: { $exists: false } }, { [prefix + ".until"]: { $lte: new Date() } }] };
  if (!(await update({ ...base, ...free }, { lease, until: expiry(), state: probe ? "checking" : "starting" }))) return;
  let connected = false;
  const release = async (state, failure) => {
    const issue = failure?.reason ?? failure;
    const set = { state, checkedAt: new Date() };
    const unset = { lease: 1, until: 1, run: 1, probe: 1 };
    if (state === "failed") set.connectionIssue = connectionIssues.includes(issue) ? issue : "worker";
    else unset.connectionIssue = 1;
    if (state === "failed" && failure?.goDiagnostic) set.goDiagnostic = goDiagnostic.parse(failure.goDiagnostic);
    else unset.goDiagnostic = 1;
    if (state === "checked" || sessionHealth.needsLogin(issue))
      sessionHealth.health(connected ? null : saved.sessionIssue, issue, set, unset);
    const done = await update(match, set, unset);
    if (done) {
      if (set.goDiagnostic) logger.info("facebook.go_connection_failed", set.goDiagnostic);
      access.changed(row.owner);
    }
  };
  if (!role) return release("failed", "permission");
  let child,
    finished = false;
  try {
    const cfg = accounts.resolve(row, slot);
    if (!cfg?.session) throw Error("disabled");
    const packet = message =>
      writes.run(async guard => {
        const live = { ...match, [prefix + ".until"]: { $gt: new Date() } };
        const status = await Setup.findOne(live)
          .select(prefix + ".state")
          .lean();
        if (!status || finished || accounts.external()) throw Error("lost_lease");
        if (message.action === "claim" && accounts.stored(status, slot)?.state !== "online") {
          if (probe) {
            finished = true;
            await release("checked");
            return null;
          }
          const set = { state: "online", checkedAt: new Date(), lastSeenAt: new Date() },
            unset = {};
          if (!connected) sessionHealth.health(saved.sessionIssue, null, set, unset);
          connected = true;
          if (!(await update(live, set, unset))) throw Error("lost_lease");
          access.changed(row.owner);
          return null;
        }
        guard.assertLease();
        if (message.action === "operationResult") {
          await operations.finish(cfg, run, lease, message);
          return null;
        }
        if (message.action === "claim") {
          const job = await operations.claim(cfg, run, lease);
          if (job) return job;
          const p = await policy.settings(cfg);
          if (message.dropped !== undefined && (!cfg.nextMetric || cfg.nextMetric < Date.now())) {
            cfg.nextMetric = Date.now() + 15000;
            await Agent.updateOne(
              { _id: "health-" + policy.key(cfg) },
              {
                $set: {
                  owner: cfg.owner,
                  last: new Date(),
                  metric: { dropped: message.dropped, attempts: message.attempts },
                  expires: new Date(Date.now() + 86400000)
                }
              },
              { upsert: true }
            );
          }
          return { groups: p.groupIds, ...(await handle(cfg, message)) };
        }
        return handle(cfg, message);
      });
    child = runner.launch(cfg, run, !!probe, packet);
    const record = {
      run,
      lease,
      stop: () => {
        finished = true;
        child.stop();
      },
      renew: () => update({ ...match, [prefix + ".until"]: { $gt: new Date() } }, { until: expiry() }),
      relinquish: () => update(match, { state: probe ? "checking" : "starting" }, { lease: 1, until: 1 })
    };
    children.set(slot, record);
    record.done = child.done
      .catch(warn)
      .then(async issue => {
        if (children.get(slot) === record) children.delete(slot);
        if (!finished) await writes.run(() => release("failed", issue));
      })
      .catch(warn);
  } catch (error) {
    child?.stop();
    await release("failed", error?.message === "missing_bridge" ? "binary" : "worker");
  }
}
async function reconcile() {
  // A simultaneous pass may have acquired a child after this snapshot. A stale
  // read must never stop that new lease or remove a replacement child.
  const previous = new Map(children);
  const row = await accounts.read();
  const wanted = accounts.slots(row).filter(slot => kind(slot) === "personal" && accounts.stored(row, slot)?.run);
  const role = wanted.length && (await sessionHealth.allowed(row.owner));
  for (const [slot, child] of previous) {
    if (children.get(slot) !== child) continue;
    const current = accounts.stored(row, slot);
    if (!role || child.run !== current?.run || child.lease !== current.lease || !(await child.renew())) {
      if (children.get(slot) !== child) continue;
      child.stop();
      children.delete(slot);
      if (!role && current?.lease === child.lease) await child.relinquish();
    }
  }
  for (const slot of wanted) {
    if (!children.has(slot)) await claim(row, slot, accounts.stored(row, slot), role);
  }
}
let timer, pending;
function start() {
  if (timer) return;
  timer = setInterval(() => {
    if (!pending)
      pending = (async () => {
        if (!children.size && (!(await accounts.shouldPoll()) || accounts.external())) return;
        const row = await accounts.read();
        if (!children.size && !accounts.slots(row).some(k => accounts.stored(row, k)?.run)) return;
        await writes.run(reconcile);
      })()
        .catch(() => {
          for (const c of children.values()) c.stop();
          children.clear();
          warn();
        })
        .finally(() => {
          pending = null;
        });
  }, 2000);
  timer.unref();
}
async function stop() {
  clearInterval(timer);
  timer = null;
  await pending;
  const active = [...children.values()];
  for (const c of active) c.stop();
  await Promise.all(
    active.map(async c => {
      await c.done;
      await writes.run(c.relinquish);
    })
  );
}
module.exports = { start, stop, reconcile };

"use strict";
const policy = require("./policy");
const jobs = require("./jobs");
const { Connection, Run, Schedule, Proposal, Batch } = require("../../models/Mika");
const access = require("../mcp/policy");
const writes = require("../backgroundWrites");
const logger = require("../logger");
const registry = require("../tasks/reconcile");
const adapter = require("../tasks/adapters/mika");
let timer,
  working,
  lastSweep = 0;
async function schedule(rule, guard) {
  const now = new Date();
  const due = await Schedule.findOneAndUpdate(
    { _id: rule._id, revision: rule.revision, nonce: rule.nonce, enabled: true, next: rule.next, until: { $gt: now } },
    { $set: { next: policy.next(rule.hour), state: "pending" } },
    { returnDocument: "before" }
  ).lean();
  if (!due) return;
  let state = "skipped";
  try {
    if (now - due.next > 60000) return;
    const validate = async () => {
      guard.assertLease();
      policy.enabled("schedules");
      const user = await access.backgroundActor(due.owner, due.adminDevice);
      policy.check(
        user &&
          access.origin() === due.origin &&
          (await Schedule.exists({
            _id: due._id,
            enabled: true,
            revision: due.revision,
            adminDevice: due.adminDevice,
            until: { $gt: new Date() },
            nonce: due.nonce
          }))
      );
      policy.allowed(user, "schedule");
      policy.allowed(user, "run");
      return user;
    };
    const c = await Connection.findOne({ ...jobs.scope(due), confirmed: true, verifiedAt: { $ne: null } }).lean();
    policy.check(c && policy.binding(c) === due.digest);
    const user = await validate();
    const run = await jobs.launch({ user }, c, {
      source: "schedule",
      request: "schedule/" + due._id + "/" + Number(due.next),
      validate
    });
    state = run.status;
  } catch {
    state = "blocked";
  } finally {
    await Schedule.updateOne(
      { _id: due._id, revision: due.revision, nonce: due.nonce, state: "pending" },
      { $set: { state } }
    );
  }
}
async function tick(guard) {
  const now = new Date(),
    f = policy.flags();
  if (now - lastSweep >= 60000) {
    await Proposal.updateMany({ state: "pending", until: { $lte: now } }, { $set: { state: "expired" } });
    await Schedule.updateMany({ enabled: true, until: { $lte: now } }, { $set: { enabled: false, state: "expired" } });
    await Run.updateMany(
      {
        closed: { $lt: new Date(Date.now() - 86400000) },
        $or: [
          { files: { $exists: true } },
          { conversation: { $exists: true } },
          { question: { $exists: true } },
          { answer: { $exists: true } }
        ]
      },
      { $unset: { files: 1, conversation: 1, cursor: 1, question: 1, answer: 1 } }
    );
    // A crashed dispatcher must never start the missing child during recovery.
    await Batch.updateMany(
      { admitted: false, createdAt: { $lt: new Date(now - 600000) } },
      { $set: { admitted: true } }
    );
    lastSweep = Number(now);
  }
  if (!f.enabled) return;
  const rows = await Run.find({
    closed: null,
    due: { $lte: now },
    $or: [{ channel: "task" }, { phase: { $in: ["submitting", "replying"] } }]
  })
    .sort({ due: 1 })
    .limit(8)
    .lean();
  await Promise.all(
    rows.map(async r => {
      guard.assertLease();
      try {
        // A polling worker can observe an admitted run, never originate a new write.
        await jobs.poll(r);
      } catch {
        logger.warn("mika.poll_pending", { id: String(r._id) });
      }
    })
  );
  if (f.enabled && f.schedules) {
    const rules = await Schedule.find({ enabled: true, next: { $lte: now } })
      .sort({ next: 1 })
      .limit(4)
      .lean();
    for (const rule of rules) await schedule(rule, guard);
  }
}
function start() {
  if (timer) return;
  if (!registry.adapters.has(adapter.id)) registry.register(adapter);
  timer = setInterval(() => {
    if (!policy.flags().enabled && Date.now() - lastSweep < 60000) return;
    if (!working)
      working = writes
        .run(tick)
        .catch(() => logger.warn("mika.sync_failed"))
        .finally(() => {
          working = null;
        });
  }, 5000);
  timer.unref();
}
async function stop() {
  clearInterval(timer);
  timer = null;
  await working;
}
module.exports = { start, stop, tick, schedule };

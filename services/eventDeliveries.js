const crypto = require("node:crypto");
const Event = require("../models/CoreEvent");
let timer, pending;
let stopped = true;

function snapshots(entries = []) {
  const unique = new Map();
  for (const item of entries) {
    const value = typeof item === "string" ? { jobName: item, ruleId: item, version: 1, target: "" } : item;
    if (
      !/^[a-z][a-z0-9_.:-]{2,120}$/i.test(value.jobName || "") ||
      !Number.isInteger(value.version) ||
      value.version < 1
    )
      throw new Error("invalid_event_delivery");
    const id = crypto
      .createHash("sha256")
      .update(JSON.stringify([value.ruleId, value.version, value.target || "", value.instance || ""]))
      .digest("hex");
    unique.set(id, { ...value, id, status: "pending", attempts: 0, nextAt: new Date(), leaseUntil: null });
  }
  if (unique.size > 128) throw new Error("too_many_event_deliveries");
  return [...unique.values()];
}
async function dispatchOne() {
  if (await require("./recoveryDispatch").held()) return false;
  await require("../models/CoreJob").init();
  const now = new Date();
  const eligible = {
    status: { $in: ["pending", "delivering"] },
    nextAt: { $lte: now },
    $or: [{ leaseUntil: null }, { leaseUntil: { $lte: now } }]
  };
  const token = crypto.randomUUID();
  const row = await Event.findOneAndUpdate(
    { jobDeliveries: { $elemMatch: eligible } },
    {
      $set: {
        "jobDeliveries.$.status": "delivering",
        "jobDeliveries.$.token": token,
        "jobDeliveries.$.leaseUntil": new Date(Date.now() + 30000)
      },
      $inc: { "jobDeliveries.$.attempts": 1 }
    },
    { returnDocument: "after", sort: { _id: 1 } }
  ).lean();
  if (!row) return false;
  const item = row.jobDeliveries.find(x => x.token === token);
  const filter = () => ({
    _id: row._id,
    jobDeliveries: { $elemMatch: { id: item.id, token, status: "delivering", leaseUntil: { $gt: new Date() } } }
  });
  try {
    const job = await require("./jobQueue").enqueueDurable(
      item.jobName,
      { event: row.name, eventId: String(row._id), payload: row.payload ?? null, rule: item.rule || null },
      {
        dedupeKey: "event:" + row._id + ":" + item.id,
        targetNode: item.target || "",
        targetInstance: item.instance || "",
        sourceSha: item.sourceSha || "",
        maxAttempts: item.maxAttempts || 3
      }
    );
    await Event.updateOne(filter(), {
      $set: {
        "jobDeliveries.$.status": "delivered",
        "jobDeliveries.$.jobId": String(job._id),
        "jobDeliveries.$.leaseUntil": null
      }
    });
  } catch (error) {
    await Event.updateOne(filter(), {
      $set: {
        "jobDeliveries.$.status": item.attempts >= 10 ? "failed" : "pending",
        "jobDeliveries.$.nextAt": new Date(Date.now() + Math.min(300000, 1000 * 2 ** item.attempts)),
        "jobDeliveries.$.leaseUntil": null,
        "jobDeliveries.$.error": String(require("./logger").clean(error.message)).slice(0, 500)
      }
    });
  }
  return true;
}
function tick() {
  if (!pending)
    pending = (async () => {
      for (let i = 0; i < 20 && !stopped; i++) if (!(await dispatchOne())) break;
    })().finally(() => {
      pending = null;
    });
  return pending;
}
function start() {
  if (timer) return;
  stopped = false;
  timer = setInterval(() => tick().catch(e => require("./logger").warn("event.delivery_failed", { error: e })), 1000);
  timer.unref();
}
async function stop() {
  stopped = true;
  clearInterval(timer);
  timer = null;
  await pending;
}
module.exports = { snapshots, dispatchOne, tick, start, stop };

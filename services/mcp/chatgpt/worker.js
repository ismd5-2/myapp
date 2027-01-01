"use strict";
const writes = require("../../backgroundWrites");
const access = require("../policy");
const store = require("./store");
const ops = require("./operations");
const inbox = require("./inbox");
const { handleError } = require("./controller");
const { check } = require("./openai");
async function run(ctx) {
  const { data, row, owner } = ctx;
  const before = data.history[0]?.at,
    taskCount = data.tasks.length;
  try {
    const user = await ctx.guard();
    check(
      data.settings.consent && store.account(data)?.access && data.settings.tools.every(t => ops.permitted(user, t)),
      "stopped"
    );
    await access.receipt({ user }, "chatgpt", null, "admit", "scheduled");
    const budget = data.usage.today < data.settings.day && data.usage.calls < data.settings.month;
    if (data.state === "budget" && budget) data.state = "ready";
    if (!["budget", "limit"].includes(data.state)) await ops.schedule(ctx, Date.now());
    if (data.settings.inbox && !ctx.signal.aborted) await inbox.tick(ctx);
    await ctx.guard();
  } catch (error) {
    const reason = handleError(ctx, error, "worker");
    if (["limit", "budget", "ineligible"].includes(reason))
      await ops.notify(ctx, access.hash(reason + ":" + data.usage.date), "limit", data.usage.today).catch(() => {});
    if (["unavailable", "binding", "full"].includes(reason)) data.retryAt = Date.now() + 300000;
    if (reason === "budget" && data.state !== "budget")
      data.retryAt = Date.parse(store.calendar(Date.now()) + "T00:00:00+07:00") + store.day;
  }
  if (row.enabled)
    row.nextAt = new Date(Math.max(data.retryAt || 0, Date.now() + (data.settings.inbox ? 30000 : 60000)));
  if (before !== data.history[0]?.at || taskCount !== data.tasks.length) {
    await ctx.save();
    access.changed(owner);
  }
}
async function tick() {
  const now = new Date();
  const jobs = await store.Account.find({
    enabled: true,
    nextAt: { $lte: now },
    $or: [{ until: null }, { until: { $lte: now } }]
  })
    .select("_id revision")
    .sort({ nextAt: 1 })
    .limit(2)
    .lean();
  for (const job of jobs) await writes.run(lease => store.transact(job._id, job.revision, run, lease));
}
module.exports = { tick, run };

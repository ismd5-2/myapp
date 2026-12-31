"use strict";
const { scheduled } = require("./agentAdmin");
const { Message, Work } = require("../../models/Facebook");
const { dispatch } = require("./events");
const accounts = require("./accounts");
const { claim, finish, sendPage } = require("./delivery");
const access = require("../mcp/policy");
const writes = require("../backgroundWrites");
const transport = require("../egress/transport");
const logger = require("../logger");

const telemetry = require("../zaloBot/waitTelemetry").facebook;
const supervisor = require("./supervisor");
const sessionHealth = require("./sessionHealth");
async function page() {
  const pending = await Message.distinct("channel", {
    channel: /^page(?:-|$)/,
    state: "queued",
    deadline: { $gt: new Date() }
  });
  for (const slot of pending) {
    const cfg = await accounts.get(slot).catch(() => null);
    if (cfg) await deliver(cfg);
  }
}
async function deliver(cfg) {
  await writes.run(async lease => {
    const signal = AbortSignal.any([lease.signal, AbortSignal.timeout(25000)]);
    const agent = await transport.agent("facebook", true, signal);
    lease.assertLease();
    const job = await claim(access, cfg);
    if (!job) return;
    lease.assertLease();
    const state = await sendPage(cfg, job, agent, signal);
    await finish(cfg, job.requestId, state, job);
  });
}
async function drain() {
  sessionHealth.tick();
  const stale = { assetUntil: { $lte: new Date() }, requestId: { $exists: false } };
  if (await Message.exists(stale))
    await writes.run(() => Message.updateMany(stale, { $unset: { assetRef: 1, assetUntil: 1, reply: 1 } }));
  await page();
  if (await Work.exists({ kind: "post", stage: "scheduled", due: { $lte: new Date() }, expires: { $gt: new Date() } }))
    await writes.run(lease => scheduled(lease));
  if (await Message.exists({ wakeAt: { $lte: new Date() }, expires: { $gt: new Date() } }))
    await writes.run(lease => dispatch(access, lease));
}
let timer, pending;
function start() {
  if (timer) return;
  supervisor.start();
  timer = setInterval(() => {
    if (!pending)
      pending = accounts
        .shouldPoll()
        .then(enabled => enabled && Promise.all([drain(), telemetry.monitor()]))
        .catch(() => logger.warn("facebook.delivery_failed"))
        .finally(() => {
          pending = null;
        });
  }, 2000);
  timer.unref();
}
async function stop() {
  clearInterval(timer);
  timer = null;
  await Promise.all([pending, supervisor.stop()]);
  await sessionHealth.drain();
}
module.exports = { start, stop, drain };

"use strict";
const { Message } = require("../../models/Facebook");
const { dispatch } = require("./events");
const { config, receiver } = require("./config");
const { claim, finish, sendPage } = require("./delivery");
const access = require("../mcp/policy");
const writes = require("../backgroundWrites");
const transport = require("../egress/transport");
const logger = require("../logger");

async function page() {
  const cfg = config("page");
  if (!cfg || !(await Message.exists({ channel: "page", state: "queued", deadline: { $gt: new Date() } }))) return;
  await writes.run(async lease => {
    const signal = AbortSignal.any([lease.signal, AbortSignal.timeout(10000)]);
    const agent = await transport.agent("default", true, signal);
    lease.assertLease();
    const job = await claim(access, cfg);
    if (!job) return;
    lease.assertLease();
    const state = await sendPage(cfg, job, agent, signal);
    await finish(cfg.channel, job.requestId, state);
  });
}
async function drain() {
  await page();
  if (receiver() && (await Message.exists({ wakeAt: { $lte: new Date() }, expires: { $gt: new Date() } })))
    await writes.run(lease => dispatch(access, lease));
}
let timer, pending;
function start() {
  if (timer || (!config("page") && !(config("personal") && receiver()))) return;
  timer = setInterval(() => {
    if (!pending)
      pending = drain()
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
  await pending;
}
module.exports = { start, stop, drain };

"use strict";
const { forChannels } = require("./channels");
const optional = require("../optionalTransaction");
const { validation, z } = require("./common");

module.exports = forChannels(({ channel, label, models, select }) => {
  const { Control, Delivery } = models;
  const { check, parse } = validation(channel);
  const key = "mcp";
  const revision = z.number().int().nonnegative();
  const switches = { auto: z.boolean(), links: z.boolean(), media: z.boolean() };
  const actions = {
    aiSettings: { revision, ...switches },
    aiStop: { revision },
    aiResume: { revision }
  };
  const permitted = user => user?.role === "admin";
  const defaults = () => ({
    auto: process.env[channel.toUpperCase() + "_MCP_AUTO"] === "1",
    links: process.env[channel.toUpperCase() + "_MCP_LINKS"] === "1",
    media: process.env[channel.toUpperCase() + "_MCP_MEDIA"] === "1",
    stopped: false,
    revision: 0,
    epoch: 0
  });
  async function read(history = false) {
    const row = await Control.findById(key)
      .select("auto links media stopped revision epoch" + (history ? " history" : ""))
      .lean();
    return row || defaults();
  }
  async function update(user, action, input) {
    check(permitted(user), "unavailable", 403);
    const current = await read();
    check(input.revision === current.revision, "stale");
    const before = { auto: current.auto, links: current.links, media: current.media, stopped: current.stopped };
    const after = { ...before };
    if (action === "aiSettings") {
      for (const k of Object.keys(switches)) after[k] = input[k];
    } else {
      check(action === "aiStop" || action === "aiResume", "invalid", 400);
      after.stopped = action === "aiStop";
    }
    check(
      Object.keys(before).some(k => before[k] !== after[k]),
      "stale"
    );
    const entry = { at: new Date(), actor: user._id, before, after };
    try {
      await optional(Control.db, async session => {
        const result = await Control.updateOne(
          { _id: key, revision: current.revision },
          {
            $set: { ...after, revision: current.revision + 1, epoch: current.epoch + Number(action === "aiStop") },
            $push: { history: { $each: [entry], $position: 0, $slice: 50 } }
          },
          { session, upsert: current.revision === 0 }
        );
        check(result.matchedCount || result.upsertedCount, "stale");
        if (action === "aiStop") {
          await Delivery.updateMany(
            { source: { $in: ["mcp", "consent"] }, state: { $in: ["pending_approval", "queued"] } },
            { $set: { state: "cancelled", reason: "stopped", finishedAt: entry.at }, $unset: { body: 1, proof: 1 } },
            { session }
          );
        }
      });
    } catch (e) {
      if (e.code === 11000) check(false, "stale");
      throw e;
    }
    return {};
  }
  return { actions, permitted, defaults, read, update };
});

"use strict";
const { Client } = require("../../models/Mcp");
const { Callback, Event } = require("../../models/ZaloInbox");
const { can } = require("../adminPermissions");
const access = require("../mcp/policy");
const { activeClient } = require("./inbox");
async function summary(user) {
  if (!can(user, "mcp.read") || !can(user, "zalo.messages.read")) return [];
  const owner = user._id;
  const apps = await Client.find({ owner, zaloVersion: 1, tool: "zalo_group_send" }).limit(12).lean();
  return Promise.all(
    apps.map(async app => {
      const bot = app.zalo.botRef;
      const filter = {
        owner,
        bot,
        generation: app.generation,
        client: app._id,
        revokedAt: null,
        expires: { $gt: new Date() }
      };
      const [client, hook, lastRead, lastAck, lastEvent, unread] = await Promise.all([
        activeClient(access, { _id: app._id, generation: app.generation, owner }),
        Callback.findOne({ _id: app._id, owner }).lean(),
        Event.findOne(filter).sort({ readAt: -1 }).select("readAt").lean(),
        Event.findOne(filter).sort({ acknowledgedAt: -1 }).select("acknowledgedAt").lean(),
        Event.findOne({ ...filter, eventId: { $exists: true } })
          .sort({ createdAt: -1 })
          .select("state")
          .lean(),
        Event.countDocuments({ ...filter, acknowledgedAt: null })
      ]);
      return {
        name: app.name,
        bot,
        until: client?.grant.refreshUntil,
        enabled: !!hook?.enabled,
        lastEvent: lastEvent?.state,
        lastRead: lastRead?.readAt,
        lastAck: lastAck?.acknowledgedAt,
        unread
      };
    })
  );
}
module.exports = { summary };
